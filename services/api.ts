import type { ServiceProvider, CatalogueItem, Document, InboxMessage, LocationCheckInLog, HeroBanner, ReferralCode } from '../types';
import { mockProviders, SUPER_ADMIN_PROVIDER, mockCatalogueItems, mockDocuments, mockInboxMessages } from './mockData';
import { USE_PLATFORM } from './backend';
import * as platform from './platform';

// --- Database Configuration (LocalStorage & SQLite Mirror) ---
const DB_KEYS = {
    PROVIDERS: 'nikosoko_db_providers',
    PROFILES_INDEX: 'nikosoko_user_profiles_db', // Persistent index by phone/email/id
    CATALOGUE: 'nikosoko_db_catalogue',
    DOCUMENTS: 'nikosoko_db_documents',
    MESSAGES: 'nikosoko_db_messages'
};

// Helper for persistent user profiles registry
const getPersistentProfilesIndex = (): Record<string, ServiceProvider> => {
    try {
        const item = localStorage.getItem(DB_KEYS.PROFILES_INDEX);
        return item ? JSON.parse(item) : {};
    } catch {
        return {};
    }
};

// Private details go to the server only. They are never kept in this browser or sent to Firestore.
const PRIVATE_KEYS = ['idNumber', 'idDocumentUrl', 'selfieUrl', 'idType', 'nationalId', 'password'];
export const stripPrivate = <T extends object>(p: T): T => {
    const copy: any = { ...p };
    for (const k of PRIVATE_KEYS) delete copy[k];
    return copy;
};

const saveProfilesIndexBulk = (list: ServiceProvider[]) => {
    try {
        const index = getPersistentProfilesIndex();
        for (const raw of list) {
            if (!raw || !raw.id) continue;
            const provider = stripPrivate(raw);
            index[provider.id] = provider;
            const cleanPhone = provider.phone ? provider.phone.replace(/\D/g, '') : '';
            if (cleanPhone) index[`phone_${cleanPhone}`] = provider;
        }
        localStorage.setItem(DB_KEYS.PROFILES_INDEX, JSON.stringify(index));
    } catch (e) {
        console.error('Failed to save to persistent profiles index:', e);
    }
};

// What this browser saved last time, so the lists can show at once while fresh ones load.
export const getCachedProviders = (): ServiceProvider[] => getTable<ServiceProvider>(DB_KEYS.PROVIDERS);
export const getCachedCatalogue = (): CatalogueItem[] => getTable<CatalogueItem>(DB_KEYS.CATALOGUE);

const saveToProfilesIndex = (rawProvider: ServiceProvider) => {
    if (!rawProvider || !rawProvider.id) return;
    const provider = stripPrivate(rawProvider);
    try {
        const index = getPersistentProfilesIndex();
        index[provider.id] = provider;
        if (provider.phone) {
            const cleanPhone = provider.phone.replace(/\D/g, '');
            if (cleanPhone) index[`phone_${cleanPhone}`] = provider;
        }
        localStorage.setItem(DB_KEYS.PROFILES_INDEX, JSON.stringify(index));
    } catch (e) {
        console.error('Failed to save to persistent profiles index:', e);
    }
};

// Initialize DB with seed data
const initDB = async () => {
    if (typeof window === 'undefined') return;
    
    // Seed helper
    const seed = (key: string, data: any[]) => {
        if (!localStorage.getItem(key)) {
            localStorage.setItem(key, JSON.stringify(data));
        }
    };

    seed(DB_KEYS.PROVIDERS, mockProviders);
    seed(DB_KEYS.CATALOGUE, mockCatalogueItems);
    seed(DB_KEYS.DOCUMENTS, mockDocuments);
    seed(DB_KEYS.MESSAGES, mockInboxMessages);

    // Merge persistent user profiles index into providers list so NO created profiles are ever lost
    try {
        const index = getPersistentProfilesIndex();
        const storedProviders: ServiceProvider[] = JSON.parse(localStorage.getItem(DB_KEYS.PROVIDERS) || '[]');
        const map = new Map<string, ServiceProvider>();
        
        // Add existing providers
        storedProviders.forEach(p => map.set(p.id, p));
        
        // Overlay index profiles
        Object.values(index).forEach(p => {
            if (p && p.id) map.set(p.id, p);
        });

        // Ensure super admin exists
        map.set(SUPER_ADMIN_PROVIDER.id, {
            ...SUPER_ADMIN_PROVIDER,
            ...map.get(SUPER_ADMIN_PROVIDER.id)
        });

        const unifiedList = Array.from(map.values());
        localStorage.setItem(DB_KEYS.PROVIDERS, JSON.stringify(unifiedList));
    } catch (e) {
        console.error('Error during initDB profile preservation:', e);
    }

    // Attempt sync with SQLite backend server
    try {
        const res = await fetch('/api/providers');
        if (res.ok) {
            const sqliteProviders: ServiceProvider[] = await res.json();
            if (sqliteProviders && sqliteProviders.length > 0) {
                const local = getTable<ServiceProvider>(DB_KEYS.PROVIDERS);
                const map = new Map<string, ServiceProvider>();
                local.forEach(p => map.set(p.id, p));
                sqliteProviders.forEach(p => {
                    map.set(p.id, p);
                    saveToProfilesIndex(p);
                });
                saveTable(DB_KEYS.PROVIDERS, Array.from(map.values()));
            }
        }
    } catch {
        // Fallback to local storage if API server starting up
    }
};

// Run initialization
initDB();

// --- Generic DB Helpers ---
const getTable = <T>(key: string): T[] => {
    try {
        const item = localStorage.getItem(key);
        return item ? JSON.parse(item) : [];
    } catch (e) {
        console.error(`Error reading ${key} from DB`, e);
        return [];
    }
};

const saveTable = <T>(key: string, data: T[]) => {
    try {
        localStorage.setItem(key, JSON.stringify(data));
    } catch (e) {
        console.error(`Error saving ${key} to DB`, e);
    }
};

const delay = (ms: number = 200) => new Promise(res => setTimeout(res, ms));

// --- Auth Token Helpers ---
export const getToken = (): string | null => localStorage.getItem('authToken');
export const setToken = (token: string): void => localStorage.setItem('authToken', token);
export const clearToken = (): void => localStorage.removeItem('authToken');

// Every call to our own API carries the signed login token, so the server knows who is asking.
if (typeof window !== 'undefined' && !(window as any).__nikosokoFetchPatched) {
    (window as any).__nikosokoFetchPatched = true;
    const nativeFetch = window.fetch.bind(window);
    window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
        const token = getToken();
        if (token && url.startsWith('/api/')) {
            const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
            if (!headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`);
            return nativeFetch(input, { ...init, headers });
        }
        return nativeFetch(input, init);
    };
}

// --- Sign in ---
// The server is the only place codes are created and checked. Nothing here knows or stores a code.
const readJson = async (res: Response) => { try { return await res.json(); } catch { return null; } };
// A wrong code and a broken server must not look the same: with no readable answer, say the server is the problem.
const failText = (res: Response, data: any, fallback: string) =>
    data?.error || (!data || res.status >= 500
        ? `The server did not answer properly (error ${res.status}). Try again in a minute; if it keeps happening, tell the admin.`
        : fallback);

export const sendOtp = async (target: string): Promise<{ success: boolean; useAuthenticator?: boolean; message: string }> => {
    const res = await fetch('/api/auth/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target: String(target).trim() })
    });
    const data = await readJson(res);
    if (!res.ok) throw new Error(failText(res, data, 'We could not send a code. Try again.'));
    return { success: true, useAuthenticator: Boolean(data?.useAuthenticator), message: data?.message || 'Code sent.' };
};

export interface VerifyOtpResponse {
    success: boolean;
    user: ServiceProvider | null;
    isSuperAdmin: boolean;
    token: string;
    adminNeedsAuthenticator?: boolean;
    totpEnabled?: boolean;
}

export const verifyOtp = async (target: string, otp: string, method: 'sms' | 'totp' = 'sms'): Promise<VerifyOtpResponse> => {
    const code = otp.trim();
    if (code.length < 4) throw new Error('Enter the code.');
    const res = await fetch('/api/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target: String(target).trim(), code, method })
    });
    const data = await readJson(res);
    if (!res.ok) throw new Error(failText(res, data, 'That code did not work.'));
    setToken(data.token);
    if (data.provider) saveToProfilesIndex(data.provider);
    return {
        success: true,
        user: data.provider || null,
        isSuperAdmin: Boolean(data.isSuperAdmin),
        token: data.token,
        adminNeedsAuthenticator: Boolean(data.adminNeedsAuthenticator),
        totpEnabled: Boolean(data.totpEnabled)
    };
};

export interface Session {
    user: ServiceProvider;
    isSuperAdmin: boolean;
    adminNeedsAuthenticator: boolean;
    totpEnabled: boolean;
}

/** Restores a session from the stored token. Returns null (and forgets the token) if the server rejects it. */
export const getMyProfile = async (): Promise<Session | null> => {
    if (!getToken()) return null;
    try {
        const res = await fetch('/api/auth/me');
        if (res.status === 401 || res.status === 404) { clearToken(); return null; }
        if (!res.ok) return null;
        const data = await res.json();
        saveToProfilesIndex(data.provider);
        return { user: data.provider, isSuperAdmin: Boolean(data.isSuperAdmin), adminNeedsAuthenticator: Boolean(data.adminNeedsAuthenticator), totpEnabled: Boolean(data.totpEnabled) };
    } catch { return null; }
};

// --- Authenticator app ---
export const startAuthenticatorSetup = async (): Promise<{ secret: string; otpauthUrl: string }> => {
    const res = await fetch('/api/auth/totp/setup', { method: 'POST' });
    const data = await readJson(res);
    if (!res.ok) throw new Error(data?.error || 'Could not start setup.');
    return data;
};

export const confirmAuthenticatorSetup = async (code: string): Promise<{ backupCodes: string[]; isSuperAdmin: boolean }> => {
    const res = await fetch('/api/auth/totp/enable', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code })
    });
    const data = await readJson(res);
    if (!res.ok) throw new Error(data?.error || 'That code is not right.');
    if (data.token) setToken(data.token);
    return { backupCodes: data.backupCodes, isSuperAdmin: Boolean(data.isSuperAdmin) };
};

export const turnOffAuthenticator = async (code: string): Promise<void> => {
    const res = await fetch('/api/auth/totp/disable', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code })
    });
    if (!res.ok) throw new Error((await readJson(res))?.error || 'That code is not right.');
};

// --- Data Fetching (GET) ---
export const getProviders = async (): Promise<ServiceProvider[]> => {
    if (USE_PLATFORM) return platform.getProfessionals().catch(() => []);
    try {
        const res = await fetch('/api/providers');
        if (res.ok) {
            const data = await res.json();
            if (data && data.length > 0) {
                // Write the saved copies once, after the page has had time to paint, not once per provider.
                const keep = () => { saveProfilesIndexBulk(data); saveTable(DB_KEYS.PROVIDERS, data); };
                if (typeof requestIdleCallback === 'function') requestIdleCallback(keep); else setTimeout(keep, 300);
                return data;
            }
        }
    } catch {
        // Fallback to local
    }
    return getTable<ServiceProvider>(DB_KEYS.PROVIDERS);
};

export const getCatalogueItems = async (): Promise<CatalogueItem[]> => {
    try {
        const res = await fetch('/api/catalogue');
        if (res.ok) {
            const data = await res.json();
            if (data && data.length > 0) {
                setTimeout(() => saveTable(DB_KEYS.CATALOGUE, data), 300);
                return data;
            }
        }
    } catch {
        // Fallback
    }
    return getTable<CatalogueItem>(DB_KEYS.CATALOGUE);
};

export const getDocuments = async (): Promise<Document[]> => {
    await delay(100);
    return getTable<Document>(DB_KEYS.DOCUMENTS);
};

export const getInboxMessages = async (): Promise<InboxMessage[]> => {
    try {
        const res = await fetch('/api/messages');
        if (res.ok) {
            const data = await res.json();
            if (data && data.length > 0) {
                saveTable(DB_KEYS.MESSAGES, data);
                return data;
            }
        }
    } catch {
        // Fallback
    }
    return getTable<InboxMessage>(DB_KEYS.MESSAGES);
};

export const addInboxMessage = async (messageData: Omit<InboxMessage, 'id'>): Promise<InboxMessage> => {
    const newMessage: InboxMessage = {
        ...messageData,
        id: Date.now() * 1000 + Math.floor(Math.random() * 1000)
    };
    
    try {
        await fetch('/api/messages', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(newMessage)
        });
    } catch {
        // Local fallback
    }

    const messages = getTable<InboxMessage>(DB_KEYS.MESSAGES);
    messages.unshift(newMessage);
    saveTable(DB_KEYS.MESSAGES, messages);
    return newMessage;
};

// --- Data Creation (POST) ---
export const createProvider = async (providerData: Omit<ServiceProvider, 'id'>): Promise<ServiceProvider> => {
    const newProvider: ServiceProvider = {
        ...providerData,
        id: `sp_${Date.now()}`,
    };

    saveToProfilesIndex(newProvider);

    try {
        await fetch('/api/providers', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(newProvider)
        });
    } catch {
        // Fallback
    }

    const providers = getTable<ServiceProvider>(DB_KEYS.PROVIDERS);
    providers.push(stripPrivate(newProvider));
    saveTable(DB_KEYS.PROVIDERS, providers);
    return stripPrivate(newProvider);
};

// --- Hero banners ---
export const getHeroBanners = async (all = false): Promise<HeroBanner[]> => {
    try {
        const res = await fetch(all ? '/api/banners/all' : '/api/banners');
        return res.ok ? await res.json() : [];
    } catch { return []; }
};
export const saveHeroBanner = async (b: Partial<HeroBanner>): Promise<boolean> => {
    try {
        const res = await fetch('/api/banners', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
        return res.ok;
    } catch { return false; }
};
export const deleteHeroBanner = async (id: string): Promise<boolean> => {
    try { return (await fetch(`/api/banners/${id}`, { method: 'DELETE' })).ok; } catch { return false; }
};

// --- Referral codes ---
export const ensureReferralCodes = async (orgId: string, courses: { id: string; title: string }[]): Promise<ReferralCode[]> => {
    try {
        const res = await fetch('/api/referral-codes/ensure', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orgId, courses }) });
        return res.ok ? await res.json() : [];
    } catch { return []; }
};

// Sends a request to join the organization behind the code. Verification follows only when the organization approves.
export const redeemReferralCode = async (
    code: string, userId: string
): Promise<{ status: 'pending'; orgId: string; orgName: string; courseTitle: string | null } | { error: string }> => {
    try {
        const res = await fetch('/api/referral-codes/redeem', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, userId }) });
        const data = await res.json().catch(() => null);
        return res.ok ? data : { error: data?.error || 'That code could not be used.' };
    } catch { return { error: 'No connection. Try the code again.' }; }
};

// --- Joining an organization (a sacco) with its code ---
// The member sends the code and waits. The organization decides; only then is the member verified.
export type SaccoRequest =
    | { status: 'none' }
    | { status: 'pending' | 'approved' | 'rejected'; code: string; orgId: string; orgName: string; requestedAt?: string };

export const requestToJoinOrg = async (code: string, userId: string): Promise<{ status: 'pending'; orgName: string } | { error: string }> => {
    try {
        const res = await fetch('/api/referral-codes/request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, userId }) });
        const data = await res.json().catch(() => null);
        return res.ok ? data : { error: data?.error || 'That code could not be used.' };
    } catch { return { error: 'No connection. Try the code again.' }; }
};

export const getMySaccoRequest = async (userId: string): Promise<SaccoRequest | null> => {
    try {
        const res = await fetch(`/api/referral-codes/mine/${encodeURIComponent(userId)}`);
        return res.ok ? await res.json() : null;
    } catch { return null; }
};

export interface PendingSaccoRequest { userId: string; userName: string; userPhone: string; code: string; createdAt: string }

export const getPendingSaccoRequests = async (orgId: string): Promise<PendingSaccoRequest[]> => {
    try {
        const res = await fetch(`/api/referral-codes/pending/${encodeURIComponent(orgId)}`);
        return res.ok ? await res.json() : [];
    } catch { return []; }
};

export interface OrgMember { userId: string; userName: string; userPhone: string; service: string; code: string; courseTitle: string | null; createdAt: string }

export const getOrgMembers = async (orgId: string): Promise<OrgMember[]> => {
    try {
        const res = await fetch(`/api/referral-codes/members/${encodeURIComponent(orgId)}`);
        return res.ok ? await res.json() : [];
    } catch { return []; }
};

export const removeOrgMember = async (userId: string): Promise<{ success: true } | { error: string }> => {
    try {
        const res = await fetch('/api/referral-codes/remove', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId }) });
        const data = await res.json().catch(() => null);
        return res.ok ? { success: true } : { error: data?.error || 'That did not go through. Try again.' };
    } catch { return { error: 'No connection. Try again.' }; }
};

export const decideSaccoRequest = async (userId: string, decision: 'approve' | 'reject'): Promise<{ success: true } | { error: string }> => {
    try {
        const res = await fetch('/api/referral-codes/decide', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId, decision }) });
        const data = await res.json().catch(() => null);
        return res.ok ? { success: true } : { error: data?.error || 'That did not go through. Try again.' };
    } catch { return { error: 'No connection. Try again.' }; }
};

// --- Ratings ---
// Averages are computed on the server from real ratings; the client never calculates them.
export const submitRating = async (
    providerId: string, rating: number, comment: string, userId?: string
): Promise<{ rating: number; reviewsCount: number } | { error: string } | null> => {
    // Only OTP-verified users (who have a user id) can rate.
    if (!userId) return { error: 'Verify your phone number to rate.' };
    try {
        const res = await fetch('/api/ratings', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ providerId, rating, comment, raterKey: userId })
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) return { error: data?.error || 'Your rating was not saved.' };
        return data;
    } catch {
        return null;
    }
};

// --- Data Modification (PUT) ---
export const updateProvider = async (updatedProvider: ServiceProvider): Promise<ServiceProvider> => {
    saveToProfilesIndex(updatedProvider);

    try {
        await fetch(`/api/providers/${updatedProvider.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(updatedProvider)
        });
    } catch {
        // Fallback
    }

    // Profiles are no longer copied to Firestore: the server is the only store.
    const safe = stripPrivate(updatedProvider);

    const providers = getTable<ServiceProvider>(DB_KEYS.PROVIDERS);
    const index = providers.findIndex(p => p.id === safe.id);
    if (index > -1) {
        providers[index] = safe;
    } else {
        providers.push(safe);
    }
    saveTable(DB_KEYS.PROVIDERS, providers);
    return safe;
};

export const updateCatalogueItem = async (updatedItem: CatalogueItem): Promise<CatalogueItem> => {
    try {
        await fetch('/api/catalogue', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(updatedItem)
        });
    } catch {
        // Fallback
    }

    const items = getTable<CatalogueItem>(DB_KEYS.CATALOGUE);
    const index = items.findIndex(i => i.id === updatedItem.id);
    if (index > -1) {
        items[index] = updatedItem;
        saveTable(DB_KEYS.CATALOGUE, items);
    }
    return updatedItem;
};
export const addCatalogueItem = async (newItem: CatalogueItem): Promise<CatalogueItem> => {
    try {
        await fetch('/api/catalogue', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(newItem)
        });
    } catch (e) {
        console.error('Failed to save catalogue item to server:', e);
    }
    const items = getTable<CatalogueItem>(DB_KEYS.CATALOGUE);
    const index = items.findIndex(i => i.id === newItem.id);
    if (index > -1) {
        items[index] = newItem;
    } else {
        items.unshift(newItem);
    }
    saveTable(DB_KEYS.CATALOGUE, items);
    return newItem;
};

export const deleteCatalogueItem = async (id: string): Promise<void> => {
    try {
        await fetch(`/api/catalogue/${id}`, { method: 'DELETE' });
    } catch {
        // Fallback
    }
    const items = getTable<CatalogueItem>(DB_KEYS.CATALOGUE);
    const filtered = items.filter(i => i.id !== id);
    saveTable(DB_KEYS.CATALOGUE, filtered);
};

export const deleteProvider = async (id: string): Promise<void> => {
    try {
        await fetch(`/api/providers/${id}`, { method: 'DELETE' });
    } catch {
        // Fallback
    }
    const providers = getTable<ServiceProvider>(DB_KEYS.PROVIDERS);
    const filtered = providers.filter(p => p.id !== id);
    saveTable(DB_KEYS.PROVIDERS, filtered);
};

// --- Location Check-in & Distance API Services ---

export const recordLocationCheckIn = async (data: Partial<LocationCheckInLog> & { providerId?: string }): Promise<{ success: boolean; log: LocationCheckInLog; resolvedCoords?: any }> => {
    try {
        const res = await fetch('/api/locations/checkin', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        });
        if (res.ok) {
            return await res.json();
        }
    } catch (e) {
        console.warn('API recordLocationCheckIn failed, logging locally:', e);
    }

    const fallbackLog: LocationCheckInLog = {
        id: `chk_${Date.now()}`,
        userId: data.userId || data.providerId || 'guest',
        userName: data.userName || 'User',
        userPhone: data.userPhone || '',
        userRole: data.userRole || 'Member',
        locationName: data.locationName || 'Ruaka, Kiambu County',
        estateName: data.estateName || 'Ruaka',
        county: data.county || 'Kiambu County',
        latitude: data.latitude || -1.2065,
        longitude: data.longitude || 36.7767,
        accuracyMeters: data.accuracyMeters || 10,
        checkInType: data.checkInType || 'manual_update',
        timestamp: new Date().toISOString(),
        isActive: true
    };
    return { success: true, log: fallbackLog };
};

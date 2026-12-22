
import React, { useState, useEffect, useRef, lazy, Suspense } from 'react';
import { recalculateProvidersDistances } from './utils/geoLocations';
import * as api from './services/api';
import { 
  ServiceProvider, CatalogueItem, Document, 
  InboxMessage, CurrentPage, RatingDispute, AdminNote,
  AppBrandingConfig
} from './types';

import AuthModal from './components/AuthModal';
import SideMenu from './components/SideMenu';
import NikoSoko from './components/NikoSoko';
import Tukosoko from './components/Tukosoko';
import MyContactsView, { SavedContactItem } from './components/MyContactsView';
import SuperAdminDashboard from './components/SuperAdminDashboard';
import MessageCenterView from './components/MessageCenterView';
import ProfileView from './components/ProfileView';
import ReviewModal from './components/ReviewModal';
import SkillDashboard from './components/SkillDashboard';
import Marketplace from './components/Marketplace';
import { OctagonX, Phone, Mail, Bell, Smartphone } from 'lucide-react';
import { clearQaribuCache, prefetchQaribu } from './services/qaribuPrefetch';
const VisitorsHub = lazy(() => import('./components/qaribu/VisitorsHub'));
const DocumentsHub = lazy(() => import('./components/qaribu/documents/DocumentsHub'));
const AssetsHub = lazy(() => import('./components/qaribu/assets/AssetsHub'));
import ServiceCenters from './components/ServiceCenters';
import SaccoDashboard from './components/SaccoDashboard';
import SaccoModal from './components/SaccoModal';
import { BookingModal, BookingComingSoon, BOOKINGS_COMING_SOON } from './components/BookingModal';
import BookingsView from './components/BookingsView';
import SEOHead from './components/SEOHead';
import DesktopBannerLayout from './components/DesktopBannerLayout';
import AuthenticatorModal from './components/AuthenticatorModal';
import RegistrationFlow from './components/RegistrationFlow';

// A person tapping Call, Chat or Book on the same profile again and again is one contact, not many: the provider
// gets one notice, the view counts once and the tapper sees one short confirmation, per profile per half hour.
const CTA_DEDUPE_MS = 30 * 60 * 1000;
const CTA_RECENT_KEY = 'nikosoko_cta_recent_v1';
// The rating reminder (inbox message and banner) comes once, this long after the first contact.
const RATING_PROMPT_HOURS = 3;

const claimCtaSlot = (key: string): boolean => {
  try {
    const now = Date.now();
    const raw = JSON.parse(localStorage.getItem(CTA_RECENT_KEY) || '{}') as Record<string, number>;
    const fresh: Record<string, number> = {};
    for (const [k, t] of Object.entries(raw)) if (now - t < CTA_DEDUPE_MS) fresh[k] = t;
    if (fresh[key]) return false;
    fresh[key] = now;
    localStorage.setItem(CTA_RECENT_KEY, JSON.stringify(fresh));
    return true;
  } catch {
    return true; // storage blocked: behave as before rather than lose the notice
  }
};

// A shared profile link (nikosoko.com/profile/<id>) opens that profile. The server fills the same address in for
// search engines and link previews (seoPages.ts).
const profileIdFromPath = (pathname: string): string | null => {
  const m = pathname.match(/^\/profile\/([^/]+)\/?$/);
  if (!m) return null;
  try { return decodeURIComponent(m[1]); } catch { return null; }
};
const linkedProfileId = typeof window !== 'undefined' ? profileIdFromPath(window.location.pathname) : null;
// A scanned item sticker's "Message the owner" button opens nikosoko.com/?item=<the page's code> (Qaribu, section 31).
const linkedItemCode = (() => {
  if (typeof window === 'undefined') return null;
  const code = new URLSearchParams(window.location.search).get('item');
  return code && /^[A-Za-z0-9_-]{10,64}$/.test(code) ? code : null;
})();

function App() {
  const [currentUser, setCurrentUser] = useState<ServiceProvider | null>(() => {
    try {
      const saved = localStorage.getItem('nikosoko_cached_user');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(() => {
    return Boolean(api.getToken());
  });
  // Admin rights come only from the server, after sign-in with the authenticator app.
  const [isSuperAdmin, setIsSuperAdmin] = useState<boolean>(false);
  const [adminNeedsAuthenticator, setAdminNeedsAuthenticator] = useState<boolean>(false);
  const [totpEnabled, setTotpEnabled] = useState<boolean>(false);
  const [showAuthenticator, setShowAuthenticator] = useState<boolean>(false);
  const [currentPage, setCurrentPage] = useState<CurrentPage>(() => {
    if (linkedProfileId) return 'profile';
    if (linkedItemCode) return 'my_assets';
    try {
      const saved = localStorage.getItem('nikosoko_current_page');
      return (saved as CurrentPage) || 'home';
    } catch {
      return 'home';
    }
  });
  const [isSideMenuOpen, setIsSideMenuOpen] = useState(false);
  // An organisation sees how many people wait for it to confirm them, on the Org Console line of the side menu.
  const [orgPendingCount, setOrgPendingCount] = useState(0);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [registrationKind, setRegistrationKind] = useState<null | 'individual' | 'organization'>(null);
  const [pendingRegistration, setPendingRegistration] = useState<null | 'individual' | 'organization'>(null);
  const [saccoModalProvider, setSaccoModalProvider] = useState<ServiceProvider | null>(null);
  // With lists saved from the last visit, show the page at once and refresh behind it.
  const [isLoading, setIsLoading] = useState(() => api.getCachedProviders().length === 0);
  // Set once the first fresh lists have arrived (or failed to), so a shared profile link can be settled.
  const [dataLoaded, setDataLoaded] = useState(false);
  const [pendingProfileLink, setPendingProfileLink] = useState<string | null>(linkedProfileId);
  // Fade the splash (index.html) out once the first screen can show.
  useEffect(() => {
    if (!isLoading) (window as unknown as { hideSplash?: () => void }).hideSplash?.();
  }, [isLoading]);
  const [pendingReviews, setPendingReviews] = useState<ServiceProvider[]>([]);
  const [showReviewModal, setShowReviewModal] = useState(false);
  const [isForcedReview, setIsForcedReview] = useState(false);
  const [contactHistory, setContactHistory] = useState<{ providerId: string; contactedAt: number; postponeCount: number; snoozedUntil?: number; reminderSent?: boolean }[]>(() => {
    try {
      const saved = localStorage.getItem('nikosoko_contact_history_v2');
      if (saved) return JSON.parse(saved);
      const oldContacted = localStorage.getItem('nikosoko_contacted_provider_ids');
      if (oldContacted) {
        const ids: string[] = JSON.parse(oldContacted);
        return ids.map(id => ({ providerId: id, contactedAt: Date.now() - 3600 * 1000, postponeCount: 0 }));
      }
      return [];
    } catch {
      return [];
    }
  });
  const [ratedProviderIds, setRatedProviderIds] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('nikosoko_rated_provider_ids');
      if (saved) return JSON.parse(saved);
      if (localStorage.getItem('nikosoko_user_has_rated') === 'true') {
        const savedContacted = localStorage.getItem('nikosoko_contacted_provider_ids');
        return savedContacted ? JSON.parse(savedContacted) : [];
      }
      return [];
    } catch {
      return [];
    }
  });
  const [dismissedProviderIds, setDismissedProviderIds] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('nikosoko_dismissed_provider_ids');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [reviewModalSubtitle, setReviewModalSubtitle] = useState<string>('');
  const [reviewPostponeCount, setReviewPostponeCount] = useState<number>(0);
  const [pendingCtaAction, setPendingCtaAction] = useState<(() => void) | null>(null);
  const [providers, setProviders] = useState<ServiceProvider[]>(() => api.getCachedProviders());
  const [catalogueItems, setCatalogueItems] = useState<CatalogueItem[]>(() => api.getCachedCatalogue());
  const [documents, setDocuments] = useState<Document[]>([]);
  const [brandingConfig, setBrandingConfig] = useState<AppBrandingConfig>(() => {
    const defaultBranding: AppBrandingConfig = {
      appName: 'NikoSoko',
      tagline: "Kenya's Premier Marketplace for Trades Professionals & Services",
      appIconUrl: '/images/nikosoko-icon.jpg',
      faviconUrl: '/images/nikosoko-favicon.jpg',
      heroBannerUrl: '/images/nikosoko-hero-ticket.jpg',
      primaryColor: '#F59E0B',
      supportPhone: '+254 723 119 356',
      supportEmail: 'support@nikosoko.com'
    };
    try {
      const saved = localStorage.getItem('nikosoko_branding_config');
      if (saved) {
        const parsed = JSON.parse(saved);
        return {
          ...defaultBranding,
          ...parsed,
          appIconUrl: parsed.appIconUrl || defaultBranding.appIconUrl,
          faviconUrl: parsed.faviconUrl || defaultBranding.faviconUrl,
          heroBannerUrl: parsed.heroBannerUrl || defaultBranding.heroBannerUrl
        };
      }
      return defaultBranding;
    } catch {
      return defaultBranding;
    }
  });
  const [viewingProvider, setViewingProvider] = useState<ServiceProvider | null>(() => {
    if (linkedProfileId) return api.getCachedProviders().find(p => p.id === linkedProfileId) || null;
    try {
      const saved = localStorage.getItem('nikosoko_viewing_provider');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [selectedDocument, setSelectedDocument] = useState<Document | null>(() => {
    try {
      const saved = localStorage.getItem('nikosoko_selected_document');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [bookingTargetProvider, setBookingTargetProvider] = useState<ServiceProvider | null>(null);
  const [guestCoords, setGuestCoords] = useState<{ lat: number; lng: number } | undefined>(undefined);
  const [savedContactsMap, setSavedContactsMap] = useState<Record<string, SavedContactItem>>(() => {
    try {
      const local = localStorage.getItem('nikosoko_saved_contacts_v2');
      if (local) return JSON.parse(local);
    } catch (e) {
      console.error(e);
    }
    return {};
  });
  const [pendingBackAction, setPendingBackAction] = useState<(() => void) | null>(null);
  const [ctaToast, setCtaToast] = useState<{ id: number; show: boolean; text: string; providerId?: string } | null>(null);
  const ctaToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Dynamic Favicon, App Icon, and Document Title synchronization
  useEffect(() => {
    // The page title is set by SEOHead, so search results show the page's own title rather than the brand line.

    const faviconUrl = brandingConfig.faviconUrl || brandingConfig.appIconUrl;
    if (faviconUrl) {
      let iconLink = document.querySelector<HTMLLinkElement>("link[rel='icon']");
      if (!iconLink) {
        iconLink = document.createElement('link');
        iconLink.rel = 'icon';
        document.head.appendChild(iconLink);
      }
      iconLink.href = faviconUrl;

      let appleIconLink = document.querySelector<HTMLLinkElement>("link[rel='apple-touch-icon']");
      if (!appleIconLink) {
        appleIconLink = document.createElement('link');
        appleIconLink.rel = 'apple-touch-icon';
        document.head.appendChild(appleIconLink);
      }
      appleIconLink.href = brandingConfig.appIconUrl || faviconUrl;
    }
  }, [brandingConfig]);

  // Send the viewer's own "rate this provider" reminder ~3 hours after they
  // viewed/contacted the number, instead of instantly. Checked on load and
  // then periodically so it fires even without other app activity.
  useEffect(() => {
    const REMINDER_DELAY_HOURS = RATING_PROMPT_HOURS;

    const dispatchDueReminders = () => {
      const now = Date.now();
      setContactHistory(prev => {
        let changed = false;
        const updated = prev.map(c => {
          if (c.reminderSent) return c;
          if (ratedProviderIds.includes(c.providerId)) return c;
          if (dismissedProviderIds.includes(c.providerId)) return c;
          const hoursPassed = (now - c.contactedAt) / (1000 * 3600);
          if (hoursPassed < REMINDER_DELAY_HOURS) return c;

          const provider = providers.find(p => p.id === c.providerId);
          if (provider) {
            api.addInboxMessage({
              sender: 'team',
              text: `⭐ Thanks for contacting ${provider.name}! Click here to leave a quick 5-star rating for their service.`,
              timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
              type: 'rating_reminder',
              targetProviderId: provider.id,
              targetProviderName: provider.name,
              isActionable: true
            });
          }
          changed = true;
          return { ...c, reminderSent: true };
        });

        if (!changed) return prev;
        localStorage.setItem('nikosoko_contact_history_v2', JSON.stringify(updated));
        return updated;
      });
    };

    dispatchDueReminders();
    const interval = setInterval(dispatchDueReminders, 60 * 1000);
    return () => clearInterval(interval);
  }, [providers, ratedProviderIds, dismissedProviderIds]);

  // Single source of truth for the floating CTA toast. Cancels any pending
  // hide-timer from a previous toast before starting this one, so a stale
  // timeout can never prematurely hide a toast that replaced it.
  const showCtaToast = (text: string, providerId?: string, durationMs: number = 4000) => {
    if (ctaToastTimerRef.current) {
      clearTimeout(ctaToastTimerRef.current);
    }
    const id = Date.now();
    setCtaToast({ id, show: true, text, providerId });
    ctaToastTimerRef.current = setTimeout(() => {
      setCtaToast(prev => (prev && prev.id === id ? { ...prev, show: false } : prev));
    }, durationMs);
  };

  // Registration happens after the phone number is confirmed, so every save is tied to a signed-in person.
  const openRegistration = (kind: 'individual' | 'organization') => {
    if (isAuthenticated && currentUser) {
      setRegistrationKind(kind);
    } else {
      setPendingRegistration(kind);
      setIsAuthModalOpen(true);
    }
  };
  const handleOpenCompleteSignUp = () => openRegistration(currentUser?.accountType === 'organization' ? 'organization' : 'individual');
  const handleOpenOrgSignUp = () => openRegistration('organization');
  const handleOpenLogin = () => setIsAuthModalOpen(true);

  const saveRegistrationPatch = async (patch: Partial<ServiceProvider>) => {
    if (!currentUser) return;
    const updated = { ...currentUser, ...patch } as ServiceProvider;
    const local = api.stripPrivate(updated); // private ID details go to the server, not kept in this browser
    setCurrentUser(local);
    setProviders(prev => (prev.some(p => p.id === local.id) ? prev.map(p => (p.id === local.id ? local : p)) : [local, ...prev]));
    await api.updateProvider(updated);
  };

  const handleToggleSaveContact = (providerId: string, customLabel?: string) => {
    setSavedContactsMap(prev => {
      const next = { ...prev };
      if (next[providerId]) {
        delete next[providerId];
      } else {
        next[providerId] = {
          providerId,
          label: customLabel || '',
          savedAt: new Date().toISOString()
        };
      }
      try {
        localStorage.setItem('nikosoko_saved_contacts_v2', JSON.stringify(next));
      } catch (e) { console.error(e); }
      return next;
    });
  };

  const handleUpdateContactLabel = (providerId: string, label: string) => {
    setSavedContactsMap(prev => {
      if (!prev[providerId]) return prev;
      const next = {
        ...prev,
        [providerId]: {
          ...prev[providerId],
          label
        }
      };
      try {
        localStorage.setItem('nikosoko_saved_contacts_v2', JSON.stringify(next));
      } catch (e) { console.error(e); }
      return next;
    });
  };

  const handleRemoveContact = (providerId: string) => {
    setSavedContactsMap(prev => {
      const next = { ...prev };
      delete next[providerId];
      try {
        localStorage.setItem('nikosoko_saved_contacts_v2', JSON.stringify(next));
      } catch (e) { console.error(e); }
      return next;
    });
  };

  // Sync core application states to localStorage on change
  useEffect(() => {
    try {
      localStorage.setItem('nikosoko_current_page', currentPage);
    } catch (e) { console.error(e); }
  }, [currentPage]);

  useEffect(() => {
    try {
      if (currentUser) {
        localStorage.setItem('nikosoko_cached_user', JSON.stringify(currentUser));
      } else {
        localStorage.removeItem('nikosoko_cached_user');
      }
    } catch (e) { console.error(e); }
  }, [currentUser]);

  useEffect(() => {
    try {
      if (viewingProvider) {
        localStorage.setItem('nikosoko_viewing_provider', JSON.stringify(viewingProvider));
      } else {
        localStorage.removeItem('nikosoko_viewing_provider');
      }
    } catch (e) { console.error(e); }
  }, [viewingProvider]);

  // A shared profile link: once the fresh lists are in, show that profile, or the home screen if it is not public.
  useEffect(() => {
    if (!pendingProfileLink || !dataLoaded) return;
    const found = providers.find(p => p.id === pendingProfileLink && !p.isSuspended && (p.flagCount || 0) === 0);
    if (found) setViewingProvider(found);
    else setCurrentPage('home');
    setPendingProfileLink(null);
  }, [pendingProfileLink, dataLoaded, providers]);

  // Keep the address bar on the profile being viewed, so it can be copied and shared, and on / everywhere else.
  // Only the address changes: no history entry is added, so the back button works as before. Other addresses
  // (links handled elsewhere) are left alone.
  useEffect(() => {
    if (pendingProfileLink) return;
    const { pathname, search, hash } = window.location;
    if (pathname !== '/' && !profileIdFromPath(pathname)) return;
    const shown = currentPage === 'profile' ? (viewingProvider || currentUser) : null;
    const want = shown?.id ? `/profile/${encodeURIComponent(shown.id)}` : '/';
    if (pathname === want) return;
    try { window.history.replaceState(window.history.state, '', `${want}${search}${hash}`); } catch { /* not allowed here: keep the address */ }
  }, [currentPage, viewingProvider?.id, currentUser?.id, pendingProfileLink]);

  useEffect(() => {
    try {
      if (selectedDocument) {
        localStorage.setItem('nikosoko_selected_document', JSON.stringify(selectedDocument));
      } else {
        localStorage.removeItem('nikosoko_selected_document');
      }
    } catch (e) { console.error(e); }
  }, [selectedDocument]);

  useEffect(() => {
    let isMounted = true;

    // Safety fallback: Ensure splash screen unmounts within 2 seconds max
    const safetyTimer = setTimeout(() => {
      if (isMounted) {
        setIsLoading(false);
      }
    }, 2000);

    const loadData = async () => {
      try {
        // Ask who is signed in and fetch the lists at the same time, so neither waits for the other.
        const [session, [providersData, catalogueData, docsData]] = await Promise.all([
          api.getToken() ? api.getMyProfile().catch(() => null) : Promise.resolve(null),
          Promise.all([
            api.getProviders().catch(() => []),
            api.getCatalogueItems().catch(() => []),
            api.getDocuments().catch(() => [])
          ])
        ]);
        if (isMounted) {
          if (api.getToken() || session) {
            if (session) {
              setCurrentUser(session.user);
              setIsAuthenticated(true);
              setIsSuperAdmin(session.isSuperAdmin);
              setTotpEnabled(session.totpEnabled);
              if (session.adminNeedsAuthenticator) { setAdminNeedsAuthenticator(true); setShowAuthenticator(true); }
            } else {
              // The server did not accept the saved sign-in, so ask the person to sign in again.
              setIsAuthenticated(false);
              setCurrentUser(null);
            }
          }
          if (providersData.length) setProviders(providersData);
          if (catalogueData.length) setCatalogueItems(catalogueData);
          if (docsData.length) setDocuments(docsData);
        }
      } catch (error) { 
        console.error("Failed to load data", error); 
      } finally { 
        if (isMounted) {
          setIsLoading(false); 
          setDataLoaded(true);
          clearTimeout(safetyTimer);
        }
      }
    };
    loadData();

    return () => {
      isMounted = false;
      clearTimeout(safetyTimer);
    };
  }, []);

  const gateAuth = (action: () => void) => {
    if (!isAuthenticated) handleOpenLogin();
    else action();
  };

  const handleOpenSideMenu = () => {
    gateAuth(() => setIsSideMenuOpen(true));
  };

  // A code sends a request to join the organization; the user is verified only when the organization approves.
  const applyReferralCode = async (user: ServiceProvider, code?: string) => {
    const clean = (code || '').trim();
    if (!clean) return;
    const result = await api.redeemReferralCode(clean, user.id);
    if ('error' in result) {
      alert(result.error);
      return;
    }
    // The organization approves the request; the badge appears then, set by the server.
    alert(`Request sent to ${result.orgName}${result.courseTitle ? ` (${result.courseTitle})` : ''}. You get the Verified badge once they approve you.`);
  };

  const handleLogin = (data: any, phone: string, nickname?: string, fullProfile?: Partial<ServiceProvider>) => {
    if (data?.success && pendingRegistration) {
      setRegistrationKind(pendingRegistration);
      setPendingRegistration(null);
    } else if (data?.success && data.user && !data.user.isProfileCompleted && /^User \d+$/.test(data.user.name || '')) {
      // First time here: offer to fill in the profile. They can finish later.
      setRegistrationKind('individual');
    }
    if (data.success && data.user) {
        const userToSet = { ...data.user, ...(fullProfile || {}) };
        setCurrentUser(userToSet);
        setIsAuthenticated(true);
        setIsSuperAdmin(Boolean(data.isSuperAdmin));
        setTotpEnabled(Boolean(data.totpEnabled));
        if (data.token) api.setToken(data.token);
        if (data.adminNeedsAuthenticator) { setAdminNeedsAuthenticator(true); setShowAuthenticator(true); }
        api.updateProvider(userToSet).catch(() => {});
        // Phone numbers are sent only to signed-in people, so reload the directory now that they are.
        api.getProviders().then(list => { if (list.length) setProviders(list); }).catch(() => {});
        setIsAuthModalOpen(false);
    } else if (data.success && !data.user) {
        setIsAuthenticated(true); 
        if (data.token) api.setToken(data.token);
        setIsSuperAdmin(Boolean(data.isSuperAdmin));
        setTotpEnabled(Boolean(data.totpEnabled));
        if (data.adminNeedsAuthenticator) { setAdminNeedsAuthenticator(true); setShowAuthenticator(true); }

        if (currentUser && fullProfile) {
            // Updating existing logged-in guest user with full profile
            const updatedUser: ServiceProvider = {
                ...currentUser,
                ...fullProfile,
                isProfileCompleted: true,
                isVerified: currentUser.isVerified
            };
            setCurrentUser(updatedUser);
            api.updateProvider(updatedUser).then(() => applyReferralCode(updatedUser, fullProfile.referralCode)).catch(() => {});
            setProviders(prev => prev.map(p => p.id === updatedUser.id ? updatedUser : p));
            if (!providers.some(p => p.id === updatedUser.id)) {
                setProviders(prev => [updatedUser, ...prev]);
            }
        } else if (fullProfile) {
            const newUser: ServiceProvider = { 
                id: `usr_${Date.now()}`, 
                name: fullProfile.name || nickname || 'Member', 
                phone: fullProfile.phone || phone, 
                service: fullProfile.service || 'Trades Professional', 
                avatarUrl: fullProfile.avatarUrl || `https://ui-avatars.com/api/?name=${encodeURIComponent(fullProfile.name || nickname || 'U')}&background=random`,
                coverImageUrl: fullProfile.coverImageUrl || 'https://images.unsplash.com/photo-1556912173-3bb406ef7e77?q=80&w=800', 
                isVerified: false,
                rating: 0,
                distanceKm: 0,
                hourlyRate: fullProfile.hourlyRate ?? 0,
                rateType: fullProfile.rateType || 'per hour', 
                currency: 'Ksh', 
                about: fullProfile.about || '', 
                works: [], 
                category: fullProfile.category || 'TECHNICAL', 
                location: fullProfile.location || 'Nairobi, Kenya', 
                isOnline: true,
                accountType: fullProfile.accountType || 'individual', 
                referralCode: fullProfile.referralCode || '',
                shopDetails: fullProfile.shopDetails ? { operatingHours: fullProfile.shopDetails.operatingHours } : undefined,
                flagCount: 0, 
                views: 0, 
                cta: fullProfile.cta || ['call', 'whatsapp', 'book', 'save'],
                isProfileCompleted: fullProfile.isProfileCompleted ?? true
            };
            setCurrentUser(newUser);
            api.createProvider(newUser).then(() => applyReferralCode(newUser, fullProfile.referralCode)).catch(() => {});
            setProviders(prev => [newUser, ...prev]);
        } else {
            // Guest Mode
            const newUser: ServiceProvider = { 
                id: `guest_${Date.now()}`, 
                name: nickname && nickname.trim() ? nickname.trim() : 'Guest Member', 
                phone, 
                service: 'Guest', 
                avatarUrl: `https://ui-avatars.com/api/?name=${encodeURIComponent(nickname || 'Guest')}&background=random`,
                coverImageUrl: 'https://images.unsplash.com/photo-1556912173-3bb406ef7e77?q=80&w=800', 
                isVerified: false, 
                rating: 0, 
                distanceKm: 0, 
                hourlyRate: 0,
                rateType: 'per hour', 
                currency: 'Ksh', 
                about: 'Guest Account', 
                works: [], 
                category: 'PERSONAL', 
                location: 'Kenya', 
                isOnline: true,
                accountType: 'individual', 
                flagCount: 0, 
                views: 0, 
                cta: [],
                isProfileCompleted: false
            };
            setCurrentUser(newUser);
            api.createProvider(newUser).catch(() => {});
        }
        setIsAuthModalOpen(false);
    }
  };

  useEffect(() => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const { latitude, longitude } = position.coords;
        if (isAuthenticated && currentUser?.id) {
          const updatedUser = { ...currentUser, latitude, longitude };
          setCurrentUser(updatedUser);
          api.updateProvider(updatedUser).catch(() => {});
          setProviders(prev => recalculateProvidersDistances(
            prev.map(p => p.id === updatedUser.id ? updatedUser : p),
            '',
            { lat: latitude, lng: longitude }
          ));
        } else {
          // Guests aren't signed in, so there's no profile to persist to —
          // just keep the live coords for distance calculations this session.
          setGuestCoords({ lat: latitude, lng: longitude });
        }
      },
      (error) => {
        console.warn('Geolocation unavailable, using saved location:', error.message);
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }
    );
  }, [isAuthenticated, currentUser?.id]);

  // For someone who has used Qaribu before, fetch its first screens while they are still on the home page.
  useEffect(() => {
    if (!isAuthenticated) return;
    const t = window.setTimeout(prefetchQaribu, 1500);
    return () => window.clearTimeout(t);
  }, [isAuthenticated]);

  const handleLogout = () => {
    clearQaribuCache();
    setCurrentUser(null);
    setIsAuthenticated(false);
    setIsSuperAdmin(false);
    setTotpEnabled(false);
    setAdminNeedsAuthenticator(false);
    setShowAuthenticator(false);
    api.clearToken();
    try {
      localStorage.removeItem('nikosoko_cached_user');
      localStorage.removeItem('nikosoko_viewing_provider');
      localStorage.removeItem('nikosoko_viewing_catalogue_provider');
      localStorage.removeItem('nikosoko_selected_document');
      localStorage.setItem('nikosoko_current_page', 'home');
    } catch (e) {
      console.error(e);
    }
    setCurrentPage('home');
  };

  const handleApproveSaccoRequest = (orgId: string, userId: string) => {
    setProviders(prev => prev.map(p => {
      if (p.id === userId) {
        const updated = {
          ...p,
          isSaccoVerified: true,
          saccoMember: p.saccoMember ? {
            ...p.saccoMember,
            status: 'Confirmed' as const,
            confirmedAt: new Date().toISOString()
          } : {
            saccoId: orgId,
            saccoName: 'Registered Sacco',
            saccoCode: '',
            status: 'Confirmed' as const,
            requestedAt: new Date().toISOString(),
            confirmedAt: new Date().toISOString()
          }
        };
        if (currentUser?.id === userId) {
          setCurrentUser(updated);
        }
        if (viewingProvider?.id === userId) {
          setViewingProvider(updated);
        }
        return updated;
      }
      if (p.id === orgId) {
        const updatedRequests = (p.joinRequests || []).map(r => r.userId === userId ? { ...r, status: 'Approved' as const } : r);
        const updatedOrg = { ...p, joinRequests: updatedRequests };
        if (viewingProvider?.id === orgId) {
          setViewingProvider(updatedOrg);
        }
        return updatedOrg;
      }
      return p;
    }));
  };

  const handleRejectSaccoRequest = (orgId: string, userId: string) => {
    setProviders(prev => prev.map(p => {
      if (p.id === userId) {
        const updated = {
          ...p,
          isSaccoVerified: false,
          saccoMember: p.saccoMember ? { ...p.saccoMember, status: 'Rejected' as const } : undefined
        };
        if (currentUser?.id === userId) {
          setCurrentUser(updated);
        }
        if (viewingProvider?.id === userId) {
          setViewingProvider(updated);
        }
        return updated;
      }
      if (p.id === orgId) {
        const updatedRequests = (p.joinRequests || []).map(r => r.userId === userId ? { ...r, status: 'Rejected' as const } : r);
        const updatedOrg = { ...p, joinRequests: updatedRequests };
        if (viewingProvider?.id === orgId) {
          setViewingProvider(updatedOrg);
        }
        return updatedOrg;
      }
      return p;
    }));
  };

  const handleDisputeRating = (providerId: string, reviewerName: string, rating: number, comment: string, disputeReason: string) => {
    const targetProvider = providers.find(p => p.id === providerId);
    if (!targetProvider) return;

    const saccoId = targetProvider.saccoMember?.saccoId;
    const disputeId = `dsp_${Date.now()}`;
    const timestamp = new Date().toISOString().replace('T', ' ').slice(0, 16);

    const dispute: RatingDispute = {
      id: disputeId,
      providerId,
      providerName: targetProvider.name,
      reviewerName,
      originalRating: rating,
      comment,
      disputeReason,
      status: 'Pending',
      createdAt: new Date().toISOString()
    };

    const caseNote: AdminNote = {
      id: `case_${Date.now()}`,
      authorName: targetProvider.name,
      authorRole: targetProvider.role || 'Provider',
      authorEmail: targetProvider.email || `${targetProvider.phone}@nikosoko.com`,
      content: `🚨 CASE RAISED BY USER: Rating Dispute Submitted.\nReason: "${disputeReason}"\nOriginal Reviewer: ${reviewerName} (${rating}★)\nComment: "${comment || 'N/A'}"`,
      createdAt: new Date().toISOString(),
      signature: `System Logged Case • User Ticket #${disputeId.slice(-6)} • ${timestamp}`
    };

    setProviders(prev => prev.map(p => {
      // Update target provider with dispute and admin note
      if (p.id === providerId) {
        const updated = {
          ...p,
          ratingDisputes: [dispute, ...(p.ratingDisputes || [])],
          adminNotes: [caseNote, ...(p.adminNotes || [])]
        };
        if (viewingProvider?.id === providerId) setViewingProvider(updated);
        return updated;
      }
      // If SACCO exists, also mirror dispute to SACCO org
      if (saccoId && p.id === saccoId) {
        return {
          ...p,
          ratingDisputes: [dispute, ...(p.ratingDisputes || [])]
        };
      }
      return p;
    }));
  };

  const handleResolveDispute = (targetId: string, disputeId: string, action: 'resolve' | 'dismiss') => {
    setProviders(prev => prev.map(p => {
      const hasDispute = (p.ratingDisputes || []).some(d => d.id === disputeId);
      if (p.id === targetId || hasDispute) {
        const updatedDisputes = (p.ratingDisputes || []).map(d => {
          if (d.id === disputeId) {
            return {
              ...d,
              status: action === 'resolve' ? ('Resolved' as const) : ('Dismissed' as const),
              resolutionNote: action === 'resolve' ? 'Resolved by Admin Arbitration' : 'Dismissed after admin review'
            };
          }
          return d;
        });
        const updatedOrg = { ...p, ratingDisputes: updatedDisputes };
        if (viewingProvider?.id === p.id) setViewingProvider(updatedOrg);
        return updatedOrg;
      }
      return p;
    }));
  };

  const handleNavigate = (page: CurrentPage) => {
      if (page === 'login') {
          setIsAuthModalOpen(true);
          return;
      }
      if (page === 'profile') {
          if (currentUser) {
              setViewingProvider(currentUser);
          }
          setCurrentPage('profile');
          return;
      }
      if (page === 'skill_id') {
          gateAuth(() => setCurrentPage('skill_id'));
          return;
      }
      if (page === 'messages') {
          gateAuth(() => setCurrentPage(page));
      } else {
          setCurrentPage(page);
      }
  };

  const handleVerifyCatalogueItem = (itemId: string, isVerified: boolean) => {
      setCatalogueItems(prev => prev.map(item => item.id === itemId ? { ...item, isVerified } : item));
  };

  const handleDeleteCatalogueItem = async (itemId: string) => {
      await api.deleteCatalogueItem(itemId);
      setCatalogueItems(prev => prev.filter(item => item.id !== itemId));
  };

  const handleSaveBrandingAdmin = (config: AppBrandingConfig) => {
    setBrandingConfig(config);
    try {
      localStorage.setItem('nikosoko_branding_config', JSON.stringify(config));
    } catch (e) {
      console.error(e);
    }
  };


  const recordContact = (providerId: string) => {
      setContactHistory(prev => {
          const existing = prev.find(c => c.providerId === providerId);
          if (existing) return prev;
          const updated = [{ providerId, contactedAt: Date.now(), postponeCount: 0 }, ...prev];
          localStorage.setItem('nikosoko_contact_history_v2', JSON.stringify(updated));
          return updated;
      });
  };

  const handleBackWithReviewCheck = (onConfirmBack: () => void) => {
      // Navigation & CTA interactions must remain fast and non-blocking
      onConfirmBack();
  };

  const handleCtaInteraction = (provider: ServiceProvider, actionType: string = 'contact', actionCallback?: () => void): boolean => {
      if (!provider || !provider.id) return false;

      // Someone opening their own profile's buttons is not a customer contact.
      if (currentUser?.id === provider.id) {
          if (actionCallback) actionCallback();
          return true;
      }

      // Record contact timestamp for the post-service rating reminder (first contact only)
      recordContact(provider.id);

      // The same person on the same profile within half an hour: nothing more to announce.
      const tapperKey = currentUser?.id || 'guest';
      if (!claimCtaSlot(`${tapperKey}:${provider.id}:${actionType}`)) {
          if (actionCallback) actionCallback();
          return true;
      }

      // Update provider view count
      setProviders(prev => prev.map(p => p.id === provider.id ? { ...p, views: (p.views || 0) + 1 } : p));

      // One notice for the provider's inbox. The tapper's own rating reminder comes later (see the reminder effect).
      const tapperName = currentUser?.name || 'A customer';
      const providerMsg: Omit<InboxMessage, 'id'> = {
          sender: 'team',
          text: `🔔 ${tapperName} contacted you. Click here to send them a rating reminder.`,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          type: 'cta_tap',
          targetProviderId: provider.id,
          targetProviderName: provider.name,
          ctaType: actionType,
          tapperName,
          isActionable: true
      };
      api.addInboxMessage(providerMsg);

      // One short confirmation for the tapper, and none while the rating banner is already on screen.
      if (!(active6HourProvider && active6HourItem)) {
          showCtaToast(`✓ ${provider.name} has been notified`, provider.id, 3000);
      }

      if (actionCallback) actionCallback();
      return true;
  };

  useEffect(() => {
    const orgId = currentUser?.accountType === 'organization' ? currentUser.id : '';
    if (!orgId) { setOrgPendingCount(0); return; }
    let live = true;
    void api.getPendingSaccoRequests(orgId).then(rows => { if (live) setOrgPendingCount(rows.length); });
    return () => { live = false; };
  }, [currentUser?.id, currentUser?.accountType, isSideMenuOpen, currentPage]);

  const handleUpdateProviderAdmin = async (provider: ServiceProvider) => {
      const saved = await api.updateProvider(provider);
      setProviders(prev => prev.map(p => p.id === saved.id ? saved : p));
      if (currentUser?.id === saved.id) setCurrentUser(saved);
  };

  const handleUpdateCatalogueItem = async (updatedItem: any) => {
      await api.updateCatalogueItem(updatedItem);
      setCatalogueItems(prev => prev.map(i => i.id === updatedItem.id ? updatedItem : i));
  };

  const handleDeleteProviderAdmin = async (id: string) => {
      await api.deleteProvider(id);
      setProviders(prev => prev.filter(p => p.id !== id));
  };

  const publicProviders = React.useMemo(() => {
    // The admin account stays out of the public lists, also where an older copy is still saved in the browser.
    return providers.filter(p => !p.isSuspended && (p.flagCount || 0) === 0 && (p.role !== 'SuperAdmin' || p.id === currentUser?.id));
  }, [providers, currentUser?.id]);

  const renderContent = () => {
    // While the first data loads, the splash in index.html stays on top; this black page sits under it.
    if (isLoading) return <div className="h-screen bg-black" />;

    // SUSPENDED USER BLOCK SCREEN
    if (currentUser && (currentUser.isSuspended || (currentUser.flagCount || 0) > 0)) {
      return (
        <div className="min-h-screen bg-neutral-950 text-white flex items-center justify-center p-4 font-sans">
          <div className="bg-neutral-900 border-2 border-red-500 rounded-2xl max-w-lg w-full p-6 text-center space-y-5 shadow-raised">
            <div className="w-16 h-16 bg-red-500/20 text-red-500 border-2 border-red-500 rounded-full flex items-center justify-center mx-auto">
              <OctagonX className="w-8 h-8" aria-hidden="true" />
            </div>
            
            <div className="space-y-2">
              <h1 className="text-xl font-black uppercase text-white tracking-wide">Account Suspended</h1>
              <div className="bg-red-950/70 border border-red-800 p-3 rounded-xl text-left text-xs text-red-200">
                <span className="font-bold uppercase block text-red-400 text-2xs">Reason for Suspension:</span>
                <p className="mt-0.5 font-medium italic">"{currentUser.suspendedReason || 'Account flagged by system administration'}"</p>
              </div>
            </div>

            <p className="text-xs text-neutral-300 leading-relaxed font-medium">
              Your account has been suspended by system administration. Suspended accounts are hidden from public view and cannot access platform services.
            </p>

            <div className="bg-neutral-950 p-3 rounded-xl border border-neutral-800 text-left text-2xs font-mono text-neutral-400 space-y-1">
              <p className="text-neutral-200 font-bold uppercase">To appeal or request unsuspension:</p>
              <p className="flex items-center gap-1.5"><Phone className="w-3.5 h-3.5" aria-hidden="true" /><span>Phone: {brandingConfig.supportPhone || '+254 723 119 356'}</span></p>
              <p className="flex items-center gap-1.5"><Mail className="w-3.5 h-3.5" aria-hidden="true" /><span>Email: {brandingConfig.supportEmail || 'support@nikosoko.com'}</span></p>
            </div>

            <button
              onClick={handleLogout}
              className="w-full py-3 bg-red-600 hover:bg-red-700 text-white text-xs font-black uppercase tracking-wider rounded-xl transition-all cursor-pointer shadow-lg"
            >
              Log Out & Exit
            </button>
          </div>
        </div>
      );
    }

    switch (currentPage) {
      case 'qaribu_gate':
        return <Suspense fallback={<p className="p-6 text-center text-neutral-500">Loading…</p>}><VisitorsHub isAuthenticated={isAuthenticated} onSignIn={() => setIsAuthModalOpen(true)} onBack={() => setCurrentPage('home')} /></Suspense>;
      case 'my_invoice':
        return <Suspense fallback={<p className="p-6 text-center text-neutral-500">Loading…</p>}><DocumentsHub start="received" isAuthenticated={isAuthenticated} onSignIn={() => setIsAuthModalOpen(true)} onBack={() => setCurrentPage('home')} onOpenAssets={() => setCurrentPage('my_assets')} /></Suspense>;
      case 'my_assets':
        return <Suspense fallback={<p className="p-6 text-center text-neutral-500">Loading…</p>}><AssetsHub startItemCode={linkedItemCode} isAuthenticated={isAuthenticated} onSignIn={() => setIsAuthModalOpen(true)} onBack={() => setCurrentPage('home')} /></Suspense>;
      case 'service_centers':
        return (
          <ServiceCenters
            providers={publicProviders}
            catalogueItems={catalogueItems}
            onSelectProvider={(p) => { setViewingProvider(p); setCurrentPage('profile'); }}
            onInitiateContact={(p) => handleCtaInteraction(p)}
            onBack={() => setCurrentPage('home')}
          />
        );
      case 'marketplace':
        return (
          <Marketplace
            providers={publicProviders}
            catalogueItems={catalogueItems}
            isAuthenticated={isAuthenticated}
            onAuthClick={() => setIsAuthModalOpen(true)}
            onInitiateContact={(p) => handleCtaInteraction(p)}
            onSelectProvider={(p) => { setViewingProvider(p); setCurrentPage('profile'); }}
            onBack={() => setCurrentPage('home')}
          />
        );
      case 'home':
      case 'tukosoko':
        return (
          <NikoSoko 
            providers={publicProviders} 
            catalogueItems={catalogueItems}
            onSelectProvider={(p) => { setViewingProvider(p); setCurrentPage('profile'); }} 
            searchTerm={""} 
            setSearchTerm={() => {}} 
            onBack={handleOpenSideMenu} 
            onMessagesClick={() => gateAuth(() => setCurrentPage('messages'))} 
            hasNewMessages={false} 
            onNavigate={handleNavigate} 
            currentUser={currentUser}
            guestCoords={guestCoords}
            onViewSacco={(p) => setSaccoModalProvider(p)}
            isAuthenticated={isAuthenticated}
            onAuthClick={() => setIsAuthModalOpen(true)}
            onInitiateContact={(p) => handleCtaInteraction(p)}
            onBookProvider={(p) => setBookingTargetProvider(p)}
          />
        );
      case 'sellService':
        return (
          <Tukosoko 
            items={catalogueItems} 
            providers={publicProviders} 
            currentUser={currentUser}
            initialViewMode="sellService"
            onAddCatalogueItem={(newItem) => { setCatalogueItems(prev => [newItem, ...prev]); api.addCatalogueItem(newItem); }}
            onSelectProvider={(p) => { setViewingProvider(p); setCurrentPage('profile'); }} 
            onBack={() => setCurrentPage('tukosoko')} 
            onMessagesClick={() => gateAuth(() => setCurrentPage('messages'))} 
            hasNewMessages={false} 
            onNavigate={handleNavigate}
            isAuthenticated={isAuthenticated}
            onAuthClick={() => setIsAuthModalOpen(true)}
            onInitiateContact={(p) => handleCtaInteraction(p)}
            onBookProvider={(p) => setBookingTargetProvider(p)}
          />
        );
      case 'profile': {
        // Opening a shared profile link that is not in the saved lists: wait for the fresh ones.
        if (pendingProfileLink && !viewingProvider) return <div className="h-screen bg-black" />;
        const profileToView = viewingProvider || currentUser;
        return profileToView ? (
          <ProfileView 
            profileData={profileToView} 
            isOwner={currentUser?.id === profileToView.id} 
            isAuthenticated={isAuthenticated} 
            isSuperAdmin={isSuperAdmin} 
            currentUserPhone={currentUser?.phone} 
            onBack={() => handleBackWithReviewCheck(() => setCurrentPage('home'))} 
            onLogout={handleLogout} 
            onUpdate={(u) => { 
              setViewingProvider(u); 
              if (currentUser?.id === u.id) setCurrentUser(u);
              setProviders(prev => prev.map(p => p.id === u.id ? u : p)); 
              api.updateProvider(u);
            }} 
            onDelete={() => {}} 
            onContactClick={() => setIsAuthModalOpen(true)} 
            onInitiateContact={() => handleCtaInteraction(profileToView)} 
            savedContacts={Object.keys(savedContactsMap)} 
            onToggleSaveContact={(id) => handleToggleSaveContact(id)} 
            catalogueItems={catalogueItems.filter(i => i.providerId === profileToView.id)} 
            onUpdateCatalogueItem={handleUpdateCatalogueItem}
            onDeleteCatalogueItem={handleDeleteCatalogueItem}
            onBook={() => setBookingTargetProvider(profileToView)} 
            onJoin={() => {}} 
            isFlaggedByUser={false} 
            onFlag={(reason) => profileToView && handleFlagProvider(profileToView.id, reason)} 
            allDocuments={documents} 
            onViewDocument={(d) => { setSelectedDocument(d); }} 
            onNavigate={handleNavigate}
            onViewSaccoModal={(p) => setSaccoModalProvider(p)}
            onApproveSaccoMember={handleApproveSaccoRequest}
            onRejectSaccoMember={handleRejectSaccoRequest}
            onDisputeRating={handleDisputeRating}
            onResolveDispute={handleResolveDispute}
          />
        ) : null;
      }
      case 'sacco_dashboard':
        return (
          <SaccoDashboard 
            currentUser={currentUser} 
            providers={providers} 
            onBack={() => setCurrentPage('home')} 
            onUpdateProvider={handleUpdateProviderAdmin} 
            onApproveSaccoMember={handleApproveSaccoRequest} 
            onRejectSaccoMember={handleRejectSaccoRequest} 
            onResolveDispute={handleResolveDispute} 
          />
        );
      case 'skill_id':
        return <SkillDashboard currentUser={currentUser} onBack={() => setCurrentPage('home')} onNavigate={handleNavigate} onUpdateUser={(u: ServiceProvider) => { setCurrentUser(u); setProviders(prev => prev.map(p => p.id === u.id ? u : p)); }} onBookProvider={(p: ServiceProvider) => setBookingTargetProvider(p)} />;
      case 'messages':
        return (
          <MessageCenterView 
            onBack={() => setCurrentPage('home')} 
            currentUser={currentUser} 
            onOpenCompleteSignUp={handleOpenCompleteSignUp}
            onSnoozePrompt={(providerId) => snoozeRatingPrompt(providerId, 6)}
            onOpenReviewModal={(providerId) => {
              const found = providers.find(p => p.id === providerId);
              if (found) {
                snoozeRatingPrompt(found.id, 6);
                setPendingReviews([found]);
                setReviewModalSubtitle(`Rating request for ${found.name}`);
                setIsForcedReview(false);
                setShowReviewModal(true);
              }
            }}
          />
        );
      case 'mycontacts':
        return (
          <MyContactsView 
            savedContactsMap={savedContactsMap} 
            providers={providers} 
            onSelectContact={(p) => { setViewingProvider(p); setCurrentPage('profile'); }} 
            onUpdateLabel={handleUpdateContactLabel} 
            onRemoveContact={handleRemoveContact} 
            onBack={() => handleBackWithReviewCheck(() => setCurrentPage('home'))} 
            onInitiateContact={(p) => { handleCtaInteraction(p); return true; }} 
            onBookProvider={(p) => setBookingTargetProvider(p)}
          />
        );
      case 'bookings':
        return (
          <BookingsView
            currentUser={currentUser}
            providers={providers}
            onBack={() => handleBackWithReviewCheck(() => setCurrentPage('home'))}
            onNavigate={(page) => handleNavigate(page)}
            onSelectProvider={(p) => { setViewingProvider(p); setCurrentPage('profile'); }}
            onUpdateCurrentUser={(updated) => {
              setCurrentUser(updated);
              localStorage.setItem('nikosoko_cached_user', JSON.stringify(updated));
            }}
          />
        );
      case 'admin':
        return <SuperAdminDashboard 
          onBack={() => setCurrentPage('home')} 
          providers={providers} 
          onUpdateProvider={handleUpdateProviderAdmin} 
          onDeleteProvider={handleDeleteProviderAdmin} 
          onViewProvider={(p) => { setViewingProvider(p); setCurrentPage('profile'); }} 
          categories={Array.from(new Set(providers.map(p => p.category))).filter(Boolean)} 
          onAddCategory={() => {}} 
          onDeleteCategory={() => {}} 
          onBroadcast={() => {}} 
          onCreateOrganization={() => {}} 
          onApproveRequest={() => {}} 
          onRejectRequest={() => {}} 
          catalogueItems={catalogueItems}
          onVerifyCatalogueItem={handleVerifyCatalogueItem}
          onDeleteCatalogueItem={handleDeleteCatalogueItem}
          brandingConfig={brandingConfig}
          onSaveBrandingConfig={handleSaveBrandingAdmin}
        />;
      default:
        return <NikoSoko providers={providers} catalogueItems={catalogueItems} brandingConfig={brandingConfig} onSelectProvider={(p) => { setViewingProvider(p); setCurrentPage('profile'); }} searchTerm={""} setSearchTerm={() => {}} onBack={handleOpenSideMenu} onMessagesClick={() => gateAuth(() => setCurrentPage('messages'))} hasNewMessages={false} onNavigate={handleNavigate} currentUser={currentUser} guestCoords={guestCoords} />;
    }
  };

  const snoozeRatingPrompt = (providerId: string, snoozeHours: number = 6) => {
      const now = Date.now();
      const snoozedUntil = now + snoozeHours * 3600 * 1000;
      setContactHistory(prev => {
          const existing = prev.find(c => c.providerId === providerId);
          let updated;
          if (existing) {
              updated = prev.map(c => c.providerId === providerId ? { ...c, contactedAt: now, snoozedUntil, postponeCount: Math.min(3, (c.postponeCount || 0) + 1) } : c);
          } else {
              updated = [{ providerId, contactedAt: now, snoozedUntil, postponeCount: 1 }, ...prev];
          }
          localStorage.setItem('nikosoko_contact_history_v2', JSON.stringify(updated));
          return updated;
      });
  };

  const handleCloseReviewModal = () => {
      const currentPending = pendingReviews[0];
      if (currentPending) {
          snoozeRatingPrompt(currentPending.id, 6);
      }
      setIsForcedReview(false);
      setShowReviewModal(false);
      if (pendingCtaAction) {
          const action = pendingCtaAction;
          setPendingCtaAction(null);
          action();
      } else if (pendingBackAction) {
          const action = pendingBackAction;
          setPendingBackAction(null);
          action();
      }
  };

  const handlePostponeReview = () => {
      const currentPending = pendingReviews[0];
      if (currentPending) {
          snoozeRatingPrompt(currentPending.id, 6);
          showCtaToast("Prompt snoozed for 6 hours. Will return if rating action remains uncompleted.");
      }

      setShowReviewModal(false);

      if (pendingCtaAction) {
          const action = pendingCtaAction;
          setPendingCtaAction(null);
          action();
      } else if (pendingBackAction) {
          const action = pendingBackAction;
          setPendingBackAction(null);
          action();
      }
  };

  const handleSmsPostpone = (providerId: string) => {
      snoozeRatingPrompt(providerId, 6);
      showCtaToast("Prompt window snoozed. Will return in 6 hours if rating action remains uncompleted.");
  };

  const handleRateProvider = (providerId: string, rating: number, comment: string) => {
      const newRated = Array.from(new Set([...ratedProviderIds, providerId]));
      setRatedProviderIds(newRated);
      localStorage.setItem('nikosoko_rated_provider_ids', JSON.stringify(newRated));

      api.submitRating(providerId, rating, comment, currentUser?.id).then(result => {
          if (!result || 'error' in result) return;
          setProviders(prev => prev.map(p => p.id === providerId
              ? { ...p, rating: result.rating, reviewsCount: result.reviewsCount, ratingCount: result.reviewsCount }
              : p));
      });

      setContactHistory(prev => {
          const updated = prev.filter(c => c.providerId !== providerId);
          localStorage.setItem('nikosoko_contact_history_v2', JSON.stringify(updated));
          return updated;
      });


      const updatedPending = pendingReviews.filter(p => p.id !== providerId);
      setPendingReviews(updatedPending);

      if (updatedPending.length === 0) {
          setShowReviewModal(false);
          if (pendingCtaAction) {
              const action = pendingCtaAction;
              setPendingCtaAction(null);
              action();
          } else if (pendingBackAction) {
              const action = pendingBackAction;
              setPendingBackAction(null);
              action();
          }
      }
  };

  const handleFlagProvider = (providerId: string, reason: string) => {
      const newRated = Array.from(new Set([...ratedProviderIds, providerId]));
      setRatedProviderIds(newRated);
      localStorage.setItem('nikosoko_rated_provider_ids', JSON.stringify(newRated));

      setProviders(prev => prev.map(p => p.id === providerId ? { ...p, flagCount: (p.flagCount || 0) + 1 } : p));
      
      setContactHistory(prev => {
          const updated = prev.filter(c => c.providerId !== providerId);
          localStorage.setItem('nikosoko_contact_history_v2', JSON.stringify(updated));
          return updated;
      });


      const updatedPending = pendingReviews.filter(p => p.id !== providerId);
      setPendingReviews(updatedPending);

      if (updatedPending.length === 0) {
          setShowReviewModal(false);
          if (pendingCtaAction) {
              const action = pendingCtaAction;
              setPendingCtaAction(null);
              action();
          } else if (pendingBackAction) {
              const action = pendingBackAction;
              setPendingBackAction(null);
              action();
          }
      }
      alert("Profile flagged successfully. Thank you for your feedback.");
  };

  const handleNeverHappened = (providerId: string) => {
      const newDismissed = Array.from(new Set([...dismissedProviderIds, providerId]));
      setDismissedProviderIds(newDismissed);
      localStorage.setItem('nikosoko_dismissed_provider_ids', JSON.stringify(newDismissed));

      setContactHistory(prev => {
          const updated = prev.filter(c => c.providerId !== providerId);
          localStorage.setItem('nikosoko_contact_history_v2', JSON.stringify(updated));
          return updated;
      });


      const updatedPending = pendingReviews.filter(p => p.id !== providerId);
      setPendingReviews(updatedPending);

      if (updatedPending.length === 0) {
          setShowReviewModal(false);
      }
  };

  const active6HourItem = contactHistory.find(c => {
      if (ratedProviderIds.includes(c.providerId)) return false;
      if (dismissedProviderIds.includes(c.providerId)) return false;
      const now = Date.now();
      if (c.snoozedUntil && now < c.snoozedUntil) return false;
      const hoursPassed = (now - c.contactedAt) / (1000 * 3600);
      return hoursPassed >= RATING_PROMPT_HOURS;
  });

  const active6HourProvider = active6HourItem ? providers.find(p => p.id === active6HourItem.providerId) : null;

  return (
    <>
      {/* SEOHead and AuthModal render outside DesktopBannerLayout, not as its
          children: on desktop that component shows a landing page instead of
          the app and skips its children entirely, but Sign Up/Sign In must
          still work there, and the page's meta tags should always be set. */}
      <SEOHead provider={currentPage === 'profile' ? (viewingProvider || currentUser) : null} />
      <DesktopBannerLayout
        currentUser={currentUser}
        onOpenSignUp={handleOpenCompleteSignUp}
        onOpenOrgSignUp={handleOpenOrgSignUp}
        brandingConfig={brandingConfig}
        onOpenLogin={handleOpenLogin}
      >
      {/* Floating notification stack. Both banners live in one fixed-position
          flex column so if they're ever both active at once they stack with
          a gap instead of rendering on top of each other. */}
      {(ctaToast || (active6HourProvider && active6HourItem)) && (
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[120] w-full max-w-lg px-3 flex flex-col items-stretch gap-2 pointer-events-none">
          {/* Floating CTA Tap Notification Toast */}
          {ctaToast && (
            <div
              className={`pointer-events-auto transition-all duration-300 ease-out ${
                ctaToast.show ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-2'
              }`}
              onTransitionEnd={() => {
                if (!ctaToast.show) setCtaToast(null);
              }}
            >
              <div className="bg-neutral-900 text-white p-3.5 rounded-2xl shadow-raised border-2 border-amber-400 flex items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Bell className="w-5 h-5 shrink-0 text-amber-400" aria-hidden="true" />
                  <p className="text-neutral-100 font-bold text-xs leading-tight truncate">
                    {ctaToast.text}
                  </p>
                </div>
                <button
                  onClick={() => {
                    if (ctaToastTimerRef.current) clearTimeout(ctaToastTimerRef.current);
                    setCtaToast(null);
                  }}
                  className="bg-amber-400 text-neutral-950 font-black px-3 py-1.5 rounded-xl hover:bg-amber-300 transition-all uppercase text-2xs tracking-wider shrink-0 cursor-pointer"
                >
                  OK
                </button>
              </div>
            </div>
          )}

          {/* 6-Hour Post-Service Notification Reminder */}
          {active6HourProvider && active6HourItem && (
            <div className="pointer-events-auto animate-fade-in">
              <div className="bg-neutral-900 text-white p-3.5 rounded-2xl shadow-raised border-2 border-amber-400 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2.5 w-full sm:w-auto min-w-0">
                  <span className="shrink-0 p-1.5 bg-amber-400/20 text-amber-400 rounded-xl"><Smartphone className="w-5 h-5" aria-hidden="true" /></span>
                  <div className="min-w-0 flex-1">
                    <div className="font-black text-amber-300 text-3xs uppercase tracking-wider flex items-center gap-1.5">
                      <span>Post-Service Reminder</span>
                      <span className="bg-amber-400/20 text-amber-300 text-3xs px-1.5 py-0.5 rounded-md font-bold">Asks again in 6h</span>
                    </div>
                    <p className="text-neutral-100 font-bold text-xs leading-tight truncate">
                      Rate your service with <span className="text-amber-400 font-extrabold">{active6HourProvider.name}</span>?
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0 w-full sm:w-auto justify-end border-t sm:border-t-0 border-neutral-800 pt-2 sm:pt-0">
                  <button
                    onClick={() => {
                      snoozeRatingPrompt(active6HourProvider.id, 6);
                      setPendingReviews([active6HourProvider]);
                      setReviewModalSubtitle(`Reminder to rate your service with ${active6HourProvider.name}`);
                      setReviewPostponeCount(active6HourItem.postponeCount || 0);
                      setIsForcedReview(false);
                      setShowReviewModal(true);
                    }}
                    className="bg-amber-400 text-black font-black px-3 py-1.5 rounded-xl hover:bg-amber-300 transition-all active:scale-95 uppercase text-2xs tracking-wider cursor-pointer"
                  >
                    Rate
                  </button>
                  <button
                    onClick={() => handleNeverHappened(active6HourProvider.id)}
                    className="bg-white/10 text-neutral-200 hover:text-white font-bold px-2.5 py-1.5 rounded-xl hover:bg-white/20 text-2xs uppercase tracking-wide cursor-pointer"
                    title="Service did not take place"
                  >
                    Never Happened
                  </button>
                  <button
                    onClick={() => handleSmsPostpone(active6HourProvider.id)}
                    className="bg-white/10 text-neutral-300 hover:text-white font-bold px-2.5 py-1.5 rounded-xl hover:bg-white/20 text-2xs uppercase tracking-wide cursor-pointer"
                    title="Snooze prompt for 6 hours"
                  >
                    Later (6h)
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      <SideMenu
        isOpen={isSideMenuOpen}
        onClose={() => setIsSideMenuOpen(false)} 
        onNavigate={(p) => { setIsSideMenuOpen(false); handleNavigate(p as CurrentPage); }} 
        currentUser={currentUser} 
        isSuperAdmin={isSuperAdmin} 
        onLogout={handleLogout} 
        onOpenCompleteSignUp={handleOpenCompleteSignUp}
        orgPendingCount={orgPendingCount}
        onOpenSecurity={() => (totpEnabled ? alert('The authenticator app is already on for this account.') : setShowAuthenticator(true))}
        onUpdateUser={(updated) => {
            setCurrentUser(updated);
            setProviders(prev => prev.map(p => p.id === updated.id ? updated : p));
            api.updateProvider(updated);
        }}
      />
      {registrationKind && currentUser && (
        <RegistrationFlow
          kind={registrationKind}
          currentUser={currentUser}
          onSave={saveRegistrationPatch}
          onClose={() => setRegistrationKind(null)}
          onOpenDashboard={() => handleNavigate('sacco_dashboard' as CurrentPage)}
        />
      )}
      {isAuthenticated && (
        <AuthenticatorModal
          isOpen={showAuthenticator && !totpEnabled}
          required={adminNeedsAuthenticator}
          onClose={() => setShowAuthenticator(false)}
          onEnabled={(admin) => { setTotpEnabled(true); setAdminNeedsAuthenticator(false); if (admin) setIsSuperAdmin(true); }}
        />
      )}
      {showReviewModal && (
        <ReviewModal 
          pendingProviders={pendingReviews} 
          isForced={isForcedReview} 
          postponeCount={reviewPostponeCount}
          maxPostpones={3}
          subtitle={reviewModalSubtitle}
          onRate={handleRateProvider} 
          onFlag={handleFlagProvider} 
          onPostpone={handlePostponeReview}
          onNeverHappened={handleNeverHappened}
          onClose={handleCloseReviewModal} 
        />
      )}
      {bookingTargetProvider && BOOKINGS_COMING_SOON && (
        <BookingComingSoon provider={bookingTargetProvider} onClose={() => setBookingTargetProvider(null)} />
      )}
      {bookingTargetProvider && !BOOKINGS_COMING_SOON && (
        <BookingModal 
          provider={bookingTargetProvider} 
          currentUser={currentUser}
          onClose={() => setBookingTargetProvider(null)} 
          onNavigateToBookings={() => {
            setBookingTargetProvider(null);
            setCurrentPage('bookings');
          }}
        />
      )}
      <SaccoModal 
        isOpen={Boolean(saccoModalProvider)} 
        onClose={() => setSaccoModalProvider(null)} 
        provider={saccoModalProvider} 
        saccoOrg={saccoModalProvider ? providers.find(p => p.id === saccoModalProvider.saccoMember?.saccoId || p.name === saccoModalProvider.saccoMember?.saccoName) || null : null} 
      />
      {renderContent()}
      </DesktopBannerLayout>
      {isAuthModalOpen && (
        <AuthModal
          onClose={() => { setIsAuthModalOpen(false); setPendingRegistration(null); }}
          onLogin={handleLogin}
        />
      )}
    </>
  );
}

export default App;

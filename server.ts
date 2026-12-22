import compression from 'compression';
import express from 'express';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import initSqlJs, { Database } from 'sql.js';
import { createServer as createViteServer } from 'vite';
import twilio from 'twilio';
import { registerQaribuBridge } from './qaribuBridge';
import type { SeoProvider } from './seoPages';
import { isSafeId, renderHomePage, renderOtherPage, renderProfilePage, renderSitemap, toSeoProvider } from './seoPages';
import {
  signToken, verifyToken, TokenPayload, newTotpSecret, otpauthUrl, checkTotp,
  newBackupCodes, hashBackupCode, tooManyAttempts, clearAttempts, derivedSecret, sameSecret
} from './authCore';

const PORT = 3002;
const DB_FILE = path.join(process.cwd(), 'database.sqlite');

let db: Database;

// Writes the whole database to disk. sql.js exports by copying the entire database and resetting it, which is slow and
// grows memory, so this must not run after every single change.
function saveDbNow() {
  if (!db) return;
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  const started = Date.now();
  const data = db.export();
  const buffer = Buffer.from(data);
  fs.writeFileSync(DB_FILE + '.tmp', buffer);
  fs.renameSync(DB_FILE + '.tmp', DB_FILE);
  // The whole server stands still while this runs, so say when it is long (and how big the database is).
  const ms = Date.now() - started;
  if (ms > 300) console.warn(`[db] save blocked the server for ${ms}ms (database ${(buffer.length / 1048576).toFixed(1)} MB)`);
}

// Changes are saved together: a burst of writes (like the start-up checks) costs one save, about 1.5 seconds later.
let saveTimer: NodeJS.Timeout | null = null;
function saveDb() {
  if (!db || saveTimer) return;
  saveTimer = setTimeout(() => { saveTimer = null; try { saveDbNow(); } catch (e) { console.error('Could not save the database:', e); } }, 1500);
}

// Nothing waiting is lost when the app is stopped or restarted.
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => { try { saveDbNow(); } catch (e) { console.error('Could not save the database:', e); } process.exit(0); });
}

// Helper to convert SQL query result to array of objects
function queryAll<T = any>(sql: string, params: any[] = []): T[] {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const results: T[] = [];
  while (stmt.step()) {
    results.push(stmt.getAsObject() as unknown as T);
  }
  stmt.free();
  return results;
}

function queryOne<T = any>(sql: string, params: any[] = []): T | null {
  const rows = queryAll<T>(sql, params);
  return rows.length > 0 ? rows[0] : null;
}

function runSql(sql: string, params: any[] = []) {
  db.run(sql, params);
  saveDb();
}

// A profile's skills are a JSON array (of names or skill objects). Saves that sent the stored text back used to encode
// it once more each time, so one profile's skills grew into about 100,000 characters of backslashes, which every visitor
// downloaded with the directory. This unwraps any number of layers; anything that is not an array becomes [].
function normSkills(v: any): any[] {
  let cur = v;
  for (let i = 0; i < 64 && typeof cur === 'string'; i++) {
    const t = cur.trim();
    if (!t) return [];
    try { cur = JSON.parse(t); } catch { return t.length <= 80 ? [t] : []; }
  }
  return Array.isArray(cur) ? cur : [];
}

// "Live" lasts this long after the person last checked in (or signed up). Going live checks in, so a professional who
// is working shows as live, and one who forgot to go offline stops showing as live after this.
const LIVE_FOR_MS = 12 * 3600_000;
function liveNow(isOnline: any, lastCheckInAt: any, createdAt: any): boolean {
  if (!isOnline) return false;
  const at = Date.parse(String(lastCheckInAt || createdAt || ''));
  // A time in the future (a wrong phone clock, or a crafted save) does not count, so nobody can stay live forever.
  return Number.isFinite(at) && at <= Date.now() + 5 * 60_000 && Date.now() - at < LIVE_FOR_MS;
}

async function initDatabase() {
  const SQL = await initSqlJs();
  if (fs.existsSync(DB_FILE)) {
    const filebuffer = fs.readFileSync(DB_FILE);
    db = new SQL.Database(filebuffer);
  } else {
    db = new SQL.Database();
  }

  // Create SQLite Schema for Trades Professionals, Services & Marketplace
  db.run(`
    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT
    );

    CREATE TABLE IF NOT EXISTS providers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT,
      email TEXT,
      service TEXT,
      category TEXT,
      rating REAL DEFAULT 0,
      reviewsCount INTEGER DEFAULT 0,
      isVerified INTEGER DEFAULT 0,
      location TEXT,
      bio TEXT,
      about TEXT,
      avatarUrl TEXT,
      coverImageUrl TEXT,
      role TEXT DEFAULT 'Provider',
      skills TEXT,
      hourlyRate TEXT,
      portfolio TEXT,
      password TEXT,
      isOnline INTEGER DEFAULT 1,
      contactInfo TEXT,
      latitude REAL,
      longitude REAL,
      lastCheckInAt TEXT,
      lastCheckInLocation TEXT,
      rawData TEXT,
      createdAt TEXT
    );

    CREATE TABLE IF NOT EXISTS ratings (
      id TEXT PRIMARY KEY,
      providerId TEXT NOT NULL,
      raterKey TEXT NOT NULL,
      stars INTEGER NOT NULL,
      comment TEXT,
      createdAt TEXT,
      UNIQUE(providerId, raterKey)
    );

    CREATE TABLE IF NOT EXISTS totp_secrets (
      providerId TEXT PRIMARY KEY,
      secret TEXT NOT NULL,
      enabled INTEGER DEFAULT 0,
      lastStep INTEGER DEFAULT 0,
      backupCodes TEXT,            -- JSON array of sha256 hashes of unused backup codes
      createdAt TEXT
    );

    CREATE TABLE IF NOT EXISTS referral_codes (
      code TEXT PRIMARY KEY,
      orgId TEXT NOT NULL,
      kind TEXT NOT NULL,          -- 'organization' | 'course'
      itemId TEXT,                 -- course id for kind = 'course'
      label TEXT,                  -- course title for kind = 'course'
      createdAt TEXT
    );

    CREATE TABLE IF NOT EXISTS referral_redemptions (
      userId TEXT PRIMARY KEY,     -- a user can be verified through one code
      code TEXT NOT NULL,
      orgId TEXT NOT NULL,
      createdAt TEXT
    );

    CREATE TABLE IF NOT EXISTS hero_banners (
      id TEXT PRIMARY KEY,
      title TEXT,
      subtitle TEXT,
      imageUrl TEXT,
      area TEXT,
      latitude REAL,
      longitude REAL,
      radiusKm REAL DEFAULT 5,
      isActive INTEGER DEFAULT 1,
      createdAt TEXT
    );

    CREATE TABLE IF NOT EXISTS catalogue_items (
      id TEXT PRIMARY KEY,
      providerId TEXT,
      title TEXT NOT NULL,
      category TEXT,
      price TEXT,
      description TEXT,
      isVerified INTEGER DEFAULT 0,
      images TEXT,
      serialNumber TEXT,
      duration TEXT,
      discountInfo TEXT,
      externalLink TEXT,
      createdAt TEXT
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      senderId TEXT,
      recipientId TEXT,
      senderName TEXT,
      recipientName TEXT,
      text TEXT,
      timestamp TEXT,
      isRead INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS bookings (
      id TEXT PRIMARY KEY,
      providerId TEXT,
      providerName TEXT,
      providerPhone TEXT,
      providerAvatar TEXT,
      providerService TEXT,
      clientId TEXT,
      clientName TEXT,
      clientEmail TEXT,
      clientPhone TEXT,
      date TEXT,
      time TEXT,
      serviceTitle TEXT,
      estimatedFee REAL DEFAULT 0,
      minBookingFee REAL DEFAULT 0,
      paidDepositAmount REAL DEFAULT 0,
      mpesaReceiptNumber TEXT,
      mpesaPhoneNumber TEXT,
      paymentStatus TEXT DEFAULT 'Pending',
      status TEXT DEFAULT 'Pending',
      location TEXT,
      notes TEXT,
      googleCalendarEventId TEXT,
      googleCalendarHtmlLink TEXT,
      isCalendarSynced INTEGER DEFAULT 0,
      cancellationReason TEXT,
      cancelledBy TEXT,
      cancelledAt TEXT,
      createdAt TEXT,
      updatedAt TEXT
    );

    CREATE TABLE IF NOT EXISTS location_checkin_logs (
      id TEXT PRIMARY KEY,
      userId TEXT,
      userName TEXT,
      userPhone TEXT,
      userRole TEXT,
      locationName TEXT,
      estateName TEXT,
      county TEXT,
      latitude REAL,
      longitude REAL,
      accuracyMeters REAL,
      checkInType TEXT,
      deviceInfo TEXT,
      notes TEXT,
      timestamp TEXT,
      isActive INTEGER DEFAULT 1
    );
  `);

  // Safe migration for newly added columns if table already exists
  try { runSql("ALTER TABLE referral_redemptions ADD COLUMN status TEXT DEFAULT 'approved'"); } catch (_) {} // 'pending' | 'approved' | 'rejected'
  try { runSql('ALTER TABLE bookings ADD COLUMN cancellationReason TEXT'); } catch (_) {}
  try { runSql('ALTER TABLE bookings ADD COLUMN cancelledBy TEXT'); } catch (_) {}
  try { runSql('ALTER TABLE bookings ADD COLUMN cancelledAt TEXT'); } catch (_) {}
  try { runSql("UPDATE providers SET rating = 0, reviewsCount = 0 WHERE id = 'super-admin-001' AND reviewsCount = 150"); } catch (_) {}
  try { runSql('ALTER TABLE providers ADD COLUMN latitude REAL'); } catch (_) {}
  try { runSql('ALTER TABLE providers ADD COLUMN longitude REAL'); } catch (_) {}
  try { runSql('ALTER TABLE providers ADD COLUMN lastCheckInAt TEXT'); } catch (_) {}
  try { runSql('ALTER TABLE providers ADD COLUMN lastCheckInLocation TEXT'); } catch (_) {}

  // Passwords are not used to sign in anywhere (sign-in is an SMS code, and admin also needs an authenticator app).
  // The old seed stored "admin" here in plain text; clear every stored password so none can ever be used.
  try { runSql("UPDATE providers SET password = '' WHERE password IS NOT NULL AND password != ''"); } catch (e) { console.error('Could not clear stored passwords:', e); }

  // Organisations now need the admin's approval to issue codes and verify members. One that is already verified and
  // was not verified through someone else's code was verified by the admin, so it counts as approved.
  try {
    for (const row of queryAll("SELECT id, rawData FROM providers WHERE isVerified = 1 AND rawData LIKE '%\"accountType\":\"organization\"%'")) {
      let raw: any = {};
      try { raw = JSON.parse(row.rawData || '{}') || {}; } catch (_) { continue; }
      if (raw.accountType !== 'organization' || raw.orgApproved !== undefined || raw.referralCodeUsed) continue;
      raw.orgApproved = true;
      runSql('UPDATE providers SET rawData = ? WHERE id = ?', [JSON.stringify(raw), row.id]);
    }
  } catch (e) { console.error('Could not mark approved organisations:', e); }

  // Repair skills that were encoded more than once (see normSkills), in the column and in the saved profile copy.
  try {
    let fixed = 0;
    for (const row of queryAll('SELECT id, skills, rawData FROM providers')) {
      const clean = JSON.stringify(normSkills(row.skills));
      let raw: any = null;
      try { raw = JSON.parse(row.rawData || 'null'); } catch (_) {}
      const rawNeedsFix = raw && typeof raw === 'object' && 'skills' in raw && !Array.isArray(raw.skills);
      if (clean === row.skills && !rawNeedsFix) continue;
      if (rawNeedsFix) raw.skills = normSkills(raw.skills);
      db.run('UPDATE providers SET skills = ?, rawData = ? WHERE id = ?', [clean, raw ? JSON.stringify(raw) : row.rawData, row.id]);
      fixed++;
    }
    if (fixed) console.log(`[db] repaired the skills of ${fixed} profile(s)`);
  } catch (e) { console.error('Could not repair skills:', e); }

  saveDb();

  // Seed the default super admin if the database is empty
  const providerCount = queryOne<{ count: number }>('SELECT COUNT(*) as count FROM providers');
  if (!providerCount || providerCount.count === 0) {
    const defaultSuperAdmin = {
      id: 'super-admin-001',
      name: 'NikoSoko Admin',
      phone: '0723119356',
      email: 'admin@nikosoko.com',
      service: 'Platform Support & Verification',
      category: 'TECHNICAL',
      rating: 0,
      reviewsCount: 0,
      isVerified: 1,
      location: 'Nairobi, Kenya',
      bio: 'Official NikoSoko Super Administrator for trades, skilled artisans, and local service providers.',
      avatarUrl: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?q=80&w=300',
      coverImageUrl: 'https://images.unsplash.com/photo-1581092160607-ee22621dd758?q=80&w=800',
      role: 'SuperAdmin',
      skills: JSON.stringify(['Master Electrician', 'Plumbing Inspection', 'Solar Installation', 'Quality Assurance']),
      hourlyRate: 'Ksh 2,500/hr',
      password: '', // nobody signs in with a password: SMS code, plus an authenticator app for admin
      createdAt: new Date().toISOString()
    };

    [defaultSuperAdmin].forEach(p => {
      runSql(
        `INSERT INTO providers (id, name, phone, email, service, category, rating, reviewsCount, isVerified, location, bio, avatarUrl, coverImageUrl, role, skills, hourlyRate, password, createdAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [p.id, p.name, p.phone, p.email, p.service, p.category, p.rating, p.reviewsCount, p.isVerified, p.location, p.bio, p.avatarUrl, p.coverImageUrl, p.role, p.skills, p.hourlyRate, p.password, p.createdAt]
      );
    });

    console.log('SQLite database initialized with the default super admin.');
  }
}

async function startServer() {
  await initDatabase();

  const app = express();

  // Finds what freezes the server: a long request, or any stretch where nothing could run (no ids or query text are logged).
  app.use((req: any, res: any, next: any) => {
    const t = Date.now();
    res.on('finish', () => {
      const ms = Date.now() - t;
      if (ms > 1500 && String(req.path).startsWith('/api') && !String(req.path).startsWith('/api/qaribu')) {
        console.warn(`[slow] ${req.method} ${String(req.path).split('/').slice(0, 4).join('/')} ${res.statusCode} ${ms}ms`);
      }
    });
    next();
  });
  let lastTick = Date.now();
  setInterval(() => {
    const now = Date.now();
    if (now - lastTick > 1500) console.warn(`[loop] the server was frozen for about ${now - lastTick - 500}ms`);
    lastTick = now;
  }, 500).unref();
  app.use(cors());
  app.use(compression());
  app.use(express.json({ limit: '10mb' }));
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');
    next();
  });

  // Critical No-Cache Policy for all API requests to ensure fresh SQLite queries
  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    next();
  });

  // --- SQLite REST API Routes ---

  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', database: 'SQLite', timestamp: new Date().toISOString() });
  });

  // Twilio & SMS Helpers
  function getTwilioConfig() {
    const accountSid = queryOne('SELECT value FROM system_settings WHERE key = ?', ['twilioAccountSid'])?.value || process.env.TWILIO_ACCOUNT_SID || '';
    const authToken = queryOne('SELECT value FROM system_settings WHERE key = ?', ['twilioAuthToken'])?.value || process.env.TWILIO_AUTH_TOKEN || '';
    const phoneNumber = queryOne('SELECT value FROM system_settings WHERE key = ?', ['twilioPhoneNumber'])?.value || process.env.TWILIO_PHONE_NUMBER || '';
    const verifyServiceSid = queryOne('SELECT value FROM system_settings WHERE key = ?', ['twilioVerifyServiceSid'])?.value || process.env.TWILIO_VERIFY_SERVICE_SID || '';

    return { accountSid, authToken, phoneNumber, verifyServiceSid };
  }

  function formatToE164(phone: string): string {
    let cleaned = String(phone).trim();
    if (cleaned.startsWith('+')) {
      return cleaned;
    }
    let digits = cleaned.replace(/\D/g, '');
    if (digits.startsWith('0')) {
      digits = '254' + digits.slice(1);
    } else if (!digits.startsWith('254') && digits.length === 9) {
      digits = '254' + digits;
    }
    return '+' + digits;
  }

  // ---------- One-time codes for the Qaribu platform ----------
  // Qaribu (the same server's other app) has its codes for transfers, receipts and sign-in texted and checked by this
  // server's Twilio Verify, so Twilio's keys live in one place and codes come from Twilio's own sender, which reaches
  // Kenyan phones. Only a caller holding BRIDGE_SECRET may ask. Each phone is limited, like this app's own codes.
  const bridgeAllowed = (req: any) => {
    const secret = process.env.BRIDGE_SECRET || '';
    return secret.length >= 32 && sameSecret(String(req.headers['x-bridge-secret'] || ''), secret);
  };
  const kenyanE164 = (raw: unknown) => {
    const p = String(raw || '').trim();
    return /^\+254[17]\d{8}$/.test(p) ? p : null;
  };

  app.post('/api/bridge/codes/start', async (req: any, res: any) => {
    if (!bridgeAllowed(req)) return res.status(401).json({ error: 'not_allowed' });
    const phone = kenyanE164(req.body?.phone);
    if (!phone) return res.status(400).json({ error: 'invalid_phone' });
    if (tooManyAttempts(`bridge-code-send:${phone}`, 5, 10 * 60 * 1000)) return res.status(429).json({ error: 'too_many_requests' });
    const cfg = getTwilioConfig();
    if (!cfg.accountSid || !cfg.authToken || !cfg.verifyServiceSid) return res.status(503).json({ error: 'verify_not_configured' });
    try {
      await twilio(cfg.accountSid, cfg.authToken).verify.v2.services(cfg.verifyServiceSid).verifications.create({ to: phone, channel: 'sms' });
      console.log(`[bridge codes] code sent to …${phone.slice(-4)}`);
      res.json({ sent: true });
    } catch (err: any) {
      console.error(`[bridge codes] Twilio Verify refused the code (Twilio error ${err?.code ?? 'unknown'})`);
      res.status(502).json({ error: 'not_sent' });
    }
  });

  app.post('/api/bridge/codes/check', async (req: any, res: any) => {
    if (!bridgeAllowed(req)) return res.status(401).json({ error: 'not_allowed' });
    const phone = kenyanE164(req.body?.phone);
    const code = String(req.body?.code || '').trim();
    if (!phone || !/^\d{4,10}$/.test(code)) return res.status(400).json({ error: 'invalid' });
    if (tooManyAttempts(`bridge-code-check:${phone}`, 10, 10 * 60 * 1000)) return res.status(429).json({ error: 'too_many_attempts' });
    const cfg = getTwilioConfig();
    if (!cfg.accountSid || !cfg.authToken || !cfg.verifyServiceSid) return res.status(503).json({ error: 'verify_not_configured' });
    try {
      const check = await twilio(cfg.accountSid, cfg.authToken).verify.v2.services(cfg.verifyServiceSid).verificationChecks.create({ to: phone, code });
      res.json({ ok: check.status === 'approved' });
    } catch (err: any) {
      // Twilio answers 404 once a code is used or has lapsed: that is a wrong code, not a fault.
      if (err?.status === 404) return res.json({ ok: false });
      console.error(`[bridge codes] Twilio Verify check failed (Twilio error ${err?.code ?? 'unknown'})`);
      res.status(502).json({ error: 'not_checked' });
    }
  });

  // ---------- Authentication helpers ----------
  const last9 = (s: any) => String(s || '').replace(/\D/g, '').slice(-9);
  const SESSION_MS = 30 * 24 * 3600 * 1000;
  const ADMIN_SESSION_MS = 12 * 3600 * 1000;

  // One spelling per phone number (254712345678), so codes sent and checked always line up.
  const normTarget = (t: string) => {
    const x = String(t).trim().toLowerCase();
    if (x.includes('@')) return x;
    const d = last9(x);
    return d.length === 9 ? `254${d}` : x.replace(/\D/g, '');
  };

  const getAuth = (req: any): TokenPayload | null => {
    const h = String(req.headers.authorization || '');
    return h.startsWith('Bearer ') ? verifyToken(h.slice(7)) : null;
  };
  const requireAuth = (req: any, res: any, next: any) => {
    const a = getAuth(req);
    if (!a) return res.status(401).json({ error: 'Please sign in to continue.' });
    req.auth = a;
    next();
  };
  // Admin routes need an admin account that signed in with its authenticator app.
  const requireAdmin = (req: any, res: any, next: any) => {
    const a = getAuth(req);
    if (!a) return res.status(401).json({ error: 'Please sign in to continue.' });
    const row = queryOne('SELECT role FROM providers WHERE id = ?', [a.sub]);
    if (row?.role !== 'SuperAdmin' || a.amr !== 'totp') {
      return res.status(403).json({ error: 'Admin access needs sign-in with your authenticator app.' });
    }
    req.auth = a;
    next();
  };
  const isAdminAuth = (a: TokenPayload) => a.role === 'SuperAdmin' && a.amr === 'totp';
  // The signed-in person owns a profile when it carries their phone number (or they are the admin).
  const ownsProfile = (a: TokenPayload, providerId: string) => {
    if (isAdminAuth(a)) return true;
    const row = queryOne('SELECT phone FROM providers WHERE id = ?', [providerId]);
    return Boolean(row && last9(row.phone) === a.phone);
  };
  const findProviderByTarget = (target: string) => {
    const t = String(target).trim().toLowerCase();
    if (t.includes('@')) return queryOne('SELECT * FROM providers WHERE lower(email) = ?', [t]);
    const d = last9(t);
    if (d.length < 9) return null;
    const rows = queryAll("SELECT * FROM providers WHERE replace(replace(replace(phone, ' ', ''), '+', ''), '-', '') LIKE ?", [`%${d}`]);
    // Prefer the full profile over the stub created at first login.
    return rows.find((r: any) => !String(r.id).startsWith('pro-')) || rows[0] || null;
  };
  // Every profile id that belongs to one phone number (a person can have the stub made at first sign-in and a full profile).
  const idsForPhone = (phone9: string): string[] => {
    if (!phone9 || phone9.length < 9) return [];
    return queryAll("SELECT id FROM providers WHERE replace(replace(replace(phone, ' ', ''), '+', ''), '-', '') LIKE ?", [`%${phone9}`]).map((r: any) => String(r.id));
  };
  const parseRaw = (row: any): any => { try { return JSON.parse(row?.rawData || '{}') || {}; } catch { return {}; } };

  // Trust and moderation fields. Only the signed-in admin sets them, or the server itself (an organisation approving a
  // member). A user's own save can never write them, on any route.
  const PROTECTED_PROFILE_FIELDS = [
    'isSuspended', 'suspendedReason', 'suspendedBy', 'suspendedAt', 'flagCount', 'adminNotes',
    'verifiedByOrgId', 'verifiedByOrgName', 'referralCodeUsed', 'isReferred', 'isSaccoVerified', 'saccoMember',
    'verifiedForCourse', 'orgApproved'
  ];
  /** Puts back the stored value of every protected field (or removes it), whatever the request sent. */
  const keepProtectedFields = (target: any, existingRaw: any, existingRow: any) => {
    for (const k of PROTECTED_PROFILE_FIELDS) {
      const stored = existingRow?.[k] ?? existingRaw?.[k];
      if (stored === undefined) delete target[k];
      else target[k] = stored;
    }
  };
  // An organisation may issue codes and verify members only after the admin has approved it.
  const orgIsApproved = (org: any) => {
    if (!org) return false;
    if (org.role === 'SuperAdmin') return true;
    return parseRaw(org).orgApproved === true;
  };

  const getTotp = (providerId: string) => queryOne('SELECT * FROM totp_secrets WHERE providerId = ?', [providerId]);
  const totpEnabled = (providerId: string) => Boolean(getTotp(providerId)?.enabled);

  /** Checks a 6-digit authenticator code, or a one-time backup code. */
  const consumeTotpOrBackup = (providerId: string, code: string): boolean => {
    const rec = getTotp(providerId);
    if (!rec) return false;
    const step = checkTotp(rec.secret, code, Number(rec.lastStep) || 0);
    if (step !== null) {
      runSql('UPDATE totp_secrets SET lastStep = ? WHERE providerId = ?', [step, providerId]);
      return true;
    }
    const hash = hashBackupCode(code);
    const backups: string[] = JSON.parse(rec.backupCodes || '[]');
    if (backups.includes(hash)) {
      runSql('UPDATE totp_secrets SET backupCodes = ? WHERE providerId = ?', [JSON.stringify(backups.filter(h => h !== hash)), providerId]);
      return true;
    }
    return false;
  };

  // OTP Verification Endpoints
  const activeServerOtps = new Map<string, { code: string; expiresAt: number }>();

  app.post('/api/auth/send-otp', async (req, res) => {
    try {
      const { target } = req.body;
      if (!target) return res.status(400).json({ error: 'Target phone number is required' });
      const cleanTarget = normTarget(String(target));
      if (tooManyAttempts(`send:${last9(cleanTarget) || cleanTarget}`, 4, 10 * 60 * 1000)) {
        return res.status(429).json({ error: 'Too many codes requested. Wait a few minutes and try again.' });
      }
      const formattedPhone = formatToE164(cleanTarget);

      // Accounts protected by an authenticator app sign in with it, so no SMS is sent (and none is paid for).
      const existing = findProviderByTarget(cleanTarget);
      if (existing && totpEnabled(existing.id)) {
        return res.json({ success: true, message: 'Open your authenticator app for the 6-digit code.', smsSent: false, useAuthenticator: true });
      }

      const cfg = getTwilioConfig();
      let smsSent = false;
      let twilioError = '';

      if (cfg.accountSid && cfg.authToken && cfg.verifyServiceSid) {
        try {
          const client = twilio(cfg.accountSid, cfg.authToken);
          const verification = await client.verify.v2.services(cfg.verifyServiceSid)
            .verifications.create({ to: formattedPhone, channel: 'sms' });
          smsSent = true;
          console.log(`[Twilio Verify API] Verification SID ${verification.sid} sent to ${formattedPhone}`);
        } catch (err: any) {
          console.error(`[sms] Twilio Verify refused the code (Twilio error ${err?.code ?? 'unknown'}):`, err?.message);
          twilioError = err.message || 'Twilio Verify request failed';
        }
      } else if (cfg.accountSid && cfg.authToken && cfg.phoneNumber) {
        // Fallback to Twilio Messaging API if Verify Service SID is not provided
        const code = Math.floor(100000 + Math.random() * 900000).toString();
        activeServerOtps.set(cleanTarget, { code, expiresAt: Date.now() + 10 * 60 * 1000 });
        try {
          const client = twilio(cfg.accountSid, cfg.authToken);
          await client.messages.create({
            body: `Karibu Soko! Your NikoSoko verification code is: ${code}`,
            from: cfg.phoneNumber,
            to: formattedPhone
          });
          smsSent = true;
        } catch (err: any) {
          // 21612 here usually means the sender cannot reach this country (Kenya does not accept long-code senders).
          console.error(`[sms] Twilio refused the code (Twilio error ${err?.code ?? 'unknown'}):`, err?.message);
          twilioError = err.message;
          activeServerOtps.delete(cleanTarget);
        }
      } else {
        // Credentials not configured yet fallback
        const code = Math.floor(100000 + Math.random() * 900000).toString();
        activeServerOtps.set(cleanTarget, { code, expiresAt: Date.now() + 10 * 60 * 1000 });
        if (process.env.NODE_ENV !== 'production') console.log(`[Twilio not configured] Local OTP for ${cleanTarget}: ${code}`);
      }

      // In production a code that was never texted cannot be used, so say so instead of "code sent" and leaving the
      // person waiting for a text that will not come. The reason stays in the server log, not on the screen.
      // The admin's emergency recovery code is typed on the next screen, so the admin still gets there.
      const adminCanRecover = existing?.role === 'SuperAdmin' && (process.env.ADMIN_RECOVERY_CODE || '').length >= 12;
      if (!smsSent && process.env.NODE_ENV === 'production' && !adminCanRecover) {
        if (!twilioError) console.error('[sms] No SMS sender is set up (Twilio settings are empty), so no code was sent.');
        return res.status(502).json({ error: 'We could not send a text to this number right now. Try again in a few minutes. If it keeps happening, contact NikoSoko support.' });
      }

      res.json({
        success: true,
        message: smsSent ? `Verification SMS sent via Twilio to ${formattedPhone}` : `OTP code generated for ${cleanTarget}`,
        smsSent,
        error: twilioError || undefined
      });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Admin Twilio SMS Settings API
  app.get('/api/admin/sms-settings', requireAdmin, (req, res) => {
    try {
      const cfg = getTwilioConfig();
      const maskedCfg = {
        ...cfg,
        authToken: cfg.authToken ? '••••••••••••' : ''
      };
      res.json(maskedCfg);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/admin/sms-settings', requireAdmin, (req, res) => {
    try {
      const { accountSid, authToken, phoneNumber, verifyServiceSid } = req.body;
      const saveKey = (key: string, val: any) => {
        runSql('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [key, String(val)]);
      };

      if (accountSid !== undefined) saveKey('twilioAccountSid', accountSid);
      if (authToken !== undefined && authToken !== '••••••••••••') saveKey('twilioAuthToken', authToken);
      if (phoneNumber !== undefined) saveKey('twilioPhoneNumber', phoneNumber);
      if (verifyServiceSid !== undefined) saveKey('twilioVerifyServiceSid', verifyServiceSid);

      res.json({ success: true, message: 'Twilio SMS settings saved successfully', config: getTwilioConfig() });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/admin/test-sms', requireAdmin, async (req, res) => {
    try {
      const { testPhone } = req.body;
      const recipient = (testPhone || '0723119356').trim();
      const formattedPhone = formatToE164(recipient);
      const cfg = getTwilioConfig();

      if (!cfg.accountSid || !cfg.authToken) {
        return res.status(400).json({ error: 'Twilio Account SID and Auth Token must be configured first.' });
      }

      const client = twilio(cfg.accountSid, cfg.authToken);
      let resultMessage = '';

      if (cfg.verifyServiceSid) {
        const verification = await client.verify.v2.services(cfg.verifyServiceSid)
          .verifications.create({ to: formattedPhone, channel: 'sms' });
        resultMessage = `Twilio Verify OTP code requested for ${formattedPhone}. SID: ${verification.sid}`;
      } else if (cfg.phoneNumber) {
        const message = await client.messages.create({
          body: `Karibu Soko! This is a test OTP from NikoSoko Admin. Code: 888999`,
          from: cfg.phoneNumber,
          to: formattedPhone
        });
        resultMessage = `Twilio SMS dispatched to ${formattedPhone}. SID: ${message.sid}`;
      } else {
        return res.status(400).json({ error: 'Provide either a Verify Service SID or Twilio Phone Number.' });
      }

      res.json({ success: true, message: resultMessage });
    } catch (e: any) {
      res.status(500).json({ error: `Twilio Error: ${e.message}` });
    }
  });


  // Fields that must never leave the server. ID details are write-only: users submit them,
  // nobody (including the owner) gets them back in a response.
  const PRIVATE_PROVIDER_FIELDS = [
    'password', 'rawData', 'idNumber', 'nationalId', 'idDocumentUrl', 'idType', 'selfieUrl',
    'email', 'checkInHistory', 'lastCheckInAt'
  ];
  const coarse = (n: any) => (typeof n === 'number' && isFinite(n) ? Math.round(n * 100) / 100 : null); // ~1 km
  const sanitizeProvider = (p: any) => {
    if (!p) return p;
    const out: any = { ...p };
    out.ratingCount = Number(p.reviewsCount) || 0;
    out.idSubmitted = Boolean(p.idNumber || p.nationalId || p.idDocumentUrl);
    if ('skills' in out) out.skills = normSkills(out.skills);
    if ('isOnline' in out) out.isOnline = liveNow(p.isOnline, p.lastCheckInAt, p.createdAt);
    for (const k of PRIVATE_PROVIDER_FIELDS) delete out[k];
    if (Array.isArray(out.joinRequests)) {
      out.joinRequests = out.joinRequests.map(({ userPhone, ...rest }: any) => rest);
    }
    if ('latitude' in out) out.latitude = coarse(out.latitude);
    if ('longitude' in out) out.longitude = coarse(out.longitude);
    return out;
  };

  app.post('/api/auth/verify-otp', async (req, res) => {
    try {
      const { target, code } = req.body || {};
      const method = req.body?.method === 'totp' ? 'totp' : 'sms';
      if (!target || !code) return res.status(400).json({ error: 'Phone number and code are required' });
      const cleanTarget = normTarget(String(target));
      const inputCode = String(code).trim();
      const attemptKey = `verify:${last9(cleanTarget) || cleanTarget}`;
      if (tooManyAttempts(attemptKey, 8, 10 * 60 * 1000)) {
        return res.status(429).json({ error: 'Too many wrong codes. Wait a few minutes and try again.' });
      }

      let provider = findProviderByTarget(cleanTarget);
      const isAdminAccount = provider?.role === 'SuperAdmin';
      const hasTotp = provider ? totpEnabled(provider.id) : false;

      let isValid = false;
      if (method === 'totp') {
        if (!provider || !hasTotp) return res.status(400).json({ error: 'Authenticator sign-in is not set up for this account.' });
        isValid = consumeTotpOrBackup(provider.id, inputCode);
        if (!isValid) return res.status(400).json({ error: 'That code is not right. Check the code in your authenticator app, or use a backup code.' });
      } else {
        if (hasTotp) return res.status(400).json({ error: 'This account signs in with an authenticator app. Choose "Use authenticator app".' });
        const recovery = process.env.ADMIN_RECOVERY_CODE;
        if (isAdminAccount && recovery && recovery.length >= 12 && inputCode === recovery) {
          isValid = true; // emergency access if the admin has not set up an authenticator and SMS fails
        } else {
          const cfg = getTwilioConfig();
          const formattedPhone = formatToE164(cleanTarget);
          if (cfg.accountSid && cfg.authToken && cfg.verifyServiceSid) {
            try {
              const client = twilio(cfg.accountSid, cfg.authToken);
              const check = await client.verify.v2.services(cfg.verifyServiceSid).verificationChecks.create({ to: formattedPhone, code: inputCode });
              if (check.status === 'approved') isValid = true;
            } catch (err: any) {
              console.error('Twilio Verify check error:', err.message);
              const stored = activeServerOtps.get(cleanTarget);
              if (stored && stored.code === inputCode && Date.now() < stored.expiresAt) isValid = true;
            }
          } else {
            const stored = activeServerOtps.get(cleanTarget);
            if (stored && stored.code === inputCode && Date.now() < stored.expiresAt) isValid = true;
          }
        }
        if (!isValid) return res.status(400).json({ error: 'That code is not right. Enter the code sent to your phone.' });
      }

      clearAttempts(attemptKey);
      activeServerOtps.delete(cleanTarget);

      // Lookup or auto-create provider
      if (!provider) {
        const id = `pro-${Date.now()}`;
        const isEmail = cleanTarget.includes('@');
        provider = {
          id,
          name: isEmail ? cleanTarget.split('@')[0] : `User ${cleanTarget.slice(-4)}`,
          phone: isEmail ? '0700000000' : cleanTarget,
          email: isEmail ? cleanTarget : `${cleanTarget}@nikosoko.com`,
          service: 'General Trades Professional',
          category: 'GENERAL',
          rating: 0,
          reviewsCount: 0,
          isVerified: 0, // verified only through an organization code or admin review
          location: 'Nairobi, Kenya',
          bio: 'New member on NikoSoko.',
          avatarUrl: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?q=80&w=300',
          coverImageUrl: 'https://images.unsplash.com/photo-1581092160607-ee22621dd758?q=80&w=800',
          role: 'Member',
          skills: JSON.stringify([]),
          hourlyRate: 'Ksh 1,000/hr',
          password: '',
          createdAt: new Date().toISOString()
        };
        runSql(
          `INSERT INTO providers (id, name, phone, email, service, category, rating, reviewsCount, isVerified, location, bio, avatarUrl, coverImageUrl, role, skills, hourlyRate, password, createdAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            provider.id, provider.name, provider.phone, provider.email, provider.service, provider.category,
            provider.rating, provider.reviewsCount, provider.isVerified, provider.location, provider.bio,
            provider.avatarUrl, provider.coverImageUrl, provider.role, provider.skills, provider.hourlyRate,
            provider.password, provider.createdAt
          ]
        );
      }

      const amr = method === 'totp' ? 'totp' : 'sms';
      const token = signToken(
        { sub: provider.id, phone: last9(provider.phone), role: provider.role || 'Member', amr },
        isAdminAccount ? ADMIN_SESSION_MS : SESSION_MS
      );
      res.json({
        message: 'Signed in',
        provider: sanitizeProvider(provider),
        token,
        isSuperAdmin: Boolean(isAdminAccount && amr === 'totp'),
        adminNeedsAuthenticator: Boolean(isAdminAccount && !hasTotp),
        totpEnabled: hasTotp
      });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Who am I (used to restore a session). Never returns private fields.
  app.get('/api/auth/me', requireAuth, (req: any, res) => {
    const row = queryOne('SELECT * FROM providers WHERE id = ?', [req.auth.sub]);
    if (!row) return res.status(404).json({ error: 'Account not found' });
    res.json({
      provider: sanitizeProvider(row),
      isSuperAdmin: Boolean(row.role === 'SuperAdmin' && req.auth.amr === 'totp'),
      adminNeedsAuthenticator: Boolean(row.role === 'SuperAdmin' && !totpEnabled(row.id)),
      totpEnabled: totpEnabled(row.id)
    });
  });

  // ---------- Authenticator app setup ----------
  app.post('/api/auth/totp/setup', requireAuth, (req: any, res) => {
    try {
      const id = req.auth.sub;
      if (totpEnabled(id)) return res.status(409).json({ error: 'An authenticator app is already set up for this account.' });
      const row = queryOne('SELECT phone FROM providers WHERE id = ?', [id]);
      const secret = newTotpSecret();
      runSql('INSERT OR REPLACE INTO totp_secrets (providerId, secret, enabled, lastStep, backupCodes, createdAt) VALUES (?, ?, 0, 0, ?, ?)',
        [id, secret, '[]', new Date().toISOString()]);
      res.json({ secret, otpauthUrl: otpauthUrl(secret, row?.phone || id) });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/auth/totp/enable', requireAuth, (req: any, res) => {
    try {
      const id = req.auth.sub;
      if (tooManyAttempts(`totp-enable:${id}`, 8, 10 * 60 * 1000)) return res.status(429).json({ error: 'Too many tries. Wait a few minutes.' });
      const rec = getTotp(id);
      if (!rec || rec.enabled) return res.status(400).json({ error: 'Start the setup first.' });
      const step = checkTotp(rec.secret, String(req.body?.code || ''), 0);
      if (step === null) return res.status(400).json({ error: 'That code is not right. Check the app and try again.' });
      const backupCodes = newBackupCodes(8);
      runSql('UPDATE totp_secrets SET enabled = 1, lastStep = ?, backupCodes = ? WHERE providerId = ?',
        [step, JSON.stringify(backupCodes.map(hashBackupCode)), id]);
      clearAttempts(`totp-enable:${id}`);
      const row = queryOne('SELECT phone, role FROM providers WHERE id = ?', [id]);
      // Setting up the app proves possession of it, so the session is upgraded.
      const token = signToken({ sub: id, phone: last9(row?.phone), role: row?.role || 'Member', amr: 'totp' },
        row?.role === 'SuperAdmin' ? ADMIN_SESSION_MS : SESSION_MS);
      res.json({ success: true, backupCodes, token, isSuperAdmin: row?.role === 'SuperAdmin' });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/auth/totp/disable', requireAuth, (req: any, res) => {
    try {
      const id = req.auth.sub;
      const row = queryOne('SELECT role FROM providers WHERE id = ?', [id]);
      if (row?.role === 'SuperAdmin') return res.status(403).json({ error: 'Admin accounts must keep the authenticator app on.' });
      if (tooManyAttempts(`totp-disable:${id}`, 8, 10 * 60 * 1000)) return res.status(429).json({ error: 'Too many tries. Wait a few minutes.' });
      if (!consumeTotpOrBackup(id, String(req.body?.code || ''))) return res.status(400).json({ error: 'That code is not right.' });
      runSql('DELETE FROM totp_secrets WHERE providerId = ?', [id]);
      res.json({ success: true });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Providers Endpoints
  // The public directory. Codes and join requests are private to their owner; phone numbers only reach people who
  // are signed in (each one tied to a verified phone), so the whole list cannot be scraped anonymously.
  const OWNER_ONLY_FIELDS = ['referralCode', 'saccoCode', 'referralCodeUsed', 'joinRequests', 'adminNotes', 'flagCount', 'suspendedReason', 'suspendedBy'];
  const viewerFrom = (req: any): TokenPayload | null => {
    const h = String(req.headers?.authorization || '');
    return h.startsWith('Bearer ') ? verifyToken(h.slice(7)) : null;
  };
  const forDirectory = (p: any, viewer: TokenPayload | null, viewerIds: string[]) => {
    if (viewer && (isAdminAuth(viewer) || viewerIds.includes(String(p.id)))) return p;
    const out: any = { ...p };
    for (const k of OWNER_ONLY_FIELDS) delete out[k];
    if (out.saccoMember && typeof out.saccoMember === 'object') { const { saccoCode: _c, ...rest } = out.saccoMember; out.saccoMember = rest; }
    if (!viewer) {
      delete out.phone; delete out.whatsapp;
      if (out.saccoDetails && typeof out.saccoDetails === 'object') { const { contactPhone: _p, ...rest } = out.saccoDetails; out.saccoDetails = rest; }
    }
    return out;
  };

  app.get('/api/providers', (req, res) => {
    try {
      res.set('Cache-Control', 'no-cache');
      const viewer = viewerFrom(req);
      const viewerIds = viewer ? [...idsForPhone(viewer.phone), viewer.sub] : [];
      const rows = queryAll('SELECT * FROM providers ORDER BY isVerified DESC, rating DESC');
      const formatted = rows.map(r => {
        let raw: any = {};
        if (r.rawData && typeof r.rawData === 'string') {
          try { raw = JSON.parse(r.rawData); } catch (_) {}
        }
        return sanitizeProvider({
          ...raw,
          ...r,
          about: r.about || r.bio || raw.about || '',
          skills: normSkills(r.skills ?? raw.skills),
          isVerified: Boolean(r.isVerified),
          isOnline: Boolean(r.isOnline),
          latitude: typeof r.latitude === 'number' ? r.latitude : (raw.latitude ?? null),
          longitude: typeof r.longitude === 'number' ? r.longitude : (raw.longitude ?? null)
        });
      })
        // The admin account is not a professional for hire, so the public list leaves it out.
        // The admin (signed in with the authenticator) and the account's own owner still get it.
        .filter(p => p.role !== 'SuperAdmin' || (viewer && (isAdminAuth(viewer) || viewerIds.includes(String(p.id)))))
        .map(p => forDirectory(p, viewer, viewerIds));
      res.json(formatted);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // The profiles a signed-out visitor can see, for search engines and link previews (see seoPages.ts).
  // Kept for a minute so a crawler going through many pages does not reread the whole table each time.
  let seoCache: { at: number; list: SeoProvider[] } | null = null;
  const publicSeoProviders = (): SeoProvider[] => {
    if (seoCache && Date.now() - seoCache.at < 60_000) return seoCache.list;
    const rows = queryAll('SELECT * FROM providers ORDER BY isVerified DESC, rating DESC');
    const list: SeoProvider[] = [];
    for (const r of rows) {
      let raw: any = {};
      if (r.rawData && typeof r.rawData === 'string') {
        try { raw = JSON.parse(r.rawData); } catch (_) {}
      }
      const skills = normSkills(r.skills ?? raw.skills);
      // toSeoProvider picks only the public fields (no phone or email) and leaves out suspended and flagged profiles.
      const seo = toSeoProvider(sanitizeProvider({ ...raw, ...r, about: r.about || r.bio || raw.about || '', skills, isVerified: Boolean(r.isVerified) }));
      if (seo) list.push(seo);
    }
    seoCache = { at: Date.now(), list };
    return list;
  };

  app.get('/sitemap.xml', (_req, res) => {
    try {
      res.type('application/xml').set('Cache-Control', 'public, max-age=3600').send(renderSitemap(publicSeoProviders()));
    } catch (e: any) {
      console.error('Sitemap failed:', e?.message);
      res.status(500).end();
    }
  });

  app.post('/api/providers', requireAuth, (req: any, res) => {
    try {
      const p = req.body;
      const id = p.id || `pro-${Date.now()}`;
      const a: TokenPayload = req.auth;
      if (!isAdminAuth(a)) {
        if (last9(p.phone) !== a.phone) return res.status(403).json({ error: 'You can only create a profile for your own phone number.' });
        const taken = queryOne('SELECT phone FROM providers WHERE id = ?', [id]);
        if (taken && last9(taken.phone) !== a.phone) return res.status(403).json({ error: 'That profile belongs to someone else.' });
        if (p.role === 'SuperAdmin') p.role = 'Provider';
      }
      const prior = queryOne('SELECT rating, reviewsCount, isVerified, rawData FROM providers WHERE id = ?', [id]);
      // Badges, suspension and approvals are kept as stored: a user's own save cannot set or clear them.
      if (!isAdminAuth(a)) keepProtectedFields(p, parseRaw(prior), null);
      p.skills = normSkills(p.skills);
      const skillsJson = JSON.stringify(p.skills);
      const { avatarUrl: _pAvatar, coverImageUrl: _pCover, rawData: _pNested, password: _pPassword, ...safeP } = p;
      const rawDataJson = JSON.stringify(safeP);

      runSql(
        `INSERT OR REPLACE INTO providers (
          id, name, phone, email, service, category, rating, reviewsCount, isVerified, location, bio, about, avatarUrl, coverImageUrl, role, skills, hourlyRate, password, isOnline, latitude, longitude, lastCheckInAt, lastCheckInLocation, rawData, createdAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id, p.name || '', p.phone || '', p.email || '', p.service || '', p.category || '',
          prior?.rating ?? 0, prior?.reviewsCount ?? 0, prior ? (prior.isVerified ? 1 : 0) : 0, p.location || '',
          p.bio || p.about || '', p.about || p.bio || '', p.avatarUrl || '', p.coverImageUrl || '', p.role || 'Provider',
          skillsJson, p.hourlyRate || '', '', p.isOnline ? 1 : 0,
          p.latitude || null, p.longitude || null, p.lastCheckInAt || null, p.lastCheckInLocation || null, rawDataJson, p.createdAt || new Date().toISOString()
        ]
      );

      const saved = queryOne('SELECT * FROM providers WHERE id = ?', [id]);
      res.json(sanitizeProvider(saved));
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.put('/api/providers/:id', requireAuth, (req: any, res) => {
    try {
      const id = req.params.id;
      const p = req.body;
      const a: TokenPayload = req.auth;
      if (!ownsProfile(a, id)) return res.status(403).json({ error: 'You can only change your own profile.' });
      const existing = queryOne('SELECT * FROM providers WHERE id = ?', [id]);
      
      let existingRaw: any = {};
      if (existing?.rawData && typeof existing.rawData === 'string') {
        try { existingRaw = JSON.parse(existing.rawData); } catch (_) {}
      }

      const updated = { ...existingRaw, ...(existing || {}), ...p, id };
      // Ratings are computed server-side from the ratings table; clients cannot set them.
      updated.rating = existing?.rating ?? 0;
      updated.reviewsCount = existing?.reviewsCount ?? 0;
      // Only the signed-in admin can verify, suspend, flag or change roles.
      if (!isAdminAuth(a)) {
        // The phone number is how a profile is owned and signed in to, so it stays the signed-in person's own number.
        if (p.phone !== undefined && last9(p.phone) !== a.phone) {
          return res.status(400).json({ error: 'Your profile keeps the phone number you signed in with.' });
        }
        updated.isVerified = existing?.isVerified ?? 0;
        updated.role = existing?.role ?? 'Provider';
        keepProtectedFields(updated, existingRaw, existing);
      } else if (updated.accountType === 'organization') {
        // The admin approving (verifying) an organisation is what lets it issue codes and verify its members.
        updated.orgApproved = Boolean(updated.isVerified);
      }
      updated.skills = normSkills(updated.skills);
      const skillsJson = JSON.stringify(updated.skills);
      // rawData must never be stored inside itself: the database row carries it as a column, and spreading the row
      // into the profile used to wrap the old copy inside the new one on every save (the file grew past 700 MB).
      const { avatarUrl: _rdAvatar, coverImageUrl: _rdCover, rawData: _rdNested, password: _rdPassword, ...safeForRawData } = updated;
      const rawDataJson = JSON.stringify(safeForRawData);

      runSql(
        `INSERT OR REPLACE INTO providers (
          id, name, phone, email, service, category, rating, reviewsCount, isVerified, location, bio, about, avatarUrl, coverImageUrl, role, skills, hourlyRate, password, isOnline, latitude, longitude, lastCheckInAt, lastCheckInLocation, rawData, createdAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id, updated.name || '', updated.phone || '', updated.email || '', updated.service || '', updated.category || '',
          updated.rating ?? 0, updated.reviewsCount ?? 0, updated.isVerified ? 1 : 0, updated.location || '',
          updated.bio || updated.about || '', updated.about || updated.bio || '', updated.avatarUrl || '', updated.coverImageUrl || '', updated.role || 'Provider',
          skillsJson, updated.hourlyRate || '', '', updated.isOnline ? 1 : 0,
          updated.latitude || null, updated.longitude || null, updated.lastCheckInAt || null, updated.lastCheckInLocation || null,
          rawDataJson, updated.createdAt || new Date().toISOString()
        ]
      );

      res.json({ message: 'Provider updated', provider: sanitizeProvider(updated) });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Referral codes: every organization gets one, and every course an organization lists gets its own.
  // A valid code is the only thing that verifies a user through an organization.
  const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O/1/I/L
  const codePrefix = (name: string) => {
    const letters = String(name || 'ORG').toUpperCase().replace(/[^A-Z]/g, '');
    const consonants = letters.replace(/[AEIOU]/g, '');
    return (consonants.length >= 3 ? consonants : letters).slice(0, 4).padEnd(3, 'X');
  };
  const newCode = (prefix: string) => {
    for (let i = 0; i < 50; i++) {
      let tail = '';
      for (let j = 0; j < 4; j++) tail += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
      const code = `${prefix}-${tail}`;
      if (!queryOne('SELECT code FROM referral_codes WHERE code = ?', [code])) return code;
    }
    throw new Error('Could not generate a unique code');
  };
  const listOrgCodes = (orgId: string) => queryAll(
    `SELECT c.code, c.kind, c.itemId, c.label, c.createdAt,
            (SELECT COUNT(*) FROM referral_redemptions r WHERE r.code = c.code AND COALESCE(r.status, 'approved') = 'approved') AS redeemed
     FROM referral_codes c WHERE c.orgId = ? ORDER BY c.kind DESC, c.createdAt`, [orgId]);

  app.post('/api/referral-codes/ensure', requireAuth, (req, res) => {
    try {
      const { orgId, courses } = req.body || {};
      const org = orgId ? queryOne('SELECT id, name, role, rawData FROM providers WHERE id = ?', [orgId]) : null;
      if (!org) return res.status(404).json({ error: 'Organization not found' });
      if (!ownsProfile((req as any).auth, org.id)) return res.status(403).json({ error: 'Only the organization can create its codes.' });
      if (!orgIsApproved(org)) return res.status(403).json({ error: 'Your organisation needs approval from NikoSoko before it can issue codes. We will review it shortly.', needsApproval: true });
      const prefix = codePrefix(org.name);
      const now = new Date().toISOString();
      if (!queryOne("SELECT code FROM referral_codes WHERE orgId = ? AND kind = 'organization'", [orgId])) {
        runSql('INSERT INTO referral_codes (code, orgId, kind, createdAt) VALUES (?, ?, ?, ?)', [newCode(prefix), orgId, 'organization', now]);
      }
      for (const c of Array.isArray(courses) ? courses : []) {
        if (!c?.id || !c?.title) continue;
        const existing = queryOne("SELECT code FROM referral_codes WHERE orgId = ? AND kind = 'course' AND itemId = ?", [orgId, String(c.id)]);
        if (existing) runSql('UPDATE referral_codes SET label = ? WHERE code = ?', [String(c.title), existing.code]);
        else runSql('INSERT INTO referral_codes (code, orgId, kind, itemId, label, createdAt) VALUES (?, ?, ?, ?, ?, ?)', [newCode(prefix), orgId, 'course', String(c.id), String(c.title), now]);
      }
      res.json(listOrgCodes(orgId));
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // An organisation's codes are its own: anyone holding one could ask to join under its name.
  app.get('/api/referral-codes/org/:orgId', requireAuth, (req: any, res) => {
    try {
      if (!ownsProfile(req.auth, String(req.params.orgId))) return res.status(403).json({ error: 'Only the organization can see its codes.' });
      res.json(listOrgCodes(req.params.orgId));
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // --- Joining an organization (a sacco) with its code ---
  // The member types the code and waits. Nothing is verified until the organization says yes, and only the organization's
  // own owner can say it.
  const setSaccoState = (userId: string, patch: (raw: any) => any, verified?: boolean) => {
    const user = queryOne('SELECT rawData FROM providers WHERE id = ?', [userId]);
    let raw: any = {};
    try { raw = JSON.parse(user?.rawData || '{}'); } catch (_) {}
    raw = patch(raw);
    if (verified) runSql('UPDATE providers SET isVerified = 1, rawData = ? WHERE id = ?', [JSON.stringify(raw), userId]);
    else runSql('UPDATE providers SET rawData = ? WHERE id = ?', [JSON.stringify(raw), userId]);
  };

  // Asking to join an organisation with its code. The older "redeem" route used to verify at once, without the
  // organisation's say; it now does exactly this too, so every verification waits for the organisation to approve.
  const requestToJoin = (req: any, res: any) => {
    try {
      const code = String(req.body?.code || '').trim().toUpperCase();
      const userId = String(req.body?.userId || '');
      if (!code || !userId) return res.status(400).json({ error: 'Enter the code your organization gave you.' });
      if (!ownsProfile(req.auth, userId)) return res.status(403).json({ error: 'You can only use a code for your own account.' });
      const ref = queryOne('SELECT * FROM referral_codes WHERE code = ?', [code]);
      if (!ref) return res.status(404).json({ error: 'That code does not exist. Check it with your organization.' });
      if (ref.orgId === userId) return res.status(400).json({ error: 'An organization cannot use its own code.' });
      const org = queryOne('SELECT id, name, role, rawData FROM providers WHERE id = ?', [ref.orgId]);
      if (!org || !orgIsApproved(org) || !queryOne('SELECT id FROM providers WHERE id = ?', [userId])) return res.status(404).json({ error: 'That code could not be used.' });
      const existing = queryOne('SELECT status FROM referral_redemptions WHERE userId = ?', [userId]);
      if (existing && (existing.status || 'approved') === 'approved') return res.status(409).json({ error: 'You are already verified through an organization.' });
      if (existing && existing.status === 'pending') return res.status(409).json({ error: 'Your request is already waiting for the organization to verify you.' });
      const now = new Date().toISOString();
      // A rejected request may be tried again, with the same code or another.
      runSql('INSERT OR REPLACE INTO referral_redemptions (userId, code, orgId, createdAt, status) VALUES (?, ?, ?, ?, ?)', [userId, code, ref.orgId, now, 'pending']);
      setSaccoState(userId, (raw) => ({ ...raw, isSaccoVerified: false, saccoMember: { saccoId: org.id, saccoName: org.name, saccoCode: code, status: 'Pending', requestedAt: now } }));
      res.json({ status: 'pending', orgId: org.id, orgName: org.name, courseTitle: ref.label || null });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  };
  app.post('/api/referral-codes/request', requireAuth, requestToJoin);
  app.post('/api/referral-codes/redeem', requireAuth, requestToJoin);

  // Where the member's request stands: none, pending, approved or rejected.
  app.get('/api/referral-codes/mine/:userId', requireAuth, (req: any, res) => {
    try {
      const userId = String(req.params.userId);
      if (!ownsProfile(req.auth, userId)) return res.status(403).json({ error: 'You can only look at your own request.' });
      const r = queryOne('SELECT r.code, r.orgId, r.status, r.createdAt, p.name AS orgName FROM referral_redemptions r LEFT JOIN providers p ON p.id = r.orgId WHERE r.userId = ?', [userId]);
      if (!r) return res.json({ status: 'none' });
      res.json({ status: r.status || 'approved', code: r.code, orgId: r.orgId, orgName: r.orgName || '', requestedAt: r.createdAt });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // The organization's own owner sees who is waiting, with the number to check them by.
  app.get('/api/referral-codes/pending/:orgId', requireAuth, (req: any, res) => {
    try {
      const orgId = String(req.params.orgId);
      if (!ownsProfile(req.auth, orgId)) return res.status(403).json({ error: 'Only the organization can see its requests.' });
      res.json(queryAll(
        `SELECT r.userId, r.code, r.createdAt, p.name AS userName, p.phone AS userPhone
           FROM referral_redemptions r JOIN providers p ON p.id = r.userId
          WHERE r.orgId = ? AND r.status = 'pending' ORDER BY r.createdAt`, [orgId]));
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/referral-codes/decide', requireAuth, (req: any, res) => {
    try {
      const userId = String(req.body?.userId || '');
      const decision = req.body?.decision === 'approve' ? 'approve' : req.body?.decision === 'reject' ? 'reject' : '';
      if (!userId || !decision) return res.status(400).json({ error: 'Say who, and approve or reject.' });
      const r = queryOne("SELECT * FROM referral_redemptions WHERE userId = ? AND status = 'pending'", [userId]);
      if (!r) return res.status(404).json({ error: 'There is no request waiting from that member.' });
      if (!ownsProfile(req.auth, r.orgId)) return res.status(403).json({ error: 'Only the organization can decide this request.' });
      const org = queryOne('SELECT id, name, role, rawData FROM providers WHERE id = ?', [r.orgId]);
      if (decision === 'approve' && !orgIsApproved(org)) return res.status(403).json({ error: 'Your organisation needs approval from NikoSoko before it can verify members.' });
      const label = queryOne('SELECT label FROM referral_codes WHERE code = ?', [r.code])?.label;
      const now = new Date().toISOString();
      if (decision === 'approve') {
        runSql("UPDATE referral_redemptions SET status = 'approved' WHERE userId = ?", [userId]);
        setSaccoState(userId, (raw) => ({ ...raw, referralCodeUsed: r.code, isReferred: true, isSaccoVerified: true, verifiedByOrgId: org?.id, verifiedByOrgName: org?.name, verifiedForCourse: label || undefined,
          saccoMember: { ...(raw.saccoMember || {}), saccoId: org?.id, saccoName: org?.name, saccoCode: r.code, status: 'Confirmed', confirmedAt: now } }), true);
      } else {
        runSql("UPDATE referral_redemptions SET status = 'rejected' WHERE userId = ?", [userId]);
        setSaccoState(userId, (raw) => ({ ...raw, isSaccoVerified: false, saccoMember: { ...(raw.saccoMember || {}), status: 'Rejected' } }));
      }
      res.json({ success: true, status: decision === 'approve' ? 'approved' : 'rejected' });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // The organisation's confirmed members, for its own console only. Only people the organisation itself approved.
  app.get('/api/referral-codes/members/:orgId', requireAuth, (req: any, res) => {
    try {
      const orgId = String(req.params.orgId);
      if (!ownsProfile(req.auth, orgId)) return res.status(403).json({ error: 'Only the organization can see its members.' });
      res.json(queryAll(
        `SELECT r.userId, r.code, r.createdAt, c.label AS courseTitle, p.name AS userName, p.phone AS userPhone, p.service AS service
           FROM referral_redemptions r JOIN providers p ON p.id = r.userId LEFT JOIN referral_codes c ON c.code = r.code
          WHERE r.orgId = ? AND COALESCE(r.status, 'approved') = 'approved' ORDER BY p.name`, [orgId]));
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // The organisation takes back a verification it gave. The person keeps their profile and may ask again later.
  // Their general Verified flag is left alone, since an admin may have set it for another reason (an ID check).
  app.post('/api/referral-codes/remove', requireAuth, (req: any, res) => {
    try {
      const userId = String(req.body?.userId || '');
      if (!userId) return res.status(400).json({ error: 'Say who to remove.' });
      const r = queryOne("SELECT * FROM referral_redemptions WHERE userId = ? AND COALESCE(status, 'approved') = 'approved'", [userId]);
      if (!r) return res.status(404).json({ error: 'That person is not a confirmed member.' });
      if (!ownsProfile(req.auth, r.orgId)) return res.status(403).json({ error: 'Only the organization can remove its members.' });
      runSql("UPDATE referral_redemptions SET status = 'removed' WHERE userId = ?", [userId]);
      setSaccoState(userId, (raw) => {
        const { verifiedByOrgId: _a, verifiedByOrgName: _b, verifiedForCourse: _c, referralCodeUsed: _d, ...rest } = raw;
        return { ...rest, isReferred: false, isSaccoVerified: false, saccoMember: { ...(raw.saccoMember || {}), status: 'Removed' } };
      });
      res.json({ success: true });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Location-targeted hero banners (e.g. "Karura Forest" for users near Ruaka). Public read, admin-managed.
  app.get('/api/banners', (req, res) => {
    try {
      res.json(queryAll('SELECT * FROM hero_banners WHERE isActive = 1 ORDER BY createdAt DESC'));
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get('/api/banners/all', requireAdmin, (req, res) => {
    try {
      res.json(queryAll('SELECT * FROM hero_banners ORDER BY createdAt DESC'));
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/banners', requireAdmin, (req, res) => {
    try {
      const b = req.body || {};
      if (!b.imageUrl || !b.title) return res.status(400).json({ error: 'title and imageUrl are required' });
      const id = b.id || `banner-${Date.now()}`;
      const num = (v: any) => (v === '' || v == null || isNaN(Number(v)) ? null : Number(v));
      runSql(
        `INSERT OR REPLACE INTO hero_banners (id, title, subtitle, imageUrl, area, latitude, longitude, radiusKm, isActive, createdAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, b.title, b.subtitle || '', b.imageUrl, b.area || '', num(b.latitude), num(b.longitude), num(b.radiusKm) ?? 5, b.isActive === false || b.isActive === 0 ? 0 : 1, b.createdAt || new Date().toISOString()]
      );
      res.json({ success: true, id });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.delete('/api/banners/:id', requireAdmin, (req, res) => {
    try {
      runSql('DELETE FROM hero_banners WHERE id = ?', [req.params.id]);
      res.json({ success: true });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Ratings: one rating per rater per provider; the average is always computed from real rows.
  app.post('/api/ratings', requireAuth, (req, res) => {
    try {
      const { providerId, rating, comment } = req.body || {};
      const raterKey = (req as any).auth.sub; // from the signed login token, never from the request body
      const stars = Math.round(Number(rating));
      if (!providerId || !raterKey || !(stars >= 1 && stars <= 5)) {
        return res.status(400).json({ error: 'providerId, raterKey and a rating of 1-5 are required' });
      }
      if (ownsProfile((req as any).auth, String(providerId))) return res.status(400).json({ error: 'You cannot rate yourself' });
      if (!queryOne('SELECT id FROM providers WHERE id = ?', [providerId])) return res.status(404).json({ error: 'Provider not found' });
      // One rating per verified user per provider per day (Nairobi time). A newer rating replaces the older one.
      const nairobiDay = (d: Date) => new Date(d.getTime() + 3 * 3600 * 1000).toISOString().slice(0, 10);
      const prev = queryOne('SELECT createdAt FROM ratings WHERE providerId = ? AND raterKey = ?', [providerId, String(raterKey)]);
      if (prev?.createdAt && nairobiDay(new Date(prev.createdAt)) === nairobiDay(new Date())) {
        return res.status(429).json({ error: 'You have already rated this provider today. You can rate again tomorrow.' });
      }
      runSql(
        `INSERT INTO ratings (id, providerId, raterKey, stars, comment, createdAt) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(providerId, raterKey) DO UPDATE SET stars = excluded.stars, comment = excluded.comment, createdAt = excluded.createdAt`,
        [`rt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, providerId, String(raterKey), stars, String(comment || '').slice(0, 500), new Date().toISOString()]
      );
      const agg = queryOne('SELECT AVG(stars) AS avg, COUNT(*) AS n FROM ratings WHERE providerId = ?', [providerId]);
      const rating_ = Math.round(Number(agg.avg) * 10) / 10;
      runSql('UPDATE providers SET rating = ?, reviewsCount = ? WHERE id = ?', [rating_, agg.n, providerId]);
      res.json({ success: true, rating: rating_, reviewsCount: agg.n });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.delete('/api/providers/:id', requireAdmin, (req, res) => {
    try {
      runSql('DELETE FROM providers WHERE id = ?', [req.params.id]);
      res.json({ success: true });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Catalogue Items Endpoints
  app.get('/api/catalogue', (req, res) => {
    try {
      res.set('Cache-Control', 'no-cache');
      const rows = queryAll('SELECT * FROM catalogue_items');
      const formatted = rows.map(r => ({
        ...r,
        imageUrls: typeof r.images === 'string' ? JSON.parse(r.images || '[]') : (r.images || []),
        isVerified: Boolean(r.isVerified)
      }));
      res.json(formatted);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });
  // --- Uploads ---
  // Only real JPEG, PNG or WebP images are accepted (checked by their bytes, not by what the app claims), the server
  // names every file itself so nobody can overwrite another's, and ID scans and selfies are kept outside the public
  // folder: only the admin can open them.
  const PRIVATE_UPLOAD_DIR = path.join(process.cwd(), 'private_uploads');
  const IMAGE_KINDS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
  const sniffImage = (buf: Buffer): string | null => {
    if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
    if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
    if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
    return null;
  };
  const UPLOAD_MAX_BYTES = 5 * 1024 * 1024;

  app.post('/api/upload', requireAuth, (req: any, res) => {
    try {
      const a: TokenPayload = req.auth;
      if (tooManyAttempts(`upload:${a.sub}`, 60, 60 * 60 * 1000)) return res.status(429).json({ error: 'Too many uploads. Try again in an hour.' });
      const { dataUrl } = req.body || {};
      const m = typeof dataUrl === 'string' ? dataUrl.match(/^data:([a-z/+.-]+);base64,([A-Za-z0-9+/=\s]+)$/i) : null;
      if (!m) return res.status(400).json({ error: 'Send a JPEG, PNG or WebP image.' });
      const buffer = Buffer.from(m[2], 'base64');
      if (buffer.length > UPLOAD_MAX_BYTES) return res.status(413).json({ error: 'That image is too large (5 MB at most).' });
      const real = sniffImage(buffer);
      if (!real) return res.status(400).json({ error: 'Send a JPEG, PNG or WebP image.' });
      const ext = IMAGE_KINDS[real];

      // What the image is for. The older app sends only a path; ID scans and selfies are recognised from it.
      const hint = String(req.body?.kind || req.body?.path || '');
      const isPrivate = /^(id|selfie)$/.test(String(req.body?.kind || '')) || /(^|\/)(id|selfie)_/.test(hint);
      const isBanner = /^banners?(\/|$)/.test(hint) || req.body?.kind === 'banner';
      if (isBanner && !isAdminAuth(a)) return res.status(403).json({ error: 'Only the admin can upload banners.' });
      const owner = a.sub.replace(/[^a-zA-Z0-9_-]/g, '_');
      const name = `${crypto.randomUUID()}.${ext}`;

      if (isPrivate) {
        const rel = path.posix.join('ids', owner, name);
        fs.mkdirSync(path.join(PRIVATE_UPLOAD_DIR, 'ids', owner), { recursive: true });
        fs.writeFileSync(path.join(PRIVATE_UPLOAD_DIR, rel), buffer, { mode: 0o600 });
        return res.json({ success: true, url: `/api/private-uploads/${rel}` });
      }
      const rel = path.posix.join(isBanner ? 'banners' : `users/${owner}`, name);
      fs.mkdirSync(path.join(process.cwd(), 'uploads', path.posix.dirname(rel)), { recursive: true });
      fs.writeFileSync(path.join(process.cwd(), 'uploads', rel), buffer);
      res.json({ success: true, url: `/uploads/${rel}` });
    } catch (e: any) {
      console.error('Upload failed:', e);
      res.status(500).json({ error: 'Upload failed.' });
    }
  });

  // ID scans and selfies: the admin only (signed in with the authenticator app), for verification.
  const sendPrivateImage = (res: any, file: string) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'inline');
    res.sendFile(file);
  };
  app.get('/api/private-uploads/ids/:owner/:name', requireAuth, (req: any, res) => {
    if (!isAdminAuth(req.auth)) return res.status(404).json({ error: 'Not found.' });
    const owner = String(req.params.owner), name = String(req.params.name);
    if (!/^[a-zA-Z0-9_-]+$/.test(owner) || !/^[a-f0-9-]{36}\.(jpg|png|webp)$/.test(name)) return res.status(404).json({ error: 'Not found.' });
    const file = path.join(PRIVATE_UPLOAD_DIR, 'ids', owner, name);
    if (!fs.existsSync(file)) return res.status(404).json({ error: 'Not found.' });
    sendPrivateImage(res, file);
  });
  // Scans uploaded before the private folder existed were saved in the public folder as .../id_* or .../selfie_*.
  // At start-up they are moved to private_uploads/legacy/, keeping their path, so no public route can reach them,
  // whatever the address looks like. Their saved addresses do not change: the admin reaches them here.
  const LEGACY_ID_DIR = path.join(PRIVATE_UPLOAD_DIR, 'legacy');
  const isIdFileName = (name: string) => /^(id|selfie)_/i.test(name);
  const moveOldIdScans = () => {
    const publicDir = path.join(process.cwd(), 'uploads');
    let moved = 0;
    const walk = (dir: string) => {
      let entries: any[] = [];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) { walk(full); continue; }
        if (!e.isFile() || !isIdFileName(e.name)) continue;
        const target = path.join(LEGACY_ID_DIR, path.relative(publicDir, full));
        try {
          fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
          try { fs.renameSync(full, target); } catch { fs.copyFileSync(full, target); fs.unlinkSync(full); }
          fs.chmodSync(target, 0o600);
          moved++;
        } catch (err: any) {
          console.error(`[uploads] Could not move an old ID scan out of the public folder: ${err?.message || err}`);
        }
      }
    };
    walk(publicDir);
    if (moved) console.log(`[uploads] Moved ${moved} old ID scan(s) and selfie(s) from uploads/ to private_uploads/legacy/.`);
  };
  moveOldIdScans();

  app.get('/api/admin/legacy-id-file', requireAuth, (req: any, res) => {
    if (!isAdminAuth(req.auth)) return res.status(404).json({ error: 'Not found.' });
    const rel = String(req.query.path || '').replace(/^\/uploads\//, '');
    if (!/^users\/[a-zA-Z0-9_-]+\/(id|selfie)_[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(rel)) return res.status(404).json({ error: 'Not found.' });
    const file = [path.join(LEGACY_ID_DIR, rel), path.join(process.cwd(), 'uploads', rel)].find(f => fs.existsSync(f));
    if (!file) return res.status(404).json({ error: 'Not found.' });
    sendPrivateImage(res, file);
  });


  app.post('/api/catalogue', requireAuth, (req, res) => {
    try {
      const item = req.body;
      const id = item.id || `cat-${Date.now()}`;
      if (!item.providerId || !ownsProfile((req as any).auth, String(item.providerId))) return res.status(403).json({ error: 'You can only add items to your own catalogue.' });
      // Saving with an existing id replaces that item, so it must be one of the person's own.
      const prior = queryOne('SELECT providerId, isVerified FROM catalogue_items WHERE id = ?', [String(id)]);
      if (prior && !ownsProfile((req as any).auth, String(prior.providerId))) return res.status(403).json({ error: 'That item belongs to someone else.' });
      // Only the admin verifies an item; an owner's save keeps what is stored.
      if (!isAdminAuth((req as any).auth)) item.isVerified = Boolean(prior?.isVerified);
      const imagesJson = JSON.stringify(item.imageUrls || item.images || []);

      runSql(
        `INSERT OR REPLACE INTO catalogue_items (id, providerId, title, category, price, description, isVerified, images, serialNumber, duration, discountInfo, externalLink, createdAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id, item.providerId || '', item.title || '', item.category || '', item.price || '',
          item.description || '', item.isVerified ? 1 : 0, imagesJson, item.serialNumber || '',
          item.duration || '', item.discountInfo || '', item.externalLink || '', new Date().toISOString()
        ]
      );

      res.json({ success: true, id });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.delete('/api/catalogue/:id', requireAuth, (req, res) => {
    try {
      const row = queryOne('SELECT providerId FROM catalogue_items WHERE id = ?', [req.params.id]);
      if (row && !ownsProfile((req as any).auth, String(row.providerId))) return res.status(403).json({ error: 'You can only delete your own items.' });
      runSql('DELETE FROM catalogue_items WHERE id = ?', [req.params.id]);
      res.json({ success: true });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Messages Endpoints
  // Each person sees only the messages they sent or received (on any of their profiles).
  app.get('/api/messages', requireAuth, (req: any, res) => {
    try {
      const ids = idsForPhone(req.auth.phone);
      if (!ids.includes(req.auth.sub)) ids.push(req.auth.sub);
      const marks = ids.map(() => '?').join(',');
      const rows = queryAll(`SELECT * FROM messages WHERE senderId IN (${marks}) OR recipientId IN (${marks}) ORDER BY timestamp ASC`, [...ids, ...ids]);
      res.json(rows);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/messages', requireAuth, (req, res) => {
    try {
      const m = req.body;
      const id = m.id || `msg-${Date.now()}`;
      if (!ownsProfile((req as any).auth, String(m.senderId))) return res.status(403).json({ error: 'You can only send messages as yourself.' });
      if (queryOne('SELECT id FROM messages WHERE id = ?', [String(id)])) return res.status(409).json({ error: 'That message already exists.' });
      // Names come from the profiles, so nobody can send a message that looks as if it came from someone else.
      const senderName = queryOne('SELECT name FROM providers WHERE id = ?', [String(m.senderId)])?.name || m.senderName || '';
      const recipientName = queryOne('SELECT name FROM providers WHERE id = ?', [String(m.recipientId)])?.name || m.recipientName || '';
      runSql(
        `INSERT INTO messages (id, senderId, recipientId, senderName, recipientName, text, timestamp, isRead)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, m.senderId, m.recipientId, senderName, recipientName, String(m.text ?? '').slice(0, 5000), new Date().toISOString(), 0]
      );
      res.json({ success: true, id });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // --- M-Pesa Daraja payments ---
  // A booking is "Paid" only when Safaricom confirms it: the callback arrives at a secret address, and the server
  // then asks Safaricom itself (STK query) before changing anything. Nothing the app sends can mark a booking paid,
  // and there is no simulated success: without real M-Pesa keys, payment is simply unavailable.
  runSql(`CREATE TABLE IF NOT EXISTS mpesa_requests (
    checkoutRequestId TEXT PRIMARY KEY, bookingId TEXT NOT NULL, phone TEXT, amount INTEGER NOT NULL,
    status TEXT NOT NULL, receipt TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`);

  const MPESA_CALLBACK_KEY = process.env.MPESA_CALLBACK_SECRET || derivedSecret('mpesa-callback');

  function getMpesaCredentials() {
    const env = process.env.MPESA_ENV === 'production' ? 'production' : 'sandbox';
    const consumerKey = process.env.MPESA_CONSUMER_KEY || '';
    const consumerSecret = process.env.MPESA_CONSUMER_SECRET || '';
    const shortcode = process.env.MPESA_SHORTCODE || '';
    const passkey = process.env.MPESA_PASSKEY || '';
    const base = (process.env.MPESA_CALLBACK_URL || 'https://nikosoko.com/api/mpesa/callback').replace(/\/+$/, '');
    const isConfigured = Boolean(consumerKey && consumerSecret && shortcode && passkey &&
      !consumerKey.includes('your_mpesa') && !consumerSecret.includes('your_mpesa'));
    return {
      isConfigured, env,
      baseUrl: env === 'production' ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke',
      consumerKey, consumerSecret, shortcode, passkey,
      callbackUrl: `${base}/${MPESA_CALLBACK_KEY}`,
    };
  }

  async function fetchDarajaOAuthToken(baseUrl: string, consumerKey: string, consumerSecret: string): Promise<string | null> {
    try {
      const authHeader = Buffer.from(`${consumerKey}:${consumerSecret}`).toString('base64');
      const res = await fetch(`${baseUrl}/oauth/v1/generate?grant_type=client_credentials`, { headers: { Authorization: `Basic ${authHeader}` }, signal: AbortSignal.timeout(15000) });
      if (!res.ok) { console.warn(`[M-PESA] OAuth token request returned ${res.status}`); return null; }
      const data = await res.json();
      return data.access_token || null;
    } catch (err: any) {
      console.warn(`[M-PESA] OAuth token error: ${err?.message || err}`);
      return null;
    }
  }

  const darajaStamp = (creds: ReturnType<typeof getMpesaCredentials>) => {
    // Safaricom expects Kenyan time, YYYYMMDDHHmmss.
    const ts = new Date(Date.now() + 3 * 3600e3).toISOString().replace(/[-:T.]/g, '').slice(0, 14);
    return { Timestamp: ts, Password: Buffer.from(`${creds.shortcode}${creds.passkey}${ts}`).toString('base64') };
  };

  /** Asks Safaricom for the result of one STK request. 'paid', 'failed', or 'pending' (no answer yet). */
  async function queryStkResult(checkoutRequestId: string): Promise<'paid' | 'failed' | 'pending'> {
    const creds = getMpesaCredentials();
    if (!creds.isConfigured) return 'pending';
    const token = await fetchDarajaOAuthToken(creds.baseUrl, creds.consumerKey, creds.consumerSecret);
    if (!token) return 'pending';
    try {
      const res = await fetch(`${creds.baseUrl}/mpesa/stkpushquery/v1/query`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ BusinessShortCode: creds.shortcode, ...darajaStamp(creds), CheckoutRequestID: checkoutRequestId }),
        signal: AbortSignal.timeout(15000),
      });
      const data: any = await res.json().catch(() => ({}));
      if (String(data.ResultCode) === '0') return 'paid';
      // 4999: Safaricom is still processing it (the customer may still be typing the PIN).
      if (String(data.ResultCode) === '4999') return 'pending';
      if (data.ResultCode !== undefined && data.ResultCode !== null && data.ResultCode !== '') return 'failed';
      return 'pending';
    } catch (_) {
      return 'pending';
    }
  }

  /** Records a confirmed result for one request, and marks its booking paid only when Safaricom says so. */
  const settleMpesaRequest = (checkoutRequestId: string, result: 'paid' | 'failed', receipt: string, paidAmount: number | null) => {
    const r = queryOne('SELECT * FROM mpesa_requests WHERE checkoutRequestId = ?', [checkoutRequestId]);
    if (!r) return;
    const now = new Date().toISOString();
    // A status check can settle a payment before Safaricom's callback brings the receipt number: keep it when it comes.
    if (r.status === 'Paid') {
      if (result === 'paid' && receipt && !r.receipt) {
        runSql('UPDATE mpesa_requests SET receipt = ?, updatedAt = ? WHERE checkoutRequestId = ?', [receipt, now, checkoutRequestId]);
        runSql("UPDATE bookings SET mpesaReceiptNumber = ?, updatedAt = ? WHERE id = ? AND (mpesaReceiptNumber IS NULL OR mpesaReceiptNumber = '')", [receipt, now, r.bookingId]);
      }
      return;
    }
    // A request marked failed can still turn out paid (Safaricom confirmed it later); a failure never undoes a payment.
    if (r.status !== 'PromptSent' && !(r.status === 'Failed' && result === 'paid')) return;
    if (result === 'paid' && (paidAmount === null || Math.round(paidAmount) === Number(r.amount))) {
      runSql("UPDATE mpesa_requests SET status = 'Paid', receipt = ?, updatedAt = ? WHERE checkoutRequestId = ?", [receipt, now, checkoutRequestId]);
      runSql("UPDATE bookings SET paymentStatus = 'Paid', paidDepositAmount = ?, mpesaReceiptNumber = ?, mpesaPhoneNumber = ?, updatedAt = ? WHERE id = ?",
        [Number(r.amount), receipt, r.phone || '', now, r.bookingId]);
    } else {
      runSql("UPDATE mpesa_requests SET status = 'Failed', updatedAt = ? WHERE checkoutRequestId = ?", [now, checkoutRequestId]);
    }
    saveDb();
  };

  // Start a payment for one of the caller's own unpaid bookings. The amount is the booking's deposit, not the app's.
  app.post('/api/mpesa/stkpush', requireAuth, async (req: any, res) => {
    try {
      const creds = getMpesaCredentials();
      if (!creds.isConfigured) return res.status(503).json({ error: 'M-Pesa payments are not available yet. Your booking request still goes to the professional.' });
      const booking = queryOne('SELECT * FROM bookings WHERE id = ?', [String(req.body?.bookingId || '')]);
      if (!booking || bookingRole(req.auth, booking) !== 'client') return res.status(404).json({ error: 'Booking not found.' });
      if (booking.paymentStatus === 'Paid') return res.status(409).json({ error: 'This booking is already paid.' });
      const amount = Math.round(Number(booking.minBookingFee || 0));
      if (!(amount >= 1)) return res.status(400).json({ error: 'This booking has no deposit to pay.' });
      const phone = formatToE164(String(req.body?.phone || booking.clientPhone || '').trim());
      if (!/^\+2547\d{8}$|^\+2541\d{8}$/.test(phone)) return res.status(400).json({ error: 'Enter a Safaricom number to pay with M-Pesa.' });

      const token = await fetchDarajaOAuthToken(creds.baseUrl, creds.consumerKey, creds.consumerSecret);
      if (!token) return res.status(502).json({ error: 'M-Pesa is not answering. Try again in a few minutes.' });
      const darajaRes = await fetch(`${creds.baseUrl}/mpesa/stkpush/v1/processrequest`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          BusinessShortCode: creds.shortcode, ...darajaStamp(creds), TransactionType: 'CustomerPayBillOnline',
          Amount: amount, PartyA: phone.slice(1), PartyB: creds.shortcode, PhoneNumber: phone.slice(1),
          CallBackURL: creds.callbackUrl, AccountReference: `NikoSoko ${String(booking.id).slice(-8)}`,
          TransactionDesc: 'Booking deposit',
        }),
        signal: AbortSignal.timeout(20000),
      });
      const data: any = await darajaRes.json().catch(() => ({}));
      if (!darajaRes.ok || data.ResponseCode !== '0' || !data.CheckoutRequestID) {
        return res.status(502).json({ error: data.errorMessage || data.ResponseDescription || 'M-Pesa did not accept the request.' });
      }
      const now = new Date().toISOString();
      runSql('INSERT INTO mpesa_requests (checkoutRequestId, bookingId, phone, amount, status, receipt, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [data.CheckoutRequestID, booking.id, phone, amount, 'PromptSent', '', now, now]);
      saveDb();
      res.json({ ResponseCode: '0', CheckoutRequestID: data.CheckoutRequestID, CustomerMessage: data.CustomerMessage || 'Enter your M-Pesa PIN on your phone.', Amount: amount });
    } catch (e: any) {
      console.error('[M-PESA] stkpush error:', e);
      res.status(500).json({ error: 'Payment could not be started.' });
    }
  });

  // The app asks whether a payment went through. If Safaricom's callback has not come, the server asks Safaricom.
  app.get('/api/mpesa/status/:checkoutRequestId', requireAuth, async (req: any, res) => {
    try {
      const r = queryOne('SELECT * FROM mpesa_requests WHERE checkoutRequestId = ?', [String(req.params.checkoutRequestId)]);
      const booking = r ? queryOne('SELECT * FROM bookings WHERE id = ?', [r.bookingId]) : null;
      if (!r || !booking || !bookingRole(req.auth, booking)) return res.status(404).json({ error: 'Not found.' });
      if (r.status === 'PromptSent' && Date.now() - Date.parse(r.createdAt) > 20000) {
        const result = await queryStkResult(r.checkoutRequestId);
        if (result !== 'pending') settleMpesaRequest(r.checkoutRequestId, result, result === 'paid' ? (r.receipt || '') : '', null);
      }
      const now = queryOne('SELECT status, receipt FROM mpesa_requests WHERE checkoutRequestId = ?', [r.checkoutRequestId]);
      res.json({ status: now.status, receipt: now.status === 'Paid' ? now.receipt : '' });
    } catch (e: any) {
      res.status(500).json({ error: 'Could not check the payment.' });
    }
  });

  // Safaricom's callback. Only the secret address is accepted, and even then the result is checked with Safaricom.
  app.post('/api/mpesa/callback/:key', async (req, res) => {
    // Always answer Safaricom with "accepted" so it does not retry; act only on genuine, confirmed results.
    res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
    try {
      if (!sameSecret(String(req.params.key), MPESA_CALLBACK_KEY)) { console.warn('[M-PESA] callback with a wrong key ignored'); return; }
      const cb = req.body?.Body?.stkCallback;
      const checkoutId = String(cb?.CheckoutRequestID || '');
      if (!checkoutId) return;
      const items: any[] = cb?.CallbackMetadata?.Item || [];
      const receipt = String(items.find(i => i?.Name === 'MpesaReceiptNumber')?.Value || '');
      const amount = Number(items.find(i => i?.Name === 'Amount')?.Value);
      const confirmed = await queryStkResult(checkoutId);
      if (confirmed === 'pending') return; // the app's status check will ask again
      settleMpesaRequest(checkoutId, confirmed, receipt, Number.isFinite(amount) ? amount : null);
    } catch (e) {
      console.error('[M-PESA] callback error:', e);
    }
  });
  // The old address without the secret: accepted and ignored, so nothing can be faked through it.
  app.post('/api/mpesa/callback', (_req, res) => res.json({ ResultCode: 0, ResultDesc: 'Accepted' }));

  // --- Bookings API Endpoints ---
  // Who the signed-in person is on a booking: its client, its provider, the admin, or nobody.
  const bookingRole = (a: TokenPayload, bk: any): 'admin' | 'provider' | 'client' | null => {
    if (!bk) return null;
    if (isAdminAuth(a)) return 'admin';
    const ids = idsForPhone(a.phone);
    if (!ids.includes(a.sub)) ids.push(a.sub);
    if (bk.providerId && ids.includes(String(bk.providerId))) return 'provider';
    if (bk.clientId && ids.includes(String(bk.clientId))) return 'client';
    if (!bk.clientId && last9(bk.clientPhone) === a.phone) return 'client';
    return null;
  };

  app.get('/api/bookings', requireAuth, (req: any, res) => {
    try {
      const { userId, providerId, status } = req.query;
      let sql = 'SELECT * FROM bookings WHERE 1=1';
      const params: any[] = [];

      if (userId) {
        sql += ' AND (clientId = ? OR providerId = ?)';
        params.push(userId, userId);
      } else if (providerId) {
        sql += ' AND providerId = ?';
        params.push(providerId);
      }

      if (status) {
        sql += ' AND status = ?';
        params.push(status);
      }

      sql += ' ORDER BY date ASC, time ASC';

      // Only bookings the person is part of: clients' names, phones and addresses are nobody else's business.
      const rows = queryAll(sql, params).filter(r => bookingRole(req.auth, r) !== null);
      const formatted = rows.map(r => ({
        ...r,
        isCalendarSynced: Boolean(r.isCalendarSynced),
        estimatedFee: Number(r.estimatedFee || 0),
        minBookingFee: Number(r.minBookingFee || 0),
        paidDepositAmount: Number(r.paidDepositAmount || 0)
      }));

      res.json(formatted);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  registerQaribuBridge({ app, requireAuth });

  app.post('/api/bookings', requireAuth, (req: any, res) => {
    try {
      const b = req.body || {};
      const id = b.id || `book-${Date.now()}`;
      const now = new Date().toISOString();
      const a: TokenPayload = req.auth;
      const already = queryOne('SELECT * FROM bookings WHERE id = ?', [id]);
      // Bookings are "coming soon" until M-Pesa is integrated. Set BOOKINGS_OPEN=1 in .env to accept them again.
      if (!already && !isAdminAuth(a) && process.env.BOOKINGS_OPEN !== '1') {
        return res.status(503).json({ error: 'Booking on NikoSoko is coming soon. Call or message the professional directly for now.' });
      }
      if (already && !bookingRole(a, already)) return res.status(403).json({ error: 'That booking belongs to someone else.' });
      if (already && !isAdminAuth(a)) {
        // Saving an existing booking again changes only what its client and professional may change (see PUT below).
        for (const k of Object.keys(b)) if (!['status', 'date', 'time', 'location', 'notes', 'googleCalendarEventId', 'googleCalendarHtmlLink', 'isCalendarSynced'].includes(k)) delete b[k];
        if ((b.status === 'Confirmed' || b.status === 'Completed') && bookingRole(a, already) !== 'provider') delete b.status;
        Object.assign(b, { ...already, ...b, id });
      } else if (!isAdminAuth(a)) {
        const pro = b.providerId ? queryOne('SELECT * FROM providers WHERE id = ?', [String(b.providerId)]) : null;
        if (!pro) return res.status(404).json({ error: 'That professional could not be found.' });
        // Who is booked and the deposit come from the professional's own profile, never from the app.
        const proRaw = parseRaw(pro);
        const hourly = parseFloat(String(pro.hourlyRate || proRaw.hourlyRate || '').replace(/[^\d.]/g, '')) || 1000;
        const setDeposit = Number(proRaw.minBookingDeposit);
        b.minBookingFee = setDeposit > 0 ? Math.round(setDeposit) : Math.max(300, Math.round(hourly * 0.3));
        b.estimatedFee = hourly;
        b.providerName = pro.name || '';
        b.providerPhone = pro.phone || '';
        b.providerAvatar = pro.avatarUrl || '';
        b.providerService = pro.service || b.providerService || '';
      }
      if (!already && !isAdminAuth(a)) {
        // A booking is made by the signed-in person, for themselves.
        if (!b.clientId || !ownsProfile(a, String(b.clientId))) b.clientId = a.sub;
        if (b.providerId && ownsProfile(a, String(b.providerId))) {
          return res.status(400).json({ error: 'You cannot book yourself.' });
        }
        // Payment is set only by a confirmed M-Pesa result, never by the app. A new booking is a request.
        b.paymentStatus = already?.paymentStatus || 'Pending';
        b.paidDepositAmount = already?.paidDepositAmount || 0;
        b.mpesaReceiptNumber = already?.mpesaReceiptNumber || '';
        b.mpesaPhoneNumber = already?.mpesaPhoneNumber || '';
        b.status = already ? already.status : 'Pending';
        b.createdAt = already?.createdAt;
      }

      runSql(
        `INSERT OR REPLACE INTO bookings (
          id, providerId, providerName, providerPhone, providerAvatar, providerService,
          clientId, clientName, clientEmail, clientPhone, date, time, serviceTitle,
          estimatedFee, minBookingFee, paidDepositAmount, mpesaReceiptNumber, mpesaPhoneNumber,
          paymentStatus, status, location, notes, googleCalendarEventId, googleCalendarHtmlLink,
          isCalendarSynced, cancellationReason, cancelledBy, cancelledAt, createdAt, updatedAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id, b.providerId || '', b.providerName || '', b.providerPhone || '', b.providerAvatar || '', b.providerService || '',
          b.clientId || '', b.clientName || '', b.clientEmail || '', b.clientPhone || '', b.date || '', b.time || '', b.serviceTitle || '',
          Number(b.estimatedFee || 0), Number(b.minBookingFee || 0), Number(b.paidDepositAmount || 0),
          b.mpesaReceiptNumber || '', b.mpesaPhoneNumber || '', b.paymentStatus || 'Pending', b.status || 'Pending',
          b.location || '', b.notes || '', b.googleCalendarEventId || '', b.googleCalendarHtmlLink || '',
          b.isCalendarSynced ? 1 : 0, b.cancellationReason || null, b.cancelledBy || null, b.cancelledAt || null, b.createdAt || now, now
        ]
      );

      const saved = queryOne('SELECT * FROM bookings WHERE id = ?', [id]);
      res.json({
        success: true,
        booking: {
          ...saved,
          isCalendarSynced: Boolean(saved?.isCalendarSynced)
        }
      });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.put('/api/bookings/:id', requireAuth, (req, res) => {
    try {
      const id = req.params.id;
      const existing = queryOne('SELECT * FROM bookings WHERE id = ?', [id]);
      if (!existing) return res.status(404).json({ error: 'Booking not found' });
      const role = bookingRole((req as any).auth, existing);
      if (!role) return res.status(404).json({ error: 'Booking not found' });

      // The client and the provider can move a booking along or reschedule it. Who it is between, the fees and
      // the payment are not theirs to change; only the admin (or the payment confirmation) can.
      const BOOKING_EDITABLE = ['status', 'date', 'time', 'location', 'notes', 'googleCalendarEventId', 'googleCalendarHtmlLink', 'isCalendarSynced'];
      const body = req.body || {};
      const changes: any = {};
      for (const k of Object.keys(body)) if (role === 'admin' || BOOKING_EDITABLE.includes(k)) changes[k] = body[k];
      // Confirming and completing are the professional's to do; cancelling has its own route below.
      if ((changes.status === 'Confirmed' || changes.status === 'Completed') && role === 'client') {
        return res.status(403).json({ error: 'Only the professional can confirm or complete this booking.' });
      }
      const b = { ...existing, ...changes, updatedAt: new Date().toISOString() };

      runSql(
        `UPDATE bookings SET 
          providerId=?, providerName=?, providerPhone=?, providerAvatar=?, providerService=?,
          clientId=?, clientName=?, clientEmail=?, clientPhone=?, date=?, time=?, serviceTitle=?,
          estimatedFee=?, minBookingFee=?, paidDepositAmount=?, mpesaReceiptNumber=?, mpesaPhoneNumber=?,
          paymentStatus=?, status=?, location=?, notes=?, googleCalendarEventId=?, googleCalendarHtmlLink=?,
          isCalendarSynced=?, cancellationReason=?, cancelledBy=?, cancelledAt=?, updatedAt=?
         WHERE id=?`,
        [
          b.providerId, b.providerName, b.providerPhone, b.providerAvatar, b.providerService,
          b.clientId, b.clientName, b.clientEmail, b.clientPhone, b.date, b.time, b.serviceTitle,
          Number(b.estimatedFee || 0), Number(b.minBookingFee || 0), Number(b.paidDepositAmount || 0),
          b.mpesaReceiptNumber, b.mpesaPhoneNumber, b.paymentStatus, b.status, b.location, b.notes,
          b.googleCalendarEventId, b.googleCalendarHtmlLink, b.isCalendarSynced ? 1 : 0,
          b.cancellationReason || null, b.cancelledBy || null, b.cancelledAt || null, b.updatedAt, id
        ]
      );

      const updated = queryOne('SELECT * FROM bookings WHERE id = ?', [id]);
      res.json({
        success: true,
        booking: {
          ...updated,
          isCalendarSynced: Boolean(updated?.isCalendarSynced)
        }
      });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Dedicated Cancel Booking Endpoint
  app.put('/api/bookings/:id/cancel', requireAuth, (req, res) => {
    try {
      const id = req.params.id;
      const existing = queryOne('SELECT * FROM bookings WHERE id = ?', [id]);
      if (!existing) return res.status(404).json({ error: 'Booking not found' });
      const role = bookingRole((req as any).auth, existing);
      if (!role) return res.status(404).json({ error: 'Booking not found' });

      const { reason } = req.body || {};
      // Who cancelled is known from the sign-in, not taken from the request.
      const cancelledBy = role === 'admin' ? 'admin' : role;
      const now = new Date().toISOString();

      runSql(
        `UPDATE bookings SET 
          status = 'Cancelled',
          cancellationReason = ?,
          cancelledBy = ?,
          cancelledAt = ?,
          updatedAt = ?
         WHERE id = ?`,
        [String(reason || 'Cancelled by user').slice(0, 500), cancelledBy, now, now, id]
      );

      const updated = queryOne('SELECT * FROM bookings WHERE id = ?', [id]);
      res.json({
        success: true,
        message: 'Booking successfully cancelled',
        booking: {
          ...updated,
          isCalendarSynced: Boolean(updated?.isCalendarSynced)
        }
      });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // --- Location Check-in Logs & Distance Calculation System ---

  const KENYA_ESTATES_MAP: Record<string, { lat: number; lng: number; county: string; name: string }> = {
    ruaka: { lat: -1.2065, lng: 36.7767, county: 'Kiambu County', name: 'Ruaka' },
    kasarani: { lat: -1.2215, lng: 36.8974, county: 'Nairobi County', name: 'Kasarani' },
    westlands: { lat: -1.2674, lng: 36.8110, county: 'Nairobi County', name: 'Westlands' },
    kilimani: { lat: -1.2905, lng: 36.7865, county: 'Nairobi County', name: 'Kilimani' },
    nairobi: { lat: -1.2864, lng: 36.8172, county: 'Nairobi County', name: 'Nairobi CBD' },
    cbd: { lat: -1.2864, lng: 36.8172, county: 'Nairobi County', name: 'Nairobi CBD' },
    lavington: { lat: -1.2789, lng: 36.7692, county: 'Nairobi County', name: 'Lavington' },
    karen: { lat: -1.3197, lng: 36.7065, county: 'Nairobi County', name: 'Karen' },
    upperhill: { lat: -1.2995, lng: 36.8163, county: 'Nairobi County', name: 'Upperhill' },
    roysambu: { lat: -1.2185, lng: 36.8872, county: 'Nairobi County', name: 'Roysambu' },
    kahawa: { lat: -1.1856, lng: 36.9298, county: 'Kiambu / Nairobi County', name: 'Kahawa Sukari' },
    thika: { lat: -1.0396, lng: 37.0900, county: 'Kiambu County', name: 'Thika' },
    ngong: { lat: -1.3614, lng: 36.6566, county: 'Kajiado County', name: 'Ngong' },
    industrial: { lat: -1.3100, lng: 36.8450, county: 'Nairobi County', name: 'Industrial Area' },
    'south b': { lat: -1.3167, lng: 36.8333, county: 'Nairobi County', name: 'South B' },
    'south c': { lat: -1.3167, lng: 36.8333, county: 'Nairobi County', name: 'South C' },
    eastleigh: { lat: -1.2750, lng: 36.8500, county: 'Nairobi County', name: 'Eastleigh' },
    buruburu: { lat: -1.2880, lng: 36.8890, county: 'Nairobi County', name: 'Buruburu' },
    donholm: { lat: -1.2880, lng: 36.8890, county: 'Nairobi County', name: 'Donholm' },
    kikuyu: { lat: -1.2464, lng: 36.6631, county: 'Kiambu County', name: 'Kikuyu' },
    rongai: { lat: -1.3967, lng: 36.7600, county: 'Kajiado County', name: 'Ongata Rongai' },
    kitengela: { lat: -1.4744, lng: 36.9589, county: 'Kajiado County', name: 'Kitengela' },
    syokimau: { lat: -1.3900, lng: 36.9300, county: 'Machakos County', name: 'Syokimau' },
    mombasa: { lat: -4.0435, lng: 39.6682, county: 'Mombasa County', name: 'Mombasa' },
    nakuru: { lat: -0.3031, lng: 36.0800, county: 'Nakuru County', name: 'Nakuru' },
    kisumu: { lat: -0.0917, lng: 34.7680, county: 'Kisumu County', name: 'Kisumu' },
    eldoret: { lat: 0.5143, lng: 35.2698, county: 'Uasin Gishu County', name: 'Eldoret' }
  };

  function resolveServerLocation(query: string, customLat?: number, customLng?: number) {
    if (typeof customLat === 'number' && typeof customLng === 'number' && !isNaN(customLat) && !isNaN(customLng)) {
      return {
        lat: customLat,
        lng: customLng,
        name: query || 'Custom GPS Location',
        county: 'Kenya'
      };
    }

    const clean = (query || '').toLowerCase().trim();
    for (const key of Object.keys(KENYA_ESTATES_MAP)) {
      if (clean.includes(key)) {
        return KENYA_ESTATES_MAP[key];
      }
    }

    // Default reference is Ruaka
    return {
      lat: -1.2065,
      lng: 36.7767,
      name: query || 'Ruaka',
      county: 'Kiambu County'
    };
  }

  // Record a Location Check-In
  app.post('/api/locations/checkin', requireAuth, (req, res) => {
    try {
      const {
        userId,
        providerId,
        userName,
        userPhone,
        userRole,
        locationName,
        latitude,
        longitude,
        accuracyMeters,
        checkInType,
        deviceInfo,
        notes
      } = req.body || {};

      // A check-in moves the signed-in person only (any of their own profiles), never someone else.
      const a: TokenPayload = (req as any).auth;
      const asked = String(userId || providerId || '');
      const targetId = asked && ownsProfile(a, asked) ? asked : a.sub;
      const latIn = Number(latitude), lngIn = Number(longitude);
      const gpsOk = latitude != null && longitude != null && !isNaN(latIn) && !isNaN(lngIn) && !(latIn === 0 && lngIn === 0) &&
        latIn >= -5 && latIn <= 5 && lngIn >= 33 && lngIn <= 42;
      // Only real GPS in Kenya is used as coordinates; anything else falls back to the named estate.
      const resolved = gpsOk ? resolveServerLocation(locationName, latIn, lngIn) : resolveServerLocation(locationName);
      const logId = `chk_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      const now = new Date().toISOString();

      // Deactivate prior active check-ins for this user/provider
      try {
        runSql('UPDATE location_checkin_logs SET isActive = 0 WHERE userId = ?', [targetId]);
      } catch (_) {}

      // Insert new check-in log
      runSql(
        `INSERT INTO location_checkin_logs (
          id, userId, userName, userPhone, userRole, locationName, estateName, county,
          latitude, longitude, accuracyMeters, checkInType, deviceInfo, notes, timestamp, isActive
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          logId,
          targetId,
          queryOne('SELECT name FROM providers WHERE id = ?', [targetId])?.name || userName || 'Member',
          a.phone || '',
          userRole === 'Provider' ? 'Provider' : 'Member',
          locationName || `${resolved.name}, ${resolved.county}`,
          resolved.name,
          resolved.county,
          resolved.lat,
          resolved.lng,
          accuracyMeters || 10,
          checkInType || 'manual_update',
          deviceInfo || req.headers['user-agent'] || '',
          notes || `Checked in at ${resolved.name}`,
          now,
          1
        ]
      );

      // Update provider table location & coordinates if provider exists.
      // The last check-in is the user's location, but only real coordinates are stored:
      // live GPS from the device, or a recognised estate. Unknown text keeps the previous coordinates.
      const latNum = Number(latitude), lngNum = Number(longitude);
      const hasGps = latitude !== undefined && latitude !== null && longitude !== undefined && longitude !== null &&
        !isNaN(latNum) && !isNaN(lngNum) && !(latNum === 0 && lngNum === 0) &&
        latNum >= -5 && latNum <= 5 && lngNum >= 33 && lngNum <= 42;
      const cleanName = (locationName || '').toLowerCase();
      // Generic "Nairobi" (the sign-up default) is not a location; only specific estates count.
      const matchedEstate = Object.keys(KENYA_ESTATES_MAP).some(k => k !== 'nairobi' && cleanName.includes(k));
      try {
        if (!hasGps && !matchedEstate) {
          runSql(
            `UPDATE providers SET location = ?, lastCheckInAt = ?, lastCheckInLocation = ? WHERE id = ?`,
            [locationName || resolved.name, now, locationName || resolved.name, targetId]
          );
        } else
        runSql(
          `UPDATE providers SET 
            location = ?, 
            latitude = ?, 
            longitude = ?, 
            lastCheckInAt = ?, 
            lastCheckInLocation = ?
           WHERE id = ?`,
          [
            locationName || `${resolved.name}, ${resolved.county}`,
            resolved.lat,
            resolved.lng,
            now,
            resolved.name,
            targetId
          ]
        );
      } catch (_) {}

      saveDb();

      const createdLog = queryOne('SELECT * FROM location_checkin_logs WHERE id = ?', [logId]);
      res.json({
        success: true,
        message: `Location check-in recorded at ${resolved.name} (${resolved.county})`,
        log: {
          ...createdLog,
          isActive: Boolean(createdLog?.isActive)
        },
        resolvedCoords: {
          latitude: resolved.lat,
          longitude: resolved.lng,
          estate: resolved.name,
          county: resolved.county
        }
      });
    } catch (e: any) {
      console.error('Check-in error:', e);
      res.status(500).json({ error: e.message });
    }
  });

  // A request body that is not valid JSON (scanners probe for this) gets a plain 400 instead of a logged stack trace.
  app.use((err: any, _req: any, res: any, next: any) => {
    if (err && (err.type === 'entity.parse.failed' || err.status === 400)) return res.status(400).json({ error: 'Bad request.' });
    next(err);
  });

  // 404 JSON fallback for unhandled API routes and internal control plane routes
  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'Endpoint not found' });
  });
  app.use('/__aistudio_internal_control_plane', (req, res) => {
    res.status(404).json({ error: 'Endpoint not found' });
  });

  // Serve the built app unless we are explicitly developing. (Using the Vite dev server in production
  // makes every page load slow, so a missing NODE_ENV must never switch it on.)
  const distPath = path.join(process.cwd(), 'dist');
  const hasBuild = fs.existsSync(path.join(distPath, 'index.html'));
  if (process.env.NODE_ENV === 'development' || !hasBuild) {
    console.log(hasBuild ? 'Serving with the Vite dev server (NODE_ENV=development).' : 'No build found in dist/, serving with the Vite dev server. Run "npm run build" for production.');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    console.log('Serving the built app from dist/.');
    // Hashed files in /assets never change, so browsers can keep them for a year. index.html must always be re-checked.
    app.use('/assets', express.static(path.join(distPath, 'assets'), { maxAge: '365d', immutable: true }));
    // Never serve old ID scans or selfies, and never let an uploaded file run as a page or a script.
    app.use('/uploads', (req, res, next) => {
      // Check the address the way the file server reads it: decoded, so /uploads/.../%69d_x.jpg is caught too.
      let filePath: string;
      try { filePath = decodeURIComponent(req.path); } catch { return res.status(404).end(); }
      if (filePath.includes('\\') || filePath.includes('\0')) return res.status(404).end();
      if (/(^|\/)(id|selfie)_[^/]*$/i.test(filePath) || !/\.(jpe?g|png|webp|gif)$/i.test(filePath)) return res.status(404).end();
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; sandbox");
      next();
    });
    app.use('/uploads', express.static(path.join(process.cwd(), 'uploads'), { maxAge: '7d' }));
    app.use(express.static(distPath, { index: false, maxAge: '1h' }));
    // Pages are filled in on the server so search engines and link previews see real content (see seoPages.ts).
    const pageTemplate = fs.readFileSync(path.join(distPath, 'index.html'), 'utf8');
    const sendPage = (res: any, status: number, html: string) => {
      res.status(status).set('Cache-Control', 'no-cache').type('html').send(html);
    };
    app.get('/', (_req, res) => {
      try { sendPage(res, 200, renderHomePage(pageTemplate, publicSeoProviders())); }
      catch (e: any) { console.error('Home page render failed:', e?.message); sendPage(res, 200, pageTemplate); }
    });
    app.get('/profile/:id', (req, res) => {
      const id = String(req.params.id || '');
      let profile: SeoProvider | undefined;
      try { profile = isSafeId(id) ? publicSeoProviders().find(p => p.id === id) : undefined; }
      catch (e: any) { console.error('Profile page render failed:', e?.message); return sendPage(res, 200, pageTemplate); }
      // A profile that is not public (or no longer exists) still opens the app, which goes to the home screen,
      // but answers 404 so search engines drop it.
      if (!profile) return sendPage(res, 404, renderOtherPage(pageTemplate));
      sendPage(res, 200, renderProfilePage(pageTemplate, profile));
    });
    app.use((req, res) => {
      res.setHeader('X-Robots-Tag', 'noindex');
      sendPage(res, 200, renderOtherPage(pageTemplate));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT} with SQLite database backend.`);
  });
}

startServer();

// Qaribu inside Nikosoko. Gate pass, premises, vacancies, receipts, invoices and quotes are not re-made here: they run on the
// Qaribu platform (qaribu-platform, the same server's other app), so they behave exactly as there. This module only carries
// the app's calls across:
//  1. the person is signed in to Nikosoko (phone proved by Nikosoko's own SMS code), checked by requireAuth;
//  2. the platform is asked for that phone's Qaribu session (POST /auth/bridge, guarded by the shared BRIDGE_SECRET);
//  3. the call is forwarded to the platform with that session. The secret and the session never reach the browser.
import http from 'http';
import https from 'https';

type Deps = { app: any; requireAuth: any };

const TARGET = new URL(process.env.QARIBU_API_URL || 'http://127.0.0.1:3100');
const lib = TARGET.protocol === 'https:' ? https : http;
const sessions = new Map<string, { token: string; until: number }>();
// Calls that arrive together (a screen asks for several things at once) share one request for the session.
const pending = new Map<string, Promise<string>>();
// Keep the connection to the platform open between calls, but let go of an idle one after 3 s. The platform closes idle
// connections at about 5 s; reusing one it has just closed is what caused "ECONNRESET".
const agent = new (lib as typeof http).Agent({ keepAlive: true, maxSockets: 32, timeout: 3000 });
const stale = (e: any) => e?.code === 'ECONNRESET' || e?.code === 'EPIPE';

const once1 = (opts: http.RequestOptions, body?: Buffer | string): Promise<{ status: number; text: string }> =>
  new Promise((resolve, reject) => {
    const r = lib.request({ host: TARGET.hostname, port: TARGET.port || (TARGET.protocol === 'https:' ? 443 : 80), agent, ...opts }, res => {
      const chunks: Buffer[] = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode || 502, text: Buffer.concat(chunks).toString('utf8') }));
    });
    r.setTimeout(20000, () => r.destroy(new Error('timeout')));
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
const once = (opts: http.RequestOptions, body?: Buffer | string) => once1(opts, body).catch(e => (stale(e) ? once1(opts, body) : Promise.reject(e)));

// The Qaribu session for a phone (last 9 digits), kept until shortly before it expires.
function sessionFor(phone9: string): Promise<string> {
  const hit = sessions.get(phone9);
  if (hit && hit.until > Date.now()) return Promise.resolve(hit.token);
  const waiting = pending.get(phone9);
  if (waiting) return waiting;
  const fresh = newSession(phone9).finally(() => pending.delete(phone9));
  pending.set(phone9, fresh);
  return fresh;
}

async function newSession(phone9: string): Promise<string> {
  const secret = process.env.BRIDGE_SECRET || '';
  if (secret.length < 32) throw Object.assign(new Error('Qaribu is not connected yet. The server needs its BRIDGE_SECRET.'), { status: 503 });
  const payload = JSON.stringify({ phone: `+254${phone9}` });
  const r = await once({ method: 'POST', path: '/auth/bridge', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload), 'X-Bridge-Secret': secret } }, payload);
  const data = (() => { try { return JSON.parse(r.text); } catch { return {}; } })();
  if (r.status !== 200 || !data.token) console.warn(`[qaribu] session request refused: the platform answered ${r.status} ${String(data.error || '').slice(0, 80)}`);
  if (r.status !== 200 || !data.token) throw Object.assign(new Error('Qaribu could not sign you in right now. Try again in a moment.'), { status: 502 });
  sessions.set(phone9, { token: data.token, until: Math.min(Date.parse(data.expires_at) - 10 * 60 * 1000, Date.now() + 11 * 3600_000) });
  return data.token;
}

// Whether the bridge works, without signing anyone in: the platform is asked for a session with the secret but no phone.
// With the right secret it answers 400 (no phone); with a different secret 401; with none set on its side 503.
// Kept for five minutes, so the check costs at most one request per five minutes and never trips the platform's limiter.
export type BridgeState = 'ok' | 'not-configured-here' | 'not-configured-on-qaribu' | 'secret-mismatch' | 'qaribu-unreachable' | 'unexpected';
let bridgeCheck: { at: number; state: BridgeState } | null = null;
export async function bridgeStatus(): Promise<BridgeState> {
  if (bridgeCheck && Date.now() - bridgeCheck.at < 5 * 60_000) return bridgeCheck.state;
  const secret = process.env.BRIDGE_SECRET || '';
  let state: BridgeState;
  if (secret.length < 32) state = 'not-configured-here';
  else {
    try {
      const payload = '{}';
      const r = await once({ method: 'POST', path: '/auth/bridge', headers: { 'Content-Type': 'application/json', 'Content-Length': payload.length, 'X-Bridge-Secret': secret } }, payload);
      state = r.status === 400 ? 'ok' : r.status === 401 ? 'secret-mismatch' : r.status === 503 ? 'not-configured-on-qaribu' : 'unexpected';
    } catch {
      state = 'qaribu-unreachable';
    }
  }
  bridgeCheck = { at: Date.now(), state };
  return state;
}

export function registerQaribuBridge({ app, requireAuth }: Deps) {
  // Public, and says only which of the states above applies (never the secret or anything about a person).
  app.get('/api/health/bridge', async (_req: any, res: any) => {
    res.json({ bridge: await bridgeStatus() });
  });

  app.use('/api/qaribu', requireAuth, async (req: any, res: any) => {
    const started = Date.now();
    let sessionMs = -1, answerMs = -1; // where the time went: getting the session, then the platform's own answer
    // Say so in the log when a call is slow, with only the start of the path (no ids, no query), so the cause can be found.
    res.on('finish', () => {
      const ms = Date.now() - started;
      if (ms > 1500) console.warn(`[qaribu] slow ${req.method} ${String(req.originalUrl || '').split('?')[0].split('/').slice(0, 4).join('/')} ${res.statusCode} ${ms}ms (session ${sessionMs}ms, platform answered after ${answerMs}ms)`);
    });
    try {
      const token = await sessionFor(req.auth.phone);
      sessionMs = Date.now() - started;
      // A JSON body was already read by the app's parser; anything else (a logo or letterhead picture) is still a stream.
      const parsed = req.is('application/json') ? Buffer.from(JSON.stringify(req.body ?? {})) : null;
      const headers: Record<string, string | number> = { Authorization: `Bearer ${token}`, Accept: String(req.headers.accept || '*/*') };
      if (req.headers['content-type']) headers['Content-Type'] = String(req.headers['content-type']);
      if (parsed) headers['Content-Length'] = parsed.length;
      else if (req.headers['content-length']) headers['Content-Length'] = String(req.headers['content-length']);

      const canRetry = (req.method === 'GET' || req.method === 'HEAD') && !parsed;
      const send = (retry: boolean) => {
        const upstream = lib.request({ host: TARGET.hostname, port: TARGET.port || (TARGET.protocol === 'https:' ? 443 : 80), method: req.method, path: req.url, headers, agent }, up => {
          answerMs = Date.now() - started - sessionMs;
          const out: Record<string, string> = {};
          for (const h of ['content-type', 'cache-control', 'content-disposition']) if (up.headers[h]) out[h] = String(up.headers[h]);
          if (up.statusCode === 401) sessions.delete(req.auth.phone);
          res.writeHead(up.statusCode || 502, out);
          up.pipe(res);
        });
        upstream.setTimeout(30000, () => upstream.destroy(new Error('timeout')));
        upstream.on('error', (err: any) => {
          // A connection the platform had just closed: nothing was sent that matters, so ask once more on a fresh one.
          if (retry && stale(err) && !res.headersSent) return send(false);
          console.warn(`[qaribu] platform not reachable: ${err?.code || err?.message}`);
          if (!res.headersSent) res.status(502).json({ error: 'Qaribu is not answering right now. Try again in a moment.' }); else res.end();
        });
        if (parsed) upstream.end(parsed);
        else if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'DELETE') upstream.end();
        else req.pipe(upstream);
      };
      send(canRetry);
    } catch (e: any) {
      res.status(e.status || 502).json({ error: e.message, message: e.message });
    }
  });
}

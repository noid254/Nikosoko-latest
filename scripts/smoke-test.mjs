#!/usr/bin/env node
// Smoke test: a few read-only requests that show the server is up and answering the way the app expects.
// It never writes to the database, never signs in and never sends an SMS, so it is safe against nikosoko.com itself.
//
//   node scripts/smoke-test.mjs                         # http://127.0.0.1:3002 (CI and the deploy script)
//   node scripts/smoke-test.mjs https://nikosoko.com    # the live site
//
// Exits 0 when every check passes, 1 otherwise. Set SMOKE_WAIT_SECONDS to wait for the server to come up first.

const base = (process.argv[2] || 'http://127.0.0.1:3002').replace(/\/+$/, '');
const waitSeconds = Number(process.env.SMOKE_WAIT_SECONDS || 0);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(path, init = {}) {
  const res = await fetch(base + path, { redirect: 'manual', signal: AbortSignal.timeout(15000), ...init });
  const text = await res.text();
  return { status: res.status, type: res.headers.get('content-type') || '', text };
}

const json = (text) => { try { return JSON.parse(text); } catch { return undefined; } };

const checks = [
  ['health answers ok', async () => {
    const r = await get('/api/health');
    return r.status === 200 && json(r.text)?.status === 'ok' || `got ${r.status} ${r.text.slice(0, 80)}`;
  }],
  ['home page is the app', async () => {
    const r = await get('/');
    return (r.status === 200 && r.type.includes('text/html') && r.text.includes('id="root"')) || `got ${r.status} ${r.type}`;
  }],
  ['home page links its built script', async () => {
    const r = await get('/');
    const src = r.text.match(/<script[^>]+src="(\/assets\/[^"]+\.js)"/)?.[1];
    if (!src) return 'no /assets/*.js script tag in the page';
    const js = await get(src);
    return (js.status === 200 && js.type.includes('javascript')) || `${src} answered ${js.status}`;
  }],
  ['sitemap is XML', async () => {
    const r = await get('/sitemap.xml');
    return (r.status === 200 && r.text.trimStart().startsWith('<?xml')) || `got ${r.status} ${r.type}`;
  }],
  ['directory lists providers', async () => {
    const r = await get('/api/providers');
    return (r.status === 200 && Array.isArray(json(r.text))) || `got ${r.status} ${r.text.slice(0, 80)}`;
  }],
  ['directory leaves out the admin account', async () => {
    const list = json((await get('/api/providers')).text);
    return (Array.isArray(list) && !list.some(p => p && p.role === 'SuperAdmin')) || 'the admin account is in the public list';
  }],
  // Only where the test can write to the server's uploads folder (CI sets SMOKE_UPLOADS_DIR); never against the live site.
  ...(process.env.SMOKE_UPLOADS_DIR ? [['ID scans in the public folder stay hidden, however the address is written', async () => {
    const { mkdirSync, writeFileSync, rmSync } = await import('node:fs');
    const dir = `${process.env.SMOKE_UPLOADS_DIR}/users/smoke-test`;
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${dir}/photo.jpg`, Buffer.from([0xff, 0xd8, 0xff, 0xe0]));
    writeFileSync(`${dir}/id_scan.jpg`, Buffer.from([0xff, 0xd8, 0xff, 0xe0]));
    try {
      const photo = await get('/uploads/users/smoke-test/photo.jpg');
      if (photo.status !== 200 || !photo.type.startsWith('image/')) return `an ordinary photo answered ${photo.status} ${photo.type} (expected an image)`;
      for (const p of ['id_scan.jpg', '%69d_scan.jpg', '%49D_scan.jpg', 'id%5Fscan.jpg', '%2569d_scan.jpg']) {
        const r = await get(`/uploads/users/smoke-test/${p}`);
        // A path with no file falls through to the app's own page (HTML), which is fine; an image back is the scan.
        if (r.status === 200 && r.type.startsWith('image/')) return `/uploads/users/smoke-test/${p} served the ID scan`;
      }
      return true;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }]] : []),
  ['bookings need sign-in', async () => {
    const r = await get('/api/bookings');
    return r.status === 401 || `got ${r.status} (expected 401)`;
  }],
  ['sign-in code needs a phone', async () => {
    // No phone number, so nothing is sent: the server answers 400 before it looks at SMS at all.
    const r = await get('/api/auth/send-otp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    return r.status === 400 || `got ${r.status} (expected 400)`;
  }],
  ['unknown API path is a JSON 404', async () => {
    const r = await get('/api/no-such-endpoint');
    return (r.status === 404 && r.type.includes('json')) || `got ${r.status} ${r.type}`;
  }],
  ['privacy page opens the app', async () => {
    const r = await get('/privacy');
    return (r.status === 200 && r.text.includes('id="root"')) || `got ${r.status}`;
  }],
];

async function waitForServer() {
  const until = Date.now() + waitSeconds * 1000;
  for (;;) {
    try {
      const r = await get('/api/health');
      if (r.status === 200) return;
    } catch {}
    if (Date.now() > until) return;
    await sleep(1000);
  }
}

if (waitSeconds > 0) await waitForServer();

let failed = 0;
for (const [name, run] of checks) {
  let result;
  try { result = await run(); } catch (e) { result = e?.cause?.code || e?.message || String(e); }
  if (result === true) console.log(`ok    ${name}`);
  else { failed++; console.log(`FAIL  ${name}: ${result}`); }
}

// Informational: whether Qaribu (gate pass, documents) is reachable through the bridge. It does not fail the test,
// because CI has no Qaribu server, and a deploy of NikoSoko should not be held back by Qaribu's settings.
try {
  const r = await get('/api/health/bridge');
  const b = json(r.text);
  if (b?.bridge) console.log(`info  Qaribu bridge: ${b.bridge}`);
} catch {}

console.log(failed ? `${failed} of ${checks.length} checks failed against ${base}` : `all ${checks.length} checks passed against ${base}`);
process.exit(failed ? 1 : 0);

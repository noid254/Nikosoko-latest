// What search engines and link previews (WhatsApp, Facebook, X) get when they open a page.
//
// The app draws everything in the browser, so the plain index.html holds only the splash screen. Crawlers that do not
// run scripts (and link previews never do) would see nothing else. The server therefore fills index.html in before
// sending it: the right title, description and share tags for the page, structured data, and a plain-text version of
// the page inside #root. React replaces that text as soon as the app starts, and the splash covers it until then, so
// people using the app never see it.
//
// Only what the public directory already shows to a signed-out visitor goes in here: no phone numbers, no email.

export const SITE_URL = 'https://nikosoko.com';
const DEFAULT_TITLE = 'NikoSoko - Skilled professionals near you in Kenya';
const DEFAULT_DESCRIPTION = 'Find electricians, plumbers and other skilled people near you. See ratings and Sacco or training-centre verification before you call or book.';
const DEFAULT_IMAGE = `${SITE_URL}/images/nikosoko-share-ticket.jpg`;
const HOME_LIST_LIMIT = 100;

export interface SeoProvider {
  id: string;
  name: string;
  service: string;
  category: string;
  location: string;
  about: string;
  rating: number;
  ratingCount: number;
  isVerified: boolean;
  isOrganization: boolean;
  imageUrl: string | null;
  skills: string[];
  updatedAt: string | null;
}

const text = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');

export const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const clip = (s: string, max: number): string => {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:-]+$/, '')}…`;
};

/** A share image must be a public http(s) address; uploads are stored as site paths, and old ones as data: URLs. */
const absoluteImage = (url: unknown): string | null => {
  const u = text(url);
  if (!u) return null;
  if (u.startsWith('/uploads/') || u.startsWith('/images/')) return `${SITE_URL}${u}`;
  if (/^https:\/\/[^\s"'<>]+$/i.test(u)) return u;
  return null;
};

/** Profile ids go into addresses and file names elsewhere, so only plain ones get a public page. */
export const isSafeId = (id: string): boolean => /^[A-Za-z0-9_-]{1,128}$/.test(id);

export const profilePath = (id: string): string => `/profile/${encodeURIComponent(id)}`;

/**
 * Turns a provider as the directory sends it to a signed-out visitor into what a public page may show,
 * or null when the profile should not be public: suspended or flagged (the app hides those too), the admin,
 * or a sign-in stub that has no real name or service yet.
 */
export const toSeoProvider = (p: any): SeoProvider | null => {
  if (!p || typeof p !== 'object') return null;
  const id = String(p.id ?? '');
  const name = text(p.name);
  const service = text(p.service);
  if (!isSafeId(id) || !name || !service) return null;
  if (/^User \d+$/.test(name)) return null;
  if (p.isSuspended || Number(p.flagCount) > 0) return null;
  if (p.role === 'SuperAdmin') return null;
  const skills = Array.isArray(p.skills)
    ? p.skills.map((s: any) => text(typeof s === 'string' ? s : s?.skillTitle || s?.name)).filter(Boolean)
    : [];
  return {
    id,
    name,
    service,
    category: text(p.category),
    location: text(p.location),
    about: text(p.about || p.bio),
    rating: Number(p.rating) || 0,
    ratingCount: Number(p.ratingCount ?? p.reviewsCount) || 0,
    isVerified: Boolean(p.isVerified),
    isOrganization: p.accountType === 'organization',
    imageUrl: absoluteImage(p.avatarUrl),
    skills: [...new Set<string>(skills)].slice(0, 20),
    updatedAt: text(p.updatedAt || p.createdAt) || null,
  };
};

const ratingLine = (p: SeoProvider): string =>
  p.ratingCount > 0 ? `Rated ${p.rating.toFixed(1)} out of 5 from ${p.ratingCount} review${p.ratingCount === 1 ? '' : 's'}.` : '';

const placeText = (p: SeoProvider): string => (p.location ? `${p.service} in ${p.location}` : p.service);

/** JSON inside a <script> tag must not be able to close the tag. */
const jsonLd = (data: unknown): string =>
  `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')}</script>`;

interface Head {
  title: string;
  description: string;
  url: string;
  image: string;
  imageIsDefault: boolean;
  type: string;
  structuredData: unknown[];
  robots?: string;
  noCanonical?: boolean;
}

const setAttr = (html: string, pattern: RegExp, value: string): string =>
  html.replace(pattern, (_m, before: string, _old: string, after: string) => `${before}${escapeHtml(value)}${after}`);

const fillHead = (template: string, h: Head): string => {
  let html = template;
  html = html.replace(/<title>[\s\S]*?<\/title>/, `<title>${escapeHtml(h.title)}</title>`);
  html = setAttr(html, /(<meta name="description" content=")([^"]*)(")/, h.description);
  html = h.noCanonical
    ? html.replace(/\s*<link rel="canonical" href="[^"]*" \/>/, '')
    : setAttr(html, /(<link rel="canonical" href=")([^"]*)(")/, h.url);
  html = setAttr(html, /(<meta property="og:type" content=")([^"]*)(")/, h.type);
  html = setAttr(html, /(<meta property="og:url" content=")([^"]*)(")/, h.url);
  html = setAttr(html, /(<meta property="og:title" content=")([^"]*)(")/, h.title);
  html = setAttr(html, /(<meta property="og:description" content=")([^"]*)(")/, h.description);
  html = setAttr(html, /(<meta property="og:image" content=")([^"]*)(")/, h.image);
  if (!h.imageIsDefault) {
    // The stated size belongs to the default share picture only.
    html = html.replace(/\s*<meta property="og:image:(width|height)" content="[^"]*" \/>/g, '');
  }
  const extra = [
    '<meta property="og:site_name" content="NikoSoko" />',
    '<meta property="og:locale" content="en_KE" />',
    `<meta name="twitter:card" content="${h.imageIsDefault ? 'summary_large_image' : 'summary'}" />`,
    `<meta name="twitter:title" content="${escapeHtml(h.title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(h.description)}" />`,
    `<meta name="twitter:image" content="${escapeHtml(h.image)}" />`,
    h.robots ? `<meta name="robots" content="${escapeHtml(h.robots)}" />` : '',
    ...h.structuredData.map(jsonLd),
  ].filter(Boolean).join('\n    ');
  return html.replace('</head>', `    ${extra}\n  </head>`);
};

/** Puts the page's plain-text version inside #root, where React replaces it when the app starts. */
const fillRoot = (html: string, body: string): string =>
  html.replace('<div id="root"></div>', `<div id="root"><div style="max-width:720px;margin:0 auto;padding:24px 16px;font-family:system-ui,sans-serif;line-height:1.5;color:#111">${body}</div></div>`);

const providerListItem = (p: SeoProvider): string => {
  const bits = [escapeHtml(placeText(p))];
  if (p.ratingCount > 0) bits.push(`${p.rating.toFixed(1)}★ (${p.ratingCount})`);
  if (p.isVerified) bits.push('Verified');
  return `<li><a href="${profilePath(p.id)}">${escapeHtml(p.name)}</a> · ${bits.join(' · ')}</li>`;
};

const organizationData = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: 'NikoSoko',
  url: `${SITE_URL}/`,
  logo: `${SITE_URL}/icon-512.png`,
};

export const renderHomePage = (template: string, providers: SeoProvider[]): string => {
  const counts = new Map<string, number>();
  for (const p of providers) counts.set(p.service, (counts.get(p.service) || 0) + 1);
  const services = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 40);
  const listed = providers.slice(0, HOME_LIST_LIMIT);

  const body = [
    `<h1>${escapeHtml(DEFAULT_TITLE)}</h1>`,
    `<p>${escapeHtml(DEFAULT_DESCRIPTION)}</p>`,
    services.length ? `<h2>Services</h2><ul>${services.map(([s, n]) => `<li>${escapeHtml(s)} (${n})</li>`).join('')}</ul>` : '',
    listed.length ? `<h2>Professionals on NikoSoko</h2><ul>${listed.map(providerListItem).join('')}</ul>` : '',
  ].join('');

  const head: Head = {
    title: DEFAULT_TITLE,
    description: DEFAULT_DESCRIPTION,
    url: `${SITE_URL}/`,
    image: DEFAULT_IMAGE,
    imageIsDefault: true,
    type: 'website',
    structuredData: [
      { '@context': 'https://schema.org', '@type': 'WebSite', name: 'NikoSoko', url: `${SITE_URL}/` },
      organizationData,
    ],
  };
  return fillRoot(fillHead(template, head), body);
};

export const renderProfilePage = (template: string, p: SeoProvider): string => {
  const url = `${SITE_URL}${profilePath(p.id)}`;
  const title = `${p.name} - ${placeText(p)} | NikoSoko`;
  const description = clip([`${p.name}, ${placeText(p)}.`, ratingLine(p), p.isVerified ? 'Verified on NikoSoko.' : '', p.about].filter(Boolean).join(' '), 160);

  const data: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': p.isOrganization ? 'Organization' : 'ProfessionalService',
    '@id': url,
    name: p.name,
    url,
    description: clip(p.about || `${p.name}, ${placeText(p)}.`, 500),
    address: { '@type': 'PostalAddress', ...(p.location ? { addressLocality: p.location } : {}), addressCountry: 'KE' },
  };
  if (p.imageUrl) data.image = p.imageUrl;
  if (p.skills.length) data.knowsAbout = p.skills;
  if (p.ratingCount > 0) {
    data.aggregateRating = { '@type': 'AggregateRating', ratingValue: p.rating.toFixed(1), reviewCount: p.ratingCount, bestRating: '5', worstRating: '1' };
  }

  const body = [
    `<h1>${escapeHtml(p.name)}</h1>`,
    `<p>${escapeHtml(placeText(p))}${p.isVerified ? ' · Verified' : ''}</p>`,
    p.ratingCount > 0 ? `<p>${escapeHtml(ratingLine(p))}</p>` : '',
    p.about ? `<p>${escapeHtml(p.about)}</p>` : '',
    p.skills.length ? `<h2>Skills</h2><ul>${p.skills.map(s => `<li>${escapeHtml(s)}</li>`).join('')}</ul>` : '',
    `<p><a href="/">Find more skilled professionals near you on NikoSoko</a></p>`,
  ].join('');

  const head: Head = {
    title,
    description,
    url,
    image: p.imageUrl || DEFAULT_IMAGE,
    imageIsDefault: !p.imageUrl,
    type: 'profile',
    structuredData: [data],
  };
  return fillRoot(fillHead(template, head), body);
};

/** Any other address still opens the app, but search engines are told not to list it. */
export const renderOtherPage = (template: string): string =>
  fillHead(template, {
    title: DEFAULT_TITLE,
    description: DEFAULT_DESCRIPTION,
    url: `${SITE_URL}/`,
    image: DEFAULT_IMAGE,
    imageIsDefault: true,
    type: 'website',
    structuredData: [],
    robots: 'noindex',
    noCanonical: true,
  });

export const renderSitemap = (providers: SeoProvider[]): string => {
  const day = (s: string | null) => (s && !isNaN(Date.parse(s)) ? new Date(s).toISOString().slice(0, 10) : null);
  const entry = (loc: string, lastmod: string | null) =>
    `  <url>\n    <loc>${escapeHtml(loc)}</loc>${lastmod ? `\n    <lastmod>${lastmod}</lastmod>` : ''}\n  </url>`;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    entry(`${SITE_URL}/`, null),
    ...providers.map(p => entry(`${SITE_URL}${profilePath(p.id)}`, day(p.updatedAt))),
    '</urlset>',
    '',
  ].join('\n');
};

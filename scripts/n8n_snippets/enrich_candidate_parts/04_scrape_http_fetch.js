// --- Fragment 04/07 — Extraction email/tél depuis texte & HTML, fetch HTTP, scrape site officiel ---

function isLikelyContactPage(r) {
  const u = fold(r.url || '');
  return (
    /\/contact(\/|$|\?)/.test(u) ||
    u.includes('contactez') ||
    u.includes('nous-contacter') ||
    (u.includes('/about') && u.includes('contact'))
  );
}

function isLikelyLinkedInCompany(r) {
  return /linkedin\.com\/company\//i.test(r.url || '');
}

function isLikelyLinkedInPerson(r) {
  return /linkedin\.com\/in\//i.test(r.url || '');
}

const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const PHONE_FR_RE = /(?:\+33|0033|0)\s*[1-9](?:[\s.\-]?\d{2}){4}\b/g;

function extractEmailFromText(text) {
  const t = String(text || '');
  const m = t.match(EMAIL_RE);
  if (!m || !m.length) return null;
  const bad = /(example\.com|test\.com|domain\.com|sentry\.io|wix\.com|schema\.org)/i;
  for (const e of m) {
    if (!bad.test(e)) return e.trim().toLowerCase();
  }
  return null;
}

function normalizeFrenchPhoneDigits(raw) {
  let p = String(raw || '')
    .replace(/\s+/g, '')
    .replace(/\./g, '')
    .replace(/-/g, '');
  if (p.startsWith('+33')) p = '0' + p.slice(3);
  if (p.startsWith('0033')) p = '0' + p.slice(4);
  p = p.replace(/\D/g, '');
  if (p.length === 11 && p.startsWith('33')) p = '0' + p.slice(2);
  return p;
}

function extractPhoneFromText(text) {
  const t = String(text || '');
  const m = t.match(PHONE_FR_RE);
  if (!m || !m[0]) return null;
  const d = normalizeFrenchPhoneDigits(m[0]);
  return d.length === 10 && d[0] === '0' ? d : null;
}

function extractEmailsFromText(text) {
  if (!text) return [];
  const t = String(text);
  const bad = /(example\.com|test\.com|domain\.com|sentry\.io|wix\.com|schema\.org|noreply|no-reply)/i;
  const m = t.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || [];
  const seen = new Set();
  const out = [];
  for (const e of m) {
    const low = e.trim().toLowerCase();
    if (bad.test(low)) continue;
    if (seen.has(low)) continue;
    seen.add(low);
    out.push(low);
  }
  return out;
}

function extractPhonesFromText(text) {
  if (!text) return [];
  const t = String(text);
  const re = /(?:\+33|0033|0)\s*[1-9](?:[\s.\-]?\d{2}){4}/g;
  const seen = new Set();
  const out = [];
  let m;
  while ((m = re.exec(t)) !== null) {
    const d = normalizeFrenchPhoneDigits(m[0]);
    if (d.length === 10 && d[0] === '0' && !seen.has(d)) {
      seen.add(d);
      out.push(d);
    }
  }
  return out;
}

/**
 * Extraction email / téléphone depuis HTML brut (scrape).
 * @returns {{ emails: string[], phones: string[] }}
 */
function stripTagsSimple(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractMetaDescription(html) {
  const h = String(html || '');
  const m1 = h.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i);
  if (m1) return m1[1];
  const m2 = h.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i);
  return m2 ? m2[1] : '';
}

/** Décodage minimal des entités HTML fréquentes pour emails obfusqués (contact&#64;domain). */
function decodeHtmlEntitiesForContactScan(s) {
  return String(s || '')
    .replace(/&#x40;/gi, '@')
    .replace(/&#0*64;/g, '@')
    .replace(/&commat;/gi, '@')
    .replace(/&#x2e;/gi, '.')
    .replace(/&#0*46;/g, '.');
}

function extractContactsFromHtml(html) {
  const h = String(html || '');
  const visible = stripTagsSimple(h);
  const metaD = extractMetaDescription(h);
  const scan = decodeHtmlEntitiesForContactScan(h + '\n' + visible + '\n' + metaD);
  const badMail = /(example\.com|test\.com|domain\.com|sentry\.io|wix\.com|schema\.org|noreply|no-reply)/i;
  const rawM = scan.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/gi) || [];
  const emails = [];
  const seenE = new Set();
  for (const e of rawM) {
    const low = e.trim().toLowerCase();
    if (badMail.test(low)) continue;
    if (seenE.has(low)) continue;
    seenE.add(low);
    emails.push(low);
  }
  const phones = [];
  const seenP = new Set();
  const re = /(?:\+33|0)\s*[1-9](?:[\s.\-]?\d{2}){4}/g;
  let m;
  while ((m = re.exec(scan)) !== null) {
    const d = normalizeFrenchPhoneDigits(m[0]);
    if (d.length === 10 && d[0] === '0' && !seenP.has(d)) {
      seenP.add(d);
      phones.push(d);
    }
  }
  return { emails, phones };
}

/**
 * GET page HTML (n8n httpRequest : body string ou objet).
 * @param {(opts: Record<string, unknown>) => Promise<unknown>} httpRequest
 */
async function httpFetchPageText(httpRequest, url) {
  const target = sanitizeUrlString(url);
  if (!target) return '';
  try {
    const res = await httpRequest({
      method: 'GET',
      url: target,
      timeout: 14000,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    });
    if (typeof res === 'string') return res.slice(0, 450000);
    const o = /** @type {Record<string, unknown>} */ (res || {});
    if (typeof o.body === 'string') return o.body.slice(0, 450000);
    if (typeof o.data === 'string') return o.data.slice(0, 450000);
    if (typeof o.text === 'string') return o.text.slice(0, 450000);
    if (o.body && typeof o.body === 'object') {
      const bo = /** @type {Record<string, unknown>} */ (o.body);
      if (typeof bo.data === 'string') return bo.data.slice(0, 450000);
    }
  } catch (_) {}
  return '';
}

/**
 * Homepage puis /contact puis /mentions-legales (ordre = priorité d’extraction).
 * @param {(opts: Record<string, unknown>) => Promise<unknown>} httpRequest
 */
async function scrapeOfficialWebsiteHttpRows(httpRequest, officialUrl) {
  const sources_used = [];
  let origin = '';
  try {
    const raw = String(officialUrl || '').trim();
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw.replace(/^\/+/, ''));
    origin = u.origin;
  } catch (_) {
    return { rows: [], sources_used };
  }
  const pathList = [
    '/',
    '/contact',
    '/contact/',
    '/mentions-legales',
    '/mentions-legales/',
    '/compliance',
    '/compliance/',
    '/legal',
    '/legal/',
    '/privacy',
    '/privacy/',
    '/politique-de-confidentialite',
    '/politique-de-confidentialite/',
    '/terms',
    '/terms/',
    '/cgv',
    '/cgv/',
    '/cgu',
    '/cgu/',
  ];
  const seenUrl = new Set();
  const rows = [];
  for (const p of pathList) {
    const pageUrl = p === '/' ? origin + '/' : origin.replace(/\/$/, '') + p;
    const canon = pageUrl.replace(/\/+$/, '') || pageUrl;
    const key = canon.toLowerCase();
    if (seenUrl.has(key)) continue;
    seenUrl.add(key);
    const html = await httpFetchPageText(httpRequest, pageUrl);
    if (!html || html.length < 60) continue;
    sources_used.push(p === '/' ? 'http_scrape:homepage' : 'http_scrape:' + p.replace(/^\//, '').replace(/\/$/, ''));
    const ex = extractContactsFromHtml(html);
    const prefix = (ex.emails.join(' ') + ' ' + ex.phones.join(' ')).trim();
    rows.push({
      url: pageUrl,
      title: '',
      content: (prefix ? prefix + '\n' : '') + html.slice(0, 400000),
    });
  }
  return { rows, sources_used };
}

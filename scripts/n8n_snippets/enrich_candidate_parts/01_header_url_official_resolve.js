/**
 * Fragment 01/07 — Constantes, URL/host, résolution site officiel (SearX + score + probe HTTP).
 * Fichier assemblé : voir scripts/bundle_enrich_candidate.mjs
 *
 * enrich_candidate — V28 : slug LI item prioritaire si aligné graine mission et Malt hors-sujet (SOBRI'O + Malt club).
 * Entrée : sortie de search_candidates (+ serpapi_google_lens_* si présent).
 */
const item = $input.item.json;

const ENRICH_CANDIDATE_VERSION = 29;
const MAX_POST_SEARCH_CONTACT_INTENT_QUERIES = 8;
const DEFAULT_SEARXNG_URL = 'http://searxng:8080/search';
const DEFAULT_SEARXNG_ENGINES = 'brave,bing,mojeek,startpage,presearch';
const MAX_ENRICH_QUERIES = 14;
const MAX_CONTACT_DISCOVERY_QUERIES = 12;
const MAX_CONTACT_GAP_FILL_QUERIES = 8;
/** @deprecated conservé pour debug comparatif ; la sélection officielle utilise officialWebsiteOsintScore. */
const MIN_OFFICIAL_FINAL_SCORE = 38;
const MIN_REGISTRY_SCORE = 6;
const MIN_LINKEDIN_COMPANY_SCORE = 4;
const MIN_LINKEDIN_PERSON_SCORE = 3;

function buildSearxngRequestUrl(baseUrl, queryText, enginesCsv) {
  const base = String(baseUrl || '').trim() || DEFAULT_SEARXNG_URL;
  const eng = String(enginesCsv || '').trim();
  try {
    const u = new URL(base);
    const params = new URLSearchParams();
    params.set('q', queryText);
    params.set('format', 'json');
    if (eng) params.set('engines', eng);
    const path = u.pathname && u.pathname !== '/' ? u.pathname : '/search';
    return u.origin + path + '?' + params.toString();
  } catch (_) {
    let q = '?q=' + encodeURIComponent(queryText) + '&format=json';
    if (eng) q += '&engines=' + encodeURIComponent(eng);
    return base.split('?')[0] + q;
  }
}

function randomInterRequestDelayMs() {
  return 2000 + Math.floor(Math.random() * 2001);
}

function fold(s) {
  if (s == null || typeof s !== 'string') return '';
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function normalizeText(s) {
  if (s == null || typeof s !== 'string') return '';
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeQueryValue(s) {
  if (s == null) return '';
  return String(s)
    .replace(/[\u2018\u2019\u201A\u2032\u0060]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function quoteTerm(value) {
  const t = normalizeQueryValue(value);
  if (!t) return '';
  if (/[\s"]/.test(t)) return '"' + t.replace(/"/g, '\\"') + '"';
  return t;
}

/**
 * Nettoie une URL / chaîne avant `new URL` : homoglyphes courants, tirets Unicode, ZWSP, NBSP.
 */
function sanitizeUrlString(raw) {
  let s = String(raw || '').trim();
  if (!s) return s;
  try {
    s = s.normalize('NFC');
  } catch (_) {}
  s = s.replace(/[\u2010\u2011\u2012\u2013\u2014\u2212\uFE58\uFE63\uFF0D]/g, '-');
  s = s.replace(/[\u200B-\u200D\uFEFF]/g, '');
  s = s.replace(/\u00A0/g, ' ');
  return s.trim();
}

/**
 * Hostname sans dépendre uniquement de `new URL` (certaines stacks n8n / chaînes exotiques).
 */
function extractHostnameLenient(raw) {
  const s = sanitizeUrlString(raw);
  if (!s) return null;
  const withProto = /^https?:\/\//i.test(s) ? s : 'https://' + s.replace(/^\/+/, '');
  const m = withProto.match(/^https?:\/\/([^/?#\s]+)/i);
  if (!m || !m[1]) return null;
  let host = m[1].trim();
  try {
    host = decodeURIComponent(host);
  } catch (_) {}
  host = host.replace(/^www\./i, '').toLowerCase();
  if (!host || host.length > 253) return null;
  if (!/^[a-z0-9.-]+$/i.test(host)) return null;
  if (host.startsWith('.') || host.endsWith('.')) return null;
  if (!host.includes('.')) return null;
  return host;
}

function extractDomainFromUrl(url) {
  if (url == null) return null;
  const s = sanitizeUrlString(url);
  if (!s) return null;
  const withProto = /^https?:\/\//i.test(s) ? s : 'https://' + s.replace(/^\/+/, '');
  const toParse = sanitizeUrlString(withProto);
  try {
    const u = new URL(toParse);
    const h = (u.hostname || '').replace(/^www\./i, '').toLowerCase();
    if (h) return h;
  } catch (_) {}
  return extractHostnameLenient(s);
}

/** Origine https://hostname canonique (sans path) pour bootstrap / scrape. */
function canonicalHttpsOriginFromAnyUrl(url) {
  const s = sanitizeUrlString(url);
  if (!s) return '';
  const withProto = /^https?:\/\//i.test(s) ? s : 'https://' + s.replace(/^\/+/, '');
  const toParse = sanitizeUrlString(withProto);
  try {
    const u = new URL(toParse);
    if (u.hostname) return u.origin;
  } catch (_) {}
  const h = extractHostnameLenient(s);
  return h ? 'https://' + h : '';
}

/** Hostname utilisable en string (jamais throw). */
function hostFromUrl(url) {
  const h = extractDomainFromUrl(url);
  return h == null ? '' : h;
}

/** Alias : domaine normalisé (sans www). */
function normalizeDomain(urlOrHost) {
  const s = String(urlOrHost || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) {
    const h = extractDomainFromUrl(s);
    return h == null ? '' : h;
  }
  return s.replace(/^www\./i, '').split('/')[0].toLowerCase();
}

function extractDomain(url) {
  return hostFromUrl(url);
}

/** Domaine pour phase contact : URL complète, host seul, ou URL mal formée. */
function officialWebsiteHost(officialWebsite) {
  const raw = String(officialWebsite || '').trim();
  if (!raw) return '';
  let h = extractDomainFromUrl(raw);
  if (h) return h;
  h = normalizeDomain(raw);
  if (h) return h;
  try {
    const withProto = /^https?:\/\//i.test(raw) ? raw : 'https://' + raw.replace(/^\/+/, '');
    const z = extractDomainFromUrl(withProto);
    return z == null ? '' : z;
  } catch (_) {
    return '';
  }
}

function resolveOfficialDomainFromWebsite(url) {
  const u = String(url || '').trim();
  if (!u) return '';
  return hostFromUrl(u) || officialWebsiteHost(u) || '';
}

function hostMatchesOfficialDomain(host, officialDomain) {
  const h = String(host || '')
    .toLowerCase()
    .replace(/^www\./i, '')
    .trim();
  const o = String(officialDomain || '')
    .toLowerCase()
    .replace(/^www\./i, '')
    .trim();
  if (!h || !o) return false;
  return h === o || h.endsWith('.' + o);
}

/** Hôtes à exclure pour choisir un site « corporate » (LinkedIn, annuaires, réseaux). */
function isHostExcludedFromOfficialResolution(host) {
  const h = String(host || '').toLowerCase();
  if (!h) return true;
  if (
    /linkedin\.com|facebook\.com|instagram\.com|twitter\.com|x\.com|youtube\.com|youtu\.be|tiktok\.com|pinterest\.|reddit\.com|medium\.com/i.test(
      h,
    )
  )
    return true;
  if (
    /data\.gouv\.fr|annuaire-entreprises|societe\.com|pappers\.|manageo\.|kompass\.|pagesjaunes\.|crunchbase\.|verif\.com|infogreffe/i.test(
      h,
    )
  )
    return true;
  return false;
}

/**
 * Résolution site officiel depuis `candidate_search_scored` (résultats OSINT du nœud search), en parallèle du 2ᵉ SearX enrich.
 * @param {Array<Record<string, unknown>>} rows
 * @param {Record<string, unknown>} ctx
 */
function resolveOfficialWebsiteFromSearchScored(rows, ctx) {
  const out = {
    website: /** @type {string|null} */ (null),
    domain: /** @type {string|null} */ (null),
    resolution_score: -999,
    debug: /** @type {Record<string, unknown>} */ ({ domains_seen: 0, candidates: [] }),
  };
  if (!Array.isArray(rows) || !rows.length) return out;

  const companyNorm = normalizeName(ctx.companyName || ctx.seedName || '');
  const slug = String(ctx.linkedinSlug || '').trim().toLowerCase();
  const slugCompact = normalizeName(slug.replace(/-/g, ''));

  /** @type {Map<string, { count: number, url: string }>} */
  const byDomain = new Map();

  for (const row of rows) {
    const url = String(row.url || '').trim();
    if (!url || !/^https?:\/\//i.test(url)) continue;
    if (isHardBlockedUrl(url)) continue;
    const host = hostFromUrl(url);
    if (!host || isHostExcludedFromOfficialResolution(host)) continue;
    if (isRegistryUrl(url)) continue;
    if (isExtremeNoiseForWebsitePick(url)) continue;

    const cur = byDomain.get(host) || { count: 0, url: '' };
    cur.count++;
    if (!cur.url) cur.url = url;
    byDomain.set(host, cur);
  }

  out.debug.domains_seen = byDomain.size;
  let bestHost = '';
  let bestSc = -999;
  /** @type {{ host: string, score: number, hits: number }[]} */
  const cand = [];

  for (const [host, stat] of byDomain) {
    const h = host.toLowerCase();
    const hCompact = h.replace(/[^a-z0-9]/g, '');
    let s = 0;

    if (companyNorm.length >= 3 && hCompact.includes(companyNorm)) s += 100;
    else if (slugCompact.length >= 3 && hCompact.includes(slugCompact)) s += 95;
    else if (slug && scoreDomainMatch(host, slug) >= 40) s += 90;

    const tld = h.split('.').pop() || '';
    if (tld === 'com' || tld === 'fr' || tld === 'io') s += 40;

    if (
      /(^|[.-])actu([.-]|$)|(^|[.-])news([.-]|$)|ouest-france|lemonde|lefigaro|bfmtv|mediapart|20minutes|lexpress|humanite/i.test(
        h,
      )
    )
      s -= 50;
    else s += 30;

    if (h.includes('gouv') || /(^|\.)mairie\./i.test(h) || h.includes('banque') || /\.sg\.fr$/i.test(h)) s -= 40;

    if (/amazon\.|ebay\.|leboncoin|indeed\.|etsy\.|cdiscount|stackoverflow\.|reddit\.|zhihu|baidu|weibo/i.test(h))
      s -= 80;

    if (stat.count >= 2) s += 20;

    cand.push({ host, score: s, hits: stat.count });
    if (s > bestSc) {
      bestSc = s;
      bestHost = host;
    }
  }

  out.debug.candidates = cand.sort((a, b) => b.score - a.score).slice(0, 24);

  if (!bestHost || bestSc < 25) {
    out.debug.reason = 'score_below_threshold';
    return out;
  }

  out.domain = bestHost;
  out.website = 'https://' + bestHost + '/';
  out.resolution_score = bestSc;
  return out;
}

/** Marque compacte (lettres/chiffres) pour scoring domaine — ex. Sobri'o → sobrio. */
function normalizeBrand(value) {
  if (!value) return '';
  return String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function buildDomainGuessCandidates(slug) {
  const s = String(slug || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '');
  if (!s || s.length < 2) return [];
  return [
    'https://' + s + '.com',
    'https://www.' + s + '.com',
    'https://' + s + '.fr',
    'https://www.' + s + '.fr',
    'https://' + s + '.io',
    'https://www.' + s + '.io',
  ];
}

/**
 * Chemin d’URL normalisé pour le scoring (minuscule, sans slash final sauf racine).
 * @param {string} url
 * @returns {string} '/' pour la racine, '' si parse impossible
 */
function normalizedUrlPathForScoring(url) {
  const raw = String(url || '').trim();
  if (!raw) return '';
  try {
    const href = /^https?:\/\//i.test(raw) ? raw : 'https://' + raw.replace(/^\/+/, '');
    const u = new URL(href);
    let p = u.pathname || '/';
    if (p !== '/' && p.endsWith('/')) p = p.slice(0, -1);
    return p.toLowerCase();
  } catch (_) {
    return '';
  }
}

/**
 * Ajustement de score pour préférer la home et pénaliser les pages légales / compliance (même domaine).
 * @param {string} url
 * @returns {number}
 */
function officialWebsitePathScoreAdjust(url) {
  const path = normalizedUrlPathForScoring(url);
  if (!path) return 0;
  if (path === '/') return 42;
  const legalish = [
    '/compliance',
    '/legal',
    '/privacy',
    '/politique-de-confidentialite',
    '/politique-confidentialite',
    '/confidentialite',
    '/terms',
    '/conditions-generales',
    '/conditions-generales-de-vente',
    '/cgv',
    '/cgu',
    '/cookies',
    '/cookie',
    '/mentions-legales',
    '/mentions-legales-et-cgu',
    '/rgpd',
    '/gdpr',
    '/legal-notice',
    '/impressum',
    '/politique-des-cookies',
  ];
  for (const seg of legalish) {
    if (path === seg || path.startsWith(seg + '/')) return -36;
  }
  const depth = path.split('/').filter(Boolean).length;
  if (depth >= 2) return -8;
  return 0;
}

/**
 * Tie-break : négatif si urlA doit être préféré à urlB (home d’abord, puis chemins moins profonds).
 * @param {string} urlA
 * @param {string} urlB
 * @returns {number}
 */
function officialPathTieBreakPreferFirst(urlA, urlB) {
  const pa = normalizedUrlPathForScoring(urlA);
  const pb = normalizedUrlPathForScoring(urlB);
  if (pa === '/' && pb !== '/') return -1;
  if (pb === '/' && pa !== '/') return 1;
  const depthA = pa.split('/').filter(Boolean).length;
  const depthB = pb.split('/').filter(Boolean).length;
  if (depthA !== depthB) return depthA - depthB;
  return pa.localeCompare(pb);
}

/**
 * Score un candidat site officiel (hors LinkedIn / annuaires).
 * Pénalise les faux positifs type « sobrico.com » vs marque « sobrio » si le slug LinkedIn ne matche pas.
 */
function scoreOfficialWebsiteCandidate(params) {
  const url = String(params.url || '').trim();
  const title = String(params.title || '');
  const snippet = String(params.snippet || params.content || '');
  const companyName = String(params.companyName || '');
  const lensCompany = String(params.lensCompanyNameGuess || '').trim();
  const liSlug =
    params.linkedinSlug != null && String(params.linkedinSlug).trim()
      ? String(params.linkedinSlug).trim().toLowerCase()
      : extractCompanySlugFromLinkedIn(String(params.linkedinCompanyUrl || ''));
  let s = 0;
  const host = hostFromUrl(url);
  if (!host) return -999;
  const h = host.toLowerCase();
  const u = url.toLowerCase();

  if (/linkedin\.com/i.test(h)) s -= 80;
  if (/annuaire-entreprises|data\.gouv\.fr\/entreprise|pappers\.|societe\.com|manageo\.|kompass\./i.test(u)) s -= 80;
  if (
    /ouest-france|lemonde|lefigaro|bfmtv|franceinfo|20minutes|lexpress|mediapart|humanite|liberation|latribune|leschos|tf1info|rfi\.fr|francetv/i.test(
      h,
    )
  )
    s -= 60;
  if (/(^|[.-])news([.-]|$)|(^|[.-])actu([.-]|$)/i.test(h)) s -= 60;
  if (/amazon\.|ebay\.|etsy\.|fnac\.|cdiscount|leboncoin|indeed\.|manomano|welcometothejungle|m\.youtube/i.test(h))
    s -= 60;

  const brand = normalizeBrand(companyName);
  const hCompact = h.replace(/[^a-z0-9]/g, '');
  if (brand.length >= 3 && hCompact.includes(brand)) s += 100;

  const slugDm = liSlug ? scoreDomainMatch(h, liSlug) : 0;
  if (liSlug) {
    if (slugDm >= 40) s += 40;
    else if (slugDm >= 25) s += 25;
  }

  const maltEmployer = String(params.maltExperienceCompanyPrimary || '').trim();
  if (maltEmployer && liSlug) {
    const mCo = normalizeName(maltEmployer.replace(/\s+/g, ''));
    if (mCo.length >= 4 && hCompact.includes(mCo) && slugDm >= 25) s += 34;
  }

  const hLabels = h.replace(/^www\./, '').split('.');
  const primaryLabel = (hLabels[0] || '').trim();
  const primaryCompact = primaryLabel.replace(/[^a-z0-9]/g, '');
  if (brand.length >= 4 && primaryCompact.includes(brand) && primaryCompact !== brand) {
    const looksLikeSlug =
      primaryLabel === liSlug ||
      primaryLabel.startsWith(liSlug + '.') ||
      (liSlug && (primaryLabel.startsWith(liSlug + '-') || primaryLabel === liSlug.replace(/-/g, '')));
    if (!looksLikeSlug && slugDm < 38) s -= 115;
  }

  const tld = h.split('.').pop() || '';
  if (tld === 'com' || tld === 'fr') s += 25;
  else if (tld === 'io') s += 15;
  else if (tld === 'ac' && slugDm >= 40) s += 22;

  if (companyName && (isNameMatch(companyName, title) || isNameMatch(companyName, snippet))) s += 20;

  if (brand.length >= 4 && !hCompact.includes(brand)) {
    if (slugDm < 35) s -= 55;
  }

  if (lensCompany.length >= 3) {
    const lc = normalizeName(lensCompany.replace(/\s+/g, ''));
    if (lc.length >= 4 && hCompact.includes(lc)) s += 55;
    const lparts = normalizeText(lensCompany)
      .split(/\s+/)
      .map((x) => normalizeName(x))
      .filter((x) => x.length >= 3);
    let hits = 0;
    for (const p of lparts) {
      if (hCompact.includes(p)) hits++;
    }
    if (lparts.length >= 2 && hits >= 2) s += 42;
    else if (hits >= 1) s += 30;
  }

  s += officialWebsitePathScoreAdjust(url);

  return s;
}

async function httpProbeWebsite(httpRequest, url) {
  const target = sanitizeUrlString(url);
  if (!target) return { ok: false };
  const headers = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  };
  for (const method of ['HEAD', 'GET']) {
    try {
      const res = await httpRequest({
        method,
        url: target,
        timeout: 8000,
        headers,
        returnFullResponse: true,
      });
      const code = Number(
        res && (res.statusCode != null ? res.statusCode : res.status != null ? res.status : 200),
      );
      if (code >= 200 && code < 400) return { ok: true, statusCode: code, method };
    } catch (e) {
      const err = /** @type {{ statusCode?: number; response?: { statusCode?: number } }} */ (e);
      const code = Number(err.statusCode ?? err.response?.statusCode ?? NaN);
      if (code >= 200 && code < 400) return { ok: true, statusCode: code, method };
    }
  }
  try {
    await httpRequest({
      method: 'GET',
      url: target,
      timeout: 8000,
      headers,
    });
    return { ok: true, statusCode: 200, method: 'GET' };
  } catch (_) {
    return { ok: false };
  }
}

function pickLinkedinCompanyUrlFromScored(rows) {
  if (!Array.isArray(rows)) return '';
  for (const row of rows) {
    const u = sanitizeUrlString(row && row.url != null ? row.url : '');
    if (/linkedin\.com\/company\//i.test(u)) return u.split('?')[0];
  }
  return '';
}

/** LinkedIn société déjà trouvé par search_candidates si le merge SearX n’a pas retenu de ligne LI. */
function fallbackLinkedinCompanyUrlFromSearchItem(m) {
  if (!m || typeof m !== 'object') return '';
  const best = m.candidate_search_best_candidate;
  if (best && typeof best === 'object') {
    const u = sanitizeUrlString(best.url || best.candidate_source_url || '');
    if (/linkedin\.com\/company\//i.test(u)) return u.split('?')[0];
  }
  const scored = m.candidate_search_scored;
  if (Array.isArray(scored)) {
    for (const row of scored) {
      const u = sanitizeUrlString(row && row.url != null ? row.url : '');
      if (/linkedin\.com\/company\//i.test(u)) return u.split('?')[0];
    }
  }
  return '';
}

/**
 * Résolution site : domaines issus de candidate_search_scored + agrégat legacy + sondage HTTP slug LinkedIn.
 */
async function resolveOfficialWebsiteFull(httpRequest, scoredRows, ctx) {
  const companyName = String(ctx.companyName || ctx.seedName || '');
  const maltCo = String(ctx.maltExperienceCompanyPrimary || '').trim();
  const liSlug = String(ctx.linkedinSlug || '').trim().toLowerCase();
  const liUrl =
    pickLinkedinCompanyUrlFromScored(scoredRows) ||
    (liSlug ? 'https://www.linkedin.com/company/' + encodeURIComponent(liSlug) : '');
  const debug = {
    candidates: [],
    slug_guesses_probed: [],
  };

  /** @type {Map<string, { url: string, title: string, snippet: string }>} */
  const byHost = new Map();
  for (const row of scoredRows || []) {
    if (!row || typeof row !== 'object') continue;
    const url = sanitizeUrlString(row.url || '');
    if (!url || !/^https?:\/\//i.test(url)) continue;
    if (isHardBlockedUrl(url)) continue;
    const host = hostFromUrl(url);
    if (!host || isHostExcludedFromOfficialResolution(host)) continue;
    if (isRegistryUrl(url)) continue;
    if (isExtremeNoiseForWebsitePick(url)) continue;
    const ro = /** @type {Record<string, unknown>} */ (row);
    const title = ro.title != null ? String(ro.title) : '';
    const snippet =
      ro.snippet != null
        ? String(ro.snippet)
        : ro.content != null
          ? String(ro.content)
          : ro.description != null
            ? String(ro.description)
            : '';
    const next = { url, title, snippet };
    const prev = byHost.get(host);
    if (!prev) {
      byHost.set(host, next);
    } else {
      const scPrev = scoreOfficialWebsiteCandidate({
        url: prev.url,
        title: prev.title,
        snippet: prev.snippet,
        companyName,
        linkedinSlug: liSlug,
        linkedinCompanyUrl: liUrl,
        maltExperienceCompanyPrimary: maltCo,
      });
      const scNext = scoreOfficialWebsiteCandidate({
        url: next.url,
        title: next.title,
        snippet: next.snippet,
        companyName,
        linkedinSlug: liSlug,
        linkedinCompanyUrl: liUrl,
        maltExperienceCompanyPrimary: maltCo,
      });
      if (scNext > scPrev) byHost.set(host, next);
      else if (scNext === scPrev && officialPathTieBreakPreferFirst(next.url, prev.url) < 0) byHost.set(host, next);
    }
  }

  let bestUrl = /** @type {string|null} */ (null);
  let bestSc = -999;

  for (const [, rec] of byHost) {
    const sc = scoreOfficialWebsiteCandidate({
      url: rec.url,
      title: rec.title,
      snippet: rec.snippet,
      companyName,
      linkedinSlug: liSlug,
      linkedinCompanyUrl: liUrl,
      maltExperienceCompanyPrimary: maltCo,
    });
    debug.candidates.push({ url: rec.url, score: sc, source: 'candidate_search_scored' });
    if (sc > bestSc) {
      bestSc = sc;
      bestUrl = rec.url;
    }
  }

  const syncOld = resolveOfficialWebsiteFromSearchScored(scoredRows, ctx);
  if (syncOld.website) {
    const sc2 =
      scoreOfficialWebsiteCandidate({
        url: syncOld.website,
        title: companyName,
        snippet: '',
        companyName,
        linkedinSlug: liSlug,
        linkedinCompanyUrl: liUrl,
        maltExperienceCompanyPrimary: maltCo,
      }) + 5;
    debug.candidates.push({ url: syncOld.website, score: sc2, source: 'legacy_aggregate' });
    if (sc2 > bestSc) {
      bestSc = sc2;
      bestUrl = syncOld.website;
    }
  }

  if (liSlug) {
    for (const guessUrl of buildDomainGuessCandidates(liSlug)) {
      const probe = await httpProbeWebsite(httpRequest, guessUrl);
      debug.slug_guesses_probed.push({ url: guessUrl, ok: probe.ok, statusCode: probe.statusCode, method: probe.method });
      if (!probe.ok) continue;
      const hLenient = hostFromUrl(guessUrl) || extractHostnameLenient(guessUrl) || '';
      const originGuess = hLenient ? 'https://' + hLenient : canonicalHttpsOriginFromAnyUrl(guessUrl);
      const scoreUrl = originGuess ? originGuess + '/' : sanitizeUrlString(guessUrl);
      let sc3 =
        scoreOfficialWebsiteCandidate({
          url: scoreUrl,
          title: '',
          snippet: 'http_probe_ok',
          companyName,
          linkedinSlug: liSlug,
          linkedinCompanyUrl: liUrl,
          maltExperienceCompanyPrimary: maltCo,
        }) + 22;
      const hProbe = hostFromUrl(scoreUrl) || hLenient;
      if (hProbe && liSlug && scoreDomainMatch(hProbe, liSlug) >= 40) sc3 = Math.max(sc3, 95);
      else if (hProbe) sc3 = Math.max(sc3, 72);
      debug.candidates.push({ url: scoreUrl, score: sc3, source: 'slug_http_probe' });
      if (sc3 > bestSc) {
        bestSc = sc3;
        bestUrl = scoreUrl;
      }
    }
  }

  debug.candidates.sort((a, b) => Number(b.score) - Number(a.score));

  if (!bestUrl || bestSc < 18) {
    return {
      website: null,
      domain: null,
      resolution_score: bestSc,
      debug: { ...debug, reason: 'below_threshold', legacy: syncOld },
    };
  }

  const origin = canonicalHttpsOriginFromAnyUrl(bestUrl);
  if (!origin) {
    return { website: null, domain: null, resolution_score: bestSc, debug: { ...debug, reason: 'bad_url' } };
  }

  const domain = hostFromUrl(origin + '/');
  return {
    website: origin + '/',
    domain,
    resolution_score: bestSc,
    debug: { ...debug, selected: origin + '/', legacy: syncOld },
  };
}

/** Nom candidat → clé de match souple (Sobri'o → sobrio). */
function normalizeName(name) {
  return String(name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[''´`]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Match tolérant pour enrichissement (pas search strict).
 * @param {string} candidateName
 * @param {string} text
 */
function isNameMatch(candidateName, text) {
  const normName = normalizeName(candidateName);
  const normText = normalizeName(text);
  if (!normName || normName.length < 2) return normText.length >= 4;
  if (normText.includes(normName)) return true;
  if (normText.length >= 4 && normName.includes(normText)) return true;
  const prefix = normName.slice(0, Math.min(5, normName.length));
  return prefix.length >= 3 && normText.includes(prefix);
}

function isSeriousDirectory(host) {
  const h = String(host || '').toLowerCase();
  return /societe\.com|pappers\.fr|manageo\.fr|kompass\.com|pagesjaunes\.fr|crunchbase\.com/i.test(h);
}

function scoreResult(result, candidateName, ctx) {
  ctx = ctx || {};
  let score = 0;
  const u = String(result.url || '').toLowerCase();
  const text = (String(result.title || '') + ' ' + String(result.content || '')).toLowerCase();
  if (isNameMatch(candidateName, text) || isNameMatch(candidateName, u)) score += 3;
  if (Array.isArray(ctx.companyNames)) {
    for (const c of ctx.companyNames) {
      if (isNameMatch(String(c || ''), text)) {
        score += 2;
        break;
      }
    }
  }
  if (u.includes('linkedin.com/company')) score += 4;
  if (u.includes('linkedin.com/in')) score += 2;
  if (u.includes('contact')) score += 2;
  if (u.includes('about')) score += 1;
  if (u.includes('facebook.com')) score -= 2;
  if (u.includes('youtube.com') || u.includes('youtu.be')) score -= 3;
  if (u.includes('pinterest.')) score -= 2;
  if (isDisallowedOfficialWebsiteCandidate(u, result.title, result.content)) score -= 10;
  if ((ctx.missionCityNorm || '').length >= 3) {
    const z = normalizeText(String(result.title || '') + ' ' + String(result.content || ''));
    if (z.includes(String(ctx.missionCityNorm))) score += 1;
  }
  const h = hostFromUrl(result.url);
  if (isSeriousDirectory(h)) score -= 1;
  return score;
}


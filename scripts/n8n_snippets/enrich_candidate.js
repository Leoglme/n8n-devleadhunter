// enrich_candidate.js — généré par scripts/bundle_enrich_candidate.mjs
// Éditer les fichiers dans scripts/n8n_snippets/enrich_candidate_parts/ puis relancer le bundle.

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

// --- Fragment 01b — Profil public LBF /freelance/{prénom}{initiale} (bio IG + site) ---
// Ex. Célia F. → https://www.lesbonsfreelances.com/freelance/celiaf (voir docs/how_to_find_prospect_infos.md)

const LBF_PUBLIC_ORIGIN = 'https://www.lesbonsfreelances.com';

function lbfAsciiSlugPart(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .trim();
}

/**
 * @param {Record<string, unknown>} item
 * @returns {string} ex. celiaf
 */
function buildLbfFreelanceProfileSlug(item) {
  const fn = normalizeQueryValue(
    /** @type {{ merged_author_first_name?: string, author_first_name?: string }} */ (item).merged_author_first_name ||
      item.author_first_name ||
      '',
  );
  const li = String(
    /** @type {{ merged_author_last_initial?: string, author_last_initial?: string }} */ (item).merged_author_last_initial ||
      item.author_last_initial ||
      '',
  )
    .trim()
    .charAt(0);
  const first = lbfAsciiSlugPart(fn);
  if (first.length < 2 || !/[a-z]/i.test(li)) return '';
  return first + li.toLowerCase();
}

function lbfStripHtmlToText(html) {
  return String(html || '')
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Ellipses / typo fréquente ecelctic → eclectic */
function lbfNormalizeBioDomainChunk(s) {
  let x = String(s || '')
    .trim()
    .replace(/\s*\.\.\.\s*/g, '.')
    .replace(/\.{2,}/g, '.');
  x = x.replace(/ecelctic/gi, 'eclectic');
  return x.replace(/[^a-z0-9.-]/gi, '');
}

function extractLbfInstagramHandles(text) {
  const t = String(text || '');
  const out = [];
  const seen = new Set();
  const reLabel = /instagram\s*:\s*@?([a-z0-9._]{2,30})/gi;
  let m;
  while ((m = reLabel.exec(t))) {
    const h = m[1].toLowerCase();
    if (!seen.has(h)) {
      seen.add(h);
      out.push(h);
    }
  }
  return out.slice(0, 10);
}

/**
 * @param {string} text texte page (déjà strip HTML)
 * @returns {string[]}
 */
function extractLbfWebsiteUrlsFromBio(text) {
  const t = String(text || '');
  const urls = [];
  const seen = new Set();

  function pushCanonFromHost(hostRaw) {
    let host = String(hostRaw || '')
      .replace(/^www\./i, '')
      .toLowerCase()
      .trim();
    if (!host || host.length < 5 || !host.includes('.')) return;
    if (
      /lesbonsfreelances|facebook\.com|instagram\.com|linkedin\.com|twitter\.com|x\.com|goog\.|google\./i.test(
        host,
      )
    )
      return;
    if (seen.has(host)) return;
    seen.add(host);
    const u = sanitizeUrlString('https://' + host + '/');
    if (u) urls.push(u);
  }

  const reHttp = /https?:\/\/[^\s<)"']+/gi;
  let m;
  while ((m = reHttp.exec(t))) {
    let u = m[0].replace(/[),.;]+$/g, '');
    const h = extractHostnameLenient(u) || hostFromUrl(u);
    if (h) pushCanonFromHost(h);
  }

  const reLine = /(?:siteweb|site\s*web|website)\s*:\s*([^\n]+)/gi;
  while ((m = reLine.exec(t))) {
    const chunk = lbfNormalizeBioDomainChunk(m[1]);
    if (!chunk || !chunk.includes('.')) continue;
    const firstTok = chunk.split(/\s/)[0];
    const withProto = /^https?:\/\//i.test(firstTok) ? firstTok : 'https://' + firstTok;
    const h = extractHostnameLenient(withProto) || hostFromUrl(withProto);
    if (h) pushCanonFromHost(h);
  }

  return urls.slice(0, 6);
}

/**
 * @param {import('n8n-workflow').IHttpRequestHelper} httpRequest
 * @param {Record<string, unknown>} item
 */
async function fetchLbfFreelanceProfileSignals(httpRequest, item) {
  const slug = buildLbfFreelanceProfileSlug(item);
  const base = {
    lbf_freelance_profile_slug: slug || null,
    lbf_freelance_profile_url: null,
    lbf_freelance_profile_http_status: null,
    lbf_freelance_profile_ok: false,
    lbf_freelance_instagram_handles: [],
    lbf_freelance_website_candidates: [],
    lbf_freelance_bio_text: null,
    lbf_freelance_error: null,
  };
  if (!slug) return base;

  const url = LBF_PUBLIC_ORIGIN + '/freelance/' + encodeURIComponent(slug);
  base.lbf_freelance_profile_url = url;

  try {
    const res = await httpRequest({
      method: 'GET',
      url,
      timeout: 15000,
      returnFullResponse: true,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    });
    const code = Number(res.statusCode != null ? res.statusCode : res.status != null ? res.status : 0);
    base.lbf_freelance_profile_http_status = code;
    const bodyRaw = res && res.body != null ? res.body : '';
    const html = typeof bodyRaw === 'string' ? bodyRaw : String(bodyRaw || '');
    if (code !== 200 || !html) {
      base.lbf_freelance_error = code ? 'http_' + code : 'empty_body';
      return base;
    }

    const text = lbfStripHtmlToText(html);
    const chunk = text.length > 14000 ? text.slice(0, 14000) : text;
    base.lbf_freelance_bio_text = chunk.slice(0, 2800);

    base.lbf_freelance_instagram_handles = extractLbfInstagramHandles(chunk);
    base.lbf_freelance_website_candidates = extractLbfWebsiteUrlsFromBio(chunk);
    base.lbf_freelance_profile_ok =
      base.lbf_freelance_instagram_handles.length > 0 ||
      base.lbf_freelance_website_candidates.length > 0 ||
      chunk.length > 400;
  } catch (e) {
    base.lbf_freelance_error = String(/** @type {{ message?: string }} */ (e).message || e).slice(0, 220);
  }
  return base;
}

// --- Fragment 02/07 — Parsing Searx, bruit / plateformes, typage des sources, LinkedIn & requêtes fortes ---

const PLATFORM_HOST_FRAGMENTS = [
  'youtube.com',
  'youtu.be',
  'facebook.com',
  'instagram.com',
  'twitter.com',
  'x.com',
  'tiktok.com',
  'pinterest.',
  'reddit.com',
  'medium.com',
  'tumblr.com',
];

const NOISE_HOST_FRAGMENTS = [
  'wikipedia',
  'wiktionary',
  'dictionary.',
  'larousse',
  'wordreference',
  'google.',
  'gstatic.',
  'bing.com',
  'yahoo.',
  'amazon.',
  'ebay.',
  'stackoverflow.com',
];
const LEXICAL_NOISE_HOST_FRAGMENTS = [
  'spanishdict',
  'cambridge.org',
  'dictionary.',
  'wiktionary',
  'wordhippo',
  'wordreference',
  'reverso',
  'larousse',
  'rae.es',
  'dle.rae.es',
  'collinsdictionary',
  'thefreedictionary',
  'freedictionary',
  'm.youtube.com',
];
const TRANSLATION_NOISE_HOST_FRAGMENTS = ['translate.google', 'deepl.com', 'reverso'];
const MEDIA_NOISE_HOST_FRAGMENTS = ['youtube.com', 'youtu.be', 'genius.com', 'lyrics', 'paroles'];
const NAME_MEANING_NOISE_HOST_FRAGMENTS = [
  'behindthename',
  'thinkbabynames',
  'ask-oracle',
  'nameberry',
  'babynames',
];

const ADULT_HOST_FRAGMENTS = ['porn', 'xvideos', 'xnxx', 'xhamster'];
/** Hôte + chemin (user blacklist OSINT). */
const SPAM_URL_RE =
  /porn|xxx|erome|\.mym\.|onlyfans|chaturbate|\bfap\b|camgirl|xvideos|xnxx|xhamster|redtube|youporn/i;

/** Adulte / spam — éviter de polluer l’enrich ; ne pas bloquer sur parse URL raté si motif dans la string. */
function isHardBlockedUrl(url) {
  const s = String(url || '').toLowerCase();
  if (SPAM_URL_RE.test(s)) return true;
  try {
    const h = String(new URL(String(url || '').trim()).hostname || '').toLowerCase();
    if (!h) return false;
    return ADULT_HOST_FRAGMENTS.some((f) => h.includes(f));
  } catch (_) {
    return SPAM_URL_RE.test(s);
  }
}

function isAdultUrlOnly(url) {
  return isHardBlockedUrl(url);
}

/**
 * Réponse SearXNG / n8n : body string, sous .body ou .data ; résultats url|link|href.
 * @param {unknown} response
 */
function parseSearxHttpResponse(response) {
  let body = {};
  if (response == null) return { body: {}, results: [], number_of_results: 0 };

  let raw = null;
  if (typeof response === 'object' && response !== null) {
    const o = /** @type {Record<string, unknown>} */ (response);
    if (typeof o.body === 'string') {
      try {
        raw = JSON.parse(o.body);
      } catch (_) {
        raw = {};
      }
    } else if (o.body != null && typeof o.body === 'object') {
      raw = o.body;
    } else if (o.data != null && typeof o.data === 'object') {
      raw = o.data;
    } else {
      raw = response;
    }
  } else if (typeof response === 'string') {
    try {
      raw = JSON.parse(response);
    } catch (_) {
      raw = {};
    }
  }

  body = raw && typeof raw === 'object' ? /** @type {Record<string, unknown>} */ (raw) : {};
  let results = Array.isArray(body.results) ? body.results : [];
  if (!results.length) {
    const s = body.search;
    if (s && typeof s === 'object' && Array.isArray(/** @type {{ results?: unknown[] }} */ (s).results)) {
      results = /** @type {{ results: Record<string, unknown>[] }} */ (s).results;
    }
  }
  const nr = Number(body.number_of_results || body.total || 0);
  return {
    body,
    results,
    number_of_results: Number.isFinite(nr) ? nr : 0,
  };
}

/**
 * @param {Record<string, unknown>} r
 */
function searxResultUrl(r) {
  if (!r || typeof r !== 'object') return '';
  const o = /** @type {Record<string, unknown>} */ (r);
  let u = o.url ?? o.link ?? o.href ?? o.canonical_url ?? o.resolved_url ?? '';
  u = sanitizeUrlString(u);
  if (!u) return '';
  if (u.startsWith('//')) u = 'https:' + u;
  if (u.startsWith('/')) return '';
  if (!/^https?:\/\//i.test(u)) return '';
  try {
    const parsed = new URL(u);
    const host = parsed.hostname.toLowerCase();
    if (host.includes('google.') && parsed.searchParams.get('q')) {
      const inner = sanitizeUrlString(String(parsed.searchParams.get('q') || '').trim());
      if (/^https?:\/\//i.test(inner)) return inner;
    }
  } catch (_) {}
  return u;
}

/** Bruit extrême : éviter comme website principal si d’autres choix existent. */
function isExtremeNoiseForWebsitePick(url) {
  const u = String(url || '').toLowerCase();
  const h = hostFromUrl(url);
  if (/wikipedia\.|wiktionary\.|dictionary\.|larousse\.|wordreference\./i.test(h)) return true;
  if (/google\.com\/url|webcache\.googleusercontent|translate\.google/i.test(u)) return true;
  if (/baidu\.com|zhihu\.com|stackoverflow\.com|reddit\.com|quora\.com|microsoft\.com|\.live\.com|msn\.com|office\.com/i.test(h))
    return true;
  return false;
}

function isPlatformHost(host) {
  const h = String(host || '').toLowerCase();
  return PLATFORM_HOST_FRAGMENTS.some((f) => h.includes(f));
}

function isNoiseHost(host) {
  const h = String(host || '').toLowerCase();
  if (!h) return true;
  if (ADULT_HOST_FRAGMENTS.some((f) => h.includes(f))) return true;
  return NOISE_HOST_FRAGMENTS.some((f) => h.includes(f));
}

function isDisallowedOfficialWebsiteCandidate(url, title, snippet) {
  const u = String(url || '').toLowerCase();
  const h = hostFromUrl(url);
  const t = normalizeText(String(title || ''));
  const s = normalizeText(String(snippet || ''));
  if (isHardBlockedUrl(url)) return true;
  if (LEXICAL_NOISE_HOST_FRAGMENTS.some((x) => h.includes(x))) return true;
  if (TRANSLATION_NOISE_HOST_FRAGMENTS.some((x) => h.includes(x) || u.includes(x))) return true;
  if (MEDIA_NOISE_HOST_FRAGMENTS.some((x) => h.includes(x) || u.includes(x))) return true;
  if (NAME_MEANING_NOISE_HOST_FRAGMENTS.some((x) => h.includes(x) || u.includes(x))) return true;
  if (
    /\b(definition|meaning|dictionnaire|diccionario|traduction|translation|synonyme|lyrics|paroles|baby name|name meaning|prenom|what does|wiktionary)\b/i.test(
      t + ' ' + s,
    )
  ) {
    return true;
  }
  return false;
}

function isNoiseUrlForEnrichment(url) {
  if (url == null || url === '') return true;
  const u = String(url).toLowerCase();
  if (u.startsWith('internal://')) return true;
  const blocked = [
    'spanishdict',
    'dictionary',
    'wikipedia.org',
    'wikipedia.',
    'cambridge.org/dictionary',
    'reverso',
    'collinsdictionary',
    'wiktionary',
    'wordhippo',
    'larousse.fr/dictionnaires',
    'larousse.',
    'behindthename',
    'thinkbabynames',
    'momjunction.com',
    'genderapi.io/baby-name',
    'name-doctor.com',
    'youtube.com',
    'm.youtube.com',
    'genius.com',
    'goong.com/spanish/the_meaning_of_',
    'dle.rae.es',
    'rae.es',
    'thefreedictionary',
    'freedictionary',
    'deepl.com',
    'translate.google',
  ];
  return blocked.some((x) => u.includes(x));
}

function isNoiseTitleForEnrichment(title) {
  if (!title) return false;
  const t = String(title).toLowerCase();
  const blocked = [
    'dictionary',
    'diccionario',
    'translation',
    'translate',
    'meaning of',
    'name meaning',
    'baby name',
    'lyrics',
    'wikipédia',
    'wikipedia',
    'définition',
    'definitions',
    'definicion',
    'definición',
    'significado',
    'wiktionary',
  ];
  return blocked.some((x) => t.includes(x));
}

/**
 * true = source inutilisable comme site / meilleure source officielle (aligné search_candidates).
 * Exceptions : domaine avec nom entreprise, slug LinkedIn, domaine vu plusieurs fois dans les résultats.
 * @param {Record<string, unknown>|null|undefined} source
 * @param {Record<string, unknown>} [ctx]
 * @param {Record<string, number>} [domainHostCounts] clés fold(hostname)
 */
function bestEnrichmentSourceRejectedAsNoise(source, ctx, domainHostCounts) {
  if (!source) return true;
  const url = source.url || source.source_url || source.candidate_source_url || null;
  const title = source.title || source.source_title || source.candidate_source_title || null;
  const host = hostFromUrl(String(url || ''));
  const companyNorm = ctx ? normalizeName(ctx.companyName || ctx.seedName || '') : '';
  const slug = ctx ? String(ctx.linkedinSlug || '').trim() : '';
  const hostCountMap =
    domainHostCounts !== undefined && domainHostCounts !== null
      ? domainHostCounts
      : ctx && /** @type {{ _domainHostCounts?: Record<string, number> }} */ (ctx)._domainHostCounts;

  function bypassNoiseForOfficialContext() {
    if (!ctx || !host) return false;
    const hf = fold(host.replace(/^www\./, ''));
    const hCompact = hf.replace(/[^a-z0-9]/g, '');
    if (companyNorm.length >= 3 && hCompact.includes(companyNorm)) return true;
    if (slug && scoreDomainMatch(host, slug) >= 40) return true;
    const lensCo = ctx ? String(/** @type {{ lensCompanyNameGuess?: string }} */ (ctx).lensCompanyNameGuess || '').trim() : '';
    if (lensCo.length >= 3) {
      const lparts = normalizeText(lensCo)
        .split(/\s+/)
        .map((x) => normalizeName(x))
        .filter((x) => x.length >= 3);
      for (const p of lparts) {
        if (p.length >= 3 && hCompact.includes(p)) return true;
      }
      const lc = normalizeName(lensCo.replace(/\s+/g, ''));
      if (lc.length >= 4 && hCompact.includes(lc)) return true;
    }
    if (hostCountMap && typeof hostCountMap === 'object') {
      const k = fold(host);
      if (Number(hostCountMap[k] || 0) >= 2) return true;
    }
    return false;
  }

  if (isNoiseUrlForEnrichment(url)) {
    if (bypassNoiseForOfficialContext()) return false;
    if (ctx && slug && scoreDomainMatch(host, slug) >= 45) return false;
    return true;
  }
  if (isNoiseTitleForEnrichment(title)) {
    if (bypassNoiseForOfficialContext()) return false;
    const seed = ctx ? String(ctx.companyName || ctx.seedName || '').trim() : '';
    if (seed && isNameMatch(seed, String(title || ''))) return false;
    return true;
  }
  return false;
}

function isRegistryUrl(url) {
  const u = String(url || '').toLowerCase();
  return (
    u.includes('annuaire-entreprises.data.gouv.fr') ||
    u.includes('data.gouv.fr/entreprises') ||
    u.includes('societe.com') ||
    u.includes('pappers.fr') ||
    u.includes('infogreffe') ||
    u.includes('manageo.fr') ||
    u.includes('kompass.com') ||
    u.includes('pagesjaunes.fr') ||
    u.includes('verif.com') ||
    u.includes('societeinfo.com') ||
    u.includes('crunchbase.com')
  );
}

function isLinkedinCompanyUrl(url) {
  return /linkedin\.com\/company\//i.test(String(url || ''));
}

function isLinkedinPersonUrl(url) {
  return /linkedin\.com\/in\//i.test(String(url || ''));
}

/** Compare deux URLs profil /in/… (ignore hôte www vs fr). */
function normalizeLinkedinPersonPath(url) {
  const u = String(url || '').toLowerCase();
  const m = u.match(/linkedin\.com\/in\/([^/?#]+)/i);
  if (!m) return '';
  try {
    return decodeURIComponent(m[1]).toLowerCase().replace(/\/+$/, '');
  } catch (_) {
    return String(m[1]).toLowerCase().replace(/\/+$/, '');
  }
}

/**
 * Extrait le slug société depuis une URL LinkedIn.
 * @param {string|null|undefined} url
 * @returns {string} ex. sobrio-innov
 */
function extractCompanySlugFromLinkedIn(url) {
  const u = String(url || '');
  const m = u.match(/linkedin\.com\/company\/([^/?#]+)/i);
  if (!m) return '';
  try {
    return decodeURIComponent(m[1])
      .toLowerCase()
      .replace(/\/+$/, '')
      .trim();
  } catch (_) {
    return String(m[1]).toLowerCase().replace(/\/+$/, '').trim();
  }
}

/**
 * Slugs LinkedIn société présents sur l’item (search_candidates).
 * @param {Record<string, unknown>} m
 * @returns {string[]}
 */
function collectLinkedinCompanySlugsFromItem(m) {
  const out = [];
  const seen = new Set();
  function addFromUrl(u) {
    const s = extractCompanySlugFromLinkedIn(u);
    if (s && !seen.has(s)) {
      seen.add(s);
      out.push(s);
    }
  }
  const best = m.candidate_search_best_candidate;
  if (best && typeof best === 'object') {
    const o = /** @type {Record<string, unknown>} */ (best);
    addFromUrl(o.url || o.candidate_source_url);
  }
  const results = Array.isArray(m.candidate_search_results) ? m.candidate_search_results : [];
  for (const r of results) {
    if (!r || typeof r !== 'object') continue;
    const row = /** @type {Record<string, unknown>} */ (r);
    addFromUrl(row.url || row.candidate_source_url || row.candidate_website);
  }
  const seedPick = pickEnrichmentSeed(m);
  if (seedPick.seed_url) addFromUrl(seedPick.seed_url);
  return out;
}

function getPrimaryLinkedinCompanySlug(m) {
  const slugs = collectLinkedinCompanySlugsFromItem(m);
  return slugs[0] || '';
}

/** Bonus si la ligne SERP mentionne le nom employeur Malt (réduit toolkit-inc vs toolkit-app). */
function linkedinSlugRowEmployerBonus(row, maltFold) {
  if (!maltFold || !row || typeof row !== 'object') return 0;
  const ro = /** @type {Record<string, unknown>} */ (row);
  const blob = fold(
    String(ro.title || '') +
      ' ' +
      String(ro.content || ro.description || ro.snippet || ''),
  );
  return blob.includes(maltFold) ? 38 : 0;
}

/**
 * @param {string} slug
 * @param {string} empCompact normalizeName(marque)
 */
function slugEmployerAlignmentScore(slug, empCompact) {
  if (!empCompact || empCompact.length < 3) return 0;
  const s = slug.toLowerCase().replace(/-/g, '');
  if (s === empCompact) return 200;
  if (s.startsWith(empCompact) && s.length <= empCompact.length + 10) return 145;
  if (s.includes(empCompact)) return 96;
  const head = normalizeName((slug.split('-')[0] || '').replace(/\s+/g, ''));
  if (head === empCompact) return 78;
  return 0;
}

/** Préfère -app / -io quand la marque matche (startup produit) ; pénalise -inc / -corp homonymes. */
function maltLinkedinSlugSuffixBonus(slug, empCompact) {
  if (!empCompact || empCompact.length < 3) return 0;
  const compact = slug.toLowerCase().replace(/-/g, '');
  if (!compact.includes(empCompact)) return 0;
  const parts = slug.toLowerCase().split('-').filter(Boolean);
  if (parts.length < 2) return 0;
  const last = parts[parts.length - 1];
  if (last === 'app' || last === 'io' || last === 'ai') return 14;
  if (last === 'inc' || last === 'corp' || last === 'ltd' || last === 'hq') return -10;
  return 0;
}

/**
 * Slug société LinkedIn pour le merge / résolution site.
 * Sans Malt (employeur court) : même ordre qu’avant (item → scored → SearX).
 * Avec malt_experience_company_primary : tous les slugs /company/ collectés, meilleur alignement marque + ligne SERP + suffixe.
 * @param {Record<string, unknown>} item
 * @param {unknown[]} searxRows
 * @returns {string}
 */
function linkedinCompanySlugForEnrichMergeCtx(item, searxRows) {
  const maltCo = String(item.malt_experience_company_primary || '').trim();
  const empCompact = maltCo ? normalizeName(maltCo.replace(/\s+/g, '')) : '';
  const maltFold = maltCo.length >= 2 ? fold(maltCo) : '';

  if (!empCompact || empCompact.length < 3) {
    const fromItem = getPrimaryLinkedinCompanySlug(item);
    if (fromItem) return fromItem;
    const scored = Array.isArray(item.candidate_search_scored) ? item.candidate_search_scored : [];
    for (const r of scored) {
      if (!r || typeof r !== 'object') continue;
      const row = /** @type {Record<string, unknown>} */ (r);
      const u = String(row.url || row.candidate_source_url || row.candidate_website || '').trim();
      const slug = extractCompanySlugFromLinkedIn(u);
      if (slug) return slug;
    }
    const rows = Array.isArray(searxRows) ? searxRows : [];
    for (const r of rows) {
      if (!r || typeof r !== 'object') continue;
      const row = /** @type {Record<string, unknown>} */ (r);
      const u = String(row.url || '').trim();
      const slug = extractCompanySlugFromLinkedIn(u);
      if (slug) return slug;
    }
    return '';
  }

  /** @type {Map<string, { firstIdx: number, rowBonus: number }>} */
  const acc = new Map();
  let seq = 0;
  function note(slug, row) {
    const s = String(slug || '')
      .trim()
      .toLowerCase()
      .replace(/\/+$/, '');
    if (!s) return;
    const rb = linkedinSlugRowEmployerBonus(row, maltFold);
    const prev = acc.get(s);
    if (!prev) acc.set(s, { firstIdx: seq++, rowBonus: rb });
    else prev.rowBonus = Math.max(prev.rowBonus, rb);
  }

  for (const s of collectLinkedinCompanySlugsFromItem(item)) note(s, null);
  const scored = Array.isArray(item.candidate_search_scored) ? item.candidate_search_scored : [];
  for (const r of scored) {
    if (!r || typeof r !== 'object') continue;
    const row = /** @type {Record<string, unknown>} */ (r);
    const u = String(row.url || row.candidate_source_url || row.candidate_website || '').trim();
    note(extractCompanySlugFromLinkedIn(u), row);
  }
  const rows = Array.isArray(searxRows) ? searxRows : [];
  for (const r of rows) {
    if (!r || typeof r !== 'object') continue;
    const row = /** @type {Record<string, unknown>} */ (r);
    const u = String(row.url || '').trim();
    note(extractCompanySlugFromLinkedIn(u), row);
  }

  if (acc.size === 0) return '';

  let bestSlug = '';
  let bestScore = -1e9;
  for (const slug of acc.keys()) {
    const inf = /** @type {{ firstIdx: number, rowBonus: number }} */ (acc.get(slug));
    const total =
      slugEmployerAlignmentScore(slug, empCompact) +
      maltLinkedinSlugSuffixBonus(slug, empCompact) +
      inf.rowBonus +
      (500 - inf.firstIdx) * 1e-6;
    if (total > bestScore) {
      bestScore = total;
      bestSlug = slug;
    }
  }

  /** Graine mission (SOBRI'O, …) : si le 1er slug LI de l’item colle à la marche et Malt pointe ailleurs (club, autre job), garder l’item — évite vannes-… qui casse sobrio-innov.com. */
  const itemPrimary = getPrimaryLinkedinCompanySlug(item);
  if (itemPrimary && bestSlug && itemPrimary !== bestSlug) {
    const seedPick = pickEnrichmentSeed(item);
    const seedRaw = String(seedPick.seed_name || '').trim();
    const seedBrand = seedRaw ? normalizeName(normalizeBrand(seedRaw)) : '';
    if (seedBrand.length >= 3) {
      const itemSeedSc = slugEmployerAlignmentScore(itemPrimary, seedBrand);
      const maltSlugSc = slugEmployerAlignmentScore(bestSlug, seedBrand);
      const itemMaltSc = empCompact.length >= 4 ? slugEmployerAlignmentScore(itemPrimary, empCompact) : 0;
      const bestMaltSc = empCompact.length >= 4 ? slugEmployerAlignmentScore(bestSlug, empCompact) : 0;
      if (itemSeedSc >= 96) {
        if (maltSlugSc < 50) return itemPrimary;
        if (maltSlugSc < 80 && bestMaltSc > itemMaltSc + 15) return itemPrimary;
      }
    }
  }

  return bestSlug;
}

/**
 * Requêtes « intent site » dérivées du slug LinkedIn (prioritaires sur le nom affiché seul).
 * @param {string} companyName — ignoré si vide ; sert de repli contextuel minimal
 * @param {string} linkedinSlug
 * @param {string} city
 * @param {Record<string, unknown>} item
 */
function buildStrongCompanyQueries(companyName, linkedinSlug, city, item) {
  const slug = String(linkedinSlug || '').trim().toLowerCase();
  const out = [];
  const seen = new Set();
  function add(q) {
    const t = String(q || '').trim();
    if (t.length < 2 || t.length > 220) return;
    const k = fold(t);
    if (seen.has(k)) return;
    seen.add(k);
    out.push(t);
  }
  if (!slug) return out;

  const slugSpace = slug.replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
  add(slug);
  add(slugSpace);
  add(slug + ' site');
  add(slugSpace + ' site');
  add(slug + ' site officiel');
  add(slug + ' entreprise');
  add(slugSpace + ' entreprise');

  const c = city ? normalizeQueryValue(city) : '';
  if (c.length >= 2) {
    add(slugSpace + ' ' + c);
    add(slug + ' ' + c);
  }

  const sectorWords = normalizeText(String(item.merged_sector_guess || ''))
    .split(/\s+/)
    .filter((w) => w.length >= 3);
  for (const w of sectorWords.slice(0, 4)) {
    add(slugSpace + ' ' + w);
  }
  const tech = Array.isArray(item.merged_tech_keywords) ? item.merged_tech_keywords : [];
  for (const tk of tech.slice(0, 3)) {
    const w = normalizeText(String(tk || ''))
      .split(/\s+/)
      .find((x) => x.length >= 2);
    if (w) add(slugSpace + ' ' + w);
  }

  if (companyName) {
    const nm = normalizeQueryValue(String(companyName));
    if (nm.length >= 2 && fold(nm) !== fold(slugSpace)) {
      add(nm + ' ' + slugSpace);
    }
  }

  return out;
}

/**
 * Boost si le domaine reflète le slug LinkedIn (ex. sobrio-innov.com ↔ sobrio-innov).
 */
function scoreDomainMatch(domain, slug) {
  const h = fold(String(domain || '').replace(/^www\./, ''));
  const s = fold(String(slug || '').replace(/\/+$/, ''));
  if (!h || !s || s.length < 2) return 0;
  const sCompact = s.replace(/-/g, '');
  const hNoDot = h.replace(/\./g, '');
  if (h.includes(s) || hNoDot.includes(sCompact)) return 50;
  const label = h.split('.')[0] || h;
  if (label.includes(s) || label.replace(/-/g, '') === sCompact) return 50;
  const parts = s.split(/[-\s]+/).filter((p) => p.length >= 3);
  if (parts.length >= 2 && parts.every((p) => label.includes(p))) return 45;

  /** Slug LinkedIn du type « toolkit-app » ↔ label « toolkit » sur toolkit.ac */
  const slugPieces = s.split(/[-_]+/).filter((p) => p.length > 0);
  if (slugPieces.length >= 2) {
    const suffix = slugPieces[slugPieces.length - 1] || '';
    if (/^(app|hq|io|ai|lab|dev|tech)$/i.test(suffix)) {
      const base = slugPieces.slice(0, -1).join('-');
      if (base.length >= 4) {
        const baseCompact = base.replace(/-/g, '');
        const lab = label.replace(/-/g, '');
        if (lab === baseCompact || lab === base) return 48;
      }
    }
  }

  return 0;
}

/**
 * Scoring explicite pour choisir le site officiel (OSINT) — petites pénalités ciblées, pas de blacklist énorme.
 * @param {{ url: string, title?: string, content?: string, _discRank?: number }} r
 * @param {Record<string, unknown>} ctx
 */
function officialWebsiteOsintScore(r, ctx) {
  const url = String(r.url || '');
  const host = hostFromUrl(url);
  if (!host) return -999;
  const h = host.toLowerCase();
  let s = 0;

  if (h.includes('gouv') || /(^|\.)mairie\./i.test(h)) s -= 40;
  if (/(^|[.-])actu([.-]|$)/i.test(h) || /(^|[.-])news([.-]|$)/i.test(h)) s -= 40;
  if (
    /ouest-france|lemonde|lefigaro|bfmtv|franceinfo|20minutes|lexpress|mediapart|humanite|liberation|letelegramme|latribune|leschos|tf1info/i.test(
      h,
    )
  )
    s -= 40;
  if (h.includes('banque') || /\.sg\.fr$/i.test(h) || /\.sg\.fr\./i.test(h) || h.endsWith('.sg.fr')) s -= 40;
  if (/amazon\.|ebay\.|etsy\.|fnac\.|cdiscount|leboncoin|indeed\.|manomano\.|welcometothejungle/i.test(h)) s -= 20;
  if (/zhihu\.com|baidu\.com|weibo\.|qq\.com|support\.google|stackoverflow\.com|reddit\.com|quora\.com/i.test(h)) s -= 60;

  const tld = h.split('.').pop() || '';
  if (tld === 'com' || tld === 'fr' || tld === 'io') s += 10;

  const rank = (r._discRank != null ? r._discRank : 99) + 1;
  if (rank <= 3) s += 15;
  else if (rank <= 5) s += 8;
  else if (rank <= 10) s += 4;

  const companyNorm = normalizeName(ctx.companyName || ctx.seedName || '');
  const hCompact = h.replace(/[^a-z0-9]/g, '');
  let nameBoost = 0;
  if (companyNorm.length >= 3) {
    if (hCompact.includes(companyNorm)) nameBoost = 40;
    else {
      const pref = companyNorm.slice(0, Math.min(6, companyNorm.length));
      if (pref.length >= 4 && hCompact.includes(pref)) nameBoost = 20;
      else {
        const nameParts = normalizeText(String(ctx.companyName || ctx.seedName || ''))
          .split(/\s+/)
          .map((x) => normalizeName(x))
          .filter((x) => x.length >= 3);
        for (const p of nameParts) {
          if (hCompact.includes(p)) {
            nameBoost = 20;
            break;
          }
        }
      }
    }
  }
  s += nameBoost;

  const liSlug = String(ctx.linkedinSlug || '').trim();
  if (liSlug && scoreDomainMatch(host, liSlug) >= 40) s += 45;

  const lensCo = String(ctx.lensCompanyNameGuess || '').trim();
  if (lensCo.length >= 3) {
    const lensCompact = normalizeName(lensCo.replace(/\s+/g, ''));
    const lensParts = normalizeText(lensCo)
      .split(/\s+/)
      .map((x) => normalizeName(x))
      .filter((x) => x.length >= 3);
    if (lensCompact.length >= 4 && hCompact.includes(lensCompact)) s += 52;
    else {
      let lp = 0;
      for (const p of lensParts) {
        if (p.length >= 3 && hCompact.includes(p)) lp = Math.max(lp, 34);
      }
      s += lp;
    }
    const firstLab = (h.split('.')[0] || '').replace(/[^a-z0-9]/gi, '');
    const popularFirst =
      /^(julie|marie|sophie|emma|camille|lea|chloe|sarah|laura|julien|thomas|nicolas|alexandre)$/i;
    if (popularFirst.test(firstLab) && lensParts.length >= 1) {
      let anyInHost = false;
      for (const p of lensParts) {
        if (p.length >= 4 && h.includes(p)) anyInHost = true;
      }
      const lensSlug = fold(lensCo).replace(/[^a-z0-9]/g, '');
      if (lensSlug.length >= 5 && h.replace(/[^a-z0-9]/g, '').includes(lensSlug)) anyInHost = true;
      if (!anyInHost) s -= 62;
    }
  }

  s += officialWebsitePathScoreAdjust(url);

  return s;
}

/** Bonus si le résultat arrive tôt dans le flux SearXNG (1 = premier URL unique). */
function computeRankBonus(rank) {
  const r = Math.max(1, Number(rank) || 99);
  if (r <= 1) return 25;
  if (r === 2) return 18;
  if (r === 3) return 12;
  if (r <= 5) return 8;
  if (r <= 10) return 4;
  return 0;
}

function normalizeBrandToken(value) {
  if (!value) return '';
  return String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * @param {string} seedName
 * @param {string} linkedinSlug
 * @returns {string[]}
 */
function buildBrandTokens(seedName, linkedinSlug) {
  const out = [];
  const seen = new Set();
  function add(tok) {
    if (tok && tok.length >= 3 && !seen.has(tok)) {
      seen.add(tok);
      out.push(tok);
    }
  }
  const slug = normalizeBrandToken(linkedinSlug);
  for (const token of slug.split(/\s+/)) add(token);
  const seed = normalizeBrandToken(seedName);
  for (const token of seed.split(/\s+/)) add(token);
  const compact = normalizeName(seedName || '');
  if (compact.length >= 3) add(compact);
  const slugCompact = normalizeName(String(linkedinSlug || '').replace(/-/g, ''));
  if (slugCompact.length >= 3 && slugCompact !== compact) add(slugCompact);
  return out;
}

function slugifyCompanyForLens(name) {
  return fold(String(name || ''))
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function sanitizeLensLinkedinUrl(raw) {
  let u = sanitizeUrlString(raw);
  if (!u) return '';
  u = u.split('?')[0].split('#')[0];
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u.replace(/^\/+/, '');
  return u;
}

/**
 * @param {Record<string, unknown>} item
 * @returns {{
 *   linkedinPersonUrl: string,
 *   linkedinTitle: string,
 *   companyNameGuess: string,
 *   brandTokensExtra: string[],
 *   confidence: 'none'|'low'|'medium'|'high',
 *   debug: Record<string, unknown>
 * }}
 */
function extractGoogleLensOsintHints(item) {
  const debug = { matches_considered: 0, best_score: null, best_title: null };
  const out = {
    linkedinPersonUrl: '',
    linkedinTitle: '',
    companyNameGuess: '',
    brandTokensExtra: [],
    confidence: /** @type {'none'|'low'|'medium'|'high'} */ ('none'),
    debug,
  };
  if (!item || item.serpapi_google_lens_ok !== true) return out;

  const fn = normalizeQueryValue(
    /** @type {{ merged_author_first_name?: string, author_first_name?: string }} */ (item).merged_author_first_name ||
      /** @type {{ author_first_name?: string }} */ (item).author_first_name ||
      '',
  );
  const li = String(
    /** @type {{ merged_author_last_initial?: string, author_last_initial?: string }} */ (item).merged_author_last_initial ||
      /** @type {{ author_last_initial?: string }} */ (item).author_last_initial ||
      '',
  )
    .trim()
    .charAt(0)
    .toUpperCase();

  const exact = Array.isArray(item.google_lens_exact_matches) ? item.google_lens_exact_matches : [];
  const visual = Array.isArray(item.google_lens_visual_matches) ? item.google_lens_visual_matches : [];
  const rows = exact.concat(visual);
  debug.matches_considered = rows.length;
  if (!rows.length) return out;

  function isDirectoryLens(title, link) {
    const f = fold(String(title || ''));
    const l = String(link || '');
    if (/linkedin\.com\/pub\/dir/i.test(l)) return true;
    return /\b\d+\+?\s*["']?[\w.]+\s*profiles?\b/i.test(f) || f.includes('profiles - linkedin');
  }

  function parseLensTitleForCompany(title) {
    const parts = String(title || '')
      .split(/\s*[–\-|]\s*/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (!parts.length) return { personGuess: '', companyGuess: '' };
    const ps = parts.slice();
    const lastFold = fold(ps[ps.length - 1]);
    if (lastFold === 'linkedin' || lastFold.startsWith('linkedin')) ps.pop();
    if (ps.length >= 2) {
      return { personGuess: ps[0], companyGuess: ps.slice(1).join(' - ') };
    }
    return { personGuess: ps[0] || '', companyGuess: '' };
  }

  function lensRowScore(row, idx) {
    const link = String(row.link || '').trim();
    if (!/linkedin\.com\/in\//i.test(link)) return -999;
    if (/linkedin\.com\/pub\/dir/i.test(link)) return -999;
    const title = String(row.title || '');
    if (isDirectoryLens(title, link)) return -500;
    let s = 0;
    const pos = Number(row.position) || idx + 1;
    s += Math.max(0, 22 - pos * 2);
    const blob = fold(title);
    const fnf = fold(fn);
    if (fnf.length >= 2 && blob.includes(fnf)) s += 44;
    if (li && /[a-z]/i.test(li)) {
      const re = new RegExp('\\b' + li.toLowerCase() + '\\b|\\b' + li.toLowerCase() + '\\.');
      if (re.test(blob)) s += 28;
    }
    const { companyGuess } = parseLensTitleForCompany(title);
    if (companyGuess && companyGuess.length > 2) s += 34;
    return s;
  }

  let best = null;
  let bestScore = -9999;
  for (let i = 0; i < rows.length; i++) {
    const sc = lensRowScore(rows[i], i);
    if (sc > bestScore) {
      bestScore = sc;
      best = rows[i];
    }
  }
  debug.best_score = bestScore;
  if (!best || bestScore < 5) return out;

  out.linkedinPersonUrl = sanitizeLensLinkedinUrl(String(best.link || ''));
  out.linkedinTitle = String(best.title || '');
  debug.best_title = out.linkedinTitle;
  const parsed = parseLensTitleForCompany(out.linkedinTitle);
  out.companyNameGuess = String(parsed.companyGuess || '').trim();
  if (out.companyNameGuess.length < 2) out.companyNameGuess = '';

  if (out.companyNameGuess) {
    const slug = slugifyCompanyForLens(out.companyNameGuess);
    out.brandTokensExtra = buildBrandTokens(out.companyNameGuess, slug);
    const compact = normalizeName(out.companyNameGuess.replace(/\s+/g, ''));
    if (compact.length >= 4 && out.brandTokensExtra.indexOf(compact) === -1) out.brandTokensExtra.push(compact);
  }

  if (bestScore >= 68) out.confidence = 'high';
  else if (bestScore >= 42) out.confidence = 'medium';
  else out.confidence = 'low';

  return out;
}

/**
 * Adéquation marque ↔ hostname (score simple, plafonné).
 * @param {string} hostname
 * @param {string[]} brandTokens
 */
function computeBrandDomainFit(hostname, brandTokens) {
  const hostRaw = String(hostname || '')
    .toLowerCase()
    .replace(/^www\./, '');
  if (!hostRaw || !brandTokens || !brandTokens.length) return 0;
  if (
    /\.gouv\.fr$/i.test(hostRaw) ||
    /(^|\.)mairie\./i.test(hostRaw) ||
    /zhihu\.|baidu\.|weibo\.|qq\.com|support\.google|stackoverflow\.|reddit\.|quora\./i.test(hostRaw)
  )
    return 0;

  const host = normalizeBrandToken(hostRaw.replace(/\./g, ' '));
  let score = 0;
  for (const token of brandTokens) {
    if (!token) continue;
    if (host.includes(token)) score += 20;
  }
  const first = brandTokens[0] || '';
  if (first && host.startsWith(first)) score += 20;
  return Math.min(100, score);
}

/**
 * @param {{ url: string, title?: string, content?: string }} result
 * @returns {'official_candidate'|'registry_candidate'|'linkedin_company_candidate'|'linkedin_person_candidate'|'news_candidate'|'institution_candidate'|'marketplace_or_other_brand_candidate'|'noise_candidate'}
 */
function classifySourceType(result) {
  const url = String(result.url || '');
  const u = url.toLowerCase();
  const host = hostFromUrl(url);
  const title = String(result.title || '');
  const content = String(result.content || '');

  if (isHardBlockedUrl(url)) return 'noise_candidate';
  if (isNoiseUrlForEnrichment(url) || isDisallowedOfficialWebsiteCandidate(url, title, content)) return 'noise_candidate';
  if (isLinkedinCompanyUrl(url)) return 'linkedin_company_candidate';
  if (isLinkedinPersonUrl(url)) return 'linkedin_person_candidate';
  if (isRegistryUrl(url)) return 'registry_candidate';

  if (/zhihu\.com|baidu\.com|weibo\.com|support\.google\.com|stackoverflow\.com|reddit\.com|quora\.com/i.test(host))
    return 'noise_candidate';

  if (/\.gouv\.fr$/i.test(host) || /(^|\.)mairie\./i.test(host) || /\.(education|interieur)\.gouv/i.test(host))
    return 'institution_candidate';

  if (isPlatformHost(host) && !/linkedin\.com/i.test(host)) return 'marketplace_or_other_brand_candidate';

  if (
    /^(www\.)?(lemonde|lefigaro|lexpress|latribune|leschos|bfmtv|franceinfo|tf1info|20minutes|liberation|humanite|mediapart|ouest-france|letelegramme)\./i.test(
      host,
    )
  )
    return 'news_candidate';
  if (
    /\.(rfi|francetv|radiofrance|numerama|nextinpact|journaldugeek)\./i.test(host) ||
    /\/(article|actualit|actus|presse)\b/i.test(u)
  )
    return 'news_candidate';

  if (
    /indeed\.|welcometothejungle|glassdoor|monster\.|apec\.|pole-emploi|francetravail|linkedin\.com\/jobs|talent\.|recrutement\./i.test(
      u,
    )
  )
    return 'marketplace_or_other_brand_candidate';
  if (/amazon\.|ebay\.|etsy\.|fnac\.|cdiscount|leboncoin|allocine|booking\.|tripadvisor|justeat|ubereats/i.test(host))
    return 'marketplace_or_other_brand_candidate';

  return 'official_candidate';
}

function isHardRejectedNoiseReason(reason) {
  return [
    'lexical_noise_domain',
    'translation_noise_domain',
    'dictionary_noise_domain',
    'generic_media_noise',
    'name_meaning_noise',
    'spam_or_adult_blocked',
  ].includes(String(reason || '').trim());
}

/**
 * @param {Record<string, unknown>|null|undefined} row
 */
function isHardRejectedNoiseCandidate(row) {
  if (!row) return false;
  const rr = row.rejected_reason ?? row.rejection_reason ?? row.candidate_rejected_reason;
  if (isHardRejectedNoiseReason(rr)) return true;
  const url = String(row.url || row.candidate_source_url || row.candidate_website || '').toLowerCase();
  const title = String(row.title || row.candidate_source_title || row.candidate_name || '').toLowerCase();
  if (url.startsWith('internal://')) return false;
  const noisyDomains = [
    'spanishdict',
    'wordhippo',
    'wiktionary',
    'cambridge.org/dictionary',
    'reverso',
    'collinsdictionary',
    'thefreedictionary',
    'freedictionary',
    'dle.rae.es',
    'rae.es',
    'dictionary.',
    'behindthename',
    'thinkbabynames',
    'ask-oracle.com/baby-name',
    'ask-oracle',
    'xhamster',
    'youtube.com',
    'youtu.be',
    'm.youtube.com',
    'deepl.com',
    'translate.google',
  ];
  if (noisyDomains.some((d) => url.includes(d))) return true;
  const noisyTitleTokens = [
    'dictionary',
    'diccionario',
    'translation',
    'translate',
    'meaning of',
    'what does',
    'wiktionary',
    'baby name',
    'name meaning',
    'significado',
    'definición',
    'definicion',
  ];
  if (noisyTitleTokens.some((t) => title.includes(t))) return true;
  return false;
}

// --- Fragment 02b — Malt : SearX découverte (presearch) + « Nom Ville Expériences » (presearch,brave), sans scrape HTML (Cloudflare). ---
// Après 02 (parseSearxHttpResponse, searxResultUrl). Voir docs/how_to_find_prospect_infos.md.

const DEFAULT_MALT_DISCOVERY_ENGINES = 'presearch';
const DEFAULT_MALT_EXPERIENCE_ENGINES = 'presearch,brave';

function maltDiscoveryEnginesFromEnv() {
  if (typeof process !== 'undefined' && process.env) {
    const e = String(process.env.SEARXNG_MALT_DISCOVERY_ENGINES || '').trim();
    if (e) return e;
  }
  return DEFAULT_MALT_DISCOVERY_ENGINES;
}

function maltExperienceEnginesFromEnv() {
  if (typeof process !== 'undefined' && process.env) {
    const e = String(process.env.SEARXNG_MALT_EXPERIENCE_ENGINES || '').trim();
    if (e) return e;
  }
  return DEFAULT_MALT_EXPERIENCE_ENGINES;
}

function extractMissionTitleMaltTokens(item) {
  const raw = String(item.title || item.title_normalized || '').trim();
  if (!raw) return [];
  const out = [];
  const parts = raw.split(/\s*[-–—]\s*/).map((p) => p.trim()).filter(Boolean);
  const tail = parts.length ? parts[parts.length - 1] : raw;
  const sluggy = tail.match(/[a-z0-9À-ÿ]+(?:-[a-z0-9À-ÿ]+)+/gi);
  if (sluggy) {
    for (const s of sluggy) {
      const t = s.trim();
      if (t.length >= 3 && t.length <= 40) out.push(t);
    }
  }
  const fb = fold(raw);
  if (/\bbtp\b/.test(fb)) out.push('btp');
  if (/\bconstruction\b/.test(fb)) out.push('construction');
  if (/\bchantier(s)?\b/.test(fb)) out.push('chantier');
  const seen = new Set();
  const uniq = [];
  for (const x of out) {
    const k = fold(x);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    uniq.push(x);
  }
  return uniq.slice(0, 4);
}

function buildMaltSearxDiscoveryQuery(item) {
  const fn = normalizeQueryValue(item.merged_author_first_name || item.author_first_name || '');
  const li = String(item.merged_author_last_initial || item.author_last_initial || '')
    .trim()
    .charAt(0);
  const cityRaw = String(item.city_name || item.city || '').trim();
  const city = cityRaw.replace(/\s*\([^)]*\)\s*$/, '').trim();
  if (fn.length < 2 || !city) return '';
  const id = li && /[a-z]/i.test(li) ? fn + ' ' + li + '.' : fn;
  const toks = extractMissionTitleMaltTokens(item);
  const tail = toks.length ? ' ' + toks.slice(0, 3).join(' ') : '';
  const q = ('malt ' + id + ' ' + city + tail).trim().replace(/\s+/g, ' ');
  return q.length >= 8 && q.length <= 220 ? q : '';
}

function maltProfileUrlsFromSearxResults(results) {
  const out = [];
  const seen = new Set();
  if (!Array.isArray(results)) return out;
  for (const r of results) {
    const ro = /** @type {Record<string, unknown>} */ (r);
    const u = searxResultUrl(ro);
    if (!u) continue;
    const low = u.toLowerCase();
    if (!/\/profile\//i.test(low)) continue;
    if (!/malt\.fr\/|malt\.com\//i.test(low)) continue;
    if (seen.has(u)) continue;
    seen.add(u);
    out.push(u);
  }
  return out.slice(0, 5);
}

/** Ex. « Antoine Altmayer, Developer Fullstack » → « Antoine Altmayer » */
function extractFullNameFromMaltSerpTitle(title) {
  const t = String(title || '').trim();
  if (!t) return '';
  const comma = t.indexOf(',');
  if (comma > 2 && comma < 90) {
    const name = t.slice(0, comma).trim();
    const parts = name.split(/\s+/).filter(Boolean);
    if (parts.length >= 2 && name.length >= 5 && name.length <= 80) return name;
  }
  return '';
}

function findBestMaltSerpRowForName(results) {
  if (!Array.isArray(results)) return null;
  for (const r of results) {
    const ro = /** @type {Record<string, unknown>} */ (r);
    const u = searxResultUrl(ro);
    if (!u) continue;
    if (!/\/profile\//i.test(u)) continue;
    if (!/malt\.fr\/|malt\.com\//i.test(u)) continue;
    const title = String(ro.title || ro.name || '').trim();
    const name = extractFullNameFromMaltSerpTitle(title);
    if (name) return { url: u, title, displayName: name };
  }
  return null;
}

function buildMaltExperienceSerpQuery(displayName, city) {
  const n = String(displayName || '').trim();
  const c = String(city || '')
    .trim()
    .replace(/\s*\([^)]*\)\s*$/, '');
  if (!n || !c) return '';
  const q = (n + ' ' + c + ' Expériences').trim().replace(/\s+/g, ' ');
  return q.length >= 10 && q.length <= 220 ? q : '';
}

/**
 * @param {unknown[]} results
 * @returns {{ company: string, activityArea: string, job: string, url?: string }[]}
 */
function parseExperienceCompaniesFromSerpResults(results) {
  const raw = [];
  if (!Array.isArray(results)) return raw;
  for (const r of results) {
    const ro = /** @type {Record<string, unknown>} */ (r);
    const u = searxResultUrl(ro);
    if (!u) continue;
    if (!/linkedin\.com\/in\//i.test(u)) continue;
    const title = String(ro.title || ro.name || '');
    const content = String(ro.content || ro.description || ro.snippet || '');
    const blob = title + ' ' + content;
    const mTitle = title.match(/\s*-\s*([^|]+?)\s*\|\s*LinkedIn/i);
    if (mTitle) {
      let co = mTitle[1].trim();
      co = co.replace(/\s*…\s*$/i, '').trim();
      if (co && fold(co) !== 'linkedin' && co.length >= 2 && co.length < 70) {
        raw.push({ company: co, activityArea: '', job: '', url: u });
      }
    }
    const mSnip = content.match(/(?:Expérience|Experience)\s*:\s*([^·•\n|]+)/i);
    if (mSnip) {
      let co = mSnip[1].trim().replace(/\s*…\s*$/i, '').trim();
      if (co && co.length >= 2 && co.length < 80 && !/^voir\s/i.test(co)) {
        raw.push({ company: co, activityArea: '', job: '', url: u });
      }
    }
  }
  const seen = new Set();
  const dedup = [];
  for (const row of raw) {
    const k = fold(row.company);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    dedup.push(row);
  }
  return dedup;
}

function pickPrimaryMaltExperienceFromSerp(rows, titleTokens) {
  if (!rows.length) return null;
  const tf = titleTokens.map((t) => fold(String(t || ''))).filter(Boolean);
  function score(r) {
    let s = 0;
    const b = fold(r.company);
    for (const t of tf) {
      if (t.length >= 2 && b.includes(t)) s += 5;
    }
    if (b.length <= 18) s += 1;
    return s;
  }
  let best = rows[0];
  let bestS = score(best);
  for (let i = 1; i < rows.length; i++) {
    const sc = score(rows[i]);
    if (sc > bestS) {
      best = rows[i];
      bestS = sc;
    }
  }
  return best;
}

function fallbackDisplayNameForExperienceQuery(item) {
  const d = normalizeQueryValue(
    item.author_display_name || item.merged_author_display_name || '',
  );
  if (d && d.length >= 5 && d.length <= 80) return d.replace(/\s+/g, ' ').trim();
  const fn = normalizeQueryValue(item.merged_author_first_name || item.author_first_name || '');
  const li = String(item.merged_author_last_initial || item.author_last_initial || '')
    .trim()
    .charAt(0);
  if (fn.length < 2) return '';
  return li && /[a-z]/i.test(li) ? fn + ' ' + li + '.' : fn;
}

/**
 * @param {import('n8n-workflow').IHttpRequestHelper} httpRequest
 * @param {Record<string, unknown>} item
 * @param {string} searxBaseUrl
 */
async function fetchMaltFreelanceSignals(httpRequest, item, searxBaseUrl) {
  const discoveryEngines = maltDiscoveryEnginesFromEnv();
  const experienceEngines = maltExperienceEnginesFromEnv();
  const titleToks = extractMissionTitleMaltTokens(item);
  const cityRaw = String(item.city_name || item.city || '').trim();
  const city = cityRaw.replace(/\s*\([^)]*\)\s*$/, '').trim();

  const base = {
    malt_discovery_query: null,
    malt_discovery_engines: discoveryEngines,
    malt_experience_query: null,
    malt_experience_engines: experienceEngines,
    malt_display_name_guess: null,
    malt_profile_url: null,
    malt_profile_http_status: null,
    malt_profile_ok: false,
    malt_experience_company_primary: null,
    malt_experience_linkedin_person_url: null,
    malt_experience_activity_primary: null,
    malt_experience_job_primary: null,
    malt_experiences_count: 0,
    malt_title_tokens_used: titleToks,
    malt_error: null,
  };

  const q = buildMaltSearxDiscoveryQuery(item);
  if (!q) {
    base.malt_error = 'skip_no_query';
    return base;
  }
  base.malt_discovery_query = q;

  let parsed1 = { results: [] };
  try {
    const res = await httpRequest({
      method: 'GET',
      url: buildSearxngRequestUrl(searxBaseUrl, q, discoveryEngines),
      json: true,
      timeout: 25000,
    });
    parsed1 = parseSearxHttpResponse(res);
    const urls = maltProfileUrlsFromSearxResults(parsed1.results || []);
    const frFirst = urls.find((u) => /malt\.fr\//i.test(u));
    base.malt_profile_url = frFirst || urls[0] || null;
  } catch (e) {
    base.malt_error = 'searx_discovery:' + String(/** @type {{ message?: string }} */ (e).message || e).slice(0, 180);
    return base;
  }

  const maltRow = findBestMaltSerpRowForName(parsed1.results || []);
  let displayName = maltRow ? maltRow.displayName : '';
  if (!displayName) displayName = fallbackDisplayNameForExperienceQuery(item);
  base.malt_display_name_guess = displayName || null;
  if (maltRow && maltRow.url) base.malt_profile_url = maltRow.url;

  const q2 = buildMaltExperienceSerpQuery(displayName, city);
  if (!q2) {
    base.malt_error = base.malt_profile_url ? 'skip_no_display_name_for_experience_query' : 'no_malt_profile_in_serp';
    return base;
  }
  base.malt_experience_query = q2;

  try {
    const res2 = await httpRequest({
      method: 'GET',
      url: buildSearxngRequestUrl(searxBaseUrl, q2, experienceEngines),
      json: true,
      timeout: 25000,
    });
    const parsed2 = parseSearxHttpResponse(res2);
    const rows = parseExperienceCompaniesFromSerpResults(parsed2.results || []);
    base.malt_experiences_count = rows.length;
    const primary = pickPrimaryMaltExperienceFromSerp(rows, titleToks) || rows[0];
    if (primary && primary.company) {
      base.malt_experience_company_primary = primary.company;
      if (primary.url) base.malt_experience_linkedin_person_url = primary.url;
      base.malt_profile_ok = true;
    } else {
      base.malt_error = base.malt_profile_url ? 'no_company_in_experience_serp' : 'no_malt_profile_in_serp';
    }
  } catch (e) {
    base.malt_error =
      'searx_experience:' + String(/** @type {{ message?: string }} */ (e).message || e).slice(0, 180);
  }

  return base;
}

// --- Fragment 03/07 — Graine d’enrichissement, construction requêtes Searx, plans contact / gap / intent ---

function pickEnrichmentSeed(m) {
  const base = (name, type, url, kind) => ({
    seed_type: type,
    seed_name: name ? String(name).slice(0, 120) : null,
    seed_url: url || null,
    seed_entity_kind: kind,
  });
  const best = m.candidate_search_best_candidate;
  const bestObj = best && typeof best === 'object' ? /** @type {Record<string, unknown>} */ (best) : null;
  if (bestObj && !isHardRejectedNoiseCandidate(bestObj)) {
    const rawTitle = bestObj.title != null ? String(bestObj.title) : '';
    let seedName = rawTitle ? rawTitle.split(/[|\-–]/)[0].trim().slice(0, 120) : null;
    if (!seedName && bestObj.candidate_name != null) seedName = String(bestObj.candidate_name).slice(0, 120);
    const rawU = bestObj.url || bestObj.candidate_source_url;
    const urlStr = rawU != null ? String(rawU) : '';
    if (urlStr.startsWith('internal://')) {
      return base(seedName, 'best_candidate', null, 'company');
    }
    return base(seedName, 'best_candidate', rawU != null ? String(rawU) : null, 'company');
  }
  const fb = m.candidate_company_only_fallback;
  if (fb && typeof fb === 'object') {
    const fr = /** @type {Record<string, unknown>} */ (fb);
    const nm =
      fr.candidate_name != null
        ? String(fr.candidate_name).trim()
        : fr.name != null
          ? String(fr.name).trim()
          : '';
    if (nm) {
      return base(nm, 'company_only_fallback', null, 'company');
    }
  }
  const companies = Array.isArray(m.merged_company_name_candidates) ? m.merged_company_name_candidates : [];
  if (companies.length > 0 && companies[0] != null) {
    return base(String(companies[0]), 'merged_company_name_candidates', null, 'company');
  }
  const projects = (m.merged_project_name_candidates || []).filter(Boolean);
  if (projects.length > 0) {
    return base(String(projects[0]), 'merged_project_name_candidates', null, 'project');
  }
  const fn = normalizeQueryValue(m.merged_author_first_name || m.author_first_name || '');
  const li = String(m.merged_author_last_initial || m.author_last_initial || '')
    .trim()
    .charAt(0)
    .toUpperCase();
  if (fn.length >= 2) {
    const label = li && /[a-z]/i.test(li) ? fn + ' ' + li + '.' : fn;
    return base(label, 'author_identity', null, 'person');
  }
  const results = Array.isArray(m.candidate_search_results) ? m.candidate_search_results : [];
  const internal = results.find(
    (r) => r && /** @type {Record<string, unknown>} */ (r).candidate_type === 'internal_company_inferred',
  );
  if (internal) {
    const ir = /** @type {Record<string, unknown>} */ (internal);
    return base(
      ir.candidate_name != null ? String(ir.candidate_name) : null,
      'internal_company_inferred',
      null,
      'company',
    );
  }
  return { seed_type: 'none', seed_name: null, seed_url: null, seed_entity_kind: 'fallback' };
}

function pickUrlFromBestAndResults(m) {
  const results = Array.isArray(m.candidate_search_results) ? m.candidate_search_results : [];
  let top = results[0];
  if (
    top &&
    isHardRejectedNoiseCandidate({
      candidate_source_url: top.candidate_source_url,
      candidate_website: top.candidate_website,
      title: top.candidate_source_title,
      candidate_source_title: top.candidate_source_title,
      candidate_name: top.candidate_name,
      candidate_rejected_reason: top.candidate_rejected_reason,
    })
  ) {
    top = null;
  }
  const best = m.candidate_search_best_candidate;
  const bestNoise = !!(best && isHardRejectedNoiseCandidate(/** @type {Record<string, unknown>} */ (best)));
  const fb = m.candidate_company_only_fallback;
  const u1 = top && (top.candidate_source_url || top.candidate_website);
  const u2 = !bestNoise && best && (best.url || best.candidate_source_url);
  const uFb = fb && String(fb.plausible_url || '').trim();
  const pick = String(u1 || u2 || uFb || '')
    .trim()
    .replace(/^https?:\/\/$/i, '');
  if (!pick || !/^https?:\/\//i.test(pick) || pick.toLowerCase().startsWith('internal://')) return '';
  if (isRegistryUrl(pick) || isNoiseUrlForEnrichment(pick) || isDisallowedOfficialWebsiteCandidate(pick, '', ''))
    return '';
  return pick;
}

function primaryLeadName(m) {
  const s = pickEnrichmentSeed(m);
  return s.seed_name ? String(s.seed_name) : '';
}

function leadScoreSource(m) {
  const results = Array.isArray(m.candidate_search_results) ? m.candidate_search_results : [];
  const top = results[0];
  return String((top && top.candidate_score_source) || '').trim() || 'unknown';
}

/**
 * @param {{ seed_type: string, seed_name: string|null, seed_url: string|null, seed_entity_kind: string }} seed
 * @param {Record<string, unknown>} m
 * @returns {{ queries: string[], debug: Record<string, unknown> }}
 */
function buildEnrichmentQueries(seed, m) {
  const debug = {
    strategy: seed.seed_entity_kind || 'company',
    reasons: [],
    enrichment_seed: seed,
    linkedin_slug_extracted: null,
    strong_queries_generated: [],
    strong_queries_used: [],
  };
  const missionType = String(m.classified_mission_type || '');
  const cityRaw = String(m.city_name || m.city || '').trim();
  const city = cityRaw.replace(/\s*\([^)]*\)\s*$/, '').trim();
  const fn = normalizeQueryValue(m.merged_author_first_name || m.author_first_name || '');
  const li = String(m.merged_author_last_initial || m.author_last_initial || '')
    .trim()
    .charAt(0)
    .toUpperCase();
  const urlKnown = pickUrlFromBestAndResults(m);
  const host = urlKnown ? hostFromUrl(urlKnown) : '';
  const seedNameRaw = seed.seed_name ? normalizeQueryValue(String(seed.seed_name)) : '';
  const quotedSeed = seedNameRaw ? quoteTerm(seedNameRaw) : '';
  const companies = (m.merged_company_name_candidates || []).filter(Boolean);
  const co = quotedSeed || (companies[0] ? quoteTerm(normalizeQueryValue(String(companies[0]))) : '');
  const sectorTok = normalizeText(String(m.merged_sector_guess || '')).split(/\s+/).find((w) => w.length > 2) || '';

  const qset = new Set();
  const queries = [];

  function pushQ(q, reason) {
    const t = String(q || '').trim();
    if (t.length < 4 || t.length > 220) return;
    const k = fold(t);
    if (qset.has(k)) return;
    qset.add(k);
    queries.push(t);
    debug.reasons.push(reason);
  }

  function finalizeQueryDebug() {
    const strongFold = new Set((debug.strong_queries_generated || []).map((s) => fold(String(s))));
    debug.strong_queries_used = queries.filter((q) => strongFold.has(fold(q)));
  }

  function pushStrongFromSlug(nameForStrong, slug, strategyTag) {
    const list = buildStrongCompanyQueries(nameForStrong || '', slug, city, m);
    if (!list.length) return;
    debug.strong_queries_generated = debug.strong_queries_generated.concat(list);
    for (const sq of list) {
      pushQ(sq, strategyTag);
    }
  }

  const lensHints = extractGoogleLensOsintHints(m);
  debug.google_lens_osint_hints = {
    confidence: lensHints.confidence,
    companyNameGuess: lensHints.companyNameGuess || null,
    linkedinPersonUrl: lensHints.linkedinPersonUrl ? true : false,
  };
  if (lensHints.companyNameGuess) {
    const cq = quoteTerm(lensHints.companyNameGuess);
    if (cq) {
      pushQ(cq + ' site officiel', 'lens:company_website');
      pushQ(cq + ' contact email', 'lens:company_contact');
      pushQ('site:linkedin.com/company ' + cq, 'lens:linkedin_company');
      if (city) pushQ(cq + ' ' + quoteTerm(city), 'lens:company+city');
      else pushQ(cq + ' france', 'lens:company+fr');
    }
  }
  if (lensHints.linkedinPersonUrl) {
    const mVanity = String(lensHints.linkedinPersonUrl).match(/linkedin\.com\/in\/([^/?#]+)/i);
    if (mVanity) {
      try {
        pushQ('site:linkedin.com/in ' + decodeURIComponent(mVanity[1]), 'lens:linkedin_vanity');
      } catch (_) {
        pushQ('site:linkedin.com/in ' + mVanity[1], 'lens:linkedin_vanity');
      }
    }
  }

  debug.lbf_freelance_profile_hint = {
    slug: m.lbf_freelance_profile_slug || null,
    url: m.lbf_freelance_profile_url || null,
    ok: !!m.lbf_freelance_profile_ok,
    instagram_count: Array.isArray(m.lbf_freelance_instagram_handles)
      ? m.lbf_freelance_instagram_handles.length
      : 0,
    websites_count: Array.isArray(m.lbf_freelance_website_candidates)
      ? m.lbf_freelance_website_candidates.length
      : 0,
  };
  const lbfSites = Array.isArray(m.lbf_freelance_website_candidates) ? m.lbf_freelance_website_candidates : [];
  for (const rawU of lbfSites.slice(0, 3)) {
    const h = hostFromUrl(String(rawU || ''));
    if (!h || isPlatformHost(h)) continue;
    const dom = h.replace(/^www\./i, '');
    pushQ('site:' + dom + ' contact', 'lbf:site_contact');
    pushQ('site:' + dom + ' email', 'lbf:site_email');
    pushQ('site:' + dom + ' téléphone', 'lbf:site_phone');
  }
  const lbfIg = Array.isArray(m.lbf_freelance_instagram_handles) ? m.lbf_freelance_instagram_handles : [];
  for (const ig of lbfIg.slice(0, 3)) {
    const q = quoteTerm(String(ig || '').replace(/^@/, ''));
    if (q) pushQ(q + ' instagram', 'lbf:instagram');
  }

  debug.malt_freelance_hint = {
    ok: !!m.malt_profile_ok,
    profile_url: m.malt_profile_url || null,
    company: m.malt_experience_company_primary || null,
    activity: m.malt_experience_activity_primary || null,
    discovery_query: m.malt_discovery_query || null,
    experience_query: m.malt_experience_query || null,
    display_name_guess: m.malt_display_name_guess || null,
  };
  const maltCoRaw = String(m.malt_experience_company_primary || '').trim();
  if (maltCoRaw) {
    const mc = quoteTerm(maltCoRaw);
    if (mc) {
      if (city) {
        pushQ(mc + ' ' + quoteTerm(city), 'malt:company+city');
        pushQ(mc + ' ' + quoteTerm(city) + ' site officiel', 'malt:company+city_web');
      }
      pushQ(mc + ' site officiel', 'malt:company_website');
      pushQ('site:linkedin.com/company ' + mc, 'malt:linkedin_company');
      pushQ(mc + ' linkedin', 'malt:linkedin_broad');
      const act = String(m.malt_experience_activity_primary || '');
      if (act && /btp|construction|chantier/i.test(act)) {
        pushQ(mc + ' btp', 'malt:company+btp');
        pushQ(mc + ' construction', 'malt:company+construction');
      }
      const slugCompact = maltCoRaw.replace(/\s+/g, '');
      if (slugCompact.length <= 14 && /^[A-Za-z0-9][A-Za-z0-9-]*$/.test(slugCompact)) {
        const slug = slugCompact.toLowerCase();
        pushQ(slug + '.ac linkedin', 'malt:domain_ac_linkedin');
        pushQ('site:' + slug + '.ac contact', 'malt:site_ac_contact');
        pushQ('site:' + slug + '.ac email', 'malt:site_ac_email');
      }
    }
  }

  const linkedinSlugEarly = getPrimaryLinkedinCompanySlug(m);
  debug.linkedin_slug_extracted = linkedinSlugEarly || null;

  if (seed.seed_entity_kind === 'person' || (!quotedSeed && fn.length >= 2 && missionType === 'indie_project')) {
    debug.strategy = 'person_led';
    if (linkedinSlugEarly) {
      pushStrongFromSlug(seedNameRaw, linkedinSlugEarly, 'strong:slug+person_context');
    }
    const idPart = li && /[a-z]/i.test(li) ? quoteTerm(fn + ' ' + li + '.') : quoteTerm(fn);
    const loc = city ? quoteTerm(city) : '';
    if (idPart && loc) pushQ(`${idPart} ${loc}`, 'person + city');
    if (idPart) pushQ(`site:linkedin.com/in ${idPart}`, 'linkedin in');
    if (sectorTok && idPart) pushQ(`${idPart} ${sectorTok}`, 'person + sector');
    if (queries.length < 4 && idPart && quotedSeed) pushQ(`${idPart} ${quotedSeed}`, 'person + seed');
    finalizeQueryDebug();
    return { queries: queries.slice(0, MAX_ENRICH_QUERIES), debug };
  }

  if (seed.seed_entity_kind === 'project' || missionType === 'indie_project') {
    debug.strategy = 'project_startup';
    if (linkedinSlugEarly) {
      pushStrongFromSlug(seedNameRaw || '', linkedinSlugEarly, 'strong:slug+project');
    }
    if (quotedSeed) {
      if (city) pushQ(`${quotedSeed} ${quoteTerm(city)}`, 'project + city');
      pushQ(`${quotedSeed} contact`, 'project contact');
      pushQ(`${quotedSeed} email`, 'project email');
      pushQ(`${quotedSeed} linkedin`, 'project linkedin');
    }
    if (fn.length >= 2 && quotedSeed) {
      const ini = li && /[a-z]/i.test(li) ? quoteTerm(fn + ' ' + li + '.') : quoteTerm(fn);
      pushQ(`${ini} ${quotedSeed}`, 'author + project');
    }
    if (!queries.length && quotedSeed) pushQ(`${quotedSeed} site`, 'project site');
    finalizeQueryDebug();
    return { queries: queries.slice(0, MAX_ENRICH_QUERIES), debug };
  }

  debug.strategy = 'company_or_fallback';
  if (linkedinSlugEarly) {
    const nm = seedNameRaw || (companies[0] ? String(companies[0]) : '');
    const sqOnly = buildStrongCompanyQueries(nm, linkedinSlugEarly, city, m);
    debug.strong_queries_generated = sqOnly.slice();
    for (const sq of sqOnly) {
      pushQ(sq, 'strong:linkedin_slug');
    }
  }

  if (host && !isPlatformHost(host) && !isRegistryUrl('https://' + host)) {
    pushQ(`site:${host} contact`, 'known host contact');
    if (co) pushQ(`${co} contact`, 'seed + contact');
  }
  if (co) {
    pushQ(`${co} site officiel`, 'site officiel');
    if (city) pushQ(`${co} ${quoteTerm(city)}`, 'seed + city');
    if (sectorTok) pushQ(`${co} ${sectorTok}`, 'seed + sector');
    pushQ(`${co} email`, 'seed email');
    pushQ(`${co} téléphone`, 'seed téléphone');
    pushQ(`site:linkedin.com/company ${co}`, 'linkedin company');
  }
  if (fn.length >= 2 && co) {
    const ini = li && /[a-z]/i.test(li) ? quoteTerm(fn + ' ' + li + '.') : quoteTerm(fn);
    pushQ(`${ini} ${co}`, 'author + company');
    pushQ(`site:linkedin.com/in ${quoteTerm(fn)} ${co}`, 'linkedin in + company');
  }
  if (!queries.length && co) pushQ(`${co} france`, 'fallback france');

  finalizeQueryDebug();
  return { queries: queries.slice(0, MAX_ENRICH_QUERIES), debug };
}

/**
 * Phase B : requêtes SearXNG sur le domaine officiel (+ nom seed), toujours remplies si `officialDomain` connu.
 * @param {string} officialDomain hostname sans schéma
 * @param {string|null|undefined} seedName
 */
function buildContactDiscoveryQueries(officialDomain, seedName) {
  const dom = String(officialDomain || '')
    .trim()
    .toLowerCase()
    .replace(/^www\./, '');
  const debug = { host: dom || null, reasons: ['buildContactDiscoveryQueries:v14'] };
  if (!dom) return { queries: [], debug };

  const sn = seedName ? normalizeQueryValue(String(seedName)) : '';
  const rawList = [
    `site:${dom} contact`,
    `site:${dom} email`,
    `site:${dom} téléphone`,
    `site:${dom} "06"`,
    `site:${dom} "07"`,
    `site:${dom} "02"`,
    `site:${dom} "09"`,
  ];
  if (sn) {
    rawList.push(`${sn} contact`, `${sn} email`, `${sn} téléphone`);
  }
  const queries = [...new Set(rawList.map((q) => String(q).trim()).filter((q) => q.length >= 4 && q.length <= 220))].slice(
    0,
    MAX_CONTACT_DISCOVERY_QUERIES,
  );
  return { queries, debug };
}

/**
 * Requêtes SearXNG supplémentaires si email/téléphone encore manquants (évite doublons avec `already`).
 */
function buildContactGapFillQueries(companyName, city, officialHost, already) {
  const host =
    String(officialHost || '')
      .trim()
      .toLowerCase()
      .replace(/^www\./, '') || '';
  const set = new Set((already || []).map((q) => fold(String(q))));
  const out = [];
  const reasons = [];
  const cn = companyName ? normalizeQueryValue(String(companyName)) : '';
  const qc = cn ? quoteTerm(cn) : '';
  const cityQ = city ? quoteTerm(normalizeQueryValue(String(city))) : '';

  function push(q, reason) {
    const t = String(q || '').trim();
    if (t.length < 4 || t.length > 220) return;
    const k = fold(t);
    if (set.has(k)) return;
    set.add(k);
    out.push(t);
    reasons.push(reason);
  }

  if (qc) {
    push(qc + ' email', 'gap name+email');
    push(qc + ' contact', 'gap name+contact');
    push(qc + ' téléphone', 'gap name+tel');
    push(qc + ' "06"', 'gap name+06');
    push(qc + ' "07"', 'gap name+07');
  }
  if (host) {
    push('site:' + host + ' contact', 'gap site contact');
    push('site:' + host + ' email', 'gap site email');
  }
  if (qc && cityQ) {
    push(qc + ' ' + cityQ + ' contact', 'gap name city contact');
  }

  return { queries: out.slice(0, MAX_CONTACT_GAP_FILL_QUERIES), debug: { reasons } };
}

/**
 * Intent contact post-search (slug espacé, nom, site:) — sans modifier le query builder search_candidates.
 * @param {string} seedName
 * @param {string} linkedinSlug
 * @param {string} officialDomain
 * @param {string[]} alreadyUsed
 */
function buildPostSearchContactIntentQueries(seedName, linkedinSlug, officialDomain, alreadyUsed) {
  const set = new Set((alreadyUsed || []).map((q) => fold(String(q))));
  const out = [];
  function add(q) {
    const t = String(q || '').trim();
    if (t.length < 4 || t.length > 220) return;
    const k = fold(t);
    if (set.has(k)) return;
    set.add(k);
    out.push(t);
  }
  const slug = String(linkedinSlug || '').trim();
  const slugSpaced = slug.replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
  const sn = seedName ? normalizeQueryValue(String(seedName)) : '';
  const dom = String(officialDomain || '')
    .trim()
    .toLowerCase()
    .replace(/^www\./, '');
  if (slugSpaced.length >= 3) {
    add(slugSpaced + ' contact');
    add(slugSpaced + ' email');
    add(slugSpaced + ' téléphone');
  }
  if (sn) {
    const qn = quoteTerm(sn);
    if (qn) {
      add(qn + ' contact');
      add(qn + ' email');
      add(qn + ' téléphone');
    }
  }
  if (dom) {
    add('site:' + dom + ' contact');
    add('site:' + dom + ' email');
    add('site:' + dom + ' téléphone');
  }
  return out.slice(0, MAX_POST_SEARCH_CONTACT_INTENT_QUERIES);
}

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

// --- Fragment 05/07 — Classification contacts, fusion découverte, mergeEnrichmentSignals (phase A) ---

function extractContactsFromResultRow(r) {
  const u = String(r.url || '');
  const blob = String(r.title || '') + ' ' + String(r.content || '') + ' ' + u;
  return {
    emails: extractEmailsFromText(blob),
    phones: extractPhonesFromText(blob),
  };
}

const FREEMAIL_RE =
  /^(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|icloud|proton|protonmail|laposte|orange|wanadoo|free\.fr)\./i;

/**
 * @param {string} value
 * @param {'email'|'phone'} kind
 * @param {string} sourceUrl
 * @param {string} officialDomain
 * @param {Record<string, unknown>} [noiseCtx]
 * @returns {'verified'|'unverified'|'discarded'}
 */
function classifyEmailForEnrichment(email, officialDomain, sourceUrl) {
  const od = String(officialDomain || '')
    .toLowerCase()
    .trim()
    .replace(/^www\./, '');
  const emailDomain = String(email.split('@')[1] || '')
    .toLowerCase()
    .trim();
  const sourceDomain = hostFromUrl(sourceUrl || '');

  if (FREEMAIL_RE.test(emailDomain)) return od ? 'discarded' : 'unverified';
  if (od && emailDomain && hostMatchesOfficialDomain(emailDomain, od)) return 'verified';
  // Un email trouvé sur le site officiel n'est pas forcément "officiel" si son domaine ne matche pas.
  // Ex: pages partenaires, mentions presse, annuaires → éviter faux positifs "verified" cross-domain.
  if (od && sourceDomain && hostMatchesOfficialDomain(sourceDomain, od)) return 'unverified';
  if (od && emailDomain && !hostMatchesOfficialDomain(emailDomain, od)) return 'discarded';
  return 'unverified';
}

function classifyPhoneForEnrichment(_phone, officialDomain, sourceUrl) {
  const od = String(officialDomain || '')
    .toLowerCase()
    .trim()
    .replace(/^www\./, '');
  const sourceDomain = hostFromUrl(sourceUrl || '');
  if (od && sourceDomain && hostMatchesOfficialDomain(sourceDomain, od)) return 'verified';
  return 'unverified';
}

function classifyContactCandidate(value, kind, sourceUrl, officialDomain, noiseCtx) {
  const od = String(officialDomain || '').toLowerCase().trim();
  const src = String(sourceUrl || '');
  if (bestEnrichmentSourceRejectedAsNoise({ url: src, title: '', content: '' }, noiseCtx)) return 'discarded';
  const st = classifySourceType({ url: src, title: '', content: '' });
  if (st === 'noise_candidate') return 'discarded';

  if (kind === 'email') {
    return classifyEmailForEnrichment(value, od, src);
  }
  if (kind === 'phone') {
    return classifyPhoneForEnrichment(value, od, src);
  }
  return 'unverified';
}

function computeOfficialFinalScoreRow(r, seedName, ctx, brandTokens) {
  const rank = (r._discRank != null ? r._discRank : 99) + 1;
  const host = hostFromUrl(r.url);
  const liSlug = String(ctx.linkedinSlug || '').trim();
  const brandFit = computeBrandDomainFit(host, brandTokens || []);
  const titleM = seedName && isNameMatch(seedName, r.title) ? 12 : 0;
  const snipM = seedName && isNameMatch(seedName, r.content) ? 8 : 0;
  const cityM =
    ctx.missionCityNorm && normalizeText(String(r.title || '') + ' ' + String(r.content || '')).includes(String(ctx.missionCityNorm))
      ? 3
      : 0;
  const rb = computeRankBonus(rank);
  const dm = scoreDomainMatch(host, liSlug);
  let slugInSnippet = 0;
  if (liSlug) {
    const blob = fold(String(r.title || '') + ' ' + String(r.content || ''));
    if (blob.includes(fold(liSlug)) || blob.includes(fold(liSlug.replace(/-/g, ' ')))) slugInSnippet = 14;
  }
  const pathAdj = officialWebsitePathScoreAdjust(r.url);
  return brandFit + titleM + snipM + cityM + rb + dm + slugInSnippet + pathAdj;
}

function scoreRegistryCandidate(r, seedName, ctx, noiseCtx) {
  const nc = noiseCtx !== undefined && noiseCtx !== null ? noiseCtx : ctx;
  if (!isRegistryUrl(r.url)) return -100;
  if (bestEnrichmentSourceRejectedAsNoise(r, nc)) return -100;
  let s = 8;
  const blob = String(r.title || '') + ' ' + String(r.content || '');
  if (seedName && isNameMatch(seedName, blob)) s += 6;
  if (ctx.missionCityNorm && normalizeText(blob).includes(String(ctx.missionCityNorm))) s += 2;
  return s;
}

function scoreLinkedinCandidate(r, seedName, ctx, kind, noiseCtx) {
  const nc = noiseCtx !== undefined && noiseCtx !== null ? noiseCtx : ctx;
  if (kind === 'company' && !isLinkedinCompanyUrl(r.url)) return -100;
  if (kind === 'person' && !isLinkedinPersonUrl(r.url)) return -100;
  if (bestEnrichmentSourceRejectedAsNoise(r, nc)) return -100;
  let s = 6;
  const blob = String(r.title || '') + ' ' + String(r.content || '');
  if (seedName && isNameMatch(seedName, blob)) s += 5;
  if (ctx.missionCityNorm && normalizeText(blob).includes(String(ctx.missionCityNorm))) s += 2;
  const lensU = String(/** @type {{ lensLinkedinPersonUrl?: string }} */ (ctx).lensLinkedinPersonUrl || '').trim();
  if (kind === 'person' && lensU) {
    const a = normalizeLinkedinPersonPath(r.url);
    const b = normalizeLinkedinPersonPath(lensU);
    if (a && b && a === b) s += 95;
  }
  return s;
}

function isLikelyContactPageOnOfficial(r, officialDomain) {
  if (!officialDomain) return false;
  const h = hostFromUrl(r.url);
  if (!hostMatchesOfficialDomain(h, officialDomain)) return false;
  return isLikelyContactPage(r);
}

/**
 * Phase B : ajoute emails / téléphones depuis des résultats SearXNG ciblés domaine.
 * @param {Record<string, unknown>} [noiseCtx]
 */
function mergeContactDiscoveryResults(merged, contactRows, officialDomain, noiseCtx) {
  const od = String(officialDomain || '').toLowerCase().trim();
  const verified = merged.public_contacts_verified;
  const unverified = merged.public_contacts_unverified;
  const discarded = merged.discarded_contacts;

  function pushUnique(arr, v) {
    if (!v || arr.indexOf(v) !== -1) return;
    arr.push(v);
  }

  for (const r of contactRows) {
    const url = sanitizeUrlString(r.url || '');
    if (!url || !/^https?:\/\//i.test(url)) continue;
    if (isHardBlockedUrl(url)) continue;
    const { emails, phones } = extractContactsFromResultRow(r);
    for (const em of emails) {
      const tier = classifyContactCandidate(em, 'email', url, od, noiseCtx);
      if (tier === 'verified') pushUnique(verified.emails, em);
      else if (tier === 'unverified') pushUnique(unverified.emails, em);
      else pushUnique(discarded.emails, em);
    }
    for (const ph of phones) {
      const tier = classifyContactCandidate(ph, 'phone', url, od, noiseCtx);
      if (tier === 'verified') pushUnique(verified.phones, ph);
      else if (tier === 'unverified') pushUnique(unverified.phones, ph);
      else pushUnique(discarded.phones, ph);
    }
    if (od && hostMatchesOfficialDomain(hostFromUrl(url), od) && isLikelyContactPage(r) && !merged.contact_page_url) {
      merged.contact_page_url = url;
    }
  }

  unverified.emails = unverified.emails.filter((e) => verified.emails.indexOf(e) === -1);
  unverified.phones = unverified.phones.filter((p) => verified.phones.indexOf(p) === -1);

  merged.email_public = verified.emails[0] || null;
  merged.phone_public = verified.phones[0] || null;

  merged.public_contacts = [];
  if (merged.email_public) {
    merged.public_contacts.push({
      type: 'email',
      value: merged.email_public,
      source: 'verified',
      confidence: 'high',
    });
  }
  if (merged.phone_public) {
    merged.public_contacts.push({
      type: 'phone',
      value: merged.phone_public,
      source: 'verified',
      confidence: 'high',
    });
  }
}

/**
 * Fusion SearXNG phase A : typage des sources ; seuls `official_candidate` peuvent devenir official_website.
 * @param {Array<{url:string,title:string,content:string}>} rawRows
 * @param {Record<string, unknown>} ctx
 */
function mergeEnrichmentSignals(rawRows, ctx) {
  const seedName = String(ctx.seedName || ctx.companyName || '').trim();
  const candidateName = String(ctx.companyName || '').trim();
  const seen = new Set();
  const rows = [];
  let discRank = 0;

  for (const r of rawRows) {
    const url = sanitizeUrlString(r.url || '');
    if (!url || !/^https?:\/\//i.test(url)) continue;
    if (isHardBlockedUrl(url)) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    const row = {
      url,
      title: String(r.title || ''),
      content: String(r.content || r.description || r.snippet || ''),
      _discRank: discRank++,
    };
    row._stype = classifySourceType(row);
    rows.push(row);
  }

  const sectorVal =
    ctx.mergedSector && String(ctx.mergedSector).trim() !== 'unknown' ? String(ctx.mergedSector).trim() : null;

  function baseMerged(over) {
    const o = over || {};
    return {
      official_website: null,
      official_website_domain: null,
      registry_url: null,
      linkedin_company_url: null,
      linkedin_person_url: null,
      contact_page_url: null,
      public_contacts_verified: { emails: [], phones: [] },
      public_contacts_unverified: { emails: [], phones: [] },
      discarded_contacts: { emails: [], phones: [] },
      website: null,
      website_domain: null,
      email_public: null,
      phone_public: null,
      precise_city: null,
      department: ctx.departmentCode,
      sector: sectorVal,
      source_urls: [],
      public_contacts: [],
      guessed_contacts: [],
      lexical_website_rejected: false,
      best_enrichment_source_rejected_as_noise: false,
      sources_used: [],
      ...o,
    };
  }

  const emptyDebug = {
    best_source_before_noise_filter: null,
    best_source_rejected_as_noise: false,
    noise_reason: null,
    kept_sources_count: 0,
    source_type_candidates: [],
    official_website_candidates: [],
    registry_candidates: [],
    linkedin_candidates: [],
    selected_official_website: null,
    selected_registry_url: null,
    selected_linkedin_company_url: null,
    selected_linkedin_person_url: null,
    official_domain_detected: null,
    verified_contacts_count: 0,
    unverified_contacts_count: 0,
    discarded_contacts_count: 0,
    domain_host_counts: {},
    brand_tokens: [],
  };

  if (!rows.length) {
    return {
      merged: baseMerged(),
      scores: [],
      filtered_results: [],
      merge_debug: emptyDebug,
    };
  }

  const domainHostCounts = {};
  for (const r of rows) {
    const h = hostFromUrl(r.url);
    if (!h) continue;
    const k = fold(h);
    domainHostCounts[k] = (domainHostCounts[k] || 0) + 1;
  }
  const noiseCtx = { ...ctx, _domainHostCounts: domainHostCounts };
  const brandTokens = buildBrandTokens(seedName, String(ctx.linkedinSlug || ''));
  const lensExtra = Array.isArray(ctx.lensBrandTokensExtra) ? ctx.lensBrandTokensExtra : [];
  for (const t of lensExtra) {
    if (t && brandTokens.indexOf(t) === -1) brandTokens.push(t);
  }
  const lensCoTok = String(ctx.lensCompanyNameGuess || '').trim();
  if (lensCoTok) {
    const compact = normalizeName(lensCoTok.replace(/\s+/g, ''));
    if (compact.length >= 4 && brandTokens.indexOf(compact) === -1) brandTokens.push(compact);
  }
  for (const rawU of ctx.lbfFreelanceWebsiteCandidates || []) {
    const h = hostFromUrl(String(rawU || ''));
    if (!h) continue;
    const label = h.replace(/^www\./i, '').split('.')[0];
    const t = normalizeBrandToken(label);
    if (t.length >= 3 && brandTokens.indexOf(t) === -1) brandTokens.push(t);
  }
  for (const ig of ctx.lbfFreelanceInstagramHandles || []) {
    const raw = String(ig || '').replace(/^@/, '');
    const t = normalizeBrandToken(raw);
    if (t.length >= 3 && brandTokens.indexOf(t) === -1) brandTokens.push(t);
    const compact = normalizeBrandToken(raw.replace(/\./g, ''));
    if (compact.length >= 4 && compact !== t && brandTokens.indexOf(compact) === -1) brandTokens.push(compact);
  }
  const maltCoTok = String(ctx.maltExperienceCompanyPrimary || '').trim();
  if (maltCoTok) {
    const compactM = normalizeName(maltCoTok.replace(/\s+/g, ''));
    if (compactM.length >= 3 && brandTokens.indexOf(compactM) === -1) brandTokens.push(compactM);
    const tm = normalizeBrandToken(maltCoTok);
    if (tm.length >= 3 && brandTokens.indexOf(tm) === -1) brandTokens.push(tm);
  }

  const source_type_candidates = rows.map((r) => {
    const host = hostFromUrl(r.url);
    const rank = r._discRank + 1;
    const brandFit = computeBrandDomainFit(host, brandTokens);
    const of = r._stype === 'official_candidate' ? computeOfficialFinalScoreRow(r, seedName, ctx, brandTokens) : null;
    const oi = r._stype === 'official_candidate' ? officialWebsiteOsintScore(r, ctx) : null;
    return {
      url: r.url,
      source_type: r._stype,
      brand_domain_fit: brandFit,
      rank_bonus: computeRankBonus(rank),
      official_final_score: of,
      official_osint_score: oi,
    };
  });

  const scored = rows.map((r) => ({
    url: r.url,
    title: r.title,
    content: r.content,
    _discRank: r._discRank,
    _stype: r._stype,
    score: scoreResult(r, candidateName, ctx),
  }));
  scored.sort((a, b) => b.score - a.score);

  const scores = scored.map((r) => ({ url: r.url, score: r.score }));
  const filtered_results = scored.slice(0, 20).map((r) => ({
    url: r.url,
    score: r.score,
    title_preview: (r.title || '').slice(0, 140),
  }));

  const keptSourcesCount = scored.filter((r) => !bestEnrichmentSourceRejectedAsNoise(r, noiseCtx)).length;

  const liHintForWc =
    ctx.linkedinSlug && String(ctx.linkedinSlug).trim()
      ? 'https://www.linkedin.com/company/' + encodeURIComponent(String(ctx.linkedinSlug).trim())
      : '';
  const officialScored = rows
    .filter((r) => {
      if (r._stype !== 'official_candidate') return false;
      const host = hostFromUrl(r.url);
      if (!host || isPlatformHost(host) || isSeriousDirectory(host)) return false;
      if (isExtremeNoiseForWebsitePick(r.url)) return false;
      return true;
    })
    .map((r) => {
      const oi = officialWebsiteOsintScore(r, ctx);
      const wc = scoreOfficialWebsiteCandidate({
        url: r.url,
        title: r.title,
        snippet: r.content,
        companyName: String(ctx.companyName || ctx.seedName || ''),
        linkedinSlug: String(ctx.linkedinSlug || ''),
        linkedinCompanyUrl: liHintForWc,
        lensCompanyNameGuess: String(ctx.lensCompanyNameGuess || ''),
        maltExperienceCompanyPrimary: String(ctx.maltExperienceCompanyPrimary || ''),
      });
      return { r, oi, wc };
    })
    .sort((a, b) => {
      if (b.wc !== a.wc) return b.wc - a.wc;
      if (b.oi !== a.oi) return b.oi - a.oi;
      return officialPathTieBreakPreferFirst(a.r.url, b.r.url);
    });

  let bestOfficial = officialScored.length ? officialScored[0].r : null;
  let bestOfficialOsintScore = officialScored.length ? officialScored[0].oi : -999;

  let official_website = null;
  let official_website_domain = null;
  let bestSourceBeforeNoiseFilter = null;
  let noiseReason = null;
  let bestEnrichmentSourceRejectedAsNoiseFlag = false;
  let lexicalWebsiteRejected = false;

  if (bestOfficial) {
    official_website = bestOfficial.url;
    const resolvedPick = resolveOfficialDomainFromWebsite(bestOfficial.url);
    official_website_domain = resolvedPick || null;
    bestSourceBeforeNoiseFilter = official_website;
    const slugM =
      ctx.linkedinSlug && official_website_domain
        ? scoreDomainMatch(official_website_domain, String(ctx.linkedinSlug))
        : 0;
    const coIn =
      normalizeName(ctx.companyName || ctx.seedName || '').length >= 3 &&
      String(official_website_domain || '')
        .replace(/[^a-z0-9]/gi, '')
        .includes(normalizeName(ctx.companyName || ctx.seedName || ''));
    const noiseRej = bestEnrichmentSourceRejectedAsNoise(bestOfficial, noiseCtx);
    bestEnrichmentSourceRejectedAsNoiseFlag = !!(noiseRej && slugM < 40 && !coIn);
    lexicalWebsiteRejected = !!(bestOfficialOsintScore < 12 && slugM < 35 && !coIn);
  } else if (rows.some((r) => r._stype === 'official_candidate')) {
    const liH =
      ctx.linkedinSlug && String(ctx.linkedinSlug).trim()
        ? 'https://www.linkedin.com/company/' + encodeURIComponent(String(ctx.linkedinSlug).trim())
        : '';
    const top = rows
      .filter((r) => r._stype === 'official_candidate')
      .sort((a, b) => {
        const wcA = scoreOfficialWebsiteCandidate({
          url: a.url,
          title: a.title,
          snippet: a.content,
          companyName: String(ctx.companyName || ctx.seedName || ''),
          linkedinSlug: String(ctx.linkedinSlug || ''),
          linkedinCompanyUrl: liH,
          lensCompanyNameGuess: String(ctx.lensCompanyNameGuess || ''),
          maltExperienceCompanyPrimary: String(ctx.maltExperienceCompanyPrimary || ''),
        });
        const wcB = scoreOfficialWebsiteCandidate({
          url: b.url,
          title: b.title,
          snippet: b.content,
          companyName: String(ctx.companyName || ctx.seedName || ''),
          linkedinSlug: String(ctx.linkedinSlug || ''),
          linkedinCompanyUrl: liH,
          lensCompanyNameGuess: String(ctx.lensCompanyNameGuess || ''),
          maltExperienceCompanyPrimary: String(ctx.maltExperienceCompanyPrimary || ''),
        });
        if (wcB !== wcA) return wcB - wcA;
        const oiD = officialWebsiteOsintScore(b, ctx) - officialWebsiteOsintScore(a, ctx);
        if (oiD !== 0) return oiD;
        return officialPathTieBreakPreferFirst(a.url, b.url);
      })[0];
    bestSourceBeforeNoiseFilter = top ? top.url : null;
    noiseReason = 'official_filtered_platform_or_directory';
    lexicalWebsiteRejected = true;
  }

  let registry_url = null;
  let bestReg = null;
  let bestRegScore = -999;
  for (const r of rows) {
    if (r._stype !== 'registry_candidate') continue;
    if (bestEnrichmentSourceRejectedAsNoise(r, noiseCtx)) continue;
    const sr = scoreRegistryCandidate(r, seedName, ctx, noiseCtx) + computeRankBonus(r._discRank + 1);
    if (sr > bestRegScore) {
      bestRegScore = sr;
      bestReg = r;
    }
  }
  if (bestReg && bestRegScore >= MIN_REGISTRY_SCORE) registry_url = bestReg.url;

  let bestLiCo = null;
  let bestLiCoSc = -999;
  let bestLiPer = null;
  let bestLiPerSc = -999;
  for (const r of rows) {
    if (r._stype === 'linkedin_company_candidate') {
      const s = scoreLinkedinCandidate(r, seedName, ctx, 'company', noiseCtx) + computeRankBonus(r._discRank + 1);
      if (s > bestLiCoSc) {
        bestLiCoSc = s;
        bestLiCo = r;
      }
    }
    if (r._stype === 'linkedin_person_candidate') {
      const s = scoreLinkedinCandidate(r, seedName, ctx, 'person', noiseCtx) + computeRankBonus(r._discRank + 1);
      if (s > bestLiPerSc) {
        bestLiPerSc = s;
        bestLiPer = r;
      }
    }
  }
  let linkedin_company_url = bestLiCo && bestLiCoSc >= MIN_LINKEDIN_COMPANY_SCORE ? bestLiCo.url : null;

  /** Si le slug LI du ctx (ex. sobrio-innov) colle à la graine mission mais le meilleur score pointe ailleurs (ex. club Malt), préférer la ligne /company/slugCtx dans les rows. */
  const slugCtx = String(ctx.linkedinSlug || '').trim().toLowerCase();
  if (slugCtx.length >= 3 && linkedin_company_url) {
    const pickedSlug = extractCompanySlugFromLinkedIn(linkedin_company_url);
    if (pickedSlug && fold(pickedSlug) !== fold(slugCtx)) {
      const seedRaw = String(ctx.seedName || '').trim();
      const seedBrand = seedRaw ? normalizeName(normalizeBrand(seedRaw)) : '';
      if (seedBrand.length >= 3 && slugEmployerAlignmentScore(slugCtx, seedBrand) >= 96) {
        let matchRow = null;
        let matchSc = -999;
        for (const r of rows) {
          if (r._stype !== 'linkedin_company_candidate') continue;
          if (bestEnrichmentSourceRejectedAsNoise(r, noiseCtx)) continue;
          const us = extractCompanySlugFromLinkedIn(r.url);
          if (!us || fold(us) !== fold(slugCtx)) continue;
          const s = scoreLinkedinCandidate(r, seedName, ctx, 'company', noiseCtx) + computeRankBonus(r._discRank + 1);
          if (s > matchSc) {
            matchSc = s;
            matchRow = r;
          }
        }
        if (matchRow && matchSc >= MIN_LINKEDIN_COMPANY_SCORE) {
          linkedin_company_url = sanitizeUrlString(matchRow.url);
          bestLiCo = matchRow;
          bestLiCoSc = matchSc;
        }
      }
    }
  }

  let linkedin_person_url = bestLiPer && bestLiPerSc >= MIN_LINKEDIN_PERSON_SCORE ? bestLiPer.url : null;
  const lensPer = String(ctx.lensLinkedinPersonUrl || '').trim();
  const lensConf = String(ctx.lensConfidence || '');
  if (lensPer) {
    if (lensConf === 'high' || lensConf === 'medium') {
      linkedin_person_url = sanitizeUrlString(lensPer);
    } else if (!linkedin_person_url) {
      linkedin_person_url = sanitizeUrlString(lensPer);
    }
  }

  const officialDomain = official_website_domain || '';

  let contact_page_url = null;
  for (const r of scored) {
    if (isLikelyContactPageOnOfficial(r, officialDomain)) {
      contact_page_url = r.url;
      break;
    }
  }

  const verified = { emails: [], phones: [] };
  const unverified = { emails: [], phones: [] };
  const discarded = { emails: [], phones: [] };

  function pushUnique(arr, v) {
    if (!v || arr.indexOf(v) !== -1) return;
    arr.push(v);
  }

  for (const r of scored) {
    const { emails, phones } = extractContactsFromResultRow(r);
    for (const em of emails) {
      const tier = classifyContactCandidate(em, 'email', r.url, officialDomain, noiseCtx);
      if (tier === 'verified') pushUnique(verified.emails, em);
      else if (tier === 'unverified') pushUnique(unverified.emails, em);
      else pushUnique(discarded.emails, em);
    }
    for (const ph of phones) {
      const tier = classifyContactCandidate(ph, 'phone', r.url, officialDomain, noiseCtx);
      if (tier === 'verified') pushUnique(verified.phones, ph);
      else if (tier === 'unverified') pushUnique(unverified.phones, ph);
      else pushUnique(discarded.phones, ph);
    }
  }

  unverified.emails = unverified.emails.filter((e) => verified.emails.indexOf(e) === -1);
  unverified.phones = unverified.phones.filter((p) => verified.phones.indexOf(p) === -1);

  const email_public = verified.emails[0] || null;
  const phone_public = verified.phones[0] || null;

  const public_contacts = [];
  if (email_public) {
    public_contacts.push({
      type: 'email',
      value: email_public,
      source: 'verified',
      confidence: 'high',
    });
  }
  if (phone_public) {
    public_contacts.push({
      type: 'phone',
      value: phone_public,
      source: 'verified',
      confidence: 'high',
    });
  }

  let precise_city = null;
  if (ctx.missionCityNorm && ctx.missionCityNorm.length >= 3) {
    for (const r of scored) {
      const b = normalizeText(r.title + ' ' + r.content);
      if (b.includes(ctx.missionCityNorm)) {
        precise_city = ctx.missionCityRaw;
        break;
      }
    }
  }

  const source_urls = scored
    .filter((r) => !bestEnrichmentSourceRejectedAsNoise(r, noiseCtx))
    .map((r) => r.url)
    .filter(Boolean)
    .slice(0, 8);

  const official_website_candidates = rows
    .filter((r) => r._stype === 'official_candidate')
    .map((r) => ({
      url: r.url,
      official_osint_score: officialWebsiteOsintScore(r, ctx),
      official_final_score: computeOfficialFinalScoreRow(r, seedName, ctx, brandTokens),
      brand_domain_fit: computeBrandDomainFit(hostFromUrl(r.url), brandTokens),
    }))
    .sort((a, b) => {
      const fd = (b.official_final_score || 0) - (a.official_final_score || 0);
      if (fd !== 0) return fd;
      return (b.official_osint_score || 0) - (a.official_osint_score || 0);
    })
    .slice(0, 10);

  const registry_candidates = rows
    .filter((r) => r._stype === 'registry_candidate' && !bestEnrichmentSourceRejectedAsNoise(r, noiseCtx))
    .map((r) => ({
      url: r.url,
      score_registry: scoreRegistryCandidate(r, seedName, ctx, noiseCtx) + computeRankBonus(r._discRank + 1),
    }))
    .sort((a, b) => b.score_registry - a.score_registry)
    .slice(0, 10);

  const linkedin_candidates = rows
    .filter(
      (r) =>
        (r._stype === 'linkedin_company_candidate' || r._stype === 'linkedin_person_candidate') &&
        !bestEnrichmentSourceRejectedAsNoise(r, noiseCtx),
    )
    .map((r) => ({
      url: r.url,
      kind: r._stype === 'linkedin_company_candidate' ? 'company' : 'person',
      score:
        scoreLinkedinCandidate(
          r,
          seedName,
          ctx,
          r._stype === 'linkedin_company_candidate' ? 'company' : 'person',
          noiseCtx,
        ) + computeRankBonus(r._discRank + 1),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 10);

  const guessed_contacts = [];
  if (official_website && bestOfficialOsintScore < 35) {
    guessed_contacts.push({
      type: 'website_confidence',
      value: official_website,
      reason: 'site officiel : score OSINT ' + bestOfficialOsintScore + ' — vérifier manuellement',
      confidence: 'medium',
    });
  }

  const merged = baseMerged({
    official_website,
    official_website_domain,
    registry_url,
    linkedin_company_url,
    linkedin_person_url,
    contact_page_url,
    public_contacts_verified: verified,
    public_contacts_unverified: unverified,
    discarded_contacts: discarded,
    website: official_website,
    website_domain: official_website_domain,
    email_public,
    phone_public,
    precise_city,
    source_urls,
    public_contacts,
    guessed_contacts,
    lexical_website_rejected: lexicalWebsiteRejected,
    best_enrichment_source_rejected_as_noise: bestEnrichmentSourceRejectedAsNoiseFlag,
  });

  return {
    merged,
    scores,
    filtered_results,
    merge_debug: {
      best_source_before_noise_filter: bestSourceBeforeNoiseFilter,
      best_source_rejected_as_noise: bestEnrichmentSourceRejectedAsNoiseFlag,
      noise_reason: noiseReason,
      kept_sources_count: keptSourcesCount,
      source_type_candidates,
      official_website_candidates,
      registry_candidates,
      linkedin_candidates,
      selected_official_website: official_website,
      selected_registry_url: registry_url,
      selected_linkedin_company_url: linkedin_company_url,
      selected_linkedin_person_url: linkedin_person_url,
      official_domain_detected: official_website_domain,
      verified_contacts_count: verified.emails.length + verified.phones.length,
      unverified_contacts_count: unverified.emails.length + unverified.phones.length,
      discarded_contacts_count: discarded.emails.length + discarded.phones.length,
      domain_host_counts: domainHostCounts,
      brand_tokens: brandTokens,
    },
  };
}

// --- Fragment 06/07 — Confiance, emptySignals, domaine résultat, buildEnrichmentOutput ---

function enrichmentConfidence(signals, statusFill) {
  const hasSite =
    !!(signals.official_website || signals.website) &&
    !!(signals.official_website_domain || signals.website_domain);
  const hasSources = Array.isArray(signals.source_urls) && signals.source_urls.length > 0;
  const hasLIco = !!signals.linkedin_company_url;
  const hasReg = !!signals.registry_url;
  const hasContact = !!signals.contact_page_url;
  const ve = (signals.public_contacts_verified && signals.public_contacts_verified.emails) || [];
  const vp = (signals.public_contacts_verified && signals.public_contacts_verified.phones) || [];
  const vCount = ve.length + vp.length;
  const hasPub = (signals.public_contacts && signals.public_contacts.length > 0) || vCount > 0;
  const strong =
    (hasSite && (hasContact || hasLIco)) || (hasLIco && hasPub) || (hasSite && hasLIco) || (hasReg && hasLIco && vCount > 0);
  if (strong) return 'high';
  if (hasSite || hasLIco || hasReg || hasPub || hasSources || statusFill >= 3) return 'medium';
  if (hasContact || signals.linkedin_person_url || statusFill >= 1) return 'low';
  return 'none';
}

function enrichmentConfidenceNumeric(signals, statusFill) {
  const label = enrichmentConfidence(signals, statusFill);
  const base = { high: 0.82, medium: 0.52, low: 0.28, none: 0.08 };
  let n = base[label] ?? 0.1;
  if (signals.email_public && signals.phone_public) n += 0.12;
  else if (signals.email_public || signals.phone_public) n += 0.08;
  if (signals.official_website || signals.website) n += 0.05;
  if (label === 'high') n += 0.03;
  return Math.min(1, Math.round(n * 100) / 100);
}

function emptySignals(m) {
  const emptyC = { emails: [], phones: [] };
  return {
    official_website: null,
    official_website_domain: null,
    registry_url: null,
    linkedin_company_url: null,
    linkedin_person_url: null,
    contact_page_url: null,
    public_contacts_verified: { ...emptyC },
    public_contacts_unverified: { ...emptyC },
    discarded_contacts: { ...emptyC },
    website: null,
    website_domain: null,
    email_public: null,
    phone_public: null,
    precise_city: null,
    department:
      m.department_code != null ? String(m.department_code).replace(/\D/g, '').slice(0, 3) : null,
    sector: m.merged_sector_guess || null,
    source_urls: [],
    public_contacts: [],
    guessed_contacts: [],
    lexical_website_rejected: false,
    best_enrichment_source_rejected_as_noise: false,
    sources_used: [],
    candidate_website: null,
    candidate_domain: null,
    candidate_public_contacts: { emails: [], phones: [] },
  };
}

function enrichmentResultOfficialDomain(merged) {
  let d = String(merged.official_website_domain || merged.website_domain || '').trim();
  d = d.replace(/^www\./i, '').toLowerCase();
  if (d) return d;
  const u = merged.official_website || merged.website;
  if (u) {
    const r = resolveOfficialDomainFromWebsite(String(u));
    return r || null;
  }
  return null;
}

function domainFromEmail(email) {
  const e = String(email || '').trim().toLowerCase();
  const at = e.lastIndexOf('@');
  if (at <= 0) return '';
  return e.slice(at + 1).replace(/^www\./, '').trim();
}

function computeOsintQuality(merged, derived, debug) {
  const reasons = [];
  let score = 0;

  const officialWeb = derived.officialWeb;
  const officialDom = derived.officialDom;
  const emailPublic = derived.emailPublic;
  const phonePublic = derived.phonePublic;
  const linkedinCompany = derived.linkedinCompanyUrl;
  const registryUrl = derived.registryUrl;

  const hasOfficial = !!(officialWeb && officialDom);
  const hasLiCo = !!linkedinCompany;
  const hasReg = !!registryUrl;
  const hasVerifiedEmail = !!emailPublic;
  const hasVerifiedPhone = !!phonePublic;

  if (hasOfficial) score += 45;
  if (hasLiCo) score += 20;
  if (hasReg) score += 12;
  if (hasVerifiedEmail) score += 18;
  if (hasVerifiedPhone) score += 15;

  const emailDom = emailPublic ? domainFromEmail(emailPublic) : '';
  if (officialDom && emailDom && !hostMatchesOfficialDomain(emailDom, officialDom)) {
    reasons.push('cross_domain_email');
    score -= 45;
  }

  if (officialWeb) {
    const u = String(officialWeb);
    const path = normalizedUrlPathForScoring(u);
    const hasTracking = u.includes('srsltid=') || u.includes('utm_') || u.includes('gclid=') || u.includes('fbclid=');
    if (hasTracking) {
      reasons.push('official_url_tracking_params');
      score -= 12;
    }
    if (path && path !== '/' && path.split('/').filter(Boolean).length >= 2) {
      reasons.push('official_url_deep_path');
      score -= 10;
    }
  }

  const contactDbg = merged && merged.candidate_contact_debug ? merged.candidate_contact_debug : null;
  const pagesFetched = contactDbg && Array.isArray(contactDbg.pages_fetched) ? contactDbg.pages_fetched.length : 0;
  if (hasOfficial && pagesFetched === 0) {
    reasons.push('no_http_scrape_pages');
    score -= 6;
  }

  const guessed = Array.isArray(merged.guessed_contacts) ? merged.guessed_contacts : [];
  if (guessed.some((g) => g && g.type === 'website_confidence')) {
    reasons.push('website_marked_medium_confidence');
    score -= 10;
  }

  if (!hasOfficial && !hasLiCo && !hasReg && !hasVerifiedEmail && !hasVerifiedPhone) {
    reasons.push('no_strong_signals');
  }

  score = Math.max(0, Math.min(100, Math.round(score)));

  let quality = 'bad';
  if (score >= 80 && hasOfficial && (hasLiCo || hasReg || hasVerifiedEmail || hasVerifiedPhone)) quality = 'verified';
  else if (score >= 60 && hasOfficial) quality = 'likely';
  else if (score >= 35) quality = 'uncertain';

  const dashboardVisible = quality === 'verified' || quality === 'likely';

  return {
    osint_quality: quality,
    osint_trust_score: score,
    osint_reasons: reasons,
    dashboard_visible: dashboardVisible,
  };
}

function buildEnrichmentOutput(m, merged, opts) {
  const status = opts.status;
  const queriesUsed = opts.queriesUsed;
  const debug = opts.debug;

  const linkedinCompanyOut =
    merged.linkedin_company_url || fallbackLinkedinCompanyUrlFromSearchItem(m) || null;
  const linkedinPersonOut = merged.linkedin_person_url || null;
  const registryOut = merged.registry_url || null;
  const contactPageOut = merged.contact_page_url || null;

  const mergedForConf = {
    ...merged,
    linkedin_company_url: linkedinCompanyOut || merged.linkedin_company_url,
  };

  const signalSummary = [];
  if (merged.official_website || merged.website) signalSummary.push('official_website');
  if (registryOut) signalSummary.push('registry');
  if (linkedinCompanyOut) signalSummary.push('linkedin_company');
  if (linkedinPersonOut) signalSummary.push('linkedin_person');
  if (contactPageOut) signalSummary.push('contact_page');
  if (merged.email_public) signalSummary.push('email');
  if (merged.phone_public) signalSummary.push('phone');
  if (merged.source_urls && merged.source_urls.length) signalSummary.push('source_urls');

  const fillCount = signalSummary.length + (merged.precise_city ? 1 : 0);
  const confLabel = enrichmentConfidence(mergedForConf, fillCount);
  const confNum = enrichmentConfidenceNumeric(mergedForConf, fillCount);

  let bestSource = null;
  if (merged.official_website || merged.website) bestSource = merged.official_website || merged.website;
  else if (registryOut) bestSource = registryOut;
  else if (linkedinCompanyOut) bestSource = linkedinCompanyOut;
  else if (linkedinPersonOut) bestSource = linkedinPersonOut;

  const officialWeb = merged.official_website || merged.website || null;
  const officialDomOut = enrichmentResultOfficialDomain(merged);
  const verifiedEmails = (merged.public_contacts_verified && merged.public_contacts_verified.emails) || [];
  const verifiedPhones = (merged.public_contacts_verified && merged.public_contacts_verified.phones) || [];
  const unverifiedPhones = (merged.public_contacts_unverified && merged.public_contacts_unverified.phones) || [];
  const candidatePublicContacts = {
    emails: verifiedEmails.slice(),
    phones: (verifiedPhones.length ? verifiedPhones : unverifiedPhones).slice(),
  };

  const result = {
    candidate_name: primaryLeadName(m) || null,
    official_website: officialWeb,
    official_website_domain: officialDomOut,
    candidate_website: officialWeb,
    candidate_domain: officialDomOut,
    candidate_public_contacts: candidatePublicContacts,
    registry_url: registryOut,
    linkedin_company_url: linkedinCompanyOut,
    linkedin_person_url: linkedinPersonOut,
    contact_page_url: contactPageOut,
    public_contacts_verified: merged.public_contacts_verified || { emails: [], phones: [] },
    public_contacts_unverified: merged.public_contacts_unverified || { emails: [], phones: [] },
    discarded_contacts: merged.discarded_contacts || { emails: [], phones: [] },
    website: officialWeb,
    website_domain: officialDomOut,
    email_public: merged.email_public || null,
    phone_public: merged.phone_public || null,
    precise_city: merged.precise_city,
    department: merged.department,
    sector: merged.sector,
    source_urls: merged.source_urls || [],
    public_contacts: merged.public_contacts || [],
    guessed_contacts: merged.guessed_contacts || [],
    lexical_website_rejected: !!merged.lexical_website_rejected,
    best_enrichment_source_rejected_as_noise: !!merged.best_enrichment_source_rejected_as_noise,
    enrichment_confidence: confNum,
    enrichment_confidence_level: confLabel,
    sources_used: Array.isArray(merged.sources_used) ? merged.sources_used.slice() : [],
    enrichment_notes: [],
    candidate_contact_debug: opts.contactDebug || null,
  };

  const osintMeta = computeOsintQuality(
    result,
    {
      officialWeb,
      officialDom: officialDomOut || '',
      emailPublic: result.email_public,
      phonePublic: result.phone_public,
      linkedinCompanyUrl: linkedinCompanyOut,
      registryUrl: registryOut,
    },
    debug,
  );
  result.osint_quality = osintMeta.osint_quality;
  result.osint_trust_score = osintMeta.osint_trust_score;
  result.osint_reasons = osintMeta.osint_reasons;
  result.dashboard_visible = osintMeta.dashboard_visible;

  const src = leadScoreSource(m);
  if (status === 'skipped' && debug.skip && debug.reason) {
    result.enrichment_notes.push('skipped: ' + debug.reason);
  }
  if (status !== 'skipped') {
    if (src.includes('internal')) {
      result.enrichment_notes.push('Hypothèse lead forte (signal interne) — enrichissement complémentaire uniquement.');
    } else if (src.includes('osint') || src === 'unknown') {
      result.enrichment_notes.push('Source lead mixte ou OSINT — vérifier manuellement les URLs.');
    }
  }
  if (merged.lexical_website_rejected) {
    result.enrichment_notes.push('best_osint_result_rejected_as_lexical_noise');
  }
  if (merged.best_enrichment_source_rejected_as_noise) {
    result.enrichment_notes.push('best_enrichment_source_rejected_as_noise');
  }

  return {
    ...m,
    osint_quality: result.osint_quality,
    osint_trust_score: result.osint_trust_score,
    osint_reasons: result.osint_reasons,
    dashboard_visible: result.dashboard_visible,
    candidate_website: officialWeb,
    candidate_domain: officialDomOut,
    candidate_public_contacts: candidatePublicContacts,
    candidate_contact_debug: opts.contactDebug || null,
    linkedin_company_url: linkedinCompanyOut,
    linkedin_person_url: linkedinPersonOut,
    registry_url: registryOut,
    contact_page_url: contactPageOut,
    candidate_enrichment_version: ENRICH_CANDIDATE_VERSION,
    candidate_enrichment_status: status,
    candidate_enrichment_queries_used: queriesUsed,
    candidate_enrichment_debug: debug,
    candidate_enrichment_result: result,
    candidate_enrichment_best_source: bestSource,
    candidate_enrichment_signal_summary: signalSummary,
  };
}

// --- Fragment 07/08 — Orchestration : Searx phase A, merge, contacts, sortie ---

return (async () => {
  let itemEnriched = item;
  try {
    const httpRequest = this.helpers.httpRequest.bind(this.helpers);
    const lbfMeta = await fetchLbfFreelanceProfileSignals(httpRequest, item);
    itemEnriched = { ...item, ...lbfMeta };

    if (itemEnriched.classified_should_search === false) {
      return {
        json: buildEnrichmentOutput(
          itemEnriched,
          emptySignals(itemEnriched),
          {
            status: 'skipped',
            queriesUsed: [],
            debug: { skip: true, reason: 'classified_should_search=false' },
          },
        ),
      };
    }

    const st = itemEnriched.candidate_search_status;
    if (st === 'skipped' || st === 'error') {
      return {
        json: buildEnrichmentOutput(
          itemEnriched,
          emptySignals(itemEnriched),
          {
            status: 'skipped',
            queriesUsed: [],
            debug: { skip: true, reason: 'candidate_search_status=' + String(st) },
          },
        ),
      };
    }

    if (st == null || st === '') {
      return {
        json: buildEnrichmentOutput(
          itemEnriched,
          emptySignals(itemEnriched),
          {
            status: 'skipped',
            queriesUsed: [],
            debug: { skip: true, reason: 'missing_candidate_search_status' },
          },
        ),
      };
    }

    const searxngBaseUrl =
      (typeof process !== 'undefined' &&
        process.env &&
        String(process.env.SEARXNG_SEARCH_URL || '').trim()) ||
      DEFAULT_SEARXNG_URL;
    const searxngEngines =
      (typeof process !== 'undefined' &&
        process.env &&
        String(process.env.SEARXNG_ENGINES || '').trim()) ||
      DEFAULT_SEARXNG_ENGINES;

    const maltMeta = await fetchMaltFreelanceSignals(httpRequest, itemEnriched, searxngBaseUrl);
    itemEnriched = { ...itemEnriched, ...maltMeta };

    const seed = pickEnrichmentSeed(itemEnriched);
    const lensHintsPre = extractGoogleLensOsintHints(itemEnriched);
    const { queries, debug: qDebug } = buildEnrichmentQueries(seed, itemEnriched);
    const debug = {
      provider: 'searxng_local_docker',
      endpoint: searxngBaseUrl,
      searxng_engines: searxngEngines,
      query_plan: qDebug,
      google_lens_osint: lensHintsPre,
      lbf_freelance_profile: {
        slug: itemEnriched.lbf_freelance_profile_slug ?? null,
        url: itemEnriched.lbf_freelance_profile_url ?? null,
        ok: !!itemEnriched.lbf_freelance_profile_ok,
        http_status: itemEnriched.lbf_freelance_profile_http_status ?? null,
        error: itemEnriched.lbf_freelance_error ?? null,
        instagram_handles: itemEnriched.lbf_freelance_instagram_handles || [],
        website_candidates: itemEnriched.lbf_freelance_website_candidates || [],
      },
      malt_freelance: {
        discovery_query: itemEnriched.malt_discovery_query ?? null,
        discovery_engines: itemEnriched.malt_discovery_engines ?? null,
        experience_query: itemEnriched.malt_experience_query ?? null,
        experience_engines: itemEnriched.malt_experience_engines ?? null,
        display_name_guess: itemEnriched.malt_display_name_guess ?? null,
        profile_url: itemEnriched.malt_profile_url ?? null,
        linkedin_person_url: itemEnriched.malt_experience_linkedin_person_url ?? null,
        ok: !!itemEnriched.malt_profile_ok,
        company: itemEnriched.malt_experience_company_primary ?? null,
        activity: itemEnriched.malt_experience_activity_primary ?? null,
        experience_rows_parsed: itemEnriched.malt_experiences_count ?? 0,
        error: itemEnriched.malt_error ?? null,
      },
      linkedin_slug_extracted: qDebug.linkedin_slug_extracted,
      strong_queries_generated: qDebug.strong_queries_generated || [],
      strong_queries_used: qDebug.strong_queries_used || [],
      raw_hit_counts: [],
      seed_type: seed.seed_type,
      seed_name: seed.seed_name,
      seed_entity_kind: seed.seed_entity_kind,
    };

    if (!queries.length) {
      return {
        json: buildEnrichmentOutput(itemEnriched, emptySignals(itemEnriched), {
          status: 'no_public_data',
          queriesUsed: [],
          debug: { ...debug, reason: 'no_queries_built' },
        }),
      };
    }

    const allRows = [];
    for (let i = 0; i < queries.length; i++) {
      const q = queries[i];
      try {
        const response = await httpRequest({
          method: 'GET',
          url: buildSearxngRequestUrl(searxngBaseUrl, q, searxngEngines),
          json: true,
          timeout: 25000,
        });
        const parsed = parseSearxHttpResponse(response);
        const rr = parsed.results;
        let n = 0;
        let skippedNoUrl = 0;
        for (const r of rr) {
          const ro = /** @type {Record<string, unknown>} */ (r);
          const url = searxResultUrl(ro);
          if (!url) {
            skippedNoUrl++;
            continue;
          }
          if (isHardBlockedUrl(url)) continue;
          n++;
          allRows.push({
            url,
            title: ro.title || ro.name,
            content: ro.content || ro.description || ro.snippet || '',
          });
        }
        debug.raw_hit_counts.push({
          query: q,
          hits: n,
          results_array_length: rr.length,
          skipped_no_resolvable_url: skippedNoUrl,
          number_of_results: parsed.number_of_results,
        });
      } catch (e) {
        debug.raw_hit_counts.push({ query: q, error: String(e.message || e) });
      }
      if (i < queries.length - 1) {
        await new Promise((r) => setTimeout(r, randomInterRequestDelayMs()));
      }
    }

    const cityRaw = String(itemEnriched.city_name || itemEnriched.city || '')
      .trim()
      .replace(/\s*\([^)]*\)\s*$/, '');
    const companies = (itemEnriched.merged_company_name_candidates || []).filter(Boolean);
    const lensHints = lensHintsPre;
    const ctx = {
      seedName: seed.seed_name ? String(seed.seed_name) : '',
      seedEntityKind: seed.seed_entity_kind || '',
      linkedinSlug: linkedinCompanySlugForEnrichMergeCtx(itemEnriched, allRows),
      companyName: primaryLeadName(itemEnriched) || companies[0] || '',
      companyNames: companies,
      authorFirstName: normalizeQueryValue(
        itemEnriched.merged_author_first_name || itemEnriched.author_first_name || '',
      ),
      missionCityRaw: cityRaw,
      missionCityNorm: normalizeText(cityRaw),
      departmentCode:
        itemEnriched.department_code != null
          ? String(itemEnriched.department_code).replace(/\D/g, '').slice(0, 3)
          : null,
      mergedSector: itemEnriched.merged_sector_guess || '',
      techKeywords: (itemEnriched.merged_tech_keywords || []).filter(Boolean),
      lensLinkedinPersonUrl: lensHints.linkedinPersonUrl || '',
      lensCompanyNameGuess: lensHints.companyNameGuess || '',
      lensConfidence: lensHints.confidence || 'none',
      lensBrandTokensExtra: lensHints.brandTokensExtra || [],
      lbfFreelanceWebsiteCandidates: itemEnriched.lbf_freelance_website_candidates || [],
      lbfFreelanceInstagramHandles: itemEnriched.lbf_freelance_instagram_handles || [],
      maltExperienceCompanyPrimary: itemEnriched.malt_experience_company_primary || '',
      maltProfileUrl: itemEnriched.malt_profile_url || '',
    };

    debug.all_rows_before_merge = allRows.length;
    const scoredRaw = Array.isArray(itemEnriched.candidate_search_scored)
      ? itemEnriched.candidate_search_scored
      : [];
    const resolvedFromScored = await resolveOfficialWebsiteFull(httpRequest, scoredRaw, ctx);
    debug.resolve_official_website = resolvedFromScored;

    const bootstrapRowsFromScored = [];
    if (resolvedFromScored.website) {
      bootstrapRowsFromScored.push({
        url: resolvedFromScored.website,
        title: String(ctx.companyName || ctx.seedName || resolvedFromScored.domain || '').slice(0, 200),
        content:
          'bootstrap:resolveOfficialWebsiteFull score=' + String(resolvedFromScored.resolution_score),
      });
    }
    debug.enrich_bootstrap_rows_from_scored = bootstrapRowsFromScored.length;

    const lensBootstrapRows = [];
    if (lensHints.linkedinPersonUrl) {
      lensBootstrapRows.push({
        url: lensHints.linkedinPersonUrl,
        title: lensHints.linkedinTitle || 'LinkedIn profile (Google Lens)',
        content: 'synthetic:serpapi_google_lens confidence=' + String(lensHints.confidence),
      });
    }
    debug.lens_bootstrap_rows = lensBootstrapRows.length;

    const lbfBootstrapRows = [];
    const lbfUrls = Array.isArray(itemEnriched.lbf_freelance_website_candidates)
      ? itemEnriched.lbf_freelance_website_candidates
      : [];
    for (const u of lbfUrls.slice(0, 3)) {
      const url = String(u || '').trim();
      if (!url) continue;
      lbfBootstrapRows.push({
        url,
        title: 'Site (profil public LBF)',
        content: 'bootstrap:lbf_freelance_profile',
      });
    }
    debug.lbf_bootstrap_rows = lbfBootstrapRows.length;

    const maltBootstrapRows = [];
    if (itemEnriched.malt_profile_url) {
      maltBootstrapRows.push({
        url: String(itemEnriched.malt_profile_url).trim(),
        title: 'Profil Malt',
        content:
          'bootstrap:malt_fr company=' +
          String(itemEnriched.malt_experience_company_primary || '').slice(0, 160),
      });
    }
    debug.malt_bootstrap_rows = maltBootstrapRows.length;

    const pack = mergeEnrichmentSignals(
      maltBootstrapRows
        .concat(lbfBootstrapRows)
        .concat(lensBootstrapRows)
        .concat(bootstrapRowsFromScored)
        .concat(allRows),
      ctx,
    );
    debug.filtered_results = pack.filtered_results;
    debug.scores = pack.scores;
    const merged = pack.merged;
    Object.assign(debug, pack.merge_debug || {});
    debug.linkedin_slug_extracted = ctx.linkedinSlug || debug.linkedin_slug_extracted || null;

    const officialUrl = String(merged.official_website || merged.website || '').trim();
    let officialDom =
      String(merged.official_website_domain || merged.website_domain || '')
        .trim()
        .toLowerCase()
        .replace(/^www\./, '') || '';
    if (officialUrl && !officialDom) {
      officialDom = resolveOfficialDomainFromWebsite(officialUrl);
    }
    if (officialDom) {
      merged.official_website_domain = officialDom;
      merged.website_domain = officialDom;
    }
    if (officialUrl) {
      merged.official_website = merged.official_website || officialUrl;
      merged.website = merged.official_website || officialUrl;
    }

    if (!merged.official_website && resolvedFromScored.website) {
      merged.official_website = resolvedFromScored.website;
      merged.website = resolvedFromScored.website;
      merged.official_website_domain = resolvedFromScored.domain || merged.official_website_domain;
      merged.website_domain = resolvedFromScored.domain || merged.website_domain;
      officialDom = String(resolvedFromScored.domain || officialDom || '')
        .trim()
        .toLowerCase()
        .replace(/^www\./, '');
    }

    debug.selected_official_website = merged.official_website || null;
    debug.selected_official_website_domain = officialDom || null;
    debug.official_domain_detected = merged.official_website_domain || officialDom || debug.official_domain_detected || null;

    merged.sources_used = ['searxng_phase_a'];
    const noiseCtxForContacts = {
      ...ctx,
      _domainHostCounts: debug.domain_host_counts || {},
    };

    let contactDiscoveryQueries = [];
    let gapQueries = [];
    let intentQueries = [];
    debug.contact_discovery_queries = contactDiscoveryQueries;
    debug.contact_raw_hit_counts = [];
    debug.contact_results_count = 0;
    debug.contact_gap_fill_queries = [];
    debug.contact_gap_fill_raw_hit_counts = [];
    debug.contact_gap_fill_results_count = 0;
    debug.post_search_contact_intent_queries = [];
    debug.post_search_contact_intent_raw_hit_counts = [];
    debug.post_search_contact_intent_results_count = 0;

    let seedForContact =
      (seed.seed_name && String(seed.seed_name).trim()) ||
      (Array.isArray(itemEnriched.merged_company_name_candidates) &&
      itemEnriched.merged_company_name_candidates[0]
        ? String(itemEnriched.merged_company_name_candidates[0]).trim()
        : '') ||
      primaryLeadName(itemEnriched) ||
      '';
    if (
      lensHints.companyNameGuess &&
      lensHints.confidence === 'high' &&
      String(lensHints.companyNameGuess).trim().length >= 3
    ) {
      seedForContact = String(lensHints.companyNameGuess).trim();
    }

    if (officialDom) {
      const { rows: scrapeRows, sources_used: scrapeSources } = await scrapeOfficialWebsiteHttpRows(
        httpRequest,
        merged.official_website || officialUrl,
      );
      for (const s of scrapeSources) {
        if (merged.sources_used.indexOf(s) === -1) merged.sources_used.push(s);
      }
      if (scrapeRows.length) {
        mergeContactDiscoveryResults(merged, scrapeRows, officialDom, noiseCtxForContacts);
      }

      const cpack = buildContactDiscoveryQueries(officialDom, seedForContact);
      contactDiscoveryQueries = cpack.queries;
      debug.contact_discovery_queries = contactDiscoveryQueries;
      debug.contact_discovery_plan = cpack.debug;
      const contactRows = [];
      for (let i = 0; i < cpack.queries.length; i++) {
        const q = cpack.queries[i];
        let hits = 0;
        let skippedNoUrl = 0;
        try {
          const response = await httpRequest({
            method: 'GET',
            url: buildSearxngRequestUrl(searxngBaseUrl, q, searxngEngines),
            json: true,
            timeout: 25000,
          });
          const parsed = parseSearxHttpResponse(response);
          const rr = parsed.results;
          for (const r of rr) {
            const ro = /** @type {Record<string, unknown>} */ (r);
            const url = searxResultUrl(ro);
            if (!url) {
              skippedNoUrl++;
              continue;
            }
            if (isHardBlockedUrl(url)) continue;
            hits++;
            contactRows.push({
              url,
              title: ro.title || ro.name,
              content: ro.content || ro.description || ro.snippet || '',
            });
          }
          debug.contact_raw_hit_counts.push({
            query: q,
            hits,
            results_array_length: rr.length,
            skipped_no_resolvable_url: skippedNoUrl,
            number_of_results: parsed.number_of_results,
          });
        } catch (e) {
          debug.contact_raw_hit_counts.push({ query: q, error: String(e.message || e) });
        }
        if (i < cpack.queries.length - 1) {
          await new Promise((r) => setTimeout(r, randomInterRequestDelayMs()));
        }
      }
      debug.contact_results_count = contactRows.length;
      mergeContactDiscoveryResults(merged, contactRows, officialDom, noiseCtxForContacts);
      merged.sources_used.push('searxng_contact_discovery');

      const needGap = !merged.email_public || !merged.phone_public;
      if (needGap && seedForContact) {
        const gpack = buildContactGapFillQueries(seedForContact, cityRaw, officialDom, contactDiscoveryQueries);
        gapQueries = gpack.queries;
        debug.contact_gap_fill_queries = gapQueries;
        debug.contact_gap_fill_plan = gpack.debug;
        const gapRows = [];
        for (let i = 0; i < gapQueries.length; i++) {
          const q = gapQueries[i];
          let hits = 0;
          let skippedNoUrl = 0;
          try {
            const response = await httpRequest({
              method: 'GET',
              url: buildSearxngRequestUrl(searxngBaseUrl, q, searxngEngines),
              json: true,
              timeout: 25000,
            });
            const parsed = parseSearxHttpResponse(response);
            const rr = parsed.results;
            for (const r of rr) {
              const ro = /** @type {Record<string, unknown>} */ (r);
              const url = searxResultUrl(ro);
              if (!url) {
                skippedNoUrl++;
                continue;
              }
              if (isHardBlockedUrl(url)) continue;
              hits++;
              gapRows.push({
                url,
                title: ro.title || ro.name,
                content: ro.content || ro.description || ro.snippet || '',
              });
            }
            debug.contact_gap_fill_raw_hit_counts.push({
              query: q,
              hits,
              results_array_length: rr.length,
              skipped_no_resolvable_url: skippedNoUrl,
              number_of_results: parsed.number_of_results,
            });
          } catch (e) {
            debug.contact_gap_fill_raw_hit_counts.push({ query: q, error: String(e.message || e) });
          }
          if (i < gapQueries.length - 1) {
            await new Promise((r) => setTimeout(r, randomInterRequestDelayMs()));
          }
        }
        debug.contact_gap_fill_results_count = gapRows.length;
        mergeContactDiscoveryResults(merged, gapRows, officialDom, noiseCtxForContacts);
        if (gapQueries.length) merged.sources_used.push('searxng_gap_fill');
      }

      debug.verified_contacts_count =
        ((merged.public_contacts_verified && merged.public_contacts_verified.emails) || []).length +
        ((merged.public_contacts_verified && merged.public_contacts_verified.phones) || []).length;
      debug.unverified_contacts_count =
        ((merged.public_contacts_unverified && merged.public_contacts_unverified.emails) || []).length +
        ((merged.public_contacts_unverified && merged.public_contacts_unverified.phones) || []).length;
      debug.discarded_contacts_count =
        ((merged.discarded_contacts && merged.discarded_contacts.emails) || []).length +
        ((merged.discarded_contacts && merged.discarded_contacts.phones) || []).length;
    }

    const vEmailsIntent = (merged.public_contacts_verified && merged.public_contacts_verified.emails) || [];
    const vPhonesIntent = (merged.public_contacts_verified && merged.public_contacts_verified.phones) || [];
    const needIntentFallback =
      (vEmailsIntent.length === 0 || vPhonesIntent.length === 0) && !!(seedForContact || ctx.linkedinSlug);
    if (needIntentFallback && intentQueries.length === 0) {
      const domForIntent = officialDom || enrichmentResultOfficialDomain(merged) || '';
      intentQueries = buildPostSearchContactIntentQueries(
        seedForContact,
        ctx.linkedinSlug || '',
        domForIntent,
        queries.concat(contactDiscoveryQueries).concat(gapQueries),
      );
      debug.post_search_contact_intent_queries = intentQueries;
      const intentRows = [];
      for (let i = 0; i < intentQueries.length; i++) {
        const q = intentQueries[i];
        let hits = 0;
        let skippedNoUrl = 0;
        try {
          const response = await httpRequest({
            method: 'GET',
            url: buildSearxngRequestUrl(searxngBaseUrl, q, searxngEngines),
            json: true,
            timeout: 25000,
          });
          const parsed = parseSearxHttpResponse(response);
          const rr = parsed.results;
          for (const r of rr) {
            const ro = /** @type {Record<string, unknown>} */ (r);
            const url = searxResultUrl(ro);
            if (!url) {
              skippedNoUrl++;
              continue;
            }
            if (isHardBlockedUrl(url)) continue;
            hits++;
            intentRows.push({
              url,
              title: ro.title || ro.name,
              content: ro.content || ro.description || ro.snippet || '',
            });
          }
          debug.post_search_contact_intent_raw_hit_counts.push({
            query: q,
            hits,
            results_array_length: rr.length,
            skipped_no_resolvable_url: skippedNoUrl,
            number_of_results: parsed.number_of_results,
          });
        } catch (e) {
          debug.post_search_contact_intent_raw_hit_counts.push({ query: q, error: String(e.message || e) });
        }
        if (i < intentQueries.length - 1) {
          await new Promise((r) => setTimeout(r, randomInterRequestDelayMs()));
        }
      }
      debug.post_search_contact_intent_results_count = intentRows.length;
      mergeContactDiscoveryResults(
        merged,
        intentRows,
        domForIntent || officialDom || '',
        noiseCtxForContacts,
      );
      if (intentQueries.length) merged.sources_used.push('searxng_post_search_contact_intent');
    }

    const hasOfficial = !!(merged.official_website || merged.website);
    const hasReg = !!merged.registry_url;
    const hasLiCo = !!merged.linkedin_company_url;
    const hasLiPer = !!merged.linkedin_person_url;
    const hasContactPage = !!merged.contact_page_url;
    const vEmails = (merged.public_contacts_verified && merged.public_contacts_verified.emails) || [];
    const vPhones = (merged.public_contacts_verified && merged.public_contacts_verified.phones) || [];
    const uEmails = (merged.public_contacts_unverified && merged.public_contacts_unverified.emails) || [];
    const uPhones = (merged.public_contacts_unverified && merged.public_contacts_unverified.phones) || [];
    const verifiedCount = vEmails.length + vPhones.length;
    const unverifiedCount = uEmails.length + uPhones.length;
    const hasSourceUrls = !!(merged.source_urls && merged.source_urls.length > 0);

    const credible =
      hasOfficial ||
      hasReg ||
      hasLiCo ||
      hasLiPer ||
      hasContactPage ||
      verifiedCount > 0 ||
      unverifiedCount > 0 ||
      hasSourceUrls;

    let status = 'no_public_data';
    if (credible) {
      status = hasOfficial && verifiedCount >= 1 ? 'enriched' : 'partial';
    }

    const allQueriesUsed = queries.concat(contactDiscoveryQueries).concat(gapQueries).concat(intentQueries);

    const syncDom = enrichmentResultOfficialDomain(merged);
    if (syncDom) {
      merged.official_website_domain = syncDom;
      merged.website_domain = syncDom;
    }
    if (merged.official_website) merged.website = merged.official_website;

    const veDbg = (merged.public_contacts_verified && merged.public_contacts_verified.emails) || [];
    const vpDbg = (merged.public_contacts_verified && merged.public_contacts_verified.phones) || [];
    const ueDbg = (merged.public_contacts_unverified && merged.public_contacts_unverified.emails) || [];
    const upDbg = (merged.public_contacts_unverified && merged.public_contacts_unverified.phones) || [];
    const deDbg = (merged.discarded_contacts && merged.discarded_contacts.emails) || [];
    const dpDbg = (merged.discarded_contacts && merged.discarded_contacts.phones) || [];
    const contactDebug = {
      official_website_candidates: Array.isArray(debug.official_website_candidates)
        ? debug.official_website_candidates.slice()
        : [],
      selected_official_website: merged.official_website || null,
      selected_official_domain: merged.official_website_domain || syncDom || null,
      pages_fetched: (merged.sources_used || []).filter((s) => String(s).startsWith('http_scrape:')),
      emails_found_raw: [...veDbg, ...ueDbg, ...deDbg],
      phones_found_raw: [...vpDbg, ...upDbg, ...dpDbg],
      emails_verified: veDbg.slice(),
      phones_verified: vpDbg.slice(),
      fallback_queries_used: intentQueries.slice(),
      resolve_trace: resolvedFromScored.debug || null,
    };

    return {
      json: buildEnrichmentOutput(itemEnriched, merged, {
        status,
        queriesUsed: allQueriesUsed,
        debug,
        contactDebug,
      }),
    };
  } catch (err) {
    const base = emptySignals(itemEnriched);
    return {
      json: {
        ...itemEnriched,
        candidate_enrichment_version: ENRICH_CANDIDATE_VERSION,
        candidate_enrichment_status: 'error',
        candidate_enrichment_queries_used: [],
        candidate_enrichment_debug: { fatal: String(err.message || err) },
        candidate_enrichment_result: {
          ...base,
          candidate_name: primaryLeadName(itemEnriched) || null,
          enrichment_confidence: 0,
          enrichment_confidence_level: 'none',
          sources_used: [],
          enrichment_notes: ['exception: ' + String(err.message || err).slice(0, 200)],
        },
        candidate_enrichment_best_source: null,
        candidate_enrichment_signal_summary: [],
        candidate_website: null,
        candidate_domain: null,
        candidate_public_contacts: { emails: [], phones: [] },
      },
    };
  }
})();

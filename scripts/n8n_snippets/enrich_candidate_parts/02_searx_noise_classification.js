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

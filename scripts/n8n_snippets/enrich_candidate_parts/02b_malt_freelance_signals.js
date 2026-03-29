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

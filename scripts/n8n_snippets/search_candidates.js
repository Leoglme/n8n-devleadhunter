/**
 * search_candidates — query builder V4 + SearXNG + OSINT spam/adult reject + anti-bruit lexical (v10).
 * Entrée : sortie de classify_mission_with_rules (1 item / mission).
 * Provider local attendu : http://searxng:8080/search?q=...&format=json&engines=...
 */
const item = $input.item.json;

const SEARCH_CANDIDATES_VERSION = 12;
const DEFAULT_SEARXNG_URL = 'http://searxng:8080/search';
/** Moteurs SearXNG par requête (CSV) — surcharger avec SEARXNG_ENGINES. */
const DEFAULT_SEARXNG_ENGINES = 'brave,bing,mojeek,startpage,presearch';

function normalizeBrandStrict(s) {
  if (!s || typeof s !== 'string') return '';
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9'’ -]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function compactBrandStrict(s) {
  return normalizeBrandStrict(s)
    .replace(/['’]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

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

/** Pause aléatoire 2s–4s entre deux appels SearXNG (évite ban / surcharge). */
function randomInterRequestDelayMs() {
  return 2000 + Math.floor(Math.random() * 2001);
}

function fold(s) {
  if (s == null || typeof s !== 'string') return '';
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function nonEmptyArray(a) {
  return Array.isArray(a) && a.some((x) => x != null && String(x).trim() !== '');
}

function stripDept(city) {
  const c = city != null ? String(city).trim() : '';
  return c.replace(/\s*\(\s*\d{2,3}\s*\)\s*$/, '').trim();
}

function normDomain(d) {
  let s = String(d || '')
    .trim()
    .toLowerCase();
  s = s.replace(/^https?:\/\//, '').split('/')[0];
  s = s.replace(/^www\./, '');
  return s || '';
}

function depthToMaxQueries(depth) {
  if (depth === 'high') return 7;
  if (depth === 'medium') return 5;
  if (depth === 'low') return 3;
  return 0;
}

/** Alias patterns IA → codes attendus par la construction de requêtes */
function normalizePatternCode(p) {
  const s = String(p || '').trim();
  const map = {
    PROJECT_NAME_FIRST_NAME_MATCH: 'PROJECT_NAME + FIRST_NAME_MATCH',
    FIRST_NAME_INITIAL_CITY_GOOGLE: 'FIRST_NAME + INITIAL + CITY → GOOGLE',
    FIRST_NAME_INITIAL_CITY_LINKEDIN: 'FIRST_NAME + INITIAL + CITY → LINKEDIN',
    SECTOR_LOCATION_CLUSTER_MATCH: 'SECTOR + LOCATION / CLUSTER MATCH',
    INDIE_SIDE_PROJECT_NON_OSINTABLE: 'INDIE / SIDE PROJECT / NON OSINTABLE',
  };
  return map[s] || s;
}

function patternsSet(item) {
  const raw = item.classified_patterns_to_apply || [];
  const out = new Set();
  for (const p of raw) {
    out.add(normalizePatternCode(p));
  }
  return out;
}

const SECTOR_FR = {
  btp: 'BTP construction travaux',
  ecommerce: 'commerce en ligne boutique',
  automation: 'automatisation outils no-code',
  education: 'formation éducation',
  photography: 'photographie',
  mobile_app: 'application mobile',
  fashion: 'mode textile',
  forensics: 'forensic données',
  consulting: 'conseil entreprise',
  healthcare: 'santé médical',
  hardware: 'électronique hardware',
  local_services: 'services à domicile artisan',
  unknown: '',
};

function sectorPhrase(sector) {
  const s = sector && String(sector).trim() ? String(sector).trim() : 'unknown';
  return SECTOR_FR[s] || s.replace(/_/g, ' ');
}

/** 1–2 mots max pour discovery secteur + lieu (pas la phrase longue SECTOR_FR). */
function sectorDiscoveryToken(sector) {
  const s = sector && String(sector).trim() ? String(sector).trim() : 'unknown';
  const map = {
    hardware: 'electronique',
    automation: 'automatisation',
    ecommerce: 'ecommerce',
    mobile_app: 'application',
    btp: 'btp',
    consulting: 'conseil',
    photography: 'photo',
    local_services: 'artisan',
    education: 'formation',
    fashion: 'mode',
    forensics: 'forensic',
    healthcare: 'sante',
    unknown: '',
  };
  const t = map[s];
  if (t) return t;
  const sp = sectorPhrase(s);
  if (!sp) return '';
  const first = sp.split(/\s+/)[0];
  return fold(first).length >= 3 ? first.toLowerCase() : '';
}

/** Mégalopoles : renforcer avec secteur / stack (évite bruit type « Paris » seul). */
const BIG_CITIES_FOLD = new Set([
  'paris',
  'lyon',
  'marseille',
  'toulouse',
  'nice',
  'nantes',
  'montpellier',
  'strasbourg',
  'bordeaux',
  'lille',
  'rennes',
  'reims',
  'grenoble',
  'toulon',
]);

/** SLD / marque racine considérés comme plateforme globale (pas « l’entreprise » de la mission). */
const PLATFORM_ROOT_LABELS = new Set([
  'shopify',
  'myshopify',
  'notion',
  'airtable',
  'google',
  'slack',
  'hubspot',
  'typeform',
  'tally',
  'zapier',
  'make',
  'webflow',
  'bubble',
  'lovable',
  'wordpress',
  'woocommerce',
  'stripe',
  'github',
  'gitlab',
  'facebook',
  'instagram',
  'linkedin',
  'twitter',
  'x',
]);

/** Mot seul ou requête trop pauvre à rejeter (fold, sans accents). */
const GENERIC_SOLO_TOKENS = new Set([
  'google',
  'notion',
  'slack',
  'airtable',
  'hubspot',
  'crm',
  'api',
  'wordpress',
  'woocommerce',
  'freelance',
  'freelancer',
  'mission',
  'paris',
  'lyon',
  'marseille',
  'developpeur',
  'developpement',
  'dev',
  'shopify',
]);

/** Ne jamais utiliser seuls comme « seul mot-clé » dans une requête courte ; OK en suffixe après identité (ex. Shopify). */
const KEYWORD_ATTACH_BLOCKLIST = new Set(['google', 'notion', 'slack', 'crm', 'api']);

/** dept (2-3 digits) → région (FR), pour enrichissement « nom + région ». */
const DEPT_TO_REGION = {
  '01': 'Auvergne-Rhône-Alpes',
  '03': 'Auvergne-Rhône-Alpes',
  '07': 'Auvergne-Rhône-Alpes',
  '15': 'Auvergne-Rhône-Alpes',
  '26': 'Auvergne-Rhône-Alpes',
  '38': 'Auvergne-Rhône-Alpes',
  '42': 'Auvergne-Rhône-Alpes',
  '43': 'Auvergne-Rhône-Alpes',
  '63': 'Auvergne-Rhône-Alpes',
  '69': 'Auvergne-Rhône-Alpes',
  '73': 'Auvergne-Rhône-Alpes',
  '74': 'Auvergne-Rhône-Alpes',
  '04': "Provence-Alpes-Côte d'Azur",
  '05': "Provence-Alpes-Côte d'Azur",
  '06': "Provence-Alpes-Côte d'Azur",
  '13': "Provence-Alpes-Côte d'Azur",
  '83': "Provence-Alpes-Côte d'Azur",
  '84': "Provence-Alpes-Côte d'Azur",
  '2a': 'Corse',
  '2b': 'Corse',
  '21': 'Bourgogne-Franche-Comté',
  '25': 'Bourgogne-Franche-Comté',
  '39': 'Bourgogne-Franche-Comté',
  '58': 'Bourgogne-Franche-Comté',
  '70': 'Bourgogne-Franche-Comté',
  '71': 'Bourgogne-Franche-Comté',
  '89': 'Bourgogne-Franche-Comté',
  '90': 'Bourgogne-Franche-Comté',
  '22': 'Bretagne',
  '29': 'Bretagne',
  '35': 'Bretagne',
  '56': 'Bretagne',
  '18': 'Centre-Val de Loire',
  '28': 'Centre-Val de Loire',
  '36': 'Centre-Val de Loire',
  '37': 'Centre-Val de Loire',
  '41': 'Centre-Val de Loire',
  '45': 'Centre-Val de Loire',
  '08': 'Grand Est',
  '10': 'Grand Est',
  '51': 'Grand Est',
  '52': 'Grand Est',
  '54': 'Grand Est',
  '55': 'Grand Est',
  '57': 'Grand Est',
  '67': 'Grand Est',
  '68': 'Grand Est',
  '88': 'Grand Est',
  '59': 'Hauts-de-France',
  '62': 'Hauts-de-France',
  '80': 'Hauts-de-France',
  '02': 'Hauts-de-France',
  '60': 'Hauts-de-France',
  '75': 'Île-de-France',
  '77': 'Île-de-France',
  '78': 'Île-de-France',
  '91': 'Île-de-France',
  '92': 'Île-de-France',
  '93': 'Île-de-France',
  '94': 'Île-de-France',
  '95': 'Île-de-France',
  '14': 'Normandie',
  '27': 'Normandie',
  '50': 'Normandie',
  '61': 'Normandie',
  '76': 'Normandie',
  '16': 'Nouvelle-Aquitaine',
  '17': 'Nouvelle-Aquitaine',
  '19': 'Nouvelle-Aquitaine',
  '23': 'Nouvelle-Aquitaine',
  '24': 'Nouvelle-Aquitaine',
  '33': 'Nouvelle-Aquitaine',
  '40': 'Nouvelle-Aquitaine',
  '47': 'Nouvelle-Aquitaine',
  '64': 'Nouvelle-Aquitaine',
  '79': 'Nouvelle-Aquitaine',
  '86': 'Nouvelle-Aquitaine',
  '87': 'Nouvelle-Aquitaine',
  '09': 'Occitanie',
  '11': 'Occitanie',
  '12': 'Occitanie',
  '30': 'Occitanie',
  '31': 'Occitanie',
  '32': 'Occitanie',
  '34': 'Occitanie',
  '46': 'Occitanie',
  '48': 'Occitanie',
  '65': 'Occitanie',
  '66': 'Occitanie',
  '81': 'Occitanie',
  '82': 'Occitanie',
  '44': 'Pays de la Loire',
  '49': 'Pays de la Loire',
  '53': 'Pays de la Loire',
  '72': 'Pays de la Loire',
  '85': 'Pays de la Loire',
};

/** Mot-clé court pour « prénom + département » (discovery). */
const DEPT_SEARCH_LABEL = {
  '56': 'morbihan',
  '75': 'paris',
  '13': 'marseille',
  '69': 'lyon',
  '33': 'gironde',
  '59': 'nord',
  '67': 'bas rhin',
  '06': 'nice',
  '44': 'nantes',
  '35': 'rennes',
  '29': 'brest',
  '83': 'var',
  '84': 'vaucluse',
  '34': 'montpellier',
  '31': 'toulouse',
  '38': 'grenoble',
  '42': 'saint etienne',
  '49': 'angers',
  '51': 'reims',
  '54': 'nancy',
  '63': 'clermont',
  '2a': 'corse',
  '2b': 'corse',
};

function departmentSearchLabel(deptRaw) {
  const raw = String(deptRaw || '').trim().toUpperCase();
  if (/^2\s*A/.test(raw) || raw === '2A') return DEPT_SEARCH_LABEL['2a'] || '';
  if (/^2\s*B/.test(raw) || raw === '2B') return DEPT_SEARCH_LABEL['2b'] || '';
  const d = raw.replace(/\D/g, '').slice(0, 3);
  if (!d) return '';
  return DEPT_SEARCH_LABEL[d] || DEPT_SEARCH_LABEL[d.slice(0, 2)] || '';
}

function regionFromDepartment(deptRaw) {
  const raw = String(deptRaw || '').trim().toUpperCase();
  if (/^2\s*A/.test(raw) || raw === '2A') return DEPT_TO_REGION['2a'] || '';
  if (/^2\s*B/.test(raw) || raw === '2B') return DEPT_TO_REGION['2b'] || '';
  const d = raw.replace(/\D/g, '').slice(0, 3);
  if (!d) return '';
  const key2 = d.slice(0, 2);
  return DEPT_TO_REGION[d] || DEPT_TO_REGION[key2] || '';
}

/** Normalise une valeur avant mise entre guillemets ou comparaison. */
function normalizeQueryValue(value) {
  if (value == null) return '';
  return String(value)
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\u2018|\u2019|\u201A|\u2032|\u0060/g, "'");
}

/** Guillemets pour terme exact (layer 3 / validation). */
function quoteTerm(value) {
  const t = normalizeQueryValue(value).replace(/"/g, '');
  if (!t) return '';
  return '"' + t + '"';
}

/**
 * Variantes « broad » pour noms société / marque (apostrophes, espaces, minuscules).
 * Layer 1 — exploration tolérante.
 */
function normalizeCompanyNameVariants(name) {
  const n = normalizeQueryValue(name);
  if (!n || n.length < 2) return [];
  const seen = new Set();
  const add = (arr, s) => {
    const t = normalizeQueryValue(s);
    if (!t || t.length < 2) return;
    const k = fold(t);
    if (seen.has(k)) return;
    seen.add(k);
    arr.push(t);
  };
  const out = [];
  add(out, n);
  const noApos = n.replace(/[''´`]/g, '');
  add(out, noApos);
  add(out, n.replace(/[''´`]/g, ' ').replace(/\s+/g, ' ').trim());
  const compact = noApos.replace(/\s+/g, '');
  if (compact.length >= 3 && compact.length <= 24) add(out, compact);
  add(out, fold(noApos));
  return out.slice(0, 8);
}

/** Projet « descriptif » (phrase longue) vs nom distinctif court. */
function isDescriptiveProjectName(name) {
  const s = normalizeQueryValue(name);
  if (!s) return false;
  if (s.length > 36) return true;
  const wc = s.split(/\s+/).length;
  if (wc >= 4) return true;
  if (
    /\b(jeu|jeux|application|app|prototype|plateforme|outil|logiciel|site|saas|interactif|electronique|embarqué|embarque|iot)\b/i.test(
      s,
    )
  ) {
    return wc >= 2;
  }
  return false;
}

/** Identité broad : « julie r », « dany j » (minuscules, sans guillemets). */
function identityBroadString(m) {
  const fn = normalizeQueryValue(m.merged_author_first_name || m.author_first_name);
  const li = normalizeQueryValue(m.merged_author_last_initial || m.author_last_initial);
  if (!fn) return '';
  const i = li && li.charAt(0) ? li.charAt(0).toLowerCase() : '';
  return i ? fold(fn) + ' ' + i : fold(fn);
}

/** Même logique depuis display name si disponible. */
function identityBroadFromDisplay(m) {
  const d = normalizeQueryValue(m.author_display_name || m.merged_author_display_name);
  if (!d) return '';
  const parts = d.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    const second = parts[1].replace(/\.$/, '').toLowerCase();
    const ini = second.length <= 2 ? second.charAt(0) : second;
    return fold(parts[0]) + ' ' + (second.length <= 2 ? ini : fold(second));
  }
  return fold(parts[0] || '');
}

function identityQuotedFirstInitial(m) {
  const fn = normalizeQueryValue(m.merged_author_first_name || m.author_first_name);
  const li = normalizeQueryValue(m.merged_author_last_initial || m.author_last_initial);
  if (!fn) return '';
  if (li && li.charAt(0)) {
    return quoteTerm(fn + ' ' + li.charAt(0).toUpperCase());
  }
  return quoteTerm(fn);
}

function quotedIdentityFromDisplay(m) {
  const d = normalizeQueryValue(m.author_display_name || m.merged_author_display_name);
  if (!d || d.length < 2) return '';
  const parts = d.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    const second = parts[1].replace(/\.$/, '');
    if (second.length <= 2) {
      return quoteTerm(parts[0] + ' ' + second.charAt(0).toUpperCase());
    }
    return quoteTerm(parts[0] + ' ' + second);
  }
  return quoteTerm(parts[0]);
}

/** True si le domaine ressemble à une plateforme SaaS / infra, pas au site de l'entreprise cible. */
function isPlatformDomain(domain) {
  const d = normDomain(domain);
  if (!d) return true;
  const parts = d.split('.').filter(Boolean);
  if (parts.length < 2) {
    const root = parts[0] || '';
    return PLATFORM_ROOT_LABELS.has(root);
  }
  const root = parts[0];
  if (PLATFORM_ROOT_LABELS.has(root)) return true;
  if (d.endsWith('myshopify.com') || d === 'shopify.com') return true;
  if (d.endsWith('notion.site')) return true;
  return false;
}

function filterCompanyDomains(domains) {
  return (domains || []).map(normDomain).filter((d) => d && !isPlatformDomain(d));
}

/** Racines plateforme présentes dans merged_domains → contexte technique uniquement. */
function platformContextRootsFromDomains(allDomains) {
  const roots = [];
  for (const dom of allDomains || []) {
    const d = normDomain(dom);
    if (!d) continue;
    const r = d.split('.')[0];
    if (PLATFORM_ROOT_LABELS.has(r)) roots.push(r);
  }
  return [...new Set(roots)];
}

/**
 * Requêtes trop faibles (freelance générique, mot outil seul, etc.).
 * Tolère mots courts non génériques (sobrio, avra) si ≥4 caractères ou 2+ tokens.
 */
function isWeakGenericQuery(text) {
  const raw = normalizeQueryValue(text);
  if (!raw) return true;
  const f = fold(raw);
  const wc = raw.split(/\s+/).length;
  if (raw.length < 3) return true;
  if (wc === 1 && raw.length < 4) return true;
  if (wc === 1 && GENERIC_SOLO_TOKENS.has(f)) return true;

  if (/\bfreelance\b/i.test(raw) && wc <= 3) {
    if (/^"[^"]+"\s+\S+/.test(raw)) return false;
    return true;
  }

  const withoutSite = f.replace(/site:linkedin\.com\s*/g, '').trim();
  const tokens = withoutSite.split(/\s+/).filter(Boolean);
  const meaningful = tokens.filter((t) => !/^site:/.test(t));
  if (meaningful.length === 1) {
    const inner = meaningful[0].replace(/"/g, '');
    if (GENERIC_SOLO_TOKENS.has(fold(inner))) return true;
  }

  if (/^site:\s*linkedin\.com\s*$/i.test(f)) return true;

  if (/\bsite officiel\b/i.test(raw) && wc <= 4) {
    const inner = raw.replace(/site officiel/gi, '').trim();
    if (fold(inner).split(/\s+/).length <= 1 && GENERIC_SOLO_TOKENS.has(fold(inner))) return true;
  }

  return false;
}

function dedupeQueries(entries) {
  const seen = new Set();
  const out = [];
  for (const e of entries) {
    const key = fold(normalizeQueryValue(e.text));
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(e);
  }
  return out;
}

function pickKeywordsForContext(item, maxEach) {
  const m = maxEach != null ? maxEach : 2;
  const tech = (item.merged_tech_keywords || [])
    .map((x) => normalizeQueryValue(x))
    .filter((x) => x && x.length >= 2 && !KEYWORD_ATTACH_BLOCKLIST.has(fold(x)));
  const biz = (item.merged_business_keywords || [])
    .map((x) => normalizeQueryValue(x))
    .filter((x) => x && x.length >= 2 && !KEYWORD_ATTACH_BLOCKLIST.has(fold(x)));
  return {
    tech: tech.slice(0, m),
    business: biz.slice(0, m),
  };
}

/** Phrase projet raccourcie pour requêtes naturelles (sans tout quoter). */
function compressProjectPhrase(projectName) {
  let s = normalizeQueryValue(projectName);
  s = s.replace(/\b(de|du|des|la|le|les|d'|l')\b/gi, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  const parts = s.split(/\s+/).filter((w) => w.length > 1).slice(0, 6);
  return parts.join(' ');
}

function isGenericProjectToken(name) {
  const t = fold(normalizeQueryValue(name));
  if (t.length < 2) return true;
  if (PLATFORM_ROOT_LABELS.has(t)) return true;
  if (GENERIC_SOLO_TOKENS.has(t)) return true;
  return false;
}

const TECH_DENSE_TOKENS = new Set([
  'n8n',
  'notion',
  'airtable',
  'shopify',
  'hardware',
  'electronique',
  'embarque',
  'embarqué',
  'prototype',
  'sdk',
  'api',
  'iot',
  'saas',
  'no-code',
  'nocode',
  'low-code',
  'automatisation',
  'intégration',
  'integration',
  'workflow',
  'kubernetes',
  'docker',
]);

function countTechDenseTokens(text) {
  const t = fold(normalizeQueryValue(text));
  let n = 0;
  for (const w of t.split(/\s+/)) {
    const x = w.replace(/[^a-z0-9-]/g, '');
    if (TECH_DENSE_TOKENS.has(x) || TECH_DENSE_TOKENS.has(w)) n++;
  }
  return n;
}

/** Requête trop exigeante pour moteur dégradé. */
function isTooSpecific(query) {
  const q = normalizeQueryValue(query);
  const tokens = q.split(/\s+/).filter(Boolean);
  const wc = tokens.length;
  const quotes = (q.match(/"[^"]+"/g) || []).length;
  if (wc > 4) return true;
  if (quotes >= 2) return true;
  if (countTechDenseTokens(q) >= 3) return true;
  if (quotes >= 1 && wc >= 4) return true;
  return false;
}

/** Allège une requête rejetée (retirer quotes, tronquer). */
function simplifyQuery(query) {
  let q = normalizeQueryValue(query).replace(/"[^"]*"/g, (m) => m.replace(/"/g, '').trim());
  q = q.replace(/\s+/g, ' ').trim();
  const parts = q.split(/\s+/).filter(Boolean).slice(0, 3);
  return parts.join(' ');
}

/** 1 = très simple … 5 = lourd (debug). */
function queryComplexity(query) {
  const q = normalizeQueryValue(query);
  const wc = q.split(/\s+/).filter(Boolean).length;
  const quotes = (q.match(/"[^"]+"/g) || []).length;
  const td = countTechDenseTokens(q);
  let c = 1;
  if (wc >= 3) c++;
  if (wc >= 5) c++;
  if (quotes >= 1) c++;
  if (quotes >= 2) c++;
  if (td >= 2) c++;
  return Math.min(5, c);
}

/**
 * Score V4 : bonus discovery / requêtes courtes ; malus longueur / techno dense / trop de quotes.
 */
function scoreCandidateQuery(queryObj, item) {
  let s = Number(queryObj.baseScore != null ? queryObj.baseScore : 45);
  const q = normalizeQueryValue(queryObj.text);
  const tokens = q.split(/\s+/).filter(Boolean);
  const nonOp = tokens.filter((t) => !/^site:/i.test(t));
  const wc = nonOp.length;
  const quotes = (q.match(/"[^"]+"/g) || []).length;

  if (queryObj.layer === 0) s += 24;
  if (queryObj.kind && String(queryObj.kind).indexOf('discovery_') === 0) s += 18;

  if (wc <= 1) s += 14;
  else if (wc === 2) s += 12;
  else if (wc === 3) s += 6;
  else if (wc === 4) s -= 4;
  else s -= 14;

  if (quotes >= 2) s -= 14;
  else if (quotes === 1) s -= 5;

  const td = countTechDenseTokens(q);
  if (td >= 3) s -= 16;
  else if (td === 2) s -= 8;
  else if (td === 1) s -= 2;

  if (/site:linkedin\.com/i.test(q)) s += 7;

  const city = fold(stripDept(item.city_name || item.city || ''));
  if (city && fold(q).includes(city)) s += 5;

  if (q.length > 85) s -= 6;

  return Math.round(s);
}

/** Quota « discovery » : entreprise + contexte secteur faible (pas l’identité prénom). */
function isDiscoveryKind(k) {
  return k === 'discovery_company' || k === 'discovery_sector';
}

function isIdentityContextKind(k) {
  return (
    k === 'discovery_identity' ||
    k === 'identity_broad' ||
    k === 'identity_context' ||
    k === 'identity_strict' ||
    k === 'indie_hint'
  );
}

function isCompanyBucketKind(k) {
  return (
    k === 'discovery_company' ||
    k === 'company_broad' ||
    k === 'company_context' ||
    k === 'company_exact' ||
    k === 'brand_broad' ||
    k === 'brand_exact' ||
    k === 'domain_broad' ||
    k === 'domain_context' ||
    k === 'domain_exact'
  );
}

function quotaTargets(maxQ) {
  if (maxQ >= 7) return { discovery: 2, identity_ctx: 2, company: 1, linkedin: 1 };
  if (maxQ === 6) return { discovery: 2, identity_ctx: 2, company: 1, linkedin: 1 };
  if (maxQ === 5) return { discovery: 2, identity_ctx: 2, company: 1, linkedin: 0 };
  if (maxQ === 4) return { discovery: 2, identity_ctx: 2, company: 0, linkedin: 0 };
  if (maxQ === 3) return { discovery: 2, identity_ctx: 1, company: 0, linkedin: 0 };
  if (maxQ === 2) return { discovery: 2, identity_ctx: 0, company: 0, linkedin: 0 };
  if (maxQ === 1) return { discovery: 1, identity_ctx: 0, company: 0, linkedin: 0 };
  return { discovery: 0, identity_ctx: 0, company: 0, linkedin: 0 };
}

/**
 * Sélection diverse V2 : quotas discovery / identité / entreprise / LinkedIn.
 */
function selectDiverseQueriesV2(sortedByScoreDesc, maxQ) {
  const q = quotaTargets(maxQ);
  const selected = [];
  const seen = new Set();

  const take = (pred, limit) => {
    let n = 0;
    for (const c of sortedByScoreDesc) {
      if (selected.length >= maxQ || n >= limit) break;
      const k = fold(normalizeQueryValue(c.text));
      if (!k || seen.has(k)) continue;
      if (!pred(c)) continue;
      seen.add(k);
      selected.push(c);
      n++;
    }
  };

  take((c) => isDiscoveryKind(c.kind), q.discovery);
  take((c) => isIdentityContextKind(c.kind) && !/site:linkedin\.com/i.test(c.text), q.identity_ctx);
  take((c) => isCompanyBucketKind(c.kind) && !/site:linkedin\.com/i.test(c.text), q.company);
  take((c) => /site:linkedin\.com/i.test(c.text), q.linkedin);

  for (const c of sortedByScoreDesc) {
    if (selected.length >= maxQ) break;
    const k = fold(normalizeQueryValue(c.text));
    if (!k || seen.has(k)) continue;
    seen.add(k);
    selected.push(c);
  }

  return selected;
}

/** Ancienne sélection (fallback interne si besoin). */
function selectDiverseQueries(sortedByScoreDesc, maxQ) {
  return selectDiverseQueriesV2(sortedByScoreDesc, maxQ);
}

function addCandidate(out, text, meta) {
  const t = normalizeQueryValue(text);
  if (!t) return;
  out.push({
    text: t,
    layer: meta.layer,
    kind: meta.kind,
    baseScore: meta.baseScore != null ? meta.baseScore : 50,
    rules: meta.rules || [],
    patterns: meta.patterns || [],
    tier: meta.tier != null ? meta.tier : meta.layer,
  });
}

/**
 * Layer 0 — ENTITY DISCOVERY : requêtes très simples pour moteur dégradé / CAPTCHA.
 * Pas de guillemets, peu de mots, pas de techno lourde.
 */
function buildDiscoveryQueries(m, ctx) {
  const out = [];
  const { companies, city, sector, has } = ctx;
  const deptLabel = departmentSearchLabel(m.department_code);
  const secShort = sectorDiscoveryToken(sector);
  const regFold = fold(regionFromDepartment(m.department_code));

  const patCo = ['COMPANY_NAME_IN_DESCRIPTION'];
  const patId = ['FIRST_NAME + INITIAL + CITY → GOOGLE'];
  const patSe = ['SECTOR + LOCATION / CLUSTER MATCH'];

  if (companies.length) {
    const c0 = normalizeQueryValue(companies[0]);
    if (c0) {
      addCandidate(out, c0.replace(/\s+/g, ' ').trim().toLowerCase(), {
        layer: 0,
        kind: 'discovery_company',
        baseScore: 96,
        rules: ['discovery company brut'],
        patterns: patCo,
        tier: 0,
      });
      addCandidate(out, fold(c0), {
        layer: 0,
        kind: 'discovery_company',
        baseScore: 94,
        rules: ['discovery company sans accent'],
        patterns: patCo,
        tier: 0,
      });
      const variants = normalizeCompanyNameVariants(c0);
      for (const v of variants) {
        const low = v.toLowerCase();
        if (low.length >= 2 && low.length <= 32) {
          addCandidate(out, low, {
            layer: 0,
            kind: 'discovery_company',
            baseScore: 92,
            rules: ['discovery company variant'],
            patterns: patCo,
            tier: 0,
          });
        }
      }
      const spacedName = c0
        .replace(/[''´`]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
      if (spacedName.length >= 3 && spacedName !== fold(c0)) {
        addCandidate(out, spacedName, {
          layer: 0,
          kind: 'discovery_company',
          baseScore: 93,
          rules: ['discovery company espacé (apostrophe → espace)'],
          patterns: patCo,
          tier: 0,
        });
      }
      const compact = c0.replace(/[''´`]/g, '').replace(/\s+/g, '').toLowerCase();
      if (compact.length >= 3) {
        for (const tail of ['entreprise', 'eau', 'iot']) {
          addCandidate(out, compact + ' ' + tail, {
            layer: 0,
            kind: 'discovery_company',
            baseScore: 85,
            rules: ['discovery company + mot simple'],
            patterns: patCo,
            tier: 0,
          });
        }
      }
    }
  }

  const fn = normalizeQueryValue(m.merged_author_first_name || m.author_first_name);
  if (fn && fn.length >= 2) {
    const f = fold(fn);
    /** Pas de requête « prénom seul » si une société est connue (évite bruit type Simon US). */
    if (f.length >= 3 && !companies.length) {
      addCandidate(out, f, {
        layer: 0,
        kind: 'discovery_identity',
        baseScore: 88,
        rules: ['discovery prénom seul'],
        patterns: patId,
        tier: 0,
      });
    }
    if (city) {
      addCandidate(out, f + ' ' + fold(city), {
        layer: 0,
        kind: 'discovery_identity',
        baseScore: 90,
        rules: ['discovery prénom + ville'],
        patterns: patId,
        tier: 0,
      });
    }
    if (deptLabel) {
      addCandidate(out, f + ' ' + deptLabel, {
        layer: 0,
        kind: 'discovery_identity',
        baseScore: 86,
        rules: ['discovery prénom + département'],
        patterns: patId,
        tier: 0,
      });
    }
  }

  const idLine = ctx.idBroad || identityBroadString(m);
  /** Prénom + initiale seulement avec ville (évite requêtes trop larges si société connue). */
  if (idLine && city && (!fn || idLine !== fold(fn))) {
    addCandidate(out, idLine + ' ' + fold(city), {
      layer: 0,
      kind: 'discovery_identity',
      baseScore: companies.length ? 78 : 84,
      rules: ['discovery prénom + initiale + ville'],
      patterns: patId,
      tier: 0,
    });
  }

  if (secShort && city) {
    addCandidate(out, secShort + ' ' + fold(city), {
      layer: 0,
      kind: 'discovery_sector',
      baseScore: 70,
      rules: ['discovery secteur + ville'],
      patterns: has('SECTOR + LOCATION / CLUSTER MATCH') ? patSe : patSe,
      tier: 0,
    });
  }
  if (secShort && regFold && regFold.length >= 3) {
    addCandidate(out, secShort + ' ' + regFold, {
      layer: 0,
      kind: 'discovery_sector',
      baseScore: 66,
      rules: ['discovery secteur + région'],
      patterns: patSe,
      tier: 0,
    });
  }

  return out;
}

function buildCompanyQueries(m, ctx) {
  const out = [];
  const { companies, city, region, has } = ctx;
  const pat = ['COMPANY_NAME_IN_DESCRIPTION'];
  if (!companies.length) return out;

  for (const c of companies.slice(0, 2)) {
    const variants = normalizeCompanyNameVariants(c);
    const sp = ctx.sectorShort ? normalizeQueryValue(ctx.sectorShort) : '';

    for (const v of variants) {
      if (v.length < 3) continue;
      addCandidate(out, v, {
        layer: 1,
        kind: 'company_broad',
        baseScore: 62,
        rules: ['company broad variant'],
        patterns: pat,
        tier: 1,
      });
      if (city) {
        addCandidate(out, v + ' ' + fold(city), {
          layer: 1,
          kind: 'company_broad',
          baseScore: 68,
          rules: ['company broad + ville'],
          patterns: pat,
          tier: 1,
        });
      }
      if (region) {
        addCandidate(out, v + ' ' + fold(region), {
          layer: 1,
          kind: 'company_context',
          baseScore: 64,
          rules: ['company broad + région'],
          patterns: pat,
          tier: 2,
        });
      }
      if (sp) {
        addCandidate(out, v + ' ' + sp, {
          layer: 2,
          kind: 'company_context',
          baseScore: 66,
          rules: ['company + secteur'],
          patterns: pat,
          tier: 2,
        });
      }
      if (ctx.kw.tech[0]) {
        addCandidate(out, v + ' ' + normalizeQueryValue(ctx.kw.tech[0]), {
          layer: 2,
          kind: 'company_context',
          baseScore: 65,
          rules: ['company + tech keyword'],
          patterns: pat,
          tier: 2,
        });
      }
    }

    const qExact = quoteTerm(normalizeQueryValue(c));
    addCandidate(out, qExact, {
      layer: 3,
      kind: 'company_exact',
      baseScore: 72,
      rules: ['company exact quoted'],
      patterns: pat,
      tier: 3,
    });
    if (city) {
      addCandidate(out, qExact + ' ' + quoteTerm(city), {
        layer: 3,
        kind: 'company_exact',
        baseScore: 74,
        rules: ['company exact + ville'],
        patterns: pat,
        tier: 3,
      });
    }
    addCandidate(out, 'site:linkedin.com ' + qExact, {
      layer: 3,
      kind: 'identity_linkedin',
      baseScore: 70,
      rules: ['company LinkedIn validation'],
      patterns: pat,
      tier: 3,
    });

    const patBoost = pat.concat(['COMPANY_GEO_VERTICAL_BOOST_V6']);
    const geoVert = [
      ['france', 73],
      ['bretagne', 72],
      ['eau', 74],
      ['startup', 71],
      ['iot', 73],
    ];
    for (const [suffix, bs] of geoVert) {
      addCandidate(out, qExact + ' ' + suffix, {
        layer: 2,
        kind: 'company_context_boost',
        baseScore: bs,
        rules: ['company quoted + ' + suffix + ' (désambiguïsation FR / verticale)'],
        patterns: patBoost,
        tier: 2,
      });
    }
  }
  return out;
}

function buildBrandQueries(m, ctx) {
  const out = [];
  const { brands, companies, city, region } = ctx;
  for (const b of brands.slice(0, 2)) {
    const name = normalizeQueryValue(b);
    if (!name || companies.some((c) => fold(c) === fold(name))) continue;
    if (PLATFORM_ROOT_LABELS.has(fold(name)) || GENERIC_SOLO_TOKENS.has(fold(name))) continue;
    const variants = normalizeCompanyNameVariants(name);
    const pat = ['COMPANY_NAME_IN_DESCRIPTION'];
    for (const v of variants.slice(0, 4)) {
      addCandidate(out, v, { layer: 1, kind: 'brand_broad', baseScore: 58, rules: ['marque broad'], patterns: pat, tier: 2 });
      if (city) {
        addCandidate(out, v + ' ' + fold(city), {
          layer: 2,
          kind: 'brand_broad',
          baseScore: 62,
          rules: ['marque + ville'],
          patterns: pat,
          tier: 2,
        });
      }
    }
    const qn = quoteTerm(name);
    addCandidate(out, qn, { layer: 3, kind: 'brand_exact', baseScore: 66, rules: ['marque exact'], patterns: pat, tier: 3 });
    if (city) addCandidate(out, qn + ' ' + quoteTerm(city), { layer: 3, kind: 'brand_exact', baseScore: 68, rules: ['marque + ville exact'], patterns: pat, tier: 3 });
    addCandidate(out, 'site:linkedin.com ' + qn, {
      layer: 3,
      kind: 'identity_linkedin',
      baseScore: 68,
      rules: ['marque LinkedIn'],
      patterns: pat,
      tier: 3,
    });
  }
  return out;
}

function buildDomainQueries(m, ctx) {
  const out = [];
  const { companyDomains, city, kw } = ctx;
  for (const host of companyDomains.slice(0, 2)) {
    const pat = ['DETECTION_URL_IN_DESCRIPTION'];
    const brand = host.split('.')[0];
    addCandidate(out, fold(brand), {
      layer: 1,
      kind: 'domain_broad',
      baseScore: 60,
      rules: ['slug domaine broad'],
      patterns: pat,
      tier: 2,
    });
    if (city) {
      addCandidate(out, fold(brand) + ' ' + fold(city), {
        layer: 2,
        kind: 'domain_context',
        baseScore: 64,
        rules: ['slug + ville'],
        patterns: pat,
        tier: 2,
      });
    }
    if (kw.tech[0]) {
      addCandidate(out, fold(brand) + ' ' + normalizeQueryValue(kw.tech[0]), {
        layer: 2,
        kind: 'domain_context',
        baseScore: 62,
        rules: ['slug + stack'],
        patterns: pat,
        tier: 2,
      });
    }
    addCandidate(out, quoteTerm(host), { layer: 3, kind: 'domain_exact', baseScore: 66, rules: ['domaine quoted'], patterns: pat, tier: 3 });
    addCandidate(out, 'site:linkedin.com ' + quoteTerm(brand), {
      layer: 3,
      kind: 'identity_linkedin',
      baseScore: 64,
      rules: ['slug LinkedIn'],
      patterns: pat,
      tier: 3,
    });
  }
  return out;
}

function buildProjectQueries(m, ctx) {
  const out = [];
  const { projects, city, region, fn, has, kw } = ctx;
  const idBroad = ctx.idBroad || identityBroadString(m);
  const idQuoted = ctx.idQuotedStr;
  const idDisplayQ = ctx.idDisplayQ;
  if (!projects.length) return out;

  const projMatch = has('PROJECT_NAME + FIRST_NAME_MATCH');
  const patProj = projMatch
    ? ['PROJECT_NAME + FIRST_NAME_MATCH']
    : has('PROJECT_NAME_NOT_COMPANY')
      ? ['PROJECT_NAME_NOT_COMPANY']
      : ['PROJECT_NAME_NOT_COMPANY'];

  for (const p of projects.slice(0, 2)) {
    const pname = normalizeQueryValue(p);
    if (!pname) continue;
    const descriptive = isDescriptiveProjectName(pname);
    const shortTok = fold(pname).split(/\s+/)[0];
    const generic = !descriptive && isGenericProjectToken(pname);

    if (!descriptive) {
      addCandidate(out, fold(pname), {
        layer: 1,
        kind: 'project_broad',
        baseScore: generic ? 52 : 64,
        rules: ['projet token broad'],
        patterns: patProj,
        tier: 3,
      });
      if (!generic) {
        addCandidate(out, fold(pname) + ' startup', {
          layer: 2,
          kind: 'project_context',
          baseScore: 58,
          rules: ['projet + startup'],
          patterns: patProj,
          tier: 3,
        });
        addCandidate(out, 'site:linkedin.com ' + fold(pname), {
          layer: 3,
          kind: 'identity_linkedin',
          baseScore: 62,
          rules: ['projet LinkedIn'],
          patterns: patProj,
          tier: 3,
        });
      }
      if (fn && idBroad) {
        addCandidate(out, fold(pname) + ' ' + idBroad, {
          layer: 2,
          kind: 'project_context',
          baseScore: 72,
          rules: ['projet + identité broad'],
          patterns: patProj,
          tier: 3,
        });
      }
      const iq = idDisplayQ || idQuoted;
      if (iq) {
        addCandidate(out, quoteTerm(pname) + ' ' + iq, {
          layer: 3,
          kind: 'project_exact',
          baseScore: 76,
          rules: ['projet + identité strict'],
          patterns: patProj,
          tier: 3,
        });
        addCandidate(out, 'site:linkedin.com ' + quoteTerm(pname) + ' ' + iq, {
          layer: 3,
          kind: 'identity_linkedin',
          baseScore: 72,
          rules: ['projet + identité LinkedIn'],
          patterns: patProj,
          tier: 3,
        });
      }
      if (city) {
        addCandidate(out, fold(pname) + ' ' + fold(city), {
          layer: 2,
          kind: 'project_context',
          baseScore: 66,
          rules: ['projet + ville'],
          patterns: patProj,
          tier: 3,
        });
      }
    } else {
      const core = compressProjectPhrase(pname);
      const tech1 = kw.tech[0] ? normalizeQueryValue(kw.tech[0]) : 'electronique';
      if (idBroad) {
        addCandidate(out, idBroad + ' ' + core + ' ' + tech1, {
          layer: 2,
          kind: 'project_context',
          baseScore: 74,
          rules: ['projet descriptif naturel + identité + tech'],
          patterns: patProj,
          tier: 3,
        });
        addCandidate(out, idBroad + ' prototype ' + tech1, {
          layer: 2,
          kind: 'project_context',
          baseScore: 68,
          rules: ['identité + prototype + tech'],
          patterns: patProj,
          tier: 3,
        });
      }
      if (city) {
        addCandidate(out, core + ' ' + fold(city), {
          layer: 1,
          kind: 'project_broad',
          baseScore: 62,
          rules: ['projet descriptif + ville'],
          patterns: patProj,
          tier: 3,
        });
        addCandidate(out, core + ' ' + tech1 + ' ' + fold(city), {
          layer: 2,
          kind: 'project_context',
          baseScore: 70,
          rules: ['projet + tech + ville'],
          patterns: patProj,
          tier: 3,
        });
      }
      if (idBroad) {
        addCandidate(out, core + ' ' + idBroad, {
          layer: 2,
          kind: 'project_context',
          baseScore: 66,
          rules: ['projet descriptif + identité broad'],
          patterns: patProj,
          tier: 3,
        });
      }
      if (region) {
        addCandidate(out, core + ' ' + fold(region), {
          layer: 2,
          kind: 'project_context',
          baseScore: 58,
          rules: ['projet + région'],
          patterns: patProj,
          tier: 3,
        });
      }
    }
  }
  return out;
}

function buildIdentityQueries(m, ctx) {
  const out = [];
  const {
    city,
    region,
    has,
    idQuotedStr,
    idDisplayQ,
    sector,
    kw,
    userFreelancer,
    bigCity,
    platformRoots,
  } = ctx;

  const idBroad = ctx.idBroad || identityBroadString(m);
  const displayBroad = identityBroadFromDisplay(m);
  const broad = displayBroad && displayBroad.length > idBroad.length ? displayBroad : idBroad;

  const wantIdentity =
    has('FIRST_NAME + INITIAL + CITY → GOOGLE') ||
    has('FIRST_NAME + INITIAL + CITY → LINKEDIN') ||
    userFreelancer;

  if (!wantIdentity || !broad) return out;

  const patG = ['FIRST_NAME + INITIAL + CITY → GOOGLE'];
  const patL = ['FIRST_NAME + INITIAL + CITY → LINKEDIN'];

  const enrich = [];
  const sp = sectorPhrase(sector);
  if (sp) enrich.push(sp);
  for (const t of kw.tech) enrich.push(t);
  for (const b of kw.business) enrich.push(b);
  for (const pr of platformRoots || []) {
    if (!enrich.some((x) => fold(x) === fold(pr))) enrich.push(pr);
  }
  const enrichPick = enrich.filter((x) => x && !GENERIC_SOLO_TOKENS.has(fold(x))).slice(0, 4);

  if (city) {
    addCandidate(out, broad + ' ' + fold(city), {
      layer: 1,
      kind: 'identity_broad',
      baseScore: 72,
      rules: ['identité broad + ville'],
      patterns: patG,
      tier: 4,
    });
    addCandidate(out, broad + ' ' + fold(city) + ' linkedin', {
      layer: 2,
      kind: 'identity_context',
      baseScore: 66,
      rules: ['identité + ville + linkedin mot-clé web'],
      patterns: patG,
      tier: 4,
    });
  }
  if (region) {
    addCandidate(out, broad + ' ' + fold(region), {
      layer: 2,
      kind: 'identity_context',
      baseScore: 62,
      rules: ['identité + région'],
      patterns: patG,
      tier: 4,
    });
  }

  for (const ex of enrichPick) {
    const piece = normalizeQueryValue(ex);
    if (!piece || fold(piece).length < 2) continue;
    if (city) {
      addCandidate(out, broad + ' ' + fold(city) + ' ' + piece, {
        layer: 2,
        kind: 'identity_context',
        baseScore: bigCity ? 76 : 70,
        rules: [bigCity ? 'grande ville: identité + contexte' : 'identité + ville + mot-clé'],
        patterns: patG,
        tier: 5,
      });
    } else {
      addCandidate(out, broad + ' ' + piece, {
        layer: 2,
        kind: 'identity_context',
        baseScore: 58,
        rules: ['identité + mot-clé (sans ville)'],
        patterns: patG,
        tier: 5,
      });
    }
  }

  const iq = idDisplayQ || idQuotedStr;
  if (iq && city) {
    addCandidate(out, iq + ' ' + quoteTerm(city), {
      layer: 3,
      kind: 'identity_strict',
      baseScore: 68,
      rules: ['identité quoted + ville'],
      patterns: patG,
      tier: 5,
    });
    addCandidate(out, 'site:linkedin.com ' + iq + ' ' + fold(city), {
      layer: 3,
      kind: 'identity_linkedin',
      baseScore: 72,
      rules: ['LinkedIn + identité quoted + ville (sans quote ville)'],
      patterns: patL,
      tier: 5,
    });
  }

  if ((platformRoots || []).includes('shopify') && city) {
    addCandidate(out, broad + ' ' + fold(city) + ' shopify', {
      layer: 2,
      kind: 'identity_context',
      baseScore: 74,
      rules: ['identité + ville + shopify (contexte plateforme)'],
      patterns: patG,
      tier: 5,
    });
    addCandidate(out, 'développeur shopify ' + fold(city), {
      layer: 2,
      kind: 'sector_context',
      baseScore: 58,
      rules: ['rôle + shopify + ville'],
      patterns: ['SECTOR + LOCATION / CLUSTER MATCH'],
      tier: 6,
    });
    addCandidate(out, fold(city) + ' intégration sdk shopify', {
      layer: 1,
      kind: 'sector_context',
      baseScore: 52,
      rules: ['ville + intégration shopify'],
      patterns: ['SECTOR + LOCATION / CLUSTER MATCH'],
      tier: 6,
    });
  }

  return out;
}

function buildSectorQueries(m, ctx) {
  const out = [];
  const { city, region, sector, has, kw } = ctx;
  if (!has('SECTOR + LOCATION / CLUSTER MATCH') || sector === 'unknown' || !city) return out;
  const sp = sectorPhrase(sector);
  if (!sp) return out;
  const pat = ['SECTOR + LOCATION / CLUSTER MATCH'];
  const spNorm = normalizeQueryValue(sp);

  addCandidate(out, fold(spNorm) + ' ' + fold(city), {
    layer: 2,
    kind: 'sector_context',
    baseScore: 54,
    rules: ['cluster secteur + ville'],
    patterns: pat,
    tier: 6,
  });
  if (region) {
    addCandidate(out, fold(spNorm) + ' ' + fold(region), {
      layer: 2,
      kind: 'sector_context',
      baseScore: 50,
      rules: ['cluster secteur + région'],
      patterns: pat,
      tier: 6,
    });
  }
  if (kw.tech[0]) {
    addCandidate(out, fold(spNorm) + ' ' + normalizeQueryValue(kw.tech[0]) + ' ' + fold(city), {
      layer: 2,
      kind: 'sector_context',
      baseScore: 56,
      rules: ['cluster secteur + stack + ville'],
      patterns: pat,
      tier: 6,
    });
  }
  addCandidate(out, fold(spNorm) + ' ' + fold(city) + ' entreprise', {
    layer: 1,
    kind: 'sector_context',
    baseScore: 48,
    rules: ['cluster large'],
    patterns: pat,
    tier: 7,
  });
  return out;
}

function buildLowSignalIndieQueries(m, ctx) {
  const out = [];
  const { lowSignal, genericLead, city, idQuotedStr, idDisplayQ, kw } = ctx;
  if (!lowSignal || genericLead) return out;
  const idBroad = ctx.idBroad || identityBroadString(m);
  if (!idBroad || !city) return out;

  const hints = (m.merged_search_hint_tokens || [])
    .map((x) => normalizeQueryValue(x))
    .filter((x) => x.length >= 3 && x.length <= 40 && !GENERIC_SOLO_TOKENS.has(fold(x)))
    .slice(0, 3);

  const pat = ['LOW_SIGNAL_TECH_PROJECT', 'INDIE / SIDE PROJECT / NON OSINTABLE'];

  for (const h of hints) {
    addCandidate(out, idBroad + ' ' + fold(city) + ' ' + h, {
      layer: 2,
      kind: 'indie_hint',
      baseScore: 56,
      rules: ['indie: identité broad + ville + hint'],
      patterns: pat,
      tier: 7,
    });
  }
  if (kw.tech[0]) {
    addCandidate(out, idBroad + ' ' + fold(city) + ' ' + normalizeQueryValue(kw.tech[0]), {
      layer: 2,
      kind: 'indie_hint',
      baseScore: 58,
      rules: ['indie: identité + ville + tech'],
      patterns: pat,
      tier: 7,
    });
    addCandidate(out, idBroad + ' app ' + fold(city), {
      layer: 1,
      kind: 'indie_hint',
      baseScore: 48,
      rules: ['indie: identité + app + ville'],
      patterns: pat,
      tier: 7,
    });
  }
  return out;
}

/**
 * Query builder V4 : layer0 discovery → layer1 broad → layer2 context → layer3 exact ;
 * quotas discovery / identité / company / LinkedIn ; option fallbackOnly (layer0+1).
 */
function buildCandidateSearchQueries(m, opts) {
  const fallbackOnly = opts && opts.fallbackOnly === true;
  const notes = [];
  const rejected = [];
  const rejectedTooSpecific = [];
  const byLayer = { 0: [], 1: [], 2: [], 3: [] };
  const depth = m.classified_search_depth || 'none';
  const maxQ = depthToMaxQueries(depth);
  const patterns = patternsSet(m);
  const has = (code) => patterns.has(code);

  const companies = (m.merged_company_name_candidates || []).map((x) => normalizeQueryValue(x)).filter(Boolean);
  const brands = (m.merged_explicit_brands || []).map((x) => normalizeQueryValue(x)).filter(Boolean);
  const projects = (m.merged_project_name_candidates || []).map((x) => normalizeQueryValue(x)).filter(Boolean);
  const allDomains = (m.merged_domains || []).map(normDomain).filter(Boolean);
  const companyDomains = filterCompanyDomains(allDomains);
  const platformRoots = platformContextRootsFromDomains(allDomains);

  const city = stripDept(m.city_name || m.city || '');
  const dept = m.department_code != null ? String(m.department_code).replace(/\D/g, '').slice(0, 3) : '';
  const region = regionFromDepartment(m.department_code);
  const sector = m.merged_sector_guess || 'unknown';
  const sectorShort = sectorPhrase(sector);

  const idQuotedStr = identityQuotedFirstInitial(m);
  const idDisplayQ = quotedIdentityFromDisplay(m);
  const idBroad = identityBroadString(m);
  const cityFolded = fold(city);
  const bigCity = BIG_CITIES_FOLD.has(cityFolded);

  const lowSignal =
    has('LOW_SIGNAL_TECH_PROJECT') ||
    has('INDIE / SIDE PROJECT / NON OSINTABLE') ||
    m.classified_mission_type === 'indie_project';
  const genericLead = has('GENERIC_LEAD_GEN_NO_IDENTITY');
  const userFreelancer = has('USER_IS_FREELANCER');

  const kw = pickKeywordsForContext(m, 2);

  const fn = normalizeQueryValue(m.merged_author_first_name || m.author_first_name);

  const ctx = {
    companies,
    brands,
    projects,
    companyDomains,
    allDomains,
    city,
    region,
    dept,
    sector,
    sectorShort,
    patterns,
    has,
    kw,
    lowSignal,
    genericLead,
    userFreelancer,
    bigCity,
    platformRoots,
    idBroad,
    idQuotedStr,
    idDisplayQ,
    fn,
  };

  notes.push(
    'Query builder V4 : layer0=discovery (SearXNG dégradé), puis 1=broad, 2=contexte, 3=exact ; quotas + selectDiverseQueriesV2',
  );
  if (fallbackOnly) {
    notes.push('Mode fallbackOnly : pool restreint aux layers 0 et 1 (discovery + broad)');
  }
  if (userFreelancer) {
    notes.push('USER_IS_FREELANCER : identité broad + contexte métier (pas de freelance générique)');
  }
  if (allDomains.length && !companyDomains.length) {
    notes.push('Domaines uniquement plateforme → contexte tech, pas de pseudo-entreprise sur le SLD');
  }

  let pool = [];

  pool = pool.concat(buildDiscoveryQueries(m, ctx));
  if (companies.length) pool = pool.concat(buildCompanyQueries(m, ctx));
  pool = pool.concat(buildBrandQueries(m, ctx));
  if (companyDomains.length) pool = pool.concat(buildDomainQueries(m, ctx));
  if (projects.length) pool = pool.concat(buildProjectQueries(m, ctx));
  pool = pool.concat(buildIdentityQueries(m, ctx));
  if (!genericLead) {
    pool = pool.concat(buildSectorQueries(m, ctx));
    pool = pool.concat(buildLowSignalIndieQueries(m, ctx));
  } else {
    notes.push('GENERIC_LEAD_GEN_NO_IDENTITY : pas de cluster / indie');
  }

  if (!fallbackOnly) {
    for (const mq of m.merged_search_queries || []) {
      const t = normalizeQueryValue(mq);
      if (t.length < 8 || t.length > 200) {
        rejected.push({ query: t || String(mq), reason: 'merged_search_queries: longueur' });
        continue;
      }
      if (isWeakGenericQuery(t)) {
        rejected.push({ query: t, reason: 'merged_search_queries: weak_generic' });
        continue;
      }
      pool.push({
        text: t,
        layer: 2,
        kind: 'merged_passthrough',
        baseScore: 48,
        rules: ['merged_search_queries filtrée'],
        patterns: ['merged_search_queries'],
        tier: 4,
      });
    }
  }

  if (fallbackOnly) {
    pool = pool.filter((e) => e.layer === 0 || e.layer === 1);
  }

  const cleaned = [];
  for (let entry of pool) {
    let t = normalizeQueryValue(entry.text);
    if (t.length < 2 || t.length > 220) {
      rejected.push({ query: t, reason: 'too_short_or_long' });
      continue;
    }
    if (isWeakGenericQuery(t)) {
      rejected.push({ query: t, reason: 'weak_generic_query' });
      continue;
    }
    if (entry.layer !== 0 && isTooSpecific(t)) {
      const simp = simplifyQuery(t);
      rejectedTooSpecific.push({
        query: t,
        reason: 'too_specific',
        complexity: queryComplexity(t),
        simplified_attempt: simp || null,
      });
      if (simp && simp.length >= 4 && simp !== t && !isTooSpecific(simp) && !isWeakGenericQuery(simp)) {
        t = simp;
        entry = {
          ...entry,
          text: t,
          rules: (entry.rules || []).concat(['simplified from too_specific']),
        };
      } else {
        continue;
      }
    }

    const row = { ...entry, text: t };
    row.score = scoreCandidateQuery(row, m);
    row.complexity = queryComplexity(t);
    cleaned.push(row);
    const L = row.layer != null ? row.layer : 2;
    if (byLayer[L]) byLayer[L].push({ query: t, kind: row.kind, score: row.score, complexity: row.complexity });
  }

  let deduped = dedupeQueries(cleaned);
  for (const e of deduped) {
    e.score = scoreCandidateQuery(e, m);
    e.complexity = queryComplexity(e.text);
  }

  deduped.sort((a, b) => (b.score || 0) - (a.score || 0));

  const capped = selectDiverseQueriesV2(deduped, maxQ);

  const keptExplain = capped.map((q) => ({
    query: q.text,
    layer: q.layer,
    kind: q.kind,
    score: q.score,
    tier: q.tier,
    complexity: q.complexity,
    rules: (q.rules || []).join('; '),
    patterns: q.patterns || [],
  }));

  notes.push(`Profondeur ${depth} → ${capped.length}/${maxQ} requêtes (quotas V2) sur ${deduped.length} candidates`);

  const queryObjects = capped.map((q) => ({
    text: q.text,
    reasons: (q.rules || []).concat(['kind:' + (q.kind || ''), 'layer:' + String(q.layer || ''), 'cpx:' + String(q.complexity || '')]),
    patterns: q.patterns || [],
    priority: q.score || 0,
    tier: q.tier != null ? q.tier : q.layer,
    query_kind: q.kind,
    query_layer: q.layer,
    query_complexity: q.complexity,
  }));

  return {
    queries: queryObjects,
    queryDebug: {
      built: deduped.length,
      used: capped.length,
      maxQ,
      notes,
      rejected: rejected.slice(0, 32),
      rejected_too_specific: rejectedTooSpecific.slice(0, 24),
      kept: keptExplain,
      layers_preview: byLayer,
      layer0: byLayer[0] || [],
      query_builder_version: 4,
      fallback_only_mode: fallbackOnly,
    },
  };
}

function inferCandidateType(url, title) {
  const u = fold(url);
  const t = fold(title);
  if (/linkedin\.com\/in\//i.test(url)) return 'person';
  if (/linkedin\.com\/company\//i.test(url)) return 'company';
  if (/facebook\.com|instagram\.com|twitter\.com|x\.com\//i.test(url)) return 'unknown';
  if (t.includes('linkedin') && u.includes('linkedin')) return 'person';
  return 'company';
}

function hostFromUrl(url) {
  try {
    return new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
  } catch (_) {
    return '';
  }
}

// ---------------------------------------------------------------------------
// Post-traitement SearXNG : normalisation, scoring 0–100, top candidats
// ---------------------------------------------------------------------------

/**
 * @param {string} s
 * @returns {string}
 */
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

function normalizeBrandLikeValue(value) {
  return normalizeText(String(value || '')).replace(/\s+/g, '');
}
function normalizeCompanyStrict(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[\u2018\u2019\u201A\u2032\u0060]/g, "'")
    .replace(/[^a-z0-9']/g, '')
    .trim();
}

function isDictionaryNoiseDomain(url) {
  const h = hostFromUrl(url);
  return DICTIONARY_NOISE_HOST_FRAGMENTS.some((x) => h.includes(x));
}
function isTranslationNoiseDomain(url) {
  const h = hostFromUrl(url);
  const u = String(url || '').toLowerCase();
  return TRANSLATION_NOISE_HOST_FRAGMENTS.some((x) => h.includes(x) || u.includes(x));
}
function isMediaNoiseDomain(url) {
  const h = hostFromUrl(url);
  const u = String(url || '').toLowerCase();
  return MEDIA_NOISE_HOST_FRAGMENTS.some((x) => h.includes(x) || u.includes(x));
}
function isNameMeaningNoiseDomain(url) {
  const h = hostFromUrl(url);
  const u = String(url || '').toLowerCase();
  return NAME_MEANING_NOISE_HOST_FRAGMENTS.some((x) => h.includes(x) || u.includes(x));
}
function isLexicalNoiseDomain(url) {
  const h = hostFromUrl(url);
  return LEXICAL_NOISE_HOST_FRAGMENTS.some((x) => h.includes(x));
}
function isGenericNoiseTitle(title) {
  const t = normalizeText(title);
  return /\b(definition|meaning|traduction|translation|synonym|adjective|adjetivo|pronunciation|lyrics|paroles)\b/i.test(
    t,
  );
}
function isGenericNoiseSnippet(snippet) {
  const s = normalizeText(snippet);
  return /\b(definition|dictionnaire|translate|traduire|signification|prenom|baby name|name meaning|synonyme|lyrics|paroles)\b/i.test(
    s,
  );
}
function hasBusinessContextTokens(text, item) {
  const n = normalizeText(text);
  const dynamic = [
    ...missionSectorTokens(item),
    ...missionTechKeywords(item).slice(0, 8),
    ...missionBusinessKeywords(item).slice(0, 8),
  ].map((x) => normalizeText(x));
  const bag = BUSINESS_CONTEXT_TOKENS_BASE.concat(dynamic).filter((x) => x && x.length >= 3);
  return bag.some((t) => n.includes(t));
}
function hasGeoSupport(text, item) {
  const n = normalizeText(text);
  const city = normalizeText(stripDept(item.city_name || item.city || ''));
  if (city.length >= 3 && n.includes(city)) return true;
  const locs = missionLocationTokensNormalized(item);
  return locs.some((x) => x.length >= 3 && n.includes(x));
}
function hasSectorSupport(text, item) {
  const n = normalizeText(text);
  const sec = [
    ...missionSectorTokens(item),
    ...missionTechKeywords(item).slice(0, 10),
    ...missionBusinessKeywords(item).slice(0, 8),
    ...TECH_RELEVANCE_TOKENS,
  ]
    .map((x) => normalizeText(x))
    .filter((x) => x && x.length >= 3);
  return sec.some((t) => n.includes(t));
}
function isStrongCompanyContext(result, item) {
  const url = String(result.url || '');
  const text = `${result.title || ''} ${result.snippet || ''}`;
  const lexicalDomain =
    isLexicalNoiseDomain(url) ||
    isDictionaryNoiseDomain(url) ||
    isTranslationNoiseDomain(url) ||
    isNameMeaningNoiseDomain(url);
  if (lexicalDomain) return false;
  const a = !isMediaNoiseDomain(url) && /[a-z0-9-]+\.[a-z]{2,}/i.test(hostFromUrl(url));
  const b = hasBusinessContextTokens(text, item);
  const c = hasGeoSupport(text, item) || hasSectorSupport(text, item);
  return a && (b || c);
}
function computeNoisePenalty(result) {
  const url = String(result.url || '');
  const title = String(result.title || '');
  const snippet = String(result.snippet || '');
  if (isNameMeaningNoiseDomain(url)) return { penalty: 100, reason: 'name_meaning_noise' };
  if (isDictionaryNoiseDomain(url)) return { penalty: 80, reason: 'dictionary_noise_domain' };
  if (isTranslationNoiseDomain(url)) return { penalty: 80, reason: 'translation_noise_domain' };
  if (isMediaNoiseDomain(url)) return { penalty: 60, reason: 'generic_media_noise' };
  if (isLexicalNoiseDomain(url) || isGenericNoiseTitle(title) || isGenericNoiseSnippet(snippet)) {
    return { penalty: 100, reason: 'lexical_noise_domain' };
  }
  return { penalty: 0, reason: null };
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
 * Rejet dur : raison explicite + heuristiques URL / titre (legacy + SearchScoredRow).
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
    'wikipedia',
    'encyclopedia',
    'encyclopédie',
    'encyclopedie',
    'larousse',
    'baby name',
    'name meaning',
    'significado',
    'definición',
    'definicion',
  ];
  if (noisyTitleTokens.some((t) => title.includes(t))) return true;
  return false;
}

/** Exclusion totale (NSFW) — domaine. */
const ADULT_DOMAIN_FRAGMENTS = [
  'xvideos',
  'pornhub',
  'xnxx',
  'xhamster',
  'redtube',
  'youporn',
];

/** Exclusion totale — plateformes génériques (pas de page entreprise fiable). */
const HARD_DISCARD_PLATFORM_HOST_FRAGMENTS = [
  'youtube.com',
  'youtu.be',
  'pinterest.',
  'tiktok.com',
  'facebook.com',
  'instagram.com',
  'twitter.com',
  'x.com',
  'reddit.com',
  'quora.com',
  'tumblr.com',
  'fandom.com',
  'medium.com',
];

/** Pénalité -20 — encyclopédies / e-commerce (hors YouTube déjà hard). */
const SOFT_PENALTY_HOST_FRAGMENTS = [
  'wikipedia',
  'imdb',
  'timeanddate',
  'amazon',
];

/** Autres hôtes bruit (hors liste soft) — -20. */
const EXTENDED_NOISE_HOST_FRAGMENTS = [
  'wikimedia.org',
  'allocine.fr',
  'senscritique.com',
  'ebay.',
  'pinterest.',
  'reddit.com',
  'stackoverflow.com',
  'dictionary.com',
  'crunchyroll.com',
];

/** Bruit lexical / dictionnaire / traduction / médias. */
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
const DICTIONARY_NOISE_HOST_FRAGMENTS = [
  'dictionary.',
  'wiktionary',
  'cambridge.org',
  'wordhippo',
  'spanishdict',
  'larousse',
  'rae.es',
  'collinsdictionary',
  'thefreedictionary',
  'freedictionary',
];
const MEDIA_NOISE_HOST_FRAGMENTS = ['youtube.com', 'youtu.be', 'genius.com', 'lyrics', 'paroles'];
const NAME_MEANING_NOISE_HOST_FRAGMENTS = [
  'behindthename',
  'thinkbabynames',
  'ask-oracle',
  'nameberry',
  'babynames',
];
const BUSINESS_CONTEXT_TOKENS_BASE = [
  'societe',
  'entreprise',
  'startup',
  'produit',
  'solution',
  'client',
  'offre',
  'contact',
  'site officiel',
  'bretagne',
  'morbihan',
  'vannes',
  'eau',
  'hydrique',
  'energetique',
  'iot',
  'electronique',
  'zigbee',
  'lora',
  'prototype',
];

/** Mots-clés métier / technique — +25 si présents dans le résultat. */
const TECH_RELEVANCE_TOKENS = new Set([
  'electronique',
  'iot',
  'hardware',
  'pcb',
  'zigbee',
  'lora',
  'embarque',
  'firmware',
  'mcu',
  'nfc',
  'bluetooth',
  'ble',
  'capteur',
  'prototype',
]);

/**
 * Résultat à exclure (adulte / NSFW).
 * @param {string} host
 * @param {string} titleRaw
 * @param {string} contentRaw
 * @returns {boolean}
 */
function isHardBlockedAdultResult(host, titleRaw, contentRaw) {
  const h = String(host || '').toLowerCase();
  if (ADULT_DOMAIN_FRAGMENTS.some((x) => h.includes(x))) return true;
  const blob = normalizeText(`${titleRaw || ''} ${contentRaw || ''}`);
  if (!blob) return false;
  if (/\b(porn|porno|xxx|sex|sexe|hardcore|nsfw)\b/.test(blob)) return true;
  return false;
}

/**
 * Spam / arnaques / adulte hors domaine — seuls rejets « durs » en plus de l’adulte titre/snippet.
 * @param {string} host
 * @param {string} url
 * @param {string} titleRaw
 * @param {string} contentRaw
 */
function isHardBlockedSpamUrl(host, url, titleRaw, contentRaw) {
  const h = String(host || '').toLowerCase();
  const u = String(url || '').toLowerCase();
  const blob = normalizeText(`${titleRaw || ''} ${contentRaw || ''}`);
  const hu = h + u;
  if (
    /erome|onlyfans|chaturbate|redtube|youporn|livejasmin|\.mym\.|cam4\.|fapality|escort|sugar daddy/i.test(
      hu,
    )
  ) {
    return true;
  }
  if (/\b(casino bonus|viagra cialis|crypto giveaway scam)\b/i.test(blob)) return true;
  return false;
}

/**
 * @param {string} host
 * @returns {boolean}
 */
function isSoftPenaltyHost(host) {
  const h = String(host || '').toLowerCase();
  return SOFT_PENALTY_HOST_FRAGMENTS.some((x) => h.includes(x));
}

/**
 * @param {string} host
 * @returns {boolean}
 */
function isExtendedNoiseHost(host) {
  const h = String(host || '').toLowerCase();
  return EXTENDED_NOISE_HOST_FRAGMENTS.some((x) => h.includes(x));
}

/**
 * @param {string} host
 * @returns {boolean}
 */
function isHardDiscardPlatformHost(host) {
  const h = String(host || '').toLowerCase();
  return HARD_DISCARD_PLATFORM_HOST_FRAGMENTS.some((x) => h.includes(x));
}

/** Indices mission probablement France (filtre géo inverse US/IN). */
function missionLikelyFrance(m) {
  const dept = m.department_code != null ? String(m.department_code).replace(/\D/g, '').slice(0, 3) : '';
  if (dept && dept.length >= 2) return true;
  const city = normalizeText(stripDept(m.city_name || m.city || ''));
  if (city.length >= 3) return true;
  return false;
}

const US_STATE_STRONG_RE = /\b(alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming)\b/i;

const US_CITY_NOISE_RE = /\b(south carolina|north carolina|west virginia|new york city|los angeles|san francisco|miami|atlanta|dallas|houston|phoenix|boston|chicago|detroit|seattle|orlando|denver|las vegas)\b/i;

/**
 * Géographie incompatible avec une mission France (hard discard si pas de lien entreprise fort).
 * @param {string} host
 * @param {string} blobRaw
 * @returns {boolean}
 */
function isForeignGeoHost(host, blobRaw) {
  const h = String(host || '').toLowerCase();
  if (h.endsWith('.in') || h.endsWith('.gov') || h.endsWith('.mil')) return true;
  if (/\b(craigslist|\.gov)\b/i.test(h)) return true;
  const b = String(blobRaw || '');
  if (US_STATE_STRONG_RE.test(b) || US_CITY_NOISE_RE.test(b)) return true;
  return false;
}

/**
 * Variantes normalisées d’un nom société pour domaine / fuzzy.
 * @param {string} companyRaw
 * @returns {string[]}
 */
function companyNameVariantsNorm(companyRaw) {
  const base = normalizeQueryValue(companyRaw);
  if (!base) return [];
  const seen = new Set();
  const add = (s) => {
    const t = normalizeText(s);
    if (t.length >= 2) seen.add(t);
    const c = t.replace(/\s+/g, '');
    if (c.length >= 2) seen.add(c);
  };
  add(base);
  add(base.replace(/[''´`]/g, ''));
  add(base.replace(/[''´`]/g, ' '));
  for (const v of normalizeCompanyNameVariants(base)) {
    add(v);
  }
  return [...seen];
}

/**
 * Meilleur palier company : +80 exact, +60 normalisé, +55 partiel (v5, blob élargi hôte/URL côté appelant).
 * @returns {{ pts: number, reason: string|null }}
 */
function scoreCompanyTiers(blob, titleN, companies) {
  let maxPts = 0;
  for (const co of companies) {
    const cn = normalizeText(normalizeQueryValue(co));
    const cnStrict = normalizeCompanyStrict(co);
    if (cn.length < 2) continue;
    const vars = companyNameVariantsNorm(co);
    let tier = 0;
    for (const v of vars) {
      if (v.length < 3) continue;
      if (
        titleN === v ||
        (titleN.startsWith(v + ' ') && v.length >= 3) ||
        (blobHasToken(titleN, v) && v.length >= 3) ||
        (blobHasToken(blob, v) && v.length >= 3) ||
        (v.length >= 4 && blob.includes(v))
      ) {
        tier = 3;
        break;
      }
    }
    // Eviter collision lexicale type "Sobri'o" => "sobrio" (dico espagnol sans apostrophe dans le hit)
    const brandSt = normalizeBrandStrict(co);
    if (
      tier >= 2 &&
      (brandSt.includes("'") || brandSt.includes('’')) &&
      !/[''’]/.test(String(blob || '') + ' ' + String(titleN || ''))
    ) {
      tier = Math.min(tier, 1);
    }
    if (tier >= 2 && cnStrict.includes("'") && !String(blob || '').includes("'")) {
      tier = Math.min(tier, 1);
    }
    if (tier < 3 && (fuzzyTextMatch(blob, cn) || fuzzyTextMatch(titleN, cn))) {
      tier = Math.max(tier, 2);
    }
    if (tier < 2) {
      const core = cn.replace(/\s+/g, '').slice(0, 5);
      if (core.length >= 3 && blob.includes(core)) {
        tier = Math.max(tier, 1);
      }
    }
    const pts = tier === 3 ? 80 : tier === 2 ? 60 : tier === 1 ? 55 : 0;
    maxPts = Math.max(maxPts, pts);
  }
  if (maxPts >= 80) return { pts: 80, reason: 'company_exact_match' };
  if (maxPts >= 60) return { pts: 60, reason: 'company_normalized_match' };
  if (maxPts >= 55) return { pts: 55, reason: 'company_partial_match' };
  return { pts: 0, reason: null };
}

/**
 * Signal société très faible (early stage, nom ≠ domaine) quand les paliers stricts sont à 0.
 * @param {string} blobCompany
 * @param {string} titleN
 * @param {string} urlRaw
 * @param {string[]} companies
 * @returns {number}
 */
function scoreCompanySoftHint(blobCompany, titleN, urlRaw, companies) {
  const urlFold = normalizeText(String(urlRaw || '')).replace(/\s/g, '');
  const blob = String(blobCompany || '') + ' ' + String(titleN || '');
  let best = 0;
  for (const co of companies) {
    const vars = companyNameVariantsNorm(co);
    for (const v of vars) {
      if (v.length < 4) continue;
      const prefix4 = v.slice(0, 4);
      const core6 = v.slice(0, Math.min(6, v.length));
      const coreCompact = core6.replace(/\s/g, '');
      if (blob.includes(core6) || urlFold.includes(coreCompact)) {
        best = Math.max(best, 28);
      } else if (blob.includes(prefix4) || urlFold.includes(prefix4.replace(/\s/g, ''))) {
        best = Math.max(best, 18);
      }
    }
  }
  return best;
}

/**
 * Fuzzy SaaS : variantes nom dans titre / snippet (Sobri'o → sobrio dans le texte).
 * @param {string} titleRaw
 * @param {string} snippetRaw
 * @param {string[]} companies
 * @returns {number}
 */
function scoreFuzzyCompanyTitleSnippetPoints(titleRaw, snippetRaw, companies) {
  if (!companies || !companies.length) return 0;
  const tNorm = normalizeText(titleRaw);
  const sNorm = normalizeText(snippetRaw);
  const tC = tNorm.replace(/\s+/g, '');
  const sC = sNorm.replace(/\s+/g, '');
  let pts = 0;
  for (const co of companies) {
    for (const v of companyNameVariantsNorm(co)) {
      if (v.length < 3) continue;
      const vc = v.replace(/\s+/g, '');
      if (tNorm.includes(v) || (vc.length >= 4 && tC.includes(vc))) pts += 3;
      if (sNorm.includes(v) || (vc.length >= 4 && sC.includes(vc))) pts += 2;
    }
  }
  return Math.min(pts, 14);
}

/**
 * Domaine : +30 slug société, +20 proche (SLD sans tirets : sobri-o → sobrio).
 * @returns {{ pts: number, reason: string|null }}
 */
function scoreDomainCompany(host, companies) {
  const sldRaw = (host.split('.')[0] || '').toLowerCase();
  if (!sldRaw || sldRaw.length < 2) return { pts: 0, reason: null };
  const sldNorm = sldRaw.replace(/-/g, '');
  let bestPts = 0;
  let bestReason = null;
  for (const co of companies) {
    for (const v of companyNameVariantsNorm(co)) {
      const slug = v.replace(/\s+/g, '').replace(/-/g, '');
      if (slug.length < 3) continue;
      if (sldNorm === slug || sldNorm.includes(slug) || slug.includes(sldNorm)) {
        bestPts = Math.max(bestPts, 30);
        bestReason = 'domain_company_slug_match';
      } else if (slug.length >= 4 && sldNorm.length >= 4 && levenshteinDistance(sldNorm, slug) <= 2) {
        bestPts = Math.max(bestPts, 20);
        bestReason = 'domain_similar_to_company';
      }
    }
  }
  return { pts: bestPts, reason: bestReason };
}

/**
 * Lieu : +10 ville, +5 région (v5).
 * @returns {{ pts: number, reasons: string[] }}
 */
function scoreLocationTiers(blob, cityRaw, locationTokens) {
  const reasons = [];
  const cityN = normalizeText(cityRaw);
  let pts = 0;
  if (cityN.length >= 3 && (blobHasToken(blob, cityN) || blob.includes(cityN))) {
    pts = 10;
    reasons.push('location_city_match');
    return { pts, reasons };
  }
  for (const lt of locationTokens) {
    if (lt.length < 3 || lt === cityN) continue;
    if (blobHasToken(blob, lt) || blob.includes(lt)) {
      pts = 5;
      reasons.push('location_region_match');
      return { pts, reasons };
    }
  }
  return { pts: 0, reasons: [] };
}

/**
 * Secteur IoT / hardware / elec : +10 (une fois, v5).
 * @returns {{ hit: boolean }}
 */
function scoreSectorStrong(blob, techRelTokens, sectorKws) {
  const all = [...techRelTokens, ...sectorKws].map((x) => normalizeText(x)).filter((x) => x.length >= 3);
  const core = new Set([
    'iot',
    'hardware',
    'electronique',
    'pcb',
    'zigbee',
    'lora',
    'embarque',
    'capteur',
    'firmware',
    'saas',
  ]);
  for (const t of all) core.add(t);
  for (const tok of core) {
    if (tok.length < 3) continue;
    if (blobHasToken(blob, tok) || (tok.length >= 4 && blob.includes(tok))) {
      return { hit: true };
    }
  }
  return { hit: false };
}

/**
 * @returns {'high'|'medium'|'low'}
 */
function signalStrengthFromScore(s) {
  const x = Number(s) || 0;
  if (x >= 60) return 'high';
  if (x >= 30) return 'medium';
  return 'low';
}

/**
 * Méta debug pour rejets OSINT (matched / missing).
 * @param {Record<string, unknown>} mission
 * @param {{ pts: number }} coT
 * @param {{ pts: number }} domCo
 * @param {boolean} hitDomListed
 * @param {boolean} projectHit
 * @param {{ pts: number }} locSc
 * @param {{ hit: boolean }} secH
 */
function buildOsintRejectMeta(mission, coT, domCo, hitDomListed, projectHit, locSc, secH) {
  const matched = [];
  const missing = [];
  const cos = missionCompanyNames(mission);
  if (coT.pts > 0 || projectHit) matched.push('company_text_or_project');
  else if (cos.length) missing.push('company_text');
  if (domCo.pts > 0 || hitDomListed) matched.push('domain_signal');
  else if (cos.length) missing.push('domain_company');
  if (locSc.pts > 0) matched.push('location');
  if (secH.hit) matched.push('sector');
  return {
    matched_tokens: matched,
    missing_tokens: missing,
  };
}

/**
 * Second passage SearXNG si scores OSINT trop faibles.
 * @param {Record<string, unknown>} m
 * @returns {Array<{ text: string, reasons: string[], patterns: string[] }>}
 */
function buildOsintBoostQueries(m) {
  const companies = missionCompanyNames(m);
  if (!companies.length) return [];
  const c0 = normalizeQueryValue(companies[0]);
  if (!c0 || c0.length < 2) return [];
  const city = fold(stripDept(m.city_name || m.city || ''));
  const sec = sectorDiscoveryToken(m.merged_sector_guess || m.sector_guess || 'unknown');
  const pat = ['OSINT_BOOST_SECOND_PASS'];
  const out = [];
  if (city && city.length >= 2) {
    out.push({
      text: fold(c0) + ' ' + city,
      reasons: ['osint_boost company + city'],
      patterns: pat,
    });
  }
  if (sec && sec.length >= 2) {
    out.push({
      text: fold(c0) + ' ' + sec,
      reasons: ['osint_boost company + sector'],
      patterns: pat,
    });
  } else {
    out.push({
      text: fold(c0) + ' iot',
      reasons: ['osint_boost company + iot'],
      patterns: pat,
    });
  }
  const qCo = quoteTerm(c0);
  out.push({
    text: 'site:linkedin.com ' + qCo,
    reasons: ['osint_boost company linkedin'],
    patterns: pat,
  });
  return out;
}

/**
 * Tokens lieu dérivés de la mission (ville, département, région).
 * @param {Record<string, unknown>} m
 * @returns {string[]}
 */
function missionLocationTokensNormalized(m) {
  const out = [];
  const city = normalizeText(stripDept(m.city_name || m.city || ''));
  if (city.length >= 3) out.push(city);
  const dl = normalizeText(departmentSearchLabel(m.department_code) || '');
  if (dl.length >= 3) out.push(dl);
  const reg = regionFromDepartment(m.department_code);
  for (const w of normalizeText(reg).split(/\s+/)) {
    if (w.length >= 3) out.push(w);
  }
  return [...new Set(out)];
}

/**
 * Mots-clés métier = liste core + mots issus de la mission (tech / business / secteur).
 * @param {Record<string, unknown>} m
 * @returns {string[]}
 */
function missionTechRelevanceTokens(m) {
  const fromMission = [
    ...missionTechKeywords(m),
    ...missionBusinessKeywords(m),
    ...missionSectorTokens(m),
  ]
    .map((x) => normalizeText(x))
    .filter((x) => x.length >= 3);
  const core = [...TECH_RELEVANCE_TOKENS];
  return [...new Set([...core, ...fromMission])];
}

/**
 * Mot présent comme token (évite faux positifs courts).
 * @param {string} blobNorm
 * @param {string} tokenNorm
 * @returns {boolean}
 */
function blobHasToken(blobNorm, tokenNorm) {
  if (!blobNorm || !tokenNorm || tokenNorm.length < 2) return false;
  if (blobNorm === tokenNorm) return true;
  const re = new RegExp('(?:^|\\s)' + tokenNorm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:\\s|$)');
  return re.test(blobNorm);
}

/**
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function levenshteinDistance(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const max = 32;
  if (m > max || n > max) return Math.abs(m - n) > 2 ? 99 : 0;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

/**
 * Fuzzy simple : includes ou mot du blob proche (Levenshtein) du terme.
 * @param {string} blobNorm normalizeText déjà appliqué
 * @param {string} termNorm
 * @returns {boolean}
 */
function fuzzyTextMatch(blobNorm, termNorm) {
  if (!blobNorm || !termNorm || termNorm.length < 2) return false;
  if (blobNorm.includes(termNorm)) return true;
  if (termNorm.length < 4) return false;
  const maxDist = Math.max(1, Math.ceil(termNorm.length * 0.25));
  const words = blobNorm.split(/\s+/).filter((w) => w.length >= 3);
  for (const w of words) {
    if (w.length < 4) continue;
    if (levenshteinDistance(w, termNorm) <= maxDist) return true;
  }
  return false;
}

/**
 * @param {Record<string, unknown>} m
 * @returns {string[]}
 */
function missionDomains(m) {
  const raw = m.merged_domains || m.extracted_domains || [];
  return (Array.isArray(raw) ? raw : []).map(normDomain).filter(Boolean);
}

/**
 * @param {Record<string, unknown>} m
 * @returns {string[]}
 */
function missionCompanyNames(m) {
  const raw =
    m.merged_company_name_candidates ||
    m.extracted_company_name_candidates ||
    m.merged_explicit_brands ||
    [];
  return (Array.isArray(raw) ? raw : []).map((x) => normalizeQueryValue(x)).filter(Boolean);
}

/**
 * @param {Record<string, unknown>} m
 * @returns {string[]}
 */
function missionProjectNames(m) {
  const raw = m.merged_project_name_candidates || m.extracted_project_name_candidates || [];
  return (Array.isArray(raw) ? raw : []).map((x) => normalizeQueryValue(x)).filter(Boolean);
}

/**
 * @param {Record<string, unknown>} m
 * @returns {string[]}
 */
function missionTechKeywords(m) {
  const raw = m.merged_tech_keywords || m.tech_keywords || [];
  return (Array.isArray(raw) ? raw : []).map((x) => normalizeQueryValue(x)).filter(Boolean);
}

/**
 * @param {Record<string, unknown>} m
 * @returns {string[]}
 */
function missionBusinessKeywords(m) {
  const raw = m.merged_business_keywords || m.business_keywords || [];
  return (Array.isArray(raw) ? raw : []).map((x) => normalizeQueryValue(x)).filter(Boolean);
}

/**
 * @param {Record<string, unknown>} m
 * @returns {string[]}
 */
function missionSectorTokens(m) {
  const sector = m.merged_sector_guess || m.sector_guess || '';
  const sp = sectorPhrase(String(sector || 'unknown'));
  const tok = sectorDiscoveryToken(String(sector || 'unknown'));
  const out = [];
  if (tok) out.push(tok);
  for (const w of normalizeText(sp).split(/\s+/)) {
    if (w.length >= 3) out.push(w);
  }
  return [...new Set(out)];
}

/**
 * @param {number} bestScore
 * @returns {'very_high'|'high'|'medium'|'low'|'very_low'}
 */
function searchPackConfidenceFromScore(bestScore) {
  const s = Number(bestScore) || 0;
  if (s >= 80) return 'very_high';
  if (s >= 60) return 'high';
  if (s >= 40) return 'medium';
  if (s >= 20) return 'low';
  return 'very_low';
}

/**
 * Agrège les lignes SearXNG par URL (contenu concaténé pour meilleur matching).
 * @param {Array<Record<string, unknown>>} rows
 * @returns {Array<{url:string,title:string,content:string,engines:unknown[],score:number|null}>}
 */
function dedupeSearxRowsByUrl(rows) {
  /** @type {Map<string, {url:string,title:string,parts:string[],engines:Set<string>,searx:number|null}>} */
  const map = new Map();
  for (const r of rows) {
    const url = String(r.url || '').trim();
    if (!url || !/^https?:\/\//i.test(url)) continue;
    if (/(\.pdf)(\?|$)/i.test(url)) continue;
    const hSkip = hostFromUrl(url);
    if (/^webcache\.googleusercontent\.com$/i.test(hSkip) || /^translate\.google\./i.test(hSkip)) continue;
    const title = String(r.title || '').trim();
    const content = String(r.content || r.description || r.snippet || '').trim();
    const engines = Array.isArray(r.engines) ? r.engines : [];
    const sx = typeof r.score === 'number' ? r.score : null;
    let cur = map.get(url);
    if (!cur) {
      cur = { url, title, parts: [], engines: new Set(), searx: null };
      map.set(url, cur);
    }
    if (title && (!cur.title || title.length > cur.title.length)) cur.title = title;
    if (content) cur.parts.push(content);
    for (const e of engines) cur.engines.add(String(e));
    if (sx != null) cur.searx = cur.searx == null ? sx : Math.max(cur.searx, sx);
  }
  const out = [];
  for (const cur of map.values()) {
    const content = cur.parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 4000);
    out.push({
      url: cur.url,
      title: cur.title || cur.url,
      content,
      engines: [...cur.engines],
      score: cur.searx,
    });
  }
  return out;
}

/**
 * Dernier recours : URL plausible hors adulte (fallback société seule).
 * @param {Array<Record<string, unknown>>} rejected
 * @param {Array<Record<string, unknown>>} rows
 * @returns {string|null}
 */
function pickPlausibleUrlFromRejected(rejected, rows) {
  const badReasons = new Set(['adult_or_blocked_content', 'spam_or_adult_blocked']);
  if (Array.isArray(rejected)) {
    for (const r of rejected) {
      const u = String((r && r.url) || '').trim();
      if (!/^https?:\/\//i.test(u)) continue;
      const reason = String((r && r.rejected_reason) || (r && r.rejection_reason) || '');
      if (badReasons.has(reason)) continue;
      return u;
    }
  }
  if (!Array.isArray(rows)) return null;
  for (const row of rows) {
    const u = String(row.url || '').trim();
    if (!/^https?:\/\//i.test(u)) continue;
    const h = hostFromUrl(u);
    const title = String(row.title || '');
    const snippet = String(row.content || '');
    if (isHardBlockedAdultResult(h, title, snippet) || isHardBlockedSpamUrl(h, u, title, snippet)) continue;
    return u;
  }
  return null;
}

/**
 * @typedef {{
 *   url: string,
 *   title: string,
 *   snippet: string,
 *   score: number,
 *   match_reasons: string[],
 *   rejected_reason: string|null,
 *   signal_strength: 'high'|'medium'|'low',
 *   searx_meta_score: number|null,
 *   engines: string[]
 * }} SearchScoredRow
 */

/**
 * Scoring OSINT : rejet dur = adulte + spam URL ; sinon tout garde ; fuzzy titre/snippet ; floor si score 0 (v10).
 *
 * @param {Record<string, unknown>} mission
 * @param {Array<Record<string, unknown>>} searxResults
 * @returns {{ candidates: SearchScoredRow[], best_candidate: SearchScoredRow|Record<string, never>, confidence: string, best_score: number, low_signal_note: string|null, rejected: Array<Record<string, unknown>>, company_only_fallback: Record<string, unknown>|null }}
 */
function buildSearchCandidates(mission, searxResults) {
  const rows = dedupeSearxRowsByUrl(Array.isArray(searxResults) ? searxResults : []);
  const domains = missionDomains(mission);
  const companies = missionCompanyNames(mission);
  const projects = missionProjectNames(mission);
  const fn = normalizeQueryValue(mission.merged_author_first_name || mission.author_first_name || '');
  const li = String(mission.merged_author_last_initial || mission.author_last_initial || '')
    .trim()
    .charAt(0)
    .toLowerCase();
  const cityRaw = stripDept(mission.city_name || mission.city || '');
  const locationTokens = missionLocationTokensNormalized(mission);
  const techRelTokens = missionTechRelevanceTokens(mission);
  const sectorKws = [
    ...missionSectorTokens(mission),
    ...missionTechKeywords(mission).slice(0, 8),
    ...missionBusinessKeywords(mission).slice(0, 6),
  ]
    .map((x) => normalizeText(x))
    .filter((x) => x.length >= 2);

  const missionHasCompany = companies.length > 0;

  /** @type {SearchScoredRow[]} */
  const candidates = [];
  /** @type {Array<Record<string, unknown>>} */
  const rejected = [];
  const noiseCounts = {
    lexical_noise: 0,
    dictionary_noise: 0,
    translation_noise: 0,
    media_noise: 0,
    generic_noise: 0,
    name_meaning_noise: 0,
  };

  for (const row of rows) {
    const host = hostFromUrl(row.url);
    const title = row.title || '';
    const snippet = row.content || '';
    const blobRaw = `${title} ${snippet}`;
    const hostPrimary = (host.split('.')[0] || '').toLowerCase();
    const hostCompact = hostPrimary.replace(/[^a-z0-9]/g, '');
    const blobCore = normalizeText(blobRaw);
    const blobCompany = normalizeText(
      [blobRaw, row.url, hostCompact, hostPrimary.replace(/-/g, ' '), hostPrimary].join(' '),
    );
    const titleN = normalizeText(title);

    const pushRej = (reason, meta) => {
      const m = meta && typeof meta === 'object' ? meta : {};
      const mt = Array.isArray(m.matched_tokens) ? m.matched_tokens : [];
      const ms = Array.isArray(m.missing_tokens) ? m.missing_tokens : [String(reason || 'rejected')];
      rejected.push({
        url: row.url,
        rejected_reason: reason,
        rejection_reason: reason,
        matched_tokens: mt,
        missing_tokens: ms,
      });
    };

    if (isHardBlockedAdultResult(host, title, snippet) || isHardBlockedSpamUrl(host, row.url, title, snippet)) {
      pushRej('spam_or_adult_blocked', {
        matched_tokens: [],
        missing_tokens: ['spam_or_adult_blocked'],
      });
      continue;
    }
    const isPlatformHostRow = isHardDiscardPlatformHost(host);

    /** @type {string[]} */
    const match_reasons = [];
    let score = 0;
    let rowRejectedReason = null;

    const hitDomListed =
      domains.length > 0 &&
      domains.some((d) => {
        if (!d) return false;
        const hitDom = normDomain(host);
        return hitDom === d || hitDom.endsWith('.' + d) || d.endsWith('.' + hitDom);
      });
    if (hitDomListed) {
      score += 30;
      match_reasons.push('domain_mission_explicit_match');
    }

    const coTRaw = scoreCompanyTiers(blobCompany, titleN, companies);
    let coT = { ...coTRaw };
    if (coTRaw.pts >= 80 && !isStrongCompanyContext({ url: row.url, title, snippet }, mission)) {
      coT = { pts: 30, reason: 'company_match_weak_context_only' };
    }
    if (coT.reason === 'company_match_weak_context_only') {
      score -= 50;
      match_reasons.push('weak_company_context_penalty');
    }

    score += coT.pts;
    if (coT.reason) match_reasons.push(coT.reason);

    const domCo = scoreDomainCompany(host, companies);
    if (!hitDomListed) {
      score += domCo.pts;
      if (domCo.reason) match_reasons.push(domCo.reason);
    }

    let projectHit = false;
    if (coT.pts < 55) {
      for (const pr of projects) {
        const pn = normalizeText(pr);
        if (pn.length < 3) continue;
        if (fuzzyTextMatch(blobCompany, pn) || fuzzyTextMatch(titleN, pn)) {
          score += 55;
          match_reasons.push('project_name_match');
          projectHit = true;
          break;
        }
      }
    }

    let softCompanyPts = 0;
    if (coT.pts === 0 && !projectHit && !hitDomListed && domCo.pts === 0) {
      softCompanyPts = scoreCompanySoftHint(blobCompany, titleN, row.url, companies);
      if (softCompanyPts > 0) {
        score += softCompanyPts;
        match_reasons.push('company_soft_hint_osint');
      }
    }

    if (missionHasCompany && companies.length) {
      const fuzzyTs = scoreFuzzyCompanyTitleSnippetPoints(title, snippet, companies);
      if (fuzzyTs > 0) {
        score += fuzzyTs;
        match_reasons.push('fuzzy_company_title_snippet_v10');
      }
    }

    const locSc = scoreLocationTiers(blobCore, cityRaw, locationTokens);
    score += locSc.pts;
    for (const r of locSc.reasons) match_reasons.push(r);

    const secH = scoreSectorStrong(blobCore, techRelTokens, sectorKws);
    if (secH.hit) {
      score += 10;
      match_reasons.push('sector_iot_hardware_match');
    }

    const fnN = normalizeText(fn);
    const cityN = normalizeText(cityRaw);
    const hasFnCity =
      fnN.length >= 2 &&
      cityN.length >= 2 &&
      blobCore.includes(fnN) &&
      blobCore.includes(cityN) &&
      (fnN.length < 3 || blobHasToken(blobCore, fnN) || fuzzyTextMatch(blobCore, fnN));
    if (hasFnCity) {
      score += 15;
      match_reasons.push('first_name_city_match');
      if (li && new RegExp('\\b' + li + '[a-z]{0,12}\\b', 'i').test(blobRaw)) {
        score += 5;
        match_reasons.push('last_initial_hint');
      }
    } else if (fnN.length >= 3 && (blobHasToken(blobCore, fnN) || fuzzyTextMatch(blobCore, fnN))) {
      score += 5;
      match_reasons.push('first_name_only_weak');
    }

    const companyInBlob = companies.some((c) => fuzzyTextMatch(blobCompany, normalizeText(c)));

    if (/linkedin\.com\/(in|company)\//i.test(row.url)) {
      if (hasFnCity || companyInBlob || coT.pts >= 55) {
        score += 25;
        match_reasons.push('linkedin_strong_context');
      } else {
        score += 5;
        match_reasons.push('linkedin_weak_signal');
      }
    } else if (
      /crunchbase\.com|societe\.com|manageo\.fr|pappers\.fr|kompass\.com|pagesjaunes\.fr/i.test(host)
    ) {
      score += 10;
      match_reasons.push('pro_directory_detected');
    }

    const noise = computeNoisePenalty({ url: row.url, title, snippet });
    if (noise.penalty > 0) {
      score -= noise.penalty;
      rowRejectedReason = noise.reason;
      if (noise.reason === 'dictionary_noise_domain') noiseCounts.dictionary_noise++;
      else if (noise.reason === 'translation_noise_domain') noiseCounts.translation_noise++;
      else if (noise.reason === 'generic_media_noise') noiseCounts.media_noise++;
      else if (noise.reason === 'name_meaning_noise') noiseCounts.name_meaning_noise++;
      else noiseCounts.lexical_noise++;
      match_reasons.push('lexical_noise_rejected');
      pushRej(noise.reason, {
        matched_tokens: [],
        missing_tokens: [noise.reason],
      });
    } else if (isSoftPenaltyHost(host)) {
      score -= 20;
      match_reasons.push('soft_directory_penalty');
    } else if (isExtendedNoiseHost(host)) {
      score -= 20;
      match_reasons.push('generic_noise_penalty');
      noiseCounts.generic_noise++;
    }

    if (missionHasCompany && coT.pts < 50 && !projectHit) {
      const bl = blobRaw.toLowerCase();
      let vert = 0;
      if (/\b(eau|water|hydraul|debit|hydro)\b/i.test(bl)) vert += 1;
      if (/\b(iot|iiot|objet connect|internet des objets)\b/i.test(bl)) vert += 1;
      if (/\b(electronique|capteur|smart water|firmware|embedded)\b/i.test(bl)) vert += 1;
      if (vert > 0) {
        score += Math.min(8, 4 + vert * 2);
        match_reasons.push('snippet_vertical_eau_iot_v10');
      }
    }

    if (coT.pts >= 55 && locSc.pts > 0) {
      score = Math.max(score, 80);
      match_reasons.push('company_plus_location_floor_80');
    }

    if (isPlatformHostRow) {
      score -= 42;
      match_reasons.push('social_video_platform_penalty_v9');
    }

    const recSc = Number(mission.classified_recoverability_score);
    if (Number.isFinite(recSc) && recSc >= 72) {
      const bump = Math.min(12, Math.max(0, Math.floor((recSc - 60) / 4)));
      if (bump > 0) {
        score += bump;
        match_reasons.push('mission_recoverability_osint_bump');
      }
    }

    score = Math.max(0, Math.min(100, Math.round(score)));

    if (missionHasCompany && score === 0) {
      const recFloor = Number(mission.classified_recoverability_score);
      const bump = Number.isFinite(recFloor) && recFloor >= 85 ? 5 : 0;
      score = Math.min(24, 11 + bump);
      match_reasons.push('mission_osint_nonzero_floor_v10');
    }

    const uniqReasons = [...new Set(match_reasons)];
    candidates.push({
      url: row.url,
      title,
      snippet: snippet.slice(0, 500),
      score,
      match_reasons: uniqReasons,
      rejected_reason: rowRejectedReason,
      signal_strength: signalStrengthFromScore(score),
      searx_meta_score: row.score != null ? row.score : null,
      engines: row.engines || [],
    });
  }

  const validCandidates = candidates.filter((c) => !isHardRejectedNoiseCandidate(c));
  validCandidates.sort((a, b) => (b.score || 0) - (a.score || 0));

  const anyGood = validCandidates.some(
    (c) =>
      (c.score || 0) >= 25 ||
      (c.match_reasons || []).some((r) =>
        /company_|domain_|company_soft|fuzzy_company|snippet_vertical|mission_osint_nonzero_floor/.test(
          String(r),
        ),
      ),
  );
  /** @type {SearchScoredRow[]} */
  let top = validCandidates.slice(0, 5);
  let low_signal_note = null;
  let confidence;
  let best_score;

  if (validCandidates.length > 0 && !anyGood) {
    top = validCandidates.slice(0, 5);
    confidence = 'very_low';
    best_score = top[0] && typeof top[0].score === 'number' ? top[0].score : 0;
    low_signal_note = 'low_signal_results';
  } else {
    best_score = top[0] && typeof top[0].score === 'number' ? top[0].score : 0;
    confidence = searchPackConfidenceFromScore(best_score);
  }

  const best = top[0] || {};

  let company_only_fallback = null;
  if (validCandidates.length === 0 && missionHasCompany) {
    const plausibleUrl = pickPlausibleUrlFromRejected(rejected, rows);
    const ph = plausibleUrl ? hostFromUrl(plausibleUrl) : '';
    company_only_fallback = {
      type: 'company_only_candidate',
      name: String(companies[0] || ''),
      confidence: plausibleUrl ? 'low' : 'medium',
      reason: plausibleUrl
        ? 'company_name_detected_weak_plausible_url_only'
        : 'company_name_detected_but_no_strong_osint_match',
      plausible_url: plausibleUrl || null,
      plausible_domain: ph || null,
      matched_tokens: plausibleUrl ? [plausibleUrl] : [],
      missing_tokens: plausibleUrl
        ? ['low_confidence_osint_url']
        : ['no_passing_osint_rows_after_filters'],
    };
  }

  return {
    candidates: top,
    best_candidate: best,
    confidence,
    best_score,
    low_signal_note,
    rejected,
    company_only_fallback,
    scored_row_count: validCandidates.length,
    noise_counts: noiseCounts,
  };
}

/**
 * @param {Record<string, unknown>} m
 * @param {SearchScoredRow} row
 * @param {string[]} [patterns]
 * @returns {Record<string, unknown>}
 */
function scoredRowToLegacyCandidate(m, row, patterns) {
  const url = row.url;
  const type = inferCandidateType(url, row.title);
  const host = hostFromUrl(url);
  const pat = [...(patterns || [])];
  if (!pat.includes('HYBRID_LEAD_V7')) pat.push('HYBRID_LEAD_V7');
  const internal = computeInternalLeadBase(m);
  const osintRaw = Number(row.score) || 0;
  const osintB = osintBonusFromRowScore(osintRaw);
  const hybrid = Math.min(100, internal.score + osintB);
  const combinedReasons = [...internal.reasons, ...(row.match_reasons || [])];
  return {
    candidate_type: type,
    candidate_name: row.title ? row.title.split(/[|\-–]/)[0].trim().slice(0, 120) : host || 'unknown',
    candidate_website: host && !/linkedin\.com/i.test(url) ? 'https://' + host : null,
    candidate_domain: host && !/linkedin\.com/i.test(host) ? host : null,
    candidate_linkedin_person_url: /linkedin\.com\/in\//i.test(url) ? url : null,
    candidate_linkedin_company_url: /linkedin\.com\/company\//i.test(url) ? url : null,
    candidate_source_url: url,
    candidate_source_title: row.title || null,
    candidate_source_snippet: row.snippet || null,
    candidate_city: stripDept(m.city_name || m.city || '') || null,
    candidate_department: m.department_code != null ? String(m.department_code).replace(/\D/g, '').slice(0, 3) : null,
    candidate_match_reasons: combinedReasons.slice(0, 24),
    candidate_triggered_patterns: pat,
    candidate_confidence_initial: hybrid,
    candidate_confidence_01: Math.round((hybrid / 100) * 1000) / 1000,
    candidate_confidence_label: hybridLeadTier(hybrid),
    candidate_lead_provenance: 'osint_web',
    candidate_osint_score: osintRaw,
    candidate_osint_bonus: osintB,
    candidate_internal_base_score: internal.score,
    candidate_score_source: 'internal_plus_osint',
    candidate_signal_strength: row.signal_strength || signalStrengthFromScore(osintRaw),
    candidate_rejected_reason: row.rejected_reason != null ? row.rejected_reason : null,
    candidate_public_contacts: [],
    candidate_guessed_contacts: [],
    candidate_notes: combinedReasons
      .concat(['osint_bonus:+' + osintB + ' (raw_osint:' + osintRaw + ')'])
      .slice(0, 16),
  };
}

/**
 * Candidat synthétique quand la société est connue mais aucune ligne OSINT ne passe les filtres.
 * @param {Record<string, unknown>} m
 * @param {{ type: string, name: string, confidence: string, reason: string, plausible_url?: string|null, plausible_domain?: string|null }} fb
 */
function buildCompanyOnlyLegacyCandidate(m, fb) {
  const internal = computeInternalLeadBase(m);
  const hybrid = Math.min(100, internal.score);
  const rawUrl = fb.plausible_url ? String(fb.plausible_url).trim() : '';
  const url = rawUrl && /^https?:\/\//i.test(rawUrl) ? rawUrl : '';
  const host = url ? hostFromUrl(url) : '';
  const isLi = url ? /linkedin\.com/i.test(url) : false;
  const linkedInCo = url && /linkedin\.com\/company\//i.test(url) ? url : null;
  const linkedInIn = url && /linkedin\.com\/in\//i.test(url) ? url : null;
  const website = url && !isLi ? url : null;
  const domain = host && !isLi ? host : null;
  const notes = internal.reasons.concat([
    fb.reason,
    url ? 'osint:weak_plausible_url_fallback' : 'osint:aucun_hit_filtré',
  ]);
  return {
    candidate_type: 'company_only_candidate',
    candidate_name: fb.name,
    candidate_website: website,
    candidate_domain: domain,
    candidate_linkedin_person_url: linkedInIn,
    candidate_linkedin_company_url: linkedInCo,
    candidate_source_url: url || null,
    candidate_source_title: url ? String(fb.name || '').slice(0, 200) || null : null,
    candidate_source_snippet: url ? String(fb.reason || '').slice(0, 280) : null,
    candidate_city: stripDept(m.city_name || m.city || '') || null,
    candidate_department: m.department_code != null ? String(m.department_code).replace(/\D/g, '').slice(0, 3) : null,
    candidate_match_reasons: internal.reasons.concat([fb.reason]),
    candidate_triggered_patterns: ['COMPANY_ONLY_FALLBACK_V7', 'HYBRID_LEAD_V7'],
    candidate_confidence_initial: hybrid,
    candidate_confidence_01: Math.round((hybrid / 100) * 1000) / 1000,
    candidate_confidence_label: hybridLeadTier(hybrid),
    candidate_lead_provenance: 'internal_company_fallback',
    candidate_osint_score: 0,
    candidate_osint_bonus: 0,
    candidate_internal_base_score: internal.score,
    candidate_score_source: 'internal_only_osint_weak',
    candidate_signal_strength: hybrid >= 75 ? 'high' : hybrid >= 50 ? 'medium' : 'low',
    candidate_rejected_reason: null,
    candidate_public_contacts: [],
    candidate_guessed_contacts: [],
    candidate_notes: notes,
  };
}

/**
 * Leads 100 % internes (classif) — toujours retournés quand OSINT est faible mais mission riche.
 * @param {Record<string, unknown>} m
 * @param {{ score: number, reasons: string[] }} internal
 * @returns {Record<string, unknown>[]}
 */
function buildInternalLeadPads(m, internal) {
  const pads = [];
  const city = stripDept(m.city_name || m.city || '') || null;
  const dept =
    m.department_code != null ? String(m.department_code).replace(/\D/g, '').slice(0, 3) : null;
  const companies = missionCompanyNames(m);
  const fn = normalizeQueryValue(m.merged_author_first_name || m.author_first_name || '');
  const li = String(m.merged_author_last_initial || m.author_last_initial || '')
    .trim()
    .charAt(0)
    .toUpperCase();
  const coName = companies[0] ? String(companies[0]) : '';
  if (coName) {
    const hybrid = Math.min(100, internal.score);
    const src = 'internal://company/' + encodeURIComponent(coName.slice(0, 80));
    pads.push({
      candidate_type: 'internal_company_inferred',
      candidate_name: coName,
      candidate_website: null,
      candidate_domain: null,
      candidate_linkedin_person_url: null,
      candidate_linkedin_company_url: null,
      candidate_source_url: src,
      candidate_source_title: 'Inféré depuis la mission (classification)',
      candidate_source_snippet:
        'Startup / projet peu indexé : lead société prioritaire malgré OSINT faible (absence de preuve web ≠ absence de boîte).',
      candidate_city: city,
      candidate_department: dept,
      candidate_match_reasons: (internal.reasons || []).concat([
        'internal_company_detected',
        'internal_recoverability_high',
        'internal_company_pad_v9',
      ]),
      candidate_triggered_patterns: ['INTERNAL_LEAD_PAD_V9', 'HYBRID_LEAD_V9'],
      candidate_confidence_initial: hybrid,
      candidate_confidence_01: Math.round((hybrid / 100) * 1000) / 1000,
      candidate_confidence_label: hybridLeadTier(hybrid),
      candidate_lead_provenance: 'internal_inferred_company',
      candidate_osint_score: 0,
      candidate_osint_bonus: 0,
      candidate_internal_base_score: internal.score,
      candidate_score_source: 'classification_internal_pad',
      candidate_signal_strength: hybrid >= 75 ? 'high' : hybrid >= 50 ? 'medium' : 'low',
      candidate_rejected_reason: null,
      candidate_public_contacts: [],
      candidate_guessed_contacts: [],
      candidate_notes: [
        'Lead produit : conserver la société classée même sans URL OSINT forte.',
        'Vérifier manuellement LinkedIn / registre / incubateur local.',
      ],
    });
  }
  const personLabel =
    fn.length >= 2 ? (li && /[a-z]/i.test(li) ? fn + ' ' + li + '.' : fn) : '';
  if (personLabel.length >= 2) {
    const hybridP = Math.min(100, Math.max(38, internal.score - 12));
    const srcP = 'internal://person/' + encodeURIComponent(personLabel.slice(0, 60));
    pads.push({
      candidate_type: 'internal_person_inferred',
      candidate_name: personLabel,
      candidate_website: null,
      candidate_domain: null,
      candidate_linkedin_person_url: null,
      candidate_linkedin_company_url: null,
      candidate_source_url: srcP,
      candidate_source_title: 'Auteur mission — candidat personne',
      candidate_source_snippet:
        'Fondateur / freelance / contact probable : croiser avec société détectée et ville.',
      candidate_city: city,
      candidate_department: dept,
      candidate_match_reasons: (internal.reasons || []).concat([
        'internal_company_detected',
        'internal_recoverability_high',
        'internal_person_pad_v9',
      ]),
      candidate_triggered_patterns: ['INTERNAL_LEAD_PAD_V9', 'HYBRID_LEAD_V9'],
      candidate_confidence_initial: hybridP,
      candidate_confidence_01: Math.round((hybridP / 100) * 1000) / 1000,
      candidate_confidence_label: hybridLeadTier(hybridP),
      candidate_lead_provenance: 'internal_inferred_person',
      candidate_osint_score: 0,
      candidate_osint_bonus: 0,
      candidate_internal_base_score: internal.score,
      candidate_score_source: 'classification_internal_pad',
      candidate_signal_strength: hybridP >= 60 ? 'medium' : 'low',
      candidate_rejected_reason: null,
      candidate_public_contacts: [],
      candidate_guessed_contacts: [],
      candidate_notes: ['Piste personne : recherche manuelle LinkedIn / portfolio avec ville + société.'],
    });
  }
  return pads;
}

/**
 * @param {Record<string, unknown>[]} internalPads
 * @param {Record<string, unknown>[]} webCandidates
 * @param {{ max?: number, preferInternalFirst?: boolean }} opts
 */
function mergeTopCandidatesWithInternalPads(internalPads, webCandidates, opts) {
  const max = (opts && opts.max) || 5;
  const preferInternalFirst = !!(opts && opts.preferInternalFirst);
  const out = [];
  const seen = new Set();
  const tryAdd = (c) => {
    const k = fold(String(c.candidate_source_url || c.candidate_website || ''));
    if (!k) return;
    if (seen.has(k)) return;
    seen.add(k);
    out.push(c);
  };
  const sortedWeb = [...webCandidates].sort(
    (a, b) => (b.candidate_confidence_initial || 0) - (a.candidate_confidence_initial || 0),
  );
  if (preferInternalFirst) {
    for (const p of internalPads) {
      if (out.length >= max) break;
      tryAdd(p);
    }
    for (const w of sortedWeb) {
      if (out.length >= max) break;
      tryAdd(w);
    }
  } else {
    for (const w of sortedWeb) {
      if (out.length >= max) break;
      tryAdd(w);
    }
    for (const p of internalPads) {
      if (out.length >= max) break;
      tryAdd(p);
    }
  }
  return out
    .sort((a, b) => (b.candidate_confidence_initial || 0) - (a.candidate_confidence_initial || 0))
    .slice(0, max);
}

/**
 * @param {Record<string, unknown>[]} top
 */
function buildLeadCardsFromSearchResults(top) {
  return (top || []).map((c) => ({
    name: c.candidate_name || null,
    confidence_01: Math.round(((Number(c.candidate_confidence_initial) || 0) / 100) * 1000) / 1000,
    type: c.candidate_type || 'unknown',
    city: c.candidate_city || null,
    source_url: c.candidate_source_url || c.candidate_website || null,
    notes:
      Array.isArray(c.candidate_notes) && c.candidate_notes.length
        ? String(c.candidate_notes[0]).slice(0, 220)
        : null,
    lead_provenance: c.candidate_lead_provenance || 'merged',
  }));
}

/**
 * @param {{ candidates: unknown[], best_score?: number, low_signal_note?: string|null, noise_counts?: Record<string, number> }} osintPack
 * @param {number} rawRowCount
 * @param {number} internalScore
 */
function computeCandidateSearchOsintStatus(osintPack, rawRowCount, internalScore) {
  const raw = rawRowCount | 0;
  const kept = (osintPack.candidates && osintPack.candidates.length) || 0;
  const best = osintPack.best_score || 0;
  const nc = osintPack.noise_counts || {};
  const lexicalNoiseTotal =
    (Number(nc.lexical_noise) || 0) +
    (Number(nc.dictionary_noise) || 0) +
    (Number(nc.translation_noise) || 0) +
    (Number(nc.name_meaning_noise) || 0);
  const mediaNoiseTotal = Number(nc.media_noise) || 0;
  const genericNoiseTotal = Number(nc.generic_noise) || 0;
  const internalHigh = internalScore >= 62;
  if (kept === 0 && raw === 0) return 'low_signal';
  if (lexicalNoiseTotal >= Math.max(2, kept) && lexicalNoiseTotal > mediaNoiseTotal) return 'lexical_noise';
  if (genericNoiseTotal >= Math.max(2, kept)) return 'generic_noise';
  if (kept === 0 && raw > 0) return 'low_signal';
  if (osintPack.low_signal_note || best < 22) return internalHigh ? 'low_signal_but_valid' : 'low_signal';
  if (best < 42) return 'low_signal';
  return 'success';
}

function computeInitialCandidateConfidence(m, c) {
  let score = 15;
  const reasons = [];

  const foldMission = (s) => fold(s);
  const domains = (m.merged_domains || []).map(normDomain).filter(Boolean);
  const companies = (m.merged_company_name_candidates || []).map((x) => foldMission(x));
  const brands = (m.merged_explicit_brands || []).map((x) => foldMission(x));
  const projects = (m.merged_project_name_candidates || []).map((x) => foldMission(x));
  const fn = foldMission(m.merged_author_first_name || m.author_first_name || '');
  const li = (m.merged_author_last_initial || m.author_last_initial || '').toString().trim().charAt(0).toLowerCase();
  const city = foldMission(stripDept(m.city_name || m.city || ''));
  const dept = m.department_code != null ? String(m.department_code).replace(/\D/g, '') : '';

  const blob = foldMission(
    [c.candidate_name, c.candidate_source_title, c.candidate_source_snippet, c.candidate_source_url].join(' '),
  );

  const dom = normDomain(c.candidate_domain || hostFromUrl(c.candidate_source_url || c.candidate_website || ''));
  if (dom && domains.some((d) => d === dom || dom.endsWith('.' + d) || d.endsWith('.' + dom))) {
    score += 35;
    reasons.push('+35 alignement domaine mission');
  }

  for (const co of companies) {
    if (co && co.length >= 2 && (blob.includes(co) || foldMission(c.candidate_name || '').includes(co))) {
      score += 30;
      reasons.push('+30 nom société cohérent');
      break;
    }
  }

  for (const b of brands) {
    if (b && b.length >= 2 && blob.includes(b)) {
      score += 20;
      reasons.push('+20 marque présente dans le résultat');
      break;
    }
  }

  if (fn && blob.includes(fn)) {
    score += 10;
    reasons.push('+10 prénom retrouvé');
    if (li && new RegExp('\\b' + li + '[a-zà-ÿ.-]*\\b', 'i').test(c.candidate_source_title || '')) {
      score += 5;
      reasons.push('+5 initiale plausible dans le titre');
    }
  }

  if (city && blob.includes(city)) {
    score += 10;
    reasons.push('+10 ville retrouvée');
  }

  if (dept && (c.candidate_source_snippet || '').includes(dept)) {
    score += 3;
    reasons.push('+3 département dans extrait');
  }

  if (c.candidate_type === 'person' && /linkedin\.com\/in\//i.test(c.candidate_source_url || '')) {
    score += 10;
    reasons.push('+10 profil LinkedIn personne');
  }

  if (c.candidate_type === 'cluster_candidate') {
    score = Math.min(score, 45);
    reasons.push('plafond cluster (identité non certaine)');
  }

  if (c.candidate_triggered_patterns && c.candidate_triggered_patterns.includes('SECTOR + LOCATION / CLUSTER MATCH')) {
    score = Math.min(score + 5, 48);
    reasons.push('+5 cluster secteur+lieu (modéré)');
  }

  score = Math.max(0, Math.min(100, Math.round(score)));
  return { score, reasons };
}

function confidenceLabel(s) {
  if (s >= 90) return 'very_strong';
  if (s >= 75) return 'strong';
  if (s >= 55) return 'medium';
  if (s >= 35) return 'weak';
  return 'low';
}

/**
 * Score interne mission (priorité sur OSINT) : société extraite + recoverability.
 * @param {Record<string, unknown>} m
 * @returns {{ score: number, reasons: string[] }}
 */
function computeInternalLeadBase(m) {
  let score = 0;
  const reasons = [];
  const companies = missionCompanyNames(m);
  if (companies.length > 0) {
    score += 80;
    reasons.push('internal:+80 merged_company_name_candidates (description / mission)');
  }
  const recClass = String(m.classified_recoverability || '')
    .toLowerCase()
    .replace(/\s+/g, '_');
  const recMerged = String(m.merged_recoverability_guess || '')
    .toLowerCase()
    .replace(/\s+/g, '_');
  if (recClass === 'very_high' || recMerged === 'very_high') {
    score += 10;
    reasons.push('internal:+10 recoverability very_high');
  }
  return { score, reasons };
}

/**
 * Bonus OSINT uniquement (ne remplace pas le signal interne).
 * @param {number} raw
 * @returns {number}
 */
function osintBonusFromRowScore(raw) {
  const x = Number(raw) || 0;
  if (x >= 60) return 30;
  if (x >= 40) return 20;
  if (x >= 20) return 10;
  return 0;
}

/**
 * Confiance lead hybride (libellés métier).
 * @param {number} score
 * @returns {'very_high'|'high'|'medium'|'low'|'very_low'}
 */
function hybridLeadTier(score) {
  const s = Number(score) || 0;
  if (s >= 90) return 'very_high';
  if (s >= 75) return 'high';
  if (s >= 50) return 'medium';
  if (s >= 25) return 'low';
  return 'very_low';
}

function domainSyntheticCandidate(m, domain) {
  const d = normDomain(domain);
  if (!d || isPlatformDomain(d)) return null;
  const url = 'https://' + d;
  const c = {
    candidate_type: 'company',
    candidate_name: d.split('.')[0] || d,
    candidate_website: url,
    candidate_domain: d,
    candidate_linkedin_person_url: null,
    candidate_linkedin_company_url: null,
    candidate_source_url: url,
    candidate_source_title: 'Domaine extrait de la mission',
    candidate_source_snippet: null,
    candidate_city: stripDept(m.city_name || m.city || '') || null,
    candidate_department: m.department_code != null ? String(m.department_code).replace(/\D/g, '').slice(0, 3) : null,
    candidate_match_reasons: ['Domaine explicite dans la mission (candidat synthétique V1)'],
    candidate_triggered_patterns: ['DETECTION_URL_IN_DESCRIPTION'],
    candidate_confidence_initial: 0,
    candidate_confidence_label: 'strong',
    candidate_osint_raw: 0,
    candidate_osint_bonus: 0,
    candidate_internal_base_score: 0,
    candidate_score_source: 'internal_plus_osint',
    candidate_public_contacts: [],
    candidate_guessed_contacts: [],
    candidate_notes: [],
  };
  const internal = computeInternalLeadBase(m);
  const domainListedBonus = 10;
  const hybrid = Math.min(100, internal.score + domainListedBonus);
  c.candidate_internal_base_score = internal.score;
  c.candidate_osint_bonus = domainListedBonus;
  c.candidate_osint_raw = 0;
  c.candidate_confidence_initial = hybrid;
  c.candidate_confidence_label = hybridLeadTier(hybrid);
  c.candidate_score_source = 'internal_plus_domain_in_mission';
  c.candidate_notes = internal.reasons.concat(['+10 domaine explicite listé dans la mission']).slice(0, 12);
  return c;
}

function buildSkippedOutput(m) {
  const explicit = m.classified_should_search === false;
  return {
    ...m,
    candidate_search_version: SEARCH_CANDIDATES_VERSION,
    candidate_search_status: 'skipped',
    candidate_search_queries_used: [],
    candidate_search_debug: {
      skipped: true,
      reason: m.classified_skip_reason || (explicit ? 'classified_should_search=false' : 'classified_should_search_not_true'),
    },
    candidate_search_results: [],
    candidate_search_notes: [
      explicit ? 'classified_should_search=false' : 'classified_should_search !== true (skip recherche)',
    ],
  };
}

return (async () => {
  try {
    const httpRequest = this.helpers.httpRequest.bind(this.helpers);

    if (item.classified_should_search !== true) {
      return { json: buildSkippedOutput(item) };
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
  let built = buildCandidateSearchQueries(item);
  let queriesUsed = built.queries.map((q) => q.text);
  const debug = {
    ...built.queryDebug,
    provider: 'searxng_local_docker',
    endpoint: searxngBaseUrl,
    searxng_engines: searxngEngines,
    searxng_delay_between_queries_ms: 'random_2000_4000',
    fallback_activated: false,
    fallback_second_pass_debug: null,
  };

  const legacyFromSynthetic = [];
  const notes = [];

  /** Candidat domaine direct : uniquement domaine entreprise (pas plateforme). */
  const doms = (item.merged_domains || []).map(normDomain).filter(Boolean);
  const companyDoms = doms.filter((d) => d && !isPlatformDomain(d));
  for (const d of companyDoms.slice(0, 1)) {
    const syn = domainSyntheticCandidate(item, d);
    if (syn) legacyFromSynthetic.push(syn);
  }

  /** Lignes brutes SearXNG (toutes requêtes) pour scoring unifié. */
  const allRawSearxRows = [];
  const rawByQuery = [];

  async function runQueryBatch(queryObjs, label) {
    for (let i = 0; i < queryObjs.length; i++) {
      const q = queryObjs[i];
      try {
        const response = await httpRequest({
          method: 'GET',
          url: buildSearxngRequestUrl(searxngBaseUrl, q.text, searxngEngines),
          json: true,
          timeout: 25000,
        });
        const body =
          response && response.body && typeof response.body === 'object'
            ? response.body
            : response || {};
        const rr = Array.isArray(body.results) ? body.results : [];
        let hitCount = 0;
        for (const r of rr) {
          const url = String(r.url || '').trim();
          if (!url || !/^https?:\/\//i.test(url)) continue;
          if (/(\.pdf)(\?|$)/i.test(url)) continue;
          hitCount++;
          allRawSearxRows.push({
            url,
            title: r.title,
            content: r.content || r.description || r.snippet || '',
            engines: Array.isArray(r.engines) ? r.engines : [],
            score: typeof r.score === 'number' ? r.score : null,
          });
        }
        rawByQuery.push({
          query: q.text,
          batch: label || 'primary',
          hitCount,
          number_of_results: body.number_of_results || 0,
          unresponsive_engines: Array.isArray(body.unresponsive_engines) ? body.unresponsive_engines : [],
          ok: true,
        });
      } catch (e) {
        rawByQuery.push({
          query: q.text,
          batch: label || 'primary',
          ok: false,
          error: String(e.message || e),
        });
        notes.push('Erreur requête : ' + q.text.slice(0, 60) + ' → ' + String(e.message || e).slice(0, 120));
      }
      if (i < queryObjs.length - 1) {
        await new Promise((r) => setTimeout(r, randomInterRequestDelayMs()));
      }
    }
  }

  await runQueryBatch(built.queries, 'primary');

  const totalHitsPrimary = rawByQuery
    .filter((r) => r.batch === 'primary' && r.ok)
    .reduce((s, r) => s + (typeof r.hitCount === 'number' ? r.hitCount : 0), 0);

  if (totalHitsPrimary === 0 && built.queries.length > 0 && !built.queryDebug.fallback_only_mode) {
    const fbBuilt = buildCandidateSearchQueries(item, { fallbackOnly: true });
    const seenQ = new Set(queriesUsed.map((t) => fold(normalizeQueryValue(t))));
    const extraQs = fbBuilt.queries.filter((q) => !seenQ.has(fold(normalizeQueryValue(q.text))));
    if (extraQs.length) {
      debug.fallback_activated = true;
      debug.fallback_second_pass_debug = fbBuilt.queryDebug;
      queriesUsed = queriesUsed.concat(extraQs.map((q) => q.text));
      await runQueryBatch(extraQs, 'fallback_l0_l1');
    }
  }

  debug.rawByQuery = rawByQuery;
  debug.raw_searx_rows_collected = allRawSearxRows.length;

  let osintPack = buildSearchCandidates(item, allRawSearxRows);
  debug.osint_boost_second_pass = false;

  if ((osintPack.best_score || 0) < 40 && missionCompanyNames(item).length > 0) {
    const boostRaw = buildOsintBoostQueries(item);
    const seenBoost = new Set(queriesUsed.map((t) => fold(normalizeQueryValue(t))));
    const boostObjs = boostRaw
      .filter((q) => !seenBoost.has(fold(normalizeQueryValue(q.text))))
      .map((q) => ({
        text: q.text,
        reasons: q.reasons,
        patterns: q.patterns,
        priority: 99,
        tier: 0,
        query_kind: 'osint_boost',
        query_layer: 0,
        query_complexity: 1,
      }));
    if (boostObjs.length) {
      queriesUsed = queriesUsed.concat(boostObjs.map((x) => x.text));
      await runQueryBatch(boostObjs, 'osint_boost');
      debug.osint_boost_second_pass = true;
      osintPack = buildSearchCandidates(item, allRawSearxRows);
    }
  }

  const leadInternal = computeInternalLeadBase(item);
  debug.lead_hybrid_v6 = {
    internal_base: leadInternal.score,
    internal_reasons: leadInternal.reasons,
    osint_bonus_rule: 'raw>=60→+30; >=40→+20; >=20→+10',
    hybrid_formula: 'min(100, internal_base + osint_bonus)',
  };
  debug.osint_best_score_raw = osintPack.best_score || 0;
  debug.osint_best_score = debug.osint_best_score_raw;
  debug.osint_scored_rows_kept = osintPack.scored_row_count != null ? osintPack.scored_row_count : (osintPack.candidates || []).length;
  debug.osint_confidence_pack = osintPack.confidence;
  debug.osint_confidence =
    osintPack.candidates.length > 0
      ? osintPack.confidence
      : osintPack.company_only_fallback
        ? hybridLeadTier(leadInternal.score)
        : osintPack.confidence;
  debug.osint_low_signal_note = osintPack.low_signal_note || null;
  debug.osint_rejected = (osintPack.rejected || []).slice(0, 48);
  debug.osint_noise_counts = osintPack.noise_counts || {};
  debug.osint_noise_summary = {
    lexical_noise:
      (debug.osint_noise_counts.lexical_noise || 0) +
      (debug.osint_noise_counts.dictionary_noise || 0) +
      (debug.osint_noise_counts.translation_noise || 0) +
      (debug.osint_noise_counts.name_meaning_noise || 0),
    media_noise: debug.osint_noise_counts.media_noise || 0,
    generic_noise: debug.osint_noise_counts.generic_noise || 0,
  };
  if (osintPack.low_signal_note) {
    notes.unshift(String(osintPack.low_signal_note));
  }

  const patOsint = ['SEARXNG_OSINT_V2', 'HYBRID_LEAD_V7'];
  const cleanOsintCandidates = (osintPack.candidates || []).filter((r) => !isHardRejectedNoiseCandidate(r));
  const fromWeb = cleanOsintCandidates.map((row) => scoredRowToLegacyCandidate(item, row, patOsint));

  /** Fusion synthétique + web, une entrée par URL (meilleur score). */
  const merged = legacyFromSynthetic.concat(fromWeb);
  const byUrl = new Map();
  for (const c of merged) {
    const u = fold(c.candidate_source_url || '');
    if (!u) continue;
    const prev = byUrl.get(u);
    if (!prev || (c.candidate_confidence_initial || 0) > (prev.candidate_confidence_initial || 0)) {
      byUrl.set(u, c);
    }
  }
  const webList = [...byUrl.values()].filter((c) => !isHardRejectedNoiseCandidate(c));
  const rawSearxTotal = allRawSearxRows.length;
  let effectiveOsintBestScore = osintPack.best_score || 0;
  const internalPads = leadInternal.score >= 52 ? buildInternalLeadPads(item, leadInternal) : [];
  const osintWeak =
    effectiveOsintBestScore < 24 ||
    !!osintPack.low_signal_note ||
    (osintPack.candidates.length === 0 && rawSearxTotal > 0);

  let top = mergeTopCandidatesWithInternalPads(internalPads, webList, {
    max: 5,
    preferInternalFirst: osintWeak && leadInternal.score >= 58,
  });

  if (
    !top.length &&
    osintPack.company_only_fallback &&
    missionCompanyNames(item).length > 0
  ) {
    top = [buildCompanyOnlyLegacyCandidate(item, osintPack.company_only_fallback)];
    debug.company_only_fallback_injected = true;
  }

  let candidateSearchOsintStatus = computeCandidateSearchOsintStatus(
    osintPack,
    rawSearxTotal,
    leadInternal.score,
  );
  if (debug.osint_noise_summary && debug.osint_noise_summary.lexical_noise >= 3 && webList.length === 0) {
    candidateSearchOsintStatus = 'lexical_noise';
  }

  const hasStrongInternalCompany =
    Array.isArray(item.merged_company_name_candidates) &&
    item.merged_company_name_candidates.length > 0 &&
    Number(item.classified_recoverability_score || 0) >= 80;

  top = (top || []).filter((c) => !isHardRejectedNoiseCandidate(c));

  let companyOnlyFallbackOut = osintPack.company_only_fallback || null;
  let candidateSearchScored = cleanOsintCandidates;
  let effectiveBestCandidate = cleanOsintCandidates.length > 0 ? cleanOsintCandidates[0] : null;
  let candidateSearchLeadCards = buildLeadCardsFromSearchResults(top);

  if (candidateSearchOsintStatus === 'lexical_noise') {
    effectiveOsintBestScore = 0;
    debug.osint_best_score_raw = 0;
    debug.osint_best_score = 0;
    candidateSearchScored = [];
    effectiveBestCandidate = null;
    if (hasStrongInternalCompany && missionCompanyNames(item).length > 0) {
      const coName = String(item.merged_company_name_candidates[0]).trim();
      const padsFull = buildInternalLeadPads(item, leadInternal);
      let companyPad = padsFull.find((p) => p.candidate_type === 'internal_company_inferred');
      top = companyPad ? [companyPad] : [];
      if (!top.length && coName) {
        const hy = Math.min(100, leadInternal.score);
        const src = 'internal://company/' + encodeURIComponent(coName.slice(0, 80));
        const city = stripDept(item.city_name || item.city || '') || null;
        const dept =
          item.department_code != null ? String(item.department_code).replace(/\D/g, '').slice(0, 3) : null;
        top = [
          {
            candidate_type: 'internal_company_inferred',
            candidate_name: coName,
            candidate_website: null,
            candidate_domain: null,
            candidate_linkedin_person_url: null,
            candidate_linkedin_company_url: null,
            candidate_source_url: src,
            candidate_source_title: 'Inféré depuis la mission (classification)',
            candidate_source_snippet:
              'OSINT bruit lexical : conservation du nom de société détecté en interne uniquement.',
            candidate_city: city,
            candidate_department: dept,
            candidate_match_reasons: ['lexical_noise_osint_reset', 'internal_company_inferred'],
            candidate_triggered_patterns: ['INTERNAL_LEXICAL_FALLBACK_V12'],
            candidate_confidence_initial: hy,
            candidate_confidence_01: Math.round((hy / 100) * 1000) / 1000,
            candidate_confidence_label: hybridLeadTier(hy),
            candidate_lead_provenance: 'internal_inferred_company',
            candidate_osint_score: 0,
            candidate_osint_bonus: 0,
            candidate_internal_base_score: leadInternal.score,
            candidate_score_source: 'classification_internal_only',
            candidate_signal_strength: hy >= 75 ? 'high' : hy >= 50 ? 'medium' : 'low',
            candidate_rejected_reason: null,
            candidate_public_contacts: [],
            candidate_guessed_contacts: [],
            candidate_notes: [
              'OSINT lexical noise → fallback internal strong signal',
              'Ne pas utiliser les hits dictionnaire / traduction comme preuve web.',
            ],
          },
        ];
      }
      for (const c of top) {
        c.candidate_osint_bonus = 0;
        c.candidate_confidence_initial = Math.min(Number(c.candidate_confidence_initial) || 0, leadInternal.score);
        c.candidate_confidence_label = hybridLeadTier(c.candidate_confidence_initial);
      }
      const hy01 =
        top[0] != null ? Math.round(((Number(top[0].candidate_confidence_initial) || 0) / 100) * 1000) / 1000 : 0;
      candidateSearchLeadCards = [
        {
          type: 'internal_company_inferred',
          candidate_name: coName,
          name: coName,
          confidence_01: hy01,
          city: top[0] ? top[0].candidate_city || null : null,
          source_url: top[0] ? top[0].candidate_source_url || null : null,
          notes: 'OSINT lexical noise → fallback internal strong signal',
          lead_provenance: 'internal_inferred_company',
        },
      ];
      companyOnlyFallbackOut = {
        type: 'internal_company_inferred',
        candidate_name: coName,
        notes: 'OSINT lexical noise → fallback internal strong signal',
      };
      debug.lexical_noise_internal_fallback_forced = true;
    } else {
      top = [];
      candidateSearchLeadCards = [];
      companyOnlyFallbackOut = null;
    }
  }

  const status = top.length ? 'success' : 'no_results';
  if (!top.length && !notes.length) {
    notes.push('Aucun résultat SearXNG exploitable (URL vide ou PDF uniquement)');
  }

  debug.candidate_search_osint_status = candidateSearchOsintStatus;
  debug.candidate_search_lead_cards = candidateSearchLeadCards;
  const leadHybridMax = Math.max(
    leadInternal.score,
    ...top.map((t) => Number(t.candidate_confidence_initial) || 0),
  );
  debug.lead_hybrid_best_in_results = leadHybridMax;
  debug.lead_hybrid_confidence_tier = hybridLeadTier(leadHybridMax);

  return {
    json: {
      ...item,
      candidate_search_version: SEARCH_CANDIDATES_VERSION,
      candidate_search_status: status,
      candidate_search_queries_used: queriesUsed,
      candidate_search_debug: debug,
      candidate_search_results: top,
      candidate_search_scored: candidateSearchScored,
      candidate_search_best_candidate: effectiveBestCandidate,
      candidate_search_hybrid_best_score: leadHybridMax,
      candidate_search_hybrid_internal_base: leadInternal.score,
      candidate_search_confidence: hybridLeadTier(leadHybridMax),
      candidate_search_confidence_osint_pack: osintPack.confidence,
      candidate_search_low_signal_note: osintPack.low_signal_note || null,
      candidate_search_osint_status: candidateSearchOsintStatus,
      /** Alias court pour intégrations / dashboards (ex. "low_signal", "low_signal_but_valid"). */
      osint_status: candidateSearchOsintStatus,
      osint_noise_summary: debug.osint_noise_summary,
      osint_noise_counts: debug.osint_noise_counts,
      candidate_search_lead_cards: candidateSearchLeadCards,
      candidate_company_only_fallback: companyOnlyFallbackOut,
      candidate_search_osint_ranking: {
        candidates: candidateSearchScored,
        best_candidate: effectiveBestCandidate,
        confidence: hybridLeadTier(leadHybridMax),
        hybrid_best_score: leadHybridMax,
        hybrid_internal_base: leadInternal.score,
        confidence_osint_pack: osintPack.confidence,
        best_score: effectiveOsintBestScore,
        osint_status: candidateSearchOsintStatus,
        osint_noise_summary: debug.osint_noise_summary,
        osint_noise_counts: debug.osint_noise_counts,
        lead_cards: candidateSearchLeadCards,
        low_signal_note: osintPack.low_signal_note || null,
        rejected: (osintPack.rejected || []).slice(0, 32),
        company_only_fallback: companyOnlyFallbackOut,
      },
      candidate_search_notes: notes.slice(0, 12),
    },
  };
  } catch (err) {
    return {
      json: {
        ...item,
        candidate_search_version: SEARCH_CANDIDATES_VERSION,
        candidate_search_status: 'error',
        candidate_search_queries_used: [],
        candidate_search_debug: { fatal: String(err.message || err) },
        candidate_search_results: [],
        candidate_search_osint_status: 'error',
        osint_status: 'error',
        candidate_search_lead_cards: [],
        candidate_search_notes: ['search_candidates exception: ' + String(err.message || err).slice(0, 400)],
      },
    };
  }
})();

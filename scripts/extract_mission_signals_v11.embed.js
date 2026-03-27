/**
 * extract_mission_signals v1.2 — signaux déterministes (pas de réseau, pas d’IA).
 * Copié tel quel dans le nœud Code « Extract mission signals » de scrape_lbf_missions.json
 * (via scripts/inject_extract_signals.mjs).
 */

function dedupeStrings(arr) {
  const seen = new Set();
  const out = [];
  for (const x of arr || []) {
    const s = typeof x === 'string' ? x.trim() : '';
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

function decodeHtmlEntities(s) {
  if (!s || typeof s !== 'string') return '';
  return s
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(parseInt(n, 10)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) =>
      String.fromCharCode(parseInt(n, 16)),
    );
}

/** Texte plié : minuscules, sans accents, espaces normalisés (pour matching). */
function normalizeText(s) {
  if (s == null || typeof s !== 'string') return '';
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * description_clean : lisible (sauts de ligne raisonnables).
 * description_searchable : une ligne normalisée pour mots-clés / secteur.
 */
function cleanDescription(raw) {
  if (raw == null) return { description_clean: null, description_searchable: null };
  let t = String(raw).replace(/__NL__/g, '\n');
  t = decodeHtmlEntities(t);
  t = t.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = t.split('\n').map((line) => line.replace(/[ \t]+/g, ' ').trim());
  const merged = [];
  let prevBlank = false;
  for (const line of lines) {
    if (!line) {
      if (!prevBlank) merged.push('');
      prevBlank = true;
    } else {
      prevBlank = false;
      merged.push(line);
    }
  }
  while (merged.length && merged[0] === '') merged.shift();
  while (merged.length && merged[merged.length - 1] === '') merged.pop();
  let description_clean = merged.join('\n').trim() || null;
  if (description_clean) {
    description_clean = description_clean.replace(/\n{3,}/g, '\n\n').trim();
  }
  const description_searchable = description_clean
    ? normalizeText(description_clean.replace(/\n+/g, ' '))
    : null;
  return { description_clean, description_searchable };
}

/** Prénom + initiale / nom. */
function extractAuthorParts(displayName) {
  if (!displayName || typeof displayName !== 'string') {
    return { author_first_name: null, author_last_initial: null };
  }
  const t = displayName.trim().replace(/\s+/g, ' ');
  if (!t) return { author_first_name: null, author_last_initial: null };
  const tokens = t.split(' ');
  const last = tokens[tokens.length - 1];
  const abbrevLast = /^[A-Za-zÀ-ÿ]\.?$/.test(last);
  if (tokens.length >= 2 && abbrevLast) {
    const first = tokens.slice(0, -1).join(' ');
    return {
      author_first_name: first || null,
      author_last_initial: last.replace(/\./g, '').charAt(0).toUpperCase(),
    };
  }
  if (tokens.length >= 2) {
    const lastWord = last;
    if (/^[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ-]*$/.test(lastWord) && lastWord.length >= 2) {
      return {
        author_first_name: tokens.slice(0, -1).join(' ') || null,
        author_last_initial: lastWord.charAt(0).toUpperCase(),
      };
    }
  }
  if (tokens.length === 1) {
    return { author_first_name: tokens[0], author_last_initial: null };
  }
  return { author_first_name: null, author_last_initial: null };
}

/**
 * URL absente + initiales courtes → default_letter.
 * URL présente → person_photo par défaut ; motifs partenaire/logo → logo.
 */
function inferAvatarType(avatarUrl, authorInitials) {
  const init = authorInitials != null ? String(authorInitials).trim() : '';
  const url = avatarUrl != null ? String(avatarUrl).trim() : '';
  if (!url) {
    if (init.length >= 1 && init.length <= 4) return 'default_letter';
    return 'unknown';
  }
  const u = url.toLowerCase();
  if (
    /logo|brand|partner|sponsor|maif|badge|watermark|favicon|sprite|icon-|partner-/.test(
      u,
    )
  ) {
    return 'logo';
  }
  return 'person_photo';
}

const TLD_GROUP =
  'com|fr|org|io|co|net|eu|dev|app|tech|shop|pro|me|uk|de|es|it|be|ch|ca|us|ai|tv|cloud|studio|design|digital|agency|world|info|biz|xyz';

function extractUrlsAndDomains(title, titleNorm, descriptionClean) {
  const text = [title, titleNorm, descriptionClean].filter(Boolean).join('\n');
  if (!text) return { extracted_urls: [], extracted_domains: [] };

  const urls = [];
  const urlRe = /https?:\/\/[^\s<>"'()[\]{}]+/gi;
  let m;
  while ((m = urlRe.exec(text)) !== null) {
    let u = m[0].replace(/[),.;:]+$/g, '');
    urls.push(u);
  }

  const domainSet = new Set();
  const domainRe = new RegExp(
    '\\b([a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.(' + TLD_GROUP + '))\\b',
    'gi',
  );
  while ((m = domainRe.exec(text)) !== null) {
    domainSet.add(m[1].toLowerCase());
  }
  for (const u of urls) {
    try {
      const host = new URL(u).hostname.replace(/^www\./i, '');
      if (host) domainSet.add(host.toLowerCase());
    } catch (_) {
      /* ignore */
    }
  }

  return {
    extracted_urls: dedupeStrings(urls),
    extracted_domains: dedupeStrings([...domainSet]),
  };
}

function extractEmails(text) {
  if (!text) return [];
  const re = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  const found = text.match(re) || [];
  return dedupeStrings(found.map((e) => e.toLowerCase()));
}

function extractPhones(text) {
  if (!text) return [];
  const candidates = [];
  const patterns = [
    /\+33\s*[1-9](?:[\s.-]*\d{2}){4}/g,
    /0[1-9](?:[\s.-]*\d{2}){4}/g,
    /\(\d{2,4}\)\s*[\d\s.-]{8,}/g,
  ];
  for (const re of patterns) {
    let mm;
    const s = text;
    while ((mm = re.exec(s)) !== null) candidates.push(mm[0]);
  }
  const out = [];
  for (const raw of candidates) {
    const t = raw.trim();
    const noSep = t.replace(/[\s.+()-]/g, '');
    if (/^X+$/i.test(noSep)) continue;
    const digits = t.replace(/\D/g, '');
    if (digits.length < 8 || digits.length > 14) continue;
    const nonSpace = t.replace(/\s/g, '');
    const xRatio = (t.match(/X/gi) || []).length / Math.max(nonSpace.length, 1);
    if (xRatio > 0.2) continue;
    out.push(t);
  }
  return dedupeStrings(out);
}

const STOP_COMPANY = new Set(
  'le la les un une notre votre leur ce cette mon ma mes son sa ses du des de et ou'.split(
    ' ',
  ),
);

function domainToBrandLabel(host) {
  const base = String(host).split('.')[0];
  if (!base || base.length < 3 || /^\d+$/.test(base)) return null;
  return base.charAt(0).toUpperCase() + base.slice(1).toLowerCase();
}

/** Coupe à la première ponctuation forte / saut de ligne, trim, max 50 caractères. */
function sanitizeCandidateName(raw) {
  if (raw == null) return null;
  let s = String(raw).trim().replace(/\s+/g, ' ');
  if (!s) return null;
  const firstLine = s.split(/\n/)[0].trim();
  const beforeComma = firstLine.split(',')[0].trim();
  const beforeDot = beforeComma.split('.')[0].trim();
  s = beforeDot;
  s = s.replace(/[.;:!?]+$/g, '').trim();
  if (s.length > 50) s = s.slice(0, 50).trim();
  s = s.replace(/[.;:!?]+$/g, '').trim();
  return s || null;
}

const BRAND_SPAM_WORDS = [
  'merci',
  'cordialement',
  'bonjour',
  'bonsoir',
  'salut',
  'proposition',
  'veuillez',
  'pourriez',
  'pourrait',
  'activite',
  'consiste',
];

/** Filtre anti faux positifs (ex. « LWS Merci de me faire… ») : préfère rejeter. */
function isLikelyValidBrandName(s) {
  if (!s) return false;
  if (s.length > 50) return false;
  const folded = normalizeText(s);
  for (const w of BRAND_SPAM_WORDS) {
    if (folded.includes(w)) return false;
  }
  const words = s.split(/\s+/).filter(Boolean);
  if (words.length > 4) return false;
  return true;
}

function pushCompanyCandidate(found, raw) {
  const name = sanitizeCandidateName(raw);
  if (!name || name.length < 2 || STOP_COMPANY.has(name.toLowerCase())) return;
  if (!isLikelyValidBrandName(name)) return;
  found.push(name);
}

/** Motifs société + « ma marque » / domaines → marque probable (v1.2 : captures courtes). */
function extractCompanyCandidates(descriptionClean, domains) {
  if (!descriptionClean) return [];
  const d = descriptionClean;
  const found = [];

  const patterns = [
    /([A-ZÀ-ÿ][A-Za-zÀ-ÿ0-9&'-]{1,48})\s+est\s+une\s+soci[eé]t[eé]/giu,
    /notre\s+soci[eé]t[eé]\s+([A-ZÀ-ÿ][A-Za-zÀ-ÿ0-9&'-]{1,48})/giu,
    /ma\s+soci[eé]t[eé]\s+([A-ZÀ-ÿ][A-Za-zÀ-ÿ0-9&'-]{1,48})/giu,
    /notre\s+entreprise\s+([A-ZÀ-ÿ][A-Za-zÀ-ÿ0-9&'-]{1,48})/giu,
    /ma\s+entreprise\s+([A-ZÀ-ÿ][A-Za-zÀ-ÿ0-9&'-]{1,48})/giu,
    /([A-ZÀ-ÿ][A-Za-zÀ-ÿ0-9&'-]{1,48})\s+est\s+une\s+entreprise/giu,
    /\bchez\s+((?:L[''’]|D[''’])?[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ0-9&'-]*(?:\s+[A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9&'-]*){0,3})\b/gu,
  ];
  for (const re of patterns) {
    let mm;
    while ((mm = re.exec(d)) !== null) {
      pushCompanyCandidate(found, mm[1]);
    }
  }

  const marqueRe =
    /ma\s+marque\s*,?\s*((?:L[''’]|D[''’])?[A-Za-zÀ-ÿ0-9][^.,\n]{0,80})/giu;
  let mm;
  while ((mm = marqueRe.exec(d)) !== null) {
    pushCompanyCandidate(found, mm[1]);
  }

  const notreMarqueRe =
    /notre\s+marque\s+(?:est\s+)?((?:L[''’]|D[''’])?[A-Za-zÀ-ÿ0-9][^.,\n]{0,80})/giu;
  while ((mm = notreMarqueRe.exec(d)) !== null) {
    pushCompanyCandidate(found, mm[1]);
  }

  const siteRe =
    /notre\s+site\s+([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z]{2,24})+)/gi;
  while ((mm = siteRe.exec(d)) !== null) {
    const host = mm[1].split('/')[0].toLowerCase();
    const brand = domainToBrandLabel(host.replace(/^www\./i, ''));
    if (brand) pushCompanyCandidate(found, brand);
  }

  for (const dom of domains || []) {
    const brand = domainToBrandLabel(dom);
    if (brand) pushCompanyCandidate(found, brand);
  }

  return dedupeStrings(found).slice(0, 16);
}

function pushProjectCandidate(found, raw) {
  const name = sanitizeCandidateName(raw);
  if (!name || name.length < 2) return;
  if (name.length > 50) return;
  const folded = normalizeText(name);
  if (/merci|cordialement|bonjour|proposition|veuillez/.test(folded)) return;
  const words = name.split(/\s+/).filter(Boolean);
  if (words.length > 4) return;
  if (/^(web|mobile|saas|interne)$/i.test(name)) return;
  found.push(name);
}

/** Projets (séparé des sociétés) : acronymes, « projet X », « plateforme X », etc. */
function extractProjectCandidates(descriptionClean) {
  if (!descriptionClean) return [];
  const d = descriptionClean;
  const found = [];
  const re1 = /([A-ZÀ-ÿ][A-Za-zÀ-ÿ0-9]{1,40})\s+est\s+un\s+projet/gu;
  const reCaps = /\b([A-Z]{3,})\s+est\s+un\s+projet\b/gu;
  const re2 = /\bprojet\s+([A-ZÀ-ÿ][A-Za-zÀ-ÿ0-9]{2,40})\b/gu;
  const re2b = /(?:\bprojet|\bapplication|\bplateforme)\s+([A-Z]{2,})\b/gu;
  const re3 = /\bapplication\s+([A-ZÀ-ÿ][A-Za-zÀ-ÿ0-9]{2,32})\b/gu;
  const re3b = /\bapplication\s+([A-Z]{2,})\b/gu;
  const re4 = /projet\s+nomm[eé]\s+([A-ZÀ-ÿ][A-Za-zÀ-ÿ0-9]{2,32})/giu;
  const rePlate = /\bplateforme\s+([A-ZÀ-ÿ][A-Za-zÀ-ÿ0-9]{2,32})\b/gu;
  const rePlateCaps = /\bplateforme\s+([A-Z]{2,})\b/gu;
  let mm;
  while ((mm = re1.exec(d)) !== null) pushProjectCandidate(found, mm[1]);
  while ((mm = reCaps.exec(d)) !== null) pushProjectCandidate(found, mm[1]);
  while ((mm = re2.exec(d)) !== null) pushProjectCandidate(found, mm[1]);
  while ((mm = re2b.exec(d)) !== null) pushProjectCandidate(found, mm[1]);
  while ((mm = re3.exec(d)) !== null) pushProjectCandidate(found, mm[1]);
  while ((mm = re3b.exec(d)) !== null) pushProjectCandidate(found, mm[1]);
  while ((mm = re4.exec(d)) !== null) pushProjectCandidate(found, mm[1]);
  while ((mm = rePlate.exec(d)) !== null) pushProjectCandidate(found, mm[1]);
  while ((mm = rePlateCaps.exec(d)) !== null) pushProjectCandidate(found, mm[1]);
  return dedupeStrings(found).slice(0, 16);
}

const TECH_PHRASES = [
  'app store',
  'play store',
  'react native',
  'spring boot',
  'machine learning',
  'deep learning',
  'business intelligence',
  'power bi',
  'google cloud',
  'azure devops',
  'ci/cd',
  'rest api',
  'web service',
  'easy vista',
  'easyvista',
  'visual studio',
  'vs code',
  'node.js',
  'next.js',
  'vue.js',
  'make.com',
  'objective-c',
  'objective c',
  'réalité augmentée',
  'realite augmentee',
  'circuit imprimé',
  'circuit imprime',
  'schéma électronique',
  'schema electronique',
];

const TECH_WORDS = [
  'api',
  'sdk',
  'uuid',
  'javascript',
  'typescript',
  'python',
  'php',
  'ruby',
  'rust',
  'mysql',
  'postgresql',
  'postgres',
  'mongodb',
  'redis',
  'elasticsearch',
  'kafka',
  'rabbitmq',
  'filemaker',
  'symfony',
  'sylius',
  'laravel',
  'django',
  'fastapi',
  'nestjs',
  'express',
  'graphql',
  'openapi',
  'swagger',
  'docker',
  'kubernetes',
  'terraform',
  'ansible',
  'jenkins',
  'nginx',
  'traefik',
  'git',
  'github',
  'gitlab',
  'bitbucket',
  'flutter',
  'swift',
  'kotlin',
  'xcode',
  'android',
  'ios',
  'mobile',
  'backend',
  'frontend',
  'fullstack',
  'microservice',
  'websocket',
  'oauth',
  'jwt',
  'ldap',
  'saas',
  'paas',
  'iaas',
  'crm',
  'erp',
  'n8n',
  'zapier',
  'notion',
  'airtable',
  'shopify',
  'liquid',
  'woocommerce',
  'prestashop',
  'magento',
  'stripe',
  'vercel',
  'netlify',
  'firebase',
  'supabase',
  'aws',
  'gcp',
  'azure',
  'cloudflare',
  'tailwind',
  'bootstrap',
  'webpack',
  'vite',
  'svelte',
  'angular',
  'react',
  'vue',
  'jquery',
  'html',
  'css',
  'sass',
  'scss',
  'electron',
  'capacitor',
  'lovable',
  'integromat',
  'pcb',
  'fpga',
  'arduino',
  'stm32',
  'esp32',
  'mqtt',
  'iot',
  'kicad',
  'altium',
  'electronique',
  'microcontroleur',
  'microcontroleurs',
  'microcontroller',
  'microcontrollers',
  'schema',
  'schemas',
  'schéma',
  'schémas',
  'composant',
  'composants',
  'app',
  'web',
  'gpu',
  'cuda',
  'opencv',
  'tensorflow',
  'pytorch',
  'selenium',
  'cypress',
  'jest',
  'playwright',
  'prisma',
  'sequelize',
  'typeorm',
  'hibernate',
  'spring',
  'dotnet',
  'java',
  'scala',
  'elixir',
  'strapi',
  'wordpress',
  'drupal',
  'salesforce',
  'hubspot',
  'odoo',
  'sap',
  'pentest',
  'helm',
  'prometheus',
  'grafana',
  'easyvista',
];

const BUSINESS_PHRASES = [
  'google ads',
  'suivi de chantier',
  'rapports journaliers',
  'contrôle qualité',
  'controle qualite',
  'paiement en ligne',
  'no-code',
  'low-code',
  'tableau de bord',
  'photographie scolaire',
  'photo scolaire',
];

const BUSINESS_WORDS = [
  'prototype',
  'produit',
  'marque',
  'boutique',
  'conversion',
  'paiement',
  'stock',
  'leads',
  'seo',
  'sea',
  'annuaire',
  'visibilite',
  'visibilité',
  'devis',
  'factures',
  'facturation',
  'chantier',
  'sav',
  'collaboration',
  'associe',
  'associé',
  'cofondateur',
  'marketplace',
  'audit',
  'automatisation',
  'nocode',
  'lowcode',
  'workflow',
  'support',
  'maintenance',
  'prospection',
  'relance',
  'newsletter',
  'reporting',
  'kpi',
  'recrutement',
  'onboarding',
  'fidelisation',
  'abonnement',
  'licence',
  'plateforme',
  'projet',
];

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Phrases : sous-chaîne sur texte déjà normalisé. Mots : limite de mot (lookbehind/lookahead). */
function extractTechKeywords(haystackNormalized) {
  const h = haystackNormalized;
  if (!h) return [];
  const hit = [];
  for (const ph of TECH_PHRASES) {
    const p = normalizeText(ph);
    if (p && h.includes(p)) hit.push(p);
  }
  if (h.includes('.net')) hit.push('.net');
  if (h.includes('c#') || h.includes('c sharp')) hit.push('c#');
  if (/\bgo\b/.test(h)) hit.push('go');
  for (const kw of TECH_WORDS) {
    const k = kw.toLowerCase();
    if (k === 'go') continue;
    if (k.includes(' ') || k.includes('/')) {
      if (h.includes(k)) hit.push(k);
      continue;
    }
    const re = new RegExp('(?<![\\w-])' + escapeRegExp(k) + '(?![\\w-])', 'i');
    if (re.test(h)) hit.push(k);
  }
  return dedupeStrings(hit);
}

function extractBusinessKeywords(haystackNormalized) {
  const h = haystackNormalized;
  if (!h) return [];
  const hit = [];
  for (const ph of BUSINESS_PHRASES) {
    const p = normalizeText(ph);
    if (p && h.includes(p)) hit.push(p);
  }
  for (const kw of BUSINESS_WORDS) {
    const k = kw.toLowerCase();
    if (k.includes(' ') || k.includes('-')) {
      if (h.includes(normalizeText(k)) || h.includes(k)) hit.push(k);
      continue;
    }
    const re = new RegExp('(?<![\\w-])' + escapeRegExp(k) + '(?![\\w-])', 'i');
    if (re.test(h)) hit.push(k);
  }
  return dedupeStrings(hit);
}

/**
 * Secteur conservateur : ordre = spécificité ; sinon unknown.
 * Valeurs : btp, ecommerce, automation, education, photography, mobile_app, fashion,
 * forensics, consulting, healthcare, hardware, local_services, unknown
 */
function inferSector(titleRaw, haystackNormalized) {
  const t = haystackNormalized;
  if (!t) return 'unknown';

  const has = (sub) => t.includes(normalizeText(sub));

  if (
    has('pcb') ||
    has('microcontroleur') ||
    has('microcontroleurs') ||
    has('microcontroller') ||
    has('microcontrollers') ||
    has('circuit imprime') ||
    has('schema electronique') ||
    has('schema') ||
    has('schemas') ||
    has('composant') ||
    has('composants') ||
    has('electronique') ||
    has('arduino') ||
    has('stm32') ||
    has('esp32') ||
    has('fpga') ||
    has('kicad') ||
    has('altium')
  ) {
    return 'hardware';
  }

  if (
    has('forensic') ||
    has('forensique') ||
    has('recuperation de donnees') ||
    has('recuperation des donnees')
  ) {
    return 'forensics';
  }

  if (
    has('psychologue') ||
    has('psychologues') ||
    has('sante mentale') ||
    has('clinique') ||
    has('hopital') ||
    (has('medical') && (has('patient') || has('soin')))
  ) {
    return 'healthcare';
  }

  if (
    has('photographie scolaire') ||
    has('photo scolaire') ||
    has('photographe') ||
    (has('photographie') && !has('electronique'))
  ) {
    return 'photography';
  }

  if (
    has('ecole') ||
    has('ecoles') ||
    has('universite') ||
    has('etudiant') ||
    has('pedagogie') ||
    has('enseignement') ||
    has('e-learning') ||
    has('apprenant') ||
    has('cursus')
  ) {
    return 'education';
  }

  if (
    has('chantier') ||
    has('btp') ||
    has('conducteur') ||
    has('conducteurs de travaux') ||
    has('macon') ||
    has('gros oeuvre') ||
    has('suivi de chantier')
  ) {
    return 'btp';
  }

  if (
    has('n8n') ||
    has('zapier') ||
    has('make.com') ||
    has('integromat') ||
    has('automatisation') ||
    has('no-code') ||
    has('nocode') ||
    has('low-code') ||
    has('lowcode')
  ) {
    return 'automation';
  }

  if (
    has('shopify') ||
    has('woocommerce') ||
    has('boutique en ligne') ||
    has('prestashop') ||
    has('magento') ||
    has('ecommerce') ||
    has('e-commerce') ||
    has('panier')
  ) {
    return 'ecommerce';
  }

  if (
    has('flutter') ||
    has('react native') ||
    has('app store') ||
    has('play store') ||
    has('testflight') ||
    has('application mobile') ||
    has('app mobile') ||
    (has('ios') && (has('app') || has('mobile'))) ||
    (has('android') && (has('app') || has('mobile'))) ||
    (has('swift') && has('application')) ||
    (has('kotlin') && has('application'))
  ) {
    return 'mobile_app';
  }

  if (
    has('mode') ||
    has('fashion') ||
    has('textile') ||
    has('pret a porter') ||
    has('vetement') ||
    has('chaussures') ||
    has('glamour')
  ) {
    return 'fashion';
  }

  if (has('cabinet de conseil') || has('conseil en strategie')) {
    return 'consulting';
  }

  if (
    has('plombier') ||
    has('electricien') ||
    has('depannage') ||
    has('a domicile')
  ) {
    return 'local_services';
  }

  return 'unknown';
}

/** Domaine complet + libellé dérivé (ex. maisonkaya.org + Maisonkaya), sans doublons inutiles. */
function buildExplicitBrands(companyCandidates, projectCandidates, domains) {
  const labels = [];
  for (const d of domains || []) {
    const dom = String(d).trim().toLowerCase();
    if (!dom) continue;
    labels.push(dom);
    const b = domainToBrandLabel(dom);
    if (b) labels.push(b);
  }
  return dedupeStrings([
    ...(companyCandidates || []),
    ...(projectCandidates || []),
    ...labels,
  ]);
}

const MAX_SEARCH_HINT_LEN = 40;

/** Tokens courts pour Google / LinkedIn : pas de phrases, pas de ponctuation traînante. */
function cleanSearchHintTokens(tokens) {
  const seen = new Set();
  const out = [];
  for (const raw of tokens || []) {
    if (raw == null) continue;
    let s = String(raw).trim();
    if (s.length < 2) continue;
    s = s.split('\n')[0];
    s = s.split(',')[0].trim();
    s = s.split('.')[0].trim();
    s = s.replace(/[.;:!?,]+$/g, '').trim();
    if (s.length > MAX_SEARCH_HINT_LEN) s = s.slice(0, MAX_SEARCH_HINT_LEN).trim();
    if (s.length < 2) continue;
    const key = s.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

function buildSearchHintTokens(payload) {
  const tokens = [];
  const add = (x, opts = {}) => {
    if (x == null) return;
    const s = String(x).trim();
    const minLen = opts.minLen != null ? opts.minLen : 2;
    if (s.length < minLen) return;
    tokens.push(s);
  };

  add(payload.author_first_name);
  if (payload.author_last_initial) add(payload.author_last_initial, { minLen: 1 });
  add(payload.city_name);
  add(payload.city);

  if (payload.sector_guess && payload.sector_guess !== 'unknown') {
    add(payload.sector_guess);
  }

  for (const x of payload.extracted_company_name_candidates || []) add(x);
  for (const x of payload.extracted_project_name_candidates || []) add(x);
  for (const x of payload.extracted_domains || []) add(x);
  for (const x of payload.extracted_explicit_brands || []) add(x);
  for (const x of payload.tech_keywords || []) add(x);
  for (const x of payload.business_keywords || []) add(x);

  return cleanSearchHintTokens(tokens).slice(0, 48);
}

/** city_name + department_code uniquement (évite « Paris (75) » en doublon). */
function buildLocationTokens(m) {
  const cityName =
    m.city_name != null && String(m.city_name).trim()
      ? String(m.city_name).trim()
      : null;
  let dept =
    m.department_code != null ? String(m.department_code).replace(/\D/g, '') : '';
  if (dept.length > 3) dept = dept.slice(0, 3);
  const out = [];
  if (cityName) out.push(cityName);
  if (dept.length >= 2) out.push(dept);
  return dedupeStrings(out);
}

function extractMissionSignals(m) {
  const title = m.title != null ? String(m.title) : '';
  const titleNorm =
    m.title_normalized != null ? String(m.title_normalized) : normalizeText(title);

  const { description_clean, description_searchable } = cleanDescription(m.description);

  const author = extractAuthorParts(m.author_display_name);

  const { extracted_urls, extracted_domains } = extractUrlsAndDomains(
    title,
    titleNorm,
    description_clean,
  );

  const textBlob = [title, description_clean].filter(Boolean).join('\n');

  const companyCandidates = extractCompanyCandidates(description_clean, extracted_domains);
  const projectCandidates = extractProjectCandidates(description_clean);

  const haystackForKeywords = normalizeText(
    [title, titleNorm, description_searchable || ''].join(' '),
  );

  const tech_keywords = extractTechKeywords(haystackForKeywords);
  const business_keywords = extractBusinessKeywords(haystackForKeywords);
  const sector_guess = inferSector(title, haystackForKeywords);

  const explicitBrands = buildExplicitBrands(
    companyCandidates,
    projectCandidates,
    extracted_domains,
  );

  const base = {
    ...author,
    author_avatar_type: inferAvatarType(m.author_avatar_url, m.author_initials),
    normalized_description: description_clean,
    description_clean,
    description_searchable,
    extracted_urls,
    extracted_domains,
    extracted_email_candidates: extractEmails(textBlob),
    extracted_phone_candidates: extractPhones(textBlob),
    extracted_company_name_candidates: companyCandidates,
    extracted_project_name_candidates: projectCandidates,
    tech_keywords,
    business_keywords,
    sector_guess,
    extracted_explicit_brands: explicitBrands,
  };

  base.search_hint_tokens = buildSearchHintTokens({
    ...base,
    city: m.city,
    city_name: m.city_name,
  });
  base.extracted_location_tokens = buildLocationTokens(m);

  return base;
}

const items = $input.all();
return items.map((item) => ({
  json: { ...item.json, ...extractMissionSignals(item.json) },
}));

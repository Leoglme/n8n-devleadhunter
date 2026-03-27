/**
 * classify_mission_with_rules — décision métier déterministe (pas d'IA, pas de réseau).
 * Entrée : sortie de final_cleanup_and_normalization (item mission avec merged_*).
 */
const item = $input.item.json;

const CLASSIFICATION_VERSION = 4;

const BLOCK_SKIP = [
  'formation',
  'formateur',
  'formateurs',
  'intervenant',
  'wordpress',
  'woocommerce',
  'e-commerce',
  'ecommerce',
];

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

function fold(s) {
  if (s == null || typeof s !== 'string') return '';
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function buildHaystack(m) {
  const parts = [
    m.title,
    m.title_normalized,
    m.description_searchable,
    m.normalized_description,
    m.description_clean,
    (m.merged_company_name_candidates || []).join(' '),
    (m.merged_project_name_candidates || []).join(' '),
    (m.merged_tech_keywords || []).join(' '),
    (m.merged_business_keywords || []).join(' '),
    (m.merged_explicit_brands || []).join(' '),
    (m.merged_search_hint_tokens || []).join(' '),
    m.merged_sector_guess,
    m.merged_mission_type_guess,
    m.merged_business_intent_guess,
  ];
  return parts.filter(Boolean).join(' \n ');
}

/** Texte pour l’intent métier : hors merged_*_guess IA (évite faux « associate »). */
function buildIntentSourceText(m) {
  const parts = [
    m.title,
    m.title_normalized,
    m.description_searchable,
    m.normalized_description,
    m.description_clean,
    (m.merged_company_name_candidates || []).join(' '),
    (m.merged_project_name_candidates || []).join(' '),
    (m.merged_tech_keywords || []).join(' '),
    (m.merged_business_keywords || []).join(' '),
    (m.merged_explicit_brands || []).join(' '),
    (m.merged_search_hint_tokens || []).join(' '),
  ];
  return parts.filter(Boolean).join(' \n ');
}

function nonEmptyArray(a) {
  return Array.isArray(a) && a.some((x) => x != null && String(x).trim() !== '');
}

function shouldSkipFromFilters(m) {
  if (m.kept === false) return { skip: true, reason: 'not_kept' };
  const er = m.excluded_reason;
  if (er != null && String(er).trim() !== '') {
    const ef = fold(String(er));
    for (const b of BLOCK_SKIP) {
      if (ef.includes(fold(b)) || ef.includes('keyword:' + fold(b))) {
        return { skip: true, reason: String(er).trim() };
      }
    }
    return { skip: true, reason: String(er).trim() };
  }
  return { skip: false, reason: null };
}

function cityFold(m) {
  const c = m.city_name != null ? String(m.city_name).trim() : '';
  return fold(c.replace(/\s*\(\s*\d{2,3}\s*\)\s*$/, '').trim());
}

/** Activité / boutique / site « réels » : priorité company_request sur indie. */
function hasStrongOperatingBusinessSignals(hay) {
  const shopifyBiz =
    /\bshopify\b/i.test(hay) &&
    /notre|boutique|magasin|vente|commande|client|stock|e-?commerce|commerce\s+en\s+ligne/i.test(hay);
  return (
    /nous\s+recherchons|nous\s+recrutons|nous\s+cherchons/i.test(hay) ||
    /notre\s+boutique|notre\s+magasin|notre\s+site(\s+web)?|notre\s+entreprise|notre\s+e-?commerce|notre\s+commerce/i.test(
      hay,
    ) ||
    /nous\s+sommes(\s+une)?\s+(entreprise|soci[ée]t[ée]|marque|boutique)/i.test(hay) ||
    /boutique\s+shopify|shopify\s+boutique|notre\s+shopify|sur\s+shopify|notre\s+boutique\s+shopify/i.test(hay) ||
    shopifyBiz ||
    /besoin\s+m[ée]tier|activit[ée]\s+r[ée]elle|site\s+r[ée]el|business\s+r[ée]el|boutique\s+existante|marque\s+existante/i.test(
      hay,
    ) ||
    /notre\s+partenaire\s+externe|avec\s+notre\s+fournisseur/i.test(hay)
  );
}

/** Contexte outil interne / automatisation : le mot "leads" seul ne doit pas classer lead-gen. */
function hasAutomationOrInternalToolContext(hay) {
  return (
    /\bnotion\b|\bairtable\b|\bn8n\b|\bzapier\b|\bmake\.com\b|\bhubspot\b|\bsalesforce\b|\bpipedrive\b|\bmonday\.com\b|\bworkflow(s)?\b|\bprocessus\b|\bautomatisation\b|\boutil interne\b|\blogiciel m[ée]tier\b|\boutil m[ée]tier\b|\bint[ée]gration\b|\bintégration\b|\bapi\b|\bwebhook\b|\bscript\b|\baudit\b/i.test(
      hay,
    ) || /\bcrm\b/i.test(hay)
  );
}

/** Signaux marketing / acquisition locale forts (hors seul mot "leads"). */
function hasStrongLeadGenMarketingSignal(hay) {
  return (
    /\bseo\b|\bsea\b|google ads|r[ée]f[ée]rencement(\s+local|\s+web)?|campagnes?\s+de\s+leads|g[ée]n[ée]ration\s+de\s+prospects|acquisition\s+locale|appels\s+entrants|lead\s+gen\b|g[ée]n[ée]rer\s+des\s+leads|webmaster.*lead|publicit[ée]\s+locale/i.test(
      hay,
    ) ||
    /\bvitrier\b|\bplombier\b|\bserrurier\b|\bd[ée]pannage\b|\bartisan(s)?\s+locaux?\b|\bartisan\b.*\blocal/i.test(hay)
  );
}

function hasWeakIsolatedLeadMention(hay) {
  if (!/\bleads?\b/i.test(hay)) return false;
  return !hasStrongLeadGenMarketingSignal(hay);
}

function isStrongLeadGenMission(m, hay) {
  const reasons = [];
  const localSvc =
    (m.merged_sector_guess || '') === 'local_services' &&
    /\bvitrier\b|\bplombier\b|\bserrurier\b|\bd[ée]pannage\b/i.test(hay);
  if (localSvc) {
    reasons.push('Secteur services locaux + métier dépannage / artisan');
    return { ok: true, reasons };
  }

  if (hasWeakIsolatedLeadMention(hay) && hasAutomationOrInternalToolContext(hay)) {
    return { ok: false, reasons: ['Mention « leads » dans contexte automatisation / outil interne → pas lead-gen marketing'] };
  }

  if (!hasStrongLeadGenMarketingSignal(hay)) {
    const kwHit = (m.merged_business_keywords || []).some((k) => {
      const x = fold(k);
      return (
        /\bseo\b/.test(x) ||
        x.includes('sea') ||
        x === 'google ads' ||
        /r[ée]f[ée]rencement/.test(x) ||
        /lead\s*gen|leads?\s*campagne|prospects?/.test(x)
      );
    });
    if (!kwHit) return { ok: false, reasons: [] };
    if (hasAutomationOrInternalToolContext(hay) && !/\bseo\b|\bsea\b|google ads|r[ée]f[ée]rencement/i.test(hay)) {
      return { ok: false, reasons: ['Keywords business ambigus + contexte outil / CRM → pas lead-gen stricte'] };
    }
  }

  if (hasStrongLeadGenMarketingSignal(hay)) {
    reasons.push('Combinaison marketing / acquisition / artisan local explicite');
    return { ok: true, reasons };
  }

  return { ok: false, reasons: [] };
}

/** Contexte clairement solo / perso : affaiblit startup sauf signaux venture explicites. */
function hasIndieSoloSurface(hay) {
  return /side\s+project|projet\s+perso|\blovable\b|\bbubble\b|mon\s+app|finir\s+mon|petit\s+cr[ée]ateur|exp[ée]rimentation\s+perso|id[ée]e\s+d['’]app/i.test(
    hay,
  );
}

function isStrongStartupMission(m, hay) {
  const reasons = [];

  const ventureCore =
    /\bsaas\b|cofondateur|co[-\s]?fondateur|\bassociés?\b|\bassociées?\b|\bparts?\b|r[ée]partition|investisseur|\bstartup\b|vision\s+long\s+terme|march[ée]\s+identifi[ée]e?|entrer\s+dans\s+la\s+soci[ée]t[ée]|lever\s+de\s+fonds|mise\s+en\s+soci[ée]t[ée]|capital\s+social|\bcapital\b|\bequity\b|\bactionnaires?\b|venture|traction|business\s+model|go[-\s]?to[-\s]?market|lev[ée]e|amor[çc]age|\bseed\b|s[ée]rie\s*a\b/i.test(
      hay,
    );

  const structuredProduct =
    /logique\s+produit|produit\s+saas|logiciel\s+saas|recherche\s+un\s+associ/i.test(hay) ||
    (/\bprojet\s+structur[ée]\b/i.test(hay) &&
      /\b(march[ée]|saas|investisseur|vision|traction|clients?\s+b2b|b2b)\b/i.test(hay));

  const plateformeVenture =
    /\bplateforme\b/i.test(hay) &&
    /\b(march[ée]|saas|b2b|venture|mon[ée]tisation|abonnement|r[ée]current|mrr|chiffre\s+d['’]?affaires)\b/i.test(hay);

  if (hasIndieSoloSurface(hay) && !ventureCore && !structuredProduct && !plateformeVenture) {
    return { ok: false, reasons: ['Surface indie / perso sans signaux venture explicites'] };
  }

  if (ventureCore || structuredProduct || plateformeVenture) {
    reasons.push('Signaux startup / venture / produit structuré explicites');
    return { ok: true, reasons };
  }

  const techSaaSOnly =
    (m.merged_tech_keywords || []).some((k) => /\bsaas\b/i.test(fold(k))) &&
    (/\bsaas\b/i.test(hay) || /produit\s+saas|logiciel\s+saas|application\s+saas/i.test(hay));
  if (techSaaSOnly) {
    reasons.push('SaaS explicite (texte ou stack)');
    return { ok: true, reasons };
  }

  const hasProject = nonEmptyArray(m.merged_project_name_candidates);
  if (hasProject && ventureCore) {
    reasons.push('Nom de projet + signaux venture');
    return { ok: true, reasons };
  }

  return { ok: false, reasons: [] };
}

function isCompanyRequestMission(m, hay) {
  const reasons = [];
  const hasCo = nonEmptyArray(m.merged_company_name_candidates);
  const hasDom = nonEmptyArray(m.merged_domains);
  const hasBrand = nonEmptyArray(m.merged_explicit_brands);

  const companyPhrase =
    /nous\s+sommes\s+une\s+entreprise|notre\s+soci[ée]t[ée]|notre\s+entreprise|\bentreprise\s+qui\s+|\bsarl\b|\bsas\b|\beurl\b|\bsasu\b/i.test(
      hay,
    );
  const ecommerceBrand =
    /site\s+(e-?commerce|boutique)\b.*\b(marque|notre\s+marque|collection)|\bshopify\b.*\bmarque/i.test(hay) ||
    (/\bmarque\b/i.test(hay) && /\b(e-?commerce|boutique|shopify)\b/i.test(hay));
  const internalTool =
    /\boutil\s+interne\b|\bdemande\s+d['’]?entreprise\b|\bpour\s+notre\s+activit[ée]\b|\blogiciel\s+m[ée]tier\b|\bgestion\s+d['’]?entreprise\b|\bautomatisation\b.*\b(processus|entreprise)/i.test(
      hay,
    );

  const operating = hasStrongOperatingBusinessSignals(hay);

  if (hasCo) reasons.push('Candidats nom société (merged_company_name_candidates)');
  if (hasDom) reasons.push('Domaine explicite (merged_domains)');
  if (hasBrand) reasons.push('Marque explicite (merged_explicit_brands)');
  if (companyPhrase) reasons.push('Formulation entreprise structurée');
  if (ecommerceBrand) reasons.push('E-commerce / marque existante');
  if (internalTool) reasons.push('Besoin outil interne / logiciel métier entreprise');
  if (operating) reasons.push('Signaux activité réelle (boutique, site, Shopify, nous recherchons…)');

  const ok =
    hasCo || hasDom || hasBrand || companyPhrase || ecommerceBrand || internalTool || operating;
  return { ok, reasons };
}

function isIndieProjectMission(m, hay) {
  const reasons = [];
  if (isCompanyRequestMission(m, hay).ok) {
    return { ok: false, reasons: [] };
  }

  const hasCo = nonEmptyArray(m.merged_company_name_candidates);
  const hasDom = nonEmptyArray(m.merged_domains);
  const hasBrand = nonEmptyArray(m.merged_explicit_brands);
  const hasProject = nonEmptyArray(m.merged_project_name_candidates);

  const budgetMax = m.budget_max != null ? Number(m.budget_max) : null;
  const lowBudget = Number.isFinite(budgetMax) && budgetMax > 0 && budgetMax < 2000;

  const indieHay =
    /side\s+project|projet\s+perso|mon\s+app|finir\s+mon|exp[ée]rimentation|\bsolo\b|id[ée]e\s+d['’]app|petit\s+budget|\bmvp\b.*\bsolo|prototype\b|lancer\s+un\s+test/i.test(
      hay,
    );
  const indieStack = (m.merged_tech_keywords || []).some((k) =>
    /lovable|bubble|no-?code|nocode|webflow\s*\+?\s*airtable/i.test(fold(k)),
  );

  const lowIdentity = !hasCo && !hasDom && !hasBrand;
  if (!(indieHay || indieStack || (lowBudget && lowIdentity && !hasProject))) {
    return { ok: false, reasons: [] };
  }

  if (isStrongStartupMission(m, hay).ok) {
    return { ok: false, reasons: [] };
  }

  if (indieHay) reasons.push('Vocabulaire projet perso / solo / prototype');
  if (indieStack) reasons.push('Stack no-code type Lovable / Bubble');
  if (lowBudget && lowIdentity) reasons.push('Budget modeste sans structure société / domaine');
  return { ok: true, reasons };
}

function looksLikeHireFreelance(hay) {
  return /freelance|d[ée]veloppeur|developpeur|prestataire|\bmission\b|intervention|recherchons|recherche\s+un|besoin\s+de\s+d[ée]v|consultant\b|d[ée]veloppement\s+sur\s+mesure|prestation/i.test(
    hay,
  );
}

function detectMissionType(m, hay) {
  const reasons = [];

  const lead = isStrongLeadGenMission(m, hay);
  if (lead.ok) {
    reasons.push(...lead.reasons, 'Règle prioritaire : lead_generation_project (combinaison stricte)');
    return { type: 'lead_generation_project', reasons, rule: 'lead_gen_strict' };
  }

  const company = isCompanyRequestMission(m, hay);
  if (company.ok) {
    reasons.push(...company.reasons, 'Priorité entreprise / activité réelle → company_request');
    return { type: 'company_request', reasons, rule: 'company_signals' };
  }

  const startup = isStrongStartupMission(m, hay);
  if (startup.ok) {
    reasons.push(...startup.reasons, 'Signaux startup forts → startup_project');
    return { type: 'startup_project', reasons, rule: 'startup_strict' };
  }

  const indie = isIndieProjectMission(m, hay);
  if (indie.ok) {
    reasons.push(...indie.reasons, 'Profil solo / indie → indie_project');
    return { type: 'indie_project', reasons, rule: 'indie_solo' };
  }

  if (looksLikeHireFreelance(hay)) {
    reasons.push('Recherche prestataire / dev → freelance_request (défaut pratique)');
    return { type: 'freelance_request', reasons, rule: 'default_freelance' };
  }

  const mg = m.merged_mission_type_guess;
  const allowed = [
    'company_request',
    'startup_project',
    'freelance_request',
    'indie_project',
    'lead_generation_project',
  ];
  if (mg && allowed.includes(mg)) {
    reasons.push('Repli : merged_mission_type_guess=' + mg);
    return { type: mg, reasons, rule: 'fallback_ai_guess' };
  }

  reasons.push('Signaux insuffisants pour typer au-delà de unknown');
  return { type: 'unknown', reasons, rule: 'unknown' };
}

/**
 * Associate : uniquement liste blanche stricte sur texte plié (accent-insensible).
 * Ne pas utiliser \bpart\b seul : faux positif « d'une part », « d'autre part », etc.
 * Priorité : associate > partner > hire > unknown.
 */
function isExplicitAssociateIntent(text) {
  const t = fold(text);
  if (!t) return false;
  if (/\bassocies?\b/.test(t)) return true;
  if (/cofondateur|co[\s-]?fondateur/.test(t)) return true;
  if (/\bparts\b/.test(t)) return true;
  if (/\bpart\s+du\s+capital\b/.test(t)) return true;
  if (/\bpart\s+sociale\b/.test(t)) return true;
  if (/\brepartition\b/.test(t)) return true;
  if (/\binvestisseur\b/.test(t)) return true;
  if (/\bcapital\b/.test(t)) return true;
  if (/\bequity\b/.test(t)) return true;
  if (/\bactionnaires?\b/.test(t)) return true;
  if (/\bentrer\s+dans\s+la\s+societe\b/.test(t)) return true;
  return false;
}

function isPartnerIntent(text) {
  const t = fold(text);
  if (!t) return false;
  if (/partenaire\s+externe|fournisseur\s+externe|notre\s+prestataire/.test(t)) return false;
  return /collaboration|partenariat|mise\s+en\s+avant|binome|echange\s+de\s+visibilite|visibilite\s+reciproque/.test(
    t,
  );
}

function isHireIntent(text) {
  const t = fold(text);
  if (!t) return false;
  return (
    /je\s+cherche\s+un\s+freelance|nous\s+recherchons|recherche\s+un\s+dev|developpeur|prestataire|\bmission\b|intervention|audit\b|besoin\s+de\s+developpement|devis\b|creation\s+de\s+site|site\s+(internet|web)|boutique\s+en\s+ligne|developpement\s+web|e-?commerce/.test(
      t,
    )
  );
}

function detectBusinessIntent(m, intentSourceText) {
  if (isExplicitAssociateIntent(intentSourceText)) {
    return {
      intent: 'associate',
      reasons: ['Intent associate : mot-clé d’association présent dans le texte mission (hors hypothèses IA)'],
    };
  }
  if (isPartnerIntent(intentSourceText)) {
    return { intent: 'partner', reasons: ['Intent partner : collaboration / partenariat / visibilité'] };
  }
  if (isHireIntent(intentSourceText)) {
    return { intent: 'hire', reasons: ['Intent hire : prestation / mission / devis / dev / site'] };
  }

  const mb = m.merged_business_intent_guess;
  if (mb === 'hire' || mb === 'partner') {
    return { intent: mb, reasons: ['Repli IA (hire/partner uniquement) merged_business_intent_guess=' + mb] };
  }
  return { intent: 'unknown', reasons: ['Aucun signal texte explicite ; associate interdit sans mots-clés'] };
}

function hasPersonalPhotoSignal(m) {
  const t = fold(m.merged_author_avatar_type_guess || m.author_avatar_type_guess || '');
  if (t && t !== 'unknown' && !/logo|generic|stock|placeholder|none/.test(t)) return true;
  const u = String(m.author_avatar_url || m.merged_author_avatar_url || '').trim();
  return u.length > 12 && !/default|placeholder|gravatar\/avatar/i.test(u);
}

function hasTechStackSignal(m) {
  return nonEmptyArray(m.merged_tech_keywords);
}

function countIdentityBonuses(m) {
  let n = 0;
  const fn = m.merged_author_first_name ?? m.author_first_name;
  const li = m.merged_author_last_initial ?? m.author_last_initial;
  if (fn && String(fn).trim()) n++;
  if (li && String(li).trim()) n++;
  if (cityFold(m)) n++;
  if (hasPersonalPhotoSignal(m)) n++;
  if (hasTechStackSignal(m)) n++;
  return n;
}

function computeRecoverabilityScore(m, missionType, hay) {
  let score = 28;
  const notes = [];

  if (nonEmptyArray(m.merged_company_name_candidates)) {
    score += 32;
    notes.push('+32 société explicite');
  }
  if (nonEmptyArray(m.merged_domains)) {
    score += 28;
    notes.push('+28 domaine');
  }
  if (nonEmptyArray(m.merged_explicit_brands)) {
    score += 18;
    notes.push('+18 marque explicite');
  }
  if (nonEmptyArray(m.merged_project_name_candidates)) {
    score += 14;
    notes.push('+14 nom de projet');
  }

  const fn = m.merged_author_first_name ?? m.author_first_name;
  const li = m.merged_author_last_initial ?? m.author_last_initial;
  const cf = cityFold(m);
  if (fn && String(fn).trim() && li && String(li).trim() && cf) {
    score += 14;
    notes.push('+14 prénom + initiale + ville');
  } else if (fn && String(fn).trim() && li && String(li).trim()) {
    score += 10;
    notes.push('+10 prénom + initiale');
  } else if (fn && String(fn).trim()) {
    score += 5;
    notes.push('+5 prénom seul');
  }

  if (hasPersonalPhotoSignal(m)) {
    score += 4;
    notes.push('+4 photo profil plausible');
  }
  if (hasTechStackSignal(m)) {
    score += 4;
    notes.push('+4 stack technique listée');
  }

  if (cf) {
    if (BIG_CITIES_FOLD.has(cf)) {
      const hasStrongId =
        nonEmptyArray(m.merged_company_name_candidates) ||
        nonEmptyArray(m.merged_domains) ||
        nonEmptyArray(m.merged_explicit_brands);
      if (hasStrongId) {
        score -= 4;
        notes.push('-4 grande ville (identité forte atténue)');
      } else {
        score -= 7;
        notes.push('-7 grande ville sans autre signal fort');
      }
    } else {
      score += 8;
      notes.push('+8 ville hors mégalopole');
    }
  }

  if (missionType === 'lead_generation_project') {
    score -= 22;
    notes.push('-22 lead-gen marketing');
  }
  if (missionType === 'indie_project') {
    const bonus = countIdentityBonuses(m);
    const pen = bonus >= 3 ? 8 : bonus >= 2 ? 12 : 16;
    score -= pen;
    notes.push('-' + pen + ' indie (atténué si signaux perso)');
  }

  const hasStrongIdentity =
    nonEmptyArray(m.merged_company_name_candidates) ||
    nonEmptyArray(m.merged_domains) ||
    nonEmptyArray(m.merged_explicit_brands) ||
    nonEmptyArray(m.merged_project_name_candidates);

  if (!hasStrongIdentity) {
    score -= 12;
    notes.push('-12 pas de société / domaine / marque / projet nommé');
  }

  const descLen = fold(m.description_searchable || m.normalized_description || '').length;
  if (descLen > 0 && descLen < 120) {
    score -= 6;
    notes.push('-6 description courte');
  }

  if (nonEmptyArray(m.merged_search_queries)) {
    score += 4;
    notes.push('+4 requêtes merge');
  }

  const mr = m.merged_recoverability_guess;
  if (mr === 'very_high') score += 4;
  else if (mr === 'high') score += 2;
  else if (mr === 'low') score -= 4;
  else if (mr === 'very_low') score -= 6;

  score = Math.max(0, Math.min(100, Math.round(score)));
  return { score, notes };
}

/** Plancher pour indie riche en signaux : éviter very_low par défaut. */
function adjustRecoverabilityForSignalRichIndie(m, score, missionType) {
  if (missionType !== 'indie_project') return { score, notes: [] };
  const personal = countIdentityBonuses(m);
  const budgetMax = m.budget_max != null ? Number(m.budget_max) : null;
  const descLen = fold(m.description_searchable || m.normalized_description || '').length;
  const notes = [];

  const floorPrimary = 34;
  if (personal >= 3 && score < floorPrimary) {
    notes.push('Plancher indie : ≥3 signaux perso → score min ' + floorPrimary);
    score = floorPrimary;
  } else if (personal >= 2 && (budgetMax >= 500 || descLen >= 160) && score < 32) {
    notes.push('Plancher indie : signaux perso + budget/description → score min 32');
    score = 32;
  }

  return { score, notes };
}

function scoreToLabel(s) {
  if (s >= 85) return 'very_high';
  if (s >= 68) return 'high';
  if (s >= 48) return 'medium';
  if (s >= 30) return 'low';
  return 'very_low';
}

function isGenericLeadGen(m, missionType, recScore) {
  if (missionType !== 'lead_generation_project') return false;
  return (
    recScore < 42 &&
    !nonEmptyArray(m.merged_company_name_candidates) &&
    !nonEmptyArray(m.merged_domains) &&
    !nonEmptyArray(m.merged_project_name_candidates)
  );
}

function isWeakIndie(m, missionType, recScore) {
  if (missionType !== 'indie_project') return false;
  const bonus = countIdentityBonuses(m);
  if (bonus >= 4 && recScore >= 24) return false;
  if (bonus >= 3 && recScore >= 22) return false;
  return recScore < 26 && !nonEmptyArray(m.merged_domains);
}

function computeSearchDepth(shouldSearch, recLabel, missionType, m) {
  if (!shouldSearch) return 'none';
  const idStrong =
    nonEmptyArray(m.merged_company_name_candidates) ||
    nonEmptyArray(m.merged_domains) ||
    nonEmptyArray(m.merged_project_name_candidates) ||
    nonEmptyArray(m.merged_explicit_brands);

  if (recLabel === 'very_high' || recLabel === 'high') {
    if (idStrong) return 'high';
    return 'medium';
  }
  if (recLabel === 'medium') return 'medium';
  if (recLabel === 'low') return 'low';
  return 'none';
}

function buildPatternsToApply(m, missionType, hay, genericLead) {
  const out = [];
  const add = (p) => {
    if (p && !out.includes(p)) out.push(p);
  };

  for (const p of m.merged_patterns_to_apply || []) {
    const s = String(p).trim();
    if (s) add(s);
  }

  const hasCo = nonEmptyArray(m.merged_company_name_candidates);
  const hasDom = nonEmptyArray(m.merged_domains);
  const hasBrand = nonEmptyArray(m.merged_explicit_brands);
  const hasProject = nonEmptyArray(m.merged_project_name_candidates);
  const fn = m.merged_author_first_name ?? m.author_first_name;
  const li = m.merged_author_last_initial ?? m.author_last_initial;

  if (hasCo || hasBrand) {
    add('COMPANY_NAME_IN_DESCRIPTION');
  }
  if (hasProject && !hasCo) {
    add('PROJECT_NAME_NOT_COMPANY');
  }
  if (hasProject && fn && String(fn).trim()) {
    add('PROJECT_NAME + FIRST_NAME_MATCH');
  }
  if (fn && li) {
    add('FIRST_NAME + INITIAL + CITY → GOOGLE');
    add('FIRST_NAME + INITIAL + CITY → LINKEDIN');
  }

  if (hasDom || /https?:\/\/|www\.\w/i.test(hay)) {
    add('DETECTION_URL_IN_DESCRIPTION');
  }

  if (/freelance.*cherche|je\s+suis\s+freelance|d[ée]veloppeur\s+freelance\s+cherchant/i.test(hay)) {
    add('USER_IS_FREELANCER');
  }

  const sector = m.merged_sector_guess;
  if (sector && sector !== 'unknown' && cityFold(m)) {
    add('SECTOR + LOCATION / CLUSTER MATCH');
  }

  if (missionType === 'lead_generation_project' && genericLead) {
    add('GENERIC_LEAD_GEN_NO_IDENTITY');
  }

  const indieLike = missionType === 'indie_project' || /\blovable\b|\bbubble\b|side\s+project/i.test(hay);
  if (indieLike) {
    add('LOW_SIGNAL_TECH_PROJECT');
    add('INDIE / SIDE PROJECT / NON OSINTABLE');
  }

  return out;
}

function buildRiskFlags(m, missionType, recLabel, genericLead, weakIndie) {
  const flags = [];
  const cf = cityFold(m);
  if (cf && BIG_CITIES_FOLD.has(cf)) flags.push('generic_city');
  if (
    !nonEmptyArray(m.merged_company_name_candidates) &&
    !nonEmptyArray(m.merged_domains) &&
    !nonEmptyArray(m.merged_project_name_candidates)
  ) {
    flags.push('no_explicit_identity');
  }
  if (genericLead) flags.push('lead_gen_generic');
  if (weakIndie) flags.push('indie_low_signal');
  if (nonEmptyArray(m.signal_conflicts)) flags.push('ai_rule_conflict');
  const descLen = fold(m.description_searchable || '').length;
  if (descLen > 0 && descLen < 120) flags.push('short_description');
  if (
    nonEmptyArray(m.merged_project_name_candidates) &&
    m.merged_project_name_candidates.some((x) => String(x).length < 3)
  ) {
    flags.push('weak_project_name');
  }
  return [...new Set(flags)];
}

function searchPriority(shouldSearch, recLabel) {
  if (!shouldSearch) return 'skip';
  if (recLabel === 'very_high') return 'P0';
  if (recLabel === 'high') return 'P1';
  if (recLabel === 'medium') return 'P2';
  if (recLabel === 'low') return 'P3';
  return 'skip';
}

/**
 * Règle dure : very_low ⇒ pas de recherche (cohérence score / should_search).
 */
function enforceRecoverabilitySearchConsistency(base) {
  if (base.classified_recoverability !== 'very_low') return base;

  const out = { ...base };
  out.classified_should_search = false;
  out.classified_search_depth = 'none';
  out.classified_search_priority = 'skip';
  out.classified_patterns_to_apply = [];
  if (!out.classified_skip_reason) {
    out.classified_skip_reason = 'recoverability_very_low';
  }

  const extra =
    ' Cohérence : recoverability very_low ⇒ recherche désactivée (depth none, priority skip).';
  out.classified_decision_summary = (out.classified_decision_summary || '') + extra;

  const r = (out.classified_reasoning || []).slice();
  r.push('enforceRecoverabilitySearchConsistency: very_low → should_search=false');
  out.classified_reasoning = r.slice(0, 16);

  return out;
}

function classifyMission(m) {
  const skipInfo = shouldSkipFromFilters(m);
  if (skipInfo.skip) {
    return {
      classification_version: CLASSIFICATION_VERSION,
      classified_mission_type: 'unknown',
      classified_business_intent: 'unknown',
      classified_recoverability: 'very_low',
      classified_recoverability_score: 0,
      classified_search_depth: 'none',
      classified_should_search: false,
      classified_skip_reason: skipInfo.reason || 'not_kept',
      classified_patterns_to_apply: [],
      classified_search_priority: 'skip',
      classified_decision_summary: 'Mission exclue ou non conservée ; aucune recherche.',
      classified_reasoning: ['Mission filtrée en amont (kept / excluded_reason).'],
      classified_risk_flags: ['excluded_upstream'],
    };
  }

  const hay = buildHaystack(m);
  const intentSourceText = buildIntentSourceText(m);
  const mission = detectMissionType(m, hay);
  const intent = detectBusinessIntent(m, intentSourceText);

  let { score: recScore, notes: recNotes } = computeRecoverabilityScore(m, mission.type, hay);
  const indieAdj = adjustRecoverabilityForSignalRichIndie(m, recScore, mission.type);
  recScore = indieAdj.score;
  if (indieAdj.notes.length) recNotes = recNotes.concat(indieAdj.notes);

  const recLabel = scoreToLabel(recScore);

  const genericLead = isGenericLeadGen(m, mission.type, recScore);
  const weakIndie = isWeakIndie(m, mission.type, recScore);

  let shouldSearch = true;
  let skipReason = null;

  if (genericLead) {
    shouldSearch = false;
    skipReason = 'generic_lead_generation';
  } else if (recLabel === 'very_low') {
    shouldSearch = false;
    skipReason = 'recoverability_very_low';
  } else if (weakIndie) {
    shouldSearch = false;
    skipReason = 'weak_indie_project';
  } else if (recScore < 18 && mission.type === 'unknown') {
    shouldSearch = false;
    skipReason = 'insufficient_signals';
  }

  const searchDepth = computeSearchDepth(shouldSearch, recLabel, mission.type, m);
  const patterns = shouldSearch
    ? buildPatternsToApply(m, mission.type, hay, genericLead)
    : [];
  let priority = searchPriority(shouldSearch, recLabel);
  const riskFlags = buildRiskFlags(m, mission.type, recLabel, genericLead, weakIndie);

  const reasoning = [
    'Règle type: ' + (mission.rule || mission.type),
    ...mission.reasons,
    ...intent.reasons,
    'Recoverability score=' + recScore + ' (' + recLabel + ')',
    ...recNotes.slice(0, 6),
  ].filter(Boolean);

  let summary;
  if (!shouldSearch) {
    summary =
      'Skip recherche (' +
      (skipReason || 'policy') +
      ') ; type=' +
      mission.type +
      ' ; score=' +
      recScore +
      '.';
  } else {
    summary =
      'Recherche oui (' +
      recLabel +
      ', score ' +
      recScore +
      ') ; type=' +
      mission.type +
      ' ; profondeur=' +
      searchDepth +
      ' ; priorité=' +
      priority +
      '.';
  }

  let result = {
    classification_version: CLASSIFICATION_VERSION,
    classified_mission_type: mission.type,
    classified_business_intent: intent.intent,
    classified_recoverability: recLabel,
    classified_recoverability_score: recScore,
    classified_search_depth: searchDepth,
    classified_should_search: shouldSearch,
    classified_skip_reason: skipReason,
    classified_patterns_to_apply: patterns,
    classified_search_priority: priority,
    classified_decision_summary: summary,
    classified_reasoning: reasoning.slice(0, 16),
    classified_risk_flags: riskFlags,
  };

  result = enforceRecoverabilitySearchConsistency(result);
  return result;
}

const classified = classifyMission(item);
return { json: { ...item, ...classified } };

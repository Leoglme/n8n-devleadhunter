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

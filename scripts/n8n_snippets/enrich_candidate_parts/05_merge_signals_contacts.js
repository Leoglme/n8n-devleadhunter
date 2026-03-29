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

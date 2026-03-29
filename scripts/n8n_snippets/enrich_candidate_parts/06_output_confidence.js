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

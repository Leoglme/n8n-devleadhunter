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

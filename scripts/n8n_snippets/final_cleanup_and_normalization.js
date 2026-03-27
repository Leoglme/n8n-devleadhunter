/**
 * final_cleanup_and_normalization — passe finale sur merged_* (qualité, dédup sémantique).
 * Entrée : sortie de merge_ai_and_rules_signals (1 item / mission).
 */
const item = $input.item.json;

/** Clé de comparaison : minuscule, sans accents, apostrophes unifiées, espaces/ponctuation légers. */
function normalizeForCompare(value) {
  if (value == null) return '';
  let s = String(value).trim();
  if (!s) return '';
  s = s.replace(/[\u2018\u2019\u201A\u2032\u0060]/g, "'");
  s = s.replace(/\s+/g, ' ');
  s = s.replace(/[.;:!?,]+$/g, '').trim();
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9@._+\-' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Dédup stable : première forme « lisible » rencontrée pour une clé normalisée. */
function dedupeSemanticList(values, opts) {
  const maxLen = opts && opts.maxLen != null ? opts.maxLen : 64;
  const maxItems = opts && opts.maxItems != null ? opts.maxItems : 48;
  const minLenKey = opts && opts.minLenKey != null ? opts.minLenKey : 2;
  const seen = new Set();
  const out = [];
  for (const raw of values || []) {
    if (raw == null) continue;
    let s = String(raw).trim();
    if (!s) continue;
    s = s.split('\n')[0].split('\t')[0].trim();
    if (s.length > maxLen) s = s.slice(0, maxLen).trim();
    const key = normalizeForCompare(s);
    if (!key || key.length < minLenKey) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
    if (out.length >= maxItems) break;
  }
  return out;
}

function dedupeStableList(values, maxLen, maxItems) {
  return dedupeSemanticList(values, { maxLen, maxItems });
}

function stripDepartmentSuffix(str) {
  const m = String(str || '').trim().match(/^(.+?)\s*\(\s*(\d{2,3})\s*\)\s*$/);
  return m ? m[1].trim() : String(str || '').trim();
}

/**
 * Tokens utiles pour recherche : pas de phrases longues, pas de ville(83) si ville+département connus.
 */
function cleanSearchHintTokens(tokens, cityName, departmentCode) {
  const city = cityName != null ? String(cityName).trim() : '';
  const dept =
    departmentCode != null ? String(departmentCode).replace(/\D/g, '').slice(0, 3) : '';
  const cityKey = normalizeForCompare(city);
  const deptKey = normalizeForCompare(dept);
  const weak = /^(unknown|n\/a|na|freelance|mission|france)$/i;
  const seen = new Set();
  const out = [];

  for (const raw of tokens || []) {
    if (raw == null) continue;
    let s = String(raw).trim().split('\n')[0].split(',')[0].trim();
    if (!s || weak.test(s)) continue;
    const wc = s.split(/\s+/).length;
    if (wc > 5 || s.length > 36) continue;

    const base = stripDepartmentSuffix(s);
    const kFull = normalizeForCompare(s);
    const kBase = normalizeForCompare(base);

    if (cityKey && deptKey && kBase === cityKey && /\(\s*\d{2,3}\s*\)/.test(s)) continue;
    if (deptKey && kFull === deptKey && cityKey && seen.has(cityKey)) continue;

    const prefer = base.length < s.length && kBase === normalizeForCompare(base) ? base : s;
    const kPick = normalizeForCompare(prefer);
    if (seen.has(kPick)) continue;
    seen.add(kPick);
    if (kFull !== kPick) seen.add(kFull);
    out.push(prefer);
    if (out.length >= 28) break;
  }

  return dedupeSemanticList(out, { maxLen: 40, maxItems: 28, minLenKey: 2 });
}

function scoreQuery(q) {
  const s = String(q || '').trim();
  let sc = 0;
  if (s.length >= 12) sc += 1;
  if (s.length >= 24) sc += 2;
  if (/@|\blinkedin\b|\.[a-z]{2,}\b/i.test(s)) sc += 2;
  if (s.split(/\s+/).length >= 4) sc += 1;
  if (/freelance/i.test(s)) sc += 0.5;
  return sc;
}

function freelanceCore(q) {
  return normalizeForCompare(String(q || '').replace(/\s+freelance\s*$/i, '').trim());
}

/** Max 6 requêtes : score décroissant, anti quasi-doublons (ville freelance vs ville (75) freelance). */
function cleanSearchQueries(queries) {
  const pool = dedupeSemanticList(queries || [], {
    maxLen: 120,
    maxItems: 14,
    minLenKey: 6,
  });
  pool.sort((a, b) => scoreQuery(b) - scoreQuery(a));
  const picked = [];

  for (const q of pool) {
    const nq = normalizeForCompare(q);
    if (nq.length < 6) continue;
    let skip = false;
    for (const p of picked) {
      const np = normalizeForCompare(p);
      const cq = freelanceCore(q);
      const cp = freelanceCore(p);
      if (cq === cp && cq.length >= 4) {
        skip = true;
        break;
      }
      if (cq.length >= 8 && cp.length >= 8 && (np.includes(nq) || nq.includes(np))) {
        skip = true;
        break;
      }
    }
    if (!skip) picked.push(q);
    if (picked.length >= 6) break;
  }
  return picked;
}

function normDomainKey(d) {
  let s = String(d || '').trim().toLowerCase();
  s = s.replace(/^https?:\/\//, '').split('/')[0];
  s = s.replace(/^www\./, '');
  return s || '';
}

function dedupeDomains(arr) {
  const seen = new Set();
  const out = [];
  for (const d of arr || []) {
    const k = normDomainKey(d);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(k);
  }
  return out.slice(0, 24);
}

/** Notes debug : dédup sémantique, longueur bornée. */
function tidyNotes(arr, max) {
  const m = max != null ? max : 12;
  return dedupeSemanticList(arr || [], { maxLen: 240, maxItems: m, minLenKey: 4 });
}

function tidyReasoning(arr, max) {
  const m = max != null ? max : 6;
  return dedupeSemanticList(arr || [], { maxLen: 200, maxItems: m, minLenKey: 4 });
}

function finalCleanupMission(j) {
  const cityName = j.city_name ?? null;
  const departmentCode = j.department_code ?? null;
  const out = { ...j };

  out.merged_company_name_candidates = dedupeSemanticList(j.merged_company_name_candidates, {
    maxLen: 50,
    maxItems: 16,
  });
  out.merged_project_name_candidates = dedupeSemanticList(j.merged_project_name_candidates, {
    maxLen: 50,
    maxItems: 16,
  });
  out.merged_tech_keywords = dedupeSemanticList(j.merged_tech_keywords, {
    maxLen: 48,
    maxItems: 36,
  });
  out.merged_business_keywords = dedupeSemanticList(j.merged_business_keywords, {
    maxLen: 48,
    maxItems: 36,
  });
  out.merged_explicit_brands = dedupeSemanticList(j.merged_explicit_brands, {
    maxLen: 48,
    maxItems: 24,
  });
  out.merged_search_hint_tokens = cleanSearchHintTokens(
    j.merged_search_hint_tokens,
    cityName,
    departmentCode,
  );
  out.merged_search_queries = cleanSearchQueries(j.merged_search_queries);
  out.merged_domains = dedupeDomains(j.merged_domains);
  out.merged_email_candidates = dedupeSemanticList(j.merged_email_candidates, {
    maxLen: 80,
    maxItems: 12,
    minLenKey: 3,
  });
  out.merged_phone_candidates = dedupeSemanticList(j.merged_phone_candidates, {
    maxLen: 40,
    maxItems: 8,
    minLenKey: 3,
  });

  const notes = tidyNotes(j.merge_notes, 12);
  out.merge_notes = notes.length ? notes : [];
  out.merged_reasoning = tidyReasoning(j.merged_reasoning, 6);

  out.final_cleanup_applied = true;
  out.final_cleanup_version = 1;
  return out;
}

return { json: finalCleanupMission(item) };

/** merge_ai_and_rules_signals — fusion conservatrice rules + IA */
/** Entrée = sortie « done » du Loop. Rules = $('Extract mission signals').all()[$itemIndex]. */
const idx = $itemIndex;
const rulesRows = $('Extract mission signals').all();
const aiRow = $input.item;
const rulesJson = rulesRows[idx] && rulesRows[idx].json;
const j = { ...(rulesJson || {}), ...(aiRow.json || {}) };
const merge_notes = [];
if (!rulesJson) {
  merge_notes.push(
    "Extract mission signals: pas d'item à l'index " + idx + ' (appariement rules+IA)',
  );
}
const signal_conflicts = [];
const ai_added_value = [];
const rules_priority_fields = [
  'extracted_domains',
  'extracted_email_candidates',
  'extracted_phone_candidates',
  'extracted_company_name_candidates',
  'extracted_project_name_candidates',
  'extracted_urls',
];
const ai_priority_fields = [];

const CONF = 0.45;
const AI_MIN_NAMED = 0.65;
const SECTOR_AI_MIN = 0.8;
const aiConf = Number(j.ai_confidence);
const hasAiErr = j.ai_error != null && String(j.ai_error).trim() !== '';
const st = j.ai_status;
const aiStatusOk = st === 'success' || (st == null && !hasAiErr);
const aiUsable = aiStatusOk && !hasAiErr && Number.isFinite(aiConf) && aiConf >= CONF;

let merge_strategy;
if (!aiUsable || hasAiErr || st === 'error' || st === 'skipped' || !Number.isFinite(aiConf) || aiConf <= 0) {
  merge_strategy = 'rules_only_fallback';
  merge_notes.push('IA ignorée ou indisponible (ai_status, ai_error ou ai_confidence)');
} else {
  merge_strategy = 'hybrid_enriched';
}

function dedupeStr(arr, maxLen = 64, maxItems = 48) {
  const seen = new Set();
  const out = [];
  for (const x of arr || []) {
    let s = typeof x === 'string' ? x.trim() : String(x || '').trim();
    if (!s) continue;
    s = s.split('\n')[0].split('\t')[0].trim();
    if (s.length > maxLen) s = s.slice(0, maxLen).trim();
    if (s.length < 2) continue;
    const k = s.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
    if (out.length >= maxItems) break;
  }
  return out;
}

function fold(s) {
  if (s == null || typeof s !== 'string') return '';
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function foldSet(arr) {
  const s = new Set();
  for (const x of arr || []) {
    const f = fold(x);
    if (f) s.add(f);
  }
  return s;
}

function dedupeNotes(arr) {
  const seen = new Set();
  const out = [];
  for (const x of arr || []) {
    const s = String(x).trim();
    if (!s) continue;
    const k = fold(s);
    if (k.length < 4) continue;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
  }
  return out.slice(0, 14);
}

function normDomain(d) {
  let s = String(d || '').trim().toLowerCase();
  s = s.replace(/^https?:\/\//, '').split('/')[0];
  s = s.replace(/^www\./, '');
  return s || null;
}

/** Secteur : priorité rules ; sinon IA seulement si confiance élevée. */
function pickMergedSectorGuess(ruleValue, aiValue, confidence, aiOk) {
  const R = 'unknown';
  const r = ruleValue && String(ruleValue).trim() ? String(ruleValue).trim() : R;
  const a = aiValue && String(aiValue).trim() ? String(aiValue).trim() : R;
  if (r !== R) return { v: r, from: 'rules', acceptAi: false };
  if (aiOk && a !== R && Number.isFinite(confidence) && confidence >= SECTOR_AI_MIN) {
    return { v: a, from: 'ai', acceptAi: true };
  }
  return { v: R, from: 'default', acceptAi: false };
}

/** Sociétés : rules d'abord ; sinon IA filtrée (pas de confusion avec projet rules). */
function pickMergedCompanyCandidates(rCo, aCo, rPrF, aiOk, confidence) {
  const rCoF = foldSet(rCo);
  if (rCo.length) {
    const extra = aiOk
      ? (aCo || []).filter((c) => {
          const f = fold(c);
          return f && !rCoF.has(f) && !rPrF.has(f);
        })
      : [];
    return { list: dedupeStr([...rCo, ...extra], 50, 20), fromAi: extra.length > 0 };
  }
  if (aiOk && (aCo || []).length && confidence >= AI_MIN_NAMED) {
    const filtered = (aCo || []).filter((c) => {
      const f = fold(c);
      return f && !rPrF.has(f);
    });
    return { list: dedupeStr(filtered, 50, 16), fromAi: filtered.length > 0 };
  }
  return { list: dedupeStr(rCo, 50, 16), fromAi: false };
}

/** Projets : rules d'abord ; sinon IA sans recouper société rules / société IA. */
function pickMergedProjectCandidates(rPr, aPr, rCoF, aCo, aiOk, confidence) {
  const rPrF = foldSet(rPr);
  const aCoF = foldSet(aCo);
  if (rPr.length) {
    const extra = aiOk
      ? (aPr || []).filter((c) => {
          const f = fold(c);
          return f && !rPrF.has(f) && !rCoF.has(f);
        })
      : [];
    return { list: dedupeStr([...rPr, ...extra], 50, 20), fromAi: extra.length > 0 };
  }
  if (aiOk && (aPr || []).length && confidence >= AI_MIN_NAMED) {
    const filtered = (aPr || []).filter((c) => {
      const f = fold(c);
      return f && !rCoF.has(f) && !aCoF.has(f);
    });
    return { list: dedupeStr(filtered, 50, 16), fromAi: filtered.length > 0 };
  }
  return { list: dedupeStr(rPr, 50, 16), fromAi: false };
}

function prudentMissionType(rulesVal, aiVal, label) {
  const R = 'unknown';
  const a = aiVal || R;
  const r = rulesVal || R;
  if (r === R && aiUsable && a !== R) return { v: a, from: 'ai' };
  if (r !== R && a !== R && r !== a) {
    signal_conflicts.push(label + ' mismatch (rules vs ai)');
    return { v: r, from: 'rules_prudent' };
  }
  if (r !== R) return { v: r, from: 'rules' };
  if (aiUsable && a !== R) return { v: a, from: 'ai' };
  return { v: R, from: 'default' };
}

// --- Auteur / avatar
const rFirst = j.author_first_name ?? null;
const rLast = j.author_last_initial ?? null;
const rAv = j.author_avatar_type ?? null;
let merged_author_first_name = rFirst || (aiUsable ? j.ai_author_first_name : null) || null;
let merged_author_last_initial = rLast || (aiUsable ? j.ai_author_last_initial : null) || null;
if (!rFirst && aiUsable && j.ai_author_first_name) ai_added_value.push('author_first_name');
let merged_author_avatar_type =
  rAv && rAv !== 'unknown' ? rAv : aiUsable ? j.ai_author_avatar_type_guess || 'unknown' : rAv || 'unknown';

// --- Domaines (rules d'abord)
const rd = (j.extracted_domains || []).map(normDomain).filter(Boolean);
const ad = (j.ai_extracted_domains || []).map(normDomain).filter(Boolean);
const merged_domains = dedupeStr([...rd, ...ad.filter((x) => !rd.includes(x))]);

// --- Company / project
const rCo = j.extracted_company_name_candidates || [];
const aCo = j.ai_extracted_company_name_candidates || [];
const rPr = j.extracted_project_name_candidates || [];
const aPr = j.ai_extracted_project_name_candidates || [];
const rPrF = foldSet(rPr);
const rCoF = foldSet(rCo);

const coPick = pickMergedCompanyCandidates(rCo, aCo, rPrF, aiUsable, aiConf);
let merged_company_name_candidates = coPick.list;
if (coPick.fromAi) ai_added_value.push('company_name_candidates');
if (!rCo.length && (aCo || []).length && aiUsable && aiConf < AI_MIN_NAMED) {
  merge_notes.push('company_name: IA rejetée (ai_confidence < ' + AI_MIN_NAMED + ')');
}
if (!rCo.length && (aCo || []).length && !aiUsable) {
  merge_notes.push('company_name: IA rejetée (statut / erreur)');
}

const prPick = pickMergedProjectCandidates(rPr, aPr, rCoF, aCo, aiUsable, aiConf);
let merged_project_name_candidates = prPick.list;
if (prPick.fromAi) ai_added_value.push('project_name_candidates');
if (!rPr.length && (aPr || []).length && aiUsable && aiConf < AI_MIN_NAMED) {
  merge_notes.push('project_name: IA rejetée (ai_confidence < ' + AI_MIN_NAMED + ')');
}

// --- Keywords & brands
const merged_tech_keywords = dedupeStr(
  [...(j.tech_keywords || []), ...(aiUsable ? j.ai_tech_keywords || [] : [])],
  48,
  40,
);
const merged_business_keywords = dedupeStr(
  [...(j.business_keywords || []), ...(aiUsable ? j.ai_business_keywords || [] : [])],
  48,
  40,
);
const merged_explicit_brands = dedupeStr(
  [...(j.extracted_explicit_brands || []), ...(aiUsable ? j.ai_explicit_brands || [] : [])],
  48,
  32,
);

// --- sector
const rs = j.sector_guess || 'unknown';
const as = j.ai_sector_guess || 'unknown';
const sec = pickMergedSectorGuess(rs, as, aiConf, aiUsable);
let merged_sector_guess = sec.v;
if (sec.from === 'rules' && aiUsable && as !== 'unknown' && as !== merged_sector_guess) {
  signal_conflicts.push('sector_guess rules vs ai');
}
if (sec.from === 'ai') ai_added_value.push('sector_guess');
if (sec.from === 'default' && aiUsable && as !== 'unknown' && aiConf < SECTOR_AI_MIN) {
  merge_notes.push('sector_guess: IA rejetée (ai_confidence < ' + SECTOR_AI_MIN + ')');
}

// --- search_hint_tokens (raffiné dans final_cleanup)
const merged_search_hint_tokens = dedupeStr(
  [...(j.search_hint_tokens || []), ...(aiUsable ? j.ai_search_hint_tokens || [] : [])],
  40,
  48,
);

// --- mission_type / business_intent / recoverability
const rulesMission = j.mission_type_guess || 'unknown';
const mt = prudentMissionType(rulesMission, j.ai_mission_type_guess, 'mission_type_guess');
let merged_mission_type_guess = mt.v;
if (mt.from === 'ai') ai_added_value.push('mission_type_guess');

const rulesBiz = j.business_intent_guess || 'unknown';
const biz = prudentMissionType(rulesBiz, j.ai_business_intent_guess, 'business_intent_guess');
let merged_business_intent_guess = biz.v;
if (biz.from === 'ai') ai_added_value.push('business_intent_guess');

let merged_recoverability_guess = j.recoverability_guess;
if (!merged_recoverability_guess || merged_recoverability_guess === 'unknown') {
  if (aiUsable && j.ai_recoverability_guess) {
    merged_recoverability_guess = j.ai_recoverability_guess;
    ai_added_value.push('recoverability_guess');
  } else {
    merged_recoverability_guess = j.ai_recoverability_guess || 'medium';
  }
}

const PATTERN_RE = /^[A-Z][A-Z0-9_]{2,64}$/;
function dedupePatterns(arr) {
  const seen = new Set();
  const out = [];
  for (const p of arr || []) {
    const s = String(p).trim();
    if (!PATTERN_RE.test(s) || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
    if (out.length >= 24) break;
  }
  return out;
}
const merged_patterns_to_apply = dedupePatterns([
  ...(j.patterns_to_apply || []),
  ...(aiUsable ? j.ai_patterns_to_apply || [] : []),
]);

// --- search_queries
let merged_search_queries = dedupeStr([...(aiUsable ? j.ai_search_queries || [] : [])], 120, 14);
if (merged_search_queries.length < 4 && (j.search_hint_tokens || []).length) {
  const hints = (j.search_hint_tokens || [])
    .slice(0, 3)
    .map((t) => String(t).trim() + ' freelance');
  merged_search_queries = dedupeStr([...merged_search_queries, ...hints], 120, 14);
}

// --- reasoning court : IA + notes critiques uniquement
const criticalNoteRe =
  /extract|ignor|rejet|erreur|mismatch|appariement|confidence|indisponible|rejetée/i;
const criticalNotes = merge_notes.filter((n) => criticalNoteRe.test(String(n)));
const merged_reasoning = dedupeStr(
  [...(aiUsable ? (j.ai_reasoning || []).slice(0, 5) : []), ...criticalNotes.slice(0, 2)],
  200,
  8,
);

const merged_email_candidates = dedupeStr(j.extracted_email_candidates || [], 80, 16);
const merged_phone_candidates = dedupeStr(j.extracted_phone_candidates || [], 40, 8);

if (aiUsable) {
  ai_priority_fields.push('mission_type_guess', 'business_intent_guess', 'search_queries', 'patterns_to_apply');
}

let merge_notes_out = dedupeNotes(merge_notes);

return {
  json: {
    ...j,
    merged_author_first_name,
    merged_author_last_initial,
    merged_author_avatar_type,
    merged_company_name_candidates,
    merged_project_name_candidates,
    merged_domains,
    merged_tech_keywords,
    merged_business_keywords,
    merged_sector_guess,
    merged_explicit_brands,
    merged_search_hint_tokens,
    merged_mission_type_guess,
    merged_business_intent_guess,
    merged_recoverability_guess,
    merged_patterns_to_apply,
    merged_search_queries,
    merged_reasoning,
    merged_email_candidates,
    merged_phone_candidates,
    merge_strategy,
    merge_notes: merge_notes_out.length ? merge_notes_out : [],
    signal_conflicts,
    ai_added_value,
    rules_priority_fields,
    ai_priority_fields,
  },
};

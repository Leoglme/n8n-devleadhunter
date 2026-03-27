/**
 * Applique renommages IA, loop anti-429, merge_ai_and_rules_signals, final_cleanup_and_normalization
 * (snippets dans scripts/n8n_snippets/, dont classify_mission_with_rules). Exécuter : node scripts/patch_scrape_workflow_groq_merge.mjs
 */
import fs from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const path = join(root, 'workflows', 'scrape_lbf_missions.json');
const snippetsDir = join(__dirname, 'n8n_snippets');
const MERGE_JS = fs.readFileSync(join(snippetsDir, 'merge_ai_and_rules_signals.js'), 'utf8');
const FINAL_CLEANUP_JS = fs.readFileSync(join(snippetsDir, 'final_cleanup_and_normalization.js'), 'utf8');
const CLASSIFY_JS = fs.readFileSync(join(snippetsDir, 'classify_mission_with_rules.js'), 'utf8');

const PARSE_AI_JS = `const prev = $('prepare_ai_extract_mission_signals').item.json;
const { ai_groq_request, ...base } = prev;
const raw = $input.item.json;
const res = raw.body && raw.body.choices ? raw.body : raw;

const KEYS = [
  'ai_author_first_name',
  'ai_author_last_initial',
  'ai_author_avatar_type_guess',
  'ai_extracted_company_name_candidates',
  'ai_extracted_project_name_candidates',
  'ai_extracted_domains',
  'ai_tech_keywords',
  'ai_business_keywords',
  'ai_sector_guess',
  'ai_explicit_brands',
  'ai_search_hint_tokens',
  'ai_mission_type_guess',
  'ai_business_intent_guess',
  'ai_recoverability_guess',
  'ai_patterns_to_apply',
  'ai_search_queries',
  'ai_reasoning',
  'ai_confidence',
];

const EMPTY = {
  ai_author_first_name: null,
  ai_author_last_initial: null,
  ai_author_avatar_type_guess: 'unknown',
  ai_extracted_company_name_candidates: [],
  ai_extracted_project_name_candidates: [],
  ai_extracted_domains: [],
  ai_tech_keywords: [],
  ai_business_keywords: [],
  ai_sector_guess: 'unknown',
  ai_explicit_brands: [],
  ai_search_hint_tokens: [],
  ai_mission_type_guess: 'unknown',
  ai_business_intent_guess: 'unknown',
  ai_recoverability_guess: 'medium',
  ai_patterns_to_apply: [],
  ai_search_queries: [],
  ai_reasoning: [],
  ai_confidence: 0,
};

function asStrArray(v) {
  if (!Array.isArray(v)) return [];
  return v.map((x) => String(x).trim()).filter(Boolean).slice(0, 40);
}

function fail(msg, rawSnippet) {
  return {
    json: {
      ...base,
      ...EMPTY,
      ai_status: 'error',
      ai_error: msg,
      ai_raw_response: rawSnippet == null ? null : String(rawSnippet).slice(0, 8000),
    },
  };
}

if (raw.error) {
  const e = raw.error;
  const st = e.status ?? e.statusCode;
  const msg = String(e.message || e || 'http_error');
  if (st === 429 || /429|rate|spacing|batching/i.test(msg)) {
    return fail('groq_rate_limit_429: ' + msg, null);
  }
  return fail(msg, null);
}

const code = raw.statusCode ?? raw.status ?? res.statusCode ?? res.status;
if (code != null && code !== 200 && code !== '200') {
  const snippet = JSON.stringify(res).slice(0, 4000);
  if (code === 429 || code === '429') {
    return fail('groq_rate_limit_429', snippet);
  }
  return fail('http_status_' + code, snippet);
}

const choice = res.choices && res.choices[0];
const content = choice && choice.message && choice.message.content;
if (!content || typeof content !== 'string') {
  return fail('no_groq_content', JSON.stringify(res).slice(0, 4000));
}

let parsed;
try {
  parsed = JSON.parse(content.trim());
} catch (e) {
  return fail('json_parse_error: ' + (e.message || e), content);
}

const out = { ...EMPTY };
for (const k of KEYS) {
  if (parsed[k] === undefined) continue;
  if (k === 'ai_confidence') {
    const n = Number(parsed[k]);
    out[k] = Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;
  } else if (
    k.endsWith('_candidates') ||
    k.endsWith('_domains') ||
    k.endsWith('_keywords') ||
    k.endsWith('_brands') ||
    k.endsWith('_tokens') ||
    k.endsWith('_apply') ||
    k.endsWith('_queries') ||
    k === 'ai_reasoning'
  ) {
    out[k] = asStrArray(parsed[k]);
  } else {
    const v = parsed[k];
    out[k] = v == null || v === '' ? null : String(v).trim();
  }
}

let ai_status = 'success';
let ai_error_final = null;
if (!Number.isFinite(out.ai_confidence) || out.ai_confidence <= 0) {
  ai_status = 'error';
  ai_error_final = 'ai_confidence_zero';
}

return {
  json: {
    ...base,
    ...out,
    ai_status,
    ai_error: ai_error_final,
    ai_raw_response: null,
  },
};`;

const w = JSON.parse(fs.readFileSync(path, 'utf8'));

const nameMap = {
  'Prepare Groq AI mission': 'prepare_ai_extract_mission_signals',
  'Groq AI mission signals': 'http_groq_ai_extract',
  'Parse Groq AI mission signals': 'ai_extract_mission_signals',
};

for (const n of w.nodes) {
  if (nameMap[n.name]) n.name = nameMap[n.name];
}

const prep = w.nodes.find((n) => n.name === 'prepare_ai_extract_mission_signals');
const http = w.nodes.find((n) => n.name === 'http_groq_ai_extract');
const aiParse = w.nodes.find((n) => n.name === 'ai_extract_mission_signals');

if (prep && http && aiParse) {
  http.parameters = http.parameters || {};
  http.parameters.options = {
    ...(http.parameters.options || {}),
    timeout: 120000,
    batching: {
      batch: { batchSize: 1, batchInterval: 2500 },
    },
  };
  http.retryOnFail = true;
  http.maxTries = 4;
  http.waitBetweenTries = 8000;

  aiParse.parameters.jsCode = PARSE_AI_JS;
}

// Remove old loop/merge if re-run
w.nodes = w.nodes.filter(
  (n) =>
    ![
      'Loop Groq AI (1 item)',
      'Merge rules + AI (by position)',
      'merge_ai_and_rules_signals',
      'final_cleanup_and_normalization',
      'classify_mission_with_rules',
    ].includes(n.name),
);

const loopId = 'loop-groq-ai-b1';
const mergeCodeId = 'merge-ai-rules-code1';
const finalCleanupId = 'final-cleanup-norm-v1';
const classifyId = 'classify-mission-rules-v1';

w.nodes.push(
  {
    parameters: { batchSize: 1, options: {} },
    id: loopId,
    name: 'Loop Groq AI (1 item)',
    type: 'n8n-nodes-base.splitInBatches',
    typeVersion: 3,
    position: [1680, 200],
  },
  {
    parameters: {
      mode: 'runOnceForEachItem',
      language: 'javaScript',
      jsCode: MERGE_JS,
    },
    id: mergeCodeId,
    name: 'merge_ai_and_rules_signals',
    type: 'n8n-nodes-base.code',
    typeVersion: 2,
    position: [2600, 0],
  },
  {
    parameters: {
      mode: 'runOnceForEachItem',
      language: 'javaScript',
      jsCode: FINAL_CLEANUP_JS,
    },
    id: finalCleanupId,
    name: 'final_cleanup_and_normalization',
    type: 'n8n-nodes-base.code',
    typeVersion: 2,
    position: [2840, 0],
  },
  {
    parameters: {
      mode: 'runOnceForEachItem',
      language: 'javaScript',
      jsCode: CLASSIFY_JS,
    },
    id: classifyId,
    name: 'classify_mission_with_rules',
    type: 'n8n-nodes-base.code',
    typeVersion: 2,
    position: [3080, 0],
  },
);

// Rewrite connections
const c = w.connections;

// Parse detail → extract + prepare (unchanged names)
if (c['Parse mission detail']) {
  c['Parse mission detail'].main = [
    [
      { node: 'Extract mission signals', type: 'main', index: 0 },
      { node: 'prepare_ai_extract_mission_signals', type: 'main', index: 0 },
    ],
  ];
}

// Extract : plus de lien sortant (appariement rules dans merge_ai_and_rules_signals via $itemIndex).
c['Extract mission signals'] = { main: [[]] };

c['prepare_ai_extract_mission_signals'] = {
  main: [[{ node: 'Loop Groq AI (1 item)', type: 'main', index: 0 }]],
};

// splitInBatches v3 : main[0] = done → merge ; main[1] = loop → Groq.
c['Loop Groq AI (1 item)'] = {
  main: [
    [{ node: 'merge_ai_and_rules_signals', type: 'main', index: 0 }],
    [{ node: 'http_groq_ai_extract', type: 'main', index: 0 }],
  ],
};

c['http_groq_ai_extract'] = {
  main: [[{ node: 'ai_extract_mission_signals', type: 'main', index: 0 }]],
};

c['ai_extract_mission_signals'] = {
  main: [[{ node: 'Loop Groq AI (1 item)', type: 'main', index: 0 }]],
};

c['merge_ai_and_rules_signals'] = {
  main: [[{ node: 'final_cleanup_and_normalization', type: 'main', index: 0 }]],
};

c['final_cleanup_and_normalization'] = {
  main: [[{ node: 'classify_mission_with_rules', type: 'main', index: 0 }]],
};

delete c['Merge rules + AI (by position)'];

delete c['Prepare Groq AI mission'];
delete c['Groq AI mission signals'];
delete c['Parse Groq AI mission signals'];

fs.writeFileSync(path, JSON.stringify(w, null, 2), 'utf8');
console.log('OK patch:', path);

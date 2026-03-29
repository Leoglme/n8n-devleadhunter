/**
 * Met à jour le nœud Code « serpapi_google_lens » dans workflows/scrape_lbf_missions.json
 * à partir de scripts/n8n_snippets/serpapi_google_lens_code.js
 * et branche : search_candidates → serpapi_google_lens → enrich_candidate
 *
 * Exécuter : node scripts/inject_serpapi_google_lens.mjs
 */
import fs from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const snippetPath = join(root, 'scripts', 'n8n_snippets', 'serpapi_google_lens_code.js');
const workflowPath = join(root, 'workflows', 'scrape_lbf_missions.json');

const jsCode = fs.readFileSync(snippetPath, 'utf8');
const j = JSON.parse(fs.readFileSync(workflowPath, 'utf8'));

const NODE_ID = 'a1b2c3d4-1111-4222-8333-serpapilens1';
const NODE_NAME = 'serpapi_google_lens';

let lens = j.nodes.find((n) => n.name === NODE_NAME);
if (!lens) {
  const enrichIdx = j.nodes.findIndex((n) => n.name === 'enrich_candidate');
  if (enrichIdx === -1) {
    console.error('Nœud « enrich_candidate » introuvable');
    process.exit(1);
  }
  lens = {
    parameters: {
      mode: 'runOnceForEachItem',
      language: 'javaScript',
      jsCode,
    },
    id: NODE_ID,
    name: NODE_NAME,
    type: 'n8n-nodes-base.code',
    typeVersion: 2,
    position: [3440, 0],
  };
  j.nodes.splice(enrichIdx, 0, lens);
  console.log('Nœud créé :', NODE_NAME);
} else {
  lens.parameters = lens.parameters || {};
  lens.parameters.mode = 'runOnceForEachItem';
  lens.parameters.language = 'javaScript';
  lens.parameters.jsCode = jsCode;
  console.log('Nœud mis à jour :', NODE_NAME);
}

j.connections.search_candidates = {
  main: [[{ node: NODE_NAME, type: 'main', index: 0 }]],
};
j.connections[NODE_NAME] = {
  main: [[{ node: 'enrich_candidate', type: 'main', index: 0 }]],
};

fs.writeFileSync(workflowPath, JSON.stringify(j, null, 2), 'utf8');
console.log('OK —', workflowPath, '—', jsCode.length, 'caractères (jsCode)');

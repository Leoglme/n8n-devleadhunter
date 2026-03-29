/**
 * Assemble les fragments enrich_candidate puis met à jour le nœud Code « enrich_candidate »
 * dans workflows/scrape_lbf_missions.json.
 * Exécuter : node scripts/inject_enrich_candidate.mjs
 */
import fs from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { spawnSync } from 'child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const bundleScript = join(root, 'scripts', 'bundle_enrich_candidate.mjs');
const bundle = spawnSync(process.execPath, [bundleScript], { stdio: 'inherit', cwd: root });
if (bundle.status !== 0) process.exit(bundle.status || 1);

const snippetPath = join(root, 'scripts', 'n8n_snippets', 'enrich_candidate.js');
const scrapePath = join(root, 'workflows', 'scrape_lbf_missions.json');

const jsCode = fs.readFileSync(snippetPath, 'utf8');
const j = JSON.parse(fs.readFileSync(scrapePath, 'utf8'));
const node = j.nodes.find((n) => n.name === 'enrich_candidate');
if (!node) {
  console.error('Nœud « enrich_candidate » introuvable');
  process.exit(1);
}
node.parameters.jsCode = jsCode;
fs.writeFileSync(scrapePath, JSON.stringify(j, null, 2), 'utf8');
console.log('OK —', scrapePath, '—', jsCode.length, 'caractères');

/**
 * Lit scripts/extract_mission_signals_v11.embed.js et met à jour le nœud
 * « Extract mission signals » dans workflows/scrape_lbf_missions.json
 */
import fs from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const embedPath = join(__dirname, 'extract_mission_signals_v11.embed.js');
const scrapePath = join(root, 'workflows', 'scrape_lbf_missions.json');

const jsCode = fs.readFileSync(embedPath, 'utf8');
const j = JSON.parse(fs.readFileSync(scrapePath, 'utf8'));
const node = j.nodes.find((n) => n.name === 'Extract mission signals');
if (!node) {
  console.error('Nœud « Extract mission signals » introuvable');
  process.exit(1);
}
node.parameters.jsCode = jsCode;
fs.writeFileSync(scrapePath, JSON.stringify(j, null, 2), 'utf8');
console.log('OK —', scrapePath, '—', jsCode.length, 'caractères');

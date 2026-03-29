/**
 * Assemble scripts/n8n_snippets/enrich_candidate_parts/*.js → enrich_candidate.js
 * (snippet collé dans n8n — un seul fichier, pas de require).
 * Exécuter : node scripts/bundle_enrich_candidate.mjs
 */
import fs from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const partsDir = join(root, 'scripts', 'n8n_snippets', 'enrich_candidate_parts');
const outFile = join(root, 'scripts', 'n8n_snippets', 'enrich_candidate.js');

const banner = `// enrich_candidate.js — généré par scripts/bundle_enrich_candidate.mjs
// Éditer les fichiers dans scripts/n8n_snippets/enrich_candidate_parts/ puis relancer le bundle.

`;

if (!fs.existsSync(partsDir)) {
  console.error('Dossier introuvable:', partsDir);
  process.exit(1);
}

const names = fs
  .readdirSync(partsDir)
  .filter((f) => f.endsWith('.js'))
  .sort();
if (!names.length) {
  console.error('Aucun fragment .js dans', partsDir);
  process.exit(1);
}

const chunks = names.map((n) => fs.readFileSync(join(partsDir, n), 'utf8').replace(/\s+$/, ''));
const out = banner + chunks.join('\n\n') + '\n';
fs.writeFileSync(outFile, out, 'utf8');
console.log('OK —', outFile, '—', names.length, 'fragments,', out.length, 'caractères');

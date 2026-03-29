/**
 * Au démarrage du conteneur : crée/met à jour les credentials SerpAPI dans n8n
 * à partir de SERPAPI_KEY_PRIMARY / SERPAPI_KEY_SECONDARY (docker-compose + .env).
 *
 * Le nœud Code « serpapi_google_lens » ne peut pas lire les credentials n8n
 * (limitation officielle) : il utilise $env.* avec les mêmes variables.
 * Les credentials importés servent à l’UI / export et à d’éventuels nœuds HTTP.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

const CRED_ID = 'b0e0e0e0-e0e0-40e0-8e0e-0e0e0e0e0e01';
const CRED_NAME = 'SerpAPI Google Lens (docker)';

const primary = String(process.env.SERPAPI_KEY_PRIMARY ?? '').trim();
const secondary = String(process.env.SERPAPI_KEY_SECONDARY ?? '').trim();

if (!primary && !secondary) {
  console.log('[serpapi-creds] SERPAPI_KEY_PRIMARY / SERPAPI_KEY_SECONDARY absents, rien à importer.');
  process.exit(0);
}

const payload = [
  {
    id: CRED_ID,
    name: CRED_NAME,
    type: 'httpHeaderAuth',
    data: {
      name: 'X-SerpAPI-Bundle',
      value: JSON.stringify({ primary, secondary }),
    },
  },
];

const outPath = '/tmp/serpapi-google-lens-credentials.json';
fs.writeFileSync(outPath, JSON.stringify(payload, null, 2), { mode: 0o600 });

const r = spawnSync(
  'n8n',
  ['import:credentials', `--input=${outPath}`],
  { stdio: 'inherit', env: process.env },
);

try {
  fs.unlinkSync(outPath);
} catch {
  /* ignore */
}

process.exit(r.status === null ? 1 : r.status);

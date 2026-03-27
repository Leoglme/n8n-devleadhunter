# n8n-devleadhunter

Instance n8n pour la veille et l’enrichissement de prospects. Ce dépôt contient uniquement l’**infrastructure** (Docker, déploiement) ; les workflows métier vivent dans n8n.

## Prérequis

- Docker avec le plugin Compose
- Sur le VPS : répertoire de déploiement `/var/www/n8n-devleadhunter.dibodev.fr/html` (créé par la CI ou à la main)
- Reverse proxy (nginx, Caddy, etc.) vers `127.0.0.1:5679` pour le domaine `n8n-devleadhunter.dibodev.fr`

## Hypothèses

- **Ports locaux** : **5679** pour cette instance (UI + API), sur l’hôte comme dans le conteneur (`5679:5679`), pour ne pas chevaucher **5678** (ex. `n8n-location` en parallèle). Le **Task Broker** n8n écoute en **5680** dans le conteneur uniquement (`N8N_RUNNERS_BROKER_PORT`) pour éviter le conflit avec `N8N_PORT` (défaut broker = 5679).
- **Authentification** : pas de basic auth HTTP ; tu crées le **compte propriétaire n8n** au premier accès. Crée-le rapidement après déploiement si l’URL est publique (sinon quelqu’un d’autre pourrait s’inscrire avant toi).

## Développement local

```bash
cp .env.example .env
# Éditer .env (au minimum N8N_ENCRYPTION_KEY)
docker compose up -d
```

Interface : selon `.env`, en général `http://localhost:5679`.

## Workflows n8n

- **`workflows/scrape_lbf_missions.json`** — pipeline : scrape liste → parse → **Normalize and filter missions** → **Filter kept only** (`kept === true`) → **HTTP mission detail** (`detail_url`) → **Parse mission detail** → **Extract mission signals** (déterministe, v1.2) → **Prepare Groq AI mission** → **Groq AI mission signals** (API Groq, `llama-3.3-70b-versatile`, `response_format: json_object`) → **Parse Groq AI mission signals** (champs `ai_*` + `ai_error` / `ai_raw_response` en cas d’échec). Variable d’environnement **`GROQ_API_KEY`** (voir `.env.example` et `docker-compose.yml`). Réinjection du bloc déterministe : `node scripts/inject_extract_signals.mjs` ; chaîne Groq / merge / `final_cleanup_and_normalization` : éditer `scripts/n8n_snippets/*.js` puis `node scripts/patch_scrape_workflow_groq_merge.mjs`. Alternative comme sur n8n-location : credential HTTP Header **Groq_API** (`Authorization: Bearer …`) au lieu de `$env` — à rebrancher manuellement dans l’UI si besoin. Sans lib externes ; pagination `&p=` sur la liste.

## Déploiement (GitHub Actions)

Secrets attendus :

| Secret | Rôle |
|--------|------|
| `N8N_ENCRYPTION_KEY` | Clé de chiffrement n8n (stable dans le temps) |
| `SSH_HOST`, `SSH_PORT`, `SSH_USERNAME`, `SSH_PRIVATE_KEY` | Accès SSH au VPS |

Le workflow génère un `.env` avec les URLs `https://n8n-devleadhunter.dibodev.fr`, synchronise `docker-compose.yml`, `docker-entrypoint.sh`, `workflows/` et `.env`, puis `docker compose up -d`.

L’import automatique d’un workflow JSON métier est prévu dans `docker-entrypoint.sh` (`workflows/prospects.json`) ; tant que le fichier n’existe pas, n8n démarre normalement. L’étape d’import en CI reste commentée dans `.github/workflows/deploy-n8n.yml`.

## Référence

Le sous-dossier `n8n-location/` est un autre projet n8n (référence uniquement) ; ne pas le modifier depuis ce dépôt.

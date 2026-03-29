#!/bin/sh
N8N_DATA="/home/node/.n8n"
# Fichier métier prévu plus tard ; s'il est absent, démarrage n8n sans import automatique.
WORKFLOW_FILE="/workflows/prospects.json"
FLAG_FILE="${N8N_DATA}/.workflow_imported"

run_serpapi_cred_import() {
  if [ -f /scripts/docker/inject-serpapi-credentials.mjs ]; then
    echo "[n8n-devleadhunter] Import / mise à jour des credentials SerpAPI (variables SERPAPI_KEY_*)..."
    node /scripts/docker/inject-serpapi-credentials.mjs || echo "[n8n-devleadhunter] Avertissement: import credentials SerpAPI ignoré ou échoué (DB pas prête ?)."
  fi
}

if [ -f "$FLAG_FILE" ]; then
  echo "[n8n-devleadhunter] Redémarrage (workflow déjà importé). Démarrage de n8n..."
  run_serpapi_cred_import
  exec n8n start
fi

n8n start &
N8N_PID=$!

echo "[n8n-devleadhunter] Démarrage de n8n (migrations en cours, patientez 1 à 2 min)..."
i=0
while [ $i -lt 90 ]; do
  if wget -q -O /dev/null http://127.0.0.1:5679/healthz/readiness 2>/dev/null; then
    echo "[n8n-devleadhunter] n8n est prêt. Créez votre compte sur l'URL publique (le workflow sera importé dès que c'est fait)."
    break
  fi
  i=$((i + 1))
  sleep 2
done

if [ ! -f "$WORKFLOW_FILE" ]; then
  echo "[n8n-devleadhunter] Aucun fichier workflow versionné ($WORKFLOW_FILE). Arrêt du processus en arrière-plan puis démarrage normal."
  kill -TERM $N8N_PID 2>/dev/null || true
  wait $N8N_PID 2>/dev/null || true
  sleep 2
  run_serpapi_cred_import
  exec n8n start
fi

echo "[n8n-devleadhunter] En attente de la création de votre compte..."
attempt=1
max_attempts=60
owner_ready=0
while [ $attempt -le $max_attempts ]; do
  sleep 5
  out=$(wget --max-redirect=0 -S -O /dev/null http://127.0.0.1:5679/ 2>&1) || true
  if echo "$out" | grep -q "Location:.*signup"; then
    :
  else
    owner_ready=1
    break
  fi
  attempt=$((attempt + 1))
done

if [ $owner_ready -eq 1 ]; then
  echo "[n8n-devleadhunter] Compte détecté. Arrêt temporaire de n8n pour importer le workflow..."
  kill -TERM $N8N_PID 2>/dev/null || true
  wait $N8N_PID 2>/dev/null || true
  sleep 2
  echo "[n8n-devleadhunter] Import du workflow depuis $WORKFLOW_FILE..."
  if n8n import:workflow --input="$WORKFLOW_FILE"; then
    touch "$FLAG_FILE"
    echo "[n8n-devleadhunter] Workflow importé. Redémarrage de n8n."
  else
    echo "[n8n-devleadhunter] Échec import. Relancez: docker exec n8n-devleadhunter n8n import:workflow --input=$WORKFLOW_FILE"
  fi
else
  echo "[n8n-devleadhunter] Timeout (5 min). Créez votre compte puis lancez: docker exec n8n-devleadhunter n8n import:workflow --input=$WORKFLOW_FILE"
  kill -TERM $N8N_PID 2>/dev/null || true
  wait $N8N_PID 2>/dev/null || true
  sleep 2
fi

run_serpapi_cred_import
exec n8n start

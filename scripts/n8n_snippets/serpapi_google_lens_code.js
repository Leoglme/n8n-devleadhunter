/* global $env — fourni par le proxy d’exécution n8n dans le Code node */
/**
 * Snippet n8n (Code node) — SerpAPI Google Lens, 2 clés + failover (401/403/429 + erreurs clé).
 *
 * Clés : $env.SERPAPI_KEY_* (recommandé, task runner / sandbox) ; repli sur process.env si dispo.
 * Docker : variables dans .env + compose ; credentials « SerpAPI Google Lens (docker) » importés au boot
 * (scripts/docker/inject-serpapi-credentials.mjs) pour l’UI — le Code ne peut pas lire les credentials n8n.
 *
 * Entrée : author_avatar_url ou image_url_for_lens sur l'item.
 */
const SERPAPI_SEARCH_JSON = 'https://serpapi.com/search.json';

function shouldRetryWithNextKey(message) {
  const m = String(message || '').toLowerCase();
  if (!m) return false;
  return (
    m.includes('invalid api key') ||
    (m.includes('api key') && m.includes('invalid')) ||
    m.includes('unauthorized') ||
    m.includes('forbidden') ||
    m.includes('rate limit') ||
    m.includes('too many requests') ||
    m.includes('quota') ||
    m.includes('account suspended')
  );
}

function extractSerpApiError(body) {
  if (!body || typeof body !== 'object') return '';
  if (typeof body.error === 'string') return body.error;
  const meta = body.search_metadata;
  if (meta && typeof meta === 'object' && meta.status === 'Error') {
    return String(meta.error || 'search_metadata Error');
  }
  return '';
}

function parseBody(res) {
  const raw = res && res.body != null ? res.body : res;
  if (raw == null) return null;
  if (typeof raw === 'object') return raw;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw);
    } catch (_) {
      return null;
    }
  }
  return null;
}

/** Sandbox n8n task runner : pas de global `URL` — query string à la main. */
function serpApiGoogleLensUrl(apiKey, imageUrl, type, hl, country) {
  const pairs = [
    ['engine', 'google_lens'],
    ['api_key', apiKey],
    ['url', imageUrl],
    ['type', type],
    ['hl', hl],
    ['country', country],
  ];
  const q = pairs
    .map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(String(v)))
    .join('&');
  return SERPAPI_SEARCH_JSON + '?' + q;
}

return (async () => {
  const item = $input.item.json;
  const httpRequest = this.helpers.httpRequest.bind(this.helpers);
  const imageUrl = String(item.author_avatar_url || item.image_url_for_lens || '').trim();

  if (!imageUrl) {
    return {
      json: {
        ...item,
        serpapi_google_lens_skipped: true,
        serpapi_google_lens_reason: 'no_image_url',
      },
    };
  }

  const keys = (
    typeof $env !== 'undefined' && $env
      ? [$env.SERPAPI_KEY_PRIMARY, $env.SERPAPI_KEY_SECONDARY]
      : [globalThis.process?.env?.SERPAPI_KEY_PRIMARY, globalThis.process?.env?.SERPAPI_KEY_SECONDARY]
  )
    .map((k) => String(k || '').trim())
    .filter(Boolean);
  if (!keys.length) {
    return {
      json: {
        ...item,
        serpapi_google_lens_ok: false,
        serpapi_google_lens_error: 'SERPAPI_KEY_PRIMARY ou SERPAPI_KEY_SECONDARY manquant',
      },
    };
  }

  const type = 'exact_matches';
  const hl = 'fr';
  const country = 'fr';
  let lastErr = '';

  for (let i = 0; i < keys.length; i++) {
    const apiKey = keys[i];
    const requestUrl = serpApiGoogleLensUrl(apiKey, imageUrl, type, hl, country);

    let status = 0;
    let json = null;
    try {
      const res = await httpRequest({
        method: 'GET',
        url: requestUrl,
        json: true,
        returnFullResponse: true,
      });
      status = Number(res.statusCode != null ? res.statusCode : res.status != null ? res.status : 200);
      json = parseBody(res);
    } catch (e) {
      const err = /** @type {{ statusCode?: number; response?: { statusCode?: number } }} */ (e);
      status = Number(err.statusCode ?? err.response?.statusCode ?? 0);
      if (status === 401 || status === 403 || status === 429) {
        lastErr = 'HTTP ' + status;
        continue;
      }
      lastErr = String(e.message || e);
      continue;
    }

    if (status === 401 || status === 403 || status === 429) {
      lastErr = 'HTTP ' + status;
      continue;
    }

    const errMsg = extractSerpApiError(json);
    if (errMsg && shouldRetryWithNextKey(errMsg)) {
      lastErr = errMsg;
      continue;
    }
    if (errMsg) {
      return {
        json: {
          ...item,
          serpapi_google_lens_ok: false,
          serpapi_google_lens_error: errMsg,
        },
      };
    }

    return {
      json: {
        ...item,
        serpapi_google_lens_ok: true,
        serpapi_google_lens_key_index_used: i,
        google_lens_exact_matches: json && json.exact_matches != null ? json.exact_matches : null,
        google_lens_visual_matches: json && json.visual_matches != null ? json.visual_matches : null,
        google_lens_search_metadata: json && json.search_metadata != null ? json.search_metadata : null,
      },
    };
  }

  return {
    json: {
      ...item,
      serpapi_google_lens_ok: false,
      serpapi_google_lens_error: lastErr || 'toutes les clés SerpAPI ont échoué',
    },
  };
})();

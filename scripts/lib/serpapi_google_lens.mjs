/**
 * SerpAPI Google Lens (GET search.json) avec bascule sur 2 clés (2 comptes).
 * Variables : SERPAPI_KEY_PRIMARY, SERPAPI_KEY_SECONDARY (non vides).
 * @see https://serpapi.com/google-lens-api
 */

const SERPAPI_SEARCH_JSON = 'https://serpapi.com/search.json';

/**
 * @param {string} message
 * @returns {boolean}
 */
function shouldRetryWithNextKey(message) {
  const m = String(message || '').toLowerCase();
  if (!m) return false;
  return (
    m.includes('invalid api key') ||
    m.includes('api key') && m.includes('invalid') ||
    m.includes('unauthorized') ||
    m.includes('forbidden') ||
    m.includes('rate limit') ||
    m.includes('too many requests') ||
    m.includes('quota') ||
    m.includes('account suspended')
  );
}

/**
 * @param {unknown} body
 * @returns {string}
 */
function extractSerpApiError(body) {
  if (!body || typeof body !== 'object') return '';
  const o = /** @type {Record<string, unknown>} */ (body);
  if (typeof o.error === 'string') return o.error;
  const meta = o.search_metadata;
  if (meta && typeof meta === 'object' && /** @type {{ status?: string }} */ (meta).status === 'Error') {
    return String((/** @type {{ error?: string }} */ (meta)).error || 'search_metadata Error');
  }
  return '';
}

/**
 * @param {{ url: string, type?: string, hl?: string, country?: string, q?: string, no_cache?: boolean }} params
 * @param {{ keys?: string[], fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<Record<string, unknown>>}
 */
export async function serpApiGoogleLens(params, options) {
  const imageUrl = String(params.url || '').trim();
  if (!imageUrl) throw new Error('serpApiGoogleLens: url (image) is required');

  const keysFromEnv = [process.env.SERPAPI_KEY_PRIMARY, process.env.SERPAPI_KEY_SECONDARY]
    .map((k) => String(k || '').trim())
    .filter(Boolean);
  const keys = options?.keys?.length ? options.keys.map((k) => String(k).trim()).filter(Boolean) : keysFromEnv;
  if (!keys.length) {
    throw new Error('serpApiGoogleLens: set SERPAPI_KEY_PRIMARY and/or SERPAPI_KEY_SECONDARY');
  }

  const type = params.type || 'exact_matches';
  const hl = params.hl ?? 'fr';
  const country = params.country ?? 'fr';
  const fetchFn = options?.fetchImpl || globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    throw new Error('serpApiGoogleLens: fetch is not available (Node 18+ or pass fetchImpl)');
  }

  let lastErr = /** @type {Error|null} */ (null);

  for (let i = 0; i < keys.length; i++) {
    const apiKey = keys[i];
    const u = new URL(SERPAPI_SEARCH_JSON);
    u.searchParams.set('engine', 'google_lens');
    u.searchParams.set('api_key', apiKey);
    u.searchParams.set('url', imageUrl);
    u.searchParams.set('type', type);
    u.searchParams.set('hl', hl);
    u.searchParams.set('country', country);
    if (params.q) u.searchParams.set('q', String(params.q));
    if (params.no_cache) u.searchParams.set('no_cache', 'true');

    let res;
    try {
      res = await fetchFn(u.toString(), { method: 'GET' });
    } catch (e) {
      lastErr = e instanceof Error ? e : new Error(String(e));
      continue;
    }

    const status = res.status;
    if (status === 401 || status === 403 || status === 429) {
      lastErr = new Error(`SerpAPI HTTP ${status}`);
      continue;
    }

    let json;
    try {
      json = await res.json();
    } catch (e) {
      lastErr = e instanceof Error ? e : new Error(String(e));
      continue;
    }

    const errMsg = extractSerpApiError(json);
    if (errMsg) {
      if (shouldRetryWithNextKey(errMsg) && i < keys.length - 1) {
        lastErr = new Error(errMsg);
        continue;
      }
      throw new Error(`SerpAPI: ${errMsg}`);
    }

    /** @type {Record<string, unknown>} */
    const out = json && typeof json === 'object' ? /** @type {Record<string, unknown>} */ (json) : {};
    out._serpapi_key_index_used = i;
    return out;
  }

  throw lastErr || new Error('SerpAPI: all API keys failed');
}

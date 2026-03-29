// --- Fragment 01b — Profil public LBF /freelance/{prénom}{initiale} (bio IG + site) ---
// Ex. Célia F. → https://www.lesbonsfreelances.com/freelance/celiaf (voir docs/how_to_find_prospect_infos.md)

const LBF_PUBLIC_ORIGIN = 'https://www.lesbonsfreelances.com';

function lbfAsciiSlugPart(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .trim();
}

/**
 * @param {Record<string, unknown>} item
 * @returns {string} ex. celiaf
 */
function buildLbfFreelanceProfileSlug(item) {
  const fn = normalizeQueryValue(
    /** @type {{ merged_author_first_name?: string, author_first_name?: string }} */ (item).merged_author_first_name ||
      item.author_first_name ||
      '',
  );
  const li = String(
    /** @type {{ merged_author_last_initial?: string, author_last_initial?: string }} */ (item).merged_author_last_initial ||
      item.author_last_initial ||
      '',
  )
    .trim()
    .charAt(0);
  const first = lbfAsciiSlugPart(fn);
  if (first.length < 2 || !/[a-z]/i.test(li)) return '';
  return first + li.toLowerCase();
}

function lbfStripHtmlToText(html) {
  return String(html || '')
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Ellipses / typo fréquente ecelctic → eclectic */
function lbfNormalizeBioDomainChunk(s) {
  let x = String(s || '')
    .trim()
    .replace(/\s*\.\.\.\s*/g, '.')
    .replace(/\.{2,}/g, '.');
  x = x.replace(/ecelctic/gi, 'eclectic');
  return x.replace(/[^a-z0-9.-]/gi, '');
}

function extractLbfInstagramHandles(text) {
  const t = String(text || '');
  const out = [];
  const seen = new Set();
  const reLabel = /instagram\s*:\s*@?([a-z0-9._]{2,30})/gi;
  let m;
  while ((m = reLabel.exec(t))) {
    const h = m[1].toLowerCase();
    if (!seen.has(h)) {
      seen.add(h);
      out.push(h);
    }
  }
  return out.slice(0, 10);
}

/**
 * @param {string} text texte page (déjà strip HTML)
 * @returns {string[]}
 */
function extractLbfWebsiteUrlsFromBio(text) {
  const t = String(text || '');
  const urls = [];
  const seen = new Set();

  function pushCanonFromHost(hostRaw) {
    let host = String(hostRaw || '')
      .replace(/^www\./i, '')
      .toLowerCase()
      .trim();
    if (!host || host.length < 5 || !host.includes('.')) return;
    if (
      /lesbonsfreelances|facebook\.com|instagram\.com|linkedin\.com|twitter\.com|x\.com|goog\.|google\./i.test(
        host,
      )
    )
      return;
    if (seen.has(host)) return;
    seen.add(host);
    const u = sanitizeUrlString('https://' + host + '/');
    if (u) urls.push(u);
  }

  const reHttp = /https?:\/\/[^\s<)"']+/gi;
  let m;
  while ((m = reHttp.exec(t))) {
    let u = m[0].replace(/[),.;]+$/g, '');
    const h = extractHostnameLenient(u) || hostFromUrl(u);
    if (h) pushCanonFromHost(h);
  }

  const reLine = /(?:siteweb|site\s*web|website)\s*:\s*([^\n]+)/gi;
  while ((m = reLine.exec(t))) {
    const chunk = lbfNormalizeBioDomainChunk(m[1]);
    if (!chunk || !chunk.includes('.')) continue;
    const firstTok = chunk.split(/\s/)[0];
    const withProto = /^https?:\/\//i.test(firstTok) ? firstTok : 'https://' + firstTok;
    const h = extractHostnameLenient(withProto) || hostFromUrl(withProto);
    if (h) pushCanonFromHost(h);
  }

  return urls.slice(0, 6);
}

/**
 * @param {import('n8n-workflow').IHttpRequestHelper} httpRequest
 * @param {Record<string, unknown>} item
 */
async function fetchLbfFreelanceProfileSignals(httpRequest, item) {
  const slug = buildLbfFreelanceProfileSlug(item);
  const base = {
    lbf_freelance_profile_slug: slug || null,
    lbf_freelance_profile_url: null,
    lbf_freelance_profile_http_status: null,
    lbf_freelance_profile_ok: false,
    lbf_freelance_instagram_handles: [],
    lbf_freelance_website_candidates: [],
    lbf_freelance_bio_text: null,
    lbf_freelance_error: null,
  };
  if (!slug) return base;

  const url = LBF_PUBLIC_ORIGIN + '/freelance/' + encodeURIComponent(slug);
  base.lbf_freelance_profile_url = url;

  try {
    const res = await httpRequest({
      method: 'GET',
      url,
      timeout: 15000,
      returnFullResponse: true,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    });
    const code = Number(res.statusCode != null ? res.statusCode : res.status != null ? res.status : 0);
    base.lbf_freelance_profile_http_status = code;
    const bodyRaw = res && res.body != null ? res.body : '';
    const html = typeof bodyRaw === 'string' ? bodyRaw : String(bodyRaw || '');
    if (code !== 200 || !html) {
      base.lbf_freelance_error = code ? 'http_' + code : 'empty_body';
      return base;
    }

    const text = lbfStripHtmlToText(html);
    const chunk = text.length > 14000 ? text.slice(0, 14000) : text;
    base.lbf_freelance_bio_text = chunk.slice(0, 2800);

    base.lbf_freelance_instagram_handles = extractLbfInstagramHandles(chunk);
    base.lbf_freelance_website_candidates = extractLbfWebsiteUrlsFromBio(chunk);
    base.lbf_freelance_profile_ok =
      base.lbf_freelance_instagram_handles.length > 0 ||
      base.lbf_freelance_website_candidates.length > 0 ||
      chunk.length > 400;
  } catch (e) {
    base.lbf_freelance_error = String(/** @type {{ message?: string }} */ (e).message || e).slice(0, 220);
  }
  return base;
}

const { getApiConfig } = require('../../config');
const { getDispatcher } = require('../httpFetcher');
const { normalizeUrl, dedupeImages } = require('../imageUtils');
const { formatPrice, stripHtml } = require('./jsonLdHelper');

function extractEtsyListingId(urlStr) {
  try {
    const u = new URL(urlStr);
    const match = u.pathname.match(/\/listing\/(\d+)/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

function buildEtsyApiKeyHeader() {
  const { etsyApiKey, etsySharedSecret } = getApiConfig();
  if (!etsyApiKey) return '';
  if (etsyApiKey.includes(':')) return etsyApiKey;
  return etsySharedSecret ? `${etsyApiKey}:${etsySharedSecret}` : etsyApiKey;
}

function isEtsyApiConfigured() {
  return Boolean(buildEtsyApiKeyHeader());
}

async function tryEtsyOfficialApi(urlStr) {
  const apiKeyHeader = buildEtsyApiKeyHeader();
  if (!apiKeyHeader) return null;

  const listingId = extractEtsyListingId(urlStr);
  if (!listingId) return null;

  const dispatcher = getDispatcher ? getDispatcher() : undefined;
  const headers = {
    'x-api-key': apiKeyHeader,
    Accept: 'application/json',
  };

  const base = `https://api.etsy.com/v3/application/listings/${listingId}`;
  const [listingRes, imagesRes] = await Promise.all([
    fetch(base, {
      headers,
      signal: AbortSignal.timeout(12000),
      ...(dispatcher ? { dispatcher } : {}),
    }),
    fetch(`${base}/images`, {
      headers,
      signal: AbortSignal.timeout(12000),
      ...(dispatcher ? { dispatcher } : {}),
    }),
  ]);

  if (!imagesRes.ok) {
    const errText = await imagesRes.text().catch(() => '');
    throw new Error(`Etsy 官方 API 请求失败 (HTTP ${imagesRes.status}): ${errText.slice(0, 140)}`);
  }

  const imagesJson = await imagesRes.json();
  const listingJson = listingRes.ok ? await listingRes.json() : {};

  const images = (imagesJson.results || [])
    .map((img) => {
      const url = normalizeUrl(img.url_fullxfull || img.url_570xN);
      if (!url) return null;
      return {
        url,
        category: 'main',
        alt: img.alt_text || listingJson.title || '',
        width: Number(img.full_width) || 0,
        height: Number(img.full_height) || 0,
      };
    })
    .filter(Boolean);

  let price = '';
  if (listingJson.price && listingJson.price.divisor) {
    const amount = (listingJson.price.amount / listingJson.price.divisor).toFixed(2);
    price = formatPrice(amount, listingJson.price.currency_code || 'USD');
  }

  return {
    title: listingJson.title || '',
    price,
    brand: '',
    description: stripHtml(listingJson.description || '').slice(0, 400),
    images: dedupeImages(images, 'etsy'),
    method: 'etsy-official-api',
  };
}

module.exports = {
  isEtsyApiConfigured,
  extractEtsyListingId,
  tryEtsyOfficialApi,
};


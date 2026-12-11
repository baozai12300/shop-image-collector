const { getApiConfig } = require('../../config');
const { getDispatcher } = require('../httpFetcher');
const { normalizeUrl, dedupeImages } = require('../imageUtils');
const { formatPrice, stripHtml } = require('./jsonLdHelper');

let cachedToken = null;
let cachedTokenExpiresAt = 0;

function extractEbayItemId(urlStr) {
  try {
    const u = new URL(urlStr);
    const match = u.pathname.match(/\/itm\/(?:[^/]+\/)?(\d{8,15})/);
    if (match) return match[1];
    const queryItem = u.searchParams.get('item');
    if (queryItem && /^\d{8,15}$/.test(queryItem)) return queryItem;
  } catch {
    // ignore
  }
  return null;
}

function getMarketplaceId(urlStr) {
  try {
    const host = new URL(urlStr).hostname.toLowerCase();
    if (host.endsWith('.co.uk')) return 'EBAY_GB';
    if (host.endsWith('.de')) return 'EBAY_DE';
    if (host.endsWith('.fr')) return 'EBAY_FR';
    if (host.endsWith('.it')) return 'EBAY_IT';
    if (host.endsWith('.es')) return 'EBAY_ES';
    if (host.endsWith('.com.au')) return 'EBAY_AU';
    if (host.endsWith('.ca')) return 'EBAY_CA';
    if (host.endsWith('.com.hk')) return 'EBAY_HK';
    if (host.endsWith('.com.sg')) return 'EBAY_SG';
  } catch {
    // ignore
  }
  return 'EBAY_US';
}

function isEbayApiConfigured() {
  const { ebayClientId, ebayClientSecret } = getApiConfig();
  return Boolean(ebayClientId && ebayClientSecret);
}

async function getEbayAccessToken() {
  if (cachedToken && Date.now() < cachedTokenExpiresAt) {
    return cachedToken;
  }

  const { ebayClientId, ebayClientSecret } = getApiConfig();
  if (!ebayClientId || !ebayClientSecret) return null;

  const basicAuth = Buffer.from(`${ebayClientId}:${ebayClientSecret}`).toString('base64');
  const dispatcher = getDispatcher ? getDispatcher() : undefined;

  const res = await fetch('https://api.ebay.com/identity/v1/oauth2/token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basicAuth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials&scope=https%3A%2F%2Fapi.ebay.com%2Foauth%2Fapi_scope',
    signal: AbortSignal.timeout(12000),
    ...(dispatcher ? { dispatcher } : {}),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`eBay API 鉴权失败 (HTTP ${res.status}): ${errText.slice(0, 120)}`);
  }

  const data = await res.json();
  cachedToken = data.access_token;
  cachedTokenExpiresAt = Date.now() + Math.max((Number(data.expires_in) || 7200) - 120, 60) * 1000;
  return cachedToken;
}

function collectImagesFromItem(item, category = 'main', variantLabel = '') {
  const out = [];
  if (!item) return out;
  if (item.image?.imageUrl) {
    const u = normalizeUrl(item.image.imageUrl);
    if (u) out.push({ url: u, category, variant: variantLabel, alt: item.title || '' });
  }
  if (Array.isArray(item.additionalImages)) {
    for (const img of item.additionalImages) {
      const u = normalizeUrl(img?.imageUrl);
      if (u) out.push({ url: u, category, variant: variantLabel, alt: item.title || '' });
    }
  }
  return out;
}

async function tryEbayOfficialApi(urlStr) {
  if (!isEbayApiConfigured()) return null;

  const itemId = extractEbayItemId(urlStr);
  if (!itemId) return null;

  const token = await getEbayAccessToken();
  const marketplaceId = getMarketplaceId(urlStr);
  const dispatcher = getDispatcher ? getDispatcher() : undefined;
  const headers = {
    Authorization: `Bearer ${token}`,
    'X-EBAY-C-MARKETPLACE-ID': marketplaceId,
    Accept: 'application/json',
  };

  // 1. Try single-item lookup first
  const singleRes = await fetch(
    `https://api.ebay.com/buy/browse/v1/item/get_item_by_legacy_id?legacy_item_id=${encodeURIComponent(itemId)}`,
    {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(12000),
      ...(dispatcher ? { dispatcher } : {}),
    }
  );

  if (singleRes.ok) {
    const item = await singleRes.json();
    const images = collectImagesFromItem(item, 'main');
    const price = item.price ? formatPrice(item.price.value, item.price.currency) : '';
    return {
      title: item.title || '',
      price,
      brand: item.brand || item.seller?.username || '',
      description: stripHtml(item.shortDescription || item.description || '').slice(0, 400),
      images: dedupeImages(images, 'ebay'),
      method: 'ebay-official-api',
    };
  }

  // 2. Multi-variation listing (eBay returns 400 errorId 11006 -> call item_group endpoint!)
  const errBody = await singleRes.json().catch(() => ({}));
  const isItemGroup =
    singleRes.status === 400 &&
    Array.isArray(errBody.errors) &&
    errBody.errors.some((e) => Number(e.errorId) === 11006);

  if (isItemGroup) {
    const groupRes = await fetch(
      `https://api.ebay.com/buy/browse/v1/item/get_items_by_item_group?item_group_id=${encodeURIComponent(itemId)}`,
      {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(12000),
        ...(dispatcher ? { dispatcher } : {}),
      }
    );

    if (groupRes.ok) {
      const group = await groupRes.json();
      const images = [];
      const firstItem = Array.isArray(group.items) ? group.items[0] : null;

      // Common gallery images
      if (Array.isArray(group.commonDescriptions)) {
        // descriptions only
      }
      if (firstItem) {
        images.push(...collectImagesFromItem(firstItem, 'main'));
      }

      // Variation SKU images
      if (Array.isArray(group.items)) {
        for (const v of group.items) {
          const aspects = Array.isArray(v.localizedAspects)
            ? v.localizedAspects
                .filter((a) => /color|colour|model|style|size/i.test(a.name || ''))
                .map((a) => a.value)
                .slice(0, 2)
                .join(' / ')
            : '';
          images.push(...collectImagesFromItem(v, 'sku', aspects));
        }
      }

      const price = firstItem?.price ? formatPrice(firstItem.price.value, firstItem.price.currency) : '';
      return {
        title: firstItem?.title || '',
        price,
        brand: firstItem?.brand || firstItem?.seller?.username || '',
        description: stripHtml(firstItem?.shortDescription || '').slice(0, 400),
        images: dedupeImages(images, 'ebay'),
        method: 'ebay-official-api',
      };
    }
  }

  return null;
}

module.exports = {
  isEbayApiConfigured,
  extractEbayItemId,
  tryEbayOfficialApi,
};


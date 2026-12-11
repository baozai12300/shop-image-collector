const cheerio = require('cheerio');
const { fetchJson } = require('../httpFetcher');
const { normalizeUrl, dedupeImages } = require('../imageUtils');
const { parseJsonLdInfo, parseMetaInfo, extractImageFromElement, stripHtml, formatPrice } = require('./jsonLdHelper');

function extractShopifyHandle(urlStr) {
  try {
    const u = new URL(urlStr);
    const match = u.pathname.match(/\/products\/([^/?#]+)/i);
    if (match) {
      return {
        origin: u.origin,
        handle: match[1].replace(/\.json$/i, ''),
      };
    }
  } catch {
    // ignore
  }
  return null;
}

async function tryShopifyProductJson(urlStr, includeDetails = true) {
  const info = extractShopifyHandle(urlStr);
  if (!info) return null;

  const jsonUrl = `${info.origin}/products/${info.handle}.json`;
  const res = await fetchJson(jsonUrl);
  if (!res.ok || !res.data || !res.data.product) {
    return null;
  }

  const product = res.data.product;
  const images = [];

  // Map variant image_ids to variant titles
  const variantByImgId = new Map();
  if (Array.isArray(product.variants)) {
    for (const v of product.variants) {
      if (v.image_id) {
        const list = variantByImgId.get(v.image_id) || [];
        if (v.title && v.title !== 'Default Title') list.push(v.title);
        variantByImgId.set(v.image_id, list);
      }
    }
  }

  if (Array.isArray(product.images)) {
    for (const img of product.images) {
      const url = normalizeUrl(img.src, info.origin);
      if (!url) continue;
      const variants = variantByImgId.get(img.id) || [];
      images.push({
        url,
        category: variants.length > 0 ? 'sku' : 'main',
        variant: variants.join(' / '),
        alt: img.alt || product.title || '',
        width: img.width || 0,
        height: img.height || 0,
      });
    }
  } else if (product.image?.src) {
    const url = normalizeUrl(product.image.src, info.origin);
    if (url) {
      images.push({
        url,
        category: 'main',
        alt: product.image.alt || product.title || '',
        width: product.image.width || 0,
        height: product.image.height || 0,
      });
    }
  }

  // Extract description images from body_html
  if (includeDetails && product.body_html) {
    const $desc = cheerio.load(product.body_html);
    $desc('img').each((_, el) => {
      const url = extractImageFromElement($desc, el, info.origin);
      if (url) {
        images.push({
          url,
          category: 'detail',
          alt: $desc(el).attr('alt') || '',
        });
      }
    });
  }

  // Determine price range
  let priceStr = '';
  if (Array.isArray(product.variants) && product.variants.length > 0) {
    const prices = product.variants
      .map((v) => parseFloat(v.price))
      .filter((n) => !Number.isNaN(n));
    if (prices.length > 0) {
      const min = Math.min(...prices);
      const max = Math.max(...prices);
      priceStr = min === max ? `$${min.toFixed(2)}` : `$${min.toFixed(2)} - $${max.toFixed(2)}`;
    }
  }

  return {
    title: product.title || '',
    price: priceStr,
    brand: product.vendor || '',
    description: stripHtml(product.body_html || '').slice(0, 400),
    skuCount: Array.isArray(product.variants) ? product.variants.length : 0,
    images: dedupeImages(images, 'shopify'),
    method: 'shopify-json',
  };
}

function parseShopifyHtml($, urlStr, includeDetails = true) {
  const ld = parseJsonLdInfo($, urlStr);
  const meta = parseMetaInfo($, urlStr);
  const images = [...ld.images];

  // Try embedded product JSON inside Shopify themes
  $('script[type="application/json"]').each((_, el) => {
    const text = $(el).html() || '';
    if (!text.includes('"media"') && !text.includes('"images"')) return;
    try {
      const data = JSON.parse(text);
      const media = data.media || data.product?.media || [];
      if (Array.isArray(media)) {
        for (const m of media) {
          const src = m.src || m.preview_image?.src;
          const url = normalizeUrl(src, urlStr);
          if (url) images.push({ url, category: 'main', alt: m.alt || '' });
        }
      }
      const rawImgs = data.images || data.product?.images || [];
      if (Array.isArray(rawImgs)) {
        for (const img of rawImgs) {
          const url = normalizeUrl(typeof img === 'string' ? img : img?.src, urlStr);
          if (url) images.push({ url, category: 'main' });
        }
      }
    } catch {
      // ignore
    }
  });

  // Gallery selectors common across Dawn/Impulse/Prestige/Debut Shopify themes
  const gallerySelectors = [
    '.product__media img',
    '.product-gallery img',
    '.product-single__photo img',
    '[data-product-media-type="image"] img',
    '.product-media-container img',
    '.product__thumbs img',
    '.slick-slide img',
    '.swiper-slide img',
  ].join(', ');

  $(gallerySelectors).each((_, el) => {
    const url = extractImageFromElement($, el, urlStr);
    if (url) {
      images.push({
        url,
        category: 'main',
        alt: $(el).attr('alt') || '',
      });
    }
  });

  if (includeDetails) {
    const detailSelectors = [
      '.product__description img',
      '.product-description img',
      '.rte img',
      '[class*="description"] img',
    ].join(', ');

    $(detailSelectors).each((_, el) => {
      const url = extractImageFromElement($, el, urlStr);
      if (url) {
        images.push({
          url,
          category: 'detail',
          alt: $(el).attr('alt') || '',
        });
      }
    });
  }

  images.push(...meta.images);

  return {
    title: ld.title || meta.title,
    price: formatPrice(ld.price || meta.price, ld.currency || meta.currency),
    brand: ld.brand || '',
    description: (ld.description || meta.description || '').slice(0, 400),
    images: dedupeImages(images, 'shopify'),
    method: 'shopify-html',
  };
}

async function scrapeShopifyStore(storeUrl, limit = 30) {
  let u;
  try {
    u = new URL(storeUrl);
  } catch {
    throw new Error('请输入有效的店铺链接');
  }

  const safeLimit = Math.min(Math.max(Number(limit) || 30, 1), 100);
  const collectionMatch = u.pathname.match(/\/collections\/([^/?#]+)/i);

  const endpoint = collectionMatch
    ? `${u.origin}/collections/${collectionMatch[1]}/products.json?limit=${safeLimit}`
    : `${u.origin}/products.json?limit=${safeLimit}`;

  const res = await fetchJson(endpoint, { timeoutMs: 15000 });
  if (!res.ok || !res.data || !Array.isArray(res.data.products)) {
    throw new Error(
      '未能读取该店铺的公开商品列表（目前整店采集支持开放了 /products.json 的 Shopify 独立站，其他平台请使用单链接或批量链接模式）'
    );
  }

  const products = res.data.products.map((p) => {
    const imgs = (p.images || [])
      .map((img) => ({
        url: normalizeUrl(img.src, u.origin),
        category: 'main',
        alt: img.alt || p.title || '',
        width: img.width || 0,
        height: img.height || 0,
      }))
      .filter((i) => i.url);

    const deduped = dedupeImages(imgs, 'shopify');
    const firstPrice = p.variants?.[0]?.price ? `$${p.variants[0].price}` : '';

    return {
      id: p.id,
      title: p.title || '',
      handle: p.handle || '',
      url: `${u.origin}/products/${p.handle}`,
      vendor: p.vendor || '',
      price: firstPrice,
      cover: deduped[0]?.url || '',
      imageCount: deduped.length,
      images: deduped,
    };
  });

  return {
    storeOrigin: u.origin,
    endpoint,
    total: products.length,
    products,
  };
}

module.exports = {
  tryShopifyProductJson,
  parseShopifyHtml,
  scrapeShopifyStore,
};


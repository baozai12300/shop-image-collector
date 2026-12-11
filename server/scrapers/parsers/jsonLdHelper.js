const { normalizeUrl, pickBestFromSrcset } = require('../imageUtils');

function extractJsonLdProducts($) {
  const products = [];

  $('script[type="application/ld+json"]').each((_, el) => {
    const text = $(el).html();
    if (!text) return;
    try {
      const parsed = JSON.parse(text.trim());
      const queue = Array.isArray(parsed) ? [...parsed] : [parsed];

      while (queue.length > 0) {
        const node = queue.shift();
        if (!node || typeof node !== 'object') continue;

        if (Array.isArray(node['@graph'])) {
          queue.push(...node['@graph']);
        }

        const type = node['@type'];
        const types = Array.isArray(type) ? type : [type];
        if (types.some((t) => typeof t === 'string' && /Product/i.test(t))) {
          products.push(node);
        }
      }
    } catch {
      // ignore malformed JSON-LD blocks
    }
  });

  return products;
}

function parseJsonLdInfo($, baseUrl) {
  const products = extractJsonLdProducts($);
  let title = '';
  let description = '';
  let price = '';
  let currency = '';
  let brand = '';
  const images = [];

  for (const p of products) {
    if (!title && p.name) title = String(p.name).trim();
    if (!description && p.description) description = String(p.description).trim();
    if (!brand && p.brand) {
      brand = typeof p.brand === 'string' ? p.brand : p.brand.name || '';
    }

    if (!price && p.offers) {
      const offers = Array.isArray(p.offers) ? p.offers : [p.offers];
      for (const offer of offers) {
        if (!offer) continue;
        const val = offer.price ?? offer.lowPrice ?? offer.highPrice;
        if (val !== undefined && val !== null && val !== '') {
          price = String(val);
          currency = offer.priceCurrency || '';
          break;
        }
      }
    }

    const rawImgs = [];
    if (p.image) {
      if (Array.isArray(p.image)) rawImgs.push(...p.image);
      else rawImgs.push(p.image);
    }
    if (Array.isArray(p.hasVariant)) {
      for (const v of p.hasVariant) {
        if (v && v.image) {
          const vImgs = Array.isArray(v.image) ? v.image : [v.image];
          for (const vi of vImgs) {
            const url = normalizeUrl(typeof vi === 'string' ? vi : vi?.url || vi?.contentUrl, baseUrl);
            if (url) images.push({ url, category: 'sku', variant: v.name || '' });
          }
        }
      }
    }

    for (const img of rawImgs) {
      const url = normalizeUrl(typeof img === 'string' ? img : img?.url || img?.contentUrl, baseUrl);
      if (url) images.push({ url, category: 'main' });
    }
  }

  return { title, description, price, currency, brand, images };
}

function parseMetaInfo($, baseUrl) {
  const title =
    $('meta[property="og:title"]').attr('content') ||
    $('meta[name="twitter:title"]').attr('content') ||
    $('h1').first().text().trim() ||
    $('title').text().trim() ||
    '';

  const description =
    $('meta[property="og:description"]').attr('content') ||
    $('meta[name="description"]').attr('content') ||
    '';

  const price =
    $('meta[property="product:price:amount"]').attr('content') ||
    $('meta[property="og:price:amount"]').attr('content') ||
    $('[itemprop="price"]').attr('content') ||
    $('[itemprop="price"]').first().text().trim() ||
    '';

  const currency =
    $('meta[property="product:price:currency"]').attr('content') ||
    $('meta[property="og:price:currency"]').attr('content') ||
    $('[itemprop="priceCurrency"]').attr('content') ||
    '';

  const images = [];
  $(
    'meta[property="og:image"], meta[property="og:image:secure_url"], meta[name="twitter:image"], meta[name="twitter:image:src"]'
  ).each((_, el) => {
    const url = normalizeUrl($(el).attr('content'), baseUrl);
    if (url) images.push({ url, category: 'main' });
  });

  return {
    title: title.trim(),
    description: description.trim(),
    price: price.trim(),
    currency: currency.trim(),
    images,
  };
}

function extractImageFromElement($, el, baseUrl) {
  const $el = $(el);
  const candidates = [
    $el.attr('data-zoom-image'),
    $el.attr('data-large_image'),
    $el.attr('data-large-image'),
    $el.attr('data-original'),
    $el.attr('data-full-src'),
    $el.attr('data-hires'),
    $el.attr('data-old-hires'),
    $el.attr('data-image-gallery-zoom-image-url'),
    pickBestFromSrcset($el.attr('data-srcset') || $el.attr('srcset'), baseUrl),
    $el.attr('data-src'),
    $el.attr('data-lazy-src'),
    $el.attr('src'),
  ];

  for (const c of candidates) {
    const normalized = normalizeUrl(c, baseUrl);
    if (normalized) return normalized;
  }
  return null;
}

function stripHtml(html) {
  if (!html) return '';
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatPrice(price, currency) {
  if (!price) return '';
  const cleaned = String(price).trim();
  if (!cleaned) return '';
  if (/^[$€£¥₹]|USD|EUR|GBP|CNY|RMB|JPY/i.test(cleaned)) return cleaned;
  const symbols = {
    USD: '$',
    EUR: '€',
    GBP: '£',
    CNY: '¥',
    JPY: '¥',
    CAD: 'CA$',
    AUD: 'A$',
  };
  const sym = symbols[(currency || '').toUpperCase()];
  if (sym) return `${sym}${cleaned}`;
  return currency ? `${currency} ${cleaned}` : cleaned;
}

module.exports = {
  extractJsonLdProducts,
  parseJsonLdInfo,
  parseMetaInfo,
  extractImageFromElement,
  stripHtml,
  formatPrice,
};


const cheerio = require('cheerio');
const { normalizeUrl, dedupeImages } = require('../imageUtils');
const { parseJsonLdInfo, parseMetaInfo, extractImageFromElement, formatPrice } = require('./jsonLdHelper');

const ETSY_NOISE_SELECTOR = [
  'header',
  'nav',
  'footer',
  '[data-appears-component-name*="recs"]',
  '[data-appears-component-name*="similar"]',
  '[data-appears-component-name*="more_from_shop"]',
  '[data-appears-component-name*="review"]',
  '[class*="recommendation"]',
  '[class*="similar-listings"]',
  '[class*="more-from-shop"]',
  '[id*="reviews"]',
  '[id*="same-listing-reviews"]',
].join(', ');

function detectEtsyBlocked($, rawHtml) {
  const title = $('title').text().trim().toLowerCase();
  const lower = (rawHtml || '').toLowerCase();
  if (
    lower.includes('captcha-delivery.com') ||
    lower.includes('datadome') ||
    lower.includes('please enable js and disable any ad blocker') ||
    (title === 'etsy.com' && lower.length < 15000)
  ) {
    return 'Etsy 开启了 DataDome 人机验证，请在服务端 .env 中配置官方 ETSY_API_KEY 与 ETSY_SHARED_SECRET 后直接提取。';
  }
  return null;
}

function parseEtsy($, urlStr, includeDetails = true) {
  const rawHtml = $.html() || '';
  const blocked = detectEtsyBlocked($, rawHtml);
  const ld = parseJsonLdInfo($, urlStr);
  const meta = parseMetaInfo($, urlStr);
  const images = [...ld.images];

  // Primary Etsy listing gallery & zoom images (strictly excluding recs / similar items / reviews)
  const gallerySelector = [
    '[data-carousel-pane] img',
    '[data-component="listing-page-image-carousel"] img',
    '.listing-page-image-carousel-component img',
    '.image-carousel-container img',
    'ul[data-carousel-pagination-list] img',
    'img[data-src-zoom-image]',
    'img[data-full-image-href]',
  ].join(', ');

  $(gallerySelector).each((_, el) => {
    if ($(el).closest(ETSY_NOISE_SELECTOR).length > 0) return;
    const $el = $(el);
    const zoomUrl = normalizeUrl(
      $el.attr('data-src-zoom-image') || $el.attr('data-full-image-href'),
      urlStr
    );
    const url = zoomUrl || extractImageFromElement($, el, urlStr);
    if (url && url.includes('etsystatic.com')) {
      images.push({ url, category: 'main', alt: $el.attr('alt') || '' });
    }
  });

  // Fallback scan strictly inside main listing area (never recommendations/footer)
  if (images.length === 0) {
    $('#listing-page-cart, [data-component="listing-page-image-carousel"], main').find('img').each((_, el) => {
      if ($(el).closest(ETSY_NOISE_SELECTOR).length > 0) return;
      const url = extractImageFromElement($, el, urlStr);
      if (url && /etsystatic\.com\/.*\/il_/i.test(url)) {
        images.push({ url, category: 'main', alt: $(el).attr('alt') || '' });
      }
    });
  }

  if (images.length === 0) {
    images.push(...meta.images);
  }

  const deduped = dedupeImages(images, 'etsy');

  if (deduped.length === 0 && blocked) {
    throw new Error(blocked);
  }

  return {
    title:
      $('h1[data-buy-box-listing-title]').text().trim() ||
      ld.title ||
      meta.title.replace(/\s*-\s*Etsy.*$/i, '').trim(),
    price:
      $('[data-buy-box-region="price"] p').first().text().trim() ||
      formatPrice(ld.price || meta.price, ld.currency || meta.currency),
    brand: ld.brand || '',
    description: (ld.description || meta.description || '').slice(0, 400),
    images: deduped,
    method: 'etsy-html',
  };
}

const EBAY_NOISE_SELECTOR = [
  'header',
  'nav',
  'footer',
  '[class*="merch"]',
  '[class*="similar"]',
  '[class*="sponsor"]',
  '[data-testid*="similar"]',
  '[data-testid*="merch"]',
  '[id*="merch"]',
  '[id*="rvi"]',
].join(', ');

function detectEbayBlocked($, rawHtml) {
  const title = $('title').text().trim().toLowerCase();
  const lower = (rawHtml || '').toLowerCase();
  if (
    title.includes('error page') ||
    title.includes('pardon our interruption') ||
    lower.includes('splashui/challenge') ||
    lower.includes('checking your browser before you access ebay')
  ) {
    return 'eBay 拒绝了无鉴权网页抓取（HTTP 403）。如需免插件直接采集 eBay，请在服务端 .env 文件中填入免费申请的官方 EBAY_CLIENT_ID 与 EBAY_CLIENT_SECRET（eBay Browse API），即可 0.5 秒稳定提取全套高清原图。';
  }
  return null;
}

function parseEbay($, urlStr, includeDetails = true) {
  const rawHtml = $.html() || '';
  const blocked = detectEbayBlocked($, rawHtml);
  const ld = parseJsonLdInfo($, urlStr);
  const meta = parseMetaInfo($, urlStr);
  const images = [...ld.images];

  $(
    '.ux-image-carousel-item img, .ux-image-filmstrip-carousel-item img, .ux-image-grid-item img, #icImg, #vi_main_img_fs img, [data-testid="ux-image-carousel"] img'
  ).each((_, el) => {
    if ($(el).closest(EBAY_NOISE_SELECTOR).length > 0) return;
    const $el = $(el);
    const zoomUrl = normalizeUrl($el.attr('data-zoom-src'), urlStr);
    const url = zoomUrl || extractImageFromElement($, el, urlStr);
    if (url && url.includes('ebayimg.com')) {
      images.push({ url, category: 'main', alt: $el.attr('alt') || '' });
    }
  });

  // Fallback: only scan raw HTML for gallery JSON if carousel DOM didn't match
  if (images.length === 0) {
    const regex = /https?:\/\/i\.ebayimg\.com\/images\/g\/[A-Za-z0-9~_-]+\/s-l\d+\.(?:jpg|jpeg|png|webp)/gi;
    const matches = rawHtml.match(regex) || [];
    for (const m of matches) {
      images.push({ url: m, category: 'main' });
    }
  }

  if (images.length === 0) {
    images.push(...meta.images);
  }

  const deduped = dedupeImages(images, 'ebay');

  if (deduped.length === 0 && blocked) {
    throw new Error(blocked);
  }

  return {
    title: $('h1.x-item-title__mainTitle').text().trim() || ld.title || meta.title.replace(/\s*\|\s*eBay.*$/i, '').trim(),
    price:
      $('.x-price-primary .ux-textspans').first().text().trim() ||
      formatPrice(ld.price || meta.price, ld.currency || meta.currency),
    brand: ld.brand || '',
    description: (ld.description || meta.description || '').slice(0, 400),
    images: deduped,
    method: 'ebay-html',
  };
}

function parseWooCommerce($, urlStr, includeDetails = true) {
  const ld = parseJsonLdInfo($, urlStr);
  const meta = parseMetaInfo($, urlStr);
  const images = [...ld.images];

  $(
    '.woocommerce-product-gallery img, .woocommerce-product-gallery__image a, .flex-control-thumbs img'
  ).each((_, el) => {
    const href = $(el).is('a') ? normalizeUrl($(el).attr('href'), urlStr) : null;
    const url = href || extractImageFromElement($, el, urlStr);
    if (url) images.push({ url, category: 'main', alt: $(el).attr('alt') || '' });
  });

  // Variations JSON embedded on WooCommerce variable products
  const variationsJson = $('form.variations_form').attr('data-product_variations');
  if (variationsJson) {
    try {
      const variations = JSON.parse(variationsJson);
      if (Array.isArray(variations)) {
        for (const v of variations) {
          const url = normalizeUrl(v.image?.full_src || v.image?.url || v.image?.src, urlStr);
          if (url) {
            const attrs = v.attributes ? Object.values(v.attributes).filter(Boolean).join(' / ') : '';
            images.push({ url, category: 'sku', variant: attrs });
          }
        }
      }
    } catch {
      // ignore
    }
  }

  if (includeDetails) {
    $('#tab-description img, .woocommerce-Tabs-panel--description img, .woocommerce-product-details__short-description img').each(
      (_, el) => {
        const url = extractImageFromElement($, el, urlStr);
        if (url) images.push({ url, category: 'detail', alt: $(el).attr('alt') || '' });
      }
    );
  }

  images.push(...meta.images);

  return {
    title: $('h1.product_title').text().trim() || ld.title || meta.title,
    price:
      $('.summary .price .woocommerce-Price-amount').first().text().trim() ||
      formatPrice(ld.price || meta.price, ld.currency || meta.currency),
    brand: ld.brand || '',
    description: (ld.description || meta.description || '').slice(0, 400),
    images: dedupeImages(images, 'woocommerce'),
    method: 'woocommerce-html',
  };
}

function parseBigCommerce($, urlStr, includeDetails = true) {
  const ld = parseJsonLdInfo($, urlStr);
  const meta = parseMetaInfo($, urlStr);
  const images = [...ld.images];

  $(
    '.productView-image img, .productView-thumbnail-link, .productView-thumbnails img, [data-image-gallery-item]'
  ).each((_, el) => {
    const zoomUrl = normalizeUrl(
      $(el).attr('data-image-gallery-zoom-image-url') || $(el).attr('data-image-gallery-new-image-url'),
      urlStr
    );
    const url = zoomUrl || extractImageFromElement($, el, urlStr);
    if (url) images.push({ url, category: 'main', alt: $(el).attr('alt') || '' });
  });

  if (includeDetails) {
    $('#tab-description img, .productView-description img').each((_, el) => {
      const url = extractImageFromElement($, el, urlStr);
      if (url) images.push({ url, category: 'detail', alt: $(el).attr('alt') || '' });
    });
  }

  images.push(...meta.images);

  return {
    title: $('h1.productView-title').text().trim() || ld.title || meta.title,
    price:
      $('.productView-price .price--withoutTax, .productView-price .price').first().text().trim() ||
      formatPrice(ld.price || meta.price, ld.currency || meta.currency),
    brand: $('.productView-brand').text().trim() || ld.brand || '',
    description: (ld.description || meta.description || '').slice(0, 400),
    images: dedupeImages(images, 'bigcommerce'),
    method: 'bigcommerce-html',
  };
}

function parseGeneric($, urlStr, options = {}) {
  const includeDetails = options.includeDetails !== false;
  const runtimeData = options.runtimeData || null;
  const ld = parseJsonLdInfo($, urlStr);
  const meta = parseMetaInfo($, urlStr);
  const images = [...ld.images];

  // Prioritize product gallery containers
  const gallerySelectors = [
    '[class*="product-gallery"] img',
    '[class*="product_gallery"] img',
    '[class*="product-media"] img',
    '[class*="product-image"] img',
    '[class*="product-slider"] img',
    '[class*="gallery"] img',
    '[class*="carousel"] img',
    '[class*="swiper"] img',
    'main img',
    'article img',
  ].join(', ');

  $(gallerySelectors).each((_, el) => {
    if ($(el).closest('header, nav, footer, [class*="recommend"], [class*="related"]').length > 0) {
      return;
    }
    const url = extractImageFromElement($, el, urlStr);
    if (url) {
      const inDetail =
        $(el).closest('[class*="description"], [id*="description"], [class*="detail"]').length > 0;
      if (inDetail && !includeDetails) return;
      images.push({
        url,
        category: inDetail ? 'detail' : 'main',
        alt: $(el).attr('alt') || '',
        width: Number($(el).attr('width')) || 0,
        height: Number($(el).attr('height')) || 0,
      });
    }
  });

  // Include runtime rendered images with verified dimensions if from headless browser
  if (runtimeData?.imgs?.length) {
    for (const img of runtimeData.imgs) {
      if (img.inNoise) continue;
      if (img.width > 0 && img.width < 180) continue;
      if (img.height > 0 && img.height < 180) continue;
      const url = normalizeUrl(img.src, urlStr);
      if (url) {
        if (img.inDescription && !includeDetails) continue;
        images.push({
          url,
          category: img.inSku ? 'sku' : img.inDescription ? 'detail' : 'main',
          alt: img.alt || '',
          width: img.width || 0,
          height: img.height || 0,
        });
      }
    }
  }

  // Fallback: scan all body images outside header/footer if still very few images
  if (images.length < 3) {
    $('body img').each((_, el) => {
      if ($(el).closest('header, nav, footer').length > 0) return;
      const url = extractImageFromElement($, el, urlStr);
      if (url) {
        images.push({
          url,
          category: 'main',
          alt: $(el).attr('alt') || '',
          width: Number($(el).attr('width')) || 0,
          height: Number($(el).attr('height')) || 0,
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
    images: dedupeImages(images, 'generic'),
    method: runtimeData ? 'generic-browser' : 'generic-html',
  };
}

module.exports = {
  parseEtsy,
  parseEbay,
  parseWooCommerce,
  parseBigCommerce,
  parseGeneric,
};


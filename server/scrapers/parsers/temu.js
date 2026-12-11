const cheerio = require('cheerio');
const { normalizeUrl, dedupeImages } = require('../imageUtils');
const { parseJsonLdInfo, parseMetaInfo, extractImageFromElement, formatPrice } = require('./jsonLdHelper');

function isTemuProductImage(urlStr) {
  if (!urlStr) return false;
  try {
    const u = new URL(urlStr);
    const host = u.hostname.toLowerCase();
    const pathname = u.pathname.toLowerCase();
    if (!host.includes('kwcdn.com')) return false;
    // Exclude UI assets, review photos, static scripts
    if (host.startsWith('aimg.') || host.startsWith('rewimg.') || host.startsWith('static.')) {
      return false;
    }
    if (/\/(upload_aimg|material|common|icon|avatar|seo|review|comment)\b/i.test(pathname)) {
      return false;
    }
    // Must look like an image file or Temu product image path
    return (
      /\.(jpg|jpeg|png|webp|avif)(\?|$)/i.test(pathname) ||
      /\/(product|goods|local_goods|garner|supplier|open-image)/i.test(pathname)
    );
  } catch {
    return false;
  }
}

const TEMU_NOISE_SELECTOR = [
  'header',
  'nav',
  'footer',
  '[class*="review"]',
  '[class*="Review"]',
  '[class*="comment"]',
  '[class*="recommend"]',
  '[class*="Recommend"]',
  '[class*="similar"]',
  '[class*="moreItem"]',
  '[class*="goodsCard"]',
  '[data-type="goods"]',
].join(', ');

function extractBalancedJson(source, startIndex) {
  const openChar = source[startIndex];
  const closeChar = openChar === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escape = false;

  for (let i = startIndex; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (escape) escape = false;
      else if (ch === '\\') escape = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === openChar) depth++;
    else if (ch === closeChar) {
      depth--;
      if (depth === 0) return source.slice(startIndex, i + 1);
    }
  }
  return null;
}

function extractTemuRawDataFromHtml(html) {
  if (!html) return null;
  const patterns = [
    /window\.rawData\s*=\s*/i,
    /"initDataObj"\s*:\s*/i,
  ];
  for (const re of patterns) {
    const match = re.exec(html);
    if (match) {
      const idx = html.indexOf('{', match.index + match[0].length - 1);
      if (idx !== -1) {
        const jsonStr = extractBalancedJson(html, idx);
        if (jsonStr) {
          try {
            const parsed = JSON.parse(jsonStr);
            const initObj =
              parsed?.store?.initDataObj ||
              parsed?.initDataObj ||
              parsed?.store ||
              parsed;
            if (initObj && (initObj.goods || initObj.sku || initObj.skc)) {
              return initObj;
            }
          } catch {
            // continue
          }
        }
      }
    }
  }
  return null;
}

function detectTemuBlocked(html, finalUrl = '') {
  const lower = (html || '').toLowerCase();
  const urlLower = (finalUrl || '').toLowerCase();
  if (
    urlLower.includes('bgn_verification') ||
    urlLower.includes('verify') ||
    lower.includes('security verification') ||
    lower.includes('verify that you are not a robot')
  ) {
    return 'Temu 返回了安全验证页，请稍后重试。';
  }
  return null;
}

function extractFromTemuInitData(initObj, baseUrl, includeDetails = true) {
  if (!initObj || typeof initObj !== 'object') return null;

  const goods = initObj.goods || {};
  const images = [];

  // 1. Main product gallery (check all known Temu gallery fields)
  const galleryCandidates = [
    goods.gallery,
    goods.topGallery,
    goods.galleryList,
    goods.viewImageData,
  ];
  for (const gallery of galleryCandidates) {
    if (!Array.isArray(gallery)) continue;
    for (const item of gallery) {
      const rawUrl = typeof item === 'string' ? item : item?.url || item?.imgUrl || item?.hdUrl || item?.imageUrl;
      const url = normalizeUrl(rawUrl, baseUrl);
      if (url && isTemuProductImage(url)) {
        images.push({
          url,
          category: 'main',
          alt: goods.goodsName || '',
          width: Number(item?.width) || 0,
          height: Number(item?.height) || 0,
        });
      }
    }
  }

  for (const field of ['hdThumbUrl', 'thumbUrl', 'imageUrl']) {
    if (goods[field]) {
      const url = normalizeUrl(goods[field], baseUrl);
      if (url && isTemuProductImage(url)) {
        images.push({ url, category: 'main', alt: goods.goodsName || '' });
      }
    }
  }

  // 2. SKU / Color variant images (skc + sku)
  const skcList = initObj.skc || goods.skc || [];
  if (Array.isArray(skcList)) {
    for (const skc of skcList) {
      const variantName = skc.color || skc.specValue || '';
      if (skc.thumbUrl || skc.imgUrl) {
        const url = normalizeUrl(skc.thumbUrl || skc.imgUrl, baseUrl);
        if (url && isTemuProductImage(url)) {
          images.push({ url, category: 'sku', variant: variantName });
        }
      }
      if (Array.isArray(skc.gallery)) {
        for (const g of skc.gallery) {
          const url = normalizeUrl(typeof g === 'string' ? g : g?.url, baseUrl);
          if (url && isTemuProductImage(url)) {
            images.push({ url, category: 'sku', variant: variantName });
          }
        }
      }
    }
  }

  const skuList = initObj.sku || goods.sku || [];
  if (Array.isArray(skuList)) {
    for (const sku of skuList) {
      const url = normalizeUrl(sku.thumbUrl || sku.imgUrl, baseUrl);
      if (url && isTemuProductImage(url)) {
        const specNames = Array.isArray(sku.specs)
          ? sku.specs.map((s) => s.specValue).filter(Boolean).join(' / ')
          : '';
        images.push({
          url,
          category: 'sku',
          variant: specNames,
        });
      }
    }
  }

  // 3. Detail / decoration images
  if (includeDetails) {
    const details = goods.detail || goods.decoration || goods.detailList || [];
    if (Array.isArray(details)) {
      for (const block of details) {
        if (block?.url || block?.imgUrl) {
          const url = normalizeUrl(block.url || block.imgUrl, baseUrl);
          if (url && isTemuProductImage(url)) {
            images.push({
              url,
              category: 'detail',
              width: Number(block.width) || 0,
              height: Number(block.height) || 0,
            });
          }
        }
        if (Array.isArray(block?.contents)) {
          for (const c of block.contents) {
            const url = normalizeUrl(c?.imgUrl || c?.url, baseUrl);
            if (url && isTemuProductImage(url)) {
              images.push({
                url,
                category: 'detail',
                width: Number(c?.width) || 0,
                height: Number(c?.height) || 0,
              });
            }
          }
        }
      }
    }
  }

  const title = goods.goodsName || goods.title || '';
  const price =
    goods.minOnSalePriceStr ||
    goods.priceStr ||
    (skuList[0]?.normalPriceStr || skuList[0]?.priceStr) ||
    '';
  const brand = goods.brandName || initObj.mall?.mallName || '';

  return { title, price, brand, images };
}

function parseTemu(html, urlStr, options = {}) {
  const includeDetails = options.includeDetails !== false;
  const runtimeData = options.runtimeData || null;
  const blocked = detectTemuBlocked(html, urlStr);

  const $ = cheerio.load(html || '');
  const ld = parseJsonLdInfo($, urlStr);
  const meta = parseMetaInfo($, urlStr);

  const rawInit = runtimeData?.temuRawData || extractTemuRawDataFromHtml(html);
  const parsedRaw = extractFromTemuInitData(rawInit, urlStr, includeDetails);

  const images = [];
  if (parsedRaw?.images?.length) {
    images.push(...parsedRaw.images);
  }

  // Fallback 1: Regex extract structured gallery/sku arrays from raw HTML scripts
  if (images.length < 3 && html) {
    const galleryMatch = html.match(/"(?:gallery|topGallery)"\s*:\s*(\[[\s\S]{1,120000}?\])/);
    if (galleryMatch) {
      const urls = galleryMatch[1].match(/https?:\\?\/\\?\/img[^"'\s\\]*kwcdn\.com\/[^"'\s\\]+/gi) || [];
      for (const raw of urls) {
        const url = normalizeUrl(raw, urlStr);
        if (url && isTemuProductImage(url)) {
          images.push({ url, category: 'main' });
        }
      }
    }

    const skuMatch = html.match(/"(?:sku|skc)"\s*:\s*(\[[\s\S]{1,160000}?\])/);
    if (skuMatch) {
      const urls = skuMatch[1].match(/https?:\\?\/\\?\/img[^"'\s\\]*kwcdn\.com\/[^"'\s\\]+/gi) || [];
      for (const raw of urls) {
        const url = normalizeUrl(raw, urlStr);
        if (url && isTemuProductImage(url)) {
          images.push({ url, category: 'sku' });
        }
      }
    }
  }

  // Fallback 2: Scoped DOM scan for ALL img*.kwcdn.com product images (never aimg/rewimg!)
  if (images.length < 3) {
    if (runtimeData?.imgs?.length) {
      for (const img of runtimeData.imgs) {
        if (!img.src || img.inNoise) continue;
        const url = normalizeUrl(img.src, urlStr);
        if (url && isTemuProductImage(url)) {
          images.push({
            url,
            category: img.inSku ? 'sku' : img.inDescription ? 'detail' : 'main',
            alt: img.alt || '',
            width: 0,
            height: 0,
          });
        }
      }
    }

    $('img').each((_, el) => {
      if ($(el).closest(TEMU_NOISE_SELECTOR).length > 0) return;
      const url = extractImageFromElement($, el, urlStr);
      if (url && isTemuProductImage(url)) {
        images.push({
          url,
          category: 'main',
          alt: $(el).attr('alt') || '',
        });
      }
    });
  }

  for (const img of [...ld.images, ...meta.images]) {
    if (isTemuProductImage(img.url)) {
      images.push(img);
    }
  }

  const deduped = dedupeImages(images, 'temu');

  if (deduped.length === 0 && blocked) {
    throw new Error(blocked);
  }

  let warning = blocked || '';
  if (!warning && deduped.length <= 2 && !options.fromSource) {
    warning = 'Temu 对未登录后台访问存在限流，当前仅返回了部分公开封面图，建议改用「网页导入」提取完整主图与 SKU 图。';
  }

  return {
    title: (parsedRaw?.title || ld.title || meta.title || '').replace(/\s*[-|]\s*Temu.*$/i, '').trim(),
    price: parsedRaw?.price || formatPrice(ld.price || meta.price, ld.currency || meta.currency),
    brand: parsedRaw?.brand || ld.brand || '',
    description: (ld.description || meta.description || '').slice(0, 400),
    images: deduped,
    warning,
    method: runtimeData ? 'temu-browser' : 'temu-html',
  };
}

module.exports = {
  parseTemu,
  detectTemuBlocked,
  isTemuProductImage,
};


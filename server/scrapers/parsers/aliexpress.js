const cheerio = require('cheerio');
const { fetchHtml } = require('../httpFetcher');
const { normalizeUrl, dedupeImages } = require('../imageUtils');
const { parseJsonLdInfo, parseMetaInfo, extractImageFromElement, formatPrice } = require('./jsonLdHelper');

const ALI_NOISE_CONTAINERS = [
  'header',
  'nav',
  'footer',
  '[class*="header"]',
  '[class*="footer"]',
  '[class*="nav"]',
  '[class*="category"]',
  '[class*="shipping"]',
  '[class*="delivery"]',
  '[class*="commitment"]',
  '[class*="guarantee"]',
  '[class*="service"]',
  '[class*="recommend"]',
  '[class*="related"]',
  '[class*="more-to-love"]',
  '[class*="feedback"]',
  '[class*="review"]',
  '[class*="license"]',
  '[class*="badge"]',
  '[class*="choice"]',
  '[class*="coupon"]',
  '[class*="banner"]',
  '[data-pl="product-card"]',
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
      if (escape) {
        escape = false;
      } else if (ch === '\\') {
        escape = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === openChar) {
      depth++;
    } else if (ch === closeChar) {
      depth--;
      if (depth === 0) {
        return source.slice(startIndex, i + 1);
      }
    }
  }
  return null;
}

function extractRunParamsFromHtml(html) {
  if (!html) return null;

  const patterns = [
    /window\.runParams\s*=\s*\{\s*data\s*:\s*/i,
    /window\.runParams\.data\s*=\s*/i,
    /DCData\s*=\s*/i,
    /data:\s*(\{"(?:actionModule|imageComponent|imageModule|productInfoComponent|metaDataComponent))/i,
  ];

  for (const re of patterns) {
    const match = re.exec(html);
    if (match) {
      const idx = html.indexOf('{', match.index + match[0].length - (match[1] ? match[1].length : 0));
      if (idx !== -1) {
        const jsonStr = extractBalancedJson(html, idx);
        if (jsonStr) {
          try {
            return JSON.parse(jsonStr);
          } catch {
            // continue trying
          }
        }
      }
    }
  }

  return null;
}

function detectAliExpressBlocked(html, finalUrl = '') {
  const lower = (html || '').toLowerCase();
  const urlLower = (finalUrl || '').toLowerCase();
  if (
    urlLower.includes('/punish') ||
    urlLower.includes('_____tmd_____') ||
    lower.includes('baxia-dialog') ||
    lower.includes('nc_1_n1z') ||
    lower.includes('please slide to verify') ||
    lower.includes('unusual traffic from your network')
  ) {
    return '速卖通触发了人机验证/滑块校验，请稍后重试，或切换为「浏览器渲染模式」/ 在浏览器打开确认可访问后再采集。';
  }
  return null;
}

function extractFromRunParamsData(data, baseUrl) {
  if (!data || typeof data !== 'object') return null;

  const images = [];
  let title = '';
  let price = '';
  let brand = '';
  let descriptionUrl = '';

  title =
    data.productInfoComponent?.subject ||
    data.titleModule?.subject ||
    data.metaDataComponent?.title ||
    data.pageModule?.title ||
    data.name ||
    '';

  brand =
    data.sellerComponent?.storeName ||
    data.storeModule?.storeName ||
    '';

  price =
    data.priceComponent?.discountPrice?.formatedActivityPrice ||
    data.priceComponent?.origPrice?.formatedPrice ||
    data.priceModule?.formatedActivityPrice ||
    data.priceModule?.formatedPrice ||
    '';

  // Main gallery images (strictly from product imagePathList)
  const mainLists = [
    data.imageComponent?.imagePathList,
    data.imageModule?.imagePathList,
    data.imagePathList,
    data.imageComponent?.image250PathList,
  ];

  for (const list of mainLists) {
    if (Array.isArray(list) && list.length > 0) {
      for (const raw of list) {
        const url = normalizeUrl(raw, baseUrl);
        if (url) images.push({ url, category: 'main', alt: title });
      }
      break;
    }
  }

  // SKU / Variant images
  const skuProps =
    data.skuComponent?.productSKUPropertyList ||
    data.skuModule?.productSKUPropertyList ||
    [];

  if (Array.isArray(skuProps)) {
    for (const prop of skuProps) {
      const propName = prop.skuPropertyName || '';
      const values = prop.skuPropertyValues || [];
      for (const val of values) {
        const rawImg = val.skuPropertyImagePath || val.skuPropertyImageSummPath;
        const url = normalizeUrl(rawImg, baseUrl);
        if (url) {
          const valName = val.propertyValueDisplayName || val.propertyValueName || '';
          images.push({
            url,
            category: 'sku',
            variant: propName ? `${propName}: ${valName}` : valName,
            alt: valName,
          });
        }
      }
    }
  }

  descriptionUrl =
    data.detailDescComponent?.descriptionUrl ||
    data.descriptionModule?.descriptionUrl ||
    data.detailDesc ||
    '';

  return { title, price, brand, descriptionUrl, images };
}

async function parseAliExpress(html, urlStr, options = {}) {
  const includeDetails = options.includeDetails !== false;
  const runtimeData = options.runtimeData || null;
  const blocked = detectAliExpressBlocked(html, urlStr);

  const $ = cheerio.load(html || '');
  const ld = parseJsonLdInfo($, urlStr);
  const meta = parseMetaInfo($, urlStr);

  const runParamsData = runtimeData?.aliRunParams || extractRunParamsFromHtml(html);
  const parsedRun = extractFromRunParamsData(runParamsData, urlStr);

  const images = [];
  let hasStructuredProductImages = false;

  // 1. Highest precision: structured window.runParams / DCData
  if (parsedRun?.images?.length) {
    images.push(...parsedRun.images);
    hasStructuredProductImages = true;
  }

  // 2. Second precision: regex extract imagePathList & skuPropertyImagePath from embedded JSON
  if (!hasStructuredProductImages && html) {
    const imgListMatch = html.match(/"imagePathList"\s*:\s*(\[[^\]]+\])/);
    if (imgListMatch) {
      try {
        const arr = JSON.parse(imgListMatch[1]);
        for (const raw of arr) {
          const url = normalizeUrl(raw, urlStr);
          if (url) {
            images.push({ url, category: 'main' });
            hasStructuredProductImages = true;
          }
        }
      } catch {
        // ignore
      }
    }

    const skuImgRegex = /"skuPropertyImagePath"\s*:\s*"([^"]+)"/g;
    let m;
    while ((m = skuImgRegex.exec(html)) !== null) {
      const url = normalizeUrl(m[1], urlStr);
      if (url) {
        images.push({ url, category: 'sku' });
        hasStructuredProductImages = true;
      }
    }
  }

  // 3. Only if structured JSON didn't yield gallery/SKU images, use strict container-scoped DOM extraction
  // (NEVER scan random page-wide <img> tags, which include category icons, Choice badges, shipping logos, and business licenses!)
  if (!hasStructuredProductImages) {
    if (runtimeData?.imgs?.length) {
      for (const img of runtimeData.imgs) {
        if (!img.src || img.inNoise) continue;
        if (!img.inGallery && !img.inSku && !(includeDetails && img.inDescription)) continue;
        // Strict size check on browser-rendered DOM to reject 27x27 / 48x48 / badge icons
        if (img.width > 0 && img.width < 200) continue;
        if (img.height > 0 && img.height < 200) continue;

        if (/(alicdn\.com\/kf\/|aliexpress-media\.com\/kf\/)/i.test(img.src)) {
          const url = normalizeUrl(img.src, urlStr);
          if (url) {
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
    }

    if (images.length === 0) {
      const scopedSelector = [
        '[class*="slider--img"] img',
        '[class*="slider--item"] img',
        '[class*="image-view"] img',
        '[class*="magnifier"] img',
        '[class*="pdp-info-left"] img',
        '[class*="sku-item"] img',
        '[class*="sku--"] img',
      ].join(', ');

      $(scopedSelector).each((_, el) => {
        if ($(el).closest(ALI_NOISE_CONTAINERS).length > 0) return;
        const url = extractImageFromElement($, el, urlStr);
        if (url && /(alicdn\.com\/kf\/|aliexpress-media\.com\/kf\/)/i.test(url)) {
          const isSku = $(el).closest('[class*="sku-item"], [class*="sku--"]').length > 0;
          images.push({
            url,
            category: isSku ? 'sku' : 'main',
            alt: $(el).attr('alt') || '',
          });
        }
      });
    }
  }

  // 4. Product detail / description images (strictly scoped to description HTML / container)
  if (includeDetails) {
    let descUrl = parsedRun?.descriptionUrl || '';
    if (!descUrl && html) {
      const descMatch = html.match(/"descriptionUrl"\s*:\s*"(https?:[^"]+)"/);
      if (descMatch) descUrl = descMatch[1];
    }

    if (descUrl) {
      try {
        const normalizedDescUrl = normalizeUrl(descUrl, urlStr);
        if (normalizedDescUrl) {
          const descRes = await fetchHtml(normalizedDescUrl, { timeoutMs: 8000 });
          if (descRes.ok && descRes.html) {
            const $desc = cheerio.load(descRes.html);
            $desc('img').each((_, el) => {
              const url = extractImageFromElement($desc, el, normalizedDescUrl);
              if (url) {
                images.push({
                  url,
                  category: 'detail',
                  alt: $desc(el).attr('alt') || '',
                });
              }
            });
          }
        }
      } catch {
        // detail description fetch is best-effort
      }
    }

    // Also pick up rendered description images inside the dedicated description container
    if (runtimeData?.imgs?.length) {
      for (const img of runtimeData.imgs) {
        if (!img.src || img.inNoise || !img.inDescription) continue;
        if (img.width > 0 && img.width < 200) continue;
        if (img.height > 0 && img.height < 200) continue;
        const url = normalizeUrl(img.src, urlStr);
        if (url) {
          images.push({
            url,
            category: 'detail',
            alt: img.alt || '',
            width: img.width || 0,
            height: img.height || 0,
          });
        }
      }
    }
  }

  // Only fall back to JSON-LD / OG image if we found nothing at all
  if (images.length === 0) {
    images.push(...ld.images, ...meta.images);
  }

  const deduped = dedupeImages(images, 'aliexpress');

  if (deduped.length === 0 && blocked) {
    throw new Error(blocked);
  }

  const cleanTitle = (...candidates) => {
    for (const c of candidates) {
      const t = String(c || '')
        .replace(/\s*-\s*AliExpress.*$/i, '')
        .trim();
      if (t && !/^(itemdetailresp|aliexpress|aliexpress\.com)$/i.test(t)) {
        return t;
      }
    }
    return '';
  };

  return {
    title: cleanTitle(parsedRun?.title, $('h1').first().text(), ld.title, meta.title),
    price: parsedRun?.price || formatPrice(ld.price || meta.price, ld.currency || meta.currency),
    brand: parsedRun?.brand || ld.brand || '',
    description: (ld.description || meta.description || '').slice(0, 400),
    images: deduped,
    warning: blocked && deduped.length > 0 ? blocked : undefined,
    method: runtimeData ? 'aliexpress-browser' : 'aliexpress-html',
  };
}

module.exports = {
  parseAliExpress,
  detectAliExpressBlocked,
};


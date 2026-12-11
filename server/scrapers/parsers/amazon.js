const cheerio = require('cheerio');
const { normalizeUrl, dedupeImages } = require('../imageUtils');
const { parseJsonLdInfo, parseMetaInfo, extractImageFromElement } = require('./jsonLdHelper');

function detectAmazonBlocked(html) {
  const lower = (html || '').toLowerCase();
  if (
    lower.includes('validatecaptcha') ||
    lower.includes('type the characters you see in this image') ||
    lower.includes('enter the characters you see below') ||
    lower.includes('sorry, we just need to make sure you\'re not a robot')
  ) {
    return '亚马逊返回了人机验证码页面，请稍后再试或切换为「浏览器渲染模式」重试。';
  }
  return null;
}

function parseAmazon(html, urlStr, options = {}) {
  const includeDetails = options.includeDetails !== false;
  const blocked = detectAmazonBlocked(html);
  const $ = cheerio.load(html || '');
  const ld = parseJsonLdInfo($, urlStr);
  const meta = parseMetaInfo($, urlStr);

  const images = [];

  // 1. Parse colorImages JS payload (most accurate high-res gallery + SKU images on Amazon)
  if (html) {
    const colorImgMatch = html.match(/'colorImages'\s*:\s*\{\s*'initial'\s*:\s*(\[[\s\S]*?\])\s*\}/);
    if (colorImgMatch) {
      try {
        const arr = JSON.parse(colorImgMatch[1]);
        for (const item of arr) {
          const url = normalizeUrl(item.hiRes || item.large || Object.keys(item.main || {})[0], urlStr);
          if (url) {
            images.push({
              url,
              category: item.variant === 'MAIN' || /^PT\d+/.test(item.variant || '') ? 'main' : 'sku',
              variant: item.variant || '',
            });
          }
        }
      } catch {
        // ignore JSON parse issues
      }
    }

    // Also regex extract any "hiRes":"https://..." entries across scripts (captures variant/color swatches!)
    const hiResRegex = /"hiRes"\s*:\s*"(https?:\\?\/\\?\/[^"]+)"/g;
    let m;
    while ((m = hiResRegex.exec(html)) !== null) {
      const url = normalizeUrl(m[1], urlStr);
      if (url) images.push({ url, category: 'main' });
    }

    const largeRegex = /"large"\s*:\s*"(https?:\\?\/\\?\/[^"]+media-amazon\.com\/images\/I\/[^"]+)"/g;
    while ((m = largeRegex.exec(html)) !== null) {
      const url = normalizeUrl(m[1], urlStr);
      if (url) images.push({ url, category: 'main' });
    }
  }

  // 2. Main image `data-a-dynamic-image` JSON attribute
  const mainImg = $('#landingImage, #imgBlkFront, #main-image');
  mainImg.each((_, el) => {
    const dyn = $(el).attr('data-a-dynamic-image');
    if (dyn) {
      try {
        const map = JSON.parse(dyn);
        const entries = Object.entries(map).sort((a, b) => (b[1]?.[0] || 0) - (a[1]?.[0] || 0));
        if (entries[0]) {
          const url = normalizeUrl(entries[0][0], urlStr);
          if (url) images.push({ url, category: 'main', width: entries[0][1]?.[0] || 0, height: entries[0][1]?.[1] || 0 });
        }
      } catch {
        // ignore
      }
    }
    const oldHiRes = normalizeUrl($(el).attr('data-old-hires'), urlStr);
    if (oldHiRes) images.push({ url: oldHiRes, category: 'main' });
  });

  // 3. Alt gallery thumbnails
  $('#altImages img, .imageThumbnail img').each((_, el) => {
    const url = extractImageFromElement($, el, urlStr);
    if (url && /media-amazon\.com\/images\/I\//i.test(url)) {
      images.push({ url, category: 'main', alt: $(el).attr('alt') || '' });
    }
  });

  // 4. Variant swatch images
  $('#variation_color_name img, #twister img').each((_, el) => {
    const url = extractImageFromElement($, el, urlStr);
    if (url && /media-amazon\.com\/images\/I\//i.test(url)) {
      images.push({
        url,
        category: 'sku',
        variant: $(el).attr('alt') || '',
      });
    }
  });

  // 5. A+ content & product description images
  if (includeDetails) {
    $('#aplus img, #aplus_feature_div img, #productDescription img, .aplus-v2 img').each((_, el) => {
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

  images.push(...ld.images, ...meta.images);

  const deduped = dedupeImages(images, 'amazon');

  if (deduped.length === 0 && blocked) {
    throw new Error(blocked);
  }

  const title =
    $('#productTitle').text().trim() ||
    $('#title').text().trim() ||
    ld.title ||
    meta.title;

  const price =
    $('#corePrice_feature_div .a-price .a-offscreen').first().text().trim() ||
    $('.a-price .a-offscreen').first().text().trim() ||
    $('#priceblock_ourprice').text().trim() ||
    $('#priceblock_dealprice').text().trim() ||
    ld.price ||
    meta.price;

  const brand =
    $('#bylineInfo').text().replace(/^(Visit the|Brand:)\s*/i, '').replace(/\s*Store$/i, '').trim() ||
    ld.brand ||
    '';

  const bullets = [];
  $('#feature-bullets li span.a-list-item').each((_, el) => {
    const t = $(el).text().trim();
    if (t && t.length > 5) bullets.push(t);
  });

  return {
    title,
    price,
    brand,
    description: (bullets.slice(0, 3).join(' · ') || ld.description || meta.description || '').slice(0, 400),
    images: deduped,
    method: options.runtimeData ? 'amazon-browser' : 'amazon-html',
  };
}

module.exports = {
  parseAmazon,
  detectAmazonBlocked,
};


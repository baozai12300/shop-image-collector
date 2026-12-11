const net = require('net');

const JUNK_PATTERNS = [
  /sprite/i,
  /favicon/i,
  /\.ico(\?|$)/i,
  /\.svg(\?|$)/i,
  /blank\.(gif|png|jpg)/i,
  /spacer\.(gif|png)/i,
  /transparent\.(gif|png)/i,
  /1x1\.(gif|png|jpg)/i,
  /pixel\.(gif|png)/i,
  /loading|spinner|loader|placeholder/i,
  /\/(flags?|icons?|badges?|emojis?)\//i,
  /(visa|mastercard|amex|paypal|apple[-_]?pay|google[-_]?pay|shop[-_]?pay|klarna|afterpay|discover|jcb|unionpay|maestro|diners)[-_.\s]*(logo|icon|badge)?/i,
  /(facebook|twitter|instagram|pinterest|tiktok|youtube|linkedin|whatsapp|wechat|snapchat)[-_.]?(icon|logo|share|badge)/i,
  /trust[-_]?badge|secure[-_]?checkout|money[-_]?back|free[-_]?shipping|guarantee[-_]?badge/i,
  /doubleclick\.net|google-analytics\.com|googletagmanager\.com|facebook\.com\/tr|bat\.bing\.com|analytics\.tiktok\.com|clarity\.ms/i,
  /gravatar\.com|\/avatar\/|user[-_]?avatar/i,
  /play[-_]?button|video[-_]?overlay|arrow[-_]?(left|right|up|down)/i,
  /grey-pixel|transparent-pixel|nav-sprite|amazon-logo|prime[-_]?logo/i,
  /alicdn\.com\/.*(tps-\d+-\d+|icon|logo|badge|flag|star|coupon|voucher)/i,
  /(cainiao|speedx|gofo|usps|fedex|ups[-_]?logo|dhl[-_]?logo|choice[-_]?badge|business[-_]?license)/i,
  /aimg\.kwcdn\.com\//i,
  /rewimg\.kwcdn\.com\//i,
  /static\.kwcdn\.com\//i,
  /kwcdn\.com\/(upload_aimg|material|common|icon|avatar|seo)/i,
];

function isPrivateOrLocalHostname(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  if (net.isIPv4(host)) {
    const parts = host.split('.').map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 0) return true;
  }

  if (net.isIPv6(host)) {
    if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) {
      return true;
    }
  }

  return false;
}

function isSafeHttpUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    if (isPrivateOrLocalHostname(parsed.hostname)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function normalizeUrl(raw, baseUrl) {
  if (!raw || typeof raw !== 'string') return null;
  let cleaned = raw.trim().replace(/&amp;/g, '&').replace(/\\u002F/gi, '/').replace(/\\\//g, '/');
  if (!cleaned || cleaned.startsWith('data:') || cleaned.startsWith('blob:') || cleaned.startsWith('javascript:')) {
    return null;
  }
  if (cleaned.startsWith('//')) {
    cleaned = 'https:' + cleaned;
  }
  try {
    const resolved = baseUrl ? new URL(cleaned, baseUrl) : new URL(cleaned);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

function upgradeImageUrl(urlStr, platformId = 'generic') {
  if (!urlStr) return urlStr;

  try {
    const u = new URL(urlStr);
    const host = u.hostname.toLowerCase();

    // 1. Shopify CDN
    if (platformId === 'shopify' || host.includes('cdn.shopify.com') || u.pathname.includes('/cdn/shop/')) {
      u.pathname = u.pathname.replace(
        /(_(?:pico|icon|thumb|small|compact|medium|large|grande|master|\d*x\d*(?:_crop_\w+)?|x\d+))(?=\.(?:jpg|jpeg|png|webp|gif)$)/i,
        ''
      );
      u.searchParams.delete('width');
      u.searchParams.delete('height');
      u.searchParams.delete('crop');
      return u.toString();
    }

    // 2. AliExpress / Taobao / 1688 (alicdn.com)
    if (platformId === 'aliexpress' || platformId === 'taobao' || host.includes('alicdn.com')) {
      let cleanPath = u.pathname;
      // Strip _640x640.jpg_.webp, _220x220.jpg, _q90.jpg_.webp, etc.
      cleanPath = cleanPath.replace(
        /(\.(?:jpg|jpeg|png|webp))_(?:\d+x\d+|q\d+|\d+x\d+q\d+|sum|xz|b)[^/]*$/i,
        '$1'
      );
      // Strip 1688 dot-style resize suffixes like .220x220.jpg or .search.jpg
      cleanPath = cleanPath.replace(
        /(\.(?:jpg|jpeg|png|webp))\.(?:\d+x\d+|search|summ)\.(?:jpg|jpeg|png|webp)$/i,
        '$1'
      );
      cleanPath = cleanPath.replace(/(\.(?:jpg|jpeg|png))_\.webp$/i, '$1');
      u.pathname = cleanPath;
      u.search = '';
      return u.toString();
    }

    // 3. Amazon (media-amazon.com / images-amazon.com)
    if (platformId === 'amazon' || host.includes('media-amazon.com') || host.includes('images-amazon.com')) {
      // e.g. /images/I/71abc._AC_US40_.jpg -> /images/I/71abc.jpg (raw full-res original)
      u.pathname = u.pathname.replace(/\._[^/]+_\.(jpg|jpeg|png|webp)$/i, '.$1');
      return u.toString();
    }

    // 4. Etsy (etsystatic.com)
    if (platformId === 'etsy' || host.includes('etsystatic.com')) {
      u.pathname = u.pathname.replace(/\/il_(?:\d+x(?:\d+|N))\./i, '/il_fullxfull.');
      return u.toString();
    }

    // 5. eBay (ebayimg.com)
    if (platformId === 'ebay' || host.includes('ebayimg.com')) {
      u.pathname = u.pathname.replace(/\/s-l\d+\.(jpg|jpeg|png|webp)$/i, '/s-l1600.jpg');
      return u.toString();
    }

    // 6. BigCommerce
    if (platformId === 'bigcommerce' || host.includes('bigcommerce.com')) {
      u.pathname = u.pathname.replace(/\/stencil\/\d+x\d+\//i, '/stencil/original/');
      return u.toString();
    }

    // 7. WooCommerce / WordPress uploads
    if (platformId === 'woocommerce' || u.pathname.includes('/wp-content/uploads/')) {
      u.pathname = u.pathname.replace(/-\d{2,4}x\d{2,4}(?=\.(?:jpg|jpeg|png|webp)$)/i, '');
      return u.toString();
    }

    // 8. Temu CDN (img.kwcdn.com) - strip ?imageView2/... or ?imageMogr2/... to get full-res original
    if (platformId === 'temu' || host.includes('kwcdn.com')) {
      if (/[?&](imageView2|imageMogr2)/i.test(u.search)) {
        u.search = '';
      }
      return u.toString();
    }

    return u.toString();
  } catch {
    return urlStr;
  }
}

function isJunkImage(urlStr, meta = {}) {
  if (!urlStr) return true;
  if (JUNK_PATTERNS.some((re) => re.test(urlStr))) return true;

  const alt = (meta.alt || '').toLowerCase();
  if (
    /logo|icon|badge|payment|visa|mastercard|paypal|flag|avatar|spinner|营业执照|license|choice|cainiao|speedx|gofo|usps|shipping|delivery|guarantee/.test(
      alt
    ) &&
    alt.length < 50
  ) {
    return true;
  }

  const w = Number(meta.width) || 0;
  const h = Number(meta.height) || 0;
  // Reject tiny icons (e.g. 27x27, 48x48, 60x54)
  if ((w > 0 && w < 150) || (h > 0 && h < 150)) {
    return true;
  }
  // Reject thin UI badge/carrier banners (e.g. 232x98, 189x37, 153x54, 630x54)
  if (w > 0 && h > 0 && Math.min(w, h) < 120 && (Math.max(w, h) < 360 || Math.max(w, h) / Math.min(w, h) >= 4.5)) {
    return true;
  }

  // Filter out AliExpress tiny badge / banner assets that aren't product images
  if (urlStr.includes('alicdn.com') && /\/tps\/|\/tfs\/|imgextra.*-\d{1,2}-\d{1,2}\./i.test(urlStr)) {
    return true;
  }

  // Filter out known AliExpress footer / business license / Choice badge static files
  if (/ae01\.alicdn\.com\/kf\/H(?:e0f|a3|2d).*_(?:27x27|48x48)/i.test(urlStr)) {
    return true;
  }

  return false;
}

function canonicalKey(urlStr) {
  try {
    const u = new URL(urlStr);
    // Strip volatile resizing/format params for deduplication
    ['w', 'h', 'width', 'height', 'q', 'quality', 'format', 'auto', 'fit', 'crop', 'dpr', 'imwidth'].forEach((k) =>
      u.searchParams.delete(k)
    );
    return `${u.hostname.toLowerCase()}${u.pathname}`;
  } catch {
    return urlStr;
  }
}

const CATEGORY_PRIORITY = {
  main: 3,
  sku: 2,
  detail: 1,
};

function dedupeImages(images, platformId = 'generic') {
  const map = new Map();

  for (const item of images) {
    if (!item || !item.url) continue;
    const upgraded = upgradeImageUrl(item.url, platformId);
    if (isJunkImage(upgraded, item)) continue;

    const key = canonicalKey(upgraded);
    const category = item.category || 'main';
    const existing = map.get(key);

    if (!existing) {
      map.set(key, {
        url: upgraded,
        originalUrl: item.url,
        category,
        alt: item.alt || '',
        variant: item.variant || '',
        width: Number(item.width) || 0,
        height: Number(item.height) || 0,
      });
    } else {
      // Keep higher priority category and richer metadata
      if ((CATEGORY_PRIORITY[category] || 0) > (CATEGORY_PRIORITY[existing.category] || 0)) {
        existing.category = category;
      }
      if (!existing.variant && item.variant) existing.variant = item.variant;
      if (!existing.alt && item.alt) existing.alt = item.alt;
      if ((Number(item.width) || 0) > existing.width) existing.width = Number(item.width);
      if ((Number(item.height) || 0) > existing.height) existing.height = Number(item.height);
    }
  }

  return Array.from(map.values());
}

function pickBestFromSrcset(srcset, baseUrl) {
  if (!srcset) return null;
  const parts = srcset
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  let bestUrl = null;
  let bestScore = -1;

  for (const part of parts) {
    const tokens = part.split(/\s+/);
    const rawUrl = tokens[0];
    const desc = tokens[1] || '';
    let score = 1;
    if (desc.endsWith('w')) {
      score = parseFloat(desc) || 1;
    } else if (desc.endsWith('x')) {
      score = (parseFloat(desc) || 1) * 1000;
    }
    const normalized = normalizeUrl(rawUrl, baseUrl);
    if (normalized && score >= bestScore) {
      bestScore = score;
      bestUrl = normalized;
    }
  }

  return bestUrl;
}

function getExtensionFromUrlOrMime(urlStr, contentType = '') {
  const mimeMap = {
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/avif': 'avif',
  };
  const cleanMime = (contentType || '').split(';')[0].trim().toLowerCase();
  if (mimeMap[cleanMime]) return mimeMap[cleanMime];

  try {
    const pathname = new URL(urlStr).pathname;
    const match = pathname.match(/\.(jpg|jpeg|png|webp|gif|avif)$/i);
    if (match) return match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
  } catch {
    // ignore
  }
  return 'jpg';
}

module.exports = {
  isSafeHttpUrl,
  normalizeUrl,
  upgradeImageUrl,
  isJunkImage,
  dedupeImages,
  pickBestFromSrcset,
  getExtensionFromUrlOrMime,
};


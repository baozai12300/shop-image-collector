const PLATFORMS = {
  shopify: {
    id: 'shopify',
    name: 'Shopify',
    zhName: 'Shopify 独立站',
    color: '#95BF47',
  },
  aliexpress: {
    id: 'aliexpress',
    name: 'AliExpress',
    zhName: '速卖通',
    color: '#FF4747',
  },
  temu: {
    id: 'temu',
    name: 'Temu',
    zhName: 'Temu',
    color: '#FB7701',
  },
  taobao: {
    id: 'taobao',
    name: 'Taobao / 1688',
    zhName: '淘宝 / 1688',
    color: '#FF5000',
  },
  amazon: {
    id: 'amazon',
    name: 'Amazon',
    zhName: '亚马逊',
    color: '#FF9900',
  },
  bigcommerce: {
    id: 'bigcommerce',
    name: 'BigCommerce',
    zhName: 'BigCommerce',
    color: '#121118',
  },
  woocommerce: {
    id: 'woocommerce',
    name: 'WooCommerce',
    zhName: 'WooCommerce',
    color: '#7F54B3',
  },
  etsy: {
    id: 'etsy',
    name: 'Etsy',
    zhName: 'Etsy',
    color: '#F1641E',
  },
  ebay: {
    id: 'ebay',
    name: 'eBay',
    zhName: 'eBay',
    color: '#E53238',
  },
  generic: {
    id: 'generic',
    name: 'Store',
    zhName: '通用独立站',
    color: '#3B82F6',
  },
};

function detectPlatformFromUrl(urlStr) {
  let parsed;
  try {
    parsed = new URL(urlStr);
  } catch {
    return PLATFORMS.generic;
  }

  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname.toLowerCase();

  if (
    host.includes('aliexpress.') ||
    host.includes('alitems.') ||
    host === 'a.aliexpress.com' ||
    host === 's.click.aliexpress.com'
  ) {
    return PLATFORMS.aliexpress;
  }

  if (host === 'temu.com' || host.endsWith('.temu.com') || host === 'share.temu.com') {
    return PLATFORMS.temu;
  }

  if (
    host.includes('taobao.com') ||
    host.includes('tmall.com') ||
    host.includes('1688.com')
  ) {
    return PLATFORMS.taobao;
  }

  if (
    /(^|\.)amazon\.(com|co\.uk|de|fr|it|es|co\.jp|ca|com\.au|in|nl|se|pl|com\.br|com\.mx|sg|ae|sa)$/.test(host) ||
    host === 'amzn.to' ||
    host === 'amzn.eu' ||
    host === 'a.co'
  ) {
    return PLATFORMS.amazon;
  }

  if (host.includes('etsy.com')) {
    return PLATFORMS.etsy;
  }

  if (/(^|\.)ebay\.(com|co\.uk|de|fr|it|es|com\.au|ca|at|ch|nl|pl|ie|com\.hk|com\.sg)$/.test(host)) {
    return PLATFORMS.ebay;
  }

  if (host.endsWith('.myshopify.com')) {
    return PLATFORMS.shopify;
  }

  // Soft hint: many Shopify stores use /products/<handle>
  if (/\/products\/[^/]+/.test(pathname)) {
    return { ...PLATFORMS.shopify, uncertain: true };
  }

  return PLATFORMS.generic;
}

function detectPlatformFromHtml(urlStr, html) {
  const fromUrl = detectPlatformFromUrl(urlStr);
  if (fromUrl.id !== 'generic' && !fromUrl.uncertain) {
    return fromUrl;
  }

  if (!html) {
    return fromUrl.uncertain ? PLATFORMS.generic : fromUrl;
  }

  const sample = html.slice(0, 250000);

  if (
    /cdn\.shopify\.com|Shopify\.shop|window\.Shopify|shopify-section/i.test(sample)
  ) {
    return PLATFORMS.shopify;
  }

  if (
    /cdn\d+\.bigcommerce\.com|window\.BCData|bigcommerce\.com/i.test(sample)
  ) {
    return PLATFORMS.bigcommerce;
  }

  if (
    /wp-content\/plugins\/woocommerce|woocommerce-product-gallery|wc-block-|woocommerce_params/i.test(sample)
  ) {
    return PLATFORMS.woocommerce;
  }

  if (/aliexpress\.com|alicdn\.com\/kf\/|window\.runParams/i.test(sample)) {
    return PLATFORMS.aliexpress;
  }

  if (/temu\.com|img\.kwcdn\.com\/product\/|window\.rawData/i.test(sample)) {
    return PLATFORMS.temu;
  }

  if (/detail\.1688\.com|item\.taobao\.com|detail\.tmall\.com|cbu01\.alicdn\.com/i.test(sample)) {
    return PLATFORMS.taobao;
  }

  return PLATFORMS.generic;
}

module.exports = {
  PLATFORMS,
  detectPlatformFromUrl,
  detectPlatformFromHtml,
};


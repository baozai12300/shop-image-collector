const cheerio = require('cheerio');
const { detectPlatformFromUrl, detectPlatformFromHtml } = require('./detect');
const { isSafeHttpUrl, normalizeUrl, dedupeImages } = require('./imageUtils');
const { fetchHtml } = require('./httpFetcher');
const { fetchWithBrowser, isBrowserAvailable } = require('./browserFetcher');
const { tryShopifyProductJson, parseShopifyHtml, scrapeShopifyStore } = require('./parsers/shopify');
const { tryEbayOfficialApi } = require('./parsers/ebayApi');
const { tryEtsyOfficialApi } = require('./parsers/etsyApi');
const { parseAliExpress } = require('./parsers/aliexpress');
const { parseTemu } = require('./parsers/temu');
const { parseAmazon } = require('./parsers/amazon');
const {
  parseEtsy,
  parseEbay,
  parseWooCommerce,
  parseBigCommerce,
  parseGeneric,
} = require('./parsers/others');

function normalizeInputUrl(raw) {
  if (!raw || typeof raw !== 'string') {
    throw new Error('请输入商品链接');
  }
  let trimmed = raw.trim();
  // Extract first http(s) URL if user pasted share text (e.g. AliExpress/Amazon share copy)
  const embeddedUrl = trimmed.match(/https?:\/\/[^\s"'<>]+/i);
  if (embeddedUrl) {
    trimmed = embeddedUrl[0];
  } else if (!/^https?:\/\//i.test(trimmed)) {
    trimmed = 'https://' + trimmed;
  }

  if (!isSafeHttpUrl(trimmed)) {
    throw new Error('链接格式无效或不受支持，请输入公网 http/https 商品链接');
  }
  return trimmed;
}

async function runPlatformParser(platform, html, finalUrl, options = {}) {
  const includeDetails = options.includeDetails !== false;
  const runtimeData = options.runtimeData || null;

  switch (platform.id) {
    case 'shopify': {
      const $ = cheerio.load(html || '');
      return parseShopifyHtml($, finalUrl, includeDetails);
    }
    case 'aliexpress':
      return parseAliExpress(html, finalUrl, { includeDetails, runtimeData });
    case 'temu':
      return parseTemu(html, finalUrl, { includeDetails, runtimeData, fromSource: options.fromSource });
    case 'amazon':
      return parseAmazon(html, finalUrl, { includeDetails, runtimeData });
    case 'etsy': {
      const $ = cheerio.load(html || '');
      return parseEtsy($, finalUrl, includeDetails);
    }
    case 'ebay': {
      const $ = cheerio.load(html || '');
      return parseEbay($, finalUrl, includeDetails);
    }
    case 'woocommerce': {
      const $ = cheerio.load(html || '');
      return parseWooCommerce($, finalUrl, includeDetails);
    }
    case 'bigcommerce': {
      const $ = cheerio.load(html || '');
      return parseBigCommerce($, finalUrl, includeDetails);
    }
    default: {
      const $ = cheerio.load(html || '');
      return parseGeneric($, finalUrl, { includeDetails, runtimeData });
    }
  }
}

function finalizeResult(parsed, platform, finalUrl, startTime) {
  const images = (parsed.images || []).map((img, idx) => ({
    id: `img_${idx + 1}`,
    ...img,
  }));

  const stats = {
    total: images.length,
    main: images.filter((i) => i.category === 'main').length,
    sku: images.filter((i) => i.category === 'sku').length,
    detail: images.filter((i) => i.category === 'detail').length,
  };

  return {
    url: finalUrl,
    platform: {
      id: platform.id,
      name: platform.name,
      zhName: platform.zhName,
      color: platform.color,
    },
    title: parsed.title || '未命名商品',
    price: parsed.price || '',
    brand: parsed.brand || '',
    description: parsed.description || '',
    images,
    stats,
    method: parsed.method || 'html',
    warning: parsed.warning || '',
    durationMs: Date.now() - startTime,
  };
}

async function scrapeProduct(rawUrl, options = {}) {
  const startTime = Date.now();
  const mode = options.mode || 'auto'; // 'auto' | 'fast' | 'browser'
  const includeDetails = options.includeDetails !== false;
  const targetUrl = normalizeInputUrl(rawUrl);

  let platform = detectPlatformFromUrl(targetUrl);
  let fastResult = null;
  let fastError = null;
  let finalUrl = targetUrl;

  if (mode !== 'browser') {
    // 1. Official / Fast API paths (100% server-side, zero client plugin needed!)
    if (platform.id === 'ebay') {
      try {
        const ebayApiRes = await tryEbayOfficialApi(targetUrl);
        if (ebayApiRes && ebayApiRes.images.length > 0) {
          return finalizeResult(ebayApiRes, platform, targetUrl, startTime);
        }
      } catch (err) {
        fastError = err;
      }
    }

    if (platform.id === 'etsy') {
      try {
        const etsyApiRes = await tryEtsyOfficialApi(targetUrl);
        if (etsyApiRes && etsyApiRes.images.length > 0) {
          return finalizeResult(etsyApiRes, platform, targetUrl, startTime);
        }
      } catch (err) {
        fastError = err;
      }
    }

    if (platform.id === 'shopify') {
      try {
        const shopifyJson = await tryShopifyProductJson(targetUrl, includeDetails);
        if (shopifyJson && shopifyJson.images.length > 0) {
          return finalizeResult(shopifyJson, platform, targetUrl, startTime);
        }
      } catch {
        // fallback to HTML
      }
    }

    // 2. Standard HTTP fetch & platform parser
    try {
      const httpRes = await fetchHtml(targetUrl);
      finalUrl = httpRes.finalUrl || targetUrl;
      platform = detectPlatformFromHtml(finalUrl, httpRes.html);

      // If HTML revealed this is Shopify and we haven't tried JSON endpoint yet
      if (platform.id === 'shopify') {
        try {
          const shopifyJson = await tryShopifyProductJson(finalUrl, includeDetails);
          if (shopifyJson && shopifyJson.images.length > 0) {
            return finalizeResult(shopifyJson, platform, finalUrl, startTime);
          }
        } catch {
          // continue with HTML parser
        }
      }

      if (httpRes.ok || (httpRes.html && httpRes.html.length > 1500)) {
        fastResult = await runPlatformParser(platform, httpRes.html, finalUrl, {
          includeDetails,
        });
      } else {
        fastError = new Error(`页面访问返回状态码 HTTP ${httpRes.status}`);
      }
    } catch (err) {
      fastError = err;
    }

    // If fast mode or we already got good images, return immediately
    const sparseOnDynamicPlatform =
      ['aliexpress', 'temu', 'amazon', 'etsy', 'generic'].includes(platform.id) &&
      (!fastResult || fastResult.images.length <= 2);

    if (mode === 'fast' || (fastResult && fastResult.images.length > 0 && !sparseOnDynamicPlatform)) {
      if (fastResult && fastResult.images.length > 0) {
        return finalizeResult(fastResult, platform, finalUrl, startTime);
      }
      if (mode === 'fast') {
        if (fastError) throw fastError;
        return finalizeResult(fastResult || { images: [] }, platform, finalUrl, startTime);
      }
    }
  }

  // 3. Headless browser mode (explicit or automatic fallback)
  if (mode === 'browser' || (mode === 'auto' && isBrowserAvailable())) {
    try {
      const browserRes = await fetchWithBrowser(targetUrl);
      finalUrl = browserRes.finalUrl || targetUrl;
      platform = detectPlatformFromHtml(finalUrl, browserRes.html);

      const browserParsed = await runPlatformParser(platform, browserRes.html, finalUrl, {
        includeDetails,
        runtimeData: browserRes.runtimeData,
      });

      if (browserParsed.images.length >= (fastResult?.images?.length || 0)) {
        return finalizeResult(browserParsed, platform, finalUrl, startTime);
      }
    } catch (browserErr) {
      if (fastResult && fastResult.images.length > 0) {
        return finalizeResult(fastResult, platform, finalUrl, startTime);
      }
      throw new Error(browserErr.message || fastError?.message || '页面采集失败');
    }
  }

  if (fastResult) {
    return finalizeResult(fastResult, platform, finalUrl, startTime);
  }
  throw fastError || new Error('未能从该页面提取到产品图片，请确认链接可公开访问或切换浏览器渲染模式重试');
}

async function scrapeBatch(urls, options = {}) {
  const uniqueUrls = Array.from(
    new Set(
      (urls || [])
        .map((u) => String(u || '').trim())
        .filter(Boolean)
    )
  ).slice(0, 20);

  const results = new Array(uniqueUrls.length);
  const concurrency = options.mode === 'browser' ? 2 : 4;
  let cursor = 0;

  async function worker() {
    while (cursor < uniqueUrls.length) {
      const index = cursor++;
      const url = uniqueUrls[index];
      try {
        const data = await scrapeProduct(url, options);
        results[index] = { ok: true, inputUrl: url, data };
      } catch (err) {
        results[index] = {
          ok: false,
          inputUrl: url,
          error: err.message || '采集失败',
        };
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, uniqueUrls.length) }, worker));
  return results;
}

async function parseImportedHtml(rawContent, optionalUrl = '', options = {}) {
  const startTime = Date.now();
  const includeDetails = options.includeDetails !== false;
  const content = String(rawContent || '').trim();
  if (!content) {
    throw new Error('请拖入保存的 .html 网页文件，或粘贴网页源码 / 图片链接');
  }

  const looksLikeHtml = /<(?:!doctype|html|head|body|meta|script|div|img|link)\b/i.test(content);

  // Mode A: Raw image URL list
  if (!looksLikeHtml) {
    const urlMatches = content.match(/https?:\/\/[^\s"'<>]+/gi) || [];
    const basePlatform = optionalUrl
      ? detectPlatformFromUrl(optionalUrl)
      : { id: 'generic', name: 'Store', zhName: '网页导入', color: '#3B82F6' };
    const images = dedupeImages(
      urlMatches
        .map((u) => normalizeUrl(u))
        .filter(Boolean)
        .map((url) => ({ url, category: 'main' })),
      basePlatform.id
    );
    if (images.length === 0) {
      throw new Error('未能从内容中识别到有效的网页源码或图片链接');
    }
    return finalizeResult(
      {
        title: '导入的产品图片',
        images,
        method: 'html-import',
      },
      basePlatform,
      optionalUrl || images[0].url,
      startTime
    );
  }

  // Mode B: Full HTML file (Ctrl+S) or pasted source (Ctrl+U)
  const $ = cheerio.load(content);
  let inferredUrl = String(optionalUrl || '').trim();
  if (!inferredUrl) {
    // Detect Chrome's `<!-- saved from url=(0088)https://... -->` header first
    const savedFromMatch = content.slice(0, 2000).match(/<!--\s*saved from url=\(\d+\)(https?:\/\/[^\s>]+)\s*-->/i);
    inferredUrl =
      (savedFromMatch && savedFromMatch[1]) ||
      $('link[rel="canonical"]').attr('href') ||
      $('meta[property="og:url"]').attr('content') ||
      '';
  }
  if (inferredUrl && !/^https?:\/\//i.test(inferredUrl)) {
    inferredUrl = 'https://' + inferredUrl;
  }
  const safeBaseUrl = inferredUrl && isSafeHttpUrl(inferredUrl) ? inferredUrl : 'https://example.com/';
  const platform = detectPlatformFromHtml(safeBaseUrl, content);

  const parsed = await runPlatformParser(platform, content, safeBaseUrl, { includeDetails, fromSource: true });
  parsed.method = 'html-import';
  return finalizeResult(parsed, platform, safeBaseUrl, startTime);
}

module.exports = {
  scrapeProduct,
  scrapeBatch,
  scrapeShopifyStore,
  parseImportedHtml,
};


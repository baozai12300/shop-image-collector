const fs = require('fs');
const { isSafeHttpUrl } = require('./imageUtils');
const { DEFAULT_USER_AGENT, getProxyUrl } = require('./httpFetcher');

let puppeteer = null;
try {
  puppeteer = require('puppeteer-core');
} catch {
  puppeteer = null;
}

function findBrowserExecutable() {
  const envPath = process.env.CHROME_PATH || process.env.PUPPETEER_EXECUTABLE_PATH;
  if (envPath && fs.existsSync(envPath)) return envPath;

  const candidates =
    process.platform === 'win32'
      ? [
          `${process.env.ProgramFiles}\\Google\\Chrome\\Application\\chrome.exe`,
          `${process.env['ProgramFiles(x86)']}\\Google\\Chrome\\Application\\chrome.exe`,
          `${process.env.LocalAppData}\\Google\\Chrome\\Application\\chrome.exe`,
          `${process.env.ProgramFiles}\\Microsoft\\Edge\\Application\\msedge.exe`,
          `${process.env['ProgramFiles(x86)']}\\Microsoft\\Edge\\Application\\msedge.exe`,
        ]
      : process.platform === 'darwin'
      ? [
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
        ]
      : [
          '/usr/bin/google-chrome',
          '/usr/bin/chromium',
          '/usr/bin/chromium-browser',
          '/usr/bin/microsoft-edge',
        ];

  return candidates.find((p) => p && fs.existsSync(p)) || null;
}

function isNavigationDestroyError(err) {
  const msg = String(err?.message || '').toLowerCase();
  return (
    msg.includes('execution context was destroyed') ||
    msg.includes('cannot find context') ||
    msg.includes('navigating') ||
    msg.includes('frame was detached')
  );
}

async function runWithNavRetry(page, action, retries = 3) {
  let lastErr;
  for (let i = 0; i < retries; i++) {
    try {
      return await action();
    } catch (err) {
      lastErr = err;
      if (!isNavigationDestroyError(err) || i === retries - 1) {
        throw err;
      }
      // Page executed a client-side redirect; wait for the new document to settle before retrying
      await page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 6000 }).catch(() => {});
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  throw lastErr;
}

function isBrowserAvailable() {
  return Boolean(puppeteer && findBrowserExecutable());
}

async function fetchWithBrowser(urlStr, options = {}) {
  if (!isSafeHttpUrl(urlStr)) {
    throw new Error('不支持或不允许访问该链接地址');
  }

  if (!puppeteer) {
    throw new Error('未安装 puppeteer-core，无法启用浏览器渲染模式');
  }

  const executablePath = findBrowserExecutable();
  if (!executablePath) {
    throw new Error('未检测到本地 Chrome 或 Edge 浏览器，请改用智能/极速模式或安装 Chrome');
  }

  const timeoutMs = options.timeoutMs || 28000;
  const proxyUrl = getProxyUrl();
  let browser;
  try {
    const launchArgs = [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--window-size=1440,960',
      '--lang=en-US',
    ];
    if (proxyUrl) {
      launchArgs.push(`--proxy-server=${proxyUrl}`);
    }
    browser = await puppeteer.launch({
      executablePath,
      headless: 'new',
      args: launchArgs,
    });

    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 960 });
    await page.setUserAgent(DEFAULT_USER_AGENT);
    await page.setExtraHTTPHeaders({
      'Accept-Language': 'en-US,en;q=0.9,zh-CN;q=0.8',
    });

    // Skip heavy video/audio/fonts to keep rendering snappy
    await page.setRequestInterception(true);
    page.on('request', (req) => {
      const resourceType = req.resourceType();
      if (resourceType === 'media' || resourceType === 'font') {
        req.abort().catch(() => {});
      } else {
        req.continue().catch(() => {});
      }
    });

    await page.goto(urlStr, {
      waitUntil: 'domcontentloaded',
      timeout: timeoutMs,
    });

    // Give SPA hydration / client-side redirects a brief window to settle
    await new Promise((r) => setTimeout(r, 2200));

    // Scroll once to trigger lazy-loaded product/detail images (safe against mid-scroll redirects)
    await runWithNavRetry(page, () =>
      page.evaluate(() => {
        if (document.body) {
          window.scrollTo(0, Math.min(document.body.scrollHeight, 1800));
        }
      })
    ).catch(() => {});
    await new Promise((r) => setTimeout(r, 1200));

    const html = await runWithNavRetry(page, () => page.content());
    const finalUrl = page.url();

    const runtimeData = await runWithNavRetry(page, () =>
      page.evaluate(() => {
      const NOISE_SELECTOR = [
        'header',
        'nav',
        'footer',
        '[class*="header--"]',
        '[class*="footer--"]',
        '[class*="site-footer"]',
        '[class*="category"]',
        '[class*="shipping"]',
        '[class*="delivery"]',
        '[class*="commitment"]',
        '[class*="guarantee"]',
        '[class*="service--"]',
        '[class*="recommend"]',
        '[class*="related"]',
        '[class*="may-like"]',
        '[class*="more-to-love"]',
        '[class*="feedback"]',
        '[class*="review"]',
        '[class*="license"]',
        '[class*="choice-"]',
        '[class*="pdp-comp-store"]',
        '[data-pl="product-card"]',
      ].join(', ');

      const GALLERY_SELECTOR = [
        '[class*="slider--img"]',
        '[class*="slider--item"]',
        '[class*="image-view"]',
        '[class*="magnifier"]',
        '[class*="gallery"]',
        '[class*="product-media"]',
        '[class*="pdp-info-left"]',
      ].join(', ');

      const SKU_SELECTOR = [
        '[class*="sku-item"]',
        '[class*="sku--"]',
        '[class*="sku-property"]',
      ].join(', ');

      const DESC_SELECTOR = [
        '#product-description',
        '[id*="description"]',
        '[class*="detail-desc"]',
        '[class*="description--origin"]',
        '[id*="aplus"]',
        '[class*="aplus"]',
        '[class*="product-detail"]',
      ].join(', ');

      const imgs = Array.from(document.querySelectorAll('img')).map((img) => ({
        src: img.currentSrc || img.src || img.getAttribute('data-src') || '',
        alt: img.alt || '',
        width: img.naturalWidth || img.width || 0,
        height: img.naturalHeight || img.height || 0,
        inNoise: Boolean(img.closest(NOISE_SELECTOR)),
        inGallery: Boolean(img.closest(GALLERY_SELECTOR)),
        inSku: Boolean(img.closest(SKU_SELECTOR)),
        inDescription: Boolean(img.closest(DESC_SELECTOR)),
      }));

      let aliRunParams = null;
      try {
        if (window.runParams && window.runParams.data) {
          aliRunParams = JSON.parse(JSON.stringify(window.runParams.data));
        } else if (window._d_c_ && window._d_c_.DCData) {
          aliRunParams = JSON.parse(JSON.stringify(window._d_c_.DCData));
        }
      } catch {
        aliRunParams = null;
      }

      let temuRawData = null;
      try {
        const initObj = window.rawData?.store?.initDataObj || window.rawData?.initDataObj;
        if (initObj && (initObj.goods || initObj.sku || initObj.skc)) {
          temuRawData = JSON.parse(
            JSON.stringify({
              goods: initObj.goods || null,
              sku: initObj.sku || null,
              skc: initObj.skc || null,
              mall: initObj.mall || null,
            })
          );
        }
      } catch {
        temuRawData = null;
      }

      return {
        title: document.title || '',
        imgs,
        aliRunParams,
        temuRawData,
      };
    })
    );

    return {
      ok: true,
      finalUrl,
      html,
      runtimeData,
    };
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
  }
}

module.exports = {
  findBrowserExecutable,
  isBrowserAvailable,
  fetchWithBrowser,
};


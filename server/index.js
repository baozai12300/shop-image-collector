require('./config');
const path = require('path');
const express = require('express');
const archiver = require('archiver');
const { scrapeProduct, scrapeBatch, scrapeShopifyStore, parseImportedHtml } = require('./scrapers');
const { fetchImageBuffer, getProxyUrl } = require('./scrapers/httpFetcher');
const { getExtensionFromUrlOrMime, isSafeHttpUrl } = require('./scrapers/imageUtils');
const { isBrowserAvailable, findBrowserExecutable } = require('./scrapers/browserFetcher');
const { isEbayApiConfigured } = require('./scrapers/parsers/ebayApi');
const { isEtsyApiConfigured } = require('./scrapers/parsers/etsyApi');

const app = express();
const PORT = Number(process.env.PORT) || 3456;

app.use(express.json({ limit: '25mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    browserAvailable: isBrowserAvailable(),
    browserName: findBrowserExecutable() ? path.basename(findBrowserExecutable()) : null,
    ebayApiReady: isEbayApiConfigured(),
    etsyApiReady: isEtsyApiConfigured(),
  });
});

app.post('/api/parse-html', async (req, res) => {
  try {
    const { html, url = '', includeDetails = true } = req.body || {};
    const result = await parseImportedHtml(html, url, { includeDetails });
    res.json({ ok: true, data: result });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err.message || '网页导入解析失败',
    });
  }
});

app.post('/api/scrape', async (req, res) => {
  try {
    const { url, mode = 'auto', includeDetails = true } = req.body || {};
    const result = await scrapeProduct(url, { mode, includeDetails });
    res.json({ ok: true, data: result });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err.message || '采集失败，请检查链接是否有效',
    });
  }
});

app.post('/api/scrape-batch', async (req, res) => {
  try {
    const { urls, mode = 'auto', includeDetails = true } = req.body || {};
    if (!Array.isArray(urls) || urls.length === 0) {
      return res.status(400).json({ ok: false, error: '请至少输入一个商品链接' });
    }
    const results = await scrapeBatch(urls, { mode, includeDetails });
    res.json({ ok: true, results });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err.message || '批量采集失败',
    });
  }
});

app.post('/api/scrape-store', async (req, res) => {
  try {
    const { url, limit = 30 } = req.body || {};
    const result = await scrapeShopifyStore(url, limit);
    res.json({ ok: true, data: result });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err.message || '整店采集失败',
    });
  }
});

app.get('/api/proxy-image', async (req, res) => {
  const target = req.query.url;
  const referer = req.query.referer || '';
  if (!target || typeof target !== 'string' || !isSafeHttpUrl(target)) {
    return res.status(400).send('Invalid image URL');
  }

  try {
    const { buffer, contentType } = await fetchImageBuffer(target, referer || undefined);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(buffer);
  } catch (err) {
    res.status(502).send(err.message || 'Failed to load image');
  }
});

function sanitizeFileName(name, fallback = 'product_images') {
  const cleaned = String(name || '')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, ' ')
    .replace(/\s+/g, '_')
    .trim()
    .slice(0, 60);
  return cleaned || fallback;
}

app.post('/api/download-zip', async (req, res) => {
  const { title = 'product_images', images = [], referer = '' } = req.body || {};
  if (!Array.isArray(images) || images.length === 0) {
    return res.status(400).json({ ok: false, error: '请选择至少一张图片' });
  }

  const safeTitle = sanitizeFileName(title, 'product_images');
  const encodedFileName = encodeURIComponent(`${safeTitle}.zip`);

  res.setHeader('Content-Type', 'application/zip');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="product_images.zip"; filename*=UTF-8''${encodedFileName}`
  );

  const archive = archiver('zip', { zlib: { level: 6 } });
  archive.on('error', (err) => {
    if (!res.headersSent) {
      res.status(500).json({ ok: false, error: err.message });
    } else {
      res.end();
    }
  });
  archive.pipe(res);

  const concurrency = 5;
  let cursor = 0;
  const limited = images.slice(0, 200);
  const downloaded = new Array(limited.length);

  async function worker() {
    while (cursor < limited.length) {
      const idx = cursor++;
      const item = limited[idx];
      const url = typeof item === 'string' ? item : item?.url;
      if (!url || !isSafeHttpUrl(url)) continue;

      try {
        const { buffer, contentType } = await fetchImageBuffer(url, referer || undefined);
        const ext = getExtensionFromUrlOrMime(url, contentType);
        const cat = typeof item === 'object' && item.category ? item.category : 'img';
        const variantPart =
          typeof item === 'object' && item.variant
            ? '_' + sanitizeFileName(item.variant, '').slice(0, 20)
            : '';
        const pad = String(idx + 1).padStart(2, '0');
        downloaded[idx] = {
          name: `${pad}_${cat}${variantPart}.${ext}`,
          buffer,
        };
      } catch {
        // skip failed individual images so the zip still succeeds
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, limited.length) }, worker));

  for (const file of downloaded) {
    if (file && file.buffer) {
      archive.append(file.buffer, { name: file.name });
    }
  }

  await archive.finalize();
});

app.listen(PORT, () => {
  console.log(`\n🚀 店铺产品图采集工具已启动: http://localhost:${PORT}`);
  console.log(
    `🧭 本地浏览器渲染引擎: ${
      isBrowserAvailable() ? `已就绪 (${findBrowserExecutable()})` : '未检测到 Chrome/Edge，将使用极速 HTTP 模式'
    }`
  );
  console.log(
    `🔑 官方服务端 API 状态: eBay=${isEbayApiConfigured() ? '已配置' : '未配置(.env)'} | Etsy=${
      isEtsyApiConfigured() ? '已配置' : '未配置(.env)'
    }\n`
  );
});


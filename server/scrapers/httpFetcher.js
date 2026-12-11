const { execFileSync } = require('child_process');
const { isSafeHttpUrl } = require('./imageUtils');

let ProxyAgent = null;
try {
  ({ ProxyAgent } = require('undici'));
} catch {
  ProxyAgent = null;
}

const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function detectWindowsSystemProxy() {
  if (process.platform !== 'win32') return '';
  try {
    const out = execFileSync(
      'reg',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
      { encoding: 'utf8', timeout: 2000, windowsHide: true }
    );
    const enabledMatch = out.match(/ProxyEnable\s+REG_DWORD\s+0x([0-9a-f]+)/i);
    if (!enabledMatch || parseInt(enabledMatch[1], 16) !== 1) return '';
    const serverMatch = out.match(/ProxyServer\s+REG_SZ\s+(.+)/i);
    if (!serverMatch) return '';
    let raw = serverMatch[1].trim();
    if (!raw) return '';
    // Handle multi-protocol format like "http=127.0.0.1:7890;https=127.0.0.1:7890"
    if (raw.includes('=')) {
      const httpsPart = raw.split(';').find((p) => p.toLowerCase().startsWith('https='));
      const httpPart = raw.split(';').find((p) => p.toLowerCase().startsWith('http='));
      const chosen = httpsPart || httpPart || '';
      raw = chosen.split('=')[1] || '';
    }
    raw = raw.trim();
    if (!raw) return '';
    return /^https?:\/\//i.test(raw) ? raw : `http://${raw}`;
  } catch {
    return '';
  }
}

let runtimeProxyUrl =
  process.env.HTTPS_PROXY ||
  process.env.HTTP_PROXY ||
  detectWindowsSystemProxy() ||
  '';
let cachedDispatcher = null;
let cachedProxyUrl = '';

function setProxyUrl(url) {
  const cleaned = String(url || '').trim();
  if (cleaned && !/^https?:\/\/.+|^socks5?:\/\/.+/i.test(cleaned)) {
    throw new Error('代理地址格式无效，例如 http://127.0.0.1:7890');
  }
  runtimeProxyUrl = cleaned;
  cachedDispatcher = null;
  cachedProxyUrl = '';
}

function getProxyUrl() {
  return runtimeProxyUrl;
}

function getDispatcher() {
  if (!runtimeProxyUrl || !ProxyAgent) return undefined;
  if (!/^https?:\/\//i.test(runtimeProxyUrl)) return undefined;
  if (cachedDispatcher && cachedProxyUrl === runtimeProxyUrl) {
    return cachedDispatcher;
  }
  try {
    cachedDispatcher = new ProxyAgent(runtimeProxyUrl);
    cachedProxyUrl = runtimeProxyUrl;
    return cachedDispatcher;
  } catch {
    return undefined;
  }
}

function buildHeaders(urlStr, extra = {}) {
  let origin = '';
  try {
    origin = new URL(urlStr).origin;
  } catch {
    origin = '';
  }

  return {
    'User-Agent': DEFAULT_USER_AGENT,
    Accept:
      'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9,zh-CN;q=0.8,zh;q=0.7',
    'Cache-Control': 'no-cache',
    Pragma: 'no-cache',
    'Upgrade-Insecure-Requests': '1',
    ...(origin ? { Referer: origin + '/' } : {}),
    ...extra,
  };
}

async function fetchHtml(urlStr, options = {}) {
  if (!isSafeHttpUrl(urlStr)) {
    throw new Error('不支持或不允许访问该链接地址');
  }

  const timeoutMs = options.timeoutMs || 10000;
  const dispatcher = getDispatcher();
  const response = await fetch(urlStr, {
    method: 'GET',
    redirect: 'follow',
    headers: buildHeaders(urlStr, options.headers || {}),
    signal: AbortSignal.timeout(timeoutMs),
    ...(dispatcher ? { dispatcher } : {}),
  });

  const finalUrl = response.url || urlStr;
  if (!isSafeHttpUrl(finalUrl)) {
    throw new Error('跳转后的链接地址不被允许');
  }

  const contentType = response.headers.get('content-type') || '';
  const html = await response.text();

  return {
    ok: response.ok,
    status: response.status,
    finalUrl,
    contentType,
    html,
  };
}

async function fetchJson(urlStr, options = {}) {
  if (!isSafeHttpUrl(urlStr)) {
    throw new Error('不支持或不允许访问该链接地址');
  }

  const timeoutMs = options.timeoutMs || 10000;
  const dispatcher = getDispatcher();
  const response = await fetch(urlStr, {
    method: 'GET',
    redirect: 'follow',
    headers: buildHeaders(urlStr, {
      Accept: 'application/json, text/plain, */*',
      ...(options.headers || {}),
    }),
    signal: AbortSignal.timeout(timeoutMs),
    ...(dispatcher ? { dispatcher } : {}),
  });

  if (!response.ok) {
    return { ok: false, status: response.status, data: null };
  }

  try {
    const data = await response.json();
    return { ok: true, status: response.status, data, finalUrl: response.url || urlStr };
  } catch {
    return { ok: false, status: response.status, data: null };
  }
}

function inferImageReferer(imageUrl, explicitReferer) {
  if (explicitReferer) return explicitReferer;
  try {
    const host = new URL(imageUrl).hostname.toLowerCase();
    if (host.includes('alicdn.com')) return 'https://www.aliexpress.com/';
    if (host.includes('kwcdn.com')) return 'https://www.temu.com/';
    if (host.includes('media-amazon.com') || host.includes('images-amazon.com')) {
      return 'https://www.amazon.com/';
    }
    if (host.includes('etsystatic.com')) return 'https://www.etsy.com/';
    if (host.includes('ebayimg.com')) return 'https://www.ebay.com/';
    return new URL(imageUrl).origin + '/';
  } catch {
    return undefined;
  }
}

async function fetchImageBuffer(imageUrl, explicitReferer) {
  if (!isSafeHttpUrl(imageUrl)) {
    throw new Error('图片地址不合法');
  }

  const referer = inferImageReferer(imageUrl, explicitReferer);
  const dispatcher = getDispatcher();
  const response = await fetch(imageUrl, {
    method: 'GET',
    redirect: 'follow',
    headers: {
      'User-Agent': DEFAULT_USER_AGENT,
      Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      ...(referer ? { Referer: referer } : {}),
    },
    signal: AbortSignal.timeout(15000),
    ...(dispatcher ? { dispatcher } : {}),
  });

  if (!response.ok) {
    throw new Error(`图片获取失败 (HTTP ${response.status})`);
  }

  const contentType = response.headers.get('content-type') || 'image/jpeg';
  const arrayBuffer = await response.arrayBuffer();
  return {
    buffer: Buffer.from(arrayBuffer),
    contentType,
  };
}

module.exports = {
  DEFAULT_USER_AGENT,
  setProxyUrl,
  getProxyUrl,
  getDispatcher,
  fetchHtml,
  fetchJson,
  fetchImageBuffer,
};


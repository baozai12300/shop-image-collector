const fs = require('fs');
const path = require('path');

function loadEnvFile() {
  const envPath = path.join(__dirname, '..', '.env');
  if (!fs.existsSync(envPath)) return;
  try {
    const raw = fs.readFileSync(envPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx === -1) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (key && process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  } catch {
    // ignore malformed .env
  }
}

loadEnvFile();

function getApiConfig() {
  return {
    ebayClientId: (process.env.EBAY_CLIENT_ID || '').trim(),
    ebayClientSecret: (process.env.EBAY_CLIENT_SECRET || '').trim(),
    etsyApiKey: (process.env.ETSY_API_KEY || '').trim(),
    etsySharedSecret: (process.env.ETSY_SHARED_SECRET || '').trim(),
    scraperApiKey: (process.env.SCRAPER_API_KEY || '').trim(),
  };
}

module.exports = {
  loadEnvFile,
  getApiConfig,
};


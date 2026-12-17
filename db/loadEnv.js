const fs = require('fs');
const path = require('path');

/**
 * Zero-dependency .env loader.
 * Loads KEY=VALUE pairs from .env (or ENV_FILE) without overriding existing process.env vars.
 */
function loadEnvFile(customPath) {
  if (process.env.SKIP_DOTENV === '1') return;
  const envPath = customPath
    ? path.resolve(customPath)
    : (process.env.ENV_FILE ? path.resolve(process.env.ENV_FILE) : path.join(__dirname, '..', '.env'));

  if (!fs.existsSync(envPath)) return;

  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;

    const key = line.slice(0, eqIdx).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;

    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1);
    }

    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadEnvFile();

module.exports = { loadEnvFile };

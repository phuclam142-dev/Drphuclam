/**
 * Read-only full backup export for BS Lam website.
 *
 * Default: export Turso production using TURSO_DATABASE_URL/TURSO_AUTH_TOKEN
 * from the environment or .env. This script only runs SELECT/PRAGMA reads;
 * it never calls initDb(), so it does not run migrations or seed data.
 *
 * Local alternative:
 *   node scripts/pull-backup-from-turso.js --local-db path/to/blog.db
 *
 * Output is private JSON (users/password hashes, questions, comments and
 * media_files are included). Never commit it to the public repository.
 * Sessions and secret-looking settings are deliberately excluded.
 */
require('../db/loadEnv');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const FORMAT = 'bs-lam-backup';
const FORMAT_VERSION = 1;
const EXCLUDED_TABLES = new Set(['sessions', 'sqlite_sequence']);
const SENSITIVE_SETTING = /(^gdrive_|secret|token|password|passwd|api[_-]?key|refresh|private[_-]?key)/i;

function parseArgs(argv) {
  const out = { force: false, outDir: path.join(__dirname, '..', 'backups'), localDb: '' };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--force') out.force = true;
    else if (arg === '--out') out.outDir = path.resolve(argv[++i] || '');
    else if (arg === '--local-db') out.localDb = path.resolve(argv[++i] || '');
    else throw new Error(`Tham số không hỗ trợ: ${arg}`);
  }
  return out;
}

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

function sha256(textOrBuffer) {
  return crypto.createHash('sha256').update(textOrBuffer).digest('hex');
}

function quoteIdent(name) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`Tên bảng/cột không an toàn: ${name}`);
  return `"${name}"`;
}

function normalizeValue(value) {
  if (Buffer.isBuffer(value)) return { $blobBase64: value.toString('base64') };
  if (value instanceof Uint8Array) return { $blobBase64: Buffer.from(value).toString('base64') };
  return value === undefined ? null : value;
}

function filterSensitiveSettings(tables) {
  const excludedSettingKeys = [];
  if (tables.settings && Array.isArray(tables.settings.rows)) {
    tables.settings.rows = tables.settings.rows.filter(row => {
      const key = String(row.key || '');
      if (SENSITIVE_SETTING.test(key)) {
        excludedSettingKeys.push(key);
        return false;
      }
      return true;
    });
  }
  return excludedSettingKeys.sort();
}

async function readFromTurso() {
  const dbUrl = String(process.env.TURSO_DATABASE_URL || '').trim();
  const token = String(process.env.TURSO_AUTH_TOKEN || '').trim();
  if (!dbUrl || !token) {
    throw new Error('Thiếu TURSO_DATABASE_URL/TURSO_AUTH_TOKEN trong môi trường hoặc .env. Không dán token vào chat/GitHub.');
  }
  const endpoint = dbUrl.replace(/^libsql:\/\//i, 'https://').replace(/\/+$/, '') + '/v2/pipeline';

  async function query(sql) {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests: [{ type: 'execute', stmt: { sql } }, { type: 'close' }] })
    });
    if (!res.ok) throw new Error(`Turso HTTP ${res.status}`);
    const data = await res.json();
    const first = data.results && data.results[0];
    if (!first || first.type === 'error') {
      throw new Error(first && first.error ? first.error.message : 'Turso query error');
    }
    const result = first.response.result;
    const cols = (result.cols || []).map(c => c.name);
    return (result.rows || []).map(row => {
      const obj = {};
      cols.forEach((col, i) => {
        const cell = row[i];
        if (!cell || cell.type === 'null') obj[col] = null;
        else if (cell.type === 'integer' || cell.type === 'float') obj[col] = Number(cell.value);
        else if (cell.type === 'blob') obj[col] = { $blobBase64: cell.base64 };
        else obj[col] = cell.value;
      });
      return obj;
    });
  }

  return readWithQuery(query, 'turso-cloud');
}

async function readFromLocal(localDbPath) {
  if (!fs.existsSync(localDbPath)) throw new Error(`Không tìm thấy DB local: ${localDbPath}`);
  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(localDbPath));
  async function query(sql) {
    const stmt = db.prepare(sql);
    const rows = [];
    while (stmt.step()) {
      const row = stmt.getAsObject();
      for (const key of Object.keys(row)) row[key] = normalizeValue(row[key]);
      rows.push(row);
    }
    stmt.free();
    return rows;
  }
  try {
    return await readWithQuery(query, 'local-sqlite');
  } finally {
    db.close();
  }
}

async function readWithQuery(query, source) {
  const schema = await query(`
    SELECT type, name, tbl_name, sql FROM sqlite_master
    WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND tbl_name <> 'sessions'
    ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 WHEN 'trigger' THEN 2 ELSE 3 END, name
  `);
  const tableNames = schema.filter(x => x.type === 'table' && !EXCLUDED_TABLES.has(x.name)).map(x => x.name);
  const tables = {};
  for (const table of tableNames) {
    const columns = (await query(`PRAGMA table_info(${quoteIdent(table)})`)).map(c => c.name);
    const rows = await query(`SELECT * FROM ${quoteIdent(table)}`);
    rows.sort((a, b) => stableStringify(a).localeCompare(stableStringify(b)));
    tables[table] = { columns, rows };
  }
  const excludedSettingKeys = filterSensitiveSettings(tables);
  const counts = {};
  for (const [name, table] of Object.entries(tables)) counts[name] = table.rows.length;
  const mediaRows = tables.media_files ? tables.media_files.rows : [];
  const payload = { schema, tables };
  return {
    format: FORMAT,
    formatVersion: FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    source,
    manifest: {
      counts,
      tableCount: tableNames.length,
      totalRows: Object.values(counts).reduce((a, b) => a + b, 0),
      mediaFiles: mediaRows.length,
      mediaBytes: mediaRows.reduce((sum, r) => sum + (Number(r.size) || 0), 0),
      excludedTables: [...EXCLUDED_TABLES],
      excludedSettingKeys,
      payloadSha256: sha256(stableStringify(payload))
    },
    schema,
    tables
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const backup = args.localDb ? await readFromLocal(args.localDb) : await readFromTurso();
  fs.mkdirSync(args.outDir, { recursive: true });
  const stamp = backup.exportedAt.replace(/[:.]/g, '-');
  const file = path.join(args.outDir, `bs-lam-backup-${stamp}.json`);
  if (fs.existsSync(file) && !args.force) throw new Error(`File đã tồn tại, không ghi đè: ${file}`);
  const text = JSON.stringify(backup, null, 2) + '\n';
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, 0o600); } catch (_) { /* Windows may ignore mode */ }
  const digest = sha256(text);
  fs.writeFileSync(`${file}.sha256`, `${digest}  ${path.basename(file)}\n`, { mode: 0o600 });
  console.log(JSON.stringify({
    ok: true,
    file,
    bytes: Buffer.byteLength(text),
    sha256: digest,
    payloadSha256: backup.manifest.payloadSha256,
    counts: backup.manifest.counts,
    mediaFiles: backup.manifest.mediaFiles,
    mediaBytes: backup.manifest.mediaBytes
  }, null, 2));
}

main().catch(err => {
  console.error('BACKUP_FAILED:', err.message);
  process.exit(1);
});

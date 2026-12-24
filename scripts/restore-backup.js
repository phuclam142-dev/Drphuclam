/**
 * Restore a bs-lam-backup JSON file into a separate local SQLite file.
 * This script never connects to Turso and never overwrites production.
 *
 * Usage:
 *   node scripts/restore-backup.js backups/bs-lam-backup-....json --verify-only
 *   node scripts/restore-backup.js backups/bs-lam-backup-....json --out backups/restore-test.db
 * Add --force only to replace the explicit local --out file.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

function parseArgs(argv) {
  const out = { input: '', out: '', force: false, verifyOnly: false, allowLocalDbPath: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--out') out.out = path.resolve(argv[++i] || '');
    else if (arg === '--force') out.force = true;
    else if (arg === '--verify-only') out.verifyOnly = true;
    else if (arg === '--i-understand-overwrite-local-db') out.allowLocalDbPath = true;
    else if (!out.input) out.input = path.resolve(arg);
    else throw new Error(`Tham số không hỗ trợ: ${arg}`);
  }
  if (!out.input) throw new Error('Thiếu file backup JSON.');
  if (!out.verifyOnly && !out.out) throw new Error('Thiếu --out cho file SQLite khôi phục.');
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

function decodeValue(value) {
  if (value && typeof value === 'object' && typeof value.$blobBase64 === 'string') {
    return Buffer.from(value.$blobBase64, 'base64');
  }
  return value === undefined ? null : value;
}

function verifyBackup(backup, fileText) {
  if (!backup || backup.format !== 'bs-lam-backup' || backup.formatVersion !== 1) {
    throw new Error('Định dạng backup không được hỗ trợ.');
  }
  if (!Array.isArray(backup.schema) || !backup.tables || typeof backup.tables !== 'object') {
    throw new Error('Backup thiếu schema/tables.');
  }
  const payloadSha256 = sha256(stableStringify({ schema: backup.schema, tables: backup.tables }));
  if (!backup.manifest || backup.manifest.payloadSha256 !== payloadSha256) {
    throw new Error('Checksum payload không khớp; không khôi phục file này.');
  }
  const counts = {};
  for (const [name, table] of Object.entries(backup.tables)) {
    if (!table || !Array.isArray(table.columns) || !Array.isArray(table.rows)) {
      throw new Error(`Bảng ${name} trong backup không hợp lệ.`);
    }
    counts[name] = table.rows.length;
    if (backup.manifest.counts && backup.manifest.counts[name] !== counts[name]) {
      throw new Error(`Số bản ghi bảng ${name} không khớp manifest.`);
    }
  }
  return { fileSha256: sha256(fileText), payloadSha256, counts };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const text = fs.readFileSync(args.input, 'utf8');
  const backup = JSON.parse(text);
  const verified = verifyBackup(backup, text);
  if (args.verifyOnly) {
    console.log(JSON.stringify({ ok: true, verifyOnly: true, ...verified }, null, 2));
    return;
  }

  const normalizedOut = args.out.replace(/\\/g, '/');
  if (normalizedOut.endsWith('/db/blog.db') && !args.allowLocalDbPath) {
    throw new Error('Từ chối ghi vào db/blog.db. Hãy khôi phục vào file staging riêng trước.');
  }
  if (fs.existsSync(args.out) && !args.force) {
    throw new Error(`File đích đã tồn tại, không ghi đè: ${args.out}`);
  }

  const SQL = await initSqlJs();
  const db = new SQL.Database();
  try {
    db.exec('PRAGMA foreign_keys = OFF; BEGIN TRANSACTION;');
    for (const item of backup.schema.filter(x => x.type === 'table')) db.exec(item.sql);
    for (const [tableName, table] of Object.entries(backup.tables)) {
      if (!table.rows.length) continue;
      const cols = table.columns.map(quoteIdent).join(', ');
      const marks = table.columns.map(() => '?').join(', ');
      const stmt = db.prepare(`INSERT INTO ${quoteIdent(tableName)} (${cols}) VALUES (${marks})`);
      try {
        for (const row of table.rows) stmt.run(table.columns.map(col => decodeValue(row[col])));
      } finally {
        stmt.free();
      }
    }
    for (const item of backup.schema.filter(x => x.type !== 'table')) db.exec(item.sql);
    db.exec('COMMIT; PRAGMA foreign_keys = ON;');

    const integrity = db.exec('PRAGMA integrity_check;')[0].values[0][0];
    const fkRows = db.exec('PRAGMA foreign_key_check;');
    const fkViolations = fkRows.length ? fkRows[0].values.length : 0;
    if (integrity !== 'ok') throw new Error(`integrity_check thất bại: ${integrity}`);
    if (fkViolations) throw new Error(`foreign_key_check có ${fkViolations} vi phạm.`);

    const restoredCounts = {};
    for (const tableName of Object.keys(backup.tables)) {
      const result = db.exec(`SELECT COUNT(*) FROM ${quoteIdent(tableName)};`);
      restoredCounts[tableName] = result[0].values[0][0];
      if (restoredCounts[tableName] !== verified.counts[tableName]) {
        throw new Error(`Số bản ghi khôi phục bảng ${tableName} không khớp.`);
      }
    }

    fs.mkdirSync(path.dirname(args.out), { recursive: true });
    const tmp = `${args.out}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, Buffer.from(db.export()), { mode: 0o600 });
    fs.renameSync(tmp, args.out);
    try { fs.chmodSync(args.out, 0o600); } catch (_) { /* Windows may ignore mode */ }
    const bytes = fs.statSync(args.out).size;
    console.log(JSON.stringify({
      ok: true,
      out: args.out,
      bytes,
      sha256: sha256(fs.readFileSync(args.out)),
      integrity,
      foreignKeyViolations: fkViolations,
      counts: restoredCounts
    }, null, 2));
  } finally {
    db.close();
  }
}

main().catch(err => {
  console.error('RESTORE_FAILED:', err.message);
  process.exit(1);
});

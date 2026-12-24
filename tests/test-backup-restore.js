const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const initSqlJs = require('sql.js');

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-lam-backup-test-'));
  const localDb = path.join(tmp, 'source.db');
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT UNIQUE, password TEXT);
    CREATE TABLE questions (id INTEGER PRIMARY KEY, sender_contact TEXT, question TEXT, draft_answer TEXT);
    CREATE TABLE media_files (path TEXT PRIMARY KEY, mime_type TEXT, original_name TEXT, size INTEGER, data_base64 TEXT);
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE sessions (sid TEXT PRIMARY KEY, sess TEXT, expires INTEGER);
    INSERT INTO users VALUES (1, 'admin', 'hash-mau');
    INSERT INTO questions VALUES (1, 'khach@example.com', 'Cau hoi mau', 'Nhap mau');
    INSERT INTO media_files VALUES ('/uploads/images/a.txt', 'text/plain', 'a.txt', 3, 'YWJj');
    INSERT INTO settings VALUES ('blog_name', 'BS Lam'), ('gdrive_refresh_token', 'khong-duoc-export');
    INSERT INTO sessions VALUES ('sid-mau', '{}', 1);
  `);
  fs.writeFileSync(localDb, Buffer.from(db.export()));
  db.close();

  const root = path.join(__dirname, '..');
  const backupOut = execFileSync(process.execPath, [
    path.join(root, 'scripts/pull-backup-from-turso.js'),
    '--local-db', localDb,
    '--out', tmp
  ], { encoding: 'utf8' });
  const backupInfo = JSON.parse(backupOut);
  const backup = JSON.parse(fs.readFileSync(backupInfo.file, 'utf8'));
  assert.strictEqual(backup.tables.users.rows.length, 1);
  assert.strictEqual(backup.tables.questions.rows[0].draft_answer, 'Nhap mau');
  assert.strictEqual(backup.tables.media_files.rows.length, 1);
  assert.strictEqual(backup.tables.sessions, undefined);
  assert.strictEqual(backup.tables.settings.rows.some(r => r.key === 'gdrive_refresh_token'), false);

  const restored = path.join(tmp, 'restore-test.db');
  const restoreOut = execFileSync(process.execPath, [
    path.join(root, 'scripts/restore-backup.js'),
    backupInfo.file,
    '--out', restored
  ], { encoding: 'utf8' });
  const restoreInfo = JSON.parse(restoreOut);
  assert.strictEqual(restoreInfo.integrity, 'ok');
  assert.strictEqual(restoreInfo.counts.questions, 1);
  assert.strictEqual(restoreInfo.counts.media_files, 1);
  console.log('BACKUP_RESTORE_TEST_OK');
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});

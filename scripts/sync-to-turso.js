/**
 * Sync local db/blog.db (users, categories, posts, documents, questions, settings)
 * to Turso Cloud SQLite so you keep your exact admin password and content.
 *
 * Usage:
 *   set TURSO_DATABASE_URL=libsql://...
 *   set TURSO_AUTH_TOKEN=...
 *   npm run sync-turso
 */
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const { initDb } = require('../db/database');

async function main() {
  const localDbPath = path.join(__dirname, '..', 'db', 'blog.db');
  if (!fs.existsSync(localDbPath)) {
    throw new Error('Không tìm thấy db/blog.db trên máy.');
  }
  if (!process.env.TURSO_DATABASE_URL || !process.env.TURSO_AUTH_TOKEN) {
    throw new Error('Vui lòng đặt biến môi trường TURSO_DATABASE_URL và TURSO_AUTH_TOKEN trước khi đồng bộ.');
  }

  const cloudDb = await initDb();
  if (!cloudDb.isCloud) {
    throw new Error('Không kết nối được chế độ Turso Cloud.');
  }

  const SQL = await initSqlJs();
  const local = new SQL.Database(fs.readFileSync(localDbPath));
  const readAll = (sql) => {
    const stmt = local.prepare(sql);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    stmt.free();
    return rows;
  };

  for (const u of readAll('SELECT * FROM users')) {
    await cloudDb.prepare(`
      INSERT OR REPLACE INTO users (id, username, password, display_name, bio, avatar, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(u.id, u.username, u.password, u.display_name, u.bio || '', u.avatar || '', u.created_at);
  }

  for (const c of readAll('SELECT * FROM categories')) {
    await cloudDb.prepare(`
      INSERT OR REPLACE INTO categories (id, name, slug, description, color, sort_order)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(c.id, c.name, c.slug, c.description || '', c.color || '#23818b', c.sort_order || 0);
  }

  for (const p of readAll('SELECT * FROM posts')) {
    await cloudDb.prepare(`
      INSERT OR REPLACE INTO posts (id, title, slug, content, excerpt, key_takeaways, medical_references, cover_image, category_id, status, is_pinned, view_count, author_id, reviewed_at, published_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      p.id, p.title, p.slug, p.content, p.excerpt || '', p.key_takeaways || '', p.medical_references || '',
      p.cover_image || '', p.category_id, p.status || 'draft', p.is_pinned || 0, p.view_count || 0,
      p.author_id, p.reviewed_at, p.published_at, p.created_at, p.updated_at
    );
  }

  for (const d of readAll('SELECT * FROM documents')) {
    await cloudDb.prepare(`
      INSERT OR REPLACE INTO documents (id, title, description, file_path, file_name, file_size, file_type, external_url, category, download_count, created_at, author_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      d.id, d.title, d.description || '', d.file_path || '', d.file_name || '',
      d.file_size || 0, d.file_type || '', d.external_url || '', d.category || 'general',
      d.download_count || 0, d.created_at, d.author_id
    );
  }

  for (const q of readAll('SELECT * FROM questions')) {
    await cloudDb.prepare(`
      INSERT OR REPLACE INTO questions (id, sender_name, sender_contact, specialty, question, answer, status, is_public, created_at, answered_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      q.id, q.sender_name, q.sender_contact || '', q.specialty || 'Nội khoa',
      q.question, q.answer || '', q.status || 'pending', q.is_public || 0, q.created_at, q.answered_at
    );
  }

  for (const s of readAll('SELECT * FROM settings')) {
    await cloudDb.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(s.key, s.value);
  }

  console.log('SYNC_TO_TURSO_COMPLETED');
}

main().catch(err => {
  console.error('SYNC_FAILED:', err.message);
  process.exit(1);
});

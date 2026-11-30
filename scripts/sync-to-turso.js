/**
 * Sync local db/blog.db (users, categories, posts, comments, documents, questions, settings, media_files)
 * and local files in public/uploads/{images,documents} to Turso Cloud SQLite
 * so you keep your exact admin password, articles, comments, and uploaded media.
 *
 * Usage:
 *   set TURSO_DATABASE_URL=libsql://...
 *   set TURSO_AUTH_TOKEN=...
 *   npm run sync-turso
 */
require('../db/loadEnv');
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const { initDb } = require('../db/database');

const MAX_MEDIA_BYTES = 4 * 1024 * 1024;
const MIME_BY_EXT = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.zip': 'application/zip'
};

async function main() {
  const localDbPath = process.env.DB_PATH
    ? path.resolve(process.env.DB_PATH)
    : path.join(__dirname, '..', 'db', 'blog.db');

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

  const users = readAll('SELECT * FROM users');
  for (const u of users) {
    await cloudDb.prepare(`
      INSERT OR REPLACE INTO users (id, username, password, display_name, bio, avatar, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(u.id, u.username, u.password, u.display_name, u.bio || '', u.avatar || '', u.created_at);
  }

  const categories = readAll('SELECT * FROM categories');
  for (const c of categories) {
    await cloudDb.prepare(`
      INSERT OR REPLACE INTO categories (id, name, slug, description, color, sort_order)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(c.id, c.name, c.slug, c.description || '', c.color || '#23818b', c.sort_order || 0);
  }

  const posts = readAll('SELECT * FROM posts');
  for (const p of posts) {
    await cloudDb.prepare(`
      INSERT OR REPLACE INTO posts (id, title, slug, content, excerpt, key_takeaways, medical_references, cover_image, category_id, status, is_pinned, view_count, author_id, reviewed_at, published_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      p.id, p.title, p.slug, p.content, p.excerpt || '', p.key_takeaways || '', p.medical_references || '',
      p.cover_image || '', p.category_id, p.status || 'draft', p.is_pinned || 0, p.view_count || 0,
      p.author_id, p.reviewed_at, p.published_at, p.created_at, p.updated_at
    );
  }

  const comments = readAll('SELECT * FROM comments');
  for (const cm of comments) {
    await cloudDb.prepare(`
      INSERT OR REPLACE INTO comments (id, post_id, author_name, author_email, content, status, is_author, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      cm.id, cm.post_id, cm.author_name, cm.author_email || '',
      cm.content, cm.status || 'pending', cm.is_author || 0, cm.created_at
    );
  }

  const documents = readAll('SELECT * FROM documents');
  for (const d of documents) {
    await cloudDb.prepare(`
      INSERT OR REPLACE INTO documents (id, title, description, file_path, file_name, file_size, file_type, external_url, category, download_count, created_at, author_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      d.id, d.title, d.description || '', d.file_path || '', d.file_name || '',
      d.file_size || 0, d.file_type || '', d.external_url || '', d.category || 'general',
      d.download_count || 0, d.created_at, d.author_id
    );
  }

  const questions = readAll('SELECT * FROM questions');
  for (const q of questions) {
    await cloudDb.prepare(`
      INSERT OR REPLACE INTO questions (id, sender_name, sender_contact, specialty, question, answer, status, is_public, created_at, answered_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      q.id, q.sender_name, q.sender_contact || '', q.specialty || 'Nội khoa',
      q.question, q.answer || '', q.status || 'pending', q.is_public || 0, q.created_at, q.answered_at
    );
  }

  const settings = readAll('SELECT * FROM settings');
  for (const s of settings) {
    await cloudDb.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(s.key, s.value);
  }

  let mediaCount = 0;
  const localMedia = readAll('SELECT * FROM media_files');
  for (const m of localMedia) {
    await cloudDb.prepare(`
      INSERT OR REPLACE INTO media_files (path, mime_type, original_name, size, data_base64, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(m.path, m.mime_type, m.original_name || '', m.size || 0, m.data_base64, m.created_at);
    mediaCount += 1;
  }

  // Also upload local files under public/uploads/{images,documents} (<= 4MB)
  const uploadRoot = path.join(__dirname, '..', 'public', 'uploads');
  for (const sub of ['images', 'documents']) {
    const dir = path.join(uploadRoot, sub);
    if (!fs.existsSync(dir)) continue;
    for (const fileName of fs.readdirSync(dir)) {
      if (fileName === '.gitkeep') continue;
      const fullPath = path.join(dir, fileName);
      const stat = fs.statSync(fullPath);
      if (!stat.isFile() || stat.size > MAX_MEDIA_BYTES) continue;

      const urlPath = `/uploads/${sub}/${fileName}`;
      const ext = path.extname(fileName).toLowerCase();
      const mimeType = MIME_BY_EXT[ext] || 'application/octet-stream';
      const dataBase64 = fs.readFileSync(fullPath).toString('base64');

      await cloudDb.prepare(`
        INSERT OR REPLACE INTO media_files (path, mime_type, original_name, size, data_base64)
        VALUES (?, ?, ?, ?, ?)
      `).run(urlPath, mimeType, fileName, stat.size, dataBase64);
      mediaCount += 1;
    }
  }

  console.log(
    `Đã đồng bộ Turso Cloud: ${users.length} tài khoản, ${categories.length} chuyên mục, ` +
    `${posts.length} bài viết, ${comments.length} bình luận, ${documents.length} tài liệu, ` +
    `${questions.length} hỏi đáp, ${settings.length} cài đặt, ${mediaCount} tệp đính kèm.`
  );
  console.log('SYNC_TO_TURSO_COMPLETED');
}

main().catch(err => {
  console.error('SYNC_FAILED:', err.message);
  process.exit(1);
});

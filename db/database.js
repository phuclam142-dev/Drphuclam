const initSqlJs = require('sql.js');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');

const DB_PATH = process.env.DB_PATH ? path.resolve(process.env.DB_PATH) : path.join(__dirname, 'blog.db');

function splitSqlStatements(sql) {
  const stmts = [];
  let cur = '';
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'" && !inDouble) {
      if (inSingle && sql[i + 1] === "'") {
        cur += "''";
        i++;
        continue;
      }
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
    } else if (ch === ';' && !inSingle && !inDouble) {
      if (cur.trim()) stmts.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) stmts.push(cur.trim());
  return stmts;
}

// Local sql.js adapter (async-compatible API)
class LocalSqlJsWrapper {
  constructor(sqlDb) {
    this._db = sqlDb;
    this.isCloud = false;
    this._saveTimer = null;
    this._dirty = false;
  }

  prepare(sql) {
    const self = this;
    const sanitize = (params) => params.map(p => (p === undefined ? null : p));
    return {
      async run(...params) {
        const clean = sanitize(params);
        if (clean.length > 0) {
          self._db.run(sql, clean);
        } else {
          self._db.run(sql);
        }
        self._scheduleSave();
        return { changes: self._db.getRowsModified() };
      },
      async get(...params) {
        const clean = sanitize(params);
        const stmt = self._db.prepare(sql);
        if (clean.length > 0) stmt.bind(clean);
        if (stmt.step()) {
          const row = stmt.getAsObject();
          stmt.free();
          return row;
        }
        stmt.free();
        return undefined;
      },
      async all(...params) {
        const clean = sanitize(params);
        const results = [];
        const stmt = self._db.prepare(sql);
        if (clean.length > 0) stmt.bind(clean);
        while (stmt.step()) {
          results.push(stmt.getAsObject());
        }
        stmt.free();
        return results;
      }
    };
  }

  async exec(sql) {
    this._db.exec(sql);
    this._scheduleSave();
  }

  async batch(statements) {
    const out = [];
    for (const s of statements) {
      out.push(await this.prepare(s.sql).all(...(s.args || [])));
    }
    return out;
  }

  async pragma(str) {
    try {
      this._db.exec(`PRAGMA ${str}`);
    } catch (e) { /* ignore */ }
  }

  _scheduleSave() {
    this._dirty = true;
    if (this._saveTimer) return;
    this._saveTimer = setTimeout(() => {
      this._saveTimer = null;
      this.flushSync();
    }, 150);
    if (this._saveTimer.unref) this._saveTimer.unref();
  }

  flushSync() {
    if (!this._dirty) return;
    if (this._saveTimer) {
      clearTimeout(this._saveTimer);
      this._saveTimer = null;
    }
    this._save();
    this._dirty = false;
  }

  _save() {
    const data = this._db.export();
    const buffer = Buffer.from(data);
    const tmpPath = DB_PATH + '.tmp';
    try {
      fs.writeFileSync(tmpPath, buffer);
      fs.renameSync(tmpPath, DB_PATH);
    } catch (e) {
      try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (_) { /* ignore */ }
      fs.writeFileSync(DB_PATH, buffer);
    }
  }
}

// Turso Cloud HTTP v2 pipeline adapter (0 native dependencies)
class TursoHttpWrapper {
  constructor(dbUrl, authToken) {
    this._endpoint = dbUrl.replace(/^libsql:\/\//i, 'https://').replace(/\/+$/, '') + '/v2/pipeline';
    this._token = authToken;
    this.isCloud = true;
  }

  _encodeArg(val) {
    if (val === null || val === undefined) return { type: 'null' };
    if (typeof val === 'number') {
      if (Number.isInteger(val)) return { type: 'integer', value: String(val) };
      return { type: 'float', value: val };
    }
    if (typeof val === 'boolean') return { type: 'integer', value: val ? '1' : '0' };
    if (Buffer.isBuffer(val)) return { type: 'blob', base64: val.toString('base64') };
    return { type: 'text', value: String(val) };
  }

  _decodeCell(cell) {
    if (!cell || cell.type === 'null') return null;
    if (cell.type === 'integer') return Number(cell.value);
    if (cell.type === 'float') return Number(cell.value);
    if (cell.type === 'blob') return Buffer.from(cell.base64, 'base64');
    return cell.value;
  }

  async _pipeline(statements) {
    const requests = statements.map(s => ({
      type: 'execute',
      stmt: s.args && s.args.length > 0
        ? { sql: s.sql, args: s.args.map(a => this._encodeArg(a)) }
        : { sql: s.sql }
    }));
    requests.push({ type: 'close' });

    const res = await fetch(this._endpoint, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${this._token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ requests })
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Turso HTTP ${res.status}: ${text}`);
    }

    const data = await res.json();
    const out = [];
    for (let i = 0; i < statements.length; i++) {
      const r = data.results[i];
      if (!r || r.type === 'error') {
        throw new Error(r && r.error ? r.error.message : 'Turso query error');
      }
      const result = r.response.result;
      const cols = (result.cols || []).map(c => c.name);
      const rows = (result.rows || []).map(rowArr => {
        const obj = {};
        cols.forEach((col, idx) => {
          obj[col] = this._decodeCell(rowArr[idx]);
        });
        return obj;
      });
      out.push({
        rows,
        changes: result.affected_row_count || 0
      });
    }
    return out;
  }

  prepare(sql) {
    const self = this;
    return {
      async run(...params) {
        const [res] = await self._pipeline([{ sql, args: params }]);
        return { changes: res.changes };
      },
      async get(...params) {
        const [res] = await self._pipeline([{ sql, args: params }]);
        return res.rows[0];
      },
      async all(...params) {
        const [res] = await self._pipeline([{ sql, args: params }]);
        return res.rows;
      }
    };
  }

  async exec(sql) {
    const stmts = splitSqlStatements(sql).map(s => ({ sql: s, args: [] }));
    if (stmts.length > 0) {
      await this._pipeline(stmts);
    }
  }

  async batch(statements) {
    if (!statements || statements.length === 0) return [];
    const results = await this._pipeline(
      statements.map(s => ({ sql: s.sql, args: s.args || [] }))
    );
    return results.map(r => r.rows);
  }

  async pragma() {
    // Managed by Turso server
  }
}

let wrapper;

async function initDb() {
  if (wrapper) return wrapper;

  const forceLocal = process.env.FORCE_LOCAL_DB === '1' || Boolean((process.env.DB_PATH || '').trim());
  const tursoUrl = forceLocal ? '' : (process.env.TURSO_DATABASE_URL || '').trim();
  const tursoToken = forceLocal ? '' : (process.env.TURSO_AUTH_TOKEN || '').trim();

  if (tursoUrl && tursoToken) {
    console.log('☁️  Connecting to Turso Cloud SQLite...');
    wrapper = new TursoHttpWrapper(tursoUrl, tursoToken);
  } else {
    const SQL = await initSqlJs();
    let sqlDb;
    if (fs.existsSync(DB_PATH)) {
      const fileBuffer = fs.readFileSync(DB_PATH);
      sqlDb = new SQL.Database(fileBuffer);
    } else {
      sqlDb = new SQL.Database();
    }
    wrapper = new LocalSqlJsWrapper(sqlDb);
    await wrapper.pragma('foreign_keys = ON');
  }

  await wrapper.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      display_name TEXT NOT NULL,
      bio TEXT DEFAULT '',
      avatar TEXT DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      slug TEXT UNIQUE NOT NULL,
      description TEXT DEFAULT '',
      color TEXT DEFAULT '#23818b',
      sort_order INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      slug TEXT UNIQUE NOT NULL,
      content TEXT NOT NULL,
      excerpt TEXT DEFAULT '',
      key_takeaways TEXT DEFAULT '',
      medical_references TEXT DEFAULT '',
      cover_image TEXT DEFAULT '',
      category_id INTEGER,
      status TEXT DEFAULT 'draft',
      is_pinned INTEGER DEFAULT 0,
      view_count INTEGER DEFAULT 0,
      author_id INTEGER NOT NULL,
      reviewed_at DATETIME,
      published_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL,
      FOREIGN KEY (author_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      post_id INTEGER NOT NULL,
      author_name TEXT NOT NULL,
      author_email TEXT DEFAULT '',
      content TEXT NOT NULL,
      status TEXT DEFAULT 'pending',
      is_author INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      file_path TEXT DEFAULT '',
      file_name TEXT DEFAULT '',
      file_size INTEGER DEFAULT 0,
      file_type TEXT DEFAULT '',
      external_url TEXT DEFAULT '',
      category TEXT DEFAULT 'general',
      download_count INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      author_id INTEGER NOT NULL,
      FOREIGN KEY (author_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sender_name TEXT NOT NULL,
      sender_contact TEXT DEFAULT '',
      specialty TEXT DEFAULT 'Nội khoa',
      question TEXT NOT NULL,
      answer TEXT DEFAULT '',
      status TEXT DEFAULT 'pending',
      is_public INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      answered_at DATETIME
    );

    CREATE TABLE IF NOT EXISTS media_files (
      path TEXT PRIMARY KEY,
      mime_type TEXT NOT NULL,
      original_name TEXT DEFAULT '',
      size INTEGER DEFAULT 0,
      data_base64 TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS sessions (
      sid TEXT PRIMARY KEY,
      sess TEXT NOT NULL,
      expires INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dermaspec_feedback (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      specialty TEXT NOT NULL DEFAULT 'da-lieu',
      confirmed_disease_id TEXT DEFAULT '',
      confirmed_disease_name TEXT NOT NULL,
      confirmation_basis TEXT DEFAULT '',
      app_top_id TEXT DEFAULT '',
      app_top_name TEXT DEFAULT '',
      ai_top_id TEXT DEFAULT '',
      ai_top_name TEXT DEFAULT '',
      body_sites_json TEXT DEFAULT '[]',
      primary_lesions_json TEXT DEFAULT '[]',
      secondary_lesions_json TEXT DEFAULT '[]',
      symptoms_json TEXT DEFAULT '[]',
      distribution_json TEXT DEFAULT '[]',
      pixel_vector_json TEXT DEFAULT 'null',
      clinical_pearl TEXT DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS book_translation_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_code TEXT UNIQUE NOT NULL,
      access_token TEXT NOT NULL,
      customer_name TEXT DEFAULT '',
      customer_contact TEXT DEFAULT '',
      original_filename TEXT NOT NULL,
      file_size INTEGER DEFAULT 0,
      page_count INTEGER NOT NULL,
      amount_vnd INTEGER NOT NULL,
      status TEXT DEFAULT 'pending_payment',
      progress_pct INTEGER DEFAULT 0,
      progress_stage TEXT DEFAULT '',
      source_path TEXT DEFAULT '',
      source_drive_id TEXT DEFAULT '',
      result_path TEXT DEFAULT '',
      result_drive_id TEXT DEFAULT '',
      result_filename TEXT DEFAULT '',
      payment_ref TEXT DEFAULT '',
      error_message TEXT DEFAULT '',
      worker_id TEXT DEFAULT '',
      paid_at DATETIME,
      started_at DATETIME,
      completed_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS app_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_code TEXT UNIQUE NOT NULL,
      unlock_key TEXT UNIQUE NOT NULL,
      app_slug TEXT NOT NULL,
      app_title TEXT NOT NULL,
      amount_vnd INTEGER NOT NULL,
      customer_contact TEXT DEFAULT '',
      status TEXT DEFAULT 'pending_payment',
      payment_ref TEXT DEFAULT '',
      paid_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS worker_heartbeats (
      worker_id TEXT PRIMARY KEY,
      hostname TEXT DEFAULT '',
      engine TEXT DEFAULT '',
      active_order_code TEXT DEFAULT '',
      last_seen_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS telegram_users (
      chat_id TEXT PRIMARY KEY,
      username TEXT DEFAULT '',
      first_name TEXT DEFAULT '',
      state TEXT DEFAULT '',
      state_meta TEXT DEFAULT '',
      last_seen_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const safeAlter = async (sql) => { try { await wrapper.exec(sql); } catch (e) { /* already exists */ } };
  await safeAlter("ALTER TABLE comments ADD COLUMN is_author INTEGER DEFAULT 0");
  await safeAlter("ALTER TABLE documents ADD COLUMN external_url TEXT DEFAULT ''");
  await safeAlter("ALTER TABLE posts ADD COLUMN key_takeaways TEXT DEFAULT ''");
  await safeAlter("ALTER TABLE posts ADD COLUMN medical_references TEXT DEFAULT ''");
  await safeAlter("ALTER TABLE posts ADD COLUMN reviewed_at DATETIME");
  await safeAlter("ALTER TABLE questions ADD COLUMN draft_answer TEXT DEFAULT ''");
  await safeAlter("ALTER TABLE questions ADD COLUMN draft_created_at DATETIME");
  await safeAlter("ALTER TABLE questions ADD COLUMN approved_at DATETIME");
  await safeAlter("ALTER TABLE questions ADD COLUMN sent_at DATETIME");
  await safeAlter("ALTER TABLE book_translation_orders ADD COLUMN telegram_chat_id TEXT DEFAULT ''");
  await safeAlter("ALTER TABLE app_orders ADD COLUMN telegram_chat_id TEXT DEFAULT ''");

  await wrapper.exec(`
    CREATE INDEX IF NOT EXISTS idx_posts_status ON posts(status);
    CREATE INDEX IF NOT EXISTS idx_posts_slug ON posts(slug);
    CREATE INDEX IF NOT EXISTS idx_posts_category ON posts(category_id);
    CREATE INDEX IF NOT EXISTS idx_posts_status_pub ON posts(status, published_at DESC);
    CREATE INDEX IF NOT EXISTS idx_posts_status_cat_pin_pub ON posts(status, category_id, is_pinned DESC, published_at DESC);
    CREATE INDEX IF NOT EXISTS idx_posts_status_views ON posts(status, view_count DESC, published_at DESC);
    CREATE INDEX IF NOT EXISTS idx_comments_post ON comments(post_id);
    CREATE INDEX IF NOT EXISTS idx_comments_status ON comments(status);
    CREATE INDEX IF NOT EXISTS idx_comments_post_status ON comments(post_id, status);
    CREATE INDEX IF NOT EXISTS idx_documents_created ON documents(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_book_orders_status ON book_translation_orders(status, created_at);
    CREATE INDEX IF NOT EXISTS idx_app_orders_status ON app_orders(status, created_at);
  `);

  const upsert = (key, value) => wrapper.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, value);

  // Seed initial user & settings if DB is brand new
  const userCount = await wrapper.prepare('SELECT COUNT(*) as count FROM users').get();
  if (userCount.count === 0) {
    const envInitPass = String(process.env.ADMIN_INIT_PASSWORD || '').trim();
    const initPass = envInitPass || crypto.randomBytes(12).toString('base64url');
    const hash = bcrypt.hashSync(initPass, 10);
    if (!envInitPass) {
      console.log('[INIT] Đã tạo tài khoản admin với mật khẩu ngẫu nhiên ban đầu (hãy đổi trong /admin/settings):', initPass);
    }
    await wrapper.prepare('INSERT INTO users (username, password, display_name, bio, avatar) VALUES (?, ?, ?, ?, ?)')
      .run(
        'admin',
        hash,
        'BS. Ngô Văn Phúc Lâm',
        'Bác sĩ chuyên khoa Nội khoa · Da liễu · Thẩm mỹ nội khoa. Nơi chia sẻ kiến thức y khoa chuẩn mực và những tản mạn cuộc sống.',
        '/images/doctor-avatar.jpg'
      );

    await upsert('blog_name', 'BS. Ngô Văn Phúc Lâm');
    await upsert('blog_tagline', 'Chuyên khoa Nội khoa · Da liễu · Thẩm mỹ nội khoa');
    await upsert('blog_description', 'Trang chia sẻ kiến thức chuyên môn Nội khoa, Da liễu, Thẩm mỹ nội khoa, tài liệu y học và tản mạn cuộc sống của BS. Ngô Văn Phúc Lâm.');
    await upsert('posts_per_page', '8');
  }

  // Personalization & starter content migration
  const profileMigrated = await wrapper.prepare("SELECT value FROM settings WHERE key = 'dr_lam_profile_v1'").get();
  if (!profileMigrated) {
    const currentBlogName = await wrapper.prepare("SELECT value FROM settings WHERE key = 'blog_name'").get();
    if (!currentBlogName || currentBlogName.value === 'Doctor Blog') {
      await upsert('blog_name', 'BS. Ngô Văn Phúc Lâm');
      await upsert('blog_tagline', 'Chuyên khoa Nội khoa · Da liễu · Thẩm mỹ nội khoa');
      await upsert('blog_description', 'Trang chia sẻ kiến thức chuyên môn Nội khoa, Da liễu, Thẩm mỹ nội khoa, tài liệu y học và tản mạn cuộc sống của BS. Ngô Văn Phúc Lâm.');
    }

    const adminUser = await wrapper.prepare("SELECT * FROM users WHERE username = 'admin'").get();
    if (adminUser) {
      const nextName = adminUser.display_name === 'Bác sĩ' ? 'BS. Ngô Văn Phúc Lâm' : adminUser.display_name;
      const nextBio = (!adminUser.bio || adminUser.bio === 'Chào mừng bạn đến với blog của tôi.')
        ? 'Bác sĩ chuyên khoa Nội khoa · Da liễu · Thẩm mỹ nội khoa. Chia sẻ kiến thức y khoa chuẩn mực và những câu chuyện cuộc sống.'
        : adminUser.bio;
      const nextAvatar = adminUser.avatar || '/images/doctor-avatar.jpg';
      await wrapper.prepare('UPDATE users SET display_name = ?, bio = ?, avatar = ? WHERE id = ?')
        .run(nextName, nextBio, nextAvatar, adminUser.id);
    }

    const ensureCat = async (name, slug, desc, color, order) => {
      const exists = await wrapper.prepare('SELECT id FROM categories WHERE slug = ?').get(slug);
      if (exists) {
        await wrapper.prepare('UPDATE categories SET name = ?, description = ?, color = ?, sort_order = ? WHERE id = ?')
          .run(name, desc, color, order, exists.id);
        return exists.id;
      }
      await wrapper.prepare('INSERT INTO categories (name, slug, description, color, sort_order) VALUES (?, ?, ?, ?, ?)')
        .run(name, slug, desc, color, order);
      return (await wrapper.prepare('SELECT id FROM categories WHERE slug = ?').get(slug)).id;
    };

    const noiKhoaId = await ensureCat('Nội khoa', 'noi-khoa', 'Kiến thức bệnh lý Nội khoa tổng quát, tim mạch, chuyển hóa và phòng ngừa', '#23818b', 3);
    const daLieuId = await ensureCat('Da liễu', 'da-lieu', 'Bệnh lý da liễu thường gặp, chăm sóc và phục hồi hàng rào bảo vệ da', '#059669', 1);
    const thamMyId = await ensureCat('Thẩm mỹ nội khoa', 'tham-my-noi-khoa', 'Trẻ hóa da khoa học, thủ thuật thẩm mỹ nội khoa an toàn và chuẩn y khoa', '#61bb95', 2);
    const tanManId = await ensureCat('Tản mạn cuộc sống', 'tan-man-cuoc-song', 'Những câu chuyện nghề y, góc nhìn cuộc sống và chiêm nghiệm sau giờ trực', '#7c3aed', 4);

    const oldMedCat = await wrapper.prepare("SELECT id FROM categories WHERE slug = 'kien-thuc-y-khoa'").get();
    if (oldMedCat) {
      await wrapper.prepare('UPDATE posts SET category_id = ? WHERE category_id = ?').run(noiKhoaId, oldMedCat.id);
      await wrapper.prepare('DELETE FROM categories WHERE id = ?').run(oldMedCat.id);
    }
    for (const legacySlug of ['suc-khoe-cong-dong', 'ca-lam-sang']) {
      const legacy = await wrapper.prepare('SELECT id FROM categories WHERE slug = ?').get(legacySlug);
      if (legacy) {
        const cnt = (await wrapper.prepare('SELECT COUNT(*) as c FROM posts WHERE category_id = ?').get(legacy.id)).c;
        if (cnt === 0) await wrapper.prepare('DELETE FROM categories WHERE id = ?').run(legacy.id);
      }
    }

    const author = await wrapper.prepare('SELECT id FROM users LIMIT 1').get();
    if (author) {
      const docCount = (await wrapper.prepare('SELECT COUNT(*) as c FROM documents').get()).c;
      if (docCount === 0) {
        const doc1Path = path.join(__dirname, '..', 'public', 'uploads', 'documents', 'so-tay-do-huyet-ap.txt');
        const doc2Path = path.join(__dirname, '..', 'public', 'uploads', 'documents', 'cham-soc-da-khoa-hoc.txt');
        const size1 = fs.existsSync(doc1Path) ? fs.statSync(doc1Path).size : 680;
        const size2 = fs.existsSync(doc2Path) ? fs.statSync(doc2Path).size : 620;

        await wrapper.prepare(`
          INSERT INTO documents (title, description, file_path, file_name, file_size, file_type, external_url, category, download_count, author_id)
          VALUES (?, ?, ?, ?, ?, ?, '', ?, 18, ?)
        `).run(
          'Sổ tay theo dõi huyết áp tại nhà (Nội khoa)',
          'Hướng dẫn chi tiết tư thế đo, thời điểm đo và cách ghi nhật ký huyết áp gửi bác sĩ tái khám.',
          '/uploads/documents/so-tay-do-huyet-ap.txt',
          'so-tay-do-huyet-ap.txt',
          size1,
          'text/plain',
          'medical',
          author.id
        );

        await wrapper.prepare(`
          INSERT INTO documents (title, description, file_path, file_name, file_size, file_type, external_url, category, download_count, author_id)
          VALUES (?, ?, ?, ?, ?, ?, '', ?, 24, ?)
        `).run(
          'Cẩm nang phục hồi hàng rào da khoa học (Da liễu)',
          '3 bước cơ bản chăm sóc da nhạy cảm và lưu ý tránh lệ thuộc corticoid.',
          '/uploads/documents/cham-soc-da-khoa-hoc.txt',
          'cham-soc-da-khoa-hoc.txt',
          size2,
          'text/plain',
          'medical',
          author.id
        );

        await wrapper.prepare(`
          INSERT INTO documents (title, description, file_path, file_name, file_size, file_type, external_url, category, download_count, author_id)
          VALUES (?, ?, '', '', 0, 'link', ?, ?, 15, ?)
        `).run(
          'Thư viện bài viết chuyên môn Y khoa - Da liễu',
          'Tổng hợp các bài phân tích chuyên sâu về Nội khoa, Da liễu và Thẩm mỹ nội khoa trên blog.',
          '/category/noi-khoa',
          'lecture',
          author.id
        );
      }
    }

    await upsert('dr_lam_profile_v1', '1');
    await upsert('seeded_samples', '1');
  }

  // 2026-12: Trang chủ ưu tiên Da liễu, Thẩm mỹ nội khoa trước Nội khoa (chạy một lần)
  const catOrderMigrated = await wrapper.prepare("SELECT value FROM settings WHERE key = 'cat_order_derm_first_v1'").get();
  if (!catOrderMigrated) {
    const order = [['da-lieu', 1], ['tham-my-noi-khoa', 2], ['noi-khoa', 3], ['tan-man-cuoc-song', 4]];
    for (const [slug, so] of order) {
      await wrapper.prepare('UPDATE categories SET sort_order = ? WHERE slug = ?').run(so, slug);
    }
    await upsert('cat_order_derm_first_v1', '1');
  }

  // 2026-12: Đổi tên chuyên mục "Guideline Da liễu" -> "Guideline mới" (chạy một lần)
  const guidelineMigrated = await wrapper.prepare("SELECT value FROM settings WHERE key = 'guideline_moi_v1'").get();
  if (!guidelineMigrated) {
    const newDesc = 'Thư viện phác đồ Bộ Y tế Việt Nam & bản dịch tiếng Việt các Guideline quốc tế mới nhất (Da liễu, Tim mạch, Thận, Tiêu hóa, Thần kinh, Hô hấp, Miễn dịch – Dị ứng) kèm các bài tóm tắt lâm sàng.';
    const oldCat = await wrapper.prepare("SELECT id FROM categories WHERE slug = 'guideline-da-lieu'").get();
    const newCat = await wrapper.prepare("SELECT id FROM categories WHERE slug = 'guideline-moi'").get();
    if (oldCat && !newCat) {
      await wrapper.prepare("UPDATE categories SET name = ?, slug = ?, description = ? WHERE id = ?")
        .run('Guideline mới', 'guideline-moi', newDesc, oldCat.id);
    } else if (!newCat) {
      await wrapper.prepare("INSERT INTO categories (name, slug, description, color, sort_order) VALUES (?, ?, ?, ?, ?)")
        .run('Guideline mới', 'guideline-moi', newDesc, '#0d7377', 10);
    }
    await upsert('guideline_moi_v1', '1');
  }

  const usUkMigrated = await wrapper.prepare("SELECT value FROM settings WHERE key = 'dr_lam_us_uk_v1'").get();
  if (!usUkMigrated) {
    const ensureSetting = async (key, value) => {
      const existing = await wrapper.prepare('SELECT value FROM settings WHERE key = ?').get(key);
      if (!existing) await upsert(key, value);
    };

    await ensureSetting('doctor_credentials', 'Bác sĩ Y khoa · Chuyên khoa Nội khoa · Da liễu · Thẩm mỹ nội khoa');
    await ensureSetting('doctor_workplace', 'Phòng khám & Tư vấn chuyên khoa Nội khoa – Da liễu – Thẩm mỹ nội khoa');
    await ensureSetting('doctor_philosophy', 'Điều trị dựa trên bằng chứng y học (Evidence-Based Medicine), lắng nghe người bệnh toàn diện từ sức khỏe Nội khoa bên trong đến làn da và thẩm mỹ an toàn bên ngoài.');
    await ensureSetting('contact_info', 'Gửi câu hỏi trực tiếp qua mục Hỏi đáp trên website để được bác sĩ giải đáp.');

    const qCount = (await wrapper.prepare('SELECT COUNT(*) as c FROM questions').get()).c;
    if (qCount === 0) {
      const insertFaq = (name, spec, q, a) => wrapper.prepare(`
        INSERT INTO questions (sender_name, sender_contact, specialty, question, answer, status, is_public, answered_at)
        VALUES (?, '', ?, ?, ?, 'answered', 1, CURRENT_TIMESTAMP)
      `).run(name, spec, q, a);

      await insertFaq(
        'Bạn đọc Nội khoa',
        'Nội khoa',
        'Chỉ số huyết áp đo ở nhà bao nhiêu thì cần đi khám bác sĩ?',
        'Theo khuyến cáo của Hiệp hội Tim mạch Hoa Kỳ và Hội Tim mạch học Việt Nam, mức huyết áp đo tại nhà trung bình từ 135/85 mmHg trở lên (lặp lại qua nhiều ngày) cần được khám chuyên khoa Nội khoa để đánh giá. Nếu huyết áp tăng vọt >= 180/120 mmHg kèm đau ngực, khó thở, yếu liệt hoặc nhìn mờ, cần đến cơ sở y tế cấp cứu ngay.'
      );
      await insertFaq(
        'Bạn đọc Da liễu',
        'Da liễu',
        'Da đang bị đỏ rát, bong tróc sau khi dùng mỹ phẩm mới thì nên xử lý thế nào?',
        'Bạn nên ngưng ngay sản phẩm nghi ngờ gây kích ứng, chỉ rửa mặt nhẹ nhàng bằng nước mát hoặc sữa rửa mặt dịu nhẹ không hương liệu, thoa kem dưỡng ẩm phục hồi chứa Ceramide/Panthenol và tránh nắng kỹ. Không tự ý bôi thuốc chứa Corticoid mạnh; nếu tình trạng sưng nề, rỉ dịch hoặc kéo dài trên 3–5 ngày, hãy khám bác sĩ Da liễu.'
      );
      await insertFaq(
        'Bạn đọc Thẩm mỹ nội khoa',
        'Thẩm mỹ nội khoa',
        'Trước khi làm thủ thuật trẻ hóa da nội khoa cần lưu ý điều gì?',
        'Cần thông báo đầy đủ cho bác sĩ về tiền sử dị ứng, thuốc đang dùng (như thuốc chống đông, isotretinoin), bệnh nền Nội khoa (đái tháo đường, rối loạn đông máu) và tình trạng nhiễm trùng da tại chỗ nếu có. Một quy trình thẩm mỹ nội khoa an toàn luôn bắt đầu bằng thăm khám và đánh giá chỉ định cá nhân hóa.'
      );
    }

    await upsert('dr_lam_us_uk_v1', '1');
  }

  // Default access-control & moderation switches (non-destructive)
  const ensureDefaultSetting = (key, value) =>
    wrapper.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').run(key, value);
  await ensureDefaultSetting('site_maintenance_mode', '0');
  await ensureDefaultSetting('maintenance_message', 'Cổng thông tin hiện đang tạm ngưng phục vụ để cập nhật nội dung chuyên môn. Vui lòng quay lại sau.');
  await ensureDefaultSetting('allow_comments', '1');
  await ensureDefaultSetting('allow_questions', '1');
  await ensureDefaultSetting('allow_social_sharing', '0');

  // 2026-12: Ẩn bài test nhúng Google Drive cũ (chuyển draft, không xóa cứng)
  const hideGdriveTestMigrated = await wrapper.prepare("SELECT value FROM settings WHERE key = 'hide_test_gdrive_posts_2026_12_v1'").get();
  if (!hideGdriveTestMigrated) {
    await wrapper.prepare(`
      UPDATE posts SET status = 'draft', is_pinned = 0
      WHERE slug = 'bai-viet-co-nhung-google-drive' OR slug LIKE 'bai-viet-co-nhung-google-drive-%'
    `).run();
    await upsert('hide_test_gdrive_posts_2026_12_v1', '1');
  }

  // 2026-12: Gộp tài liệu trùng lặp (giữ bản lượt tải cao nhất / id nhỏ nhất, cộng dồn download_count)
  const dedupDocsMigrated = await wrapper.prepare("SELECT value FROM settings WHERE key = 'dedup_documents_2026_12_v1'").get();
  if (!dedupDocsMigrated) {
    const allDocs = await wrapper.prepare('SELECT id, title, file_path, external_url, download_count FROM documents ORDER BY id ASC').all();
    const groups = new Map();
    for (const d of allDocs) {
      const key = `${String(d.title || '').trim().toLowerCase()}||${String(d.file_path || '').trim()}||${String(d.external_url || '').trim()}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(d);
    }
    for (const list of groups.values()) {
      if (list.length <= 1) continue;
      list.sort((a, b) => (b.download_count || 0) - (a.download_count || 0) || (a.id - b.id));
      const keeper = list[0];
      const totalDownloads = list.reduce((sum, item) => sum + (Number(item.download_count) || 0), 0);
      await wrapper.prepare('UPDATE documents SET download_count = ? WHERE id = ?').run(totalDownloads, keeper.id);
      for (let i = 1; i < list.length; i++) {
        await wrapper.prepare('DELETE FROM documents WHERE id = ?').run(list[i].id);
      }
    }
    await upsert('dedup_documents_2026_12_v1', '1');
  }

  // 2026-12: Mở lại hộp thư Hỏi đáp công khai (chạy 1 lần; bác sĩ vẫn tắt/mở tự do trong /admin)
  const reopenQuestionsMigrated = await wrapper.prepare("SELECT value FROM settings WHERE key = 'reopen_questions_2026_12_v1'").get();
  if (!reopenQuestionsMigrated) {
    await upsert('allow_questions', '1');
    await upsert('reopen_questions_2026_12_v1', '1');
  }

  // 2026-12: Đăng bài "Chăm sóc da 1 tháng trước Tết" (chạy 1 lần, bác sĩ đã duyệt đăng;
  // bài và ảnh thật nằm trong content/posts, ảnh được nạp vào media_files để web tự phục vụ)
  const tetPostMigrated = await wrapper.prepare("SELECT value FROM settings WHERE key = 'publish_cham_soc_da_tet_2026_12_v1'").get();
  if (!tetPostMigrated) {
    try {
      const tetSlug = 'cham-soc-da-1-thang-truoc-tet';
      const existingTetPost = await wrapper.prepare('SELECT id FROM posts WHERE slug = ?').get(tetSlug);
      if (!existingTetPost) {
        const author = await wrapper.prepare('SELECT id FROM users ORDER BY id ASC LIMIT 1').get();
        if (!author) throw new Error('Chưa có tài khoản tác giả để đăng bài Tết');
        let category = await wrapper.prepare("SELECT id FROM categories WHERE slug = 'da-lieu'").get();
        if (!category) {
          await wrapper.prepare("INSERT INTO categories (name, slug, description, color, sort_order) VALUES (?, ?, ?, ?, ?)")
            .run('Da liễu', 'da-lieu', 'Bệnh lý da liễu thường gặp, chăm sóc và phục hồi hàng rào bảo vệ da', '#059669', 1);
          category = await wrapper.prepare("SELECT id FROM categories WHERE slug = 'da-lieu'").get();
        }
        const tetImages = require('../content/posts/cham-soc-da-tet-images.json');
        for (const img of tetImages) {
          await wrapper.prepare(`
            INSERT OR REPLACE INTO media_files (path, mime_type, original_name, size, data_base64)
            VALUES (?, ?, ?, ?, ?)
          `).run(img.path, img.mime_type, img.original_name, img.size, img.data_base64);
        }
        const tetContent = fs.readFileSync(
          path.join(__dirname, '..', 'content', 'posts', 'cham-soc-da-1-thang-truoc-tet.md'), 'utf8'
        );
        const nowIso = new Date().toISOString();
        await wrapper.prepare(`
          INSERT INTO posts (title, slug, content, excerpt, key_takeaways, medical_references, cover_image, category_id, status, published_at, reviewed_at, author_id)
          VALUES (?, ?, ?, ?, ?, '', ?, ?, 'published', ?, ?, ?)
        `).run(
          'Chăm sóc da 1 tháng trước Tết: da đẹp hơn mà không cần tốn quá nhiều tiền',
          tetSlug,
          tetContent,
          'Còn một tháng trước Tết, da đẹp hơn không cần tốn nhiều tiền: chỉ cần sữa rửa mặt dịu nhẹ, dưỡng ẩm và chống nắng mỗi ngày, thêm tối đa một hoạt chất phù hợp; meso nhẹ hoặc laser Q-switched Nd:YAG chỉ là phần bổ trợ tại cơ sở uy tín.',
          [
            'Chỉ cần 3 sản phẩm nền: sữa rửa mặt dịu nhẹ, dưỡng ẩm và kem chống nắng phổ rộng SPF 30 trở lên dùng mỗi sáng.',
            'Thêm tối đa một hoạt chất phù hợp; không bắt đầu retinoid mạnh, peel mạnh hay thử nhiều sản phẩm mới sát Tết.',
            'Tuần cuối trước Tết giữ da yên ổn: dưỡng ẩm, chống nắng, ngủ đủ, không làm thủ thuật xâm lấn.',
            'Meso nhẹ hoặc laser Q-switched Nd:YAG chỉ là bổ trợ sau thăm khám tại cơ sở uy tín, không thay thế chăm sóc tại nhà.'
          ].join('\n'),
          '/uploads/images/cham-soc-da-truoc-tet/01-bia-cham-soc-da-tai-nha.jpg',
          category.id,
          nowIso,
          nowIso,
          author.id
        );
      }
      await upsert('publish_cham_soc_da_tet_2026_12_v1', '1');
    } catch (err) {
      // Không chặn khởi động web; lần khởi động sau sẽ thử lại vì chưa ghi dấu migration.
      console.error('[INIT] Chưa đăng được bài chăm sóc da trước Tết:', err.message);
    }
  }

  if (!wrapper.isCloud) {
    wrapper.flushSync();
    if (!global.__dbFlushHooked) {
      global.__dbFlushHooked = true;
      const flush = () => { try { wrapper && wrapper.flushSync && wrapper.flushSync(); } catch (e) { /* ignore */ } };
      process.on('exit', flush);
      process.on('SIGINT', () => { flush(); process.exit(0); });
      process.on('SIGTERM', () => { flush(); process.exit(0); });
    }
  }

  return wrapper;
}

module.exports = { initDb, getDb: () => wrapper };

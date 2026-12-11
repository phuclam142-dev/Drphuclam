import { openDatabase } from './sqlite.ts';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { DEFAULT_MEDICAL_GLOSSARY, DEFAULT_TERM_FIXES } from './text/defaultMedicalData.ts';

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const BOOKS_DIR = path.resolve(DATA_DIR, 'books');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}
if (!fs.existsSync(BOOKS_DIR)) {
  fs.mkdirSync(BOOKS_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'dichsach.sqlite');
export const db = openDatabase(DB_PATH);

db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('foreign_keys = ON');

// Initialize schema
db.exec(`
  CREATE TABLE IF NOT EXISTS AppMeta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS TranslationCache (
    hash TEXT PRIMARY KEY,
    source_text TEXT NOT NULL,
    translated_text TEXT NOT NULL,
    provider TEXT NOT NULL,
    hit_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS GlossaryTerms (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    en TEXT NOT NULL,
    en_lower TEXT NOT NULL UNIQUE,
    vi TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Y khoa chung',
    curated TEXT NOT NULL DEFAULT 'YES',
    source TEXT NOT NULL DEFAULT 'builtin',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_glossary_curated ON GlossaryTerms(curated);
  CREATE INDEX IF NOT EXISTS idx_glossary_en_lower ON GlossaryTerms(en_lower);

  CREATE TABLE IF NOT EXISTS TermFixes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    wrong TEXT NOT NULL,
    wrong_lower TEXT NOT NULL UNIQUE,
    right TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'builtin',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS Books (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    original_filename TEXT NOT NULL,
    total_pages INTEGER NOT NULL DEFAULT 0,
    translated_pages INTEGER NOT NULL DEFAULT 0,
    page_range TEXT NOT NULL DEFAULT 'all',
    has_bilingual INTEGER NOT NULL DEFAULT 0,
    is_sample INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'uploaded',
    provider_summary TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

// Seed default medical glossary & term_fixes only if tables are empty
const glossaryCount = (db.prepare('SELECT COUNT(*) as c FROM GlossaryTerms').get() as { c: number }).c;
if (glossaryCount === 0) {
  const insertTerm = db.prepare(
    `INSERT OR IGNORE INTO GlossaryTerms (en, en_lower, vi, category, curated, source)
     VALUES (?, ?, ?, ?, ?, 'builtin')`
  );
  const seedGlossaryTx = db.transaction(() => {
    for (const item of DEFAULT_MEDICAL_GLOSSARY) {
      insertTerm.run(
        item.en.trim(),
        item.en.trim().toLowerCase(),
        item.vi.trim(),
        item.category,
        item.curated
      );
    }
  });
  seedGlossaryTx();
}

const fixCount = (db.prepare('SELECT COUNT(*) as c FROM TermFixes').get() as { c: number }).c;
if (fixCount === 0) {
  const insertFix = db.prepare(
    `INSERT OR IGNORE INTO TermFixes (wrong, wrong_lower, right, note, source)
     VALUES (?, ?, ?, ?, 'builtin')`
  );
  const seedFixesTx = db.transaction(() => {
    for (const fix of DEFAULT_TERM_FIXES) {
      insertFix.run(
        fix.wrong.trim(),
        fix.wrong.trim().toLowerCase(),
        fix.right.trim(),
        fix.note ?? ''
      );
    }
  });
  seedFixesTx();
}

export function hashSourceText(text: string): string {
  return crypto.createHash('sha256').update(text.trim(), 'utf8').digest('hex');
}

const stmtGetCache = db.prepare(
  'SELECT translated_text, provider FROM TranslationCache WHERE hash = ?'
);
const stmtBumpHit = db.prepare(
  "UPDATE TranslationCache SET hit_count = hit_count + 1, updated_at = datetime('now') WHERE hash = ?"
);
const stmtUpsertCache = db.prepare(
  `INSERT INTO TranslationCache (hash, source_text, translated_text, provider, hit_count, created_at, updated_at)
   VALUES (?, ?, ?, ?, 0, datetime('now'), datetime('now'))
   ON CONFLICT(hash) DO UPDATE SET
     translated_text = excluded.translated_text,
     provider = excluded.provider,
     updated_at = datetime('now')`
);

export function getCachedTranslation(sourceText: string): { text: string; provider: string } | null {
  const hash = hashSourceText(sourceText);
  const row = stmtGetCache.get(hash) as { translated_text: string; provider: string } | undefined;
  if (!row) return null;
  stmtBumpHit.run(hash);
  return { text: row.translated_text, provider: row.provider };
}

export function setCachedTranslation(
  sourceText: string,
  translatedText: string,
  provider: string
): void {
  const hash = hashSourceText(sourceText);
  stmtUpsertCache.run(hash, sourceText.trim(), translatedText, provider);
}

export function getCacheStats() {
  const row = db
    .prepare(
      `SELECT
        COUNT(*) as totalEntries,
        COALESCE(SUM(hit_count), 0) as totalHits
       FROM TranslationCache`
    )
    .get() as { totalEntries: number; totalHits: number };

  const byProvider = db
    .prepare(
      `SELECT provider, COUNT(*) as count
       FROM TranslationCache
       GROUP BY provider`
    )
    .all() as Array<{ provider: string; count: number }>;

  let dbSizeBytes = 0;
  try {
    dbSizeBytes = fs.statSync(DB_PATH).size;
  } catch {
    dbSizeBytes = 0;
  }

  return {
    totalEntries: row.totalEntries,
    totalHits: row.totalHits,
    byProvider,
    dbSizeBytes,
  };
}

export function clearTranslationCache(): number {
  const result = db.prepare('DELETE FROM TranslationCache').run();
  db.pragma('wal_checkpoint(TRUNCATE)');
  return result.changes;
}

export interface BookRecord {
  id: string;
  title: string;
  original_filename: string;
  total_pages: number;
  translated_pages: number;
  page_range: string;
  has_bilingual: number;
  is_sample: number;
  status: string;
  provider_summary: string;
  created_at: string;
  updated_at: string;
}

export function listBooks(): BookRecord[] {
  return db
    .prepare('SELECT * FROM Books ORDER BY datetime(updated_at) DESC')
    .all() as BookRecord[];
}

export function getBookById(id: string): BookRecord | undefined {
  return db.prepare('SELECT * FROM Books WHERE id = ?').get(id) as BookRecord | undefined;
}

export function upsertBook(book: Omit<BookRecord, 'created_at' | 'updated_at'>): void {
  db.prepare(
    `INSERT INTO Books (
      id, title, original_filename, total_pages, translated_pages,
      page_range, has_bilingual, is_sample, status, provider_summary,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      total_pages = excluded.total_pages,
      translated_pages = excluded.translated_pages,
      page_range = excluded.page_range,
      has_bilingual = excluded.has_bilingual,
      status = excluded.status,
      provider_summary = excluded.provider_summary,
      updated_at = datetime('now')`
  ).run(
    book.id,
    book.title,
    book.original_filename,
    book.total_pages,
    book.translated_pages,
    book.page_range,
    book.has_bilingual,
    book.is_sample,
    book.status,
    book.provider_summary
  );
}

export function deleteBookRecord(id: string): void {
  db.prepare('DELETE FROM Books WHERE id = ?').run(id);
}

export function getSafeBookDir(bookId: string): string {
  if (!/^[a-zA-Z0-9_-]{4,80}$/.test(bookId)) {
    throw new Error('Mã sách không hợp lệ');
  }
  const resolved = path.resolve(BOOKS_DIR, bookId);
  if (!resolved.startsWith(BOOKS_DIR + path.sep)) {
    throw new Error('Đường dẫn tệp không hợp lệ');
  }
  return resolved;
}

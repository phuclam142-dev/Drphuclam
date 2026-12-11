/**
 * Mở SQLite: dùng better-sqlite3 nếu có (bản web/Render), không có thì dùng SQLite có sẵn trong Node.js
 * (node:sqlite, Node 22.5+) — để bản chạy trên máy tính người dùng không cần biên dịch thư viện native.
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

export interface SqliteDb {
  prepare(sql: string): any;
  exec(sql: string): void;
  pragma(sql: string): unknown;
  transaction<T extends (...args: any[]) => any>(fn: T): T;
  close(): void;
}

export function openDatabase(file: string): SqliteDb {
  if (process.env.DICHSACH_SQLITE !== 'node') {
    try {
      const BetterSqlite = require('better-sqlite3');
      return new BetterSqlite(file) as SqliteDb;
    } catch {
      // không có better-sqlite3 → dùng node:sqlite
    }
  }
  const { DatabaseSync } = require('node:sqlite');
  const d = new DatabaseSync(file);
  let depth = 0;
  return {
    prepare: (sql: string) => d.prepare(sql),
    exec: (sql: string) => d.exec(sql),
    pragma: (sql: string) => {
      try {
        return d.prepare(`PRAGMA ${sql}`).all();
      } catch {
        d.exec(`PRAGMA ${sql}`);
        return undefined;
      }
    },
    transaction: (<T extends (...args: any[]) => any>(fn: T) =>
      ((...args: any[]) => {
        if (depth > 0) return fn(...args);
        depth++;
        d.exec('BEGIN');
        try {
          const r = fn(...args);
          d.exec('COMMIT');
          return r;
        } catch (e) {
          d.exec('ROLLBACK');
          throw e;
        } finally {
          depth--;
        }
      }) as T) as SqliteDb['transaction'],
    close: () => d.close(),
  };
}

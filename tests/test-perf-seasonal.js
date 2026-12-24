const assert = require('assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');

async function testSiteCache() {
  const siteCache = require(path.join(ROOT, 'services', 'siteCache'));
  siteCache.clearAll();

  let loads = 0;
  const loader = async () => {
    loads += 1;
    await new Promise(r => setTimeout(r, 25));
    return { count: loads };
  };

  // In-flight deduplication
  const [a, b, c] = await Promise.all([
    siteCache.getOrLoad('k1', 500, loader),
    siteCache.getOrLoad('k1', 500, loader),
    siteCache.getOrLoad('k1', 500, loader)
  ]);
  assert.strictEqual(loads, 1, 'getOrLoad must deduplicate concurrent loads');
  assert.deepStrictEqual(a, { count: 1 });
  assert.deepStrictEqual(b, { count: 1 });
  assert.deepStrictEqual(c, { count: 1 });

  // Cached hit
  const d = await siteCache.getOrLoad('k1', 500, loader);
  assert.strictEqual(loads, 1);
  assert.deepStrictEqual(d, { count: 1 });

  // Invalidation helpers
  siteCache.set('settings', { x: 1 }, 10000);
  siteCache.set('layout', { y: 1 }, 10000);
  siteCache.set('home', { z: 1 }, 10000);
  siteCache.set('sitemap:http://localhost', '<xml/>', 10000);

  siteCache.invalidateSettings();
  assert.strictEqual(siteCache.get('settings'), undefined);
  assert.notStrictEqual(siteCache.get('home'), undefined);

  siteCache.invalidateDocuments();
  assert.strictEqual(siteCache.get('home'), undefined);
  assert.notStrictEqual(siteCache.get('layout'), undefined);

  siteCache.set('home', { z: 2 }, 10000);
  siteCache.invalidateContent();
  assert.strictEqual(siteCache.get('layout'), undefined);
  assert.strictEqual(siteCache.get('home'), undefined);
  assert.strictEqual(siteCache.get('sitemap:http://localhost'), undefined);

  console.log('SITE_CACHE_OK');
}

async function testTursoBatch() {
  let httpCalls = 0;
  let lastBatchCount = 0;

  const server = http.createServer((req, res) => {
    httpCalls += 1;
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      const parsed = JSON.parse(body);
      const execReqs = parsed.requests.filter(r => r.type === 'execute');
      lastBatchCount = execReqs.length;
      const results = parsed.requests.map(r => {
        if (r.type === 'close') return { type: 'ok', response: { type: 'close' } };
        const sql = r.stmt.sql;
        if (/SELECT COUNT\(\*\) as count FROM users/i.test(sql)) {
          return {
            type: 'ok',
            response: { type: 'execute', result: { cols: [{ name: 'count' }], rows: [[{ type: 'integer', value: '1' }]], affected_row_count: 0 } }
          };
        }
        if (/SELECT value FROM settings/i.test(sql)) {
          return {
            type: 'ok',
            response: { type: 'execute', result: { cols: [{ name: 'value' }], rows: [[{ type: 'text', value: '1' }]], affected_row_count: 0 } }
          };
        }
        if (/SELECT 'r1'/i.test(sql)) {
          return {
            type: 'ok',
            response: { type: 'execute', result: { cols: [{ name: 'v' }], rows: [[{ type: 'text', value: 'one' }]], affected_row_count: 0 } }
          };
        }
        if (/SELECT 'r2'/i.test(sql)) {
          return {
            type: 'ok',
            response: { type: 'execute', result: { cols: [{ name: 'v' }], rows: [[{ type: 'integer', value: '2' }]], affected_row_count: 0 } }
          };
        }
        return {
          type: 'ok',
          response: { type: 'execute', result: { cols: [], rows: [], affected_row_count: 0 } }
        };
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ results }));
    });
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    process.env.TURSO_DATABASE_URL = `http://127.0.0.1:${port}`;
    process.env.TURSO_AUTH_TOKEN = 'tok-batch';
    delete process.env.FORCE_LOCAL_DB;
    delete process.env.DB_PATH;
    const { initDb } = require(path.join(ROOT, 'db', 'database'));
    const db = await initDb();
    assert.strictEqual(db.isCloud, true);

    const callsBefore = httpCalls;
    const rows = await db.batch([
      { sql: "SELECT 'r1' as v" },
      { sql: "SELECT 'r2' as v" }
    ]);
    assert.strictEqual(httpCalls - callsBefore, 1, 'db.batch must use exactly 1 HTTP request');
    assert.strictEqual(lastBatchCount, 2);
    assert.strictEqual(rows[0][0].v, 'one');
    assert.strictEqual(rows[1][0].v, 2);
    console.log('TURSO_BATCH_OK');
  } finally {
    server.close();
  }
}

async function testSeasonalAssetsAndServerFeatures() {
  const snowCode = fs.readFileSync(path.join(ROOT, 'public', 'js', 'snow-effect.js'), 'utf8');
  const seasonalCode = fs.readFileSync(path.join(ROOT, 'public', 'js', 'seasonal-home.js'), 'utf8');

  assert(snowCode.includes('Date.UTC(2026, 11, 25, 5, 0, 0)'), 'snow-effect.js must stop at 12:00 VN 25/12/2026');
  assert(!/shadowBlur\s*=/.test(snowCode), 'snow-effect.js must not assign heavy shadowBlur');
  assert(seasonalCode.includes('Date.UTC(2026, 11, 25, 5, 0, 0)'), 'seasonal-home.js must switch at 12:00 VN 25/12/2026');
  assert(seasonalCode.includes('Tết đến, xuân về năm mới sang'), 'Must include exact left Tet couplet');
  assert(seasonalCode.includes('Bình an, vạn sự chúc an khang'), 'Must include exact right Tet couplet');
  assert(seasonalCode.includes('Bánh chưng và bánh tét'), 'Must include banh chung and banh tet');
  assert(seasonalCode.includes('Người tuyết Giáng sinh'), 'Must include Christmas snowman');

  // Verify live server behavior: /uploads/* disk cache + ETag + seasonal tags only on home + lazy dich-sach
  const tempDb = path.join(os.tmpdir(), `perf-test-${Date.now()}.db`);
  const tempUploads = path.join(os.tmpdir(), `perf-uploads-${Date.now()}`);
  const testPort = 3211;
  const base = `http://127.0.0.1:${testPort}`;
  fs.mkdirSync(tempUploads, { recursive: true });

  // Seed a media_files row in temp DB before spawning server
  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs();
  const seedDb = new SQL.Database();
  seedDb.exec('CREATE TABLE media_files (path TEXT PRIMARY KEY, mime_type TEXT NOT NULL, original_name TEXT DEFAULT "", size INTEGER DEFAULT 0, data_base64 TEXT NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);');
  const imgBuf = Buffer.from('fake-png-data-for-cache-test');
  seedDb.run('INSERT INTO media_files (path, mime_type, original_name, size, data_base64) VALUES (?, ?, ?, ?, ?)', [
    '/uploads/images/cache-test.png',
    'image/png',
    'cache-test.png',
    imgBuf.length,
    imgBuf.toString('base64')
  ]);
  fs.writeFileSync(tempDb, Buffer.from(seedDb.export()));
  seedDb.close();

  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(testPort),
      DB_PATH: tempDb,
      UPLOAD_DIR: tempUploads,
      SESSION_SECRET: 'perf-secret',
      FORCE_LOCAL_DB: '1',
      SKIP_DOTENV: '1',
      TURSO_DATABASE_URL: '',
      TURSO_AUTH_TOKEN: ''
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let stdout = '';
  child.stdout.on('data', d => stdout += d.toString());

  try {
    let ready = false;
    for (let i = 0; i < 60; i++) {
      try {
        const r = await fetch(`${base}/health`);
        if (r.ok) { ready = true; break; }
      } catch (e) {}
      await new Promise(r => setTimeout(r, 150));
    }
    assert(ready, 'Server must start cleanly');
    assert(!stdout.includes('[dich-sach]'), 'dich-sach must NOT start eagerly on boot');

    // Home should include seasonal assets; inner page should not
    const homeHtml = await (await fetch(`${base}/`)).text();
    assert(homeHtml.includes('/css/seasonal.css'), 'Home must load seasonal.css');
    assert(homeHtml.includes('/js/seasonal-home.js'), 'Home must load seasonal-home.js');
    assert(homeHtml.includes('/js/snow-effect.js?v=20261224'), 'Home must load updated snow-effect.js');
    assert(homeHtml.includes('fonts.gstatic.com'), 'Header must preconnect fonts.gstatic.com');
    assert(homeHtml.includes('fetchpriority="high"'), 'Home hero image must set fetchpriority=high');

    const aboutHtml = await (await fetch(`${base}/gioi-thieu`)).text();
    assert(!aboutHtml.includes('/css/seasonal.css'), 'Inner page must not load seasonal.css');
    assert(!aboutHtml.includes('/js/seasonal-home.js'), 'Inner page must not load seasonal-home.js');

    // /uploads/* fallback should return ETag, 304 on If-None-Match, and write file to disk cache
    const res1 = await fetch(`${base}/uploads/images/cache-test.png`);
    assert.strictEqual(res1.status, 200);
    const etag = res1.headers.get('etag');
    assert(etag, 'Uploads fallback must emit ETag');
    assert((res1.headers.get('cache-control') || '').includes('604800'), 'Uploads must cache for 7 days');
    const body1 = Buffer.from(await res1.arrayBuffer());
    assert.deepStrictEqual(body1, imgBuf);

    // Wait briefly for async disk cache write
    await new Promise(r => setTimeout(r, 150));
    const cachedFile = path.join(tempUploads, 'images', 'cache-test.png');
    assert(fs.existsSync(cachedFile), 'Uploads fallback must persist file to UPLOAD_ROOT');
    assert.deepStrictEqual(fs.readFileSync(cachedFile), imgBuf);

    const httpGetStatus = (urlPath, headers = {}) => new Promise((resolve, reject) => {
      const req = http.get({ host: '127.0.0.1', port: testPort, path: urlPath, headers }, res => {
        res.resume();
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers }));
      });
      req.on('error', reject);
    });

    // Subsequent request is now served directly by express.static (returns its own ETag -> 304 on repeat)
    const resStatic = await fetch(`${base}/uploads/images/cache-test.png`);
    assert.strictEqual(resStatic.status, 200);
    const staticEtag = resStatic.headers.get('etag');
    assert(staticEtag, 'express.static must emit ETag');
    const resStatic304 = await httpGetStatus('/uploads/images/cache-test.png', { 'If-None-Match': staticEtag });
    assert.strictEqual(resStatic304.status, 304, 'Subsequent static request with matching ETag must return 304');

    // Also verify fallback 304 when disk cache file is missing
    fs.unlinkSync(cachedFile);
    const resFallback304 = await httpGetStatus('/uploads/images/cache-test.png', { 'If-None-Match': etag });
    assert.strictEqual(resFallback304.status, 304, 'Fallback request with matching ETag must return 304');

    console.log('SEASONAL_AND_SERVER_OK');
  } finally {
    child.kill();
    try { fs.unlinkSync(tempDb); } catch (e) {}
    try { fs.rmSync(tempUploads, { recursive: true, force: true }); } catch (e) {}
  }
}

(async () => {
  await testSiteCache();
  await testTursoBatch();
  await testSeasonalAssetsAndServerFeatures();
  console.log('PERF_SEASONAL_ALL_PASSED');
})().catch(err => {
  console.error(err);
  process.exit(1);
});

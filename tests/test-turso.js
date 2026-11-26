const assert = require('assert');
const http = require('http');
const path = require('path');

async function testRealTursoWrapper() {
  const executedSqls = [];
  let sawInsert = false;

  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      assert.strictEqual(req.url, '/v2/pipeline');
      assert.strictEqual(req.headers.authorization, 'Bearer tok-123');
      const parsed = JSON.parse(body);
      const results = parsed.requests.map(r => {
        if (r.type === 'close') return { type: 'ok', response: { type: 'close' } };
        const sql = r.stmt.sql;
        executedSqls.push(sql);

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
        if (/INSERT INTO posts/i.test(sql)) {
          sawInsert = true;
          assert.strictEqual(r.stmt.args[0].type, 'text');
          assert.strictEqual(r.stmt.args[0].value, 'Test Turso');
          return {
            type: 'ok',
            response: { type: 'execute', result: { cols: [], rows: [], affected_row_count: 1 } }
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
    process.env.TURSO_AUTH_TOKEN = 'tok-123';
    const { initDb } = require(path.resolve(__dirname, '..', 'db', 'database'));
    const db = await initDb();
    assert.strictEqual(db.isCloud, true, 'Should initialize in Turso Cloud mode');
    const res = await db.prepare('INSERT INTO posts (title) VALUES (?)').run('Test Turso');
    assert.strictEqual(res.changes, 1);
    assert(sawInsert, 'Should have sent parameterized INSERT to Turso pipeline');
    assert(executedSqls.some(s => /CREATE TABLE IF NOT EXISTS media_files/i.test(s)), 'Should create media_files table');
    console.log('TURSO_WRAPPER_E2E_PASSED');
  } finally {
    server.close();
  }
}

testRealTursoWrapper().catch(err => {
  console.error(err);
  process.exit(1);
});

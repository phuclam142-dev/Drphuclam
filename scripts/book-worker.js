'use strict';
require('../db/loadEnv');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const CONFIG_PATH = path.join(__dirname, 'book-worker.config.json');
const WORK_ROOT = path.join(__dirname, '..', 'work-orders');
const LOCAL_SKILL_SCRIPT = 'C:\\Users\\Admin\\.gemini\\config\\skills\\dich-sach-pdf\\scripts\\pdf_book_translator.py';

function getArg(flag) {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : '';
}

function loadConfig() {
  let fileCfg = {};
  if (fs.existsSync(CONFIG_PATH)) {
    try { fileCfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')); } catch { /* ignore */ }
  }
  const webUrl = String(getArg('--url') || process.env.WEB_URL || fileCfg.webUrl || '').trim().replace(/\/+$/, '');
  const apiKey = String(getArg('--key') || process.env.WORKER_API_KEY || fileCfg.workerApiKey || '').trim();
  const engine = String(getArg('--engine') || process.env.WORKER_ENGINE || fileCfg.engine || 'packd').trim().toLowerCase();
  const pollMs = Math.max(3000, Number(getArg('--poll-ms') || fileCfg.pollMs || 10000));
  const workerId = String(fileCfg.workerId || `pc-${os.hostname()}`).slice(0, 60);
  const localModel = String(process.env.LOCAL_AI_MODEL || fileCfg.localModel || 'google/gemma-4-12b-qat');
  return { webUrl, apiKey, engine, pollMs, workerId, localModel };
}

async function apiJson(cfg, urlPath, opts = {}) {
  const headers = {
    Authorization: `Bearer ${cfg.apiKey}`,
    ...(opts.headers || {})
  };
  const res = await fetch(cfg.webUrl + urlPath, { ...opts, headers });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${(data && data.error) || text.slice(0, 200)}`);
  }
  return data;
}

async function downloadSource(cfg, orderCode, destPath) {
  const res = await fetch(`${cfg.webUrl}/api/worker/book-orders/${encodeURIComponent(orderCode)}/source`, {
    headers: { Authorization: `Bearer ${cfg.apiKey}` }
  });
  if (!res.ok) throw new Error(`Tải source thất bại (HTTP ${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(destPath, buf);
}

async function uploadResult(cfg, orderCode, resultPath, originalFilename) {
  const buf = fs.readFileSync(resultPath);
  const fd = new FormData();
  const base = path.basename(originalFilename || 'sach.pdf', path.extname(originalFilename || 'sach.pdf'));
  const resultFilename = `${base} - VN.pdf`;
  fd.append('resultFilename', resultFilename);
  fd.append('file', new Blob([buf], { type: 'application/pdf' }), resultFilename);

  const res = await fetch(`${cfg.webUrl}/api/worker/book-orders/${encodeURIComponent(orderCode)}/complete`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.apiKey}` },
    body: fd
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Upload kết quả thất bại (HTTP ${res.status}): ${text.slice(0, 200)}`);
}

async function reportProgress(cfg, orderCode, pct, stage) {
  try {
    await apiJson(cfg, `/api/worker/book-orders/${encodeURIComponent(orderCode)}/progress`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workerId: cfg.workerId, progressPct: pct, progressStage: stage })
    });
  } catch (err) {
    console.warn(`[progress] ${err.message}`);
  }
}

function runCommandWithProgress(cmd, args, cwd, onLine) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    let buf = '';
    child.stdout.on('data', d => {
      buf += d.toString();
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || '';
      for (const line of lines) {
        if (line.trim()) onLine(line.trim());
      }
    });
    child.stderr.on('data', d => {
      const s = d.toString();
      stderr += s;
      process.stderr.write(s);
    });
    child.on('error', reject);
    child.on('exit', code => {
      if (buf.trim()) onLine(buf.trim());
      if (code === 0) resolve();
      else reject(new Error(`Tiến trình dịch thoát với mã ${code}: ${stderr.slice(-400)}`));
    });
  });
}

async function runPackdEngine(cfg, orderCode, sourcePath, resultPath, workDir) {
  const dichSachDir = path.join(__dirname, '..', 'dich-sach');
  const tsxCli = path.join(dichSachDir, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  if (!fs.existsSync(tsxCli)) {
    throw new Error('Chưa cài node_modules/tsx trong thư mục dich-sach/. Hãy chạy npm install trong dich-sach/.');
  }
  await runCommandWithProgress(
    process.execPath,
    [tsxCli, 'scripts/translate-cli.ts', '--input', sourcePath, '--output', resultPath, '--work-dir', workDir],
    dichSachDir,
    (line) => {
      console.log(`  [packd] ${line}`);
      const m = line.match(/^PROGRESS:(\d+):(.*)$/);
      if (m) reportProgress(cfg, orderCode, Number(m[1]), m[2].trim());
    }
  );
}

async function runLocalAiEngine(cfg, orderCode, sourcePath, resultPath, workDir) {
  if (!fs.existsSync(LOCAL_SKILL_SCRIPT)) {
    throw new Error(`Không tìm thấy script skill dich-sach-pdf: ${LOCAL_SKILL_SCRIPT}`);
  }
  const pyWork = path.join(workDir, 'local-ai');
  fs.mkdirSync(pyWork, { recursive: true });

  await reportProgress(cfg, orderCode, 15, 'AI Local: đang bóc tách bố cục PDF...');
  await runCommandWithProgress('uv', [
    'run', LOCAL_SKILL_SCRIPT, 'extract',
    '--pdf', sourcePath, '--chunk-words', '800', '--out-dir', pyWork,
    '--output', path.join(pyWork, 'extract.json')
  ], pyWork, line => console.log(`  [extract] ${line}`));

  await reportProgress(cfg, orderCode, 35, `AI Local (${cfg.localModel}): đang dịch toàn bộ sách...`);
  await runCommandWithProgress('uv', [
    'run', LOCAL_SKILL_SCRIPT, 'translate-local',
    '--work-dir', pyWork, '--model', cfg.localModel,
    '--output', path.join(pyWork, 'local_run.json')
  ], pyWork, line => console.log(`  [translate] ${line}`));

  await reportProgress(cfg, orderCode, 85, 'AI Local: đang dựng lại PDF giữ nguyên bố cục...');
  await runCommandWithProgress('uv', [
    'run', LOCAL_SKILL_SCRIPT, 'render-pdf',
    '--pdf', sourcePath, '--work-dir', pyWork, '--pdf-output', resultPath,
    '--output', path.join(pyWork, 'render.json')
  ], pyWork, line => console.log(`  [render] ${line}`));
}

async function runManualEngine(cfg, orderCode, sourcePath, resultPath) {
  console.log(`\n========================================`);
  console.log(`Đơn ${orderCode} (chế độ MANUAL):`);
  console.log(`  File gốc : ${sourcePath}`);
  console.log(`  Hãy đặt file đã dịch vào: ${resultPath}`);
  console.log(`  Worker đang chờ tự động gửi lên web ngay khi có file...`);
  console.log(`========================================\n`);
  await reportProgress(cfg, orderCode, 30, 'Máy tính bàn đang dịch (chờ file hoàn tất)...');
  while (!fs.existsSync(resultPath) || fs.statSync(resultPath).size < 100) {
    await new Promise(r => setTimeout(r, 4000));
  }
  await new Promise(r => setTimeout(r, 1000));
}

async function processOrder(cfg, order) {
  const code = order.order_code;
  const orderDir = path.join(WORK_ROOT, code);
  const sourcePath = path.join(orderDir, 'source.pdf');
  const resultPath = path.join(orderDir, 'result.pdf');
  fs.mkdirSync(orderDir, { recursive: true });

  console.log(`\n[${new Date().toLocaleTimeString('vi-VN')}] Nhận đơn ${code}: ${order.original_filename} (${order.page_count} trang)`);
  await apiJson(cfg, `/api/worker/book-orders/${encodeURIComponent(code)}/claim`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ workerId: cfg.workerId })
  });

  try {
    await downloadSource(cfg, code, sourcePath);
    console.log(`  ✓ Đã tải sách gốc (${(fs.statSync(sourcePath).size / (1024 * 1024)).toFixed(2)} MB)`);

    if (cfg.engine === 'local-ai') {
      await runLocalAiEngine(cfg, code, sourcePath, resultPath, orderDir);
    } else if (cfg.engine === 'manual') {
      await runManualEngine(cfg, code, sourcePath, resultPath);
    } else {
      await runPackdEngine(cfg, code, sourcePath, resultPath, orderDir);
    }

    if (!fs.existsSync(resultPath)) {
      throw new Error('Không thấy file PDF kết quả sau khi dịch.');
    }

    await reportProgress(cfg, code, 95, 'Đang gửi file đã dịch trả lại khách hàng...');
    await uploadResult(cfg, code, resultPath, order.original_filename);
    console.log(`  ✅ Hoàn tất & đã gửi trả file cho đơn ${code}!`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`  ❌ Lỗi đơn ${code}: ${msg}`);
    try {
      await apiJson(cfg, `/api/worker/book-orders/${encodeURIComponent(code)}/fail`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ errorMessage: msg })
      });
    } catch { /* ignore */ }
  }
}

async function main() {
  const cfg = loadConfig();
  if (!cfg.webUrl || !cfg.apiKey) {
    console.error('❌ Thiếu cấu hình WEB_URL hoặc WORKER_API_KEY.');
    console.error('Cách dùng nhanh:');
    console.error('  node scripts/book-worker.js --url https://ten-web-cua-ban.onrender.com --key <WORKER_API_KEY> [--engine packd|local-ai|manual]');
    console.error(`Hoặc tạo file ${CONFIG_PATH}: { "webUrl": "...", "workerApiKey": "...", "engine": "packd" }`);
    process.exit(1);
  }

  fs.mkdirSync(WORK_ROOT, { recursive: true });
  console.log(`🖥  Book Translation Worker đã khởi động`);
  console.log(`   Web    : ${cfg.webUrl}`);
  console.log(`   Engine : ${cfg.engine}`);
  console.log(`   Worker : ${cfg.workerId}`);
  console.log(`   Kiểm tra đơn mới mỗi ${cfg.pollMs / 1000}s...\n`);

  while (true) {
    try {
      const qs = new URLSearchParams({
        workerId: cfg.workerId,
        hostname: os.hostname(),
        engine: cfg.engine
      }).toString();
      const res = await apiJson(cfg, `/api/worker/book-orders/next?${qs}`);
      if (res && res.order) {
        await processOrder(cfg, res.order);
        continue;
      }
    } catch (err) {
      console.warn(`[poll] ${err.message}`);
    }
    await new Promise(r => setTimeout(r, cfg.pollMs));
  }
}

main().catch(err => {
  console.error('Fatal worker error:', err);
  process.exit(1);
});

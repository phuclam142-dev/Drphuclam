'use strict';
require('../db/loadEnv');
const path = require('path');
const { initDb } = require('../db/database');
const { getTelegramConfig, tgCall, handleUpdate, BOT_COMMANDS } = require('../services/telegramBot');

async function main() {
  const db = await initDb();
  const cfg = await getTelegramConfig(db);
  if (!cfg.botToken) {
    console.error('❌ Chưa cấu hình TELEGRAM_BOT_TOKEN (trong .env hoặc /admin/telegram).');
    process.exit(1);
  }
  const baseUrl = process.env.PUBLIC_BASE_URL || cfg.publicBaseUrl || 'https://bs-ngo-van-phuc-lam-blog-0crb.onrender.com';
  const uploadRoot = process.env.UPLOAD_DIR ? path.resolve(process.env.UPLOAD_DIR) : path.join(__dirname, '..', 'public', 'uploads');

  await tgCall(cfg, 'deleteWebhook', {});
  await tgCall(cfg, 'setMyCommands', { commands: BOT_COMMANDS });

  console.log(`🤖 Telegram Bot polling đang chạy (${baseUrl})...`);
  let offset = 0;
  while (true) {
    try {
      const res = await tgCall(cfg, 'getUpdates', { offset, timeout: 25, allowed_updates: ['message', 'callback_query'] }, { timeoutMs: 35000 });
      if (res && res.ok && Array.isArray(res.result)) {
        for (const upd of res.result) {
          offset = Math.max(offset, upd.update_id + 1);
          await handleUpdate(db, upd, { cfg, baseUrl, uploadRoot }).catch(err => {
            console.error('[tg-poll] update error:', err.message);
          });
        }
      } else {
        await new Promise(r => setTimeout(r, 2000));
      }
    } catch (err) {
      console.warn('[tg-poll]', err.message);
      await new Promise(r => setTimeout(r, 3000));
    }
  }
}

main().catch(err => {
  console.error('Telegram polling fatal:', err);
  process.exit(1);
});

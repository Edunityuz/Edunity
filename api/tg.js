// Telegram bot (@Edunity_bot) uchun bitta manzil:
//   POST /api/tg                -> Telegram yuboradigan yangiliklar (webhook). Kimdir /start bossa, salom xabari yuboriladi.
//   GET  /api/tg                -> (faqat admin) bot hozir qayerga ulanganini ko'rsatadi
//   POST /api/tg {action:"connect"} -> (faqat admin, saytning o'zidan) botni shu manzilga ulaydi (setWebhook)
// Bot tokeni faqat serverda: Vercel -> Settings -> Environment Variables -> TELEGRAM_BOT_TOKEN.
// Webhook maxfiy kaliti tokendan hosil qilinadi, alohida sozlash shart emas.
const crypto = require('crypto');
const L = require('./_lib');
const { adminIds } = require('./stat');

const SITE = 'https://edunity.uz';
const WEBHOOK_PATH = '/api/tg';
// index.html dagi FREE_UNTIL bilan bir xil bo'lishi kerak
const FREE_UNTIL = Date.parse('2027-01-18T00:00:00+05:00');
const MENU_CACHE_MS = 10 * 60 * 1000;

const botToken = () => process.env.TELEGRAM_BOT_TOKEN || '';
const webhookSecret = token => crypto.createHash('sha256').update('edunity-tg-webhook:' + token).digest('hex').slice(0, 48);

async function tg(method, body) {
  const r = await fetch(`https://api.telegram.org/bot${botToken()}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {})
  });
  let data = {};
  try { data = await r.json(); } catch {}
  if (!data.ok) throw L.httpError(502, 'telegram_' + (data.error_code || r.status));
  return data.result;
}

// Pastdagi ko'k tugma (menu button) nomi va manzili. BotFather'da o'zgartirilsa, 10 daqiqada yangilanadi.
let menuCache = null;
async function menuButton() {
  if (menuCache && Date.now() - menuCache.at < MENU_CACHE_MS) return menuCache.value;
  let value = null;
  try {
    const m = await tg('getChatMenuButton', {});
    if (m && m.type === 'web_app' && m.web_app && /^https:\/\//.test(m.web_app.url || '')) {
      value = { text: String(m.text || '').trim().slice(0, 64), url: m.web_app.url };
    }
  } catch {}
  menuCache = { at: Date.now(), value };
  return value;
}

function appUrl(base, ref) {
  if (!ref) return base;
  try { const u = new URL(base); u.searchParams.set('r', ref); return u.toString(); } catch { return base; }
}

function welcomeText(menu, now = Date.now()) {
  const lines = ['Assalomu alaykum! Edunity botiga xush kelibsiz.', ''];
  if (menu && menu.text) {
    lines.push(`Ingliz tili testlarini ochish uchun pastdagi ko‘k «${menu.text}» tugmasini bosing.`);
  } else {
    lines.push('Ingliz tili testlarini ochish uchun pastdagi ko‘k tugmani bosing.');
  }
  lines.push('Yoki shu xabar ostidagi «Testlarni ochish» tugmasini bosing.');
  if (now < FREE_UNTIL) lines.push('', '17-yanvargacha hammasi bepul.');
  return lines.join('\n');
}

async function onUpdate(update) {
  const msg = update && update.message;
  if (!msg || !msg.chat || msg.chat.type !== 'private' || typeof msg.text !== 'string') return;
  const m = /^\/start(?:@\w+)?(?:\s+(\S+))?\s*$/i.exec(msg.text.trim());
  if (!m) return;
  const menu = await menuButton();
  // /start tgkanal1 kabi havoladan kelgan bo'lsa, reklama manbasi saytga ham o'tadi
  const url = appUrl((menu && menu.url) || SITE + '/', L.cleanRef(m[1]));
  await tg('sendMessage', {
    chat_id: msg.chat.id,
    text: welcomeText(menu),
    reply_markup: { inline_keyboard: [[{ text: 'Testlarni ochish', web_app: { url } }]] }
  });
}

async function isAdmin(req) {
  if (!L.dbConfigured()) return false;
  const u = await L.currentUser(req);
  if (!u) return false;
  const r = await L.q(`select provider, provider_id from edunity.users where id = $1`, [u.id]);
  const key = r.rows[0];
  return !!(key && key.provider === 'telegram' && adminIds().includes(String(key.provider_id)));
}

async function status() {
  const token = botToken();
  const target = SITE + WEBHOOK_PATH;
  const info = await tg('getWebhookInfo', {});
  const menu = await menuButton();
  const url = String(info.url || '');
  return {
    connected: url === target,
    // boshqa manzilga ulangan bo'lsa, faqat domenini ko'rsatamiz
    otherHost: url && url !== target ? (() => { try { return new URL(url).host; } catch { return 'boshqa'; } })() : null,
    pending: info.pending_update_count || 0,
    lastError: info.last_error_message ? String(info.last_error_message).slice(0, 200) : null,
    lastErrorAt: info.last_error_date ? new Date(info.last_error_date * 1000).toISOString() : null,
    menuText: menu ? menu.text : null,
    hasToken: !!token
  };
}

const handler = L.handler(async (req, res) => {
  const token = botToken();
  res.setHeader('X-Robots-Tag', 'noindex');

  // Telegram'dan kelgan yangilik
  const secretHeader = req.headers['x-telegram-bot-api-secret-token'];
  if (req.method === 'POST' && secretHeader !== undefined) {
    if (!token) return L.json(res, 503, { error: 'sozlanmagan' });
    const want = Buffer.from(webhookSecret(token));
    const got = Buffer.from(String(secretHeader));
    if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return L.json(res, 401, { error: 'xato' });
    const update = await L.readBody(req);
    try { await onUpdate(update); } catch (e) { console.error('[edunity tg]', e && e.message || e); }
    // Telegram qayta-qayta yubormasligi uchun har doim 200
    return L.json(res, 200, { ok: true });
  }

  // Admin: holat va ulash
  if (req.method !== 'GET' && req.method !== 'POST') return L.json(res, 405, { error: 'method' });
  if (!(await isAdmin(req))) return L.json(res, 404, { error: 'not_found' });
  if (!token) return L.json(res, 200, { hasToken: false });
  if (req.method === 'POST') {
    if (!L.sameOrigin(req)) return L.json(res, 403, { error: 'origin' });
    const b = await L.readBody(req);
    if (b.action !== 'connect') return L.json(res, 400, { error: 'action' });
    await tg('setWebhook', {
      url: SITE + WEBHOOK_PATH,
      secret_token: webhookSecret(token),
      allowed_updates: ['message'],
      drop_pending_updates: true
    });
  }
  return L.json(res, 200, await status());
});

handler.welcomeText = welcomeText;
handler.webhookSecret = webhookSecret;
handler.onUpdate = onUpdate;
module.exports = handler;

// POST /api/auth/telegram-app {initData}
// Sayt @Edunity_bot ichida (Telegram Mini App) ochilganda kirish.
// Telegram Mini App'ga foydalanuvchi ma'lumotini "initData" qilib beradi; uni bot tokeni bilan tekshiramiz
// (https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app).
// Bot tokeni faqat serverda: Vercel -> Settings -> Environment Variables -> TELEGRAM_BOT_TOKEN.
const crypto = require('crypto');
const L = require('../_lib');

const MAX_AGE_SEC = 24 * 3600;

function verifyInitData(initData, botToken, nowSec = Math.floor(Date.now() / 1000)) {
  if (typeof initData !== 'string' || !initData || initData.length > 8192) return null;
  const sp = new URLSearchParams(initData);
  const hash = sp.get('hash');
  if (!hash || !/^[0-9a-f]{64}$/i.test(hash)) return null;
  sp.delete('hash');
  const check = [...sp.entries()].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const calc = crypto.createHmac('sha256', secret).update(check).digest();
  const given = Buffer.from(hash, 'hex');
  if (given.length !== calc.length || !crypto.timingSafeEqual(given, calc)) return null;
  const authDate = Number(sp.get('auth_date'));
  if (!Number.isFinite(authDate) || authDate > nowSec + 300 || nowSec - authDate > MAX_AGE_SEC) return null;
  let user;
  try { user = JSON.parse(sp.get('user') || 'null'); } catch { return null; }
  if (!user || (typeof user.id !== 'number' && typeof user.id !== 'string') || String(user.id) === '') return null;
  return user;
}

const handler = L.handler(async (req, res) => {
  if (req.method !== 'POST') return L.json(res, 405, { error: 'method' });
  if (!L.sameOrigin(req)) return L.json(res, 403, { error: 'origin' });
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !L.dbConfigured()) return L.json(res, 503, { error: 'sozlanmagan' });
  const b = await L.readBody(req);
  const tu = verifyInitData(b.initData, token);
  if (!tu) return L.json(res, 401, { error: 'xato' });
  const u = await L.upsertUser({
    provider: 'telegram',
    providerId: tu.id,
    name: [tu.first_name, tu.last_name].filter(Boolean).join(' ') || null,
    username: tu.username || null,
    email: null,
    photo: typeof tu.photo_url === 'string' && /^https:\/\//.test(tu.photo_url) ? tu.photo_url : null,
    ref: L.refFrom(req, b.ref)
  });
  await L.startSession(req, res, u.id);
  return L.json(res, 200, { ok: true, created: !!u.created });
});

handler.verifyInitData = verifyInitData;
module.exports = handler;

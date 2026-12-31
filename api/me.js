// GET  /api/me            -> kim kirgan (yoki null) va qaysi kirish usullari yoqilgan
// GET  /api/me?lugat=qiyin -> "Qiyinroq so'zlar" (lug'at) skripti: bepul davrda yoki obunachiga to'liq,
//                             qolganlarga faqat mavzu nomlari (so'zlarsiz). vercel.json: /lugat-words-qiyin.js shu yerga yo'naltirilgan.
// POST /api/me {action:"logout"}                       -> chiqish
// POST /api/me {action:"profile", childName, targetSchool} -> farzand ismi va maqsad maktab
const L = require('./_lib');
const P = require('./_pay');

const SCHOOLS = ['', 'prezident', 'xorazmiy', 'ixtisos'];

function sendJs(res, code) {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'private, no-store');
  res.end(code);
}

// So'zlar faqat serverda (api/_data/lugat-qiyin.json). Cheklov yoqilganda obunasizlarga so'zlarsiz mavzular beriladi.
async function lugatQiyin(req, res) {
  const VOCAB = require('./_data/lugat-qiyin.json');
  let open = !P.limitOn();
  if (!open && L.dbConfigured()) {
    const u = await L.currentUser(req);
    if (u) open = (await P.subscription(u.id)).active;
  }
  const list = open ? VOCAB : VOCAB.map(t => ({
    id: t.id, section: t.section, level: t.level, name: t.name, icon: t.icon, color: t.color,
    count: t.words.trim().split('\n').filter(Boolean).length, words: ''
  }));
  return sendJs(res, `window.VOCAB = (window.VOCAB || []).concat(${JSON.stringify(list).replace(/</g, '\\u003c')});${open ? '' : '\nwindow.VOCAB_QIYIN_LOCKED = true;'}\n`);
}

module.exports = L.handler(async (req, res) => {
  const providers = L.providers();
  if (req.method === 'GET') {
    if (new URL(req.url, 'http://x').searchParams.get('lugat') === 'qiyin') return lugatQiyin(req, res);
    if (!L.dbConfigured()) return L.json(res, 200, { user: null, providers, ready: false, limit: false });
    const u = await L.currentUser(req);
    let sub = false, subscription = null, access = null;
    if (u) {
      sub = (await L.q(`select 1 from edunity.subscription_requests where user_id = $1`, [u.id])).rowCount > 0;
      subscription = await P.subscription(u.id);
      access = await P.access(u.id, subscription);
    }
    return L.json(res, 200, { user: L.publicUser(u), waitlist: sub, providers, ready: true, pay: P.enabled(), price: P.price(), limit: P.limitOn(), subscription, access });
  }
  if (req.method !== 'POST') return L.json(res, 405, { error: 'method' });
  if (!L.sameOrigin(req)) return L.json(res, 403, { error: 'origin' });
  const b = await L.readBody(req);
  if (b.action === 'logout') {
    if (L.dbConfigured()) await L.endSession(req, res);
    return L.json(res, 200, { ok: true });
  }
  if (b.action === 'profile') {
    const u = await L.currentUser(req);
    if (!u) return L.json(res, 401, { error: 'login' });
    const child = String(b.childName || '').trim().replace(/\s+/g, ' ').slice(0, 60);
    const school = SCHOOLS.includes(b.targetSchool) ? b.targetSchool : '';
    await L.q(`update edunity.users set child_name = $2, target_school = $3 where id = $1`, [u.id, child || null, school || null]);
    return L.json(res, 200, { ok: true });
  }
  return L.json(res, 400, { error: 'action' });
});

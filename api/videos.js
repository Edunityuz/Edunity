// Test tahlili videolari (yopiq: faqat bepul davrda yoki obunasi faol foydalanuvchilarga).
// Videolar Bunny Stream'da saqlanadi; sayt har safar 4 soatlik imzoli havola beradi,
// shuning uchun havolani boshqaga yuborish foyda bermaydi.
//
// GET  /api/videos               -> videolar ro'yxati (faqat nomlari) va kirish holati
// GET  /api/videos?play=<id>     -> ko'rish uchun imzoli havola (ruxsat bo'lsa)
// GET  /api/videos?admin=1       -> boshqaruv sahifasi uchun ma'lumot (faqat admin)
// POST /api/videos {action: add|update|delete|move, ...}  -> videolarni boshqarish (faqat admin)
//
// Vercel -> Settings -> Environment Variables:
//   BUNNY_STREAM_LIBRARY_ID  - Bunny Stream kutubxona raqami (Library ID)
//   BUNNY_STREAM_TOKEN_KEY   - kutubxona Security bo'limidagi "Token authentication key"
//   BUNNY_STREAM_API_KEY     - kutubxona API kaliti (ixtiyoriy: boshqaruv sahifasida Bunny'dagi videolar ro'yxati chiqadi)
//   EDUNITY_ADMIN_TG_IDS     - videolarni qo'sha oladigan Telegram ID raqam(lar)i, vergul bilan
//   FREE_UNTIL               - ixtiyoriy: bepul davr tugash vaqti (bo'lmasa 2027-01-18 00:00, Toshkent)
const crypto = require('crypto');
const L = require('./_lib');
const P = require('./_pay');

const SCHOOLS = ['', 'prezident', 'xorazmiy', 'ixtisos']; // '' = uchala maktab uchun
const TOPIC_RE = /^[a-z]{0,20}$/;
const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LINK_HOURS = 4;

function conf() {
  const e = process.env;
  const library = String(e.BUNNY_STREAM_LIBRARY_ID || '').trim();
  const key = String(e.BUNNY_STREAM_TOKEN_KEY || '').trim();
  const apiKey = String(e.BUNNY_STREAM_API_KEY || '').trim();
  return { library: /^\d{1,12}$/.test(library) ? library : '', key, apiKey };
}
const enabled = () => { const c = conf(); return !!(c.library && c.key); };

function freeUntil() {
  const t = Date.parse(process.env.FREE_UNTIL || '2027-01-18T00:00:00+05:00');
  return Number.isFinite(t) ? t : 0;
}
const isFree = () => Date.now() < freeUntil();

// 'ok' | 'login' | 'sub'
async function access(u) {
  if (!u) return 'login';
  if (isFree()) return 'ok';
  const s = await P.subscription(u.id);
  return s.active ? 'ok' : 'sub';
}

async function isAdmin(u) {
  if (!u) return { admin: false, myId: null };
  const r = await L.q(`select provider, provider_id from edunity.users where id = $1`, [u.id]);
  const row = r.rows[0];
  const myId = row && row.provider === 'telegram' ? String(row.provider_id) : null;
  const list = String(process.env.EDUNITY_ADMIN_TG_IDS || '').split(/[\s,]+/).filter(Boolean);
  return { admin: !!myId && list.includes(myId), myId };
}

function signedUrl(bunnyId) {
  const c = conf();
  const expires = Math.floor(Date.now() / 1000) + LINK_HOURS * 3600;
  const token = crypto.createHash('sha256').update(c.key + bunnyId + expires).digest('hex');
  return `https://player.mediadelivery.net/embed/${c.library}/${bunnyId}?token=${token}&expires=${expires}&autoplay=true&preload=true&responsive=true`;
}

const pub = v => ({ id: Number(v.id), school: v.school, topic: v.topic, title: v.title, seconds: v.seconds });

async function allVideos() {
  return (await L.q(`select id, school, topic, title, bunny_id, seconds, sort from edunity.videos order by sort, id`)).rows;
}

// Bunny'dagi videolar (boshqaruv sahifasida tanlash uchun)
async function bunnyList() {
  const c = conf();
  if (!c.library || !c.apiKey) return null;
  try {
    const r = await fetch(`https://video.bunnycdn.com/library/${c.library}/videos?page=1&itemsPerPage=100&orderBy=date`, {
      headers: { AccessKey: c.apiKey, Accept: 'application/json' }
    });
    if (!r.ok) return { error: 'bunny_' + r.status, items: [] };
    const d = await r.json();
    return {
      items: (d.items || []).map(v => ({ guid: v.guid, title: v.title, seconds: Math.round(v.length || 0), status: v.status }))
    };
  } catch {
    return { error: 'bunny_unreachable', items: [] };
  }
}

async function bunnySeconds(guid) {
  const c = conf();
  if (!c.library || !c.apiKey) return null;
  try {
    const r = await fetch(`https://video.bunnycdn.com/library/${c.library}/videos/${guid}`, { headers: { AccessKey: c.apiKey, Accept: 'application/json' } });
    if (!r.ok) return null;
    const d = await r.json();
    return Math.round(d.length || 0) || null;
  } catch { return null; }
}

const cleanTitle = t => String(t || '').trim().replace(/\s+/g, ' ').slice(0, 140);

module.exports = L.handler(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'GET') {
    if (!L.dbConfigured()) return L.json(res, 200, { enabled: false, videos: [] });
    const u = await L.currentUser(req);

    if (url.searchParams.get('admin')) {
      const a = await isAdmin(u);
      if (!a.admin) return L.json(res, u ? 403 : 401, { error: u ? 'not_admin' : 'login', myId: a.myId });
      const c = conf();
      return L.json(res, 200, {
        admin: true, enabled: enabled(),
        config: { library: !!c.library, tokenKey: !!c.key, apiKey: !!c.apiKey },
        videos: (await allVideos()).map(v => ({ ...pub(v), bunnyId: v.bunny_id })),
        bunny: await bunnyList()
      });
    }

    const play = url.searchParams.get('play');
    if (play) {
      if (!enabled()) return L.json(res, 503, { error: 'sozlanmagan' });
      if (!/^\d{1,18}$/.test(play)) return L.json(res, 400, { error: 'id' });
      let acc = await access(u);
      if (acc !== 'ok' && u && (await isAdmin(u)).admin) acc = 'ok';
      if (acc !== 'ok') return L.json(res, acc === 'login' ? 401 : 402, { error: acc });
      const r = await L.q(`select bunny_id from edunity.videos where id = $1`, [play]);
      if (!r.rows[0]) return L.json(res, 404, { error: 'topilmadi' });
      return L.json(res, 200, { url: signedUrl(r.rows[0].bunny_id) });
    }

    if (!enabled()) return L.json(res, 200, { enabled: false, videos: [] });
    return L.json(res, 200, { enabled: true, access: await access(u), videos: (await allVideos()).map(pub) });
  }

  if (req.method !== 'POST') return L.json(res, 405, { error: 'method' });
  if (!L.sameOrigin(req)) return L.json(res, 403, { error: 'origin' });
  if (!L.dbConfigured()) return L.json(res, 503, { error: 'db' });
  const u = await L.currentUser(req);
  if (!(await isAdmin(u)).admin) return L.json(res, u ? 403 : 401, { error: u ? 'not_admin' : 'login' });
  const b = await L.readBody(req);
  const school = SCHOOLS.includes(b.school) ? b.school : '';
  const topic = TOPIC_RE.test(String(b.topic || '')) ? String(b.topic || '') : '';
  const title = cleanTitle(b.title);

  if (b.action === 'add') {
    const guid = String(b.bunnyId || '').trim();
    if (!GUID_RE.test(guid)) return L.json(res, 400, { error: 'bunny_id' });
    if (!title) return L.json(res, 400, { error: 'title' });
    const seconds = await bunnySeconds(guid);
    const r = await L.q(
      `insert into edunity.videos (school, topic, title, bunny_id, seconds, sort)
       values ($1, $2, $3, $4, $5, coalesce((select max(sort) + 1 from edunity.videos), 0)) returning id`,
      [school, topic, title, guid, seconds]);
    return L.json(res, 200, { ok: true, id: Number(r.rows[0].id) });
  }

  const id = String(b.id || '');
  if (!/^\d{1,18}$/.test(id)) return L.json(res, 400, { error: 'id' });

  if (b.action === 'update') {
    if (!title) return L.json(res, 400, { error: 'title' });
    await L.q(`update edunity.videos set school = $2, topic = $3, title = $4 where id = $1`, [id, school, topic, title]);
    return L.json(res, 200, { ok: true });
  }
  if (b.action === 'delete') {
    await L.q(`delete from edunity.videos where id = $1`, [id]);
    return L.json(res, 200, { ok: true });
  }
  if (b.action === 'move') {
    // ro'yxatda bir pog'ona yuqoriga yoki pastga
    const rows = await allVideos();
    const i = rows.findIndex(v => String(v.id) === id);
    const j = b.dir === 'up' ? i - 1 : i + 1;
    if (i < 0 || j < 0 || j >= rows.length) return L.json(res, 200, { ok: true });
    [rows[i], rows[j]] = [rows[j], rows[i]];
    for (let k = 0; k < rows.length; k++) await L.q(`update edunity.videos set sort = $2 where id = $1`, [rows[k].id, k]);
    return L.json(res, 200, { ok: true });
  }
  return L.json(res, 400, { error: 'action' });
});

module.exports._test = { signedUrl, access, isFree, conf };

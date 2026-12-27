// GET  /api/results -> kirgan foydalanuvchining oxirgi natijalari
// POST /api/results -> bitta test natijasini saqlash
const L = require('./_lib');
const P = require('./_pay');
const FREE_HISTORY = 3;

const int = (v, lo, hi) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : null; };

module.exports = L.handler(async (req, res) => {
  const u = await L.currentUser(req);
  if (!u) return L.json(res, 401, { error: 'login' });

  if (req.method === 'GET') {
    // bepul cheklov yoqilgan bo'lsa obunasizlarga faqat oxirgi natijalar ko'rinadi
    const a = await P.access(u.id);
    const limit = a.limited ? FREE_HISTORY : 200;
    const total = a.limited ? Number((await L.q(`select count(*)::int as n from edunity.results where user_id = $1`, [u.id])).rows[0].n) : null;
    const r = await L.q(
      `select id, test_id, test_name, correct, total, percent, used_seconds, time_up, breakdown, created_at
         from edunity.results where user_id = $1 order by created_at desc limit $2`, [u.id, limit]);
    return L.json(res, 200, {
      trimmed: a.limited && total > r.rows.length ? total : 0,
      results: r.rows.map(x => ({
        id: Number(x.id), testId: x.test_id, testName: x.test_name, ok: x.correct, n: x.total, pct: x.percent,
        seconds: x.used_seconds, timeUp: x.time_up, by: x.breakdown || {}, at: x.created_at
      }))
    });
  }

  if (req.method !== 'POST') return L.json(res, 405, { error: 'method' });
  if (!L.sameOrigin(req)) return L.json(res, 403, { error: 'origin' });
  const b = await L.readBody(req);
  const list = Array.isArray(b.results) ? b.results.slice(0, 20) : [b];
  let saved = 0;
  for (const x of list) {
    const testId = String(x.testId || '').slice(0, 40);
    const n = int(x.n, 1, 500), ok = int(x.ok, 0, 500);
    if (!/^[a-z0-9_-]+$/i.test(testId) || n === null || ok === null || ok > n) continue;
    const by = {};
    if (x.by && typeof x.by === 'object') {
      Object.entries(x.by).slice(0, 20).forEach(([k, v]) => {
        if (/^[a-z0-9_-]{1,20}$/i.test(k) && v && typeof v === 'object') {
          const vn = int(v.n, 0, 500), vo = int(v.ok, 0, 500);
          if (vn !== null && vo !== null && vo <= vn) by[k] = { ok: vo, n: vn };
        }
      });
    }
    // brauzerda saqlangan (kirishdan oldingi) natija vaqti: oxirgi 7 kun ichida bo'lsa o'shani olamiz
    let at = null;
    const t = Date.parse(x.at || '');
    if (Number.isFinite(t) && t <= Date.now() + 60000 && t > Date.now() - 7 * 86400000) at = new Date(t).toISOString();
    await L.q(
      `insert into edunity.results (user_id, test_id, test_name, correct, total, percent, used_seconds, time_up, breakdown, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, coalesce($10::timestamptz, now()))`,
      [u.id, testId, String(x.testName || '').slice(0, 80) || null, ok, n, Math.round(ok / n * 100),
        int(x.seconds, 0, 6 * 3600), !!x.timeUp, JSON.stringify(by), at]);
    saved++;
  }
  return L.json(res, 200, { ok: true, saved });
});

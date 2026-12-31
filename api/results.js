// GET  /api/results -> kirgan foydalanuvchining oxirgi natijalari
// (natija /api/test-start orqali, server tekshirgandan keyin saqlanadi)
const L = require('./_lib');
const P = require('./_pay');
const FREE_HISTORY = 3;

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

  // Natijalar endi faqat server tekshirgan testdan yoziladi (/api/test-start, action "finish").
  // Brauzerdan ball yuborib natija yozish o'chirilgan: aks holda istalgan odam o'ziga 100% yozib qo'yardi.
  return L.json(res, 405, { error: 'method' });
});

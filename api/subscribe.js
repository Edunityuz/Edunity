// POST /api/subscribe -> obunaga navbatga yozilish (to'lov ulanguncha)
const L = require('./_lib');

module.exports = L.handler(async (req, res) => {
  if (req.method !== 'POST') return L.json(res, 405, { error: 'method' });
  if (!L.sameOrigin(req)) return L.json(res, 403, { error: 'origin' });
  const u = await L.currentUser(req);
  if (!u) return L.json(res, 401, { error: 'login' });
  await L.q(`insert into edunity.subscription_requests (user_id) values ($1) on conflict (user_id) do nothing`, [u.id]);
  return L.json(res, 200, { ok: true, waitlist: true });
});

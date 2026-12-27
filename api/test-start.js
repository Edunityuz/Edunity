// POST /api/test-start {testId} -> testni boshlashga ruxsat (bepul cheklov yoqilgan bo'lsa haftalik sanoq)
const L = require('./_lib');
const P = require('./_pay');

module.exports = L.handler(async (req, res) => {
  if (req.method !== 'POST') return L.json(res, 405, { error: 'method' });
  if (!L.sameOrigin(req)) return L.json(res, 403, { error: 'origin' });
  const u = await L.currentUser(req);
  if (!u) return L.json(res, 401, { error: 'login' });
  const b = await L.readBody(req);
  const testId = String(b.testId || '').slice(0, 40);
  if (!/^[a-z0-9_-]+$/i.test(testId)) return L.json(res, 400, { error: 'testId' });
  const r = await P.startTest(u.id, testId);
  if (!r.ok) return L.json(res, 402, { error: 'limit', resetAt: r.resetAt });
  return L.json(res, 200, { ok: true });
});

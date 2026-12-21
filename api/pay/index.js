// GET  /api/pay                    -> narx, qaysi to'lov usullari yoqilgan, kirgan foydalanuvchining obunasi
// POST /api/pay {provider}          -> yangi to'lov yozuvi va to'lov sahifasiga havola (click | uzum)
const L = require('../_lib');
const P = require('../_pay');

module.exports = L.handler(async (req, res) => {
  if (req.method === 'GET') {
    const out = { price: P.price(), methods: P.enabled(), subscription: null };
    if (L.dbConfigured()) {
      const u = await L.currentUser(req);
      if (u) out.subscription = await P.subscription(u.id);
    }
    return L.json(res, 200, out);
  }
  if (req.method !== 'POST') return L.json(res, 405, { error: 'method' });
  if (!L.sameOrigin(req)) return L.json(res, 403, { error: 'origin' });
  const u = await L.currentUser(req);
  if (!u) return L.json(res, 401, { error: 'login' });
  const b = await L.readBody(req);
  const provider = b.provider === 'click' || b.provider === 'uzum' ? b.provider : null;
  if (!provider || !P.enabled()[provider]) return L.json(res, 400, { error: 'provider' });
  const origin = L.siteOrigin(req);
  const pay = await P.createPayment(u.id, provider);
  const url = provider === 'click' ? P.clickUrl(pay, origin) : await P.uzumRegister(pay, u.id, origin);
  return L.json(res, 200, { ok: true, url });
});

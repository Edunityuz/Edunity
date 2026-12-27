// GET  /api/pay/uzum?p=<to'lov raqami>   -> Uzum to'lov sahifasidan qaytish: holatni Uzum'dan so'rab, saytga qaytaradi
// POST /api/pay/uzum {orderId}           -> Uzum xabarnomasi (agar ulansa): holat yana Uzum'dan so'raladi
const L = require('../_lib');
const P = require('../_pay');

module.exports = L.handler(async (req, res) => {
  if (req.method === 'GET') {
    const url = new URL(req.url, 'http://x');
    const pay = await P.getPayment(url.searchParams.get('p'));
    let st = 'failed';
    try { st = pay ? await P.uzumSync(pay) : 'failed'; } catch { st = 'pending'; }
    const origin = L.siteOrigin(req);
    return L.redirect(res, `${origin}/?tolov=${st === 'paid' ? 'ok' : st === 'pending' ? 'kutilmoqda' : 'xato'}`);
  }
  if (req.method !== 'POST') return L.json(res, 405, { error: 'method' });
  const b = await L.readBody(req);
  const orderId = String(b.orderId || (b.result && b.result.orderId) || '').slice(0, 100);
  if (!orderId) return L.json(res, 400, { error: 'orderId' });
  const r = await L.q(`select * from edunity.payments where provider = 'uzum' and provider_order_id = $1`, [orderId]);
  if (r.rows[0]) await P.uzumSync(r.rows[0]);
  return L.json(res, 200, { ok: true });
});

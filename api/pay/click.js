// POST /api/pay/click -> Click SHOP-API: Prepare (action=0) va Complete (action=1).
// Click kabinetida "Prepare URL" va "Complete URL" sifatida shu manzil yoziladi: https://edunity.uz/api/pay/click
const crypto = require('crypto');
const L = require('../_lib');
const P = require('../_pay');

const md5 = s => crypto.createHash('md5').update(s).digest('hex');

// Click formani application/x-www-form-urlencoded ko'rinishida yuboradi
async function formBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  let raw = '';
  if (typeof req.body === 'string') raw = req.body;
  else if (Buffer.isBuffer(req.body)) raw = req.body.toString('utf8');
  else {
    const chunks = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > 16 * 1024) break; chunks.push(c); }
    raw = Buffer.concat(chunks).toString('utf8');
  }
  if (raw.trim().startsWith('{')) { try { return JSON.parse(raw); } catch { return {}; } }
  return Object.fromEntries(new URLSearchParams(raw));
}

const reply = (res, b, error, note, extra) => L.json(res, 200, Object.assign({
  click_trans_id: b.click_trans_id !== undefined ? Number(b.click_trans_id) : null,
  merchant_trans_id: b.merchant_trans_id !== undefined ? String(b.merchant_trans_id) : null,
  error, error_note: note
}, extra || {}));

module.exports = L.handler(async (req, res) => {
  if (req.method !== 'POST') return L.json(res, 405, { error: 'method' });
  const c = P.clickConf();
  const b = await formBody(req);
  if (!c) return reply(res, b, -8, 'Not configured');

  const action = String(b.action);
  const s = (v) => (v === undefined || v === null ? '' : String(v));
  const signBase = action === '1'
    ? s(b.click_trans_id) + s(b.service_id) + c.secret + s(b.merchant_trans_id) + s(b.merchant_prepare_id) + s(b.amount) + s(b.action) + s(b.sign_time)
    : s(b.click_trans_id) + s(b.service_id) + c.secret + s(b.merchant_trans_id) + s(b.amount) + s(b.action) + s(b.sign_time);
  const want = md5(signBase);
  const got = s(b.sign_string).toLowerCase();
  if (got.length !== want.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want))) return reply(res, b, -1, 'SIGN CHECK FAILED');
  if (s(b.service_id) !== c.serviceId) return reply(res, b, -8, 'Error in request from click');
  if (action !== '0' && action !== '1') return reply(res, b, -3, 'Action not found');

  const pay = await P.getPayment(b.merchant_trans_id);
  if (!pay || pay.provider !== 'click') return reply(res, b, -5, 'Order does not exist');
  if (Math.abs(Number(b.amount) - pay.amount) > 0.001) return reply(res, b, -2, 'Incorrect parameter amount');

  if (action === '0') {
    if (pay.status === 'paid') return reply(res, b, -4, 'Already paid');
    if (pay.status === 'cancelled') return reply(res, b, -9, 'Transaction cancelled');
    await P.setStatus(pay.id, 'prepared', { transId: b.click_trans_id });
    return reply(res, b, 0, 'Success', { merchant_prepare_id: Number(pay.id) });
  }

  // Complete
  if (s(b.merchant_prepare_id) !== String(pay.id)) return reply(res, b, -6, 'Transaction does not exist');
  if (pay.status === 'paid') return reply(res, b, -4, 'Already paid', { merchant_confirm_id: Number(pay.id) });
  if (pay.status === 'cancelled') return reply(res, b, -9, 'Transaction cancelled');
  if (Number(b.error) < 0) {
    await P.setStatus(pay.id, 'cancelled', { transId: b.click_trans_id });
    return reply(res, b, -9, 'Transaction cancelled');
  }
  await P.markPaid(pay.id, { transId: b.click_trans_id, info: { clickPaydocId: s(b.click_paydoc_id) } });
  return reply(res, b, 0, 'Success', { merchant_confirm_id: Number(pay.id) });
});

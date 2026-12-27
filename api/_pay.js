// To'lov uchun umumiy kod: narx, sozlamalar, to'lov yozuvi va obunani faollashtirish.
// Kalitlar faqat Vercel muhit o'zgaruvchilarida turadi, kodda emas.
//
// Click:  CLICK_SERVICE_ID, CLICK_MERCHANT_ID, CLICK_SECRET_KEY (CLICK_MERCHANT_USER_ID ixtiyoriy)
// Uzum:   UZUM_API_URL, UZUM_TERMINAL_ID, UZUM_API_KEY
// Narx:   PRICE_SUM (so'mda, bo'lmasa 59000)
const L = require('./_lib');

const price = () => {
  const n = Math.round(Number(process.env.PRICE_SUM || 59000));
  return Number.isFinite(n) && n >= 1000 ? n : 59000;
};

function clickConf() {
  const e = process.env;
  if (!(e.CLICK_SERVICE_ID && e.CLICK_MERCHANT_ID && e.CLICK_SECRET_KEY)) return null;
  return {
    serviceId: String(e.CLICK_SERVICE_ID).trim(),
    merchantId: String(e.CLICK_MERCHANT_ID).trim(),
    secret: String(e.CLICK_SECRET_KEY).trim(),
    merchantUserId: e.CLICK_MERCHANT_USER_ID ? String(e.CLICK_MERCHANT_USER_ID).trim() : ''
  };
}

function uzumConf() {
  const e = process.env;
  if (!(e.UZUM_API_URL && e.UZUM_TERMINAL_ID && e.UZUM_API_KEY)) return null;
  return {
    url: String(e.UZUM_API_URL).trim().replace(/\/+$/, ''),
    terminalId: String(e.UZUM_TERMINAL_ID).trim(),
    apiKey: String(e.UZUM_API_KEY).trim()
  };
}

const enabled = () => ({ click: !!clickConf(), uzum: !!uzumConf() });

async function createPayment(userId, provider) {
  const r = await L.q(
    `insert into edunity.payments (user_id, provider, amount) values ($1, $2, $3) returning id, amount`,
    [userId, provider, price()]);
  return { id: Number(r.rows[0].id), amount: Number(r.rows[0].amount) };
}

async function getPayment(id) {
  if (!/^\d{1,18}$/.test(String(id))) return null;
  const r = await L.q(`select * from edunity.payments where id = $1`, [String(id)]);
  return r.rows[0] || null;
}

// To'lov "to'landi" bo'ladi va obuna muddati uzayadi. Ikki marta chaqirilsa ham faqat bir marta uzaytiradi.
async function markPaid(id, extra) {
  const r = await L.q(
    `with p as (
       update edunity.payments
          set status = 'paid', paid_at = now(),
              provider_trans_id = coalesce($2, provider_trans_id),
              info = coalesce(info, '{}'::jsonb) || coalesce($3::jsonb, '{}'::jsonb)
        where id = $1 and status <> 'paid'
        returning user_id, months
     ),
     s as (
       update edunity.subscriptions sub
          set paid_until = greatest(sub.paid_until, now()) + make_interval(months => p.months), updated_at = now()
         from p where sub.user_id = p.user_id
        returning sub.user_id, sub.paid_until
     ),
     i as (
       insert into edunity.subscriptions (user_id, paid_until)
       select user_id, now() + make_interval(months => months) from p
        where not exists (select 1 from s)
       on conflict (user_id) do nothing
       returning user_id, paid_until
     )
     select user_id, paid_until from s union all select user_id, paid_until from i`,
    [String(id), extra && extra.transId ? String(extra.transId) : null, extra && extra.info ? JSON.stringify(extra.info) : null]);
  if (!r.rows[0]) return null;
  // obuna tarixida ko'rinishi uchun (qo'lda berilganlar bilan bir joyda)
  await L.q(`insert into edunity.subscription_log (user_id, action, paid_until) values ($1, 'tolov', $2)`,
    [r.rows[0].user_id, r.rows[0].paid_until]).catch(e => console.error('[edunity pay] log', e.message));
  return r.rows[0].paid_until;
}

async function setStatus(id, status, extra) {
  await L.q(
    `update edunity.payments
        set status = $2,
            provider_trans_id = coalesce($3, provider_trans_id),
            provider_order_id = coalesce($4, provider_order_id)
      where id = $1 and status <> 'paid'`,
    [String(id), status, extra && extra.transId ? String(extra.transId) : null, extra && extra.orderId ? String(extra.orderId) : null]);
}

async function subscription(userId) {
  const r = await L.q(`select paid_until from edunity.subscriptions where user_id = $1`, [userId]);
  const until = r.rows[0] ? r.rows[0].paid_until : null;
  return { active: !!until && new Date(until) > new Date(), until };
}

/* ---------- Uzum ---------- */
// DIQQAT: so'rov maydonlari Uzum'ning ochiq misollari asosida yozilgan (rasmiy hujjat bu yerdan ochilmadi).
// Uzum kalitlarni berganda ularning rasmiy hujjati bilan solishtirib, sinov muhitida tekshiriladi.
async function uzumCall(path, body) {
  const c = uzumConf();
  if (!c) throw L.httpError(503, 'uzum_not_configured');
  const r = await fetch(c.url + path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Content-Language': 'uz-UZ',
      'X-Terminal-Id': c.terminalId,
      'X-Api-Key': c.apiKey
    },
    body: JSON.stringify(body)
  });
  let data = null;
  try { data = await r.json(); } catch {}
  if (!r.ok || !data || (data.errorCode !== undefined && Number(data.errorCode) !== 0)) {
    console.error('[edunity uzum]', path, r.status, data && (data.errorCode || data.message));
    throw L.httpError(502, 'uzum_error');
  }
  return data.result || data;
}

async function uzumRegister(pay, userId, origin) {
  const back = `${origin}/api/pay/uzum?p=${pay.id}`;
  const res = await uzumCall('/api/v1/payment/register', {
    amount: Number(pay.amount) * 100, // tiyinda
    currency: 860,
    clientId: String(userId),
    orderNumber: String(pay.id),
    paymentDetails: 'Edunity: oylik obuna',
    successUrl: back,
    failureUrl: back + '&f=1',
    viewType: 'REDIRECT',
    sessionTimeoutSecs: 1800,
    paymentParams: { payType: 'TWO_STEP', isAutoComplete: true }
  });
  if (!res.orderId || !res.paymentRedirectUrl) throw L.httpError(502, 'uzum_bad_reply');
  await setStatus(pay.id, 'created', { orderId: res.orderId });
  return res.paymentRedirectUrl;
}

// To'lov holatini Uzum'dan so'rab, to'langan bo'lsa obunani yoqadi. Qaytgan sahifa ma'lumotiga ishonmaymiz.
async function uzumSync(pay) {
  if (!pay || !pay.provider_order_id || pay.provider !== 'uzum') return pay && pay.status;
  if (pay.status === 'paid') return 'paid';
  const st = await uzumCall('/api/v1/payment/getOrderStatus', { orderId: pay.provider_order_id });
  const status = String(st.status || '').toUpperCase();
  const amount = Number(st.completedAmount || st.totalAmount || st.amount || 0);
  if ((status === 'COMPLETED' || status === 'PAID') && amount === Number(pay.amount) * 100) {
    await markPaid(pay.id, { info: { uzumStatus: status } });
    return 'paid';
  }
  if (['DECLINED', 'CANCELLED', 'FAILED', 'REVERSED', 'REFUNDED'].includes(status)) {
    await setStatus(pay.id, 'failed');
    return 'failed';
  }
  return 'pending';
}

/* ---------- Click ---------- */
function clickUrl(pay, origin) {
  const c = clickConf();
  if (!c) throw L.httpError(503, 'click_not_configured');
  const u = new URL('https://my.click.uz/services/pay');
  u.searchParams.set('service_id', c.serviceId);
  u.searchParams.set('merchant_id', c.merchantId);
  if (c.merchantUserId) u.searchParams.set('merchant_user_id', c.merchantUserId);
  u.searchParams.set('amount', Number(pay.amount).toFixed(2));
  u.searchParams.set('transaction_param', String(pay.id));
  u.searchParams.set('return_url', `${origin}/?tolov=click`);
  return u.toString();
}

/* ---------- bepul cheklov ---------- */
// Obunasizlar haftasiga jami 1 ta test yechadi (uchala maktab bo'yicha birga).
// Cheklov bepul davr tugashi bilan o'zi yoqiladi: FREE_UNTIL (standart 2027-01-18 00:00 Toshkent, ya'ni 17-yanvar oxiri).
// Bu sana index.html dagi FREE_UNTIL bilan bir xil bo'lishi kerak: biri surilsa, ikkinchisini ham suring.
// Vercel -> Settings -> Environment Variables -> FREE_LIMIT: "on" = hozirdan yoqish, "off" = butunlay o'chirish, bo'lmasa sana bo'yicha.
// Obunachilarda (to'lagan yoki /stat sahifasidan qo'lda obuna berilgan) cheklov yo'q.
// Hafta dushanba 00:00 dan (Toshkent vaqti) boshlanadi.
const FREE_PER_WEEK = 1;
const FREE_UNTIL = Date.parse(process.env.FREE_UNTIL || '2027-01-18T00:00:00+05:00');
function limitOn() {
  const f = String(process.env.FREE_LIMIT || '').trim().toLowerCase();
  if (/^(1|on|yes|true|ha)$/.test(f)) return true;
  if (/^(0|off|no|false|yoq|yo'q)$/.test(f)) return false;
  return Number.isFinite(FREE_UNTIL) && Date.now() >= FREE_UNTIL;
}
// Cheklov qachon o'zi yoqiladi (admin sahifasi uchun); FREE_LIMIT bilan qo'lda boshqarilsa null
const limitFrom = () => (String(process.env.FREE_LIMIT || '').trim() || !Number.isFinite(FREE_UNTIL)) ? null : new Date(FREE_UNTIL).toISOString();
const WEEK_START = `(date_trunc('week', now() at time zone 'Asia/Tashkent') at time zone 'Asia/Tashkent')`;

// Kirgan foydalanuvchi uchun: cheklov bormi, shu hafta nechta test yechilgan (jami va har maktab bo'yicha), hafta qachon yangilanadi
async function access(userId, sub) {
  const s = sub || await subscription(userId);
  const limited = limitOn() && !s.active;
  const out = { limited, freePerWeek: FREE_PER_WEEK, used: {}, usedTotal: 0, resetAt: null };
  if (!limited) return out;
  const r = await L.q(
    `select test_id, count(*)::int as n, ${WEEK_START} + interval '7 days' as reset
       from edunity.test_starts where user_id = $1 and started_at >= ${WEEK_START}
      group by test_id`, [userId]);
  r.rows.forEach(x => { out.used[x.test_id] = Number(x.n); out.usedTotal += Number(x.n); out.resetAt = x.reset; });
  if (!out.resetAt) out.resetAt = (await L.q(`select ${WEEK_START} + interval '7 days' as reset`)).rows[0].reset;
  return out;
}

// Testni boshlash: ruxsat bo'lsa yozib qo'yadi. Ruxsat yo'q bo'lsa { ok: false, resetAt }.
async function startTest(userId, testId) {
  const s = await subscription(userId);
  if (!limitOn() || s.active) return { ok: true };
  // haftalik sanoq uchala maktab uchun umumiy; tekshirish va yozish bitta so'rovda
  const r = await L.q(
    `insert into edunity.test_starts (user_id, test_id)
     select $1, $2
      where (select count(*) from edunity.test_starts where user_id = $1 and started_at >= ${WEEK_START}) < $3
     returning id`, [userId, testId, FREE_PER_WEEK]);
  if (r.rowCount) return { ok: true };
  const a = await access(userId, s);
  return { ok: false, resetAt: a.resetAt };
}

/* ---------- qo'lda obuna (admin, /stat sahifasi) ---------- */
// Karta orqali to'lagan o'quvchiga obunani qo'lda yoqish, uzaytirish yoki bekor qilish. Har bir amal subscription_log ga yoziladi.
const MAX_GRANT_DAYS = 400;

async function grant(userId, days, adminTg) {
  const d = Math.round(Number(days));
  if (!Number.isFinite(d) || d < 1 || d > MAX_GRANT_DAYS) throw L.httpError(400, 'days');
  const before = await subscription(userId);
  const r = await L.q(
    `insert into edunity.subscriptions (user_id, paid_until) values ($1, now() + make_interval(days => $2))
     on conflict (user_id) do update
       set paid_until = greatest(edunity.subscriptions.paid_until, now()) + make_interval(days => $2), updated_at = now()
     returning paid_until`, [userId, d]);
  const until = r.rows[0].paid_until;
  await L.q(`insert into edunity.subscription_log (user_id, action, days, paid_until, admin_tg) values ($1, $2, $3, $4, $5)`,
    [userId, before.active ? 'uzaytirildi' : 'berildi', d, until, adminTg || null]);
  return until;
}

async function revoke(userId, adminTg) {
  const r = await L.q(
    `update edunity.subscriptions set paid_until = now(), updated_at = now()
      where user_id = $1 and paid_until > now() returning paid_until`, [userId]);
  if (r.rowCount) {
    await L.q(`insert into edunity.subscription_log (user_id, action, days, paid_until, admin_tg) values ($1, 'bekor', null, $2, $3)`,
      [userId, r.rows[0].paid_until, adminTg || null]);
  }
  return !!r.rowCount;
}

async function subLog(userId, limit = 20) {
  const r = await L.q(
    `select action, days, paid_until, created_at from edunity.subscription_log
      where user_id = $1 order by created_at desc, id desc limit $2`, [userId, limit]);
  return r.rows.map(x => ({ action: x.action, days: x.days, until: x.paid_until, at: x.created_at }));
}

module.exports = {
  access, startTest, limitOn, limitFrom, FREE_PER_WEEK, grant, revoke, subLog, MAX_GRANT_DAYS,
  price, clickConf, uzumConf, enabled, createPayment, getPayment, markPaid, setStatus, subscription,
  uzumRegister, uzumSync, clickUrl
};

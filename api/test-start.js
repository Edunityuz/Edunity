// POST /api/test-start {testId}
//   -> testni boshlash: bepul cheklovni tekshiradi, urinish yozuvini ochadi va javobsiz savollarni beradi
// POST /api/test-start {action:"finish", attemptId, answers:[0..3|null], timeUp}
//   -> testni yakunlash: javoblarni server tekshiradi, natijani saqlaydi, to'g'ri javoblar va izohlarni qaytaradi
// Ikkalasi bitta faylda: Vercel bepul rejasida funksiyalar soni cheklangan.
const L = require('./_lib');
const P = require('./_pay');
const T = require('./_tests');

// Savollar bazasini skript bilan ko'chirib olishni sekinlashtirish uchun: bir kishiga sutkasiga ko'pi bilan shuncha urinish
const MAX_ATTEMPTS_PER_DAY = 30;

async function start(req, res, u, b) {
  const testId = String(b.testId || '').slice(0, 40);
  const t = /^[a-z0-9_-]+$/i.test(testId) ? T.byId(testId) : null;
  if (!t) return L.json(res, 400, { error: 'testId' });
  const day = await L.q(`select count(*)::int as n from edunity.test_attempts where user_id = $1 and started_at > now() - interval '1 day'`, [u.id]);
  if (day.rows[0].n >= MAX_ATTEMPTS_PER_DAY) return L.json(res, 429, { error: 'too_many' });
  const r = await P.startTest(u.id, testId);
  if (!r.ok) return L.json(res, 402, { error: 'limit', resetAt: r.resetAt });
  const qs = T.pick(t);
  const key = qs.map(i => t.questions[i].answer);
  // eski (2 kundan oshgan) urinish yozuvlari kerak emas: natija results jadvalida qoladi
  await L.q(`delete from edunity.test_attempts where user_id = $1 and started_at < now() - interval '2 days'`, [u.id]);
  const a = await L.q(
    `insert into edunity.test_attempts (user_id, test_id, ver, qs, answer_key) values ($1, $2, $3, $4, $5) returning id`,
    [u.id, t.id, T.VERSION, JSON.stringify(qs), JSON.stringify(key)]);
  return L.json(res, 200, {
    ok: true,
    attemptId: String(a.rows[0].id),
    minutes: t.minutes,
    questions: qs.map(i => T.publicQuestion(t.questions[i])),
    passages: T.publicPassages(t, qs)
  });
}

async function finish(req, res, u, b) {
  const id = /^\d{1,18}$/.test(String(b.attemptId || '')) ? String(b.attemptId) : null;
  if (!id) return L.json(res, 400, { error: 'attempt' });
  // bitta urinish faqat bir marta yakunlanadi
  const r = await L.q(
    `update edunity.test_attempts set finished_at = now()
      where id = $1 and user_id = $2 and finished_at is null
      returning test_id, ver, qs, answer_key, extract(epoch from (now() - started_at))::int as secs`, [id, u.id]);
  const a = r.rows[0];
  if (!a) return L.json(res, 404, { error: 'attempt' });
  const t = T.byId(a.test_id);
  const key = a.answer_key;
  const answers = Array.isArray(b.answers) ? b.answers : [];
  const sameVer = t && a.ver === T.VERSION;
  const by = {};
  let ok = 0;
  key.forEach((k, i) => {
    const q = sameVer ? t.questions[a.qs[i]] : null;
    const type = q ? q.type : 'boshqa';
    by[type] = by[type] || { ok: 0, n: 0 };
    by[type].n++;
    const v = answers[i];
    if (Number.isInteger(v) && v === k) { ok++; by[type].ok++; }
  });
  const n = key.length;
  const limitSec = (t ? t.minutes : 60) * 60;
  const seconds = Math.min(a.secs, limitSec);
  const timeUp = !!b.timeUp || a.secs >= limitSec;
  await L.q(
    `insert into edunity.results (user_id, test_id, test_name, correct, total, percent, used_seconds, time_up, breakdown)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [u.id, a.test_id, t ? t.name : null, ok, n, n ? Math.round(ok / n * 100) : 0, seconds, timeUp, JSON.stringify(by)]);
  return L.json(res, 200, {
    ok: true, correct: ok, total: n, by, seconds, timeUp,
    key,
    notes: sameVer ? a.qs.map(i => t.questions[i].note || '') : null,
    types: sameVer ? a.qs.map(i => t.questions[i].type) : null
  });
}

module.exports = L.handler(async (req, res) => {
  if (req.method !== 'POST') return L.json(res, 405, { error: 'method' });
  if (!L.sameOrigin(req)) return L.json(res, 403, { error: 'origin' });
  if (!L.dbConfigured()) return L.json(res, 503, { error: 'sozlanmagan' });
  const u = await L.currentUser(req);
  if (!u) return L.json(res, 401, { error: 'login' });
  const b = await L.readBody(req);
  if (b.action === 'finish') return finish(req, res, u, b);
  return start(req, res, u, b);
});

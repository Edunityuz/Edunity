// GET  /api/stat?royxat=1&offset=0 -> ro'yxatdan o'tganlar ro'yxati, eng yangisi birinchi (faqat admin)
//      qo'shimcha: &q=ism yoki @username (qidirish), &obuna=1 (faqat obunasi faollar)
// GET  /api/stat?tarix=ID -> bitta foydalanuvchining obuna tarixi (faqat admin)
// GET  /api/stat      -> maxfiy statistika (faqat ADMIN_TELEGRAM_IDS dagi Telegram akkauntlar uchun)
// POST /api/stat {r}  -> brauzerning kunlik tashrifi (r = reklama havolasi belgisi yoki bo'sh)
// POST /api/stat {action:"obuna", userId, days}  -> qo'lda obuna berish yoki uzaytirish (faqat admin)
// POST /api/stat {action:"bekor", userId}        -> obunani hozirdan to'xtatish (faqat admin)
// Tashriflar faqat son sifatida saqlanadi: IP, ism yoki boshqa shaxsiy ma'lumot yozilmaydi.
const L = require('./_lib');
const P = require('./_pay');

const TZ = 'Asia/Tashkent';
const TESTS = { prezident: 'Prezident maktabi', xorazmiy: 'Al-Xorazmiy maktabi', ixtisos: 'Ixtisoslashgan maktab' };
const MAX_SOURCES_PER_DAY = 200;

// Vercel -> Settings -> Environment Variables -> ADMIN_TELEGRAM_IDS = "123456789" (bir nechta bo'lsa vergul bilan)
function adminIds() {
  return String(process.env.ADMIN_TELEGRAM_IDS || '').split(/[\s,]+/).map(s => s.trim()).filter(s => /^\d{3,20}$/.test(s));
}

async function userKey(u) {
  const r = await L.q(`select provider, provider_id from edunity.users where id = $1`, [u.id]);
  return r.rows[0] || null;
}

async function visit(req, res, b) {
  if (!L.sameOrigin(req)) return L.json(res, 403, { error: 'origin' });
  if (!L.dbConfigured()) return L.json(res, 200, { ok: false });
  let src = L.cleanRef(b.r) || '';
  if (src) {
    // begona belgilar bilan jadvalni to'ldirib yubormaslik uchun: kuniga ko'pi bilan 200 xil manba
    const r = await L.q(
      `select exists (select 1 from edunity.visits where day = (now() at time zone '${TZ}')::date and source = $1) as known,
              (select count(*) from edunity.visits where day = (now() at time zone '${TZ}')::date)::int as cnt`, [src]);
    if (!r.rows[0].known && r.rows[0].cnt >= MAX_SOURCES_PER_DAY) src = 'boshqa';
  }
  await L.q(
    `insert into edunity.visits (day, source, n) values ((now() at time zone '${TZ}')::date, $1, 1)
     on conflict (day, source) do update set n = edunity.visits.n + 1`, [src]);
  return L.json(res, 200, { ok: true });
}

async function stats() {
  const today = `(now() at time zone '${TZ}')::date`;
  const d = col => `(${col} at time zone '${TZ}')::date`;
  const [users, active, tests, wait, days, sources, visits, subs] = await Promise.all([
    L.q(`select count(*)::int as total,
                count(*) filter (where ${d('created_at')} = ${today})::int as today,
                count(*) filter (where ${d('created_at')} > ${today} - 7)::int as week
           from edunity.users`),
    L.q(`select count(distinct uid) filter (where ${d('t')} = ${today})::int as today,
                count(distinct uid) filter (where ${d('t')} > ${today} - 7)::int as week
           from (select user_id as uid, created_at as t from edunity.results
                 union all select id, last_login from edunity.users) a
          where t > now() - interval '8 days'`),
    L.q(`select test_id, count(*)::int as total,
                count(*) filter (where ${d('created_at')} = ${today})::int as today,
                count(*) filter (where ${d('created_at')} > ${today} - 7)::int as week,
                count(distinct user_id)::int as people,
                round(avg(percent))::int as avg
           from edunity.results group by test_id order by total desc`),
    L.q(`select count(*)::int as n from edunity.subscription_requests`),
    L.q(`select to_char(g.day, 'YYYY-MM-DD') as day,
                coalesce((select sum(n) from edunity.visits v where v.day = g.day), 0)::int as visits,
                (select count(*) from edunity.users u where ${d('u.created_at')} = g.day)::int as signups,
                (select count(*) from edunity.results r where ${d('r.created_at')} = g.day)::int as tests
           from generate_series(${today} - 13, ${today}, interval '1 day') as g(day)
          order by g.day`),
    L.q(`with v as (
           select source, sum(n)::int as visits, sum(n) filter (where day > ${today} - 7)::int as visits_week
             from edunity.visits where source <> '' group by source
         ), u as (
           select ref as source, count(*)::int as signups,
                  count(*) filter (where exists (select 1 from edunity.results r where r.user_id = users.id))::int as solvers
             from edunity.users where ref is not null group by ref
         )
         select coalesce(v.source, u.source) as source, coalesce(v.visits, 0) as visits,
                coalesce(v.visits_week, 0) as visits_week, coalesce(u.signups, 0) as signups, coalesce(u.solvers, 0) as solvers
           from v full join u on u.source = v.source
          order by coalesce(v.visits, 0) + coalesce(u.signups, 0) * 10 desc limit 100`),
    L.q(`select coalesce(sum(n) filter (where day = ${today}), 0)::int as today,
                coalesce(sum(n) filter (where day > ${today} - 7), 0)::int as week,
                coalesce(sum(n), 0)::int as total,
                coalesce(sum(n) filter (where source = ''), 0)::int as direct,
                to_char(min(day), 'YYYY-MM-DD') as since
           from edunity.visits`),
    L.q(`select count(*) filter (where paid_until > now())::int as active from edunity.subscriptions`)
  ]);
  const direct = await L.q(`select count(*)::int as n from edunity.users where ref is null`);
  return {
    at: new Date().toISOString(),
    users: users.rows[0],
    active: active.rows[0],
    waitlist: wait.rows[0].n,
    subs: subs.rows[0].active,
    limitOn: P.limitOn(),
    limitFrom: P.limitFrom(),
    visits: visits.rows[0],
    tests: tests.rows.map(t => ({ id: t.test_id, name: TESTS[t.test_id] || t.test_id, total: t.total, today: t.today, week: t.week, people: t.people, avg: t.avg })),
    days: days.rows,
    sources: sources.rows,
    directSignups: direct.rows[0].n
  };
}

const LIST_PAGE = 50;
const SCHOOL_NAMES = { prezident: 'Prezident', xorazmiy: 'Al-Xorazmiy', ixtisos: 'Ixtisoslashgan' };

const likeArg = v => '%' + v.replace(/[\\%_]/g, c => '\\' + c) + '%';

async function userList(offset, query, onlySubs) {
  const where = [], args = [];
  const qs = String(query || '').trim().replace(/^@/, '').slice(0, 60);
  if (qs) {
    args.push(likeArg(qs));
    where.push(`(u.name ilike $${args.length} or u.username ilike $${args.length} or u.child_name ilike $${args.length})`);
  }
  if (onlySubs) where.push(`s.paid_until > now()`);
  const w = where.length ? 'where ' + where.join(' and ') : '';
  const from = `from edunity.users u left join edunity.subscriptions s on s.user_id = u.id ${w}`;
  const [rows, total] = await Promise.all([
    L.q(`select ${USER_COLS} ${from}
          order by ${onlySubs ? 's.paid_until asc,' : ''} u.created_at desc, u.id desc
          limit $${args.length + 1} offset $${args.length + 2}`, [...args, LIST_PAGE, offset]),
    L.q(`select count(*)::int as n ${from}`, args)
  ]);
  return {
    total: total.rows[0].n,
    offset,
    pageSize: LIST_PAGE,
    users: rows.rows.map(userOut)
  };
}

const USER_COLS = `u.id, u.name, u.username, u.child_name, u.target_school, u.ref, u.created_at, u.last_login, s.paid_until,
  (select count(*) from edunity.results r where r.user_id = u.id)::int as tests,
  (select round(avg(r.percent))::int from edunity.results r where r.user_id = u.id) as avg,
  exists (select 1 from edunity.subscription_requests q where q.user_id = u.id) as waitlist`;

function userOut(u) {
  return {
    id: Number(u.id), name: u.name || '', username: u.username || '', child: u.child_name || '',
    school: SCHOOL_NAMES[u.target_school] || '', ref: u.ref || '',
    since: u.created_at, lastLogin: u.last_login, tests: u.tests, avg: u.avg,
    waitlist: u.waitlist, subUntil: u.paid_until || null
  };
}

async function oneUser(id) {
  const r = await L.q(`select ${USER_COLS} from edunity.users u left join edunity.subscriptions s on s.user_id = u.id where u.id = $1`, [id]);
  return r.rows[0] ? userOut(r.rows[0]) : null;
}

const userId = v => (/^\d{1,18}$/.test(String(v ?? '')) ? String(v) : null);

// Kirgan odam adminmi: Telegram raqami ADMIN_TELEGRAM_IDS ro'yxatida bo'lishi kerak
async function admin(req) {
  const u = await L.currentUser(req);
  if (!u) return { status: 401 };
  const key = await userKey(u);
  const ids = adminIds();
  if (key && key.provider === 'telegram' && ids.includes(String(key.provider_id))) return { ok: true, tg: String(key.provider_id) };
  // Sozlash bosqichi: ro'yxat hali bo'sh bo'lsa, kirgan odamga o'z Telegram raqamini ko'rsatamiz
  return { status: 404, yourId: !ids.length && key && key.provider === 'telegram' ? String(key.provider_id) : null };
}

async function adminAction(req, res, b) {
  if (!L.sameOrigin(req)) return L.json(res, 403, { error: 'origin' });
  if (!L.dbConfigured()) return L.json(res, 404, { error: 'not_found' });
  const a = await admin(req);
  if (!a.ok) return L.json(res, a.status, { error: a.status === 401 ? 'login' : 'not_found' });
  const id = userId(b.userId);
  if (!id || !(await oneUser(id))) return L.json(res, 404, { error: 'user' });
  if (b.action === 'obuna') await P.grant(id, b.days, a.tg);
  else await P.revoke(id, a.tg);
  return L.json(res, 200, { ok: true, user: await oneUser(id), log: await P.subLog(id) });
}

module.exports = L.handler(async (req, res) => {
  if (req.method === 'POST') {
    const b = await L.readBody(req);
    if (b && (b.action === 'obuna' || b.action === 'bekor')) return adminAction(req, res, b);
    return visit(req, res, b || {});
  }
  if (req.method !== 'GET') return L.json(res, 405, { error: 'method' });
  res.setHeader('X-Robots-Tag', 'noindex');
  if (!L.dbConfigured()) return L.json(res, 404, { error: 'not_found' });
  const a = await admin(req);
  if (!a.ok) {
    if (a.status === 401) return L.json(res, 401, { error: 'login' });
    const body = { error: 'not_found' };
    if (a.yourId) body.yourId = a.yourId;
    return L.json(res, 404, body);
  }
  const sp = new URL(req.url, 'http://x').searchParams;
  if (sp.has('tarix')) {
    const id = userId(sp.get('tarix'));
    const u = id && await oneUser(id);
    if (!u) return L.json(res, 404, { error: 'user' });
    return L.json(res, 200, { user: u, log: await P.subLog(id) });
  }
  if (sp.has('royxat')) {
    const offset = Math.min(1e6, Math.max(0, Math.floor(Number(sp.get('offset')) || 0)));
    return L.json(res, 200, await userList(offset, sp.get('q'), sp.get('obuna') === '1'));
  }
  return L.json(res, 200, await stats());
});

module.exports.adminIds = adminIds;

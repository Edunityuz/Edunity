// Umumiy yordamchi kod: ma'lumotlar bazasi, sessiya (kirish) va javoblar.
// "_" bilan boshlangan fayl Vercel'da alohida manzil bo'lmaydi.
const crypto = require('crypto');
const { Pool } = require('pg');

const SESSION_COOKIE = 'ed_sess';
const SESSION_DAYS = 60;

/* ---------- ma'lumotlar bazasi ---------- */
let pool = null;
let ready = null;

function dbUrl() {
  return process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
}

function getPool() {
  if (pool) return pool;
  const raw = dbUrl();
  if (!raw) throw httpError(503, 'db_not_configured');
  const u = new URL(raw);
  const local = ['localhost', '127.0.0.1', ''].includes(u.hostname);
  pool = new Pool({
    host: u.hostname || undefined,
    port: u.port ? Number(u.port) : 5432,
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: decodeURIComponent(u.pathname.replace(/^\//, '')) || 'postgres',
    // Supabase pooler sertifikati zanjirida o'z CA'si bor, shuning uchun u yerda tekshiruv yumshatiladi
    ssl: local ? false : { rejectUnauthorized: !/supabase\.(com|co)$/.test(u.hostname) },
    max: 3,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 10000
  });
  return pool;
}

const SCHEMA = `
create schema if not exists edunity;
create table if not exists edunity.users (
  id bigserial primary key,
  provider text not null,
  provider_id text not null,
  name text,
  username text,
  email text,
  photo text,
  child_name text,
  target_school text,
  created_at timestamptz not null default now(),
  last_login timestamptz not null default now(),
  unique (provider, provider_id)
);
create table if not exists edunity.sessions (
  token_hash text primary key,
  user_id bigint not null references edunity.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists sessions_user_idx on edunity.sessions(user_id);
create table if not exists edunity.results (
  id bigserial primary key,
  user_id bigint not null references edunity.users(id) on delete cascade,
  test_id text not null,
  test_name text,
  correct int not null,
  total int not null,
  percent int not null,
  used_seconds int,
  time_up boolean not null default false,
  breakdown jsonb,
  created_at timestamptz not null default now()
);
create index if not exists results_user_idx on edunity.results(user_id, created_at desc);
create table if not exists edunity.subscription_requests (
  user_id bigint primary key references edunity.users(id) on delete cascade,
  plan text not null default 'oylik',
  created_at timestamptz not null default now()
);
alter table edunity.users add column if not exists ref text;
create table if not exists edunity.visits (
  day date not null,
  source text not null default '',
  n int not null default 0,
  primary key (day, source)
);
create table if not exists edunity.payments (
  id bigserial primary key,
  user_id bigint not null references edunity.users(id) on delete cascade,
  provider text not null,
  amount int not null,
  months int not null default 1,
  status text not null default 'created',
  provider_trans_id text,
  provider_order_id text,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  info jsonb
);
create index if not exists payments_user_idx on edunity.payments(user_id, created_at desc);
create table if not exists edunity.subscriptions (
  user_id bigint primary key references edunity.users(id) on delete cascade,
  paid_until timestamptz not null,
  updated_at timestamptz not null default now()
);
create table if not exists edunity.test_starts (
  id bigserial primary key,
  user_id bigint not null references edunity.users(id) on delete cascade,
  test_id text not null,
  started_at timestamptz not null default now()
);
create index if not exists test_starts_user_idx on edunity.test_starts(user_id, test_id, started_at desc);
create table if not exists edunity.subscription_log (
  id bigserial primary key,
  user_id bigint not null references edunity.users(id) on delete cascade,
  action text not null,
  days int,
  paid_until timestamptz,
  admin_tg text,
  created_at timestamptz not null default now()
);
create index if not exists subscription_log_user_idx on edunity.subscription_log(user_id, created_at desc);
alter table edunity.subscription_log enable row level security;
alter table edunity.test_starts enable row level security;
alter table edunity.payments enable row level security;
alter table edunity.subscriptions enable row level security;
alter table edunity.users enable row level security;
alter table edunity.sessions enable row level security;
alter table edunity.results enable row level security;
alter table edunity.subscription_requests enable row level security;
alter table edunity.visits enable row level security;
`;

// Jadval tuzilishi versiyasi. SCHEMA o'zgarsa, shu raqamni oshiring: yangi versiyada buyruqlar bir marta qayta ishlaydi.
const SCHEMA_VERSION = 'edunity-schema-4';

const schemaNum = v => { const m = /^edunity-schema-(\d+)$/.exec(String(v || '')); return m ? Number(m[1]) : 0; };

// Har yangi server nusxasi avval bitta yengil o'qish bilan versiyani tekshiradi.
// Bazadagi versiya shu koddagidan yangi bo'lsa ham buyruqlar yuborilmaydi: jadvallar faqat qo'shiladi, yangi versiya eskisini o'z ichiga oladi.
// Jadvallar tayyor bo'lsa, ALTER TABLE kabi buyruqlar yuborilmaydi: ular jadvallarni qisqa vaqt qulflaydi va
// reklama paytida ko'p nusxa bir vaqtda ochilganda boshqa so'rovlarni navbatda ushlab qolishi mumkin.
async function ensureSchema(p) {
  const r = await p.query(
    `select obj_description(oid, 'pg_namespace') as v from pg_namespace where nspname = 'edunity'`);
  if (r.rows[0] && schemaNum(r.rows[0].v) >= schemaNum(SCHEMA_VERSION)) return;
  await p.query(SCHEMA);
  // Belgi qo'yilmasa ham sayt ishlayveradi, faqat keyingi nusxalar buyruqlarni qayta yuboradi
  await p.query(`comment on schema edunity is '${SCHEMA_VERSION}'`).catch(e => console.error('[edunity api] schema belgisi', e.message));
}

async function db() {
  const p = getPool();
  if (!ready) {
    ready = ensureSchema(p).catch(e => { ready = null; throw e; });
  }
  await ready;
  return p;
}

async function q(text, params) {
  const p = await db();
  return p.query(text, params);
}

/* ---------- yordamchilar ---------- */
function httpError(status, code) {
  const e = new Error(code);
  e.status = status; e.code = code;
  return e;
}

const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
const randomToken = (n = 32) => crypto.randomBytes(n).toString('base64url');

function parseCookies(req) {
  const out = {};
  String(req.headers.cookie || '').split(';').forEach(p => {
    const i = p.indexOf('=');
    if (i > 0) {
      const k = p.slice(0, i).trim();
      try { out[k] = decodeURIComponent(p.slice(i + 1).trim()); } catch { out[k] = p.slice(i + 1).trim(); }
    }
  });
  return out;
}

function isLocal(req) {
  return /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(String(req.headers.host || ''));
}

function cookie(req, name, value, maxAgeSec) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (!isLocal(req)) parts.push('Secure');
  parts.push(`Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`);
  return parts.join('; ');
}

function addCookie(res, c) {
  const prev = res.getHeader('Set-Cookie');
  res.setHeader('Set-Cookie', prev ? [].concat(prev, c) : [c]);
}

// Saytning o'z manzili (sinov sahifasi yoki edunity.uz). Boshqa domenlar qabul qilinmaydi.
function siteOrigin(req) {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
  const ok = /^(([a-z0-9-]+\.)*edunity\.uz|[a-z0-9-]+\.vercel\.app|localhost(:\d+)?|127\.0\.0\.1(:\d+)?)$/.test(host);
  if (!ok) throw httpError(400, 'bad_host');
  const proto = isLocal(req) ? 'http' : 'https';
  return `${proto}://${host}`;
}

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function redirect(res, url) {
  res.statusCode = 302;
  res.setHeader('Location', url);
  res.setHeader('Cache-Control', 'no-store');
  res.end();
}

async function readBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') { try { return JSON.parse(req.body || '{}'); } catch { return {}; } }
    if (Buffer.isBuffer(req.body)) { try { return JSON.parse(req.body.toString('utf8') || '{}'); } catch { return {}; } }
    return req.body;
  }
  const chunks = [];
  let size = 0;
  for await (const c of req) { size += c.length; if (size > 64 * 1024) throw httpError(413, 'too_large'); chunks.push(c); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { return {}; }
}

// POST so'rovlari faqat saytning o'zidan kelishi kerak
function sameOrigin(req) {
  const o = req.headers.origin;
  if (!o) return true;
  try { return new URL(o).origin === siteOrigin(req); } catch { return false; }
}

/* ---------- sessiya ---------- */
async function currentUser(req) {
  const tok = parseCookies(req)[SESSION_COOKIE];
  if (!tok || tok.length > 200) return null;
  const r = await q(
    `select u.id, u.provider, u.name, u.username, u.email, u.photo, u.child_name, u.target_school, u.created_at
       from edunity.sessions s join edunity.users u on u.id = s.user_id
      where s.token_hash = $1 and s.expires_at > now()`, [sha256(tok)]);
  return r.rows[0] || null;
}

async function startSession(req, res, userId) {
  const tok = randomToken();
  await q(`insert into edunity.sessions (token_hash, user_id, expires_at) values ($1, $2, now() + ($3 || ' days')::interval)`,
    [sha256(tok), userId, String(SESSION_DAYS)]);
  await q(`delete from edunity.sessions where expires_at < now()`);
  addCookie(res, cookie(req, SESSION_COOKIE, tok, SESSION_DAYS * 86400));
}

async function endSession(req, res) {
  const tok = parseCookies(req)[SESSION_COOKIE];
  if (tok) await q(`delete from edunity.sessions where token_hash = $1`, [sha256(tok)]);
  addCookie(res, cookie(req, SESSION_COOKIE, '', 0));
}

// Reklama havolasi belgisi (?r=tgkanal1): faqat harf, raqam, - va _
const cleanRef = v => {
  const s = String(v || '').trim().toLowerCase();
  return /^[a-z0-9_-]{1,32}$/.test(s) ? s : null;
};
// Foydalanuvchi saytga birinchi marta qaysi havola orqali kelgani (brauzer ed_ref cookie'sida saqlanadi)
const refFrom = (req, extra) => cleanRef(extra) || cleanRef(parseCookies(req).ed_ref);

async function upsertUser(p) {
  // ref faqat yangi foydalanuvchi yaratilganda yoziladi, keyin o'zgarmaydi
  const r = await q(
    `insert into edunity.users (provider, provider_id, name, username, email, photo, ref)
     values ($1, $2, $3, $4, $5, $6, $7)
     on conflict (provider, provider_id) do update set
       name = coalesce(excluded.name, edunity.users.name),
       username = coalesce(excluded.username, edunity.users.username),
       email = coalesce(excluded.email, edunity.users.email),
       photo = coalesce(excluded.photo, edunity.users.photo),
       last_login = now()
     returning id, (xmax = 0) as created`,
    [p.provider, String(p.providerId), clip(p.name, 120), clip(p.username, 64), clip(p.email, 200), clip(p.photo, 500), cleanRef(p.ref)]);
  return r.rows[0];
}

const clip = (v, n) => (v === undefined || v === null || v === '') ? null : String(v).slice(0, n);

function publicUser(u) {
  if (!u) return null;
  return {
    name: u.name || u.username || (u.email ? u.email.split('@')[0] : 'Foydalanuvchi'),
    provider: u.provider,
    photo: u.photo || null,
    childName: u.child_name || '',
    targetSchool: u.target_school || '',
    since: u.created_at
  };
}

// Vaqtinchalik "mehmon" rejimi: edunity.uz ochilmay turganda sayt *.vercel.app manzilida kirishsiz ishlaydi
// (testlar ochiq, natijalar saqlanmaydi). edunity.uz va localhost'da hech narsa o'zgarmaydi.
// O'chirish: Vercel -> Settings -> Environment Variables -> GUEST_MODE=off
function guestMode(req) {
  if (String(process.env.GUEST_MODE || '').toLowerCase() === 'off') return false;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
  return /^[a-z0-9-]+\.vercel\.app$/.test(host);
}

function providers() {
  return {
    telegram: !!(process.env.TELEGRAM_CLIENT_ID && process.env.TELEGRAM_CLIENT_SECRET),
    google: !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
    telegramApp: !!process.env.TELEGRAM_BOT_TOKEN
  };
}

function handler(fn) {
  return async (req, res) => {
    try {
      await fn(req, res);
    } catch (e) {
      const status = e.status || 500;
      if (status >= 500) console.error('[edunity api]', e && e.stack || e);
      if (!res.headersSent) json(res, status, { error: e.code || 'server_error' });
      else try { res.end(); } catch {}
    }
  };
}

module.exports = {
  q, db, httpError, sha256, randomToken, parseCookies, cookie, addCookie, siteOrigin, json, redirect,
  readBody, sameOrigin, cleanRef, refFrom, currentUser, guestMode, startSession, endSession, upsertUser, publicUser, providers, handler,
  dbConfigured: () => !!dbUrl(), _resetForTests: () => { pool = null; ready = null; }
};

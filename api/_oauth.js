// Telegram va Google orqali kirish (OpenID Connect, "authorization code" + PKCE).
// Maxfiy kalitlar faqat serverda: Vercel -> Settings -> Environment Variables.
const crypto = require('crypto');
const L = require('./_lib');

const PROVIDERS = {
  telegram: {
    auth: 'https://oauth.telegram.org/auth',
    token: 'https://oauth.telegram.org/token',
    issuers: ['https://oauth.telegram.org'],
    scope: 'openid profile',
    id: () => process.env.TELEGRAM_CLIENT_ID,
    secret: () => process.env.TELEGRAM_CLIENT_SECRET,
    basicAuth: true,
    profile: c => ({
      providerId: c.id !== undefined && c.id !== null ? c.id : c.sub,
      name: c.name || [c.given_name, c.family_name].filter(Boolean).join(' ') || null,
      username: c.preferred_username || null,
      email: null,
      photo: c.picture || null
    })
  },
  google: {
    auth: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    issuers: ['https://accounts.google.com', 'accounts.google.com'],
    scope: 'openid email profile',
    extra: { prompt: 'select_account' },
    id: () => process.env.GOOGLE_CLIENT_ID,
    secret: () => process.env.GOOGLE_CLIENT_SECRET,
    basicAuth: false,
    profile: c => ({
      providerId: c.sub,
      name: c.name || null,
      username: null,
      email: c.email && c.email_verified !== false ? c.email : null,
      photo: c.picture || null
    })
  }
};

const STATE_COOKIE = 'ed_oauth';
const b64url = buf => Buffer.from(buf).toString('base64url');

function decodeJwt(t) {
  const parts = String(t || '').split('.');
  if (parts.length < 2) throw L.httpError(400, 'bad_id_token');
  try { return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')); }
  catch { throw L.httpError(400, 'bad_id_token'); }
}

function back(res, origin, query) {
  // statistika sahifasidan kirilgan bo'lsa, o'sha sahifaga qaytamiz
  const path = query.keyin === 'stat' ? '/stat' : '/';
  L.redirect(res, `${origin}${path}?${new URLSearchParams(query).toString()}`);
}

function make(name) {
  const P = PROVIDERS[name];
  return L.handler(async (req, res) => {
    const origin = L.siteOrigin(req);
    // www.edunity.uz dan kirilsa, asosiy manzilga o'tamiz: Telegram va Google'da bitta manzil ro'yxatdan o'tgan
    if (/^https:\/\/www\.edunity\.uz$/.test(origin)) return L.redirect(res, 'https://edunity.uz' + req.url);
    const redirectUri = `${origin}/api/auth/${name}`;
    const url = new URL(req.url, origin);
    const sp = url.searchParams;
    if (!P.id() || !P.secret()) return back(res, origin, { kirish: 'sozlanmagan' });

    // 1) foydalanuvchi provayderdan qaytdi
    if (sp.has('code') || sp.has('error')) {
      const raw = L.parseCookies(req)[STATE_COOKIE];
      L.addCookie(res, L.cookie(req, STATE_COOKIE, '', 0));
      let st = null;
      try { st = JSON.parse(Buffer.from(raw || '', 'base64url').toString('utf8')); } catch {}
      const next = st && typeof st.n === 'string' ? st.n : '';
      if (sp.has('error')) return back(res, origin, { kirish: 'bekor' });
      if (!st || st.p !== name || !st.s || st.s !== sp.get('state') || !st.v) return back(res, origin, { kirish: 'xato' });

      const form = new URLSearchParams({
        grant_type: 'authorization_code',
        code: sp.get('code'),
        redirect_uri: redirectUri,
        client_id: P.id(),
        code_verifier: st.v
      });
      const headers = { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' };
      if (P.basicAuth) headers.Authorization = 'Basic ' + Buffer.from(`${P.id()}:${P.secret()}`).toString('base64');
      else form.set('client_secret', P.secret());

      let tok;
      try {
        const r = await fetch(P.token, { method: 'POST', headers, body: form.toString() });
        tok = await r.json().catch(() => ({}));
        if (!r.ok || !tok.id_token) {
          console.error(`[edunity auth] ${name} token error`, r.status, tok && (tok.error || tok.error_description));
          return back(res, origin, { kirish: 'xato' });
        }
      } catch (e) {
        console.error(`[edunity auth] ${name} token fetch failed`, e && e.message);
        return back(res, origin, { kirish: 'xato' });
      }

      // id_token to'g'ridan-to'g'ri provayderning token manzilidan (TLS orqali) olindi; asosiy maydonlarni tekshiramiz
      const c = decodeJwt(tok.id_token);
      const now = Math.floor(Date.now() / 1000);
      const audOk = [].concat(c.aud).map(String).includes(String(P.id()));
      if (!P.issuers.includes(c.iss) || !audOk || !(c.exp > now - 60)) {
        console.error(`[edunity auth] ${name} id_token claims rejected`, c.iss, c.aud);
        return back(res, origin, { kirish: 'xato' });
      }
      const prof = P.profile(c);
      if (prof.providerId === undefined || prof.providerId === null || prof.providerId === '') return back(res, origin, { kirish: 'xato' });

      const u = await L.upsertUser({ provider: name, ...prof, ref: L.refFrom(req) });
      await L.startSession(req, res, u.id);
      const q = { kirish: 'ok' };
      if (u.created) q.yangi = '1';
      if (next) q.keyin = next;
      return back(res, origin, q);
    }

    // 2) kirishni boshlash: provayder sahifasiga yuborish
    const next = /^[a-z]{1,20}$/.test(sp.get('keyin') || '') ? sp.get('keyin') : '';
    const state = L.randomToken(18);
    const verifier = L.randomToken(48);
    const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
    L.addCookie(res, L.cookie(req, STATE_COOKIE, b64url(JSON.stringify({ p: name, s: state, v: verifier, n: next })), 600));
    const a = new URL(P.auth);
    const params = {
      client_id: P.id(), redirect_uri: redirectUri, response_type: 'code', scope: P.scope,
      state, code_challenge: challenge, code_challenge_method: 'S256', ...(P.extra || {})
    };
    Object.entries(params).forEach(([k, v]) => a.searchParams.set(k, v));
    return L.redirect(res, a.toString());
  });
}

module.exports = { make, PROVIDERS };

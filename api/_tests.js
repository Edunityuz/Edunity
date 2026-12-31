// Test savollari faqat serverda turadi (api/_data/tests.json). Brauzerga javobsiz savollar beriladi,
// javoblar va izohlar faqat test yakunlangandan keyin, shu urinishdagi savollar uchungina qaytariladi.
// Yangi savol qo'shish: api/_data/tests.json dagi kerakli maktabning "questions" ro'yxatiga
//   { "type": "...", "q": "...", "options": [...], "answer": 0, "note": "...", "passage": "id" (ixtiyoriy) }
// O'qish matni bo'lsa, "passages" ga { "id": { "title": "...", "text": "..." } } qo'shiladi.
const crypto = require('crypto');
const TESTS = require('./_data/tests.json');

// Savollar bazasi versiyasi: test boshlanib, tugaguncha savollar o'zgarsa, izohlar aralashib ketmasligi uchun
const VERSION = crypto.createHash('sha256').update(JSON.stringify(TESTS)).digest('hex').slice(0, 16);

const byId = id => TESTS.find(t => t.id === id) || null;

const rnd = n => crypto.randomInt(n);
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };

// savollar ro'yxatidan har bir bo'limga (type) savollar soniga mos ulushda m ta tasodifiy tanlash
function pickShare(t, pool, m) {
  if (m >= pool.length) return pool.slice();
  const groups = {};
  pool.forEach(i => (groups[t.questions[i].type] = groups[t.questions[i].type] || []).push(i));
  const share = Object.keys(groups).map(k => ({ k, exact: m * groups[k].length / pool.length }));
  share.forEach(x => { x.take = Math.floor(x.exact); });
  let left = m - share.reduce((s, x) => s + x.take, 0);
  // qolgan o'rinlar qoldiqqa mos ehtimollik bilan beriladi, shunda kichik bo'limlar ham ba'zan chiqadi
  while (left > 0) {
    const cand = share.filter(x => x.exact - x.take > 0 && x.take < groups[x.k].length);
    if (!cand.length) break;
    const sum = cand.reduce((s, x) => s + (x.exact - x.take), 0);
    let r = Math.random() * sum, pickX = cand[cand.length - 1];
    for (const x of cand) { r -= x.exact - x.take; if (r <= 0) { pickX = x; break; } }
    pickX.take++; left--;
  }
  return share.flatMap(x => shuffle(groups[x.k].slice()).slice(0, x.take));
}

// Bitta urinish uchun savollar (tartib raqamlari). Imtihondagi tartib: t.layout
function pick(t) {
  const all = t.questions.map((_, i) => i);
  const n = Math.min(t.count, all.length);
  if (n >= all.length) return all;
  if (!t.layout) return shuffle(all.slice()).slice(0, n);
  const used = new Set(), usedP = new Set();
  const qs = [];
  for (const sec of t.layout) {
    if (sec.passages) {
      const byP = {};
      all.forEach(i => { const q = t.questions[i]; if (q.passage && sec.types.includes(q.type)) (byP[q.passage] = byP[q.passage] || []).push(i); });
      shuffle(Object.keys(byP).filter(p => !usedP.has(p) && byP[p].length >= sec.size)).slice(0, sec.passages)
        .forEach(p => { usedP.add(p); qs.push(...shuffle(byP[p].slice()).slice(0, sec.size).sort((a, b) => a - b)); });
    } else {
      const pool = all.filter(i => !used.has(i) && !t.questions[i].passage && sec.types.includes(t.questions[i].type));
      const got = shuffle(pickShare(t, pool, sec.n));
      got.forEach(i => used.add(i)); qs.push(...got);
    }
  }
  return qs;
}

// Brauzerga beriladigan ko'rinish: to'g'ri javob va izohsiz
function publicQuestion(q) {
  const o = { type: q.type, q: q.q, options: q.options };
  if (q.passage) o.passage = q.passage;
  if (q.sign) o.sign = q.sign;
  return o;
}

function publicPassages(t, qs) {
  const out = {};
  qs.forEach(i => { const p = t.questions[i].passage; if (p && t.passages[p]) out[p] = t.passages[p]; });
  return out;
}

module.exports = { TESTS, VERSION, byId, pick, publicQuestion, publicPassages };

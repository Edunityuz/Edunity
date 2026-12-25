// Reklama havolalari va kunlik tashriflar.
// https://edunity.uz/?r=tgkanal1 kabi havola bilan kelganlarning manbasi brauzerda eslab qolinadi (birinchi kelgan havola),
// ro'yxatdan o'tganda shu manba foydalanuvchiga yoziladi. Har bir brauzer kuniga bir marta sanaladi.
// Shaxsiy ma'lumot yuborilmaydi: faqat manba belgisi (masalan "tgkanal1") yoki bo'sh qiymat.
(() => {
  try {
    const clean = v => { const s = String(v || '').trim().toLowerCase(); return /^[a-z0-9_-]{1,32}$/.test(s) ? s : ''; };
    const sp = new URLSearchParams(location.search);
    const hp = new URLSearchParams(location.hash.slice(1));
    // Telegram bot ichida ochilganda: t.me/...?startapp=tgkanal1 -> tgWebAppStartParam
    const src = clean(sp.get('r') || sp.get('utm_source') || hp.get('tgWebAppStartParam'));

    if (src && !localStorage.getItem('ed_ref')) {
      localStorage.setItem('ed_ref', src);
      document.cookie = `ed_ref=${src}; Path=/; Max-Age=${90 * 86400}; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`;
    }
    // manzilni tozalaymiz: havola belgisi ulashilganda boshqalarga o'tib ketmasin
    if (sp.has('r') || [...sp.keys()].some(k => k.startsWith('utm_'))) {
      ['r', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'].forEach(k => sp.delete(k));
      const qs = sp.toString();
      history.replaceState(history.state, '', location.pathname + (qs ? '?' + qs : '') + location.hash);
    }

    const t = new Date();
    const day = `${t.getFullYear()}-${t.getMonth() + 1}-${t.getDate()}`;
    let seen = null;
    try { seen = JSON.parse(localStorage.getItem('ed_seen') || 'null'); } catch {}
    if (!seen || seen.d !== day || !Array.isArray(seen.s)) seen = { d: day, s: [] };
    // havolasiz kirish bugun allaqachon sanalgan bo'lsa, yana sanamaymiz; havola bilan kelgan bo'lsa o'sha manba bir marta sanaladi
    if (seen.s.includes(src) || (!src && seen.s.length)) return;
    seen.s.push(src);
    localStorage.setItem('ed_seen', JSON.stringify(seen));
    fetch('/api/stat', {
      method: 'POST', credentials: 'same-origin', keepalive: true,
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ r: src })
    }).catch(() => {});
  } catch {}
})();

# Edunity

Edunity — ingliz tili test platformasi: Prezident maktabi, Al-Xorazmiy maktabi va ixtisoslashgan maktablarga kirish imtihoniga tayyorlov.

## Tuzilishi
- `index.html` — butun sayt bitta faylda (HTML, CSS, JS), qurish (build) kerak emas.
- Savollar `index.html` ichidagi `TESTS` blokida ("SAVOLLAR SHU YERDA").
- Vercel `vercel.json` orqali `/` ni `index.html` ga yo'naltiradi.
- `api/` — Vercel funksiyalari: kirish (Telegram, Google), "Mening natijalarim", obuna navbati.

## Kirish va ma'lumotlar bazasi
- Baza: Postgres (Vercel -> Storage orqali ulangan Neon yoki Supabase). Kod `DATABASE_URL` yoki `POSTGRES_URL` ni o'qiydi.
  Jadvallar `edunity` sxemasida birinchi so'rovda o'zi yaratiladi: `users`, `sessions`, `results`, `subscription_requests`.
  Jadval tuzilishini o'zgartirsangiz (`api/_lib.js` dagi `SCHEMA`), `SCHEMA_VERSION` ni ham oshiring: aks holda yangi buyruqlar mavjud bazada ishlamaydi.
- Vercel -> Settings -> Environment Variables:
  - `TELEGRAM_CLIENT_ID`, `TELEGRAM_CLIENT_SECRET` — @BotFather -> bot -> Login Widget.
    Allowed URLs: `https://edunity.uz`, `https://edunity.uz/api/auth/telegram` (sinov manzili uchun ham shunday).
  - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` — Google Cloud -> OAuth client (Web).
    Redirect URI: `https://edunity.uz/api/auth/google`.
- Kirish usuli sozlanmagan bo'lsa, tugmasi "tez orada" deb turadi; testlar kirishsiz ham ishlaydi.

Avvalgi landing sahifa va quiz MVP git tarixida saqlangan (`main` dagi `961d204` va `demo` tarmog'i).

# Edunity

Edunity — ingliz tili test platformasi: Prezident maktabi, Al-Xorazmiy maktabi va ixtisoslashgan maktablarga kirish imtihoniga tayyorlov.

## Tuzilishi
- `index.html` — butun sayt bitta faylda (HTML, CSS, JS), qurish (build) kerak emas.
- Savollar `index.html` ichidagi `TESTS` blokida ("SAVOLLAR SHU YERDA").
- Vercel `vercel.json` orqali `/` ni `index.html` ga yo'naltiradi.
- `api/` — Vercel funksiyalari: kirish (Telegram, Google), "Mening natijalarim", obuna navbati.

## Kirish va ma'lumotlar bazasi
- Baza: Postgres (Vercel -> Storage orqali ulangan Neon yoki Supabase). Kod `DATABASE_URL` yoki `POSTGRES_URL` ni o'qiydi.
  Jadvallar `edunity` sxemasida birinchi so'rovda o'zi yaratiladi: `users`, `sessions`, `results`, `subscription_requests`, `payments`, `subscriptions`.
- Vercel -> Settings -> Environment Variables:
  - `TELEGRAM_CLIENT_ID`, `TELEGRAM_CLIENT_SECRET` — @BotFather -> bot -> Login Widget.
    Allowed URLs: `https://edunity.uz`, `https://edunity.uz/api/auth/telegram` (sinov manzili uchun ham shunday).
  - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` — Google Cloud -> OAuth client (Web).
    Redirect URI: `https://edunity.uz/api/auth/google`.
- Kirish usuli sozlanmagan bo'lsa, tugmasi "tez orada" deb turadi; testlar kirishsiz ham ishlaydi.

## To'lov (Click va Uzum)
- Kalitlar kiritilmaguncha to'lov tugmalari chiqmaydi, sayt avvalgidek ishlaydi.
- Jadvallar: `payments` (har bir to'lov), `subscriptions` (obuna qachongacha to'langan). 1 to'lov = 1 oy.
- Vercel -> Settings -> Environment Variables:
  - Click: `CLICK_SERVICE_ID`, `CLICK_MERCHANT_ID`, `CLICK_SECRET_KEY` (ixtiyoriy: `CLICK_MERCHANT_USER_ID`).
    Click kabinetida Prepare URL va Complete URL: `https://edunity.uz/api/pay/click`.
  - Uzum: `UZUM_API_URL` (Uzum bergan manzil, sinov yoki asosiy), `UZUM_TERMINAL_ID`, `UZUM_API_KEY`.
    Uzum xabarnoma (callback) manzili so'ralsa: `https://edunity.uz/api/pay/uzum`.
  - Narx: `PRICE_SUM` (so'mda, bo'lmasa 59000).
- Uzum so'rov maydonlari rasmiy hujjat bilan solishtirilib, sinov muhitida tekshirilishi kerak.
- Telegram Mini App ichida to'lov tugmalari ko'rsatilmaydi (Telegram qoidasi: raqamli xizmat uchun faqat Stars).

Avvalgi landing sahifa va quiz MVP git tarixida saqlangan (`main` dagi `961d204` va `demo` tarmog'i).

## Video tahlillar (Bunny Stream)
- Videolar Bunny Stream'da saqlanadi. Sayt har safar 4 soatlik imzoli havola beradi, shuning uchun havolani boshqaga yuborish foyda bermaydi.
- Kim ko'radi: saytga kirgan foydalanuvchi bepul davrda (17-yanvargacha) yoki obunasi faol bo'lsa. Qolganlarga ro'yxat qulf bilan ko'rinadi.
- Kalitlar kiritilmaguncha yoki birorta video qo'shilmaguncha video bo'limi saytda chiqmaydi.
- Vercel -> Settings -> Environment Variables:
  - `BUNNY_STREAM_LIBRARY_ID` — Bunny Stream kutubxona raqami.
  - `BUNNY_STREAM_TOKEN_KEY` — kutubxona -> Security -> Embed view token authentication yoqiladi, shu yerdagi kalit.
  - `BUNNY_STREAM_API_KEY` — ixtiyoriy, kutubxona API kaliti: boshqaruv sahifasida Bunny'dagi videolar ro'yxat bo'lib chiqadi.
  - `EDUNITY_ADMIN_TG_IDS` — videolarni qo'sha oladigan Telegram ID(lar), vergul bilan. O'z ID raqamingizni `/video-admin` sahifasi ko'rsatadi.
  - `FREE_UNTIL` — ixtiyoriy, bepul davr tugash vaqti (bo'lmasa 2027-01-18 00:00, Toshkent).
- Boshqaruv: `/video-admin`. Videoni Bunny'ga yuklang, keyin shu sahifada maktab va mavzuni tanlab qo'shing.
  Mavzu tanlansa, bola shu mavzuda xato qilganda video natija sahifasida eng tepada chiqadi.
- Jadval: `videos` (maktab, mavzu, sarlavha, Bunny video ID, tartib).

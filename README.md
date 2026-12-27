# Edunity

Edunity — ingliz tili test platformasi: Prezident maktabi, Al-Xorazmiy maktabi va ixtisoslashgan maktablarga kirish imtihoniga tayyorlov.

## Tuzilishi
- `index.html` — butun sayt bitta faylda (HTML, CSS, JS), qurish (build) kerak emas.
- Savollar `index.html` ichidagi `TESTS` blokida ("SAVOLLAR SHU YERDA").
- Vercel `vercel.json` orqali `/` ni `index.html` ga yo'naltiradi.
- `api/` — Vercel funksiyalari: kirish (Telegram, Google), "Mening natijalarim", obuna navbati.

## Kirish va ma'lumotlar bazasi
- Baza: Postgres (Vercel -> Storage orqali ulangan Neon yoki Supabase). Kod `DATABASE_URL` yoki `POSTGRES_URL` ni o'qiydi.
  Jadvallar `edunity` sxemasida birinchi so'rovda o'zi yaratiladi: `users`, `sessions`, `results`, `subscription_requests`, `visits`, `payments`, `subscriptions`.
  Jadval tuzilishini o'zgartirsangiz (`api/_lib.js` dagi `SCHEMA`), `SCHEMA_VERSION` ni ham oshiring: aks holda yangi buyruqlar mavjud bazada ishlamaydi.
- Vercel -> Settings -> Environment Variables:
  - `TELEGRAM_CLIENT_ID`, `TELEGRAM_CLIENT_SECRET` — @BotFather -> bot -> Login Widget.
    Allowed URLs: `https://edunity.uz`, `https://edunity.uz/api/auth/telegram` (sinov manzili uchun ham shunday).
  - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` — Google Cloud -> OAuth client (Web).
    Redirect URI: `https://edunity.uz/api/auth/google`.
- Kirish usuli sozlanmagan bo'lsa, tugmasi "tez orada" deb turadi; testlar kirishsiz ham ishlaydi.

## To'lov (Click va Uzum)
- Kalitlar kiritilmaguncha to'lov tugmalari chiqmaydi, sayt avvalgidek ishlaydi.
- Jadvallar: `payments` (har bir to'lov), `subscriptions` (obuna qachongacha), `subscription_log` (obuna tarixi). 1 to'lov = 1 oy.

## Qo'lda obuna (/stat)
- /stat sahifasidagi ro'yxatda har bir o'quvchi yonida "Obuna" tugmasi: 7/30/60/90 kunga berish, uzaytirish yoki bekor qilish.
- Faqat `ADMIN_TELEGRAM_IDS` dagi akkauntlar qila oladi. Har bir amal kim va qachon qilgani bilan `subscription_log` ga yoziladi.
- Vercel -> Settings -> Environment Variables:
  - Click: `CLICK_SERVICE_ID`, `CLICK_MERCHANT_ID`, `CLICK_SECRET_KEY` (ixtiyoriy: `CLICK_MERCHANT_USER_ID`).
    Click kabinetida Prepare URL va Complete URL: `https://edunity.uz/api/pay/click`.
  - Uzum: `UZUM_API_URL` (Uzum bergan manzil, sinov yoki asosiy), `UZUM_TERMINAL_ID`, `UZUM_API_KEY`.
    Uzum xabarnoma (callback) manzili so'ralsa: `https://edunity.uz/api/pay/uzum`.
  - Narx: `PRICE_SUM` (so'mda, bo'lmasa 59000).
- Uzum so'rov maydonlari rasmiy hujjat bilan solishtirilib, sinov muhitida tekshirilishi kerak.
- Telegram Mini App ichida to'lov tugmalari ko'rsatilmaydi (Telegram qoidasi: raqamli xizmat uchun faqat Stars).

## Bepul cheklov (kalit bilan yoqiladi)
- Obunasizlar haftasiga jami 1 ta test yechadi, uchala maktab bo'yicha birga (hafta dushanba 00:00, Toshkent vaqti). Obunachilarda cheklov yo'q.
- Obunasizlar "Mening natijalarim"da oxirgi 3 ta urinishni ko'radi, lug'atdagi "Qiyinroq so'zlar" obunachilarga ochiq.
- Cheklov bepul davr tugashi bilan o'zi yoqiladi: 2027-01-18 00:00 Toshkent vaqti (17-yanvar oxiri). Sana `api/_pay.js` va `index.html` dagi `FREE_UNTIL` da, ikkalasi bir xil bo'lishi kerak.
- Vercel'dagi `FREE_LIMIT`: `on` = hozirdan yoqish, `off` = butunlay o'chirish (keyin Redeploy). Bo'sh bo'lsa sana bo'yicha.
  Kalit yoqilib, Click/Uzum hali ulanmagan bo'lsa, saytda obuna uchun @Edunity_admin ga yozish tugmasi chiqadi.
- Test boshlanishi `test_starts` jadvaliga yoziladi (`/api/test-start`).

Avvalgi landing sahifa va quiz MVP git tarixida saqlangan (`main` dagi `961d204` va `demo` tarmog'i).

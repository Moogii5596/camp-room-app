---
title: "LESSONS — алдааны сургамж"
type: Log
status: Active
last_updated: 2026-12-09
tags: [lessons]
---

# Алдааны сургамж
> Зөвхөн давтагдах эсвэл 30+ мин зарцуулсан алдаа. Формат: `## YYYY-MM-DD — гарчиг` → шинж тэмдэг / шалтгаан / засвар (3 мөр). Бичихээс өмнө байгаа эсэхийг хайна.

## 2026-12-09 — .dev.vars-ийн AUTH_HASH `\$` escape ажиллахгүй
Шинж: local login үргэлж 401 `invalid_credentials` (зөв нууц үгтэй ч).
Шалтгаан: wrangler 4.x dotenv `\$`-г буцааж задлахгүй — hash-д `\` үлдэж, `split('$')` таарахгүй.
Засвар: `AUTH_HASH='pbkdf2-sha256$...'` (single quote); `scripts/auth/hash-password.mjs` ийм мөр хэвлэнэ. Local нууц үг ≥10 тэмдэгт.
Мөн: `expo export` dist-ийг дахин үүсгэвэл `wrangler dev`-ийг дахин эхлүүл (эс бөгөөс assets 404).

## 2026-12-09 — `expo export` EXPO_PUBLIC_* утгыг кэшээс авна
Шинж: `EXPO_PUBLIC_API_MOCK=1`-гүй build хийсэн ч bundle mock горимтой (MOCK тэмдэг, mock дата).
Шалтгаан: Metro/babel кэш inline хийсэн env утгыг хадгалсан.
Засвар: env өөрчилсөн build бүрт `npx expo export --platform web --clear`.

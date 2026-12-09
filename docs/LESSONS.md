---
title: "LESSONS — алдааны сургамж"
type: Log
status: Active
last_updated: 2026-12-09
tags: [lessons]
---

# Алдааны сургамж
> Зөвхөн давтагдах эсвэл 30+ мин зарцуулсан алдаа. Формат: `## YYYY-MM-DD — гарчиг` → шинж тэмдэг / шалтгаан / засвар (3 мөр). Бичихээс өмнө байгаа эсэхийг хайна.

## 2026-12-09 — `.dev.vars`-ийн AUTH_HASH `\$` escape-тэй бол нэвтрэлт 401
Шинж: зөв нууц үгээр `POST /api/auth/login` → 401 `invalid_credentials` (wrangler 4.16x).
Шалтгаан: энэ хувилбарын dotenv `\$`-г задлахгүй, `\` тэмдэгт утганд үлдэнэ.
Засвар: `AUTH_HASH='pbkdf2-sha256$…'` (ганц хашилтад, escape-гүй). Мөн `expo export` dist-ийг дахин үүсгэвэл `wrangler dev`-ийг дахин эхлүүл (assets 404).

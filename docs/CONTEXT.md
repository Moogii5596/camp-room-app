---
title: "CONTEXT — юу хаана байна"
type: Guide
status: Active
last_updated: 2026-12-09
tags: [context, moc]
---

# CONTEXT — юу хаана байна
> Дүрэм → `AGENTS.md`. Энэ файл зөвхөн зураглал: даалгаварт **аль файл, аль §**-ийг унших.

## 1. Даалгавар → унших
| Даалгавар | PRD § | Код |
|---|---|---|
| Ирцийн файлын импорт | §2.1–2.6, §2.8 | `src/domain/import/` |
| Ээлж солилцооны импорт, жолооч | §2.7–2.9, §3 (жолооч) | `src/domain/import/`, `src/domain/schedule/` |
| Хуваарь, автомат бөглөлт, overtime | §3 | `src/domain/schedule/` |
| Хоол, ор хоног, дүүргэлт | §2.2, §6.2 (дүүргэлтийн дүрэм) | `src/domain/stats/` |
| DB / migration | §5 | `worker/migrations/` |
| API | §4, §5, §6 (# мөр) | `worker/src/` |
| Нэвтрэлт, хамгаалалт | §4.1 | `worker/src/auth*` |
| Дэлгэц (UI) | §6 (тухайн #), §6.2 | `src/app/(board|employees|reports|admin)/`, `src/components/` (ui/, feedback/ = confirm/toast/төлөв, date-bar, screen, format); админ: `src/app/(admin)/` (`more` цэс, `import`, `history`, `settings`), `src/components/admin/` (файл унших/сонгох, урьдчилсан харагдац + шийдвэр, импортын дараах алхам, түүхийн формат/жагсаалт, тохиргооны хэсгүүд) |
| API клиент, mock | §4, `src/domain/types/api.ts` | `src/api/` (`api()`, `useApi`, `useWrite`→`components/feedback`, `useSettings`, `useAuth`, `useDevice`); mock = `src/api/mock/` (`EXPO_PUBLIC_API_MOCK=1`, `?mock=empty|error|slow`) |
| Тайлан Excel | §6.1 | `src/domain/report/` (`period.ts` = хугацаагаар); UI `src/app/(reports)/reports.tsx`, `src/components/reports/` (татах, хүснэгт) |
| PWA / офлайн, 2 хэрэглэгчийн зөрчил | §6 #14, §6.1 (сүүлийн догол), §6.2 (Утсанд суулгах), §8 | `src/offline/` (SW бүртгэл, суулгах helper, `InstallGuide`; A08-2: `read-cache.ts` GET кэш, `sync-engine.ts` дараалал/синк/зөрчил, `ops.ts` зам шалгах + optimistic давхарга, `storage.ts`/`idb-storage.ts` IndexedDB, `transport.ts`, `offline-client.ts` singleton + `submitWrite`, `use-sync-state.ts` hook), `public/` (`sw.js`, `manifest.webmanifest`, `icons/`), `src/app/+html.tsx` (root HTML) |
| Deploy | §4, §7 үе 9 | `worker/wrangler.toml` |
| Бодит датаар тулгах тест (A09) | §2.2, §2.3, §3 | `tests/` (`fixtures/november.ts` — ирц + Excel-ийн доод мөр, `fixtures/seed.ts` — 0002_seed.sql, `fixtures/pipelines.ts` — A02-3/A03-2 залгах); E2E `tests/e2e/` (`run.mjs` harness, `app.e2e.mts`, `npm run test:e2e`) |
| Тест өгөгдөл | §2.3 (хүлээгдэх тоо) | `docs/Өрөө бүртгэл.xlsx`, `docs/ShiftChange.xlsx`, `src/assets/rooms_master.xlsx` |

> Хавтас үүсгэх үед энэ хүснэгтийн «Код» баганыг бодит замаар шинэчилнэ.

## 2. Хуучин код (`main`)
`src/app/index.tsx` (828 мөр, expo-sqlite) → A05-1-д дэлгэцүүдэд хуваагдсан; `src/services/*`, `src/constants/campData.ts` устгагдсан (`web`).

## 3. Уншихгүй
`node_modules/`, `package-lock.json`, `assets/`, `dist/`, `.expo/`, `src/assets/employee.xlsx` (хэрэглэхгүй), `.xlsx`-ийг түүхийгээр, `docs/PRD.md`-ийг бүтнээр.

---
title: "PLAN — явц ба зогссон цэг"
type: Roadmap
status: Active
last_updated: 2026-12-09
tags: [plan, progress]
---

# PLAN — вэб апп (v2)
> Хүрээ, дүрэм → `docs/PRD.md` §7. Энд зөвхөн **явц, Зогссон цэг, техник шийдвэр**. Блок дуусах бүрт шинэчилнэ.

## Зогссон цэг
2026-12-09 (L3): **A08-2 ▶ шалгалтад** (салбар `a08-2`) — `src/offline` офлайн кэш + дараалал + синк + зөрчил; verify ногоон, wrangler dev (8788, цэвэр local D1) дээр бодит шалгасан. L2 холбох 4 алхам → «Агентуудын явц» A08-2 мөр. Дараа: A09 шалгалт.
2026-12-09 (L1): **Дүүргэлтийн дүрэм шинэчлэгдсэн** (PRD §6.2, хэрэглэгч баталсан) — `nightOccupancy` хосоос ИХ авахгүй, хонож буй бүгдийг тоолж, маргааш D1-ээр явахыг (`Occupant.next_code`) хасна; R1 + OVERTIME тоологдоно (706 = 6 хэтэрсэн тест). API (`occupantsStmt` дараа өдрийн код, stays/shiftchange) шинэчилсэн. wrangler dev: 11/04 кемпт 434 → дүүргэлт 288 (146 маргааш D1). verify ногоон.
2026-12-09 (L1): **API (давалгаа 2 L1) web-д нэгтгэсэн** — A02-3, A04-2, A04-3, A06-2 (A09 тус бүр шалгаж FAIL → засвар → нэгтгэсэн). Бүх 32 `/api/*` зам `worker/src/api/`-д, migration 0004 (change_log undo талбар). wrangler dev + цэвэр local D1-ээр бүх endpoint туршсан: ноябрийн ирц 619 мөр / 6850 stays (өдрийн нийт = файл), дахин dry-run бүгд өөрчлөлтгүй, ShiftChange 293, 409, undo, sync; change_log мөр бүр op_id-тэй, нэг batch. → **L2 (A05-x, A07-2), L3 (A08-2) API-д шууд холбогдож болно.** Анхаар: `/api/sync` нэг хүсэлтэд ≤10 op (D1 free 50 query); импортыг буцаахад хойших импорт байвал хориглоно. Local туршилт: `node scripts/agent/api.mjs METHOD /api/path [json]` (worker/.dev.vars-д AUTH_HASH-ийг single quote-оор, LESSONS).
2026-12-09 (L3): **A08-1 ✔ (A09 PASS), A09-1 бүтэц ✔ (A09 PASS-засвартай)** — `claude/tender-edison-u1jjuy` салбарт нэгтгэсэн, web-д merge хэрэглэгчийн зөвшөөрөл хүлээж байна. Дараа: A09-1-д A03-2 (`src/domain/rules`)-ыг `tests/fixtures/pipelines.ts` RulesAdapter-аар залгах; A02-3 → A09-1 бүрэн; A04-2 → A08-2.
2026-12-09 (L1): **A03-2 web-д нэгтгэсэн** — `src/domain/rules` (хоол/ор хоног `stayTotals`/`dailySummary`/`attendanceRowTotals`, дүүргэлт `nightOccupancy`/`occupancyLevel`/`skewedRoomWarnings`, `suggestRooms`, `overtimeWindow`/`planOvertimeDecision`, `planDrivers`), A09 шалгаж засвартай, verify ногоон, 25 тест (бодит файлаар 11/04 A+D хос шөнө). → **L2 A07-2 эхэлж болно.** L1 дараа: A02-3 + A04-2 (▶), дараа A04-3 + A06-2.
2026-12-09 (A00-int): **Давалгаа 1 нэгтгэсэн** — A01-2, A02-2, A03-1, A06-1, A07-1 A09-0 шалгаж (засвартай) `web`-д (2382235), merge бүрийн дараа verify ногоон, local D1 0001–0003 apply OK (147 өрөө). PRD §2.9 хэрэглэгч 2026-12-09 баталсан. Давалгаа 1-ээс үлдсэн A03-2, A05-1, A08-1 → давалгаа 2-т L1/L2/L3-ээр. Дараагийнх — **давалгаа 2**: L1 Backend, L2 Frontend, L3 Офлайн+Тест (AGENTS §8).
A04-1: `src/domain/types/api.ts` — бүх endpoint, DTO, 409 `ConflictBody`, `device` + `expected_updated_at`, `/api/sync`. Дараа: A02-1 `db.ts`-тэй нэр тулгах; A04-2/3 хэрэгжүүлнэ.

**A02-1 (2026-11-18):** `worker/migrations/0001_init.sql`, `0002_seed.sql`, `src/domain/types/db.ts`, `scripts/db/gen-rooms-seed.mjs` (a02-1 салбар). Шийдвэр: PRD-д байхгүй `driver_types` хүснэгт нэмсэн; хос ээлж = `shift_schedule.pair_code`; 824/826 = `rooms.is_new_hire_room`; `allowed_shifts` BUS/W/S өрөөнд л (бусад NULL); Sino/ACCL/Мак/ИТА/Эрхэт Түнш = `үндсэн` + company (хэрэглэгч тохиргооноос засна). `wrangler.toml` A01-1-ийнх.

## Үе шат
- [x] **1. Бэлтгэл** — `web` салбар; `npm install`; `npm run verify` ажиллаж байгаа эсэх; wrangler суулгах; `expo export --platform web` туршиж вэбд ажиллахгүй сангуудыг жагсаах (доорх «Шийдвэр»-т)
- [ ] **2. DB + ирцийн импорт** — migration + seed (stay_codes, shift_codes, shift_schedule, rooms); `src/domain/import` (таних, хэвшүүлэх, дутуу төлөв, зөрчил); ноябрийн файлаар тулгалт
- [ ] **3. Хуваарь + автомат бөглөлт** — `src/domain/schedule` + бодит датаар тест
- [x] **4. API (Worker)** — endpoint-ууд, change_log batch (2026-12-09, L1)
- [ ] **5. Вэб UI** — API клиент, дэлгэцүүд, вэбийн confirm/toast
- [ ] **6. Ээлж солилцооны импорт, жолооч** — эхлэхээс өмнө хэрэглэгчтэй нарийвчлалыг харна (PRD §8)
- [ ] **7. Түүх, тайлан** — 3 хуудастай .xlsx
- [ ] **8. PWA** — SW, IndexedDB, засварын дараалал, зөрчил
- [ ] **9. Байршуулалт, тест** — ⚠ deploy, домэйн, secret — хэрэглэгчийн зөвшөөрөлтэй

## Агентуудын явц (AGENTS.md §8)
Төлөв: — эхлээгүй · ▶ хийгдэж байна · ✔ дууссан (A09 шалгасан). Давалгаа дуусахад хэрэглэгч хүлээн авна.

| ID | Даалгавар | Хавтас | Давалгаа | Хамаарал | Үндсэн агент | Төлөв / зогссон цэг |
|---|---|---|---|---|---|---|
| A01-1 | Бэлтгэл: `web`, npm install, verify, wrangler, web export, `src/constants/theme.ts` сэргээх, вэбд ажиллахгүй сан | root, `src/constants` | 0 | — | A00 | ✔ web-д нэгтгэсэн (84d1301). A00: verify ногоон, local migration OK (147 өрөө) |
| A02-1 | Migration + seed (stay_codes, shift_codes, shift_schedule, driver_types, rooms) + DB төрөл | `worker/migrations`, `src/domain/types` | 0 | — | A00 | ✔ web-д нэгтгэсэн (84d1301). A00: verify ногоон, local migration OK (147 өрөө) |
| A04-1 | API гэрээ: замууд, request/response DTO | `src/domain/types/api.ts` | 0 | A02-1-тэй зэрэг | A00 | ✔ web-д нэгтгэсэн (a469b26). A00: verify ногоон. 37 зам; auth зам A01-2-т |
| A01-2 | Түр нэвтрэлт, Turnstile, оролдлогын хязгаар, noindex | `worker/auth` | 1 | A01-1 | A00 | ✔ web-д нэгтгэсэн (887a7b1). A09-0: verify, 0003 local apply, wrangler dev login/logout/me, 5 оролдлого → 429 ✔; засвар: IPv6 /64 түлхүүр, Secure cookie, `$` escape (.dev.vars). Нэвтрэх дэлгэц → A05-1 |
| A02-2 | Ирцийн файл уншигч, ID хэвшүүлэх, дутуу төлөв (+тест бодит файлаар) | `src/domain/import` | 1 | A02-1 | A00 | ✔ web-д нэгтгэсэн (3f28ce7). A09-0: verify, 619 мөр, өдрийн нийт = Excel-ийн доод мөр (0 зөрүү), §2.4/§2.8 ✔ |
| A03-1 | Хуваарь, автомат бөглөлт, явалтаар хасах (+тест) | `src/domain/schedule` | 1 | A02-1 | A00 | ✔ web-д нэгтгэсэн (6552f2a). A09-0: PRD §3 128/126/113/101, давталт 580/585 ✔; засвар: recomputeFuture overtime R-ийг сунгахгүй |
| A03-2 | Хоол / ор хоног, дүүргэлт (хос ээлж), өрөө санал болгох, overtime, жолооч | `src/domain/rules` | 1 | A02-1 | L1 Backend | ✔ web-д нэгтгэсэн. A09: PASS + засвар (шөнийн overtime-ийг санал болгохдоо тоолох, room_no null, жолооч таних). Бодит файл: 11/04 кемпт 434, дүүргэлт 288 (маргааш D1 хасагдсан, дүрэм 12-09 шинэчилсэн) |
| A05-1 | UI бүрхүүл: навигаци, API клиент (mock), confirm/toast | `src/app/_layout`, `src/api`, `src/components` | 1 | A04-1 | L2 Frontend | — |
| A06-1 | Ээлж солилцооны файл уншигч ба дүрэм (PRD §8 хэрэглэгчтэй тулгасны дараа) | `src/domain/shiftchange` | 1 | A02-1 | A00 | ✔ web-д нэгтгэсэн (2382235). lucid-brown сонгосон + засвар: import/schedule-ийг дахин ашиглана, darwin-оос огноо/утас/толгойн alias. 293=140+135+18, 289 ID + 4 нэр, ирцтэй зөрүү 0. Гэрээ: `ambiguous_name`, `candidates`, `choose_employee` (Worker/UI-д A06-2/A05) |
| A07-1 | Excel тайлан бичигч (одоогийн загвар, 3 хуудас) | `src/domain/report` | 1 | A02-1 | A00 | ✔ web-д нэгтгэсэн (3bcec20). A09-0: 3 хуудас, A–AK эхтэй 100%, өдрийн нийт томьёо эхтэй 0 зөрүү (TOTAL 6850) |
| A08-1 | PWA manifest, Service Worker, суулгах заавар | `public`, `src/offline` | 1 | A01-1 | L3 Офлайн+Тест | ✔ A09 шалгасан (PASS; web-д merge хүлээж байна). manifest/sw.js/icons, `+html.tsx`, `src/offline` (бүртгэл, суулгах helper, `InstallGuide`) + тест; wrangler dev+Playwright: SW controls, офлайн `/` ба гүн зам кэшээс ✔. `InstallGuide`/`registerServiceWorker` холбох → A05 |
| A02-3 | Импорт: dry-run, зөрүү, зөрчил, баталгаажуулах, бичих | `worker/api/import` | 2 | A02-2, A03-1 | L1 Backend | ✔ web-д нэгтгэсэн. A09 FAIL→засвар: ShiftChange дахин commit давхардал, нэг ID = нэг хүн (choose_employee), edit patch шалгалт, guardManual, id race → 409, dry-run шийдвэртэй. Ирц 619 / 6850 stays, өдрийн нийт 0 зөрүү |
| A04-2 | Endpoint: өрөө, ажилтан, stays, ирэлт / явалт (бөөнөөр), өрөө солих | `worker/api` | 2 | A04-1, A03 | L1 Backend | ✔ web-д нэгтгэсэн. A09 FAIL→засвар: явалт гараар зассан өдрийг алгасаад хойших автомат R-ийг бүрэн хасна (autofill.ts), засвартай/идэвхгүй өрөөнд оноохгүй, `MovementResult.skipped_manual` (гэрээнд нэмсэн) |
| A04-3 | Endpoint: түүх, undo, тохиргоо, тайлан, зэрэг засварын шалгалт | `worker/api` | 2 | A04-1, A02-3 | L1 Backend | ✔ web-д нэгтгэсэн. A09 FAIL→засвар: хойших импорт байвал импорт буцаахгүй, үүсгэсэн мөрийг буцаахад хойших өөрчлөлт → 409, sync ≤10 op/хүсэлт (үлдсэн нь rate_limited retry), stay_code ашиглагдаж байвал буцаахгүй |
| A05-2 | Самбар (өнгөт), ээлж солих өдрийн самбар | `src/app/(board)` | 2 | A05-1 | L2 Frontend | — |
| A05-3 | Ажилтан, хайлт, ирэлт / явалт, туслан гүйцэтгэгч, өрөөгүй, сарын харагдац | `src/app/(employees)` | 2 | A05-1 | L2 Frontend | — |
| A06-2 | Импортын дараах: сунгалтын шийдвэр, жолооч | `src/domain/shiftchange`, `worker/api` | 2 | A06-1, A03-2 | L1 Backend | ✔ web-д нэгтгэсэн. A09 FAIL→засвар: overtime until ≤ +35 хоног + guardManual, жолоочийн тоог багасгах, кемпт байгаа эсэхийг шалгах, ирцийн «Автобус n» BUS ажилтныг дахин ашиглах, plan.ts → overtimeWindow |
| A07-2 | Сарын хоол, хураангуй, хугацаагаар тайлан | `src/domain/report`, `src/app/(reports)` | 2 | A07-1, A03-2 | L2 Frontend | — |
| A08-2 | Офлайн дараалал, синк, зөрчлийн мэдэгдэл | `src/offline` | 2 | A08-1, A04-2 | L3 Офлайн+Тест | ▶ A09 шалгалт: PASS-засвартай (автомат дахин илгээлт зөвхөн PUT stays/PATCH ажилтан + зөвхөн өмнөх op-ийн бичилтээс; echo нь op-ийн бүх өдрийг шаардана — ижил нэртэй төхөөрөмж; IDB алдааны зам; +2 тест; wrangler dev 8789 дахин шалгасан). Merge хүлээж байна. `src/offline`: GET кэш (IndexedDB, network-first → офлайн/5xx кэш, auth ✖), дараалал (op_id uuid, ≤10/хүсэлт, 409 → issues, rate_limited/сүлжээ/5xx backoff, 401 зогсоно), `resolveConflict`, `useSyncState`; 16 тест; wrangler dev (local D1): 12 op → 2 хүсэлт, B төхөөрөмж → зөрчил (server_value/device) → retry_mine ✔, хариу гээгдсэн op давхар бичигдэхгүй, 401 → authRequired. **L2-д:** (1) `src/app/_layout.tsx` модулийн түвшинд `initOffline({ getDevice, transport: (b) => api('POST /api/sync', { body: b }) })`; `onUnauthorized`-ийн дараа нэвтрэхэд `resumeAfterLogin()`. (2) `use-api.ts`: GET-ийг `cachedCall(buildPath(route, params) + buildQuery(query), () => api(route, args))`-аар → `stale`, `cachedAt`, `pending`-ийг буцаах («Сүлжээгүй — HH:mm-ийн дата»). (3) Бичих 6 зам (`QUEUEABLE_ROUTES`): `submitWrite({ route, params, body }, () => api(route, args))` → `{queued:true}` бол toast «Дараалалд хадгаллаа»; импорт = шууд `api` (офлайнд товч идэвхгүй). (4) `useSyncState()`: толгойд офлайн/pendingCount/authRequired; `conflicts` (kind conflict: `conflict.conflicts[]` server_value vs your_value, server_device; rejected: error.message) → «Серверийнхийг үлдээх» = `resolveConflict(id,'keep_server')`, «Миний утгаар» = `'retry_mine'` (over_capacity: `{ body: { allow_over_capacity: true } }`). Гэрээний цоорхой (L1): сервер client op_id-аар давхардал шалгадаггүй (Tx өөрийн uuid) — клиент echo-оор нөхсөн; `POST /api/employees` офлайнд үүсгэсэн ажилтны id-г дараагийн op ашиглаж чадахгүй |
| A09-1 | Domain тест ноябрийн бодит датаар (Excel-ийн нийт дүнтэй тулгах) | `tests` | 2 | A02-3, A03 | L3 Офлайн+Тест | ▶ A03-2 залгагдсан, A02-3 хүлээж байна. `tests/november-reconcile.test.ts`: импорт = Excel 622–628 (0 зөрүү); `src/domain/rules` dailySummary/RulesAdapter = §2.2 томьёо × Excel доод мөр (өдөр бүр; сар: ор 6546, өглөө 6559, өдөр 6257, орой 6548), attendanceRowTotals = AL–AQ (594 мөр); дүүргэлт: бие даасан эталон (хэрэглэгч 2026-12-09) өрөө×шөнө бүр, хэтэрсэн 7/14/9/17/10/1, солихгүй шөнө домэйн = эталон, 11/04·11/11·706 `it.fails` (L1 засна), хазайсан 18, A+D 42 / B+C 28 (хоёр ээлж хоёулаа — батлагдсан); автомат бөглөлт 11/01–25 583/585; үлдсэн todo: A02-3 dry-run/D1/давтан импорт |
| A05-4 | Импорт, түүх, тайлан, тохиргоо (өрөөний тохиргоо) дэлгэц | `src/app/(admin)` | 3 | A04-3 | (давалгаа 3, дараа) | — |
| A09-2 | E2E: хөтөч, 2 төхөөрөмж, офлайн | `tests` | 3 | A05, A08 | (давалгаа 3, дараа) | — |
| A09-3 | Хамгаалалтын хяналт | — | 3 | A01-2 | (давалгаа 3, дараа) | — |
| A01-3 | ⚠ Байршуулалт `camp.gobiverse.website`, нөөцлөлт, заавар (хэрэглэгчийн зөвшөөрөлтэй) | `worker` | 3 | Бүгд | (давалгаа 3, дараа) | — |

## Техник шийдвэр (PRD-д нийцсэн, агент гаргасан)
- 2026-11-18 (A00): Нэвтрэлтийн замууд (`POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`) ба төрөл — A01-2, `src/domain/types/auth.ts`. `api.ts`-ийг өөрчлөхгүй.
- 2026-12-09 (хэрэглэгч): ээлж солих шөнийн дүүргэлт = R1 + сунгасан; 42/28 = хоёр ээлж хоёулаа. → L1: occupancy.ts засна (A09-1 it.fails 11/04=14, 11/11=17, 706=6)
- 2026-11-18: Domain логик `src/domain/` цэвэр TS (браузер + Worker хуваалцана); Worker `worker/`, migration `worker/migrations/`. Тест — vitest (domain).

- 2026-11-18 (A01-1): Worker `worker/wrangler.toml` (assets = `../dist`, SPA fallback, `/api/*` Worker-ээр түрүүлж), `worker/src/index.ts` (/api/health, бусад нь static). Скрипт: `npm run worker:dev`, `npm run build:web`. D1 `database_id` placeholder (local-д хангалттай) — remote үүсгэхэд (зөвшөөрөлтэй) солино. Root `tsconfig` `worker`-ийг хасч, `src/types/css.d.ts` нэмсэн (`animated-icon.module.css` алдаа засагдсан).
- **Вэбд ажиллахгүй сангууд** (`expo export --platform web` туршсан):
  - `expo-sqlite` — **бүтэц унана**: `wa-sqlite.wasm` resolve хийгдэхгүй. `src/services/database.ts`-ийг түр stub-аар (commit хийгээгүй, сэргээсэн) сольход бусад нь **бүтсэн** (3 статик route, 2.1MB). → Үе 5-д `database.ts`-ийг API клиентээр солино; `app.json`-ийн `expo-sqlite` plugin-ийг тэр үед хасна.
  - `expo-file-system/legacy` (database.ts, excelService.ts) — вэбд файл систем алга → `Blob` + `<a download>`, файл сонгоход `<input type=file>`.
  - `expo-sharing` (excelService.ts) — вэбд найдваргүй → дээрх Blob татаалт.
  - `expo-asset` (seed `src/assets/rooms_master.xlsx`) — seed = migration болсноор хэрэггүй.
  - `Alert.alert` (src/app/index.tsx, ~20 газар) — вэбд товч/callback ажиллахгүй → нийтлэг confirm/toast (A05-1).
  - `Platform.select({android})` (themed-text, theme.ts) — вэбд аюулгүй.
  - `xlsx` — вэбд ажиллана (цэвэр JS).
  - `expo-glass-effect`, `expo-symbols`, `expo-device`, `expo-web-browser` — export алдаагүй; ажиллагааг UI үед шалгана.

- 2026-12-09 (A08-2): **Офлайн дата:** IndexedDB `camp-offline` (cache/queue/issues/meta). GET network-first, сүлжээгүй/сүлжээний алдаа/5xx/429 → кэш (`stale`, `cachedAt`); 401/4xx дамжина; `/api/auth|sync|import|health` кэшлэхгүй. Дараалал: `/api/sync` ≤10 op, op_id тогтмол; хариу гээгдэж дахин илгээхэд сервер 409 буцаавал (энэ төхөөрөмж + ижил утга) бичигдсэн гэж үзнэ; энэ клиентийн өмнөх op-оос үүссэн 409 (`server_updated_at` ∈ өөрийн бичилт) → expected шинэчилж дахин (≤3); бусад 409 → `issues` (UI). Хүлээгдэж буй PATCH ажилтан / PUT stays-ийг GET хариунд давхарлана (`pending`). Сүлжээтэй + дараалал хоосон үед бичилт шууд (409-ийг UI шууд харуулна).
- 2026-12-09 (A08-1): **SW кэш:** `public/sw.js` (VERSION-оор кэш нэр) — install-д shell (/, manifest, icons) precache; `/_expo/static/*`, `/assets/*` cache-first; навигаци network-first → офлайнд кэшэлсэн хуудас / `/` (SPA); `/api/*` ба GET биш хүсэлтийг **хэзээ ч кэшлэхгүй** (дата → IndexedDB, A08-2); шинэчлэл `SKIP_WAITING` мессежээр (UI «Шинэчлэх»). Бүртгэл `src/app/+html.tsx`-ийн inline script-ээр (bundle-аас өмнө, metro :8081 дээр алгасна); `registerServiceWorker()` тэр бүртгэлийг дахин ашиглана. Шинэ release-д shell өөрчлөгдвөл `VERSION`-ийг нэмнэ. `public/assets` ✖ (Metro-ийн нөөцлөгдсөн зам) → icons `public/icons/`.
- 2026-12-09 (A00-int): A06-1 — lucid-brown сонгосон: PRD §2.9-ийг stays түвшинд бүрэн (гараар хамгаалалт, жолооч/сунгалтын асуулт, ирцтэй зөрүү 0) гүйцэтгэсэн; darwin зөвхөн заалт буцааж, Лхагвыг хатуу бичсэн, жолоочгүй.

## Нээлттэй / хэрэглэгчээс асуух
- A04-1: `driver_types` PRD §5-ын 9 хүснэгтэд алга, гэвч AGENTS §2 / PLAN A02-1 шаардана → PRD §5-д нэмэх үү?
- A04-1: `employees.id`, `imports.id`-г `number` (INTEGER PK) гэж авсан; A02-1 өөр бол DTO тааруулна.
- A04-1: PLAN-д хавтас `src/domain/api-types` байсан, даалгаварт `src/domain/types/api.ts` → сүүлийнхийг мөрдсөн.
- A04-1: Тайлан endpoint JSON буцаана (.xlsx-г браузер бичнэ, PRD §4). Сарын хоол = `reports/summary`.

- 2026-12-09 (L1): API суурь `worker/src/api/` — `router.ts` (зам = ApiRoutes), `write.ts` `Tx` (өгөгдөл + change_log нэг db.batch, json_each-ээр багцалж — D1: batch=1 query, ≤100 параметр/statement), `data.ts` (DTO, 409 `staleCheck`/`throwConflicts`). change_log: нэг үйлдэл = нэг `op_id`; импортын stays → ажилтан тутамд нэг `stays.bulk` мөр (өдөрт 100k бичилтийн хязгаар). Migration 0004: `date`, `row_key`, `op_id`, `undone`, `undo_of`. `DriverTypeDto.id` = driver_types rowid.

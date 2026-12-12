---
updated: 2026-12-12
---

# Зөвлөмж

## DATA-001 Нийтэд нээлттэй репод ажилтны бодит хувийн мэдээлэл
- severity: high
- type: legal
- status: open
- decide: owner
- found: 2026-12-12
- fixed:
- where: `src/assets/` (ажилтны Excel), `src/services/database.ts`

Репо нийтэд нээлттэй (public). `src/assets/` доторх ажилтны Excel файлд ~640 хүний овог, нэр, албан тушаал, ээлж,
өрөөний дугаар байгаа бөгөөд бодит өгөгдөл шиг харагдана. Файл аппын багцад (APK / IPA) мөн ордог тул аппыг суулгасан
хэн ч гаргаж авч чадна. Хувь хүний мэдээлэл хамгаалах хууль, ажил олгогчийн нууцлалын эрсдэл.

**Санал:** (1) эзэмшигч репог нэн даруй private болгох; (2) агент Excel-ийг зохиомол жишээгээр сольж, бодит жагсаалтыг
апп дотроос файл сонгож импортлох (`expo-document-picker`) болгох; (3) git түүхээс бүрэн арилгах бол force-push
шаардлагатай — эзэмшигчийн тусдаа зөвшөөрөл. Шийдвэр: `docs/STATUS.md` → `needs_owner` `employee-data-public-repo`.

## DATA-002 Өгөгдөл зөвхөн нэг утсанд — нөөцгүй
- severity: medium
- type: data
- status: open
- decide: owner
- found: 2026-12-12
- fixed:
- where: `src/services/database.ts`

Бүх өөрчлөлт (шилжүүлэлт, шинэ ажилтан, «EX») зөвхөн төхөөрөмжийн SQLite-д. Апп устгах, утас солих, эсвэл
«Бүх датаг устгаж, анхны утгаар шинэчлэх» (`resetDatabase`) дарахад анхны Excel-ээс хойших бүх өөрчлөлт алдагдана;
олон утас хооронд синк байхгүй.

**Санал:** ойрын хугацаанд reset-ээс өмнө автоматаар Excel экспорт хийх / анхааруулах; олон хэрэглэгч хэрэгтэй бол сервер
синк (`needs_owner` `app-goal`).

## BUG-001 «Дата Шинэчлэх / Sync» товч синк хийдэггүй
- severity: low
- type: bug
- status: open
- decide: agent
- found: 2026-12-12
- fixed:
- where: `src/app/index.tsx` (Тохиргоо таб)

Товч зөвхөн локал өгөгдлийг дахин уншаад «Дата амжилттай синхрончлогдлоо» гэж харуулдаг — хэрэглэгч өөр төхөөрөмж /
сервертэй синк болсон гэж ойлгож болно.

**Санал:** нэрийг «Дахин ачаалах» болгох, эсвэл бодит синк нэмэх хүртэл мессежийг засах.

## BUG-002 SQL-д давхар хашилттай `"EX"` утга
- severity: low
- type: bug
- status: open
- decide: agent
- found: 2026-12-12
- fixed:
- where: `src/services/database.ts` (`checkoutEmployeeEX`)

`UPDATE employees SET room_no = "EX"` — SQLite-д давхар хашилт нь баганын нэр; ийм багана байхгүй үед л мөр болж
хувирдаг (DQS горим). DQS хаалттай SQLite build-д «no such column: EX» алдаа гарч кемпээс буулгах ажиллахгүй.

**Санал:** `room_no = 'EX'` эсвэл параметрээр (`?`) дамжуулах.

## BUG-003 Expo загварын ашиглагдаагүй файлууд typecheck-ийг унагадаг
- severity: low
- type: bug
- status: open
- decide: agent
- found: 2026-12-12
- fixed:
- where: `src/components/`, `src/hooks/use-theme.ts`

`npx tsc --noEmit` 9 алдаатай: `@/constants/theme` ба `./animated-icon.module.css` олдохгүй. Эдгээр файл Expo загварын
үлдэгдэл бөгөөд `src/app/`-аас импортлогддоггүй тул апп ажиллахад нөлөөгүй, гэхдээ typecheck / lint-ийг шалгалт болгон
ашиглах боломжгүй болгодог. ESLint тохиргоо (`eslint.config.js`) мөн байхгүй.

**Санал:** ашиглагдаагүй загварын файлуудыг хасах эсвэл `src/constants/theme.ts`-ийг сэргээх; `eslint-config-expo` тохируулах.

## SEC-001 `xlsx` 0.18.5 (npm) — засварлагдахаа больсон, мэдэгдэж буй эмзэг байдалтай
- severity: low
- type: security
- status: open
- decide: agent
- found: 2026-12-12
- fixed:
- where: `package.json`

npm дээрх `xlsx` 0.18.5-д prototype pollution ба ReDoS эмзэг байдал мэдэгдэж байгаа, шинэ хувилбар npm-д гардаггүй.
Одоо зөвхөн аппын багцын файлыг уншдаг тул эрсдэл бага; хэрэглэгчийн файл импортлох болбол өснө.

**Санал:** импорт нэмэхээс өмнө SheetJS-ийн албан ёсны шинэ хувилбар (cdn.sheetjs.com, 0.20.x) эсвэл өөр сан руу шилжих.

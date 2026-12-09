---
title: "camp-room-app — README"
type: Guide
status: Active
last_updated: 2026-12-09
tags: [readme, setup, deploy, cloudflare]
---

# Өрөө бүртгэлийн апп (camp-room-app)

Кемпийн өрөө, ирц, хоол/ор хоногийн бүртгэлийн вэб апп. Expo SDK 57 (expo-router, react-native-web) static export + Cloudflare Worker API + D1, PWA. Хаяг: `https://camp.gobiverse.website`. 2 хэрэглэгч, нэг түр нэвтрэлт (Turnstile-тэй), Cloudflare үнэгүй багц.

Дүрэм → `AGENTS.md`, шаардлага → `docs/PRD.md`, явц → `docs/PLAN.md`, юу хаана → `docs/CONTEXT.md`.

> Командууд Windows **PowerShell 5.1**-д зориулсан: `&&` ✖ → мөр мөрөөр эсвэл `;`. `curl` биш `curl.exe`.

## Local хөгжүүлэлт

```powershell
npm install
npm run verify          # tsc + domain unit тест
npm run build:web       # expo export --platform web → dist/
npx wrangler d1 migrations apply camp-room-app --local -c worker/wrangler.toml
npm run worker:dev      # http://localhost:8787 (API + dist/)
```

- `dist/`-ийг дахин build хийсний дараа `worker:dev`-ийг дахин эхлүүл (эс бөгөөс assets 404). `EXPO_PUBLIC_*` өөрчилсөн бол `npx expo export --platform web --clear`.
- Local secret → `worker/.dev.vars` (git-д орохгүй). `AUTH_HASH`-ийг **single quote**-оор (dotenv `$`-г задалдаг, `\$` ажиллахгүй — `docs/LESSONS.md`):

  ```
  AUTH_HASH='pbkdf2-sha256$100000$...$...'
  SESSION_SECRET=local-dev-secret-change-me
  TURNSTILE_SECRET=1x0000000000000000000000000000000AA
  ```

  `AUTH_HASH` мөрийг `node scripts/auth/hash-password.mjs <нэр>` хэвлэнэ (stderr-т `.dev.vars мөр`). Нууц үг ≥ 10 тэмдэгт. `TURNSTILE_SECRET` дээрх нь Cloudflare-ийн **тест** түлхүүр (үргэлж давна), `wrangler.toml`-ийн тест site key-тэй хос.

## Байршуулалт

### GitHub-аас автомат deploy (Workers Builds) — 2026-12-09 сонгосон арга
Remote D1 `camp-room-app` (APAC) үүссэн, id `worker/wrangler.toml`-д. `web` салбарт push хийх бүрт Cloudflare build хийж, migration ажиллуулж, deploy хийнэ.
Dashboard → Workers & Pages → Create → Import a repository → `Moogii5596/camp-room-app`:
- Worker нэр: `camp-room-app` · Production branch: `web` · Root directory: `/worker`
- Build command: `cd .. && npm ci && npm run cf:build`
- Deploy command: `cd .. && npm run cf:deploy`
Дараа нь Settings → Variables and Secrets: `AUTH_HASH`, `SESSION_SECRET`, `TURNSTILE_SECRET` (Secret төрлөөр). Доорх 4, 6–7-р алхам хэвээр (Turnstile, secret-ийн утга, домэйн). 1–3, 5-р алхам нь гараар deploy хийх үед л.

Бүх алхмыг **хэрэглэгч өөрөө** хийнэ. ⚠ = эрсдэлтэй үйлдэл (AGENTS §4) — агент хийхгүй, хэрэглэгч шийдэж хийнэ. Нууц утгыг (нууц үг, secret) чат, баримт, commit-д бичихгүй.
Хавтас: төслийн үндэс (`E:\MoogiiDev\camp-room-app`). wrangler 4.164.

### 1. ⚠ Cloudflare-д нэвтрэх
`gobiverse.website` zone-ийг эзэмшдэг аккаунтаар (Free plan).
```powershell
npx wrangler login
npx wrangler whoami
```
**Шалгах:** `whoami` зөв имэйл, аккаунтыг харуулна.

### 2. ⚠ Remote D1 үүсгэх
```powershell
npx wrangler d1 create camp-room-app --location apac
```
- «Would you like Wrangler to add it on your behalf?» гэвэл **No** (binding `DB` toml-д аль хэдийн бий — давхардана).
- Гаралтын `database_id`-г `worker/wrangler.toml`-ийн `[[d1_databases]] database_id`-д (placeholder `0000…`-ийн оронд) тавьж commit хийнэ — нууц биш.

**Шалгах:** `npx wrangler d1 list` жагсаалтад `camp-room-app`, id нь toml-тай ижил.

### 3. ⚠ Migration remote-д
```powershell
npx wrangler d1 migrations list camp-room-app --remote -c worker/wrangler.toml
npx wrangler d1 migrations apply camp-room-app --remote -c worker/wrangler.toml
```
Баталгаажуулах асуултад `y`.

**Шалгах:**
```powershell
npx wrangler d1 execute camp-room-app --remote -c worker/wrangler.toml --command "SELECT COUNT(*) AS n FROM rooms"
```
→ `n = 147`. `migrations list` дахин ажиллуулахад «No migrations to apply».

### 4. ⚠ Turnstile widget
Dashboard → **Turnstile** → **Add widget**: нэр `camp-room-app`, Hostname `camp.gobiverse.website`, Widget mode **Managed**.
- **Site key** (нууц биш) → `worker/wrangler.toml` `[vars] TURNSTILE_SITE_KEY`-д (тест key `1x000…AA`-ийн оронд), commit.
- **Secret key** → алхам 6-д `TURNSTILE_SECRET`. Хаана ч бүү хадгал.

**Шалгах:** `npx wrangler deploy --dry-run -c worker/wrangler.toml` гаралтад `env.TURNSTILE_SITE_KEY` шинэ утгатай.

### 5. ⚠ Build + анхны deploy
Secret-ээс **өмнө** deploy хийнэ: Worker байхгүй үед `wrangler secret put` хоосон «draft» Worker үүсгэхийг асуудаг. Secret-гүй үед нэвтрэлт 500 (`internal`) буцааж, бусад API 401 — өгөгдөл ил гарахгүй (fail-closed).
```powershell
npm run verify
npm run build:web
npx wrangler deploy --dry-run -c worker/wrangler.toml
npx wrangler deploy -c worker/wrangler.toml
```
`--dry-run`-ийн сүүлд `Total Upload: … KiB`, bindings `env.DB`, `env.ASSETS`, `env.TURNSTILE_SITE_KEY` харагдана (одоо ~228 KiB / gzip ~54 KiB).

**Шалгах:** гаралтын `https://camp-room-app.<subdomain>.workers.dev` URL дээр
```powershell
curl.exe -s https://camp-room-app.<subdomain>.workers.dev/api/health
```
→ `{"ok":true,...}`.

### 6. ⚠ Secret-үүд
Deploy хийсэн Worker-т `secret put` бүр шинэ хувилбар үүсгэж шууд идэвхжүүлнэ. Утгыг prompt-д paste хийнэ (дэлгэцэнд харагдахгүй).

**AUTH_HASH** — нэвтрэх нэр + нууц үгийн PBKDF2 hash (нууц үг ≥ 10 тэмдэгт; нэр том/жижиг үсэг ялгахгүй):
```powershell
node scripts/auth/hash-password.mjs <нэр>
npx wrangler secret put AUTH_HASH -c worker/wrangler.toml
```
Эхний команд нууц үгийг асууж, сүүлийн мөрөнд `pbkdf2-sha256$100000$…` хэвлэнэ — **тэр мөрийг (quote-гүй)** хоёр дахь командын prompt-д paste. (`.dev.vars мөр` бол зөвхөн local-д.) Нэр, нууц үгийг өөр газар бичихгүй.

**SESSION_SECRET** — session cookie-ийн HMAC түлхүүр (ямар ч урттай мөр; 48 санамсаргүй байт). Шууд pipe — утга дэлгэцэнд гарахгүй:
```powershell
node -e "process.stdout.write(require('crypto').randomBytes(48).toString('base64url'))" | npx wrangler secret put SESSION_SECRET -c worker/wrangler.toml
```
Солиход бүх төхөөрөмж гарна (дахин нэвтэрнэ).

**TURNSTILE_SECRET** — алхам 4-ийн Secret key:
```powershell
npx wrangler secret put TURNSTILE_SECRET -c worker/wrangler.toml
```

**Шалгах:**
```powershell
npx wrangler secret list -c worker/wrangler.toml
```
→ `AUTH_HASH`, `SESSION_SECRET`, `TURNSTILE_SECRET` гурвуулаа (утга харагдахгүй). workers.dev URL-ээр браузерт нэвтрэх → амжилттай (Turnstile нь зөвхөн `camp.gobiverse.website` hostname-д тохирсон тул workers.dev дээр робот шалгалт унаж болно — тэгвэл алхам 7-ийн дараа шалга).

### 7. ⚠ Custom Domain `camp.gobiverse.website`
Санал: **wrangler.toml-оор** (тохиргоо git-д үлдэнэ). `gobiverse.website` DNS zone Cloudflare дээр (Active) байх ёстой; `camp` нэртэй DNS бичлэг урьдчилан **байхгүй** байх (Custom Domain өөрөө DNS + сертификат үүсгэнэ).

`worker/wrangler.toml`-ийн дээд хэсэгт бэлэн тайлбар мөрүүдийг идэвхжүүлнэ (бусад `[хүснэгт]`-ийн **өмнө** байх ёстой):
```toml
workers_dev = false
preview_urls = false

[[routes]]
pattern = "camp.gobiverse.website"
custom_domain = true
```
`workers_dev = false`, `preview_urls = false` — апп зөвхөн нэг хаягаар нээгдэнэ (`*.workers.dev`, version URL-ээр Turnstile/noindex-ийг тойрох, давхар хаяг үлдээхгүй).
```powershell
npx wrangler deploy --dry-run -c worker/wrangler.toml
npx wrangler deploy -c worker/wrangler.toml
```
Өөр арга: Dashboard → Workers & Pages → `camp-room-app` → Settings → Domains & Routes → Add → Custom domain. (Тэгвэл toml-д `workers_dev = false`-г л нэм — эс бөгөөс дараагийн deploy workers.dev-г буцааж асаана.)

**Шалгах:** deploy гаралтад `camp.gobiverse.website (custom domain)`; хэдэн минутын дараа `curl.exe -s https://camp.gobiverse.website/api/health` → `{"ok":true,...}`; хуучин workers.dev URL 404/алдаа.

### 8. ⚠ Bot Fight Mode
Dashboard → zone `gobiverse.website` → **Security** → **Settings** → «Bot traffic» шүүлтүүр → **Bot fight mode** ON (үнэгүй).
- Бүх zone-д үйлчилнэ, үл хамаарах дүрэм (skip) тавих боломжгүй. Браузерын `fetch` ихэвчлэн давна, харин `curl.exe` зэрэг скрипт challenge (403, `cf-mitigated: challenge`) авч болно.

**Шалгах:** **браузерт** (2 төхөөрөмж) `https://camp.gobiverse.website` → нэвтрэх → өгөгдөл ачаалах → гарах. Нэвтрэлт эсвэл API алдаа өгвөл Security → Events-ээс «Bot fight mode»-ийн үйлдлийг харж, шаардлагатай бол унтраана.

### 9. Нөөцлөлт
**D1 Time Travel** — автомат, үнэгүй; Free plan-д сүүлийн **7 хоног**ийн аль ч минут руу сэргээнэ (Paid 30 хоног; developers.cloudflare.com/d1/reference/time-travel, 2026-12-09-нд шалгасан).
```powershell
npx wrangler d1 time-travel info camp-room-app -c worker/wrangler.toml
```
→ одоогийн bookmark-ийг харуулна (зөвхөн уншина).
- ⚠ **Restore** (`npx wrangler d1 time-travel restore camp-room-app --timestamp=<RFC3339>`) нь бүх DB-г тэр мөч рүү буцаана — тэр хойших засвар алга болно. Зөвхөн хэрэглэгч шийдэж, эхлээд export хийж байж. Restore гаралтын «previous bookmark»-ийг тэмдэглэ (буцаах боломж).

⚠ **D1 export — САР БҮР** (хэрэглэгч 2026-12-09 шийдсэн; сарын эхний ажлын өдөр, өмнөх сарын тайлан гаргасны дараа). Хадгалах газар: **`E:\MoogiiDev\camp-backups`**. `--remote` боловч remote DB-д зөвхөн уншина — өөрчлөхгүй; Time Travel-ийн 7 хоногоос урт хадгалалт:
```powershell
npx wrangler d1 export camp-room-app --remote -c worker/wrangler.toml --output E:\MoogiiDev\camp-backups\backup-2026-12.sql
```
- Файлын нэр `backup-YYYY-MM.sql` (жнь 2027 оны 1-р сард `backup-2027-01.sql`).
- `camp-backups` хавтсыг **repo-гийн гадна** (git-д ✖ — ажилчдын өгөгдөл), + OneDrive/USB зэрэг 2 дахь газар. Сүүлийн 12 сарыг хадгал.
- Export хийх үед DB түр хариу өгөхгүй байж болно — ажлын бус цагаар.

**Шалгах / сэргээх дадлага** (жилд 1–2 удаа, зөвхөн local):
```powershell
Remove-Item -Recurse -Force worker\.wrangler\state\v3\d1
npx wrangler d1 execute camp-room-app --local -c worker/wrangler.toml --file E:\MoogiiDev\camp-backups\backup-2026-12.sql
npx wrangler d1 execute camp-room-app --local -c worker/wrangler.toml --command "SELECT COUNT(*) AS n FROM rooms"
```
→ `n = 147`, `npm run worker:dev`-ээр апп backup-ийн өгөгдлийг харуулна. (Эхний мөр зөвхөн **local** D1-ийг устгана.)

### 10. Эцсийн smoke шалгалт
```powershell
curl.exe -s https://camp.gobiverse.website/api/health
curl.exe -sI https://camp.gobiverse.website/
curl.exe -s https://camp.gobiverse.website/robots.txt
curl.exe -s -o NUL -w "%{http_code}" https://camp.gobiverse.website/api/rooms
```
**Хүлээгдэх:** health → `{"ok":true,...}`; толгойд `x-robots-tag: noindex, nofollow`; robots.txt → `User-agent: *` / `Disallow: /`; нэвтрээгүй API → `401`. (Bot Fight Mode `curl.exe`-д 403 challenge өгвөл энэ хэвийн — браузерын DevTools → Network-оос ижил толгойг шалга.)
Браузерт: нэвтрэх (Turnstile гарч ирнэ) → 5 удаа буруу нууц үг → түр хаагдана (429) → 10 мин дараа зөв нууц үгээр орно; гарах; PWA суулгах; офлайнаар нээх.

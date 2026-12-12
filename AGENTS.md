# Camp room app (Expo) — AGENTS.md

> **Ажлын дүрэм энд байхгүй — зөвхөн порталд нэг газар** (gobiverse-studio төслийн `hub/standard`; бүх төсөл, бүх
> агентад нэг). Сесс эхлэхэд MCP `gobiverse` (`.mcp.json`) → `gobiverse_brief`: дүрэм түүний эхэнд бүтнээр, хувилбартай.
> Портал холбогдохгүй эсвэл дүрмийг уншиж чадахгүй бол ажлаа зогсооно — репод юу ч өөрчлөхгүй.
> Энэ файлд зөвхөн доорх төслийн техникийн мэдээлэл (код). `CLAUDE.md` = `@AGENTS.md` + энэ заалт.

## Төслийн техникийн мэдээлэл

### Expo HAS CHANGED
Read the exact versioned docs at https://docs.expo.dev/versions/v57.0.0/ before writing any code.

- Кемпийн өрөө хуваарилалтын мобайл апп (Expo SDK 57, expo-router, React Native 0.86). Өгөгдөл зөвхөн төхөөрөмжийн
  SQLite-д (`src/services/database.ts`); анхны өгөгдлийг `src/assets/*.xlsx`-ээс ачаална (бодит хувийн мэдээлэлтэй —
  порталын `findings` DATA-001), тайланг Excel-ээр экспортлоно. Сервер, синк байхгүй. Build: EAS (`eas.json`).
- Шалгалт: `npx tsc --noEmit`, `npm run lint` (`expo lint`). ESLint тохиргоо репод байхгүй — `expo lint` анх
  ажиллахдаа `eslint.config.js` үүсгэж `package.json`-ийг өөрчилдөг; Expo загварын ашиглагдаагүй файлуудад typecheck
  алдаатай (порталын `findings` BUG-003).
- Shallow clone дээр push: `git -c push.negotiate=true push`.

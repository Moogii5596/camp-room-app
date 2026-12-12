# CONTEXT — юу хаана байна

> Ажлын дүрэм → `AGENTS.md`. Энэ файл зөвхөн зураглал: даалгаварт **аль файлыг** унших. Бүгдийг уншихгүй.

## Эхлэх
- Төлөв → `docs/STATUS.md` · явц → `docs/progress/README.md` · зөвлөмж → `docs/FINDINGS.md` · шийдвэр → `docs/plan/README.md`

## Даалгавар → унших файл
| Даалгавар | Унших (дарааллаар) |
|---|---|
| Дэлгэц, UI (самбар, хайлт, тохиргоо, модал) | `src/app/index.tsx` (бүх дэлгэц нэг файлд, `activeTab`) |
| Навигаци | `src/app/_layout.tsx` (expo-router Stack) |
| Өгөгдлийн сан, хүснэгт, CRUD | `src/services/database.ts` → `src/constants/campData.ts` (төрөл) |
| Excel-ээс анхны өгөгдөл ачаалах | `src/services/database.ts` (`initDatabase`) → `src/assets/*.xlsx` |
| Excel тайлан экспорт | `src/services/excelService.ts` |
| Өнгө, загвар | `src/app/index.tsx` (`StyleSheet`); `src/components/`, `src/hooks/` нь Expo загварын үлдэгдэл, ашиглагдахгүй (BUG-003) |
| Аппын тохиргоо, build | `app.json`, `eas.json`, `metro.config.js`, `tsconfig.json` |
| Алдаа засах | `docs/lessons/` (байгаа бол) → `docs/FINDINGS.md` → тухайн файл |

## Кодын зураг
| Хавтас | Юу |
|---|---|
| `src/app/` | expo-router дэлгэц |
| `src/services/` | SQLite, Excel импорт / экспорт |
| `src/constants/` | төрөл ба өрөөний жишээ жагсаалт |
| `src/components/`, `src/hooks/` | Expo загварын үлдэгдэл (ашиглагдахгүй, `@/constants/theme` дутуу) |
| `src/assets/` | анхны өгөгдлийн Excel |
| `assets/` | icon, splash |
| `scripts/` | `reset-project.js` (Expo загвар) |

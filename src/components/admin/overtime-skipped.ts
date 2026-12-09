/**
 * Сунгах / буух шийдвэрийн хариуны `skipped` (гараар зассан тул сервер дараагүй өдрүүд, guardManual) → анхааруулгын текст.
 * 400 биш — шийдвэр хадгалагдсан, гэхдээ тэр өдрүүдийг гараар шалгах хэрэгтэй (хэрэглэгч 2026-12-09, A00 шийдвэр).
 */
// Зөвхөн төрөл + харьцангуй импорт (vitest-д `@/` alias алга)
import type { OvertimeDecisionsResponse } from '../../domain/types/api';

const mmdd = (iso: string) => `${iso.slice(5, 7)}/${iso.slice(8, 10)}`;

export function overtimeSkippedWarning(res: unknown): string | null {
  const list = (res as Partial<OvertimeDecisionsResponse> | undefined)?.skipped;
  if (!Array.isArray(list) || !list.length) return null;
  const lines = list.map((s) => `• ${s.label}: ${s.days.map((d) => `${mmdd(d.date)} «${d.code}»`).join(', ')}`);
  return `Гараар зассан өдрийг өөрчлөөгүй — завсрын өдөр хоосон / зөрүүтэй үлдсэн байж болно, шалгаж засна уу:\n${lines.join('\n')}`;
}

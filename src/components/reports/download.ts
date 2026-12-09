/**
 * Тайлангийн .xlsx-ийг браузерт бичиж татах (PRD §4: серверт файл хадгалахгүй).
 * xlsx сан том тул `@/domain/report`-ийг хэрэгтэй үед л ачаална.
 */
import { Platform } from 'react-native';

import { api } from '@/api';
import type { ChangesReportResponse, IsoDate, IsoMonth, SettingsResponse, SummaryReportResponse } from '@/domain/types/api';

export type ReportPeriod = { kind: 'month'; month: IsoMonth } | { kind: 'range'; from: IsoDate; to: IsoDate };

function saveBlob(bytes: Uint8Array, mime: string, fileName: string) {
  if (Platform.OS !== 'web' || typeof document === 'undefined') throw new Error('Excel татах нь зөвхөн вэб хөтчид ажиллана.');
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** API-аас «Ирц» (сар бүр), «Өөрчлөлт», «Хураангуй»-г татаж .xlsx үүсгээд татна. Буцаах = файлын нэр. */
export async function downloadReport(period: ReportPeriod, settings: SettingsResponse): Promise<string> {
  const rep = await import('@/domain/report');
  const { monthRange } = await import('@/domain/schedule');
  const { from, to } = period.kind === 'month' ? monthRange(period.month) : period;
  const months = rep.monthsInRange(from, to);
  const [attendance, changes, summary] = await Promise.all([
    Promise.all(months.map((month) => api('GET /api/reports/attendance', { query: { month } }))),
    api('GET /api/reports/changes', { query: { from, to } }) as Promise<ChangesReportResponse>,
    api('GET /api/reports/summary', { query: { from, to } }) as Promise<SummaryReportResponse>,
  ]);
  const clipped = attendance.map((a) => (period.kind === 'month' ? a : rep.clipAttendance(a, from, to, settings.stay_codes)));
  // Хугацааны тайланд хоосон сарын «Ирц» хуудсыг хасна (бүгд хоосон бол эхнийхийг үлдээнэ)
  const nonEmpty = clipped.filter((a) => a.rows.length > 0);
  const attendanceMonths = nonEmpty.length ? nonEmpty : clipped.slice(0, 1);
  const bytes = rep.writeReportXlsx({
    stayCodes: settings.stay_codes,
    attendanceMonths,
    changes,
    summary,
    summaryOptions: { shiftOrder: settings.shift_codes.map((s) => s.code) },
  });
  const name = rep.reportFileName(period.kind === 'month' ? period.month : { from, to });
  saveBlob(bytes, rep.XLSX_MIME, name);
  return name;
}

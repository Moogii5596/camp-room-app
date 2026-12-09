// «Өөрчлөлт» хуудас (PRD §6.1): огноо, цаг:минут (УБ), хэн, эх сурвалж, ажилтан, талбар, өмнөх, шинэ.
import type { ChangesReportResponse, IsoDateTimeUtc } from '../types/api';
import { finish, setStr, type Sheet } from './cells';

const UB_OFFSET_MS = 8 * 60 * 60 * 1000;

/** UTC → Улаанбаатар (UTC+8): { date: 'YYYY-MM-DD', time: 'HH:mm' } */
export function toUb(at: IsoDateTimeUtc): { date: string; time: string } {
  const t = Date.parse(at);
  if (Number.isNaN(t)) return { date: at, time: '' };
  const iso = new Date(t + UB_OFFSET_MS).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

const SOURCE_LABEL: Record<string, string> = { app: 'Апп', import: 'Импорт', автомат: 'Автомат' };

export const CHANGES_SHEET_NAME = 'Өөрчлөлт';
const HEADER = ['Огноо', 'Цаг', 'Хэн', 'Эх сурвалж', 'Үйлдэл', 'Ажилтан', 'Талбар', 'Өмнөх', 'Шинэ', 'Буцаагдсан'];

export function buildChangesSheet(report: ChangesReportResponse): Sheet {
  const ws: Sheet = {};
  HEADER.forEach((h, c) => setStr(ws, 0, c, h));
  report.rows.forEach((row, i) => {
    const r = i + 1;
    const { date, time } = toUb(row.at);
    setStr(ws, r, 0, date);
    setStr(ws, r, 1, time);
    setStr(ws, r, 2, row.device);
    setStr(ws, r, 3, SOURCE_LABEL[row.source] ?? row.source);
    setStr(ws, r, 4, row.action);
    setStr(ws, r, 5, row.employee_label);
    setStr(ws, r, 6, row.field);
    setStr(ws, r, 7, row.old_value);
    setStr(ws, r, 8, row.new_value);
    if (row.undone) setStr(ws, r, 9, 'Тийм');
  });
  return finish(ws, report.rows.length, HEADER.length - 1, [11, 6, 14, 10, 16, 30, 14, 14, 14, 10]);
}

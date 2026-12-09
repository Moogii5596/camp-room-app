/** Харуулах формат (УБ цаг, UTC+8). Огноо `YYYY-MM-DD` хуанлийн өдөр. */
import { addDays, ubToday, weekday } from '@/domain/schedule';
import type { EmployeeDto } from '@/domain/types/api';

export const WEEKDAYS = ['Ням', 'Даваа', 'Мягмар', 'Лхагва', 'Пүрэв', 'Баасан', 'Бямба'];

export { addDays, ubToday };

/** '2026-12-09' → '12/09 Лхагва' */
export function dateLabel(date: string): string {
  return `${date.slice(5, 7)}/${date.slice(8, 10)} ${WEEKDAYS[weekday(date)]}`;
}

/** UTC ISO → 'YYYY-MM-DD HH:mm' (УБ) */
export function ubDateTime(iso: string): string {
  const d = new Date(new Date(iso).getTime() + 8 * 3_600_000);
  return d.toISOString().slice(0, 16).replace('T', ' ');
}

/** «02103 Овог Нэр» эсвэл ID-гүй бол «(NEW11.04) Овог Нэр» */
export function employeeLabel(e: Pick<EmployeeDto, 'emp_code' | 'raw_id' | 'surname' | 'name'>): string {
  const id = e.emp_code ?? (e.raw_id ? `(${e.raw_id})` : 'ID-гүй');
  return `${id} ${[e.surname, e.name].filter(Boolean).join(' ')}`.trim();
}

export function isIsoDateString(v: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
}

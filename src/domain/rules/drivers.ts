// Автобусны жолооч (PRD §3): ээлж солилцооны импортын дараа төрөл бүрийн тоог оруулна; тогтмол өрөөнд
// ирсэн өдөр R1, маргааш D1. Төрөл, өрөө, нэрийн суурь нь driver_types (тохиргоо)-оос.
import { StayPlanner, type DayStay, type StayPlan } from '../schedule/autofill';
import { addDays } from '../schedule/dates';
import type { DriverTypeRow, EmployeeRow, IsoDate, NewEmployee, StaySource } from '../types/db';

export const DRIVER_STAY_SOURCE: StaySource = 'ээлж солилцоо';

export interface DriverPlanInput {
  /** R1 өдөр */
  date: IsoDate;
  driverTypes: readonly Pick<DriverTypeRow, 'code' | 'label' | 'room_no' | 'name_base' | 'active'>[];
  counts: readonly { code: string; count: number }[];
  existing: readonly Pick<EmployeeRow, 'id' | 'name' | 'surname' | 'shift_code' | 'active'>[];
  stays: readonly ({ employee_id: number } & DayStay)[];
  /** Жолоочийн ээлжийн код (тохиргооноос, жнь 'BUS') */
  busShiftCode: string;
}

export interface DriverRef {
  employee_id: number | null;
  new_key: string | null;
}

export interface DriverPlan {
  new_employees: Array<{ key: string; employee: NewEmployee }>;
  /** Идэвхгүй байсныг дахин идэвхжүүлэх ажилтнууд */
  reactivate_ids: number[];
  per_employee: Array<{ ref: DriverRef; plan: StayPlan }>;
  /**
   * Тоо багассан: энэ үйлдлээр бичигдсэн R1(date)/D1(date+1) хостой илүү жолоочийн тэр хоёр өдрийг устгана
   * (source 'ээлж солилцоо' — гараар зассаныг хөндөхгүй).
   */
  removals: Array<{ employee_id: number; plan: StayPlan }>;
}

const fullName = (e: { surname: string | null; name: string }) => `${e.surname ?? ''} ${e.name}`.trim();
const byName = (a: { name: string; surname: string | null; id: number }, b: { name: string; surname: string | null; id: number }) =>
  fullName(a).localeCompare(fullName(b), 'mn', { numeric: true }) || a.id - b.id;

/**
 * Жолоочийн тоо → ажилтан, stays. Төрөл бүрт `count` слот; слот бүрт байгаа жолоочийг дараах дарааллаар дахин ашиглана:
 *  1) энэ өдөр тэр өрөөнд R1-тэй (өмнө нь энэ үйлдлээр оруулсан — дахин ажиллуулахад өөрчлөлтгүй);
 *  2) «<name_base> n» нэртэй (жолооч эсвэл ээлжгүй; идэвхгүй бол дахин идэвхжүүлнэ);
 *  3) идэвхтэй жолооч (busShiftCode), date хүртэлх сүүлийн stays-ийн өрөө = төрлийн өрөө (ирцийн импорт «Автобус 1…»
 *     гэж нэрлэдэг), нэрээр эрэмбэлж.
 * Үлдсэнд шинэ «<name_base> n» (n = давхцахгүй хамгийн бага) үүсгэнэ. Тоо багассан бол илүүг `removals`.
 */
export function planDrivers(input: DriverPlanInput): DriverPlan {
  const out: DriverPlan = { new_employees: [], reactivate_ids: [], per_employee: [], removals: [] };
  const counts = new Map<string, number>();
  for (const c of input.counts) counts.set(c.code, (counts.get(c.code) ?? 0) + Math.max(0, Math.floor(c.count)));
  const next = addDays(input.date, 1);
  const used = new Set<number>();
  const staysOf = (id: number) => input.stays.filter((s) => s.employee_id === id);
  const isDriverDay = (id: number, date: IsoDate, code: string, room: string) =>
    input.stays.some((s) => s.employee_id === id && s.date === date && s.code === code && s.room_no === room && s.source === DRIVER_STAY_SOURCE);
  const lastRoom = (id: number) =>
    input.stays
      .filter((s) => s.employee_id === id && s.date <= input.date)
      .reduce<{ date: IsoDate; room_no: string | null } | null>((a, s) => (!a || s.date > a.date ? s : a), null)?.room_no ?? null;
  const takenNames = new Set(
    input.existing.filter((e) => e.shift_code === input.busShiftCode || e.shift_code === null).flatMap((e) => [e.name, fullName(e)]),
  );
  const bus = input.existing.filter((e) => e.shift_code === input.busShiftCode);

  for (const t of input.driverTypes) {
    if (!t.active) continue;
    const n = counts.get(t.code) ?? 0;
    const nameOf = (e: { name: string; surname: string | null }) => {
      for (const x of [e.name, fullName(e)]) {
        const m = x.startsWith(`${t.name_base} `) ? /^\d+$/.exec(x.slice(t.name_base.length + 1)) : null;
        if (m) return Number(m[0]);
      }
      return null;
    };
    const pool = [
      ...bus.filter((e) => isDriverDay(e.id, input.date, 'R1', t.room_no)).sort(byName),
      ...input.existing
        .filter((e) => (e.shift_code === input.busShiftCode || e.shift_code === null) && nameOf(e) !== null)
        .sort((a, b) => nameOf(a)! - nameOf(b)! || b.active - a.active || a.id - b.id),
      ...bus.filter((e) => e.active && lastRoom(e.id) === t.room_no).sort(byName),
    ];
    for (let i = 1; i <= n; i++) {
      const match = pool.find((e) => !used.has(e.id));
      let ref: DriverRef;
      let stays: DayStay[] = [];
      if (match) {
        used.add(match.id);
        if (!match.active) out.reactivate_ids.push(match.id);
        ref = { employee_id: match.id, new_key: null };
        stays = staysOf(match.id);
      } else {
        let k = 1;
        while (takenNames.has(`${t.name_base} ${k}`)) k++;
        const name = `${t.name_base} ${k}`;
        takenNames.add(name);
        const key = `${t.code}:${i}`;
        out.new_employees.push({
          key,
          employee: {
            emp_code: null,
            raw_id: null,
            surname: null,
            name,
            job_position: t.label,
            shift_code: input.busShiftCode,
            phone: null,
            department: null,
            active: 1,
          },
        });
        ref = { employee_id: null, new_key: key };
      }
      const plan = new StayPlanner(stays)
        .arrive({ date: input.date, code: 'R1', source: DRIVER_STAY_SOURCE, room_no: t.room_no, departure: next })
        .depart({ date: next, code: 'D1', source: DRIVER_STAY_SOURCE, room_no: t.room_no })
        .result();
      out.per_employee.push({ ref, plan });
    }
  }

  // Тоо багассан: сонгогдоогүй ч энэ өдрийн жолоочийн хостой (R1 date + D1 date+1, тэр өрөөнд) жолооч
  for (const t of input.driverTypes) {
    for (const e of bus) {
      if (used.has(e.id) || !isDriverDay(e.id, input.date, 'R1', t.room_no) || !isDriverDay(e.id, next, 'D1', t.room_no)) continue;
      used.add(e.id);
      const before = (d: IsoDate) => {
        const s = input.stays.find((x) => x.employee_id === e.id && x.date === d)!;
        return { date: d, code: s.code, source: s.source, planned: s.planned, room_no: s.room_no, raw_room: s.raw_room ?? null };
      };
      out.removals.push({
        employee_id: e.id,
        plan: {
          ops: [
            { kind: 'delete', date: input.date, before: before(input.date) },
            { kind: 'delete', date: next, before: before(next) },
          ],
          skipped: [],
        },
      });
    }
  }
  return out;
}

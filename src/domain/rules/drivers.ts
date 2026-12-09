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
}

const fullName = (e: { surname: string | null; name: string }) => `${e.surname ?? ''} ${e.name}`.trim();

export function planDrivers(input: DriverPlanInput): DriverPlan {
  const out: DriverPlan = { new_employees: [], reactivate_ids: [], per_employee: [] };
  const counts = new Map<string, number>();
  for (const c of input.counts) counts.set(c.code, (counts.get(c.code) ?? 0) + Math.max(0, Math.floor(c.count)));
  const next = addDays(input.date, 1);
  const used = new Set<number>();

  for (const t of input.driverTypes) {
    if (!t.active) continue;
    const n = counts.get(t.code) ?? 0;
    for (let i = 1; i <= n; i++) {
      const name = `${t.name_base} ${i}`;
      const match = input.existing
        // Зөвхөн жолоочийн (эсвэл ээлжгүй) ажилтныг дахин ашиглана — ижил нэртэй энгийн ажилтныг биш
        .filter(
          (e) =>
            !used.has(e.id) &&
            (e.shift_code === input.busShiftCode || e.shift_code === null) &&
            (e.name === name || fullName(e) === name),
        )
        .sort((a, b) => b.active - a.active || a.id - b.id)[0];
      let ref: DriverRef;
      let stays: DayStay[] = [];
      if (match) {
        used.add(match.id);
        if (!match.active) out.reactivate_ids.push(match.id);
        ref = { employee_id: match.id, new_key: null };
        stays = input.stays.filter((s) => s.employee_id === match.id);
      } else {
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
  return out;
}

/**
 * Mock өгөгдөл (L1-ийн endpoint бэлэн болтол). Санах ойд, хуудас дахин ачаалахад анхны төлөвтөө буцна.
 * Тодорхой (seed-тэй PRNG) — хуудас бүрт ижил дата. Бодит дүрэм (дүүргэлт, автомат бөглөлт) = L1 / A03-2;
 * энд ойролцоо хувилбар л.
 */
import { addDays, eachDay, monthRange, projectedCode, ubToday } from '@/domain/schedule';
import type {
  ChangeLogDto,
  DriverTypeDto,
  EmployeeDto,
  ImportDto,
  IsoDate,
  OccupantKind,
  RoomDto,
  ShiftCodeDto,
  ShiftScheduleDto,
  StayCodeDto,
  StayDto,
  StaySource,
} from '@/domain/types/api';

import { ROOM_SEED } from './rooms-seed';

export const nowIso = () => new Date().toISOString();
const SEED_AT = '2026-11-20T02:00:00.000Z';

export const STAY_CODES: StayCodeDto[] = [
  { code: 'R', label: 'Бүтэн өдөр кемпт', breakfast: 1, lunch: 1, dinner: 1, bed_night: 1 },
  { code: 'R1', label: 'Оройн хоолны цагаар ирсэн', breakfast: 0, lunch: 0, dinner: 1, bed_night: 1 },
  { code: 'R2', label: 'Өдрийн хоолны цагаар ирсэн', breakfast: 0, lunch: 1, dinner: 1, bed_night: 1 },
  { code: 'R3', label: 'Өглөөний хоолны цагаар ирсэн', breakfast: 1, lunch: 1, dinner: 1, bed_night: 1 },
  { code: 'D1', label: 'Өглөө явсан (ээлжийн автобус)', breakfast: 1, lunch: 0, dinner: 0, bed_night: 0 },
  { code: 'D2', label: 'Өдрийн хоолны дараа явсан', breakfast: 1, lunch: 1, dinner: 0, bed_night: 0 },
  { code: 'D3', label: 'Оройн хоолны дараа явсан', breakfast: 1, lunch: 1, dinner: 1, bed_night: 0 },
];

export const SHIFT_CODES: ShiftCodeDto[] = [
  { code: 'A', label: 'Ажлын ээлж A', kind: 'үндсэн', has_schedule: true, fixed_room: null, active: true },
  { code: 'B', label: 'Ажлын ээлж B', kind: 'үндсэн', has_schedule: true, fixed_room: null, active: true },
  { code: 'C', label: 'Ажлын ээлж C', kind: 'үндсэн', has_schedule: true, fixed_room: null, active: true },
  { code: 'D', label: 'Ажлын ээлж D', kind: 'үндсэн', has_schedule: true, fixed_room: null, active: true },
  { code: 'N', label: 'Ээлжгүй үндсэн ажилтан', kind: 'үндсэн', has_schedule: false, fixed_room: null, active: true },
  { code: 'NEW', label: 'Шинэ ажилтан', kind: 'үндсэн', has_schedule: false, fixed_room: null, active: true },
  { code: 'W', label: 'Дугуйн компани', kind: 'туслан', has_schedule: false, fixed_room: null, active: true },
  { code: 'S', label: 'Харуул', kind: 'туслан', has_schedule: false, fixed_room: null, active: true },
  { code: 'BUS', label: 'Ээлжийн автобусны жолооч', kind: 'туслан', has_schedule: false, fixed_room: null, active: true },
  { code: 'Z', label: 'Зочин', kind: 'зочин', has_schedule: false, fixed_room: null, active: true },
];

export const SHIFT_SCHEDULE: ShiftScheduleDto[] = [
  { shift_code: 'A', anchor_in_date: '2026-11-04', cycle_days: 28, onsite_days: 14 },
  { shift_code: 'C', anchor_in_date: '2026-11-11', cycle_days: 28, onsite_days: 14 },
  { shift_code: 'D', anchor_in_date: '2026-11-18', cycle_days: 28, onsite_days: 14 },
  { shift_code: 'B', anchor_in_date: '2026-11-25', cycle_days: 28, onsite_days: 14 },
];
export const PAIR: Record<string, string> = { A: 'D', D: 'A', B: 'C', C: 'B' };

export const DRIVER_TYPES: DriverTypeDto[] = [
  { id: 1, label: 'УБ жолооч', room_no: '912', active: true },
  { id: 2, label: 'Баянхонгор жолооч', room_no: '913', active: true },
];

// ───────── PRNG ─────────
let seed = 20261209;
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};
const pick = <T>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];

const SURNAMES = ['Бат', 'Дорж', 'Цэрэн', 'Ганбаатар', 'Сүхбаатар', 'Очир', 'Пүрэв', 'Нямдорж', 'Энхбаяр', 'Мөнх', 'Төмөр', 'Баяр', 'Жаргал', 'Лхагва'];
const NAMES = ['Болд', 'Сарнай', 'Тэмүүлэн', 'Оюун', 'Ганзориг', 'Номин', 'Хулан', 'Анар', 'Батзаяа', 'Энхтуяа', 'Мөнхжин', 'Сайхан', 'Дөлгөөн', 'Түвшин', 'Отгон', 'Цогт'];
const CN_NAMES = ['Wang Wei', 'Li Na', 'Zhang Wei', 'Liu Yang', 'Chen Jie', 'Yang Fan', 'Zhao Lei'];
const JOBS = ['Оператор', 'Механик', 'Цахилгаанчин', 'Тогооч', 'Инженер', 'Гагнуурчин', 'Жолооч', 'Нярав', 'Туслах ажилтан'];

// ───────── Store ─────────
export interface MockDb {
  rooms: Map<string, RoomDto>;
  employees: Map<number, EmployeeDto>;
  /** employee_id → date → stay */
  stays: Map<number, Map<IsoDate, StayDto>>;
  log: ChangeLogDto[];
  /** change_log id → буцаах үйлдэл */
  undo: Map<number, () => void>;
  imports: ImportDto[];
  nextEmpId: number;
  /** overtime шийдвэр гарсан ажилтан (mock) */
  decided: Set<number>;
  nextLogId: number;
}

function roomDto(r: (typeof ROOM_SEED)[number]): RoomDto {
  const [room_no, block_no, room_type, room_size, allowed, kind, company, newHire] = r;
  return {
    room_no,
    block_no: String(block_no),
    room_type,
    room_size,
    allowed_shifts: allowed ? allowed.split(',') : [],
    occupant_kind: kind as OccupantKind,
    company,
    is_new_hire_room: newHire === 1,
    under_repair: false,
    active: true,
    updated_at: SEED_AT,
  };
}

function build(): MockDb {
  seed = 20261209;
  const db: MockDb = {
    rooms: new Map(),
    employees: new Map(),
    stays: new Map(),
    log: [],
    undo: new Map(),
    imports: [],
    nextEmpId: 1,
    decided: new Set(),
    nextLogId: 1,
  };
  for (const r of ROOM_SEED) db.rooms.set(r[0], roomDto(r));
  // Засвартай 2 өрөө
  for (const no of ['715', '908']) {
    const r = db.rooms.get(no);
    if (r) r.under_repair = true;
  }

  const today = ubToday();
  const from = monthRange(addDays(today, -40).slice(0, 7)).from;
  const to = addDays(today, 60);
  const importedUntil = '2026-11-25';

  const addEmp = (e: Partial<EmployeeDto> & { shift_code: string | null }, room: string | null, raw_room: string | null = null) => {
    const id = db.nextEmpId++;
    const cn = room && db.rooms.get(room)?.room_type?.startsWith('Мак Хятад');
    const full = cn ? pick(CN_NAMES).split(' ') : [pick(SURNAMES), pick(NAMES)];
    const code = e.emp_code !== undefined ? e.emp_code : String(1000 + Math.floor(rnd() * 30000)).padStart(rnd() < 0.08 ? 5 : 4, '0');
    const emp: EmployeeDto = {
      id,
      emp_code: code,
      raw_id: e.raw_id ?? null,
      surname: e.surname ?? full[0],
      name: e.name ?? full[1],
      job_position: e.job_position !== undefined ? e.job_position : pick(JOBS),
      shift_code: e.shift_code,
      phone: rnd() < 0.6 ? `99${Math.floor(100000 + rnd() * 899999)}` : null,
      department: rnd() < 0.5 ? pick(['Уурхай', 'Засвар', 'Гал тогоо', 'Хангамж']) : null,
      active: true,
      updated_at: SEED_AT,
    };
    db.employees.set(id, emp);
    const stays = new Map<IsoDate, StayDto>();
    db.stays.set(id, stays);
    const put = (date: IsoDate, code: string) =>
      stays.set(date, {
        employee_id: id,
        date,
        room_no: room,
        raw_room,
        code,
        source: (date <= importedUntil ? 'импорт' : 'автомат') as StaySource,
        planned: date > today,
        updated_at: SEED_AT,
      });
    const sch = SHIFT_SCHEDULE.find((s) => s.shift_code === e.shift_code);
    for (const d of eachDay(from, to)) {
      if (sch) {
        const c = projectedCode(sch, d);
        if (c) put(d, c);
      } else if (e.shift_code === 'NEW') {
        if (d === '2026-12-02') put(d, 'R1');
        else if (d > '2026-12-02' && d <= '2026-12-16') put(d, 'R');
      } else if (e.shift_code === 'BUS') {
        // Ирсэн өдөр R1, маргааш D1 — Лхагва бүр
        const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
        if (wd === 3) put(d, 'R1');
        if (wd === 4) put(d, 'D1');
      } else if (e.shift_code) {
        put(d, 'R');
      }
    }
    return emp;
  };

  for (const room of db.rooms.values()) {
    if (room.under_repair) continue;
    const no = room.room_no;
    if (room.allowed_shifts.includes('BUS')) {
      for (let i = 1; i <= (no === '912' ? 3 : 2); i++)
        addEmp({ shift_code: 'BUS', emp_code: null, surname: '', name: `${no === '912' ? 'УБ' : 'Баянхонгор'} жолооч ${i}`, job_position: 'Жолооч' }, no);
      continue;
    }
    if (room.allowed_shifts.includes('S')) {
      for (let i = 0; i < 3; i++) addEmp({ shift_code: 'S', job_position: 'Харуул' }, no);
      continue;
    }
    if (room.allowed_shifts.includes('W')) {
      for (let i = 0; i < 4; i++) addEmp({ shift_code: 'W', job_position: 'Дугуйчин' }, no);
      continue;
    }
    if (room.is_new_hire_room) {
      for (let i = 0; i < 3; i++) addEmp({ shift_code: 'NEW', emp_code: i === 0 ? null : undefined, raw_id: i === 0 ? 'NEW12.02' : null }, no);
      continue;
    }
    const pair = Number(no) % 2 === 0 ? ['A', 'D'] : ['B', 'C'];
    for (const sh of pair) {
      const n = Math.min(room.room_size + (rnd() < 0.05 ? 1 : 0), Math.floor(rnd() * (room.room_size + 1.6)));
      for (let i = 0; i < n; i++) addEmp({ shift_code: sh }, no);
    }
  }

  // Ээлжгүй (N), өрөөгүй, ID-гүй мөрүүд (PRD §2.4)
  addEmp({ shift_code: 'N', job_position: 'Менежер' }, '101');
  addEmp({ shift_code: 'C', emp_code: null, raw_id: 'ШИНЭ' }, null);
  addEmp({ shift_code: 'C' }, null, 'рбарам');
  addEmp({ shift_code: 'NEW', emp_code: null, raw_id: 'NEW11.11', job_position: null }, null);
  addEmp({ shift_code: null, job_position: null }, null);

  // Сунгасан (OVERTIME): D ээлжийн 3 хүн 12/03-нд явалгүй R-ээр үлдсэн
  const dShift = [...db.employees.values()].filter((e) => e.shift_code === 'D').slice(0, 3);
  for (const e of dShift) {
    const st = db.stays.get(e.id)!;
    const room = [...st.values()].find((s) => s.room_no)?.room_no ?? null;
    for (const d of eachDay('2026-12-03', '2026-12-09'))
      st.set(d, { employee_id: e.id, date: d, room_no: room, raw_room: null, code: 'R', source: 'ээлж солилцоо', planned: d > today, updated_at: SEED_AT });
    st.set('2026-12-10', { employee_id: e.id, date: '2026-12-10', room_no: room, raw_room: null, code: 'D1', source: 'ээлж солилцоо', planned: true, updated_at: SEED_AT });
  }

  db.imports.push({
    id: 1,
    at: SEED_AT,
    file_name: 'Өрөө бүртгэл.xlsx',
    file_kind: 'attendance',
    month: '2026-11',
    rows: db.employees.size,
    added: db.employees.size,
    changed: 0,
    skipped: 0,
    undone: false,
  });
  db.log.push({
    id: db.nextLogId++,
    at: SEED_AT,
    device: 'Оффис PC',
    source: 'import',
    action: 'import',
    employee_id: null,
    employee_label: null,
    field: null,
    old_value: null,
    new_value: 'Өрөө бүртгэл.xlsx',
    import_id: 1,
    undone: false,
  });
  return db;
}

let db: MockDb | null = null;
export function getDb(): MockDb {
  db ??= build();
  return db;
}

// Өрөөний дүүргэлт (PRD §6.2 «Дүүргэлтийн дүрэм», хэрэглэгч 2026-12-09 шийдсэн): тухайн шөнө хонож буй хүн тоологдоно;
// ээлж солих шөнө (өрөөнд R1 ирэгч байгаа) маргааш өглөө D1-ээр (ээлжийн автобус) явах БҮХ хүнийг тоолохгүй.
// Ирсэн (R1) + сунгасан (OVERTIME) хүн тоологдоно.
// Хос ээлжээс ИХ-ийг авахгүй. Хос ээлж (A+D, B+C = хоёр ээлж хоёулаа байрладаг өрөө) — shift_schedule-аас.
import type { OccupancyLevel } from '../types/api';
import type { Bit, IsoDate, RoomRow } from '../types/db';
import { isOnsiteCode } from '../schedule/autofill';
import type { ShiftSchedule } from '../schedule/cycle';

export type PairedSchedule = ShiftSchedule & { pair_code: string | null };

/** Тухайн өдөр тухайн өрөөнд stays мөртэй хүн */
export interface Occupant {
  employee_id: number;
  shift_code: string | null;
  code: string;
  /** Маргаашийн (date+1) stays код; 'D1' бол энэ шөнийн дүүргэлтэд тоологдохгүй. Мэдэгдэхгүй бол undefined. */
  next_code?: string | null;
}

/** Маргааш өглөө ээлжийн автобусаар явах код (PRD §2.2) */
export const SHIFT_BUS_DEPARTURE = 'D1';
/** Ээлжийн автобусаар ирэх код (PRD §2.2) — өрөөнд байвал тэр шөнө тухайн өрөөнд ээлж солигдож байна */
export const SHIFT_BUS_ARRIVAL = 'R1';

/**
 * Хос ээлжийн бүлэг: ээлж → бүлгийн нэр ('A+D'). pair_code-оор холбогдсон ээлжүүд нэг бүлэгт
 * (хосгүй хуваарьт ээлж өөрөө нэг бүлэг). Зөвхөн хуваарьтай ээлжүүд орно.
 */
export function pairGroups(schedules: readonly PairedSchedule[]): Map<string, string> {
  const parent = new Map<string, string>();
  for (const s of schedules) parent.set(s.shift_code, s.shift_code);
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    return r;
  };
  for (const s of schedules) {
    if (!s.pair_code || !parent.has(s.pair_code)) continue;
    const a = find(s.shift_code);
    const b = find(s.pair_code);
    if (a !== b) parent.set(a, b);
  }
  const members = new Map<string, string[]>();
  for (const code of parent.keys()) {
    const r = find(code);
    members.set(r, [...(members.get(r) ?? []), code]);
  }
  const out = new Map<string, string>();
  for (const list of members.values()) {
    const name = [...list].sort().join('+');
    for (const c of list) out.set(c, name);
  }
  return out;
}

/**
 * Тухайн шөнийн дүүргэлт (PRD §6.2): тэр шөнө хонож буй (R, R1–R3) хүн, D-код тоологдохгүй.
 * Ээлж солих шөнө = тухайн өрөөнд R1 ирэгч байгаа шөнө: тэр өрөөнд маргааш D1-ээр явах (next_code = 'D1') бүх хүнийг
 * (ээлж нь дуусч буй эсэх хамаагүй — N, W, NEW, эрт явагч, R1 ирээд маргааш явагч) тоолохгүй. R1 ирэгчгүй өрөөнд
 * D1-ээр явагч тоологдоно. Шинээр ирсэн R1 ба сунгасан хүн тоологдоно (жнь 706 11/04: 6 хүн → хэтэрсэн). Ажилтныг нэг л удаа.
 * `schedules`, `date` нь хуучин дуудлагатай нийцүүлэхэд үлдсэн (одоо ашиглахгүй).
 */
export function nightOccupancy(occupants: readonly Occupant[], _schedules?: readonly PairedSchedule[], _date?: IsoDate): number {
  const swap = occupants.some((o) => o.code === SHIFT_BUS_ARRIVAL);
  const seen = new Set<number>();
  let total = 0;
  for (const o of occupants) {
    if (seen.has(o.employee_id)) continue;
    seen.add(o.employee_id);
    if (!isOnsiteCode(o.code) || (swap && o.next_code === SHIFT_BUS_DEPARTURE)) continue;
    total++;
  }
  return total;
}

export function occupancyLevel(room: { room_size: number; under_repair: Bit | boolean }, occupied: number): OccupancyLevel {
  if (room.under_repair) return 'засвартай';
  if (occupied > room.room_size) return 'хэтэрсэн';
  if (occupied === room.room_size) return 'дүүрсэн';
  return 'сул';
}

/**
 * «Хазайсан өрөө» (PRD §6.2): өрөөнд байрлах хуваарьт ээлжүүд нэг хос бүлэгт багтахгүй бол анхааруулга.
 * roomShifts: өрөө → тэнд байрлаж буй ажилтнуудын ээлжийн код.
 */
export function skewedRoomWarnings(
  rooms: readonly Pick<RoomRow, 'room_no'>[],
  roomShifts: ReadonlyMap<string, ReadonlySet<string>>,
  schedules: readonly PairedSchedule[],
): string[] {
  const groups = pairGroups(schedules);
  const out: string[] = [];
  for (const { room_no } of rooms) {
    const shifts = [...(roomShifts.get(room_no) ?? [])].filter((c) => groups.has(c)).sort();
    const distinct = new Set(shifts.map((c) => groups.get(c)!));
    if (distinct.size > 1)
      out.push(`Өрөө ${room_no}: ${shifts.join(', ')} ээлжүүд хос биш (${[...distinct].sort().join(' / ')}) — хазайсан өрөө, хоёр хосын хүн зэрэг тоологдоно.`);
  }
  return out;
}

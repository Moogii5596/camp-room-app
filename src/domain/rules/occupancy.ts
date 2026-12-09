// Өрөөний дүүргэлт (PRD §6.2 «Дүүргэлтийн дүрэм»): тухайн шөнө хонож буй хүнээр, хос ээлжийн (A↔D, B↔C)
// солих шөнийг нийлүүлэхгүй. Хос ээлж, хуваарь нь shift_schedule (тохиргоо)-оос — кодод хатуу бичихгүй.
import type { OccupancyLevel } from '../types/api';
import type { Bit, IsoDate, RoomRow } from '../types/db';
import { isOnsiteCode } from '../schedule/autofill';
import { projectedCode, type ShiftSchedule } from '../schedule/cycle';

export type PairedSchedule = ShiftSchedule & { pair_code: string | null };

/** Тухайн өдөр тухайн өрөөнд stays мөртэй хүн */
export interface Occupant {
  employee_id: number;
  shift_code: string | null;
  code: string;
}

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
 * Тухайн шөнийн дүүргэлт: зөвхөн хонож буй (R, R1–R3) хүн; D-код тоологдохгүй.
 * Хуваарийнхаа дагуу кемпт (төсөөлсөн R1/R) хүмүүсийг хос бүлгээр нь бүлэглэж, бүлэг доторх ээлжүүдийн
 * ИХ-ийг авна (A-ийн R + D-ийн R1 солих шөнө нийлэхгүй); бүлгүүдийг нэмнэ. Хуваариас гадуурх
 * (overtime, ээлжийн бусаар, хуваарьгүй ээлж, ээлжгүй) хүн дээр нь нэмэгдэнэ.
 */
export function nightOccupancy(occupants: readonly Occupant[], schedules: readonly PairedSchedule[], date: IsoDate): number {
  const byCode = new Map(schedules.map((s) => [s.shift_code, s]));
  const groups = pairGroups(schedules);
  const seen = new Set<number>();
  const perShift = new Map<string, number>();
  let extra = 0;
  for (const o of occupants) {
    if (seen.has(o.employee_id)) continue;
    seen.add(o.employee_id);
    if (!isOnsiteCode(o.code)) continue;
    const s = o.shift_code ? byCode.get(o.shift_code) : undefined;
    const p = s ? projectedCode(s, date) : null;
    if (s && (p === 'R1' || p === 'R')) perShift.set(s.shift_code, (perShift.get(s.shift_code) ?? 0) + 1);
    else extra++;
  }
  const perGroup = new Map<string, number>();
  for (const [shift, n] of perShift) {
    const g = groups.get(shift) ?? shift;
    perGroup.set(g, Math.max(perGroup.get(g) ?? 0, n));
  }
  let total = extra;
  for (const n of perGroup.values()) total += n;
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
      out.push(`Өрөө ${room_no}: ${shifts.join(', ')} ээлжүүд хос биш (${[...distinct].sort().join(' / ')}) — хазайсан өрөө, дүүргэлт нийлж тооцогдоно.`);
  }
  return out;
}

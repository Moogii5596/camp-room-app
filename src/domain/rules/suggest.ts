// Өрөө санал болгох (PRD §6.2): шинэ ажилтанд шинэ ажилтны өрөөнүүдээс, бусдад тухайн ээлжийн (хос бүлгийн)
// өрөөнүүдээс сул ортойг; засвартай / идэвхгүй / дүүрсэнийг санал болгохгүй. Тохиргоо — оролтоор (DB).
import type { IsoDate, OccupantKind, RoomRow } from '../types/db';
import { pairGroups, type PairedSchedule } from './occupancy';

export type SuggestRoom = Pick<
  RoomRow,
  'room_no' | 'block_no' | 'room_size' | 'allowed_shifts' | 'occupant_kind' | 'is_new_hire_room' | 'under_repair' | 'active'
>;

export interface SuggestInput {
  date: IsoDate;
  shift_code: string | null;
  new_hire: boolean;
  rooms: readonly SuggestRoom[];
  /** Одоогийн ор эзэмшигчид (идэвхтэй ажилтан бүрийн хамгийн сүүлийн өрөө) */
  assignments: readonly { employee_id: number; shift_code: string | null; room_no: string }[];
  schedules: readonly PairedSchedule[];
  /** shift_codes.kind; байхгүй бол 'үндсэн' */
  shiftKinds: Readonly<Record<string, OccupantKind>>;
}

export interface SuggestedRoom {
  room_no: string;
  free_beds: number;
  block_no: string;
}

const parseAllowed = (s: string | null) =>
  s
    ? s
        .split(',')
        .map((x) => x.trim().toUpperCase())
        .filter(Boolean)
    : [];

const roomNum = (r: string) => {
  const n = Number.parseInt(r, 10);
  return Number.isNaN(n) ? Number.POSITIVE_INFINITY : n;
};

export function suggestRooms(input: SuggestInput): SuggestedRoom[] {
  const shift = input.shift_code;
  const groups = pairGroups(input.schedules);
  const scheduled = (c: string | null): c is string => !!c && groups.has(c);
  const myGroup = scheduled(shift) ? groups.get(shift)! : null;
  const kind: OccupantKind = (shift && input.shiftKinds[shift]) || 'үндсэн';

  const holders = new Map<string, Array<{ shift_code: string | null }>>();
  const latest = new Map<number, { shift_code: string | null; room_no: string }>();
  for (const a of input.assignments) latest.set(a.employee_id, a);
  for (const a of latest.values()) holders.set(a.room_no, [...(holders.get(a.room_no) ?? []), a]);

  const out: Array<SuggestedRoom & { holdsGroup: boolean }> = [];
  for (const r of input.rooms) {
    if (!r.active || r.under_repair) continue;
    const list = holders.get(r.room_no) ?? [];
    let free: number;
    let holdsGroup = false;
    if (input.new_hire) {
      if (!r.is_new_hire_room) continue;
      free = r.room_size - list.length;
    } else {
      if (r.is_new_hire_room) continue;
      if (r.occupant_kind !== kind) continue;
      const allowed = parseAllowed(r.allowed_shifts);
      if (allowed.length && (!shift || !allowed.includes(shift.toUpperCase()))) continue;
      if (myGroup) {
        const sched = list.filter((h) => scheduled(h.shift_code));
        if (sched.some((h) => groups.get(h.shift_code!) !== myGroup)) continue;
        holdsGroup = sched.length > 0;
        free = r.room_size - list.filter((h) => h.shift_code === shift || !scheduled(h.shift_code)).length;
      } else {
        free = r.room_size - list.length;
      }
    }
    if (free <= 0) continue;
    out.push({ room_no: r.room_no, free_beds: free, block_no: String(r.block_no), holdsGroup });
  }
  out.sort(
    (a, b) =>
      Number(b.holdsGroup) - Number(a.holdsGroup) ||
      a.free_beds - b.free_beds ||
      roomNum(a.room_no) - roomNum(b.room_no) ||
      a.room_no.localeCompare(b.room_no),
  );
  return out.map(({ room_no, free_beds, block_no }) => ({ room_no, free_beds, block_no }));
}

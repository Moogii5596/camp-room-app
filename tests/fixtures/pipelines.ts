import { dailySummary, nightOccupancy, occupancyLevel, type CodeFlags, type Occupant, type PairedSchedule } from '../../src/domain/rules';

// Plug-in points for work that is not merged yet. The reconcile tests keep `it.todo` placeholders until an
// implementation is registered here; at that point the todos become real assertions against the same fixtures.

/** One stays row as written to D1 (subset the reconcile needs). */
export interface WrittenStay {
  emp_code: string | null;
  raw_id: string | null;
  surname: string;
  name: string;
  date: string; // IsoDate
  code: string;
  room_no: string | null;
}

export interface ImportCounts {
  /** new employees + new stays rows */
  added: number;
  /** rows whose value changed */
  changed: number;
  unchanged: number;
  conflicts: number;
}

/**
 * A02-3 (worker/api/import) adapter: drive POST /api/import/dry-run and the commit against a local D1
 * (e.g. Miniflare / `wrangler dev --local`) and read the stays back. File bytes in, stays out.
 */
export interface ImportPipeline {
  /** POST /api/import/dry-run — must not write anything. */
  dryRun(file: Uint8Array, fileName: string): Promise<ImportCounts>;
  /** Dry-run + confirm + write; returns what the write reported. */
  commit(file: Uint8Array, fileName: string): Promise<ImportCounts>;
  /** All stays rows of the month currently in D1. */
  readStays(month: string): Promise<WrittenStay[]>;
  /** change_log rows written since the pipeline was created (every write must log, AGENTS §2). */
  changeLogCount(): Promise<number>;
  /** Fresh empty database (migrations 0001–0003 applied). */
  reset(): Promise<void>;
}

/** Per-day totals from the A03-2 rules module (src/domain/rules). */
export interface DailyRuleTotals {
  breakfast: number;
  lunch: number;
  dinner: number;
  bed_night: number;
  /** occupied beds / people sleeping in camp that night (PRD §6.2) */
  occupancy?: number;
}

/** A03-2 adapter: meals / bed-nights / occupancy per day from stays + stay_codes flags. */
export interface RulesAdapter {
  dailyTotals(
    stays: ReadonlyArray<{ date: string; code: string; room_no?: string | null }>,
    stayCodes: readonly CodeFlags[],
  ): Record<string, DailyRuleTotals>;
  /** One room, one night (PRD §6.2): people counted against the room size + the colour level. */
  roomNight(
    room: { room_size: number; under_repair: 0 | 1 },
    occupants: readonly Occupant[],
    schedules: readonly PairedSchedule[],
    date: string,
  ): { occupied: number; level: string };
}

/** Register implementations here once A02-3 is merged (null = not available → tests stay todo). */
export const importPipeline: ImportPipeline | null = null;

/** A03-2 (merged): src/domain/rules dailySummary over the stays' own date span; occupancy = nightOccupancy + occupancyLevel. */
export const rulesAdapter: RulesAdapter = {
  dailyTotals(stays, stayCodes) {
    if (stays.length === 0) return {};
    const dates = stays.map((s) => s.date).sort();
    const sum = dailySummary(stays.map((s) => ({ date: s.date, code: s.code, shift_code: null })), stayCodes, dates[0], dates[dates.length - 1]);
    return Object.fromEntries(
      sum.days.map((d) => [d.date, { breakfast: d.breakfast, lunch: d.lunch, dinner: d.dinner, bed_night: d.bed_nights }]),
    );
  },
  roomNight(room, occupants, schedules, date) {
    const occupied = nightOccupancy(occupants, schedules, date);
    return { occupied, level: occupancyLevel(room, occupied) };
  },
};

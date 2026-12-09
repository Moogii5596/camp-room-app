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

/** Per-day totals as the A03-2 rules module (src/domain/rules) will expose them. */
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
    stayCodes: ReadonlyArray<{ code: string; breakfast: number; lunch: number; dinner: number; bed_night: number }>,
  ): Record<string, DailyRuleTotals>;
}

/** Register implementations here once A02-3 / A03-2 are merged (null = not available → tests stay todo). */
export const importPipeline: ImportPipeline | null = null;
export const rulesAdapter: RulesAdapter | null = null;

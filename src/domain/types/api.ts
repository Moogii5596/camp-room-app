/**
 * API гэрээ (A04-1) — Worker ба вэб клиент хоёрын хуваалцах төрлүүд. Зөвхөн төрөл, runtime код алга.
 * Эх сурвалж: docs/PRD.md §4–§6. DB-ийн мөрийн төрөл → `./db.ts` (A02-1); энд DB төрлөөс хамаарахгүй
 * (DTO нь API-ийн хэлбэр). Гэрээ өөрчлөх → A00-д мэдэгдэнэ.
 *
 * Дүрэм:
 *  - Огноо `YYYY-MM-DD` (УБ-ийн хуанлийн өдөр), цаг `at` = UTC ISO-8601, UI-д УБ (UTC+8).
 *  - `emp_code` үргэлж string (TEXT); харьцуулахдаа эхний тэггүй (PRD §2.8).
 *  - Бичдэг endpoint бүр `device` авна; нэг мөрийг засдаг бол `expected_updated_at` авна.
 *    Серверийн мөр түүнээс шинэ бол **409** + `ConflictBody` (PRD §6.1). `force: true` = шинэ утгыг мэдсээр дарна.
 *  - Бичдэг endpoint бүр өгөгдөл + change_log-ийг нэг db.batch()-аар бичнэ.
 *  - Нэвтрэлтийн endpoint (A01-2) энд ороогүй; бүх `/api/*` cookie шаардана, эс бөгөөс 401.
 */

// ───────────────────────── Нийтлэг ─────────────────────────

export type IsoDate = string; // 'YYYY-MM-DD'
export type IsoMonth = string; // 'YYYY-MM'
export type IsoDateTimeUtc = string; // 'YYYY-MM-DDTHH:mm:ss.sssZ'

export type StaySource = 'импорт' | 'ээлж солилцоо' | 'гараар' | 'автомат';
export type ChangeSource = 'app' | 'import' | 'автомат';
export type OccupantKind = 'үндсэн' | 'туслан' | 'зочин';
export type ShiftChangeKind = 'in' | 'out' | 'overtime';

/** Бичдэг хүсэлт бүрийн нийтлэг талбар. */
export interface WriteMeta {
  /** Төхөөрөмжийн нэр (тохиргооноос) → change_log.device */
  device: string;
}

/** Нэг мөрийг засдаг хүсэлт. */
export interface OptimisticMeta extends WriteMeta {
  /** Клиентийн харсан `updated_at`. Серверийнх шинэ бол 409. */
  expected_updated_at: IsoDateTimeUtc | null;
  /** true = зөрчлийг мэдсээр шинэ утгаар дарна (хэрэглэгч анхааруулгыг харсны дараа). */
  force?: boolean;
}

export type ApiErrorCode =
  | 'unauthorized'
  | 'validation'
  | 'not_found'
  | 'conflict' // 409 — ConflictBody
  | 'over_capacity' // 422 — allow_over_capacity=false үед
  | 'rate_limited'
  | 'internal';

export interface ApiErrorBody {
  error: { code: Exclude<ApiErrorCode, 'conflict'>; message: string; details?: Record<string, unknown> };
}

export interface ConflictItem {
  /** Зөрчилтэй мөр: stays → employee_id+date, employees → employee_id, rooms → room_no */
  employee_id?: number;
  date?: IsoDate;
  room_no?: string;
  field: string;
  server_value: string | null;
  your_value: string | null;
  server_updated_at: IsoDateTimeUtc;
  /** Хэн/аль төхөөрөмж саяхан өөрчилсөн (change_log.device) */
  server_device: string | null;
}

/** 409 хариуны бие: UI шинэ утгыг харуулж «дарах / болих» асууна. Юу ч бичигдээгүй. */
export interface ConflictBody {
  error: { code: 'conflict'; message: string };
  conflicts: ConflictItem[];
}

export interface Page<T> {
  items: T[];
  /** Дараагийн хуудасны cursor; null = дууссан */
  next_cursor: string | null;
}

/** Бичилтийн нийтлэг хариу. */
export interface WriteResult {
  ok: true;
  /** Энэ үйлдлээр үүссэн change_log id-ууд (undo-д) */
  change_ids: number[];
  /** Шинэчлэгдсэн мөрийн updated_at (клиент кэшээ шинэчилнэ) */
  updated_at: IsoDateTimeUtc;
}

// ───────────────────────── DTO ─────────────────────────

export interface RoomDto {
  room_no: string;
  block_no: string;
  room_type: string | null;
  room_size: number; // багтаамж
  allowed_shifts: string[]; // жнь ['A','D']
  occupant_kind: OccupantKind;
  company: string | null;
  is_new_hire_room: boolean;
  under_repair: boolean;
  active: boolean;
  updated_at: IsoDateTimeUtc;
}

export type OccupancyLevel = 'сул' | 'дүүрсэн' | 'хэтэрсэн' | 'засвартай';

export interface RoomOccupant {
  employee_id: number;
  emp_code: string | null;
  surname: string;
  name: string;
  shift_code: string | null;
  code: string; // тухайн өдрийн stay код (R1, D1, …)
}

/** Самбарын өрөө: сонгосон өдөр+ээлжээр. */
export interface RoomOccupancyDto extends RoomDto {
  /** Тухайн шөнө байгаа ээлжээр тооцсон хүний тоо (PRD §6.2 дүүргэлтийн дүрэм) */
  occupied: number;
  level: OccupancyLevel;
  occupants: RoomOccupant[];
}

export interface EmployeeDto {
  id: number;
  /** Харуулах бүтэн хэлбэр (02103); ID-гүй бол null */
  emp_code: string | null;
  raw_id: string | null;
  surname: string;
  name: string;
  job_position: string | null;
  shift_code: string | null; // null = ээлжгүй
  phone: string | null;
  department: string | null;
  active: boolean;
  /** Тухайн өдрийн өрөө (хайлт/самбарт) */
  current_room_no?: string | null;
  updated_at: IsoDateTimeUtc;
}

export interface StayDto {
  employee_id: number;
  date: IsoDate;
  room_no: string | null;
  raw_room: string | null;
  code: string;
  source: StaySource;
  planned: boolean;
  updated_at: IsoDateTimeUtc;
}

/** Өдрийн код + хоол/ор хоног (stay_codes). */
export interface StayCodeDto {
  code: string;
  label: string;
  breakfast: number;
  lunch: number;
  dinner: number;
  bed_night: number;
}

export interface ShiftCodeDto {
  code: string;
  label: string;
  kind: string;
  has_schedule: boolean;
  fixed_room: string | null;
  active: boolean;
}

export interface ShiftScheduleDto {
  shift_code: string;
  anchor_in_date: IsoDate;
  cycle_days: number; // 28
  onsite_days: number; // 14
}

export interface DriverTypeDto {
  id: number;
  label: string; // УБ, Баянхонгор
  room_no: string; // 912, 913
  active: boolean;
}

export interface ChangeLogDto {
  id: number;
  at: IsoDateTimeUtc;
  device: string | null;
  source: ChangeSource;
  action: string;
  employee_id: number | null;
  employee_label: string | null; // «02103 Овог Нэр» — харуулахад
  field: string | null;
  old_value: string | null;
  new_value: string | null;
  import_id: number | null;
  /** Буцаагдсан эсэх (буцаалт ч түүхэнд мөр болно) */
  undone: boolean;
}

export interface ImportDto {
  id: number;
  at: IsoDateTimeUtc;
  file_name: string;
  file_kind: ImportFileKind;
  month: IsoMonth | null;
  rows: number;
  added: number;
  changed: number;
  skipped: number;
  undone: boolean;
}

// ───────────────────────── Өрөө ─────────────────────────

/** GET /api/rooms?date&shift_code&block_no — самбар (анхны date = өнөөдөр) */
export interface ListRoomsQuery {
  date?: IsoDate;
  shift_code?: string;
  block_no?: string;
}
export interface ListRoomsResponse {
  date: IsoDate;
  rooms: RoomOccupancyDto[];
  /** Өдрийн хоол, ор хоног (PRD §6 #2) */
  totals: { breakfast: number; lunch: number; dinner: number; bed_night: number; occupied: number; capacity: number };
}

/** GET /api/rooms/:room_no?date */
export interface GetRoomResponse {
  room: RoomOccupancyDto;
}

/** PATCH /api/rooms/:room_no — өрөөний тохиргоо (PRD §6.2) */
export interface UpdateRoomRequest extends OptimisticMeta {
  room_size?: number;
  allowed_shifts?: string[];
  under_repair?: boolean;
  occupant_kind?: OccupantKind;
  company?: string | null;
  is_new_hire_room?: boolean;
  active?: boolean;
}
export interface UpdateRoomResponse extends WriteResult {
  room: RoomDto;
}

/** GET /api/rooms/suggest?employee_id=&kind=&shift_code=&date= — өрөө санал болгох (засвартай/дүүрсэнийг оруулахгүй) */
export interface SuggestRoomsQuery {
  date: IsoDate;
  /** Бүртгэлтэй ажилтан эсвэл (шинэ ажилтны) ээлж/төрөл */
  employee_id?: number;
  shift_code?: string;
  new_hire?: boolean;
}
export interface SuggestRoomsResponse {
  rooms: Array<{ room_no: string; free_beds: number; block_no: string }>;
}

// ───────────────────────── Ажилтан ─────────────────────────

/**
 * GET /api/employees?q&room_no&shift_code&active&no_room&no_id&no_shift&date&limit&cursor — ухаалгай хайлт (ID/нэр/өрөө).
 * Boolean query: 'true' | '1' = үнэн, 'false' | '0' = худал (Worker `q.bool`); байхгүй = шүүхгүй.
 * Шүүлтүүд хоорондоо AND.
 */
export interface ListEmployeesQuery {
  q?: string;
  room_no?: string;
  shift_code?: string;
  active?: boolean;
  /**
   * true = `date`-ийн (default: өнөөдөр, УБ) `current_room_no` IS NULL — өөрөөр хэлбэл тэр өдрийн stays,
   * үгүй бол өмнөх хамгийн ойрын (ROOM_LOOKBACK хоног доторх) stays мөрөнд өрөө алга. `current_room_no`-той яг ижил дүрэм.
   * (GET /api/employees/unassigned нь өөр: зөвхөн тухайн өдрийн кемпт байгаа, room_no IS NULL мөр.)
   */
  no_room?: boolean;
  /** true = ID-гүй ажилтан (employees.emp_code IS NULL) */
  no_id?: boolean;
  /** true = ээлжийн кодгүй ажилтан (employees.shift_code IS NULL) */
  no_shift?: boolean;
  date?: IsoDate; // current_room_no (ба no_room)-г энэ өдрөөр; default өнөөдөр (УБ)
  limit?: number;
  cursor?: string;
}
export type ListEmployeesResponse = Page<EmployeeDto>;

/** POST /api/employees/lookup — олон ID буулгаж олох (Viber/Excel). Эхний тэггүй тулгана. */
export interface LookupEmployeesRequest {
  /** Түүхий мөрүүд (ID эсвэл «овог нэр») */
  tokens: string[];
}
export interface LookupEmployeesResponse {
  found: Array<{ token: string; employee: EmployeeDto }>;
  not_found: string[];
  /** Нэг token олон хүнтэй таарсан */
  ambiguous: Array<{ token: string; candidates: EmployeeDto[] }>;
}

/** GET /api/employees/:id */
export interface GetEmployeeResponse {
  employee: EmployeeDto;
}

/** POST /api/employees — ID-гүй шинэ ажилтан боломжтой. */
export interface CreateEmployeeRequest extends WriteMeta {
  emp_code?: string | null;
  surname: string;
  name: string;
  job_position?: string | null;
  shift_code?: string | null;
  phone?: string | null;
  department?: string | null;
}
export interface CreateEmployeeResponse extends WriteResult {
  employee: EmployeeDto;
}

/** PATCH /api/employees/:id */
export interface UpdateEmployeeRequest extends OptimisticMeta {
  emp_code?: string | null;
  surname?: string;
  name?: string;
  job_position?: string | null;
  shift_code?: string | null;
  phone?: string | null;
  department?: string | null;
  active?: boolean;
}
export interface UpdateEmployeeResponse extends WriteResult {
  employee: EmployeeDto;
}

/** GET /api/employees/unassigned?date — «Өрөөгүй ажилтан» */
export interface UnassignedQuery {
  date: IsoDate;
}
export interface UnassignedResponse {
  employees: EmployeeDto[];
}

/** GET /api/contractors?date — туслан гүйцэтгэгч (W, S) компаниар бүлэглэсэн */
export interface ContractorsQuery {
  date: IsoDate;
}
export interface ContractorsResponse {
  companies: Array<{ company: string; employees: EmployeeDto[]; rooms: string[] }>;
}

// ───────────────────────── Stays ─────────────────────────

/** GET /api/employees/:id/stays?month=YYYY-MM — сарын харагдац */
export interface GetStaysQuery {
  month: IsoMonth;
}
export interface GetStaysResponse {
  employee: EmployeeDto;
  stays: StayDto[];
  /** Сарын код/хоол/ор хоногийн дүн */
  totals: { breakfast: number; lunch: number; dinner: number; bed_night: number; by_code: Record<string, number> };
}

/**
 * PUT /api/employees/:id/stays — өдрийн код засах (PRD §6 #8). source='гараар' болно.
 * `code: null` = өдрийг хоосон болгох (мөр устна).
 */
export interface SetStaysRequest extends OptimisticMeta {
  days: Array<{
    date: IsoDate;
    code: string | null;
    room_no?: string | null;
    /** Энэ өдрийн клиентийн харсан updated_at (өдөр бүрээр шалгана) */
    expected_updated_at?: IsoDateTimeUtc | null;
  }>;
}
export interface SetStaysResponse extends WriteResult {
  stays: StayDto[];
}

/** Нэг ажилтны ирэлт/явалт (бөөнөөр = employees олон). */
export interface MovementEmployee {
  employee_id: number;
  /** Өрөө (ирэлтэд). Хоосон → саналаар/«Өрөөгүй» */
  room_no?: string | null;
  /** Өдөр өөрийн ээлжээс өөр код (R1/R2/R3, D1/D2/D3) */
  code?: string;
  /**
   * Зөрчил шалгалт **stays** мөрүүд дээр (employees мөр БИШ): энэ ажилтны тухайн үйлдэл (planArrival/planDeparture)
   * хөндөх өдрүүдийн (`date` болон түүнээс хойш бөглөх/хасах өдрүүд) stays мөрүүдийн MAX(updated_at)-тай харьцуулна.
   * Серверийнх шинэ (эсвэл энд null боловч мөр байгаа) бол тэр ажилтан `reason: 'conflict'` (body.force=true бол дарна).
   * undefined = шалгахгүй; хөндөх мөр байхгүй бол шалгахгүй.
   */
  expected_updated_at?: IsoDateTimeUtc | null;
}

/** POST /api/stays/arrivals — ээлжийн бусаар ирсэн (бөөнөөр). R-ийг автоматаар бөглөнө. */
export interface BulkArrivalRequest extends WriteMeta {
  date: IsoDate;
  /** Ирэх өдрийн хоолны цагаар код: R1 | R2 | R3 */
  code: 'R1' | 'R2' | 'R3';
  employees: MovementEmployee[];
  /** Дүүрсэн өрөөнд ч оноох (анхааруулга харсны дараа) */
  allow_over_capacity?: boolean;
  force?: boolean;
}
export interface MovementResult {
  employee_id: number;
  ok: boolean;
  /** ok=false шалтгаан; зарим нь бусдыг тасалдуулахгүй (хэсэгчлэн амжилттай) */
  reason?: 'conflict' | 'over_capacity' | 'not_found' | 'validation';
  stays_written?: number;
  /** Гараар зассан тул автомат бөглөлт/хасалт хөндөөгүй өдрүүд (PRD §3 дүрэм 4) — UI мэдэгдэнэ */
  skipped_manual?: IsoDate[];
}
export interface BulkMovementResponse extends WriteResult {
  results: MovementResult[];
  /** Дүүрсэн өрөөний анхааруулга (UI toast) */
  warnings: Array<{ room_no: string; occupied: number; capacity: number }>;
}

/** POST /api/stays/departures — ээлжийн бусаар явсан (бөөнөөр). Хойших R-ийг хасна (гараар зассанг дарахгүй). */
export interface BulkDepartureRequest extends WriteMeta {
  date: IsoDate;
  /** D1 | D2 | D3 */
  code: 'D1' | 'D2' | 'D3';
  employees: MovementEmployee[];
  force?: boolean;
}
// Хариу: BulkMovementResponse

/**
 * POST /api/stays/room-move — өрөө солих: from_date-аас хойших stays.room_no (өмнөх өдрүүд хэвээр).
 * `expected_updated_at` (OptimisticMeta) нь **stays** мөрүүдтэй харьцуулна (employees мөр БИШ): энэ ажилтны
 * `date >= from_date` бөгөөд `room_no !== new_room_no` (= өөрчлөгдөх) stays мөрүүдийн MAX(updated_at).
 * Серверийнх шинэ, эсвэл null илгээсэн боловч ийм мөр байвал 409 (`field: 'room_no'`); force=true бол дарна.
 * undefined = шалгахгүй; өөрчлөгдөх мөр байхгүй бол шалгахгүй.
 */
export interface RoomMoveRequest extends OptimisticMeta {
  employee_id: number;
  new_room_no: string;
  from_date: IsoDate;
  allow_over_capacity?: boolean;
}
export interface RoomMoveResponse extends WriteResult {
  stays_changed: number;
  /** Дүүрсэн бол анхааруулга; allow_over_capacity=false үед 422 over_capacity */
  warning?: { room_no: string; occupied: number; capacity: number };
}

// ───────────────────────── Импорт ─────────────────────────

export type ImportFileKind = 'attendance' | 'shiftchange';

/** Браузерт SheetJS-ээр уншиж, §2.8-аар хэвшүүлсэн ирцийн мөр. */
export interface ParsedAttendanceRow {
  src_row: number;
  room_no: string | null;
  shift_code: string | null;
  emp_code: string | null; // хэвшүүлсэн, null = ID-гүй
  raw_id: string | null;
  surname: string;
  name: string;
  job_position: string | null;
  /** date → түүхий код (хоосон өдөр оруулахгүй) */
  days: Record<IsoDate, string>;
  /** Файлын сүүлийн мөрийн нийт ор хоног зэрэг (тулгалтад) */
  raw_room: string | null;
}

export interface ParsedShiftChangeRow {
  src_row: number;
  shift_code: string | null;
  emp_code: string | null;
  raw_id: string | null;
  surname: string;
  name: string;
  job_position: string | null;
  phone: string | null;
  department: string | null;
  note: string; // R1..R3 | D1..D3 | OVERTIME
  date: IsoDate;
  room_no: string | null;
}

export type ImportRowStatus = 'шинэ' | 'өөрчлөгдсөн' | 'өөрчлөлтгүй' | 'зөрчилтэй';

export type ImportConflictKind =
  | 'unknown_code' // танигдаагүй код
  | 'duplicate_id' // нэг ID хоёр өөр нэртэй
  | 'manual_edit_differs' // гараар зассан өдөртэй зөрсөн
  | 'unknown_room' // rooms-д байхгүй (автоматаар нэмэх санал)
  | 'ambiguous_name'; // ID-гүй мөр овог+нэрээр хэд хэдэн ажилтантай таарсан → candidates-аас сонгоно

export interface ImportConflict {
  src_row: number;
  kind: ImportConflictKind;
  message: string;
  date?: IsoDate;
  employee_id?: number;
  /** Нэг мөрөнд хамаарах хэд хэдэн мөр (duplicate_id) */
  related_rows?: number[];
  /** ambiguous_name / олон ажилтантай ID: сонгох боломжтой ажилтнууд (нэрээр харуулна) */
  candidates?: Array<{ employee_id: number; label: string }>;
}

/** Зөрчлийг баталгаажуулахдаа хэрэглэгчийн шийдвэр. */
export type ImportResolution =
  | { src_row: number; action: 'skip' }
  | { src_row: number; action: 'overwrite' } // гараар зассаныг дарна
  | { src_row: number; action: 'keep' }
  | { src_row: number; action: 'edit'; patch: Partial<ParsedAttendanceRow & ParsedShiftChangeRow> }
  | { src_row: number; action: 'add_room' }
  | { src_row: number; action: 'choose_employee'; employee_id: number }; // ambiguous_name-аас сонгосон

export interface ImportDiffRow {
  src_row: number;
  status: ImportRowStatus;
  employee_id: number | null; // null = шинэ ажилтан
  label: string;
  /** Өөрчлөгдсөн өдрүүд (ирц) */
  changed_dates?: Array<{ date: IsoDate; old: string | null; new: string | null }>;
}

/** POST /api/import/dry-run — юу ч бичихгүй. */
export interface ImportDryRunRequest {
  file_name: string;
  file_kind: ImportFileKind;
  month: IsoMonth | null; // ирцэд
  attendance_rows?: ParsedAttendanceRow[];
  shiftchange_rows?: ParsedShiftChangeRow[];
}
export interface ImportDryRunResponse {
  file_kind: ImportFileKind;
  month: IsoMonth | null;
  summary: { rows: number; added: number; changed: number; unchanged: number; conflicts: number };
  diff: ImportDiffRow[];
  conflicts: ImportConflict[];
  /** Хазайсан өрөөний анхааруулга (A+D / B+C-ээс өөр) */
  warnings: string[];
  /**
   * Ээлж солилцоо: БАЙГАА ажилтны ээлжийн код файлд DB-ээс өөр (DB null бол old = null гэж жагсаана) — хэрэглэгч
   * мөр бүрээр «солих / хэвээр» сонгоно (`ImportCommitRequest.shift_code_choices`). Автоматаар хэзээ ч солихгүй
   * (хэрэглэгчийн шийдвэр 2026-12-09). Үргэлж байна; ирцэд (attendance) хоосон [].
   * Шинэ ажилтан энд орохгүй (файлын shift_code-оор үүснэ). Танигдаагүй (shift_codes-д байхгүй) код энд орохгүй —
   * unknown_code зөрчлөөр гарна. Ажилтан бүрт нэг entry.
   * Хуваарьтай → хуваарьгүй код руу (жнь A → NEW) зөрүү ч ЭНД ОРНО (одоогийн plan.ts зөвхөн анхааруулаад солихгүй
   * байгааг орлоно) — хэрэглэгч шийднэ, `apply: true` бол бичнэ.
   * Stays төлөвлөлт (R1/D1, явах өдөр — plan.ts `row.shift_code ?? emp.shift_code`) сонголтоос ҮЛ ХАМААРАН файлын мөрийг
   * дагана (хүн файлд байгаагаар бодитоор ирж/явна); «хэвээр» = зөвхөн employees.shift_code өөрчлөгдөхгүй.
   */
  shift_code_changes: ShiftCodeChange[];
}

/**
 * Ээлж солилцооны файл дахь ээлжийн кодын зөрүү (нэг ажилтан = нэг entry).
 * Файлд ажилтан хэд хэдэн мөрөнд гарч, кодууд нь зөрвөл: хамгийн сүүлийн `date`-тэй мөрийн (тэнцвэл хамгийн их
 * src_row) хоосон биш, танигдсан shift_code-ыг `new` болгоно. Тэр утга DB-тэй тэнцүү бол entry гарахгүй.
 * (Санаатай өөрчлөлт: одоогийн plan.ts нь firstNonNull — src_row-оор эхний хоосон биш утгыг авдаг.)
 */
export interface ShiftCodeChange {
  employee_id: number;
  label: string;
  /** Энэ ажилтны shift_code бүхий файлын мөрүүд (src_row, өсөхөөр) */
  src_rows: number[];
  /** DB-ийн одоогийн employees.shift_code */
  old: string | null;
  /** Файлын (дээрх дүрмээр сонгосон) утга */
  new: string;
}

/**
 * POST /api/import/commit — dry-run-ийн мөрүүд + шийдвэр. Нэг db.batch(); imports мөр + change_log (source='import').
 *
 * Ээлж солилцоо (file_kind='shiftchange') ба shift_code: commit БАЙГАА ажилтны employees.shift_code-ыг зөвхөн
 * `shift_code_choices`-д `apply: true` гэж сонгосон үед солино (dry-run-ийн ShiftCodeChange.new утгаар) — бусад
 * өгөгдөл/change_log-той НЭГ db.batch()-д, change_log action='employee.update', field='shift_code'.
 * Импортоор ШИНЭЭР үүсэх ажилтан файлын shift_code-ыг шууд авна (сонголт хэрэггүй).
 *
 * Ирц (file_kind='attendance'): ОДООГИЙН Worker-ийн байдлаар (diffAttendance) байгаа ажилтны shift_code-ыг файлын
 * хоосон биш утгаар автоматаар солино (employee.update) — энэ шийдвэр зөвхөн ээлж солилцоонд хамаарна;
 * ирцийн импортод `shift_code_choices` илгээхгүй (илгээвэл 400 validation).
 */
export interface ImportCommitRequest extends WriteMeta, ImportDryRunRequest {
  resolutions: ImportResolution[];
  /**
   * Ээлж солилцоо: ажилтан бүрийн «солих / хэвээр» сонголт. `apply: true` = солих; false эсвэл байхгүй = хэвээр.
   * Commit-ийн үед дахин тооцсон shift_code_changes-д байхгүй employee_id (эсвэл давхардсан employee_id) → 400 validation
   * (ApiErrorCode 'validation'). Сонголт өгөөгүй ажилтны shift_code хөндөгдөхгүй.
   */
  shift_code_choices?: Array<{ employee_id: number; apply: boolean }>;
}
export interface ImportCommitResponse {
  ok: true;
  import_id: number;
  added: number;
  changed: number;
  skipped: number;
  /**
   * Энэ commit-оор shift_code нь өөрчлөгдсөн БАЙГАА ажилтны тоо (шинэ ажилтан тоологдохгүй).
   * Ээлж солилцоо: `apply: true` сонгосон тоо. Ирц: одоогийн автомат шинэчлэлийн тоо.
   */
  shift_codes_changed: number;
  /**
   * Ээлж солилцоо: өмнөх импортоос сунгагдсан, одоо явах/OVERTIME-д байхгүй ажилтнууд (шийдвэр асуух).
   * `since` = тухайн ажилтны хамгийн сүүлийн shift_changes kind='overtime' мөрийн огноо (сунгасан өдөр).
   * `leave_date_default` = «буух» шийдвэрийн D1 өдөр — UI урьдчилан бөглөнө; сервер `date`-гүй үед яг энэ утгыг
   * ашиглана (`OvertimeDecisionsRequest.decisions[].date`-ийн default дүрэм). PRD §2.9: Лхагва R үргэлжилж, D1 = Пүрэв.
   * Хуучин Worker илгээхгүй байж болно (optional).
   */
  pending_overtime_decisions: Array<{ employee_id: number; label: string; since: IsoDate; leave_date_default?: IsoDate }>;
  /** Ээлж солилцоо: жолоочийн тоо асуух эсэх */
  ask_drivers: boolean;
}

/**
 * POST /api/import/overtime-decisions — дахин сунгах / буух. Шийдвэрийн өдөр = ubToday(); ажилтан өнөөдөр эсвэл
 * өчигдөр кемпт (R, R1–R3) байх ёстой, эс бөгөөс бүх хүсэлт 400 validation.
 */
/**
 * POST /api/import/overtime-decisions хариу. Гараар зассан өдрийг (жнь `leave` огнооноос өмнө гараар бичсэн D2) сервер
 * дарахгүй (guardManual) — 400 биш, хадгална; тэр өдрүүдийг `skipped`-д буцааж UI анхааруулга харуулна
 * (хэрэглэгч 2026-12-09, A00 шийдвэр). Хуучин Worker илгээхгүй байж болно (optional).
 */
export interface OvertimeDecisionsResponse extends WriteResult {
  /** Алгассан (гараар зассан) өдрийн нийт тоо */
  skipped_days?: number;
  /** Ажилтан тутмын алгассан өдрүүд (зөвхөн алгассантай ажилтан) */
  skipped?: Array<{ employee_id: number; label: string; days: Array<{ date: IsoDate; code: string }> }>;
}

export interface OvertimeDecisionsRequest extends WriteMeta {
  decisions: Array<{
    employee_id: number;
    decision: 'extend' | 'leave';
    /** Зөвхөн 'extend': сунгалтын сүүлийн өдөр. today ≤ until ≤ today+35 (MAX_EXTEND_DAYS), эс бөгөөс 400. */
    until?: IsoDate;
    /**
     * Зөвхөн 'leave': D1 өдөр (явах өдөр; R өмнөх өдөр хүртэл үргэлжилнэ). 'extend'-тэй хамт → 400 validation.
     * Default (байхгүй бол) = `pending_overtime_decisions[].leave_date_default`-тэй ЯГ ижил дүрэм: шийдвэрийг асуусан
     * ShiftChange импорт (= `since`-ээс хойших, буцаагдаагүй хамгийн сүүлийн shift_change импорт) дахь төлөвлөсөн D1:
     *   1) тэр импортын shift_changes kind='out' мөрүүдээс ажилтны employees.shift_code-тэй ижил shift_code-той мөрүүдийн MIN(date);
     *   2) байхгүй бол тэр импортын аливаа kind='out' мөрийн MIN(date);
     *   3) байхгүй бол хуучин дүрэм overtimeLeaveDay(stays, today) (өнөөдрөөс хойш төлөвлөсөн анхны D, үгүй бол маргааш).
     * (Одоогийн Worker үргэлж 3)-ыг хэрэглэдэг.)
     * Шалгалт: since < date ≤ today+35 (сунгасан өдрөөс хойш; өнгөрсөн өдөр байж болно — ээлж солих өдөр өнгөрсний
     * дараа шийдвэр гаргах); эс бөгөөс 400 validation. date-ээс хойших R-ийг хасна (гараар зассан өдрийг дарахгүй),
     * shift_changes kind='out' мөр нь энэ date-тэй бичигдэнэ.
     */
    date?: IsoDate;
  }>;
}
// Хариу: WriteResult

/** POST /api/import/drivers — жолоочийн тоо (УБ 912, Баянхонгор 913): ирсэн өдөр R1, маргааш D1 */
export interface DriversRequest extends WriteMeta {
  date: IsoDate;
  counts: Array<{ driver_type_id: number; count: number }>;
}
// Хариу: WriteResult

/** GET /api/imports */
export type ListImportsResponse = { imports: ImportDto[] };

// ───────────────────────── Ээлж солих өдрийн самбар ─────────────────────────

/** GET /api/shift-day?date — Лхагвад нэг дэлгэцэнд (PRD §6.2) */
export interface ShiftDayQuery {
  date: IsoDate;
}
export interface ShiftDayResponse {
  date: IsoDate;
  arriving_today: EmployeeDto[];
  leaving_tomorrow: EmployeeDto[];
  extended: EmployeeDto[]; // сунгасан — шийдвэр хүлээж буй
  drivers: Array<{ driver_type: DriverTypeDto; count: number }>;
  unassigned: EmployeeDto[];
  freed_rooms: Array<{ room_no: string; free_beds: number }>;
}

// ───────────────────────── Түүх, undo ─────────────────────────

/** GET /api/history?from&to&employee_id&import_id&cursor&limit */
export interface HistoryQuery {
  from?: IsoDate;
  to?: IsoDate;
  employee_id?: number;
  import_id?: number;
  source?: ChangeSource;
  limit?: number;
  cursor?: string;
}
export type HistoryResponse = Page<ChangeLogDto>;

/**
 * POST /api/undo — сүүлийн засвар (change_id) эсвэл бүхэл импорт (import_id). Яг нэгийг өгнө.
 * Буцаалт өөрөө change_log-д мөр бичнэ. Буцаах мөр хойно өөрчлөгдсөн бол 409 (ConflictBody).
 */
export type UndoRequest = WriteMeta & ({ change_id: number; import_id?: never } | { import_id: number; change_id?: never }) & {
  force?: boolean;
};
export interface UndoResponse extends WriteResult {
  reverted: number; // буцаасан мөрийн тоо
}

// ───────────────────────── Тохиргоо ─────────────────────────

/** GET /api/settings — бүх тохиргоо нэг дор (төхөөрөмжийн нэр клиентэд хадгалагдана). */
export interface SettingsResponse {
  shift_codes: ShiftCodeDto[];
  shift_schedule: ShiftScheduleDto[];
  stay_codes: StayCodeDto[];
  driver_types: DriverTypeDto[];
  /** Шинэ ажилтны өрөөнүүд (824, 826) — rooms.is_new_hire_room */
  new_hire_rooms: string[];
}

/** PUT /api/settings/shift-schedule/:shift_code */
export interface UpdateShiftScheduleRequest extends WriteMeta {
  anchor_in_date: IsoDate;
  cycle_days: number;
  onsite_days: number;
  /** true → гараар зассан өдрийг хэвээр үлдээж ирээдүйн автомат мөрийг дахин бодно */
  recompute_future?: boolean;
}
/** PUT /api/settings/shift-codes/:code */
export interface UpdateShiftCodeRequest extends WriteMeta {
  label?: string;
  kind?: string;
  has_schedule?: boolean;
  fixed_room?: string | null;
  active?: boolean;
}
/** PUT /api/settings/stay-codes/:code */
export interface UpdateStayCodeRequest extends WriteMeta {
  label?: string;
  breakfast?: number;
  lunch?: number;
  dinner?: number;
  bed_night?: number;
}
/** PUT /api/settings/driver-types/:id */
export interface UpdateDriverTypeRequest extends WriteMeta {
  label?: string;
  room_no?: string;
  active?: boolean;
}
// Settings PUT-ийн хариу: WriteResult

// ───────────────────────── Тайлан (JSON; .xlsx-ийг браузер бичнэ) ─────────────────────────

/** GET /api/reports/attendance?month — «Ирц» хуудас (эх файлтай ижил бүтэц) */
export interface AttendanceReportResponse {
  month: IsoMonth;
  rows: Array<{
    room_no: string | null;
    shift_code: string | null;
    emp_code: string | null;
    surname: string;
    name: string;
    job_position: string | null;
    days: Record<IsoDate, string>;
    code_counts: Record<string, number>;
    bed_nights: number;
    breakfast: number;
    lunch: number;
    dinner: number;
  }>;
}

/** GET /api/reports/changes?from&to — «Өөрчлөлт» хуудас */
export interface ChangesReportResponse {
  from: IsoDate;
  to: IsoDate;
  rows: ChangeLogDto[];
}

/** GET /api/reports/summary?from&to — «Хураангуй»; сарын хоол ч эндээс (PRD §6.2) */
export interface SummaryReportResponse {
  from: IsoDate;
  to: IsoDate;
  days: Array<{
    date: IsoDate;
    code_counts: Record<string, number>;
    shift_counts: Record<string, number>;
    bed_nights: number;
    breakfast: number;
    lunch: number;
    dinner: number;
  }>;
  totals: { bed_nights: number; breakfast: number; lunch: number; dinner: number };
}

// ───────────────────────── Офлайн синк (PRD §6 #14) ─────────────────────────

/** Офлайн дараалал дахь нэг засвар = дээрх бичдэг endpoint-ийн нэг дуудлага. */
export type SyncOp = {
  /** Клиентийн local id (хариуг тааруулах) */
  op_id: string;
  /** Дарааллын үед засвар хийсэн цаг (УТС); change_log.at биш, зөвхөн мэдээлэл */
  queued_at: IsoDateTimeUtc;
} & (
  | { route: 'PATCH /api/employees/:id'; params: { id: number }; body: UpdateEmployeeRequest }
  | { route: 'POST /api/employees'; body: CreateEmployeeRequest }
  | { route: 'PUT /api/employees/:id/stays'; params: { id: number }; body: SetStaysRequest }
  | { route: 'POST /api/stays/arrivals'; body: BulkArrivalRequest }
  | { route: 'POST /api/stays/departures'; body: BulkDepartureRequest }
  | { route: 'POST /api/stays/room-move'; body: RoomMoveRequest }
);

/** POST /api/sync — дарааллыг дарааллаар нь оруулна; op бүр тусдаа (нэг нь 409 бол бусад үргэлжилнэ). Импорт офлайн ✖. */
export interface SyncRequest extends WriteMeta {
  ops: SyncOp[];
}
export interface SyncOpResult {
  op_id: string;
  status: 'ok' | 'conflict' | 'error';
  conflict?: ConflictBody;
  error?: ApiErrorBody['error'];
  result?: WriteResult;
}
export interface SyncResponse {
  results: SyncOpResult[];
}

// ───────────────────────── Endpoint-ийн бүртгэл ─────────────────────────

/**
 * Бүх endpoint: `'METHOD /зам'` → { query?, body?, res }. Клиент/Worker энэхүү map-аар төрөл авна.
 * Алдааны хариу: 400/401/404/422/429/500 → ApiErrorBody; 409 → ConflictBody (бичдэг endpoint бүрт).
 */
export interface ApiRoutes {
  'GET /api/rooms': { query: ListRoomsQuery; res: ListRoomsResponse };
  'GET /api/rooms/suggest': { query: SuggestRoomsQuery; res: SuggestRoomsResponse };
  'GET /api/rooms/:room_no': { query: { date?: IsoDate }; res: GetRoomResponse };
  'PATCH /api/rooms/:room_no': { body: UpdateRoomRequest; res: UpdateRoomResponse };

  'GET /api/employees': { query: ListEmployeesQuery; res: ListEmployeesResponse };
  'POST /api/employees': { body: CreateEmployeeRequest; res: CreateEmployeeResponse };
  'POST /api/employees/lookup': { body: LookupEmployeesRequest; res: LookupEmployeesResponse };
  'GET /api/employees/unassigned': { query: UnassignedQuery; res: UnassignedResponse };
  'GET /api/employees/:id': { res: GetEmployeeResponse };
  'PATCH /api/employees/:id': { body: UpdateEmployeeRequest; res: UpdateEmployeeResponse };
  'GET /api/contractors': { query: ContractorsQuery; res: ContractorsResponse };

  'GET /api/employees/:id/stays': { query: GetStaysQuery; res: GetStaysResponse };
  'PUT /api/employees/:id/stays': { body: SetStaysRequest; res: SetStaysResponse };
  'POST /api/stays/arrivals': { body: BulkArrivalRequest; res: BulkMovementResponse };
  'POST /api/stays/departures': { body: BulkDepartureRequest; res: BulkMovementResponse };
  'POST /api/stays/room-move': { body: RoomMoveRequest; res: RoomMoveResponse };

  'POST /api/import/dry-run': { body: ImportDryRunRequest; res: ImportDryRunResponse };
  'POST /api/import/commit': { body: ImportCommitRequest; res: ImportCommitResponse };
  'POST /api/import/overtime-decisions': { body: OvertimeDecisionsRequest; res: OvertimeDecisionsResponse };
  'POST /api/import/drivers': { body: DriversRequest; res: WriteResult };
  'GET /api/imports': { res: ListImportsResponse };

  'GET /api/shift-day': { query: ShiftDayQuery; res: ShiftDayResponse };

  'GET /api/history': { query: HistoryQuery; res: HistoryResponse };
  'POST /api/undo': { body: UndoRequest; res: UndoResponse };

  'GET /api/settings': { res: SettingsResponse };
  'PUT /api/settings/shift-schedule/:shift_code': { body: UpdateShiftScheduleRequest; res: WriteResult };
  'PUT /api/settings/shift-codes/:code': { body: UpdateShiftCodeRequest; res: WriteResult };
  'PUT /api/settings/stay-codes/:code': { body: UpdateStayCodeRequest; res: WriteResult };
  'PUT /api/settings/driver-types/:id': { body: UpdateDriverTypeRequest; res: WriteResult };

  'GET /api/reports/attendance': { query: { month: IsoMonth }; res: AttendanceReportResponse };
  'GET /api/reports/changes': { query: { from: IsoDate; to: IsoDate }; res: ChangesReportResponse };
  'GET /api/reports/summary': { query: { from: IsoDate; to: IsoDate }; res: SummaryReportResponse };

  'POST /api/sync': { body: SyncRequest; res: SyncResponse };
}

export type ApiRoute = keyof ApiRoutes;

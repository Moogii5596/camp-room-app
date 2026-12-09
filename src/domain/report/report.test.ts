// Тайлан бичигчийн тест — бодит ирцийн файлаар (docs/Өрөө бүртгэл.xlsx) тулгана.
import * as XLSX from 'xlsx';
import { describe, expect, it } from 'vitest';
import type { ChangesReportResponse, SummaryReportResponse } from '../types/api';
import {
  attendanceSheetName,
  buildReportWorkbook,
  CHANGES_SHEET_NAME,
  reportFileName,
  SUMMARY_SHEET_NAME,
  toUb,
  writeReportXlsx,
  type AttendanceReportInput,
  type AttendanceReportRow,
  type StayCodeFlags,
} from './index';

// @types/node төсөлд байхгүй тул node:fs-ийг төрөлгүйгээр авна (зөвхөн тест)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const nodeProcess = (globalThis as any).process as {
  cwd(): string;
  getBuiltinModule(id: 'node:fs'): { readFileSync(p: string, enc?: 'utf8'): any };
};
const { readFileSync } = nodeProcess.getBuiltinModule('node:fs');
/** vitest repo-ийн root-оос ажиллана */
const fromRoot = (p: string) => `${nodeProcess.cwd()}/${p}`;
const MONTH = '2026-11';

/** stay_codes-ийг migration-ий seed-ээс (тохиргооны анхны утга) */
function seedStayCodes(): StayCodeFlags[] {
  const sql = readFileSync(fromRoot('worker/migrations/0002_seed.sql'), 'utf8') as string;
  const block = sql.slice(sql.indexOf('INSERT INTO stay_codes'));
  const out: StayCodeFlags[] = [];
  for (const m of block.slice(0, block.indexOf(';')).matchAll(/\('(\w+)',\s*'[^']*',\s*(\d),\s*(\d),\s*(\d),\s*(\d)\)/g)) {
    out.push({ code: m[1], breakfast: +m[2], lunch: +m[3], dinner: +m[4], bed_night: +m[5] });
  }
  return out;
}

const cellText = (ws: XLSX.WorkSheet, r: number, c: number): string => {
  const cell = ws[XLSX.utils.encode_cell({ r, c })];
  return cell == null ? '' : String(cell.v).trim();
};

/** Бодит файлаас API-ийн хариутай ижил оролт үүсгэнэ (импорт + тооцооны орлуулга) */
function loadSource() {
  const wb = XLSX.read(readFileSync(fromRoot('docs/Өрөө бүртгэл.xlsx')));
  const ws = wb.Sheets['2026 November'];
  const codes = seedStayCodes();
  const flags = new Map(codes.map((c) => [c.code, c]));
  const rows: AttendanceReportRow[] = [];
  const srcRowIdx: number[] = [];
  for (let r = 1; r <= 619; r++) {
    const id = cellText(ws, r, 2);
    const surname = cellText(ws, r, 3);
    const name = cellText(ws, r, 4);
    if (!id && !surname && !name) continue;
    const days: Record<string, string> = {};
    const counts: Record<string, number> = {};
    const sum = { bed_nights: 0, breakfast: 0, lunch: 0, dinner: 0 };
    for (let d = 1; d <= 30; d++) {
      const code = cellText(ws, r, 5 + d).toUpperCase();
      if (!code) continue;
      days[`${MONTH}-${String(d).padStart(2, '0')}`] = code;
      counts[code] = (counts[code] ?? 0) + 1;
      const f = flags.get(code);
      if (f) {
        sum.bed_nights += f.bed_night;
        sum.breakfast += f.breakfast;
        sum.lunch += f.lunch;
        sum.dinner += f.dinner;
      }
    }
    const room = cellText(ws, r, 0);
    const isId = /^\d+$/.test(id);
    rows.push({
      room_no: /^\d+$/.test(room) ? room : null,
      raw_room: /^\d+$/.test(room) ? null : room || null,
      shift_code: cellText(ws, r, 1) || null,
      emp_code: isId ? id : null,
      raw_id: isId ? null : id || null,
      surname,
      name,
      job_position: cellText(ws, r, 5) || null,
      days,
      code_counts: counts,
      ...sum,
    });
    srcRowIdx.push(r);
  }
  const attendance: AttendanceReportInput = { month: MONTH, rows };
  return { ws, codes, attendance, srcRowIdx };
}

const src = loadSource();
const bytes = writeReportXlsx({ stayCodes: src.codes, attendance: src.attendance });
const out = XLSX.read(bytes, { cellFormula: true });
const ows = out.Sheets[attendanceSheetName(MONTH)];

describe('Ирц хуудас (бодит файл)', () => {
  it('хуудасны нэр ба толгой эх загвартай ижил', () => {
    expect(out.SheetNames).toEqual(['2026 November']);
    for (let c = 1; c <= 36; c++) expect(cellText(ows, 0, c)).toBe(cellText(src.ws, 0, c));
    const tail = Array.from({ length: 12 }, (_, i) => cellText(ows, 0, 37 + i));
    expect(tail).toEqual(['R', 'R2', 'R1', 'R3', 'D1', 'D2', 'D3', 'Total', 'Ор хоног', 'Өглөөний хоол', 'Өдрийн хоол', 'Оройн хоол']);
  });

  it('ажилтны мөр бүр (өрөө, ээлж, ID, нэр, 1–31) эх файлтай ижил', () => {
    expect(src.attendance.rows.length).toBe(619 - 0); // 619 ажилтны мөр (PRD §2.3)
    src.srcRowIdx.forEach((sr, i) => {
      for (let c = 0; c <= 36; c++) {
        const want = c >= 6 ? cellText(src.ws, sr, c).toUpperCase() : cellText(src.ws, sr, c);
        expect(cellText(ows, i + 1, c), `мөр ${sr + 1} багана ${c}`).toBe(want);
      }
    });
  });

  it('эхний тэгтэй ID текстээр хадгалагдана (02103)', () => {
    const i = src.attendance.rows.findIndex((r) => r.emp_code === '02103');
    expect(i).toBeGreaterThanOrEqual(0);
    const cell = ows[XLSX.utils.encode_cell({ r: i + 1, c: 2 })];
    expect(cell.t).toBe('s');
    expect(cell.v).toBe('02103');
    const leading0 = src.attendance.rows.filter((r) => r.emp_code?.startsWith('0')).length;
    expect(leading0).toBe(26);
  });

  it('доод мөрийн өдрийн нийт = эх Excel-ийн 622–628 мөр', () => {
    const n = src.attendance.rows.length;
    const footer0 = n + 2; // нийт мөрийн дараа
    const byLabel = new Map<string, number>();
    for (let r = footer0; r < footer0 + 10; r++) byLabel.set(cellText(ows, r, 5), r);
    const srcByCode: Record<string, number> = { R: 621, R2: 622, R1: 623, D3: 624, D2: 625, D1: 626, TOTAL: 627 };
    for (const [code, sr] of Object.entries(srcByCode)) {
      const r = byLabel.get(code);
      expect(r, code).toBeDefined();
      for (let c = 6; c <= 36; c++) {
        expect(Number(cellText(ows, r!, c) || 0), `${code} өдөр ${c - 5}`).toBe(Number(cellText(src.ws, sr, c) || 0));
      }
    }
    expect(Number(cellText(ows, byLabel.get('TOTAL')!, 37))).toBe(6850); // эх файлын AL628
    expect(ows[XLSX.utils.encode_cell({ r: byLabel.get('R')!, c: 6 })].f).toBe(`COUNTIF(G$2:G$${n + 1},$F${byLabel.get('R')! + 1})`);
  });

  it('кодын тоо, ор хоног, хоол §2.2-оор (томьёо + утга)', () => {
    // Мөр 2 (101 Алтанцэцэг): R×4, D1×1 → ор хоног 4, өглөө 5, өдөр 4, орой 4
    const vals = Array.from({ length: 12 }, (_, i) => Number(ows[XLSX.utils.encode_cell({ r: 1, c: 37 + i })].v));
    expect(vals).toEqual([4, 0, 0, 0, 1, 0, 0, 5, 4, 5, 4, 4]);
    expect(ows['AL2'].f).toBe('COUNTIF($G2:$AK2,AL$1)');
    expect(ows['AT2'].f).toBe('AL2+AM2+AN2+AO2'); // Ор хоног = R+R2+R1+R3
    expect(ows['AU2'].f).toBe('AL2+AO2+AP2+AQ2+AR2'); // Өглөө = R+R3+D1+D2+D3
    expect(ows['AV2'].f).toBe('AL2+AM2+AO2+AQ2+AR2'); // Өдөр = R+R2+R3+D2+D3
    expect(ows['AW2'].f).toBe('AL2+AM2+AN2+AO2+AR2'); // Орой = R+R2+R1+R3+D3

    const n = src.attendance.rows.length;
    const tot = (c: number) => Number(ows[XLSX.utils.encode_cell({ r: n + 1, c })].v);
    expect(tot(37)).toBe(6255); // R
    expect(tot(39)).toBe(291); // R1
    expect(tot(41)).toBe(302); // D1
    expect(tot(43)).toBe(2); // D3
    expect(tot(44)).toBe(6850); // Total
    expect(tot(45)).toBe(6255 + 291); // ор хоног
    expect(tot(46)).toBe(6255 + 302 + 2); // өглөө
    expect(tot(47)).toBe(6255 + 2); // өдөр
    expect(tot(48)).toBe(6255 + 291 + 2); // орой
  });

  it('ID-гүй мөр raw_id-аа, танигдаагүй өрөө raw_room-оо хадгална', () => {
    const groups = src.attendance.rows.filter((r) => r.raw_id);
    expect(groups.length).toBe(17); // бүлгийн тэмдэг (PRD §2.3)
    const i = src.attendance.rows.findIndex((r) => r.raw_room === 'рбарам');
    expect(i).toBeGreaterThanOrEqual(0);
    expect(cellText(ows, i + 1, 0)).toBe('рбарам');
  });
});

describe('Өөрчлөлт ба Хураангуй', () => {
  const changes: ChangesReportResponse = {
    from: '2026-11-01',
    to: '2026-11-30',
    rows: [
      {
        id: 1, at: '2026-11-18T20:30:00.000Z', device: 'Утас 1', source: 'app', action: 'room_change',
        employee_id: 5, employee_label: '02103 Чулуунбаатар Мандалнасан', field: 'room_no', old_value: '103', new_value: '205',
        import_id: null, undone: false,
      },
      {
        id: 2, at: '2026-11-19T01:05:00.000Z', device: null, source: 'import', action: 'import',
        employee_id: null, employee_label: null, field: null, old_value: null, new_value: null, import_id: 3, undone: true,
      },
    ],
  };
  const summary: SummaryReportResponse = {
    from: '2026-11-01',
    to: '2026-11-02',
    days: [
      { date: '2026-11-01', code_counts: { R: 295, D3: 2 }, shift_counts: { A: 150, D: 147 }, bed_nights: 295, breakfast: 297, lunch: 297, dinner: 297 },
      { date: '2026-11-02', code_counts: { R: 295, X9: 1 }, shift_counts: { B: 1, A: 150 }, bed_nights: 295, breakfast: 295, lunch: 295, dinner: 295 },
    ],
    totals: { bed_nights: 590, breakfast: 592, lunch: 592, dinner: 592 },
  };
  const wb = XLSX.read(writeReportXlsx({ stayCodes: src.codes, attendance: src.attendance, changes, summary, summaryOptions: { shiftOrder: ['A', 'B', 'C', 'D'] } }));

  it('3 хуудас дараалалтай', () => {
    expect(wb.SheetNames).toEqual(['2026 November', CHANGES_SHEET_NAME, SUMMARY_SHEET_NAME]);
  });

  it('Өөрчлөлт: УБ цаг, эх сурвалж, буцаагдсан', () => {
    const rows = XLSX.utils.sheet_to_json<string[]>(wb.Sheets[CHANGES_SHEET_NAME], { header: 1, defval: '' });
    expect(rows[0]).toEqual(['Огноо', 'Цаг', 'Хэн', 'Эх сурвалж', 'Үйлдэл', 'Ажилтан', 'Талбар', 'Өмнөх', 'Шинэ', 'Буцаагдсан']);
    expect(rows[1]).toEqual(['2026-11-19', '04:30', 'Утас 1', 'Апп', 'room_change', '02103 Чулуунбаатар Мандалнасан', 'room_no', '103', '205', '']);
    expect(rows[2].slice(0, 4)).toEqual(['2026-11-19', '09:05', '', 'Импорт']);
    expect(rows[2][9]).toBe('Тийм');
    expect(toUb('2026-11-30T16:00:00.000Z')).toEqual({ date: '2026-12-01', time: '00:00' });
  });

  it('Хураангуй: код, ээлж, хоол, нийт мөр', () => {
    const rows = XLSX.utils.sheet_to_json<(string | number)[]>(wb.Sheets[SUMMARY_SHEET_NAME], { header: 1, defval: '' });
    expect(rows[0]).toEqual(['Огноо', 'R', 'R2', 'R1', 'R3', 'D1', 'D2', 'D3', 'X9', 'Ээлж A', 'Ээлж B', 'Ээлж C', 'Ээлж D', 'Ор хоног', 'Өглөөний хоол', 'Өдрийн хоол', 'Оройн хоол']);
    expect(rows[1]).toEqual(['2026-11-01', 295, 0, 0, 0, 0, 0, 2, 0, 150, 0, 0, 147, 295, 297, 297, 297]);
    expect(rows[3]).toEqual(['Нийт', 590, 0, 0, 0, 0, 0, 2, 1, 300, 1, 0, 147, 590, 592, 592, 592]);
  });

  it('файлын нэр, хоосон тайлан', () => {
    expect(reportFileName(MONTH)).toBe('Өрөө бүртгэл 2026-11.xlsx');
    expect(reportFileName({ from: '2026-11-01', to: '2026-11-15' })).toBe('Өрөө бүртгэл 2026-11-01_2026-11-15.xlsx');
    expect(() => buildReportWorkbook({ stayCodes: [] })).toThrow();
    const empty = buildReportWorkbook({ stayCodes: src.codes, attendance: { month: '2026-02', rows: [] } });
    expect(empty.SheetNames).toEqual(['2026 February']);
  });
});

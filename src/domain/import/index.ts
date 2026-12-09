// Ирцийн импортын domain (A02-2). Браузер (урьдчилсан харагдац) ба Worker хоёулаа ашиглана.
export * from './normalize';
export * from './grid';
export * from './detect';
export * from './attendance';
export * from './status';
export * from './match';
export * from './diff';

import { readWorkbook } from './grid';
import { detectFileKind } from './detect';
import { AttendanceParseError, parseAttendanceGrid, type ParseAttendanceOptions, type ParseAttendanceResult } from './attendance';

/** Файлын байтаас ирцийг уншина. Ирцийн файл биш бол AttendanceParseError. */
export function parseAttendanceFile(data: ArrayBuffer | Uint8Array, opts?: ParseAttendanceOptions): ParseAttendanceResult {
  const detected = detectFileKind(readWorkbook(data));
  if (!detected) throw new AttendanceParseError('Файлын төрлийг танисангүй — ирц эсвэл ээлж солилцооны файл биш.');
  if (detected.kind !== 'attendance') throw new AttendanceParseError('Энэ бол ээлж солилцооны файл — ирцийн файл сонгоно уу.');
  return parseAttendanceGrid(detected.sheet, opts);
}

import { describe, expect, it } from 'vitest';
import { shiftCodeChoices } from './imports';

describe('shiftCodeChoices (POST /api/import/commit shift_code_choices хэлбэр)', () => {
  it('байхгүй / null / [] → хоосон', () => {
    expect(shiftCodeChoices(undefined, 'shiftchange')).toEqual([]);
    expect(shiftCodeChoices(null, 'attendance')).toEqual([]);
    expect(shiftCodeChoices([], 'attendance')).toEqual([]);
  });
  it('зөв мөрүүд', () => {
    expect(shiftCodeChoices([{ employee_id: 5, apply: true }, { employee_id: 6, apply: false, x: 1 }], 'shiftchange')).toEqual([
      { employee_id: 5, apply: true },
      { employee_id: 6, apply: false },
    ]);
  });
  it('буруу хэлбэр / ирцэд илгээвэл → 400 validation', () => {
    const code = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        return (e as { code?: string; status?: number }).code ?? (e as { status?: number }).status;
      }
      return 'ok';
    };
    for (const bad of [{}, 'x', [{ employee_id: '5', apply: true }], [{ employee_id: 5 }], [{ employee_id: 1.5, apply: true }], [null]]) {
      expect(code(() => shiftCodeChoices(bad, 'shiftchange'))).toBe('validation');
    }
    expect(code(() => shiftCodeChoices([{ employee_id: 5, apply: true }], 'attendance'))).toBe('validation');
  });
});

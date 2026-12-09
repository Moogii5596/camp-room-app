import { describe, expect, it } from 'vitest';

import { overtimeSkippedWarning } from './overtime-skipped';

describe('overtimeSkippedWarning (guardManual → UI анхааруулга, 400 биш)', () => {
  it('алгассан өдөргүй / дараалалд орсон / хуучин Worker → null', () => {
    expect(overtimeSkippedWarning({ ok: true, change_ids: [], updated_at: 'x', skipped_days: 0, skipped: [] })).toBeNull();
    expect(overtimeSkippedWarning({ queued: true })).toBeNull();
    expect(overtimeSkippedWarning({ ok: true, change_ids: [], updated_at: 'x' })).toBeNull();
    expect(overtimeSkippedWarning(undefined)).toBeNull();
  });
  it('гараар зассан өдрийг ажилтан тутамд жагсаана', () => {
    const w = overtimeSkippedWarning({
      ok: true,
      change_ids: [1],
      updated_at: 'x',
      skipped_days: 1,
      skipped: [{ employee_id: 5, label: 'Бат Болд', days: [{ date: '2026-12-11', code: 'D2' }] }],
    });
    expect(w).toContain('Бат Болд');
    expect(w).toContain('12/11');
    expect(w).toContain('«D2»');
  });
});

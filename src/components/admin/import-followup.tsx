/**
 * Ээлж солилцооны импортын дараах асуултууд (PRD §2.9): сунгасан ажилтныг дахин сунгах / буулгах
 * (POST /api/import/overtime-decisions), УБ / Баянхонгор жолоочийн тоо (POST /api/import/drivers — самбарын
 * `DriversEditor`-ийг дахин ашиглана, тухайн өдрийн одоогийн тоо GET /api/shift-day-ээс).
 */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { api, useApi, useDevice } from '@/api';
import { DriversEditor } from '@/components/board/drivers-card';
import { overtimeSkippedWarning } from '@/components/admin/overtime-skipped';
import { AsyncView, useToast, useWrite } from '@/components/feedback';
import { dateLabel, isIsoDateString } from '@/components/format';
import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Chip } from '@/components/ui/chip';
import { TextField } from '@/components/ui/text-field';
import { Spacing } from '@/constants/theme';
import type { ImportCommitResponse, OvertimeDecisionsRequest } from '@/domain/types/api';

type Decision = OvertimeDecisionsRequest['decisions'][number];

export function OvertimeStep({ pending, onDone }: { pending: ImportCommitResponse['pending_overtime_decisions']; onDone: () => void }) {
  const device = useDevice();
  const { run, busy } = useWrite();
  const [choice, setChoice] = useState<Record<number, Decision>>({});
  const [done, setDone] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  const toast = useToast();
  const all = pending.every((p) => choice[p.employee_id]);
  const badDate = pending.some((p) => {
    const d = choice[p.employee_id];
    const v = d?.decision === 'extend' ? d.until : d?.date;
    return v !== undefined && v !== '' && !isIsoDateString(v);
  });
  const set = (id: number, d: Decision) => setChoice((c) => ({ ...c, [id]: d }));

  const save = async () => {
    const decisions = pending.map((p) => {
      const d = choice[p.employee_id];
      if (d.decision === 'extend') return d.until ? { employee_id: p.employee_id, decision: d.decision, until: d.until } : { employee_id: p.employee_id, decision: d.decision };
      return d.date ? { employee_id: p.employee_id, decision: d.decision, date: d.date } : { employee_id: p.employee_id, decision: d.decision };
    });
    const res = await run(() => api('POST /api/import/overtime-decisions', { body: { device, decisions } }), { success: 'Сунгалтын шийдвэр хадгалагдлаа' });
    if (res) {
      const w = overtimeSkippedWarning(res);
      setWarning(w);
      if (w) toast.warning('Зарим өдрийг гараар зассан тул өөрчлөөгүй — доорх анхааруулгыг харна уу');
      setDone(true);
      onDone();
    }
  };

  return (
    <Card style={styles.card}>
      <ThemedText type="smallBold">Сунгасан ажилтнууд ({pending.length})</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        Өмнө нь сунгасан, энэ файлын явах / OVERTIME жагсаалтад байхгүй ажилтан. Дахин сунгах уу, буух уу?
      </ThemedText>
      {pending.map((p) => {
        const d = choice[p.employee_id];
        return (
          <View key={p.employee_id} style={styles.item}>
            <ThemedText type="small" style={{ fontWeight: '600' }}>
              {p.label}
            </ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              Сунгасан: {dateLabel(p.since)}
            </ThemedText>
            <View style={styles.chips}>
              <Chip label="Дахин сунгах" selected={d?.decision === 'extend'} onPress={() => set(p.employee_id, { employee_id: p.employee_id, decision: 'extend' })} disabled={done} />
              <Chip label="Буух (D1)" selected={d?.decision === 'leave'} onPress={() => set(p.employee_id, { employee_id: p.employee_id, decision: 'leave', date: p.leave_date_default })} disabled={done} />
            </View>
            {d?.decision === 'extend' && !done ? (
              <TextField
                label="Хэдий хүртэл (хоосон = дараагийн ээлж солих өдөр)"
                value={d.until ?? ''}
                onChangeText={(v) => set(p.employee_id, { ...d, until: v.trim() || undefined })}
                placeholder="YYYY-MM-DD"
                error={d.until && !isIsoDateString(d.until) ? 'Огноо YYYY-MM-DD' : null}
              />
            ) : null}
            {d?.decision === 'leave' && !done ? (
              <TextField
                label="Явах өдөр (D1; хоосон = серверийн анхдагч)"
                value={d.date ?? ''}
                onChangeText={(v) => set(p.employee_id, { ...d, date: v.trim() || undefined })}
                placeholder="YYYY-MM-DD"
                error={d.date && !isIsoDateString(d.date) ? 'Огноо YYYY-MM-DD' : null}
              />
            ) : null}
          </View>
        );
      })}
      {warning ? (
        <ThemedText type="small" themeColor="warning" accessibilityRole="alert" testID="overtime-skipped-warning">
          {warning}
        </ThemedText>
      ) : null}
      <View style={styles.actions}>
        {done ? (
          <ThemedText type="small" themeColor="success">
            Хадгалсан ✓
          </ThemedText>
        ) : (
          <Button title="Шийдвэр хадгалах" onPress={save} loading={busy} disabled={!all || badDate} />
        )}
      </View>
    </Card>
  );
}

export function DriversStep({ date }: { date: string }) {
  const day = useApi('GET /api/shift-day', { query: { date } });
  return (
    <Card style={styles.card}>
      <ThemedText type="smallBold">Жолоочийн тоо · {dateLabel(date)}</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        Ээлжийн автобусны жолооч: ирсэн өдөр R1, маргааш D1 (өрөө тохиргооноос). «Тоо засах» → хадгалах.
      </ThemedText>
      <AsyncView state={day}>{(d) => <DriversEditor date={d.date} drivers={d.drivers} onSaved={day.reload} />}</AsyncView>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.two },
  item: { gap: Spacing.one, paddingVertical: Spacing.one },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center' },
});

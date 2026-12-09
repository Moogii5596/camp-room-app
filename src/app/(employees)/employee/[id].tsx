/**
 * Ажилтны дэлгэрэнгүй (`/employee/:id`): мэдээлэл + засах (PATCH, expected_updated_at → 409), сарын харагдац
 * (GET stays?month) ба өдрийн код засах (PUT stays, PRD §6 #8), сарын дүн (хоол, ор хоног, кодоор),
 * «Өрөө солих» (room-move + санал), «Ирсэн» / «Явсан» → хөдөлгөөний дэлгэц.
 */
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { apiWrite, useApi, useDevice, useSettings } from '@/api';
import { AsyncView, useWrite } from '@/components/feedback';
import { EmployeeFormFields, formFromEmployee, formValues, type EmployeeForm } from '@/components/employees/employee-form';
import { missingFlags } from '@/components/employees/employee-row';
import { MonthGrid } from '@/components/employees/month-grid';
import { BackButton, goMovements } from '@/components/employees/nav';
import { RoomMoveSheet } from '@/components/employees/room-move-sheet';
import { dateLabel, employeeLabel, ubDateTime, ubToday } from '@/components/format';
import { Screen } from '@/components/screen';
import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Chip } from '@/components/ui/chip';
import { Sheet } from '@/components/ui/sheet';
import type { EmployeeDto, StayDto } from '@/domain/types/api';
import { Spacing } from '@/constants/theme';

const MONTHS = ['1-р сар', '2-р сар', '3-р сар', '4-р сар', '5-р сар', '6-р сар', '7-р сар', '8-р сар', '9-р сар', '10-р сар', '11-р сар', '12-р сар'];
function addMonth(m: string, n: number): string {
  const [y, mo] = m.split('-').map(Number);
  const i = y * 12 + (mo - 1) + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
}
const monthLabel = (m: string) => `${m.slice(0, 4)} оны ${MONTHS[Number(m.slice(5)) - 1]}`;

function Info({ label, value, warn }: { label: string; value: string | null | undefined; warn?: boolean }) {
  return (
    <View style={styles.info}>
      <ThemedText type="small" themeColor="textSecondary" style={styles.infoLabel}>
        {label}
      </ThemedText>
      <ThemedText type="small" themeColor={!value && warn ? 'warning' : 'text'} style={{ flex: 1 }}>
        {value || '—'}
      </ThemedText>
    </View>
  );
}

export default function EmployeeScreen() {
  const { id: idParam } = useLocalSearchParams<{ id: string }>();
  const id = Number(idParam);
  const today = ubToday();
  const [month, setMonth] = useState(today.slice(0, 7));
  const data = useApi('GET /api/employees/:id/stays', Number.isInteger(id) && id > 0 ? { params: { id }, query: { month } } : null);
  const { settings } = useSettings();
  const device = useDevice();
  const { run, busy } = useWrite();

  const [editing, setEditing] = useState<{ form: EmployeeForm; active: boolean } | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [day, setDay] = useState<{ date: string; stay?: StayDto } | null>(null);
  const [moving, setMoving] = useState<EmployeeDto | null>(null);

  const emp = data.data?.employee;

  const saveEdit = async () => {
    if (!emp || !editing) return;
    if (!editing.form.name.trim()) return setNameError('Нэр заавал.');
    setNameError(null);
    // Зөвхөн өөрчлөгдсөн талбар — 409 «дарах» үед бусдын зассан талбарыг дарахгүй
    const next = { ...formValues(editing.form), active: editing.active };
    const patch = Object.fromEntries(Object.entries(next).filter(([k, v]) => (emp as unknown as Record<string, unknown>)[k] !== v));
    if (Object.keys(patch).length === 0) return setEditing(null);
    const res = await run(
      (o) =>
        apiWrite('PATCH /api/employees/:id', {
          params: { id: emp.id },
          body: { device, expected_updated_at: emp.updated_at, force: o.force || undefined, ...patch },
        }),
      { success: 'Хадгаллаа' },
    );
    if (res) {
      setEditing(null);
      data.reload();
    }
  };

  const saveDay = async (code: string | null) => {
    if (!emp || !day) return;
    const res = await run(
      (o) =>
        apiWrite('PUT /api/employees/:id/stays', {
          params: { id: emp.id },
          body: {
            device,
            expected_updated_at: null,
            force: o.force || undefined,
            days: [{ date: day.date, code, expected_updated_at: day.stay?.updated_at ?? null }],
          },
        }),
      { success: `${day.date}: ${code ?? 'хоосон'}` },
    );
    if (res) {
      setDay(null);
      data.reload();
    }
  };

  if (!Number.isInteger(id) || id <= 0) {
    return (
      <Screen title="Ажилтан" right={<BackButton />}>
        <ThemedText themeColor="danger">Ажилтны дугаар буруу байна.</ThemedText>
      </Screen>
    );
  }

  return (
    <Screen title={emp ? employeeLabel(emp) : 'Ажилтан'} subtitle={emp?.current_room_no ? `Өрөө ${emp.current_room_no}` : emp ? 'Өрөөгүй' : undefined} right={<BackButton />} scroll>
      <AsyncView state={data} loadingLabel="Ажилтны мэдээлэл ачаалж байна…">
        {(d) => {
          const e = d.employee;
          const flags = missingFlags(e);
          const codes = Object.entries(d.totals.by_code).sort(([a], [b]) => a.localeCompare(b));
          return (
            <>
              <Card>
                <Info label="ID" value={e.emp_code ?? (e.raw_id ? `ID-гүй (${e.raw_id})` : null)} warn />
                <Info label="Овог нэр" value={[e.surname, e.name].filter(Boolean).join(' ')} />
                <Info label="Албан тушаал" value={e.job_position} warn />
                <Info label="Ээлж" value={e.shift_code ? `${e.shift_code}${settings ? ` — ${settings.shift_codes.find((s) => s.code === e.shift_code)?.label ?? ''}` : ''}` : null} warn />
                <Info label="Өрөө (өнөөдөр)" value={e.current_room_no} warn />
                <Info label="Утас" value={e.phone} />
                <Info label="Хэлтэс" value={e.department} />
                <Info label="Төлөв" value={e.active ? 'Идэвхтэй' : 'Идэвхгүй'} />
                {flags.length ? (
                  <ThemedText type="small" themeColor="warning">
                    Дутуу: {flags.join(', ')}
                  </ThemedText>
                ) : null}
                <ThemedText type="small" themeColor="textSecondary">
                  Сүүлд зассан: {ubDateTime(e.updated_at)}
                </ThemedText>
              </Card>

              <View style={styles.actions}>
                <Button small title="Засах" variant="secondary" onPress={() => setEditing({ form: formFromEmployee(e), active: e.active })} />
                <Button small title="Өрөө солих" variant="secondary" onPress={() => setMoving(e)} />
                <Button small title="Ирсэн" onPress={() => goMovements([e.id], 'in')} />
                <Button small title="Явсан" variant="secondary" onPress={() => goMovements([e.id], 'out')} />
              </View>

              <Card>
                <View style={styles.monthBar}>
                  <Button small variant="secondary" title="‹" accessibilityLabel="Өмнөх сар" onPress={() => setMonth(addMonth(month, -1))} />
                  <ThemedText type="smallBold" style={styles.monthLabel}>
                    {monthLabel(month)}
                  </ThemedText>
                  <Button small variant="secondary" title="›" accessibilityLabel="Дараах сар" onPress={() => setMonth(addMonth(month, 1))} />
                </View>
                {data.loading ? (
                  <ThemedText type="small" themeColor="textSecondary" style={styles.center}>
                    Ачаалж байна…
                  </ThemedText>
                ) : null}
                <MonthGrid month={month} stays={d.stays} today={today} onPressDay={(date, stay) => setDay({ date, stay })} />
                {d.stays.length === 0 ? (
                  <ThemedText type="small" themeColor="textSecondary" style={styles.center}>
                    Энэ сард кемпт байгаагүй (өдрийн код алга).
                  </ThemedText>
                ) : null}
                <ThemedText type="small" themeColor="textSecondary">
                  Өдөр дээр дарж кодыг засна. ● = гараар зассан, бүдэг = төлөвлөсөн.
                </ThemedText>
              </Card>

              <Card>
                <ThemedText type="smallBold">Сарын дүн</ThemedText>
                <View style={styles.totals}>
                  {(
                    [
                      ['Өглөө', d.totals.breakfast],
                      ['Өдөр', d.totals.lunch],
                      ['Орой', d.totals.dinner],
                      ['Ор хоног', d.totals.bed_night],
                    ] as const
                  ).map(([l, v]) => (
                    <View key={l} style={styles.total}>
                      <ThemedText type="smallBold" style={styles.totalNum}>
                        {v}
                      </ThemedText>
                      <ThemedText type="small" themeColor="textSecondary">
                        {l}
                      </ThemedText>
                    </View>
                  ))}
                </View>
                <ThemedText type="small" themeColor="textSecondary">
                  Кодоор: {codes.length ? codes.map(([c, n]) => `${c} ${n}`).join(' · ') : '—'}
                </ThemedText>
              </Card>
            </>
          );
        }}
      </AsyncView>

      <Sheet
        visible={!!day && !busy} // бичих үед нууна: confirm (409) Sheet-ийн доор гардаг (A05-1)
        title={day ? `${dateLabel(day.date)} — өдрийн код` : ''}
        onClose={() => setDay(null)}
        footer={<Button variant="secondary" title="Болих" onPress={() => setDay(null)} />}>
        {day ? (
          <>
            <ThemedText type="small" themeColor="textSecondary">
              Одоо: {day.stay ? `${day.stay.code} · ${day.stay.source}${day.stay.room_no ? ` · өрөө ${day.stay.room_no}` : ''}` : 'хоосон'}
            </ThemedText>
            {!settings ? (
              <ThemedText type="small" themeColor="textSecondary">
                Кодууд ачаалж байна…
              </ThemedText>
            ) : null}
            <View style={styles.codeList}>
              {(settings?.stay_codes ?? []).map((c) => (
                <Chip key={c.code} label={`${c.code} — ${c.label}`} selected={day.stay?.code === c.code} disabled={busy} onPress={() => saveDay(c.code)} />
              ))}
              <Chip label="Хоосон (кемпт байгаагүй)" selected={!day.stay} disabled={busy || !day.stay} onPress={() => saveDay(null)} />
            </View>
            <ThemedText type="small" themeColor="textSecondary">
              Гараар зассан өдрийг автомат бөглөлт дарахгүй.
            </ThemedText>
          </>
        ) : null}
      </Sheet>

      <Sheet
        visible={!!editing && !busy}
        title="Ажилтны мэдээлэл засах"
        onClose={() => setEditing(null)}
        footer={
          <>
            <Button variant="secondary" title="Болих" onPress={() => setEditing(null)} />
            <Button title="Хадгалах" onPress={saveEdit} loading={busy} />
          </>
        }>
        {editing ? (
          <>
            <EmployeeFormFields form={editing.form} onChange={(form) => setEditing({ ...editing, form })} nameError={nameError} />
            <ThemedText type="small" themeColor="textSecondary">
              Төлөв
            </ThemedText>
            <View style={styles.actions}>
              <Chip label="Идэвхтэй" selected={editing.active} onPress={() => setEditing({ ...editing, active: true })} />
              <Chip label="Идэвхгүй (ажлаас гарсан)" selected={!editing.active} onPress={() => setEditing({ ...editing, active: false })} />
            </View>
          </>
        ) : null}
      </Sheet>

      <RoomMoveSheet
        employee={moving}
        seenAt={data.data?.stays.reduce<string | null>((m, x) => (m === null || x.updated_at > m ? x.updated_at : m), null)}
        onClose={() => setMoving(null)}
        onDone={() => {
          setMoving(null);
          data.reload();
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  info: { flexDirection: 'row', gap: Spacing.two },
  infoLabel: { width: 120 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  monthBar: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, marginBottom: Spacing.two },
  monthLabel: { flex: 1, textAlign: 'center', fontSize: 16 },
  center: { textAlign: 'center', padding: Spacing.two },
  totals: { flexDirection: 'row', justifyContent: 'space-between', gap: Spacing.two },
  total: { alignItems: 'center', flex: 1 },
  totalNum: { fontSize: 20, lineHeight: 26 },
  codeList: { gap: Spacing.two, alignItems: 'flex-start' },
});

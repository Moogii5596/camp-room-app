/**
 * Ээлж солих өдрийн самбар (PRD §6.2): Лхагвад нэг дэлгэцэнд — өнөөдөр ирэх, маргааш явах, сунгасны
 * шийдвэр (Сунгах / Буух), жолоочийн тоо, өрөөгүй (өрөө санал болгох), чөлөөлөгдөх өрөө.
 * GET /api/shift-day?date. Анхны огноо = өнөөдөр эсвэл дараагийн ээлж солих өдөр (хуваариас).
 */
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { api, useApi, useDevice, useOnline, useSettings } from '@/api';
import { DriversEditor } from '@/components/board/drivers-card';
import { EmployeeRow, Section } from '@/components/board/shift-day-parts';
import { SuggestSheet } from '@/components/board/suggest-sheet';
import { DateBar } from '@/components/date-bar';
import { overtimeSkippedWarning } from '@/components/admin/overtime-skipped';
import { AsyncView, useConfirm, useWrite } from '@/components/feedback';
import { addDays, dateLabel, employeeLabel, ubToday } from '@/components/format';
import { LEVEL_COLORS } from '@/components/occupancy';
import { Screen } from '@/components/screen';
import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Spacing } from '@/constants/theme';
import { nextChangeDay, weekday } from '@/domain/schedule';
import type { EmployeeDto, ShiftScheduleDto } from '@/domain/types/api';
import { useTheme } from '@/hooks/use-theme';

const WIDE = 900;

/** Өнөөдөр эсвэл дараагийн ээлж солих өдөр; хуваарьгүй бол өнөөдөр/дараагийн Лхагва. */
function defaultChangeDay(schedules: readonly ShiftScheduleDto[] | undefined): string {
  const today = ubToday();
  const fromSchedule = schedules?.length ? nextChangeDay(schedules, addDays(today, -1)) : null;
  return fromSchedule ?? addDays(today, (3 - weekday(today) + 7) % 7);
}

const openEmployee = (id: number) => router.push(`/employee/${id}` as Href);

export default function ShiftDayScreen() {
  const t = useTheme();
  const { width } = useWindowDimensions();
  const wide = width >= WIDE;
  const device = useDevice();
  const confirm = useConfirm();
  const { run } = useWrite();
  // Сунгалтын шийдвэр = импортын зам (зөвхөн онлайн, PRD §6 #14)
  const online = useOnline();
  const { settings } = useSettings();
  const [picked, setPicked] = useState<string | null>(null);
  const [deciding, setDeciding] = useState<number | null>(null);
  const [suggestFor, setSuggestFor] = useState<EmployeeDto | null>(null);

  // Хуваарь ачаалагдаагүй/алдаатай бол Лхагвагаар (тохиргоо ирэхэд хуваариар шинэчлэгдэнэ)
  const date = picked ?? defaultChangeDay(settings?.shift_schedule);
  const day = useApi('GET /api/shift-day', { query: { date } });
  const extendUntil = (settings?.shift_schedule.length ? nextChangeDay(settings.shift_schedule, date) : null) ?? addDays(date, 7);

  const decide = async (e: EmployeeDto, decision: 'extend' | 'leave') => {
    const name = employeeLabel(e);
    const ok = await confirm(
      decision === 'extend'
        ? {
            title: 'Сунгах уу?',
            message: `${name} — ${dateLabel(extendUntil)} хүртэл кемпт үлдэнэ (тэр өглөө D1).`,
            confirmText: 'Сунгах',
          }
        : {
            title: 'Буулгах уу?',
            message: `${name} — маргааш (${dateLabel(addDays(date, 1))}) өглөө явна (D1), хойших автомат өдрүүд хасагдана.`,
            confirmText: 'Буух',
            destructive: true,
          },
    );
    if (!ok) return;
    setDeciding(e.id);
    const res = await run(
      () =>
        api('POST /api/import/overtime-decisions', {
          body: {
            device,
            decisions: [decision === 'extend' ? { employee_id: e.id, decision, until: extendUntil } : { employee_id: e.id, decision }],
          },
        }),
      {
        success: decision === 'extend' ? `${name} сунгагдлаа` : `${name} буухаар бүртгэгдлээ`,
      },
    );
    setDeciding(null);
    const warning = res ? overtimeSkippedWarning(res) : null;
    // 400 биш: шийдвэр хадгалагдсан, гараар зассан өдрийг дараагүй — анхааруулна (A00 шийдвэр)
    if (warning) await confirm({ title: 'Гараар зассан өдөр өөрчлөгдөөгүй', message: warning, confirmText: 'Ойлголоо', cancelText: 'Хаах' });
    if (res) day.reload();
  };

  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

  return (
    <Screen title="Ээлж солих өдөр" subtitle={dateLabel(date)} right={<Button small variant="secondary" title="‹ Самбар" onPress={back} />} scroll>
      <DateBar value={date} onChange={setPicked} />
      <AsyncView
        state={day}
        isEmpty={(d) =>
          !d.arriving_today.length && !d.leaving_tomorrow.length && !d.extended.length && !d.unassigned.length && !d.freed_rooms.length && d.drivers.every((x) => x.count === 0)
        }
        empty={{
          title: 'Энэ өдөр ээлж солилт алга',
          hint: 'Өөр өдөр сонгох эсвэл ээлж солилцооны файл импортлоно уу.',
        }}
        loadingLabel="Ээлж солих өдрийн мэдээллийг ачаалж байна…">
        {(d) => (
          <>
            <View style={[styles.summary, { backgroundColor: t.background, borderColor: t.border }]} accessibilityLabel="Товч дүн">
              {(
                [
                  ['Ирэх', d.arriving_today.length],
                  ['Явах', d.leaving_tomorrow.length],
                  ['Сунгасан', d.extended.length],
                  ['Өрөөгүй', d.unassigned.length],
                  ['Жолооч', d.drivers.reduce((n, x) => n + x.count, 0)],
                ] as const
              ).map(([k, v]) => (
                <View key={k} style={styles.stat}>
                  <ThemedText type="smallBold" style={[styles.statValue, k === 'Өрөөгүй' && v > 0 && { color: t.danger }]}>
                    {v}
                  </ThemedText>
                  <ThemedText type="small" themeColor="textSecondary" numberOfLines={1} style={styles.statLabel}>
                    {k}
                  </ThemedText>
                </View>
              ))}
            </View>
            <View style={[styles.cols, wide && styles.colsWide]}>
              <View style={[styles.col, wide && styles.colWide]}>
                <Section
                  title="Өнөөдөр ирэх"
                  hint="R1/R2/R3 — ирсэн өдөр"
                  accent={LEVEL_COLORS['сул'].fg}
                  items={d.arriving_today}
                  empty="Өнөөдөр ирэх хүн алга."
                  renderItem={(e) => <EmployeeRow key={e.id} e={e} onPress={() => openEmployee(e.id)} />}
                />
                <Section
                  title="Маргааш явах"
                  hint={`${dateLabel(addDays(d.date, 1))} өглөө (D1/D2/D3)`}
                  accent={t.warning}
                  items={d.leaving_tomorrow}
                  empty="Маргааш явах хүн алга."
                  renderItem={(e) => <EmployeeRow key={e.id} e={e} onPress={() => openEmployee(e.id)} />}
                />
                <Section
                  title="Сунгасан — шийдвэр"
                  hint={`Сунгах = ${dateLabel(extendUntil)} хүртэл; Буух = маргааш явна`}
                  accent={LEVEL_COLORS['хэтэрсэн'].fg}
                  items={d.extended}
                  empty="Шийдвэр хүлээж буй сунгалт алга."
                  limit={20}
                  renderItem={(e) => (
                    <EmployeeRow
                      key={e.id}
                      e={e}
                      onPress={() => openEmployee(e.id)}
                      right={
                        <View style={styles.actions}>
                          <Button small variant="secondary" title="Сунгах" onPress={() => decide(e, 'extend')} disabled={deciding !== null || !online} loading={deciding === e.id} />
                          <Button small variant="danger" title="Буух" onPress={() => decide(e, 'leave')} disabled={deciding !== null || !online} />
                        </View>
                      }
                    />
                  )}
                />
              </View>
              <View style={[styles.col, wide && styles.colWide]}>
                <Section
                  title="Өрөөгүй"
                  hint="Өрөө оноогоогүй ажилтан — санал болгосон өрөөнөөс сонгоно"
                  accent={t.danger}
                  items={d.unassigned}
                  empty="Бүгд өрөөтэй."
                  limit={20}
                  renderItem={(e) => (
                    <EmployeeRow key={e.id} e={e} onPress={() => openEmployee(e.id)} right={<Button small title="Өрөө санал" onPress={() => setSuggestFor(e)} />} />
                  )}
                />
                <Section title="Жолооч" hint="Ирсэн өдөр R1, маргааш D1" accent={t.tint}>
                  <DriversEditor date={d.date} drivers={d.drivers} onSaved={day.reload} />
                </Section>
                <Section title="Чөлөөлөгдөх өрөө" hint="Маргааш явагсдын өрөө — сул ор" accent={t.success} items={d.freed_rooms} limit={9999} empty="Чөлөөлөгдөх өрөө алга.">
                  {d.freed_rooms.length ? (
                    <View style={styles.rooms}>
                      {d.freed_rooms.map((r) => {
                        const c = LEVEL_COLORS[r.free_beds > 0 ? 'сул' : 'хоосон'];
                        return (
                          <View key={r.room_no} style={[styles.room, { backgroundColor: c.bg }]} accessibilityLabel={`Өрөө ${r.room_no}: ${r.free_beds} сул ор`}>
                            <ThemedText type="smallBold" style={{ color: c.fg }}>
                              {r.room_no}
                            </ThemedText>
                            <ThemedText type="small" style={{ color: c.fg, fontSize: 12 }}>
                              {r.free_beds} сул
                            </ThemedText>
                          </View>
                        );
                      })}
                    </View>
                  ) : null}
                </Section>
              </View>
            </View>
          </>
        )}
      </AsyncView>
      <SuggestSheet employee={suggestFor} date={date} onClose={() => setSuggestFor(null)} onAssigned={day.reload} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  summary: { flexDirection: 'row', borderWidth: 1, borderRadius: 12, paddingVertical: Spacing.two },
  stat: { flex: 1, alignItems: 'center', minWidth: 0 },
  statValue: { fontSize: 18 },
  statLabel: { fontSize: 12, lineHeight: 16 },
  cols: { gap: Spacing.three },
  colsWide: { flexDirection: 'row', alignItems: 'flex-start' },
  col: { gap: Spacing.three },
  colWide: { flex: 1, minWidth: 0 },
  actions: { flexDirection: 'row', gap: Spacing.one + 2 },
  rooms: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  room: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: Spacing.one,
    paddingHorizontal: Spacing.two + 2,
    paddingVertical: Spacing.one + 2,
    borderRadius: 8,
  },
});

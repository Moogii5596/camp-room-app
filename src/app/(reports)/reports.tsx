/**
 * Тайлан (PRD §6 #13, §6.1, §6.2) — A07-2.
 * «Сарын хоол»: өдөр бүрийн өглөө/өдөр/орой/ор хоног + нийт. «Хураангуй»: өдөр бүрийн кодын/ээлжийн тоо.
 * «Excel»: сарын эсвэл хугацаагаар .xlsx (Ирц сар бүр · Өөрчлөлт · Хураангуй) — браузер бичнэ.
 * GET /api/reports/summary · /attendance · /changes.
 */
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { errorMessage, useApi, useSettings } from '@/api';
import { AsyncView, ErrorState, LoadingState, useToast } from '@/components/feedback';
import { ubToday } from '@/components/format';
import { downloadReport, type ReportPeriod } from '@/components/reports/download';
import { MonthBar } from '@/components/reports/month-bar';
import { MealTable, MealTotals, SummaryTable } from '@/components/reports/tables';
import { Screen } from '@/components/screen';
import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Chip } from '@/components/ui/chip';
import { TextField } from '@/components/ui/text-field';
import { Spacing } from '@/constants/theme';
import { monthsInRange } from '@/domain/report/period';
import { isIsoDate, monthRange } from '@/domain/schedule';
import type { SettingsResponse } from '@/domain/types/api';

type Tab = 'meals' | 'summary' | 'excel';
const TABS: [Tab, string][] = [
  ['meals', 'Сарын хоол'],
  ['summary', 'Хураангуй'],
  ['excel', 'Excel татах'],
];
/** Хугацаагаар тайлангийн дээд урт (сар бүр нэг хүсэлт) */
const MAX_RANGE_MONTHS = 12;

export default function ReportsScreen() {
  const [tab, setTab] = useState<Tab>('meals');
  const [month, setMonth] = useState(() => ubToday().slice(0, 7));
  const { settings, error: settingsError, reload: reloadSettings } = useSettings();

  return (
    <Screen title="Тайлан" subtitle="Хоол, ор хоног, Excel" scroll>
      <ScrollView horizontal style={styles.chips} contentContainerStyle={styles.chipRow} showsHorizontalScrollIndicator={false}>
        {TABS.map(([k, label]) => (
          <Chip key={k} label={label} selected={tab === k} onPress={() => setTab(k)} />
        ))}
      </ScrollView>
      {tab !== 'excel' ? <MonthBar value={month} onChange={setMonth} /> : null}
      {!settings ? (
        settingsError ? <ErrorState message={settingsError} onRetry={reloadSettings} /> : <LoadingState />
      ) : tab === 'excel' ? (
        <ExcelPanel settings={settings} initialMonth={month} />
      ) : (
        <MonthReport month={month} tab={tab} settings={settings} />
      )}
    </Screen>
  );
}

function MonthReport({ month, tab, settings }: { month: string; tab: 'meals' | 'summary'; settings: SettingsResponse }) {
  const state = useApi('GET /api/reports/summary', { query: monthRange(month) });
  return (
    <AsyncView
      state={state}
      loadingLabel="Тайлан ачаалж байна…"
      isEmpty={(d) => d.days.every((x) => x.bed_nights + x.breakfast + x.lunch + x.dinner === 0 && Object.keys(x.code_counts).length === 0)}
      empty={{ title: 'Энэ сард бүртгэл алга', hint: 'Ирцийн Excel импортлосон эсвэл самбараас бүртгэсэн сарыг сонгоно уу.' }}>
      {(d) =>
        tab === 'meals' ? (
          <View style={styles.gap}>
            <MealTotals totals={d.totals} />
            <MealTable days={d.days} />
          </View>
        ) : (
          <SummaryTable days={d.days} stayCodes={settings.stay_codes} shiftOrder={settings.shift_codes.map((s) => s.code)} />
        )
      }
    </AsyncView>
  );
}

function ExcelPanel({ settings, initialMonth }: { settings: SettingsResponse; initialMonth: string }) {
  const toast = useToast();
  const [month, setMonth] = useState(initialMonth);
  // Анхны хугацаа = сонгосон сар (өнгөрсөн бол бүтэн сар, энэ сар бол өнөөдрийг хүртэл)
  const [from, setFrom] = useState(() => monthRange(initialMonth).from);
  const [to, setTo] = useState(() => {
    const end = monthRange(initialMonth).to;
    const today = ubToday();
    return today >= monthRange(initialMonth).from && today < end ? today : end;
  });
  const [busy, setBusy] = useState<'month' | 'range' | null>(null);

  const rangeError =
    !isIsoDate(from) || !isIsoDate(to)
      ? 'Огноог ЖЖЖЖ-СС-ӨӨ хэлбэрээр оруулна уу.'
      : to < from
        ? 'Дуусах огноо эхлэхээс өмнө байна.'
        : monthsInRange(from, to).length > MAX_RANGE_MONTHS
          ? `Хугацаа ${MAX_RANGE_MONTHS} сараас ихгүй байна.`
          : null;

  const run = async (kind: 'month' | 'range', period: ReportPeriod) => {
    setBusy(kind);
    try {
      const name = await downloadReport(period, settings);
      toast.success(`Татлаа: ${name}`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <View style={styles.gap}>
      <Card style={styles.gap}>
        <ThemedText type="smallBold">Сарын тайлан</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          Ирц · Өөрчлөлт · Хураангуй — эх Excel-ийн бүтэцтэй.
        </ThemedText>
        <MonthBar value={month} onChange={setMonth} />
        <Button title="Сарын Excel татах" loading={busy === 'month'} disabled={busy !== null} onPress={() => run('month', { kind: 'month', month })} />
      </Card>
      <Card style={styles.gap}>
        <ThemedText type="smallBold">Хугацаагаар</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          Сар бүр тусдаа «Ирц» хуудас (зөвхөн сонгосон өдрүүд); Өөрчлөлт, Хураангуй нь бүх хугацаагаар.
        </ThemedText>
        <View style={styles.range}>
          <View style={styles.rangeField}>
            <TextField label="Эхлэх" value={from} onChangeText={setFrom} placeholder="2026-11-01" autoCapitalize="none" accessibilityLabel="Эхлэх огноо" />
          </View>
          <View style={styles.rangeField}>
            <TextField label="Дуусах" value={to} onChangeText={setTo} placeholder="2026-11-30" autoCapitalize="none" accessibilityLabel="Дуусах огноо" />
          </View>
        </View>
        {rangeError ? (
          <ThemedText type="small" themeColor="danger">
            {rangeError}
          </ThemedText>
        ) : null}
        <Button
          title="Хугацааны Excel татах"
          loading={busy === 'range'}
          disabled={busy !== null || rangeError !== null}
          onPress={() => run('range', { kind: 'range', from, to })}
        />
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  chips: { flexGrow: 0, flexShrink: 0 },
  chipRow: { gap: Spacing.two },
  gap: { gap: Spacing.three },
  range: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  rangeField: { flexGrow: 1, flexBasis: 150 },
});

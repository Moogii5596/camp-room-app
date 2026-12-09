/** Тайлангийн хүснэгтүүд: сарын хоол (өдөр бүр) ба хураангуй (код/ээлжийн тоо). */
import { ScrollView, StyleSheet, View } from 'react-native';

import { dateLabel } from '@/components/format';
import { ThemedText } from '@/components/themed-text';
import { Card } from '@/components/ui/card';
import { Spacing } from '@/constants/theme';
import { orderCodes } from '@/domain/report/codes';
import type { StayCodeDto, SummaryReportResponse } from '@/domain/types/api';
import { useTheme } from '@/hooks/use-theme';

type Day = SummaryReportResponse['days'][number];

const DATE_W = 112;
const NUM_W = 56;

function Row({ cells, header, widths }: { cells: (string | number)[]; header?: boolean; widths: number[] }) {
  const t = useTheme();
  return (
    <View style={[styles.row, { borderColor: t.border }, header && { backgroundColor: t.backgroundElement }]}>
      {cells.map((c, i) => (
        <ThemedText
          key={i}
          type={header || i === 0 ? 'smallBold' : 'small'}
          numberOfLines={header ? 2 : 1}
          style={[styles.cell, { width: widths[i], textAlign: i === 0 ? 'left' : 'right' }]}>
          {c === 0 && !header ? '–' : String(c)}
        </ThemedText>
      ))}
    </View>
  );
}

export function MealTotals({ totals }: { totals: SummaryReportResponse['totals'] }) {
  const items: [string, number][] = [
    ['Өглөө', totals.breakfast],
    ['Өдөр', totals.lunch],
    ['Орой', totals.dinner],
    ['Ор хоног', totals.bed_nights],
  ];
  return (
    <View style={styles.totals}>
      {items.map(([label, n]) => (
        <Card key={label} style={styles.totalCard} accessibilityLabel={`${label}: ${n}`}>
          <ThemedText type="small" themeColor="textSecondary">
            {label}
          </ThemedText>
          <ThemedText type="subtitle">{n.toLocaleString('en-US')}</ThemedText>
        </Card>
      ))}
    </View>
  );
}

export function MealTable({ days }: { days: Day[] }) {
  const widths = [DATE_W, NUM_W, NUM_W, NUM_W, NUM_W + 18];
  return (
    <ScrollView horizontal style={styles.hscroll} contentContainerStyle={styles.table}>
      <View>
        <Row header widths={widths} cells={['Огноо', 'Өглөө', 'Өдөр', 'Орой', 'Ор хоног']} />
        {days.map((d) => (
          <Row key={d.date} widths={widths} cells={[dateLabel(d.date), d.breakfast, d.lunch, d.dinner, d.bed_nights]} />
        ))}
      </View>
    </ScrollView>
  );
}

export function SummaryTable({ days, stayCodes, shiftOrder }: { days: Day[]; stayCodes: readonly StayCodeDto[]; shiftOrder: readonly string[] }) {
  const seenCodes = new Set(days.flatMap((d) => Object.keys(d.code_counts)));
  const codes = orderCodes(stayCodes, seenCodes)
    .map((c) => c.code)
    .filter((c) => seenCodes.has(c));
  const seenShifts = new Set(days.flatMap((d) => Object.keys(d.shift_counts)));
  const shifts = [...shiftOrder.filter((s) => seenShifts.has(s)), ...[...seenShifts].filter((s) => !shiftOrder.includes(s)).sort()];
  const widths = [DATE_W, ...codes.map(() => NUM_W - 12), ...shifts.map(() => NUM_W - 12)];
  return (
    <View style={{ gap: Spacing.two }}>
      <ThemedText type="small" themeColor="textSecondary">
        Өдөр бүрийн кодын тоо{shifts.length ? ', дараа нь ээлж тус бүрийн хүн' : ''}.
      </ThemedText>
      <ScrollView horizontal style={styles.hscroll} contentContainerStyle={styles.table}>
        <View>
          <Row header widths={widths} cells={['Огноо', ...codes, ...shifts.map((s) => `Ээлж ${s}`)]} />
          {days.map((d) => (
            <Row
              key={d.date}
              widths={widths}
              cells={[dateLabel(d.date), ...codes.map((c) => d.code_counts[c] ?? 0), ...shifts.map((s) => d.shift_counts[s] ?? 0)]}
            />
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  totals: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  totalCard: { flexGrow: 1, flexBasis: 140, gap: 2 },
  hscroll: { flexGrow: 0 },
  table: { paddingBottom: Spacing.one },
  row: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 6 },
  cell: { paddingHorizontal: 6 },
});

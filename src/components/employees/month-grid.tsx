/**
 * Ажилтны сарын харагдац (PRD §6 #8): 7 баганатай хуанли, өдөр бүрт код. Гараар зассан өдөр — цэг,
 * төлөвлөсөн (ирээдүйн) өдөр — бүдэг. Өдөр дээр дарж кодыг засна.
 */
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { eachDay, monthRange, weekday } from '@/domain/schedule';
import type { StayDto } from '@/domain/types/api';
import { useTheme } from '@/hooks/use-theme';

const HEAD = ['Да', 'Мя', 'Лх', 'Пү', 'Ба', 'Бя', 'Ня'];

export function MonthGrid({ month, stays, today, onPressDay }: { month: string; stays: StayDto[]; today: string; onPressDay: (date: string, stay?: StayDto) => void }) {
  const t = useTheme();
  const { from, to } = monthRange(month);
  const days = eachDay(from, to);
  const byDate = new Map(stays.map((s) => [s.date, s]));
  const lead = (weekday(from) + 6) % 7; // Даваа эхэлнэ
  const cells: Array<string | null> = [...Array(lead).fill(null), ...days];
  while (cells.length % 7) cells.push(null);

  const tone = (code?: string) => {
    if (!code) return { bg: 'transparent', fg: t.textSecondary };
    if (code.startsWith('D')) return { bg: t.warning + '33', fg: t.text };
    if (code.startsWith('R')) return { bg: t.tint + '26', fg: t.text };
    return { bg: t.backgroundSelected, fg: t.text };
  };

  return (
    <View style={[styles.grid, { borderColor: t.border }]}>
      {HEAD.map((h) => (
        <View key={h} style={styles.cell}>
          <ThemedText type="small" themeColor="textSecondary" style={styles.head}>
            {h}
          </ThemedText>
        </View>
      ))}
      {cells.map((d, i) => {
        if (!d) return <View key={`x${i}`} style={styles.cell} />;
        const s = byDate.get(d);
        const c = tone(s?.code);
        return (
          <View key={d} style={styles.cell}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${d}: ${s?.code ?? 'хоосон'}`}
              onPress={() => onPressDay(d, s)}
              style={({ pressed }) => [
                styles.day,
                { backgroundColor: c.bg, borderColor: d === today ? t.tint : t.border, borderWidth: d === today ? 2 : StyleSheet.hairlineWidth },
                s?.planned && { opacity: 0.6 },
                pressed && { opacity: 0.5 },
              ]}>
              <ThemedText type="small" themeColor="textSecondary" style={styles.num}>
                {Number(d.slice(8))}
              </ThemedText>
              <ThemedText type="smallBold" style={[styles.code, { color: c.fg }]} numberOfLines={1}>
                {s?.code ?? '·'}
              </ThemedText>
              {s?.source === 'гараар' ? <View style={[styles.dot, { backgroundColor: t.tint }]} /> : null}
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: `${100 / 7}%`, padding: 2 },
  head: { textAlign: 'center', fontSize: 12 },
  day: { height: 50, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  num: { fontSize: 11, lineHeight: 14 },
  code: { fontSize: 14, lineHeight: 18 },
  dot: { position: 'absolute', top: 4, right: 4, width: 6, height: 6, borderRadius: 3 },
});

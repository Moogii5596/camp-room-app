/**
 * Дүүргэлтийн өнгөт тайлбар (PRD §6.2): Хоосон / Сул / Дүүрсэн / Хэтэрсэн / Засвартай + тоо.
 * Дарвал тухайн төлөвөөр шүүнэ (дахин дарвал болино).
 */
import { Pressable, StyleSheet, View } from 'react-native';

import { LEVEL_COLORS } from '@/components/occupancy';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import type { RoomOccupancyDto } from '@/domain/types/api';
import { useTheme } from '@/hooks/use-theme';

export type LegendKey = keyof typeof LEVEL_COLORS;
export const LEGEND_ORDER: LegendKey[] = ['хоосон', 'сул', 'дүүрсэн', 'хэтэрсэн', 'засвартай'];

/** Өрөөний харуулах төлөв (хүнгүй «сул» = «хоосон»). */
export function legendKey(r: Pick<RoomOccupancyDto, 'level' | 'occupied'>): LegendKey {
  return r.level === 'сул' && r.occupied === 0 ? 'хоосон' : r.level;
}

export function countLevels(rooms: RoomOccupancyDto[]): Record<LegendKey, number> {
  const c: Record<LegendKey, number> = {
    хоосон: 0,
    сул: 0,
    дүүрсэн: 0,
    хэтэрсэн: 0,
    засвартай: 0,
  };
  for (const r of rooms) c[legendKey(r)]++;
  return c;
}

export function LevelLegend({
  counts,
  value,
  onChange,
  extra,
}: {
  counts: Record<LegendKey, number>;
  value: LegendKey | '';
  onChange: (k: LegendKey | '') => void;
  /** Мөрийн төгсгөлд (жнь «Нягт» товч) */
  extra?: React.ReactNode;
}) {
  const t = useTheme();
  return (
    <View style={styles.row}>
      {LEGEND_ORDER.map((k) => {
        const s = LEVEL_COLORS[k];
        const selected = value === k;
        return (
          <Pressable
            key={k}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            accessibilityLabel={`${s.label}: ${counts[k]} өрөө`}
            onPress={() => onChange(selected ? '' : k)}
            style={({ pressed }) => [
              styles.item,
              {
                backgroundColor: s.bg,
                borderColor: selected ? s.fg : 'transparent',
              },
              value && !selected && { opacity: 0.45 },
              pressed && { opacity: 0.7 },
            ]}>
            <View style={[styles.dot, { backgroundColor: s.fg }]} />
            <ThemedText type="small" style={{ color: s.fg }}>
              {s.label}
            </ThemedText>
            <ThemedText type="smallBold" style={{ color: s.fg }}>
              {counts[k]}
            </ThemedText>
          </Pressable>
        );
      })}
      {value ? (
        <Pressable accessibilityRole="button" onPress={() => onChange('')} style={styles.clear}>
          <ThemedText type="small" style={{ color: t.tint }}>
            Бүгд
          </ThemedText>
        </Pressable>
      ) : null}
      {extra}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.one + 2,
    alignItems: 'center',
  },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one + 2,
    paddingHorizontal: Spacing.two,
    minHeight: 30,
    borderRadius: 8,
    borderWidth: 1.5,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  clear: {
    paddingHorizontal: Spacing.two,
    minHeight: 30,
    justifyContent: 'center',
  },
});

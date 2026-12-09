/** Өдрийн хоол, ор хоног, ор дүүргэлтийн нийт (PRD §6 #2). */
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import type { ListRoomsResponse } from '@/domain/types/api';
import { useTheme } from '@/hooks/use-theme';

export function TotalsBar({ totals }: { totals: ListRoomsResponse['totals'] }) {
  const t = useTheme();
  const items: Array<[string, string]> = [
    ['Өглөө', String(totals.breakfast)],
    ['Өдөр', String(totals.lunch)],
    ['Орой', String(totals.dinner)],
    ['Ор хоног', String(totals.bed_night)],
    ['Хүн / ор', `${totals.occupied}/${totals.capacity}`],
  ];
  return (
    <View style={[styles.row, { backgroundColor: t.background, borderColor: t.border }]} accessibilityLabel="Өдрийн нийт">
      {items.map(([k, v]) => (
        <View key={k} style={styles.cell}>
          <ThemedText type="smallBold" style={styles.value}>
            {v}
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary" numberOfLines={1} style={styles.label}>
            {k}
          </ThemedText>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: Spacing.two,
  },
  cell: { flex: 1, alignItems: 'center', minWidth: 0 },
  value: { fontSize: 16 },
  label: { fontSize: 12, lineHeight: 16 },
});

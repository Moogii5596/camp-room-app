/** Сар сонгогч: ‹ 2026 оны 11-р сар › */
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Spacing } from '@/constants/theme';

export function shiftMonth(month: string, n: number): string {
  let [y, m] = month.split('-').map(Number);
  m += n;
  while (m < 1) (m += 12), y--;
  while (m > 12) (m -= 12), y++;
  return `${y}-${String(m).padStart(2, '0')}`;
}

export function MonthBar({ value, onChange }: { value: string; onChange: (m: string) => void }) {
  return (
    <View style={styles.row}>
      <Button small variant="secondary" title="‹" accessibilityLabel="Өмнөх сар" onPress={() => onChange(shiftMonth(value, -1))} />
      <ThemedText type="smallBold" style={styles.label}>
        {value.slice(0, 4)} оны {Number(value.slice(5, 7))}-р сар
      </ThemedText>
      <Button small variant="secondary" title="›" accessibilityLabel="Дараах сар" onPress={() => onChange(shiftMonth(value, 1))} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  label: { minWidth: 150, textAlign: 'center' },
});

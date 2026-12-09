/** Ажилтны мөр (жагсаалт, туслан гүйцэтгэгч, өрөөгүй): ID/нэр, албан тушаал, ээлж, өрөө; сонгох горимд чагт. */
import { Pressable, StyleSheet, View } from 'react-native';

import { employeeLabel } from '@/components/format';
import { ThemedText } from '@/components/themed-text';
import { Card } from '@/components/ui/card';
import type { EmployeeDto } from '@/domain/types/api';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

export function Checkbox({ checked }: { checked: boolean }) {
  const t = useTheme();
  return (
    <View style={[styles.box, { borderColor: checked ? t.tint : t.border, backgroundColor: checked ? t.tint : 'transparent' }]}>
      {checked ? <ThemedText style={styles.tick}>✓</ThemedText> : null}
    </View>
  );
}

/** Дутуу төлөвийн тэмдэг (PRD §2.4): ID-гүй, ээлжгүй, өрөөгүй. */
export function missingFlags(e: EmployeeDto): string[] {
  const out: string[] = [];
  if (!e.emp_code) out.push('ID-гүй');
  if (!e.shift_code) out.push('Ээлжгүй');
  if (!e.job_position) out.push('Албан тушаалгүй');
  return out;
}

export function EmployeeRow({
  employee: e,
  onPress,
  selectable,
  selected,
  right,
}: {
  employee: EmployeeDto;
  onPress?: () => void;
  selectable?: boolean;
  selected?: boolean;
  right?: React.ReactNode;
}) {
  const flags = missingFlags(e).filter((f) => f !== 'Албан тушаалгүй');
  const main = (
    <>
      {selectable ? <Checkbox checked={!!selected} /> : null}
      <View style={styles.main}>
        <ThemedText type="smallBold" numberOfLines={1}>
          {employeeLabel(e)}
        </ThemedText>
        <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
          {e.job_position ?? 'Албан тушаалгүй'} · Ээлж {e.shift_code ?? '—'}
          {e.active ? '' : ' · Идэвхгүй'}
        </ThemedText>
        {flags.length ? (
          <ThemedText type="small" themeColor="warning" numberOfLines={1}>
            {flags.join(' · ')}
          </ThemedText>
        ) : null}
      </View>
    </>
  );
  const roomText = (
    <ThemedText type="smallBold" themeColor={e.current_room_no ? 'tint' : 'warning'}>
      {e.current_room_no ? `Өрөө ${e.current_room_no}` : 'Өрөөгүй'}
    </ThemedText>
  );
  // `right` дотор товч байж болно → бүтэн картыг товч болгохгүй (вэбд <button> дотор <button> ✖)
  if (right) {
    return (
      <Card>
        <View style={styles.row}>
          {onPress ? (
            <Pressable accessibilityRole="button" accessibilityLabel={employeeLabel(e)} onPress={onPress} style={({ pressed }) => [styles.row, styles.main, pressed && { opacity: 0.6 }]}>
              {main}
            </Pressable>
          ) : (
            <View style={[styles.row, styles.main]}>{main}</View>
          )}
          {right}
        </View>
      </Card>
    );
  }
  return (
    <Card onPress={onPress} accessibilityLabel={employeeLabel(e)}>
      <View style={styles.row}>
        {main}
        {roomText}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  main: { flex: 1, minWidth: 0 },
  box: { width: 24, height: 24, borderRadius: 6, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  tick: { color: '#FFFFFF', fontSize: 14, lineHeight: 18, fontWeight: 700 },
});

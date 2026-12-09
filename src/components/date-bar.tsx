/**
 * Огноо сонгогч: ‹ өмнөх · огноо · дараах ›, «Өнөөдөр». Огноог гараар (YYYY-MM-DD) засаж болно.
 */
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

import { addDays, dateLabel, isIsoDateString, ubToday } from './format';

export function DateBar({ value, onChange }: { value: string; onChange: (d: string) => void }) {
  const t = useTheme();
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const today = ubToday();
  const commit = () => (isIsoDateString(text) ? onChange(text) : setText(value));

  const Arrow = ({ dir }: { dir: -1 | 1 }) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={dir < 0 ? 'Өмнөх өдөр' : 'Дараах өдөр'}
      onPress={() => onChange(addDays(value, dir))}
      style={({ pressed }) => [styles.arrow, { borderColor: t.border, backgroundColor: t.backgroundElement }, pressed && { opacity: 0.7 }]}>
      <ThemedText type="smallBold">{dir < 0 ? '‹' : '›'}</ThemedText>
    </Pressable>
  );

  return (
    <View style={styles.row}>
      <Arrow dir={-1} />
      <View style={styles.mid}>
        <TextInput
          value={text}
          onChangeText={setText}
          onBlur={commit}
          onSubmitEditing={commit}
          accessibilityLabel="Огноо (ЖЖЖЖ-СС-ӨӨ)"
          style={[styles.input, { color: t.text, borderColor: t.border }]}
          inputMode="numeric"
          maxLength={10}
        />
        <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
          {dateLabel(value)}
        </ThemedText>
      </View>
      <Arrow dir={1} />
      {value !== today ? (
        <Pressable accessibilityRole="button" onPress={() => onChange(today)} style={styles.today}>
          <ThemedText type="small" themeColor="tint">
            Өнөөдөр
          </ThemedText>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  arrow: { width: 40, height: 40, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  mid: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, flexShrink: 1 },
  input: { width: 112, height: 40, borderWidth: 1, borderRadius: 10, paddingHorizontal: Spacing.two, fontSize: 15 },
  today: { paddingHorizontal: Spacing.one, minHeight: 40, justifyContent: 'center' },
});

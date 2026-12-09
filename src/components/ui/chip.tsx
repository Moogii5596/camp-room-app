import { Pressable, StyleSheet } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/** Сонгох чип (ээлж, блок шүүлт г.м.). */
export function Chip({ label, selected, onPress, disabled }: { label: string; selected?: boolean; onPress?: () => void; disabled?: boolean }) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        { backgroundColor: selected ? t.tint : t.backgroundElement, borderColor: selected ? t.tint : t.border },
        pressed && { opacity: 0.8 },
        disabled && { opacity: 0.4 },
      ]}>
      <ThemedText type="small" style={{ color: selected ? '#FFFFFF' : t.text }}>
        {label}
      </ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: { paddingHorizontal: Spacing.three - 4, minHeight: 34, justifyContent: 'center', borderRadius: 17, borderWidth: 1 },
});

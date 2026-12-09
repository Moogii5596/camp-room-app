import { ActivityIndicator, Pressable, StyleSheet, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';

export interface ButtonProps extends Omit<PressableProps, 'style' | 'children'> {
  title: string;
  variant?: ButtonVariant;
  loading?: boolean;
  small?: boolean;
  style?: StyleProp<ViewStyle>;
}

/** Нийтлэг товч (вэб + native). */
export function Button({ title, variant = 'primary', loading, small, disabled, style, ...rest }: ButtonProps) {
  const t = useTheme();
  const bg = { primary: t.tint, secondary: t.backgroundElement, danger: t.danger, ghost: 'transparent' }[variant];
  const fg = variant === 'primary' || variant === 'danger' ? '#FFFFFF' : variant === 'ghost' ? t.tint : t.text;
  const off = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      disabled={off}
      style={({ pressed }) => [
        styles.base,
        small && styles.small,
        { backgroundColor: bg, borderColor: variant === 'secondary' ? t.border : bg },
        (pressed || off) && { opacity: off ? 0.5 : 0.8 },
        style,
      ]}
      {...rest}>
      {loading ? <ActivityIndicator size="small" color={fg} /> : null}
      <ThemedText type={small ? 'small' : 'smallBold'} style={{ color: fg }}>
        {title}
      </ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: 44,
    paddingHorizontal: Spacing.three,
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
  },
  small: { minHeight: 34, paddingHorizontal: Spacing.two + 2 },
});

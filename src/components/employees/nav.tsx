/**
 * Ажилтны хэсгийн навигаци: буцах товч, дээд сегмент (Бүгд · Өрөөгүй · Туслан · Ирсэн/явсан),
 * дэлгэц хооронд сонголт дамжуулах (`?ids=1,2,3&dir=in`).
 */
import { router, usePathname } from 'expo-router';
import { Pressable, ScrollView, StyleSheet } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Chip } from '@/components/ui/chip';
import { Spacing } from '@/constants/theme';

export type MoveDir = 'in' | 'out';

/** Хөдөлгөөний дэлгэц рүү (ажилтнууд + чиглэл). */
export function goMovements(ids: number[], dir: MoveDir, date?: string) {
  router.push({ pathname: '/movements', params: { ids: ids.join(','), dir, ...(date ? { date } : {}) } });
}

export function goEmployee(id: number) {
  router.push({ pathname: '/employee/[id]', params: { id: String(id) } });
}

/** `?ids=1,2,3` → [1,2,3] */
export function parseIds(v: string | string[] | undefined): number[] {
  const s = Array.isArray(v) ? v.join(',') : (v ?? '');
  return [...new Set(s.split(',').map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n > 0))];
}

/** «‹ Буцах» — түүх байхгүй бол (шууд холбоосоор орсон) ажилтны жагсаалт руу. */
export function BackButton({ label = 'Буцах' }: { label?: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => (router.canGoBack() ? router.back() : router.replace('/employees'))}
      style={({ pressed }) => [styles.back, pressed && { opacity: 0.6 }]}>
      <ThemedText type="smallBold" themeColor="tint">
        ‹ {label}
      </ThemedText>
    </Pressable>
  );
}

const SEGMENTS = [
  { path: '/employees', label: 'Бүгд' },
  { path: '/unassigned', label: 'Өрөөгүй' },
  { path: '/contractors', label: 'Туслан' },
  { path: '/movements', label: 'Ирсэн / явсан' },
] as const;

export function EmployeeSegments() {
  const path = usePathname();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.segScroll} contentContainerStyle={styles.seg}>
      {SEGMENTS.map((s) => (
        <Chip key={s.path} label={s.label} selected={path === s.path} onPress={() => path !== s.path && router.replace(s.path)} />
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  back: { minHeight: 40, justifyContent: 'center', paddingHorizontal: Spacing.one },
  segScroll: { flexGrow: 0 },
  seg: { gap: Spacing.two },
});

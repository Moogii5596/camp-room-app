/**
 * Ээлж солих өдрийн самбарын (PRD §6.2) хэсгүүд: Section (гарчиг + тоо + «бүгдийг харах»), EmployeeRow.
 */
import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { employeeLabel } from '@/components/format';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import type { EmployeeDto } from '@/domain/types/api';
import { useTheme } from '@/hooks/use-theme';

export function Section<T>({
  title,
  hint,
  items,
  empty,
  limit = 8,
  accent,
  right,
  renderItem,
  children,
}: {
  title: string;
  hint?: string;
  items?: T[];
  empty?: string;
  /** Анх харуулах мөрийн тоо; үлдсэнийг «Бүгдийг харах» */
  limit?: number;
  accent?: string;
  right?: ReactNode;
  renderItem?: (item: T) => ReactNode;
  children?: ReactNode;
}) {
  const t = useTheme();
  const [all, setAll] = useState(false);
  const shown = items ? (all ? items : items.slice(0, limit)) : [];
  return (
    <View
      style={[
        styles.section,
        {
          backgroundColor: t.background,
          borderColor: t.border,
          borderTopColor: accent ?? t.border,
        },
      ]}>
      <View style={styles.head}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <ThemedText type="smallBold" style={styles.title}>
            {title}
            {items ? <ThemedText type="smallBold" themeColor="textSecondary">{`  ${items.length}`}</ThemedText> : null}
          </ThemedText>
          {hint ? (
            <ThemedText type="small" themeColor="textSecondary" style={styles.hint}>
              {hint}
            </ThemedText>
          ) : null}
        </View>
        {right}
      </View>
      {children}
      {items && items.length === 0 ? (
        <ThemedText type="small" themeColor="textSecondary">
          {empty ?? 'Алга'}
        </ThemedText>
      ) : null}
      {renderItem ? shown.map((it) => renderItem(it)) : null}
      {items && items.length > limit ? (
        <Pressable accessibilityRole="button" onPress={() => setAll((v) => !v)} style={styles.more}>
          <ThemedText type="small" themeColor="tint">
            {all ? 'Хураах' : `Бүгдийг харах (${items.length})`}
          </ThemedText>
        </Pressable>
      ) : null}
    </View>
  );
}

export function EmployeeRow({ e, sub, right, onPress }: { e: EmployeeDto; sub?: string; right?: ReactNode; onPress?: () => void }) {
  const t = useTheme();
  const body = (
    <>
      <View style={{ flex: 1, minWidth: 0 }}>
        <ThemedText type="small" numberOfLines={1} style={styles.name}>
          {employeeLabel(e)}
        </ThemedText>
        <ThemedText type="small" themeColor="textSecondary" numberOfLines={1} style={styles.sub}>
          {sub ?? [`Ээлж ${e.shift_code ?? '—'}`, e.current_room_no ? `Өрөө ${e.current_room_no}` : 'Өрөөгүй', e.job_position].filter(Boolean).join(' · ')}
        </ThemedText>
      </View>
      {right}
    </>
  );
  const style = [styles.row, { borderColor: t.border }];
  if (!onPress) return <View style={style}>{body}</View>;
  return (
    <Pressable accessibilityRole="link" onPress={onPress} style={({ pressed }) => [style, pressed && { opacity: 0.7 }]}>
      {body}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  section: {
    borderWidth: 1,
    borderTopWidth: 4,
    borderRadius: 12,
    padding: Spacing.three - 4,
    gap: Spacing.two,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  title: { fontSize: 16 },
  hint: { fontSize: 12, lineHeight: 16 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: Spacing.two,
    minHeight: 44,
  },
  name: { fontWeight: '600' },
  sub: { fontSize: 12, lineHeight: 16 },
  more: { alignSelf: 'flex-start', minHeight: 32, justifyContent: 'center' },
});

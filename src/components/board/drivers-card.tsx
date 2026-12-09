/**
 * Жолоочийн тоо (PRD §2.9): төрөл бүрийн (УБ 912, Баянхонгор 913) тоо; засвал POST /api/import/drivers
 * (ирсэн өдөр R1, маргааш D1).
 */
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { api, useDevice, useOnline } from '@/api';
import { useWrite } from '@/components/feedback';
import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Spacing } from '@/constants/theme';
import type { ShiftDayResponse } from '@/domain/types/api';
import { useTheme } from '@/hooks/use-theme';

export function DriversEditor({ date, drivers, onSaved }: { date: string; drivers: ShiftDayResponse['drivers']; onSaved: () => void }) {
  const t = useTheme();
  const device = useDevice();
  const { run, busy } = useWrite();
  // Импорт (жолоочийн тоо) = зөвхөн онлайн (PRD §6 #14) — офлайнд товч идэвхгүй
  const online = useOnline();
  const [editing, setEditing] = useState(false);
  const initial = () => Object.fromEntries(drivers.map((d) => [d.driver_type.id, d.count])) as Record<number, number>;
  const [counts, setCounts] = useState<Record<number, number>>(initial);
  const key = JSON.stringify(drivers.map((d) => [d.driver_type.id, d.count]));
  useEffect(() => {
    setCounts(initial());
    setEditing(false);
    // drivers өөрчлөгдөхөд (дахин ачаалсан) л шинэчилнэ
  }, [key, date]);

  const changed = drivers.some((d) => (counts[d.driver_type.id] ?? 0) !== d.count);
  const save = async () => {
    const res = await run(
      () =>
        api('POST /api/import/drivers', {
          body: {
            device,
            date,
            counts: drivers.map((d) => ({
              driver_type_id: d.driver_type.id,
              count: counts[d.driver_type.id] ?? 0,
            })),
          },
        }),
      { success: 'Жолоочийн тоо хадгалагдлаа' },
    );
    if (res) {
      setEditing(false);
      onSaved();
    }
  };

  if (drivers.length === 0)
    return (
      <ThemedText type="small" themeColor="textSecondary">
        Жолоочийн төрөл тохируулаагүй.
      </ThemedText>
    );

  return (
    <View style={styles.wrap}>
      {drivers.map((d) => {
        const n = counts[d.driver_type.id] ?? 0;
        const set = (v: number) =>
          setCounts((c) => ({
            ...c,
            [d.driver_type.id]: Math.max(0, Math.min(30, v)),
          }));
        return (
          <View key={d.driver_type.id} style={[styles.row, { borderColor: t.border }]}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <ThemedText type="small" numberOfLines={1} style={{ fontWeight: '600' }}>
                {d.driver_type.label}
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary" style={styles.sub}>
                Өрөө {d.driver_type.room_no}
              </ThemedText>
            </View>
            {editing ? (
              <View style={styles.stepper}>
                <Step label="−" a11y={`${d.driver_type.label} хасах`} onPress={() => set(n - 1)} disabled={n <= 0} />
                <ThemedText type="smallBold" style={styles.count}>
                  {n}
                </ThemedText>
                <Step label="+" a11y={`${d.driver_type.label} нэмэх`} onPress={() => set(n + 1)} />
              </View>
            ) : (
              <ThemedText type="smallBold" style={styles.count}>
                {d.count}
              </ThemedText>
            )}
          </View>
        );
      })}
      <View style={styles.actions}>
        {editing ? (
          <>
            <Button small variant="secondary" title="Болих" onPress={() => (setCounts(initial()), setEditing(false))} disabled={busy} />
            <Button small title={online ? 'Хадгалах' : 'Сүлжээгүй'} onPress={save} loading={busy} disabled={!changed || !online} />
          </>
        ) : (
          <Button small variant="secondary" title="Тоо засах" onPress={() => setEditing(true)} />
        )}
      </View>
    </View>
  );
}

function Step({ label, a11y, onPress, disabled }: { label: string; a11y: string; onPress: () => void; disabled?: boolean }) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11y}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [styles.step, { borderColor: t.border, backgroundColor: t.backgroundElement }, (pressed || disabled) && { opacity: disabled ? 0.4 : 0.7 }]}>
      <ThemedText type="smallBold" style={{ fontSize: 18 }}>
        {label}
      </ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: Spacing.two },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: Spacing.two,
    minHeight: 44,
  },
  sub: { fontSize: 12, lineHeight: 16 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  step: {
    width: 40,
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  count: { minWidth: 28, textAlign: 'center', fontSize: 18 },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: Spacing.two,
  },
});

/**
 * Өрөөний самбар (PRD §6 #2): сонгосон өдөр + ээлж + блокоор дүүргэлт, өдрийн хоол/ор хоног.
 * A05-1: хуучин index.tsx-ийн «dashboard»-ыг API-д шилжүүлсэн. Дэлгэрэнгүй (өнгөт зураг, ээлж солих өдөр) → A05-2.
 */
import { useMemo, useState } from 'react';
import { FlatList, ScrollView, StyleSheet, View } from 'react-native';

import { useApi, useSettings } from '@/api';
import { DateBar } from '@/components/date-bar';
import { AsyncView } from '@/components/feedback';
import { ubToday } from '@/components/format';
import { levelStyle } from '@/components/occupancy';
import { Screen } from '@/components/screen';
import { ThemedText } from '@/components/themed-text';
import { Card } from '@/components/ui/card';
import { Chip } from '@/components/ui/chip';
import { Sheet } from '@/components/ui/sheet';
import { Spacing } from '@/constants/theme';
import type { RoomOccupancyDto } from '@/domain/types/api';

export default function BoardScreen() {
  const [date, setDate] = useState(ubToday());
  const [shift, setShift] = useState<string>('');
  const [block, setBlock] = useState<string>('');
  const [open, setOpen] = useState<RoomOccupancyDto | null>(null);
  const { settings } = useSettings();
  const rooms = useApi('GET /api/rooms', { query: { date, shift_code: shift || undefined } });

  const blocks = useMemo(() => [...new Set((rooms.data?.rooms ?? []).map((r) => r.block_no))].sort((a, b) => Number(a) - Number(b)), [rooms.data]);
  const shifts = (settings?.shift_codes ?? []).filter((s) => s.active).map((s) => s.code);
  const list = useMemo(() => (rooms.data?.rooms ?? []).filter((r) => !block || r.block_no === block), [rooms.data, block]);

  return (
    <Screen title="Өрөөний самбар" subtitle={rooms.data ? `${rooms.data.totals.occupied}/${rooms.data.totals.capacity} ор` : undefined}>
      <DateBar value={date} onChange={setDate} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipBar} contentContainerStyle={styles.chips}>
        <Chip label="Бүх ээлж" selected={!shift} onPress={() => setShift('')} />
        {shifts.map((s) => (
          <Chip key={s} label={s} selected={shift === s} onPress={() => setShift(s)} />
        ))}
      </ScrollView>
      {blocks.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipBar} contentContainerStyle={styles.chips}>
          <Chip label="Бүх блок" selected={!block} onPress={() => setBlock('')} />
          {blocks.map((b) => (
            <Chip key={b} label={`Блок ${b}`} selected={block === b} onPress={() => setBlock(b)} />
          ))}
        </ScrollView>
      ) : null}
      <AsyncView state={rooms} isEmpty={(d) => d.rooms.length === 0} empty={{ title: 'Өрөө алга', hint: 'Ирцийн файл импортлоогүй эсвэл өрөө тохируулаагүй байна.' }} loadingLabel="Өрөөнүүдийг ачаалж байна…">
        {(d) => (
          <>
            <View style={styles.totals}>
              {(
                [
                  ['Өглөө', d.totals.breakfast],
                  ['Өдөр', d.totals.lunch],
                  ['Орой', d.totals.dinner],
                  ['Ор хоног', d.totals.bed_night],
                ] as const
              ).map(([k, v]) => (
                <View key={k} style={styles.total}>
                  <ThemedText type="smallBold">{v}</ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    {k}
                  </ThemedText>
                </View>
              ))}
            </View>
            <FlatList
              data={list}
              keyExtractor={(r) => r.room_no}
              numColumns={2}
              columnWrapperStyle={styles.gridRow}
              contentContainerStyle={styles.grid}
              renderItem={({ item }) => {
                const s = levelStyle(item.level, item.occupied);
                return (
                  <Card style={styles.room} onPress={() => setOpen(item)} accessibilityLabel={`Өрөө ${item.room_no}, ${item.occupied}/${item.room_size}`}>
                    <View style={styles.roomHead}>
                      <ThemedText type="smallBold">№ {item.room_no}</ThemedText>
                      <View style={[styles.badge, { backgroundColor: s.bg }]}>
                        <ThemedText type="small" style={{ color: s.fg, fontSize: 12 }}>
                          {s.label}
                        </ThemedText>
                      </View>
                    </View>
                    <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                      {item.room_type ?? '—'}
                    </ThemedText>
                    <ThemedText type="small">
                      <ThemedText type="smallBold" style={{ color: s.fg }}>
                        {item.occupied}
                      </ThemedText>{' '}
                      / {item.room_size} ор
                    </ThemedText>
                  </Card>
                );
              }}
            />
          </>
        )}
      </AsyncView>
      <Sheet visible={!!open} title={open ? `Өрөө ${open.room_no} · ${open.occupied}/${open.room_size}` : ''} onClose={() => setOpen(null)}>
        {open && open.occupants.length === 0 ? (
          <ThemedText type="small" themeColor="textSecondary">
            Энэ өдөр хүнгүй.
          </ThemedText>
        ) : (
          open?.occupants.map((o) => (
            <Card key={o.employee_id}>
              <ThemedText type="smallBold">
                {o.surname} {o.name}
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {o.emp_code ?? 'ID-гүй'} · Ээлж {o.shift_code ?? '—'} · {o.code}
              </ThemedText>
            </Card>
          ))
        )}
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  chipBar: { flexGrow: 0, flexShrink: 0 },
  chips: { gap: Spacing.two, alignItems: 'center' },
  totals: { flexDirection: 'row', justifyContent: 'space-between', gap: Spacing.two },
  total: { alignItems: 'center', flex: 1 },
  grid: { gap: Spacing.two, paddingBottom: Spacing.five },
  gridRow: { gap: Spacing.two },
  room: { flex: 1, flexBasis: 0 },
  roomHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: Spacing.one },
  badge: { paddingHorizontal: 6, borderRadius: 6 },
});

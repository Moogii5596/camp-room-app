/**
 * Өрөөний самбар (PRD §6 #2, §6.2): сонгосон өдөр + ээлж + блокоор дүүргэлтийн өнгөт зураг,
 * төлөв бүрийн тоо, өдрийн хоол/ор хоног. Нягт горим, өргөн дэлгэцэнд олон багана.
 * Өрөө дарвал → дэлгэрэнгүй + «Өрөөний тохиргоо» (A05-2). Толгойд «Ээлж солих өдөр» (/shift-day).
 */
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { FlatList, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';

import { useApi, useSettings } from '@/api';
import { countLevels, legendKey, LevelLegend, type LegendKey } from '@/components/board/level-legend';
import { RoomSheet } from '@/components/board/room-sheet';
import { RoomTile } from '@/components/board/room-tile';
import { TotalsBar } from '@/components/board/totals-bar';
import { DateBar } from '@/components/date-bar';
import { AsyncView } from '@/components/feedback';
import { ubToday } from '@/components/format';
import { Screen } from '@/components/screen';
import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import type { RoomOccupancyDto } from '@/domain/types/api';

/** Өргөн дэлгэцэнд (компьютер) агуулгын дээд өргөн */
const WIDE_BREAKPOINT = 1000;
const WIDE_MAX = 1280;
const GAP = Spacing.two;

const byRoomNo = (a: RoomOccupancyDto, b: RoomOccupancyDto) => a.room_no.localeCompare(b.room_no, undefined, { numeric: true });

export default function BoardScreen() {
  const { width } = useWindowDimensions();
  const [date, setDate] = useState(ubToday());
  const [shift, setShift] = useState<string>('');
  const [block, setBlock] = useState<string>('');
  const [level, setLevel] = useState<LegendKey | ''>('');
  const [dense, setDense] = useState(false);
  const [openNo, setOpenNo] = useState<string | null>(null);
  const { settings } = useSettings();
  const rooms = useApi('GET /api/rooms', {
    query: { date, shift_code: shift || undefined },
  });

  const wide = width >= WIDE_BREAKPOINT;
  const contentWidth = Math.min(width, wide ? WIDE_MAX : MaxContentWidth) - Spacing.three * 2;
  const tileMin = dense ? 60 : wide ? 170 : 150;
  const cols = Math.max(2, Math.floor((contentWidth + GAP) / (tileMin + GAP)));

  const all = rooms.data?.rooms;
  const blocks = useMemo(() => [...new Set((all ?? []).map((r) => r.block_no))].sort((a, b) => Number(a) - Number(b)), [all]);
  const shifts = (settings?.shift_codes ?? []).filter((s) => s.active && s.has_schedule).map((s) => s.code);
  const inBlock = useMemo(() => (all ?? []).filter((r) => !block || r.block_no === block).sort(byRoomNo), [all, block]);
  const counts = useMemo(() => countLevels(inBlock), [inBlock]);
  const list = useMemo(() => (level ? inBlock.filter((r) => legendKey(r) === level) : inBlock), [inBlock, level]);
  const open = (openNo && all?.find((r) => r.room_no === openNo)) || null;

  // Сүүлийн мөрийг дүүргэх хоосон нүд (flex:1 нүд сунахгүй)
  const padded = useMemo(() => {
    const rest = list.length % cols;
    return rest === 0 ? list : [...list, ...Array.from({ length: cols - rest }, () => null)];
  }, [list, cols]);

  return (
    <Screen
      title="Өрөөний самбар"
      subtitle={rooms.data ? `${rooms.data.totals.occupied}/${rooms.data.totals.capacity} ор дүүрсэн` : undefined}
      right={<Button small title="Ээлж солих өдөр" onPress={() => router.push('/shift-day')} />}
      maxWidth={wide ? WIDE_MAX : undefined}>
      <DateBar value={date} onChange={setDate} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipBar} contentContainerStyle={styles.chips}>
        <Chip label="Бүх ээлж" selected={!shift} onPress={() => setShift('')} />
        {shifts.map((s) => (
          <Chip key={s} label={`Ээлж ${s}`} selected={shift === s} onPress={() => setShift(s)} />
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
      <AsyncView
        state={rooms}
        isEmpty={(d) => d.rooms.length === 0}
        empty={{
          title: 'Өрөө алга',
          hint: 'Ирцийн файл импортлоогүй эсвэл өрөө тохируулаагүй байна.',
        }}
        loadingLabel="Өрөөнүүдийг ачаалж байна…">
        {(d) => (
          <FlatList
            key={`cols-${cols}`}
            data={padded}
            keyExtractor={(r, i) => r?.room_no ?? `pad-${i}`}
            numColumns={cols}
            columnWrapperStyle={styles.gridRow}
            contentContainerStyle={styles.grid}
            style={styles.list}
            refreshing={rooms.loading}
            onRefresh={rooms.reload}
            ListHeaderComponent={
              <View style={styles.header}>
                <TotalsBar totals={d.totals} />
                <LevelLegend
                  counts={counts}
                  value={level}
                  onChange={setLevel}
                  extra={<Chip label={dense ? 'Нягт ✓' : 'Нягт'} selected={dense} onPress={() => setDense((v) => !v)} />}
                />
              </View>
            }
            ListEmptyComponent={
              <ThemedText type="small" themeColor="textSecondary" style={styles.none}>
                Энэ шүүлтэд өрөө алга.
              </ThemedText>
            }
            renderItem={({ item }) => (item ? <RoomTile room={item} dense={dense} onPress={() => setOpenNo(item.room_no)} /> : <View style={styles.pad} />)}
          />
        )}
      </AsyncView>
      <RoomSheet room={open} date={date} onClose={() => setOpenNo(null)} onSaved={rooms.reload} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  chipBar: { flexGrow: 0, flexShrink: 0 },
  chips: { gap: Spacing.two, alignItems: 'center' },
  list: { flex: 1 },
  header: { gap: Spacing.two + 4, marginBottom: Spacing.one },
  grid: { gap: GAP, paddingBottom: Spacing.five },
  gridRow: { gap: GAP },
  pad: { flex: 1 },
  none: { textAlign: 'center', padding: Spacing.four },
});

/**
 * Самбарын өрөөний нүд. `dense` = нягт горим (зөвхөн дугаар + тоо, өнгөт дэвсгэр) — олон өрөөг нэг дор.
 */
import { Pressable, StyleSheet, View } from 'react-native';

import { levelStyle } from '@/components/occupancy';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import type { RoomOccupancyDto } from '@/domain/types/api';
import { useTheme } from '@/hooks/use-theme';

export function RoomTile({ room, dense, onPress }: { room: RoomOccupancyDto; dense?: boolean; onPress: () => void }) {
  const t = useTheme();
  const s = levelStyle(room.level, room.occupied);
  const a11y = `Өрөө ${room.room_no}, ${room.occupied}/${room.room_size} ор, ${s.label}`;
  const fill = room.room_size > 0 ? Math.min(1, room.occupied / room.room_size) : room.occupied > 0 ? 1 : 0;

  if (dense) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={a11y}
        onPress={onPress}
        style={({ pressed }) => [styles.dense, { backgroundColor: s.bg, borderColor: s.fg + '40' }, pressed && { opacity: 0.7 }]}>
        <ThemedText type="smallBold" style={[styles.denseNo, { color: s.fg }]} numberOfLines={1}>
          {room.room_no}
        </ThemedText>
        <ThemedText type="small" style={[styles.denseCount, { color: s.fg }]} numberOfLines={1}>
          {room.under_repair ? 'засвар' : `${room.occupied}/${room.room_size}`}
        </ThemedText>
      </Pressable>
    );
  }

  const shifts = [...new Set(room.occupants.map((o) => o.shift_code ?? '—'))].join(' ');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11y}
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        {
          backgroundColor: t.background,
          borderColor: t.border,
          borderLeftColor: s.fg,
        },
        pressed && { opacity: 0.75 },
      ]}>
      <View style={styles.head}>
        <ThemedText type="smallBold" numberOfLines={1} style={{ flexShrink: 1 }}>
          № {room.room_no}
        </ThemedText>
        <View style={[styles.badge, { backgroundColor: s.bg }]}>
          <ThemedText type="small" style={[styles.badgeText, { color: s.fg }]}>
            {s.label}
          </ThemedText>
        </View>
      </View>
      <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
        {[room.room_type, room.allowed_shifts.length ? room.allowed_shifts.join('+') : null, room.is_new_hire_room ? 'шинэ ажилтан' : null].filter(Boolean).join(' · ') || '—'}
      </ThemedText>
      <View style={styles.foot}>
        <ThemedText type="small">
          <ThemedText type="smallBold" style={{ color: s.fg }}>
            {room.occupied}
          </ThemedText>{' '}
          / {room.room_size} ор
        </ThemedText>
        {shifts ? (
          <ThemedText type="small" themeColor="textSecondary" numberOfLines={1} style={styles.shifts}>
            {shifts}
          </ThemedText>
        ) : null}
      </View>
      <View style={[styles.bar, { backgroundColor: t.backgroundElement }]}>
        <View style={[styles.barFill, { width: `${fill * 100}%`, backgroundColor: s.fg }]} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flex: 1,
    minWidth: 0,
    borderWidth: 1,
    borderLeftWidth: 4,
    borderRadius: 10,
    padding: Spacing.two + 2,
    gap: 2,
  },
  head: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: Spacing.one,
  },
  badge: { paddingHorizontal: 6, borderRadius: 6 },
  badgeText: { fontSize: 12, lineHeight: 18 },
  foot: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: Spacing.one,
  },
  shifts: { flexShrink: 1, fontSize: 12 },
  bar: { height: 4, borderRadius: 2, overflow: 'hidden', marginTop: 2 },
  barFill: { height: 4, borderRadius: 2 },
  dense: {
    flex: 1,
    minWidth: 0,
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  denseNo: { fontSize: 14, lineHeight: 18 },
  denseCount: { fontSize: 12, lineHeight: 16 },
});

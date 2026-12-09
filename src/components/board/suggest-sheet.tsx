/**
 * Өрөө санал болгох (PRD §6.2): GET /api/rooms/suggest — шинэ ажилтанд шинэ ажилтны өрөө, үндсэнд
 * ээлжийн өрөө (засвартай/дүүрсэнийг сервер хасна). Сонгосноор POST /api/stays/room-move (from_date = date).
 */
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { apiWrite, useApi, useDevice } from '@/api';
import { AsyncView, useWrite } from '@/components/feedback';
import { dateLabel, employeeLabel } from '@/components/format';
import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Sheet } from '@/components/ui/sheet';
import { TextField } from '@/components/ui/text-field';
import { Spacing } from '@/constants/theme';
import type { EmployeeDto } from '@/domain/types/api';
import { useTheme } from '@/hooks/use-theme';

export function SuggestSheet({ employee, date, onClose, onAssigned }: { employee: EmployeeDto | null; date: string; onClose: () => void; onAssigned: () => void }) {
  const t = useTheme();
  const device = useDevice();
  const { run, busy } = useWrite();
  const [manual, setManual] = useState('');
  const [picking, setPicking] = useState<string | null>(null);
  useEffect(() => setManual(''), [employee?.id]);
  const isNew = employee?.shift_code === 'NEW';
  const suggest = useApi(
    'GET /api/rooms/suggest',
    employee
      ? {
          query: {
            date,
            employee_id: employee.id,
            new_hire: isNew || undefined,
          },
        }
      : null,
  );

  const assign = async (room_no: string) => {
    if (!employee || !room_no.trim()) return;
    setPicking(room_no);
    const res = await run(
      (o) =>
        apiWrite('POST /api/stays/room-move', {
          body: {
            device,
            employee_id: employee.id,
            new_room_no: room_no.trim(),
            from_date: date,
            expected_updated_at: employee.updated_at,
            force: o.force || undefined,
            allow_over_capacity: o.allowOverCapacity || undefined,
          },
        }),
      { success: `${employeeLabel(employee)} → өрөө ${room_no.trim()}` },
    );
    setPicking(null);
    if (res) {
      onClose();
      onAssigned();
    }
  };

  return (
    <Sheet visible={!!employee} title={employee ? `Өрөө санал · ${employeeLabel(employee)}` : ''} onClose={onClose}>
      {employee ? (
        <>
          <ThemedText type="small" themeColor="textSecondary">
            {isNew ? 'Шинэ ажилтны өрөөнүүдээс' : `Ээлж ${employee.shift_code ?? '—'}-ийн өрөөнүүдээс`} сул ортой. Эхлэх өдөр: {dateLabel(date)}
          </ThemedText>
          <AsyncView
            state={suggest}
            isEmpty={(d) => d.rooms.length === 0}
            empty={{
              title: 'Тохирох сул өрөө алга',
              hint: 'Доор өрөөний дугаарыг гараар оруулж болно.',
            }}
            loadingLabel="Сул өрөө хайж байна…">
            {(d) => (
              <View style={styles.grid}>
                {d.rooms.map((r) => (
                  <Pressable
                    key={r.room_no}
                    accessibilityRole="button"
                    accessibilityLabel={`Өрөө ${r.room_no}, ${r.free_beds} сул ор — оноох`}
                    disabled={busy}
                    onPress={() => assign(r.room_no)}
                    style={({ pressed }) => [
                      styles.room,
                      { borderColor: t.border, backgroundColor: t.background },
                      (pressed || (busy && picking === r.room_no)) && {
                        opacity: 0.6,
                      },
                    ]}>
                    <ThemedText type="smallBold" style={{ fontSize: 17 }}>
                      {r.room_no}
                    </ThemedText>
                    <ThemedText type="small" style={{ color: '#166534', fontSize: 12 }}>
                      {r.free_beds} сул ор
                    </ThemedText>
                    <ThemedText type="small" themeColor="textSecondary" style={{ fontSize: 12 }}>
                      Блок {r.block_no}
                    </ThemedText>
                  </Pressable>
                ))}
              </View>
            )}
          </AsyncView>
          <View style={styles.manual}>
            <View style={{ flex: 1 }}>
              <TextField label="Өөр өрөө" value={manual} onChangeText={setManual} placeholder="жнь 512" inputMode="numeric" maxLength={6} onSubmitEditing={() => assign(manual)} />
            </View>
            <Button title="Оноох" onPress={() => assign(manual)} disabled={!manual.trim() || busy} loading={busy && picking === manual} />
          </View>
        </>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  room: {
    width: 104,
    borderWidth: 1,
    borderRadius: 10,
    padding: Spacing.two,
    alignItems: 'center',
    gap: 2,
  },
  manual: { flexDirection: 'row', alignItems: 'flex-end', gap: Spacing.two },
});

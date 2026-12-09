/**
 * Өрөө солих / оноох (PRD §6 #5): шинэ өрөө + эхлэх огноо → POST /api/stays/room-move.
 * GET /api/rooms/suggest-ийн саналыг чипээр (PRD §6.2 «Өрөө санал болгох»). Дүүрсэн бол useWrite «Нэмэлт ор» асууна.
 */
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { apiWrite, isQueued, useApi, useDevice, type QueuedWrite } from '@/api';
import { useToast, useWrite } from '@/components/feedback';
import { DateBar } from '@/components/date-bar';
import { employeeLabel, ubToday } from '@/components/format';
import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import { Sheet } from '@/components/ui/sheet';
import { TextField } from '@/components/ui/text-field';
import type { EmployeeDto, RoomMoveResponse } from '@/domain/types/api';
import { Spacing } from '@/constants/theme';

export function RoomMoveSheet({
  employee,
  date: initialDate,
  title = 'Өрөө солих',
  onClose,
  onDone,
  seenAt,
}: {
  /** null = хаалттай */
  employee: EmployeeDto | null;
  date?: string;
  title?: string;
  onClose: () => void;
  onDone: (res: RoomMoveResponse | QueuedWrite) => void;
  /** Клиентийн харсан хамгийн сүүлийн stays updated_at (Worker from_date-аас хойших stays-тай тулгана) */
  seenAt?: string | null;
}) {
  const device = useDevice();
  const toast = useToast();
  const { run, busy } = useWrite();
  const [date, setDate] = useState(initialDate ?? ubToday());
  const [room, setRoom] = useState('');
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (employee) {
      setDate(initialDate ?? ubToday());
      setRoom('');
      setErr(null);
    }
  }, [employee, initialDate]);

  const suggest = useApi('GET /api/rooms/suggest', employee ? { query: { date, employee_id: employee.id } } : null);

  const save = async () => {
    if (!employee) return;
    const r = room.trim();
    if (!r) return setErr('Өрөөний дугаар оруулна уу.');
    if (r === employee.current_room_no && date === (initialDate ?? ubToday())) return setErr('Одоогийн өрөөтэй ижил байна.');
    setErr(null);
    const res = await run(
      (o) =>
        apiWrite('POST /api/stays/room-move', {
          body: {
            device,
            employee_id: employee.id,
            new_room_no: r,
            from_date: date,
            expected_updated_at: seenAt && seenAt > employee.updated_at ? seenAt : employee.updated_at,
            force: o.force || undefined,
            allow_over_capacity: o.allowOverCapacity || undefined,
          },
        }),
      { success: `${r} өрөөнд шилжүүллээ (${date}-аас)` },
    );
    if (res) {
      if (!isQueued(res) && res.warning) toast.warning(`${res.warning.room_no} өрөө хэтэрсэн: ${res.warning.occupied}/${res.warning.capacity}`);
      onDone(res);
    }
  };

  return (
    <Sheet
      // Бичих үед нуух: useWrite-ийн confirm (409 / дүүрсэн) вэбд Sheet-ийн доор гардаг тул (A05-1 confirm.tsx)
      visible={!!employee && !busy}
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" title="Болих" onPress={onClose} />
          <Button title="Хадгалах" onPress={save} loading={busy} />
        </>
      }>
      {employee ? (
        <>
          <ThemedText type="smallBold">{employeeLabel(employee)}</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Одоогийн өрөө: {employee.current_room_no ?? 'Өрөөгүй'} · Ээлж {employee.shift_code ?? '—'}
          </ThemedText>
          <View style={styles.block}>
            <ThemedText type="small" themeColor="textSecondary">
              Эхлэх огноо (өмнөх өдрүүд хэвээр)
            </ThemedText>
            <DateBar value={date} onChange={setDate} />
          </View>
          <TextField
            label="Шинэ өрөө"
            value={room}
            onChangeText={(v) => setRoom(v.trim())}
            placeholder="жнь 824"
            inputMode="numeric"
            autoCorrect={false}
            error={err}
          />
          <View style={styles.block}>
            <ThemedText type="small" themeColor="textSecondary">
              Санал болгох өрөө (сул ортой)
            </ThemedText>
            {suggest.loading && !suggest.data ? (
              <ActivityIndicator />
            ) : suggest.error ? (
              <ThemedText type="small" themeColor="danger">
                {suggest.error}
              </ThemedText>
            ) : suggest.data?.rooms.length ? (
              <View style={styles.chips}>
                {suggest.data.rooms.map((s) => (
                  <Chip key={s.room_no} label={`${s.room_no} · ${s.free_beds} сул`} selected={room === s.room_no} onPress={() => setRoom(s.room_no)} />
                ))}
              </View>
            ) : (
              <ThemedText type="small" themeColor="textSecondary">
                Тохирох сул өрөө алга. Өрөөний дугаарыг гараар оруулж болно.
              </ThemedText>
            )}
          </View>
        </>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  block: { gap: Spacing.one },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
});

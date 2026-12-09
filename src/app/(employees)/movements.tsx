/**
 * Ээлжийн бусаар ирсэн / явсан (PRD §6 #6): чиглэл, огноо, хоолны цаг → код (ирсэн R3/R2/R1, явсан D1/D2/D3),
 * нэг/олон ажилтан (хайлт, «Олон ID буулгах», өмнөх дэлгэцийн сонголт `?ids=1,2&dir=in|out&date=`),
 * ирэлтэд өрөө (сонголттой) → POST /api/stays/arrivals | departures. Ажилтан бүрийн үр дүн, дүүрсэн өрөөний анхааруулга.
 */
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { api, apiWrite, isQueued, useApi, useDevice } from '@/api';
import { errorMessage } from '@/api/errors';
import { EmptyState, useConfirm, useToast, useWrite } from '@/components/feedback';
import { DateBar } from '@/components/date-bar';
import { EmployeeRow } from '@/components/employees/employee-row';
import { BackButton, EmployeeSegments, parseIds, type MoveDir } from '@/components/employees/nav';
import { PasteLookupSheet } from '@/components/employees/paste-lookup-sheet';
import { useDebounced } from '@/components/employees/use-debounced';
import { dateLabel, employeeLabel, isIsoDateString, ubToday } from '@/components/format';
import { Screen } from '@/components/screen';
import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Chip } from '@/components/ui/chip';
import { TextField } from '@/components/ui/text-field';
import type { BulkMovementResponse, EmployeeDto, MovementResult } from '@/domain/types/api';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

type Meal = 'morning' | 'noon' | 'evening';
const MEALS: Record<MoveDir, Array<{ meal: Meal; code: 'R1' | 'R2' | 'R3' | 'D1' | 'D2' | 'D3'; label: string }>> = {
  in: [
    { meal: 'morning', code: 'R3', label: 'Өглөөний хоолны цагаар' },
    { meal: 'noon', code: 'R2', label: 'Өдрийн хоолны цагаар' },
    { meal: 'evening', code: 'R1', label: 'Оройн хоолны цагаар' },
  ],
  out: [
    { meal: 'morning', code: 'D1', label: 'Өглөө (ээлжийн автобус)' },
    { meal: 'noon', code: 'D2', label: 'Өдрийн хоолны дараа' },
    { meal: 'evening', code: 'D3', label: 'Оройн хоолны дараа' },
  ],
};
const REASON: Record<NonNullable<MovementResult['reason']>, string> = {
  conflict: 'Өөр төхөөрөмж саяхан өөрчилсөн',
  over_capacity: 'Өрөө дүүрсэн',
  not_found: 'Олдсонгүй',
  validation: 'Буруу өгөгдөл',
};

export default function MovementsScreen() {
  const t = useTheme();
  const params = useLocalSearchParams<{ ids?: string; dir?: string; date?: string }>();
  const [dir, setDir] = useState<MoveDir>(params.dir === 'out' ? 'out' : 'in');
  const [date, setDate] = useState(params.date && isIsoDateString(params.date) ? params.date : ubToday());
  const [meal, setMeal] = useState<Meal>(params.dir === 'out' ? 'morning' : 'evening');
  const [list, setList] = useState<EmployeeDto[]>([]);
  const [rooms, setRooms] = useState<Record<number, string>>({});
  const [result, setResult] = useState<{ res: BulkMovementResponse; dir: MoveDir; code: string } | null>(null);
  const [loadingIds, setLoadingIds] = useState(false);
  const [pasting, setPasting] = useState(false);
  const device = useDevice();
  const toast = useToast();
  const confirm = useConfirm();
  const { run, busy } = useWrite();

  const add = (emps: EmployeeDto[]) => setList((cur) => [...cur, ...emps.filter((e) => !cur.some((c) => c.id === e.id))]);
  const remove = (id: number) => setList((cur) => cur.filter((e) => e.id !== id));

  // Өмнөх дэлгэцээс ирсэн сонголт (?ids=)
  const idsKey = parseIds(params.ids).join(',');
  useEffect(() => {
    const ids = parseIds(idsKey);
    if (!ids.length) return;
    let alive = true;
    setLoadingIds(true);
    Promise.allSettled(ids.map((id) => api('GET /api/employees/:id', { params: { id } }))).then((rs) => {
      if (!alive) return;
      const ok = rs.flatMap((r) => (r.status === 'fulfilled' ? [r.value.employee] : []));
      const bad = rs.find((r): r is PromiseRejectedResult => r.status === 'rejected');
      add(ok);
      if (bad) toast.error(`${rs.length - ok.length} ажилтныг ачаалж чадсангүй: ${errorMessage(bad.reason)}`);
      setLoadingIds(false);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey]);

  // Хайж нэмэх
  const [text, setText] = useState('');
  const q = useDebounced(text.trim());
  const search = useApi('GET /api/employees', q ? { query: { q, date, limit: 8, active: true } } : null);

  const opt = MEALS[dir].find((m) => m.meal === meal) ?? MEALS[dir][0];
  const code = opt.code;
  // Огноо/хоолны цаг солигдвол өмнөх үр дүн (ба «Нэмэлт ор» дахин илгээлт) хүчингүй
  useEffect(() => setResult(null), [date, meal]);

  const submit = async (only?: number[], allowOver?: boolean) => {
    const target = only ? list.filter((e) => only.includes(e.id)) : list;
    if (!target.length) return;
    if (dir === 'out') {
      const ok = await confirm({
        title: `${target.length} ажилтныг явсан болгох уу?`,
        message: `${dateLabel(date)} · ${code} (${opt.label}). Тэр өдрөөс хойших автомат «R» өдрүүд хасагдана (гараар зассан өдөр хэвээр).`,
        confirmText: 'Явсан болгох',
        destructive: true,
      });
      if (!ok) return;
    }
    const employees = target.map((e) => {
      const r = rooms[e.id]?.trim();
      // expected_updated_at илгээхгүй: Worker үйлдлийн өдрүүдийн stays-тэй тулгадаг, клиент тэдгээрийг хараагүй (ажилтны updated_at-аар илгээвэл худал зөрчил)
      return { employee_id: e.id, ...(dir === 'in' && r ? { room_no: r } : {}) };
    });
    const res = await run((o) =>
      dir === 'in'
        ? apiWrite('POST /api/stays/arrivals', {
            body: { device, date, code: code as 'R1' | 'R2' | 'R3', employees, allow_over_capacity: allowOver || o.allowOverCapacity || undefined, force: o.force || undefined },
          })
        : apiWrite('POST /api/stays/departures', { body: { device, date, code: code as 'D1' | 'D2' | 'D3', employees, force: o.force || undefined } }),
    );
    if (!res) return;
    // Сүлжээгүй — дараалалд хадгалсан (toast useWrite-д); үр дүн синкийн дараа (зөрчил гарвал толгойн мөрөнд)
    if (isQueued(res)) return reset();
    const okN = res.results.filter((r) => r.ok).length;
    const failN = res.results.length - okN;
    if (failN) toast.warning(`${okN} амжилттай, ${failN} бүртгэгдсэнгүй`);
    else toast.success(`${okN} ажилтан ${dir === 'in' ? 'ирсэн' : 'явсан'} (${code}) бүртгэгдлээ`);
    for (const w of res.warnings) if (allowOver) toast.warning(`${w.room_no} өрөө хэтэрсэн: ${w.occupied}/${w.capacity}`);
    // Дахин илгээлт бол өмнөх үр дүнтэй нийлүүлнэ
    setResult((prev) =>
      only && prev
        ? { ...prev, res: { ...res, results: prev.res.results.map((r) => res.results.find((x) => x.employee_id === r.employee_id) ?? r), warnings: res.warnings } }
        : { res, dir, code },
    );
  };

  const resultOf = (id: number) => result?.res.results.find((r) => r.employee_id === id);
  const overIds = result?.res.results.filter((r) => r.reason === 'over_capacity').map((r) => r.employee_id) ?? [];
  const reset = () => {
    setList([]);
    setRooms({});
    setResult(null);
  };

  return (
    <Screen title="Ирсэн / явсан" subtitle="Ээлжийн бусаар" right={params.ids ? <BackButton /> : undefined} scroll>
      <EmployeeSegments />
      <Card>
        <View style={styles.dirRow}>
          {(['in', 'out'] as const).map((d) => (
            <Pressable
              key={d}
              accessibilityRole="button"
              accessibilityState={{ selected: dir === d }}
              onPress={() => {
                setDir(d);
                setMeal(d === 'out' ? 'morning' : 'evening');
                setResult(null);
              }}
              style={[styles.dirBtn, { borderColor: dir === d ? t.tint : t.border, backgroundColor: dir === d ? t.tint : t.backgroundElement }]}>
              <ThemedText type="smallBold" style={{ color: dir === d ? '#FFFFFF' : t.text }}>
                {d === 'in' ? 'Ирсэн' : 'Явсан'}
              </ThemedText>
            </Pressable>
          ))}
        </View>
        <DateBar value={date} onChange={setDate} />
        <ThemedText type="small" themeColor="textSecondary">
          {dir === 'in' ? 'Ирсэн хоолны цаг' : 'Явсан цаг'}
        </ThemedText>
        <View style={styles.chips}>
          {MEALS[dir].map((m) => (
            <Chip key={m.meal} label={`${m.code} · ${m.label}`} selected={meal === m.meal} onPress={() => setMeal(m.meal)} />
          ))}
        </View>
      </Card>

      <View style={styles.addRow}>
        <View style={{ flex: 1 }}>
          <TextField value={text} onChangeText={setText} placeholder="Ажилтан нэмэх: ID, нэр, өрөө…" accessibilityLabel="Ажилтан хайж нэмэх" autoCorrect={false} />
        </View>
        <Button small variant="secondary" title="Олон ID" onPress={() => setPasting(true)} accessibilityLabel="Олон ID буулгах" />
      </View>
      {q ? (
        <Card>
          {search.loading && !search.data ? (
            <ActivityIndicator />
          ) : search.error ? (
            <ThemedText type="small" themeColor="danger">
              {search.error}
            </ThemedText>
          ) : search.data?.items.length ? (
            search.data.items.map((e) => {
              const inList = list.some((x) => x.id === e.id);
              return (
                <Pressable
                  key={e.id}
                  accessibilityRole="button"
                  disabled={inList}
                  onPress={() => {
                    add([e]);
                    setText('');
                  }}
                  style={({ pressed }) => [styles.hit, pressed && { opacity: 0.6 }]}>
                  <ThemedText type="small" style={{ flex: 1 }} numberOfLines={1}>
                    {employeeLabel(e)} · {e.current_room_no ?? 'Өрөөгүй'}
                  </ThemedText>
                  <ThemedText type="smallBold" themeColor={inList ? 'textSecondary' : 'tint'}>
                    {inList ? 'Нэмсэн' : '+ Нэмэх'}
                  </ThemedText>
                </Pressable>
              );
            })
          ) : (
            <ThemedText type="small" themeColor="textSecondary">
              «{q}» олдсонгүй.
            </ThemedText>
          )}
        </Card>
      ) : null}

      <View style={styles.listHead}>
        <ThemedText type="smallBold">Сонгосон: {list.length}</ThemedText>
        {list.length ? <Button small variant="ghost" title="Цэвэрлэх" onPress={reset} /> : null}
      </View>
      {loadingIds ? <ActivityIndicator /> : null}
      {!list.length && !loadingIds ? (
        <EmptyState title="Ажилтан сонгоогүй" hint="Дээрээс хайж нэмэх, «Олон ID» буулгах эсвэл Ажилтан жагсаалтаас олноор сонгоно." />
      ) : null}
      {list.map((e) => {
        const r = resultOf(e.id);
        return (
          <View key={e.id} style={styles.item}>
            <EmployeeRow
              employee={e}
              right={
                <Pressable accessibilityRole="button" accessibilityLabel="Хасах" onPress={() => remove(e.id)} style={styles.x}>
                  <ThemedText themeColor="textSecondary">✕</ThemedText>
                </Pressable>
              }
            />
            {dir === 'in' ? (
              <View style={styles.roomRow}>
                <ThemedText type="small" themeColor="textSecondary">
                  Өрөө:
                </ThemedText>
                <View style={{ flex: 1 }}>
                  <TextField
                    value={rooms[e.id] ?? ''}
                    onChangeText={(v) => setRooms((m) => ({ ...m, [e.id]: v.trim() }))}
                    placeholder={e.current_room_no ? `${e.current_room_no} (одоогийн)` : 'Хоосон = санал / Өрөөгүй'}
                    inputMode="numeric"
                    accessibilityLabel={`${employeeLabel(e)} өрөө`}
                    style={styles.roomInput}
                  />
                </View>
              </View>
            ) : null}
            {r ? (
              <ThemedText type="small" themeColor={r.ok ? 'success' : 'danger'} style={styles.res}>
                {r.ok ? `✓ Бүртгэгдлээ (${r.stays_written ?? 0} өдөр)` : `✕ ${r.reason ? REASON[r.reason] : 'Амжилтгүй'}`}
              </ThemedText>
            ) : null}
          </View>
        );
      })}

      {result?.res.warnings.length ? (
        <Card style={{ borderColor: t.warning }}>
          <ThemedText type="smallBold" themeColor="warning">
            Дүүрсэн өрөө
          </ThemedText>
          {result.res.warnings.map((w, i) => (
            <ThemedText key={`${w.room_no}-${i}`} type="small">
              {w.room_no}: {w.occupied}/{w.capacity}
            </ThemedText>
          ))}
          {overIds.length && result.dir === 'in' ? (
            <Button variant="secondary" title={`Нэмэлт ор тавьж оруулах (${overIds.length})`} loading={busy} onPress={() => submit(overIds, true)} />
          ) : null}
        </Card>
      ) : null}

      <Button
        title={list.length ? `${list.length} ажилтныг ${dir === 'in' ? 'ирсэн' : 'явсан'} (${code}) болгох` : 'Ажилтан сонгоно уу'}
        variant={dir === 'out' ? 'danger' : 'primary'}
        disabled={!list.length}
        loading={busy}
        onPress={() => submit()}
      />

      <PasteLookupSheet
        visible={pasting}
        onClose={() => setPasting(false)}
        onDone={(emps) => {
          setPasting(false);
          add(emps);
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  dirRow: { flexDirection: 'row', gap: Spacing.two, marginBottom: Spacing.two },
  dirBtn: { flex: 1, minHeight: 44, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  addRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  hit: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, minHeight: 40 },
  listHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  item: { gap: Spacing.one },
  roomRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingHorizontal: Spacing.two },
  roomInput: { minHeight: 36 },
  res: { paddingHorizontal: Spacing.two },
  x: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
});

/**
 * Ажилтан (PRD §6 #3, #4, §6.2 «Ухаалаг хайлт»): ID (эхний тэггүй) / нэрийн хэсэг / өрөөгөөр хайх, ээлжээр шүүх,
 * дутуу бүлэг (Өрөөгүй · ID-гүй · Ээлжгүй, §2.4), «Цааш» хуудаслалт, олон сонгох + «Олон ID буулгах» →
 * ирсэн/явсан дэлгэц. Шинэ ажилтан нэмэх (ID-гүй ч болно).
 */
import { useState } from 'react';
import { FlatList, ScrollView, StyleSheet, View } from 'react-native';

import { apiWrite, useApi, useDevice, useSettings } from '@/api';
import { AsyncView, useWrite } from '@/components/feedback';
import { EMPTY_EMPLOYEE_FORM, EmployeeFormFields, formValues, type EmployeeForm } from '@/components/employees/employee-form';
import { EmployeeRow } from '@/components/employees/employee-row';
import { EmployeeSegments, goEmployee, goMovements } from '@/components/employees/nav';
import { PasteLookupSheet } from '@/components/employees/paste-lookup-sheet';
import { useDebounced } from '@/components/employees/use-debounced';
import { ubToday } from '@/components/format';
import { Screen } from '@/components/screen';
import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import { Sheet } from '@/components/ui/sheet';
import { TextField } from '@/components/ui/text-field';
import type { EmployeeDto } from '@/domain/types/api';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

type Group = '' | 'no_room' | 'no_id' | 'no_shift';
const GROUPS: Array<{ key: Exclude<Group, ''>; label: string; test: (e: EmployeeDto) => boolean }> = [
  { key: 'no_room', label: 'Өрөөгүй', test: (e) => !e.current_room_no },
  { key: 'no_id', label: 'ID-гүй', test: (e) => !e.emp_code },
  { key: 'no_shift', label: 'Ээлжгүй', test: (e) => !e.shift_code },
];

export default function EmployeesScreen() {
  const t = useTheme();
  const today = ubToday();
  const [text, setText] = useState('');
  const q = useDebounced(text.trim());
  const [shift, setShift] = useState('');
  const [group, setGroup] = useState<Group>('');
  const { settings } = useSettings();

  // Хуудаслалт: шүүлт өөрчлөгдвөл эхнээс
  const baseKey = JSON.stringify({ q, shift, group });
  const [pg, setPg] = useState<{ key: string; cursor?: string; prev: EmployeeDto[] }>({ key: baseKey, prev: [] });
  const cur = pg.key === baseKey ? pg : { key: baseKey, cursor: undefined, prev: [] as EmployeeDto[] };
  const list = useApi('GET /api/employees', {
    query: { q: q || undefined, shift_code: shift || undefined, date: today, limit: group ? 200 : 50, cursor: cur.cursor },
  });
  const loaded = list.data ? (list.loading && cur.cursor ? cur.prev : [...cur.prev, ...list.data.items]) : [];
  const groupDef = GROUPS.find((g) => g.key === group);
  const items = groupDef ? loaded.filter(groupDef.test) : loaded;
  const nextCursor = list.loading ? null : (list.data?.next_cursor ?? null);
  const state = { ...list, data: list.data ? { ...list.data, items: loaded } : undefined };

  // Олон сонгох
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Map<number, EmployeeDto>>(new Map());
  const [pasting, setPasting] = useState(false);
  const toggle = (e: EmployeeDto) =>
    setSelected((m) => {
      const n = new Map(m);
      if (n.has(e.id)) n.delete(e.id);
      else n.set(e.id, e);
      return n;
    });
  const stopSelecting = () => {
    setSelecting(false);
    setSelected(new Map());
  };

  // Нэмэх
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState<EmployeeForm>(EMPTY_EMPLOYEE_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const device = useDevice();
  const { run, busy } = useWrite();
  const save = async () => {
    if (!form.name.trim()) return setFormError('Нэр заавал.');
    setFormError(null);
    const res = await run(() => apiWrite('POST /api/employees', { body: { device, ...formValues(form) } }), { success: 'Шинэ ажилтан бүртгэгдлээ' });
    if (res) {
      setAdding(false);
      setForm(EMPTY_EMPLOYEE_FORM);
      list.reload();
    }
  };

  const ids = [...selected.keys()];

  return (
    <Screen
      title="Ажилтан"
      right={
        <View style={styles.headerBtns}>
          <Button small variant="secondary" title="Олон ID" onPress={() => setPasting(true)} accessibilityLabel="Олон ID буулгах" />
          <Button small title="+ Нэмэх" onPress={() => setAdding(true)} />
        </View>
      }>
      <EmployeeSegments />
      <View style={styles.searchRow}>
        <View style={{ flex: 1 }}>
          <TextField
            value={text}
            onChangeText={setText}
            placeholder="ID, овог, нэр эсвэл өрөө…"
            accessibilityLabel="Хайх"
            autoCorrect={false}
            clearButtonMode="while-editing"
          />
        </View>
        <Button small variant={selecting ? 'primary' : 'secondary'} title={selecting ? 'Болих' : 'Сонгох'} onPress={() => (selecting ? stopSelecting() : setSelecting(true))} />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.hScroll} contentContainerStyle={styles.chips}>
        <Chip label="Бүх ээлж" selected={!shift} onPress={() => setShift('')} />
        {(settings?.shift_codes ?? [])
          .filter((s) => s.active)
          .map((s) => (
            <Chip key={s.code} label={s.code} selected={shift === s.code} onPress={() => setShift(shift === s.code ? '' : s.code)} />
          ))}
        <View style={[styles.sep, { backgroundColor: t.border }]} />
        {GROUPS.map((g) => (
          <Chip key={g.key} label={g.label} selected={group === g.key} onPress={() => setGroup(group === g.key ? '' : g.key)} />
        ))}
      </ScrollView>
      <View style={{ flex: 1 }}>
        <AsyncView
          state={state}
          isEmpty={(d) => d.items.length === 0 && !d.next_cursor}
          empty={
            q || shift
              ? { title: 'Олдсонгүй', hint: q ? `«${q}» гэсэн ажилтан алга.` : 'Энэ ээлжид ажилтан алга.' }
              : { title: 'Ажилтан алга', hint: 'Ирцийн файл импортлох эсвэл шинээр нэмнэ үү.', action: <Button title="+ Шинэ ажилтан" onPress={() => setAdding(true)} /> }
          }>
          {() => (
            <FlatList
              data={items}
              keyExtractor={(e) => String(e.id)}
              contentContainerStyle={styles.list}
              keyboardShouldPersistTaps="handled"
              ListHeaderComponent={
                <ThemedText type="small" themeColor="textSecondary">
                  {items.length} ажилтан{groupDef ? ` (${groupDef.label}, ачаалсан ${loaded.length}-аас)` : ''}
                  {nextCursor ? ' · цааш бий' : ''}
                </ThemedText>
              }
              ListEmptyComponent={
                <ThemedText type="small" themeColor="textSecondary" style={styles.center}>
                  {groupDef ? `Ачаалсан хэсэгт «${groupDef.label}» ажилтан алга.` : 'Олдсонгүй.'}
                </ThemedText>
              }
              renderItem={({ item }) => (
                <EmployeeRow
                  employee={item}
                  selectable={selecting}
                  selected={selected.has(item.id)}
                  onPress={() => (selecting ? toggle(item) : goEmployee(item.id))}
                />
              )}
              ListFooterComponent={
                nextCursor ? (
                  <Button variant="secondary" title="Цааш" onPress={() => setPg({ key: baseKey, cursor: nextCursor, prev: loaded })} />
                ) : list.loading && cur.cursor ? (
                  <Button variant="secondary" title="Ачаалж байна…" loading disabled />
                ) : null
              }
            />
          )}
        </AsyncView>
      </View>
      {selecting ? (
        <View style={[styles.selBar, { borderColor: t.border, backgroundColor: t.background }]}>
          <View style={styles.selInfo}>
            <ThemedText type="smallBold">{ids.length} сонгосон</ThemedText>
            <View style={styles.selLinks}>
              <Button
                small
                variant="ghost"
                title="Бүгд"
                onPress={() =>
                  setSelected((m) => {
                    const n = new Map(m);
                    items.forEach((e) => n.set(e.id, e));
                    return n;
                  })
                }
              />
              <Button small variant="ghost" title="Цэвэрлэх" disabled={!ids.length} onPress={() => setSelected(new Map())} />
            </View>
          </View>
          <View style={styles.selActions}>
            <Button small title="Ирсэн" disabled={!ids.length} onPress={() => goMovements(ids, 'in')} />
            <Button small variant="secondary" title="Явсан" disabled={!ids.length} onPress={() => goMovements(ids, 'out')} />
          </View>
        </View>
      ) : null}

      <PasteLookupSheet
        visible={pasting}
        onClose={() => setPasting(false)}
        onDone={(emps) => {
          setPasting(false);
          setSelecting(true);
          setSelected((m) => {
            const n = new Map(m);
            emps.forEach((e) => n.set(e.id, e));
            return n;
          });
        }}
      />
      <Sheet
        visible={adding}
        title="Шинэ ажилтан"
        onClose={() => setAdding(false)}
        footer={
          <>
            <Button variant="secondary" title="Болих" onPress={() => setAdding(false)} />
            <Button title="Хадгалах" onPress={save} loading={busy} />
          </>
        }>
        <EmployeeFormFields form={form} onChange={setForm} nameError={formError} />
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  headerBtns: { flexDirection: 'row', gap: Spacing.two },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  hScroll: { flexGrow: 0 },
  chips: { gap: Spacing.two, alignItems: 'center' },
  sep: { width: 1, height: 24, marginHorizontal: Spacing.one },
  list: { gap: Spacing.two, paddingBottom: Spacing.five },
  center: { textAlign: 'center', padding: Spacing.three },
  selBar: { borderTopWidth: 1, paddingTop: Spacing.two, gap: Spacing.two, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  selInfo: { flex: 1, minWidth: 160 },
  selLinks: { flexDirection: 'row' },
  selActions: { flexDirection: 'row', gap: Spacing.two },
});

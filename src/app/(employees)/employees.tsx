/**
 * Ажилтан хайх (PRD §6 #3): ID (эхний тэггүй), овог, нэр, өрөөгөөр. Шинэ ажилтан нэмэх (#4).
 * A05-1: хуучин index.tsx-ийн «search» + «нэмэх» модалыг API-д шилжүүлсэн. Дэлгэрэнгүй → A05-3.
 */
import { useEffect, useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';

import { api, useApi, useDevice, useSettings } from '@/api';
import { AsyncView, useWrite } from '@/components/feedback';
import { employeeLabel, ubToday } from '@/components/format';
import { Screen } from '@/components/screen';
import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Chip } from '@/components/ui/chip';
import { Sheet } from '@/components/ui/sheet';
import { TextField } from '@/components/ui/text-field';
import { Spacing } from '@/constants/theme';

function useDebounced<T>(v: T, ms = 300): T {
  const [d, setD] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setD(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return d;
}

const EMPTY_FORM = { emp_code: '', surname: '', name: '', job_position: '', shift_code: '' };

export default function EmployeesScreen() {
  const [text, setText] = useState('');
  const q = useDebounced(text.trim());
  const list = useApi('GET /api/employees', { query: { q: q || undefined, date: ubToday(), limit: 100 } });
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const { settings } = useSettings();
  const device = useDevice();
  const { run, busy } = useWrite();

  const save = async () => {
    if (!form.name.trim()) return setFormError('Нэр заавал.');
    setFormError(null);
    const res = await run(
      () =>
        api('POST /api/employees', {
          body: {
            device,
            emp_code: form.emp_code.trim() || null,
            surname: form.surname.trim(),
            name: form.name.trim(),
            job_position: form.job_position.trim() || null,
            shift_code: form.shift_code || null,
          },
        }),
      { success: 'Шинэ ажилтан бүртгэгдлээ' },
    );
    if (res) {
      setAdding(false);
      setForm(EMPTY_FORM);
      list.reload();
    }
  };

  return (
    <Screen title="Ажилтан" right={<Button small title="+ Нэмэх" onPress={() => setAdding(true)} />}>
      <TextField
        value={text}
        onChangeText={setText}
        placeholder="ID, овог, нэр эсвэл өрөөгөөр хайх…"
        accessibilityLabel="Хайх"
        autoCorrect={false}
        clearButtonMode="while-editing"
      />
      <AsyncView
        state={list}
        isEmpty={(d) => d.items.length === 0}
        empty={q ? { title: 'Олдсонгүй', hint: `«${q}» гэсэн ажилтан алга.` } : { title: 'Ажилтан алга', hint: 'Ирцийн файл импортлох эсвэл шинээр нэмнэ үү.' }}>
        {(d) => (
          <FlatList
            data={d.items}
            keyExtractor={(e) => String(e.id)}
            contentContainerStyle={styles.list}
            renderItem={({ item }) => (
              <Card>
                <View style={styles.row}>
                  <View style={{ flex: 1 }}>
                    <ThemedText type="smallBold">{employeeLabel(item)}</ThemedText>
                    <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                      {item.job_position ?? 'Албан тушаалгүй'} · Ээлж {item.shift_code ?? '—'}
                    </ThemedText>
                  </View>
                  <ThemedText type="smallBold" themeColor={item.current_room_no ? 'tint' : 'warning'}>
                    {item.current_room_no ? `Өрөө ${item.current_room_no}` : 'Өрөөгүй'}
                  </ThemedText>
                </View>
              </Card>
            )}
            ListFooterComponent={
              d.next_cursor ? (
                <ThemedText type="small" themeColor="textSecondary" style={styles.more}>
                  Эхний {d.items.length} үр дүн. Хайлтаа нарийсгана уу.
                </ThemedText>
              ) : null
            }
          />
        )}
      </AsyncView>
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
        <TextField label="ID (сонголттой)" value={form.emp_code} onChangeText={(v) => setForm({ ...form, emp_code: v })} hint="ID-гүй шинэ ажилтан бол хоосон үлдээнэ." />
        <TextField label="Овог" value={form.surname} onChangeText={(v) => setForm({ ...form, surname: v })} />
        <TextField label="Нэр *" value={form.name} onChangeText={(v) => setForm({ ...form, name: v })} error={formError} />
        <TextField label="Албан тушаал" value={form.job_position} onChangeText={(v) => setForm({ ...form, job_position: v })} />
        <ThemedText type="small" themeColor="textSecondary">
          Ээлж / ангилал
        </ThemedText>
        <View style={styles.chips}>
          <Chip label="Ээлжгүй" selected={!form.shift_code} onPress={() => setForm({ ...form, shift_code: '' })} />
          {(settings?.shift_codes ?? [])
            .filter((s) => s.active)
            .map((s) => (
              <Chip key={s.code} label={s.code} selected={form.shift_code === s.code} onPress={() => setForm({ ...form, shift_code: s.code })} />
            ))}
        </View>
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { gap: Spacing.two, paddingBottom: Spacing.five },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  more: { textAlign: 'center', padding: Spacing.three },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
});

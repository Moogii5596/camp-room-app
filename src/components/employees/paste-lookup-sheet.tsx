/**
 * «Олон ID буулгах» (PRD §6.2 Ухаалаг хайлт): Viber/Excel-ээс ID эсвэл «овог нэр» мөрүүдийг буулгаж
 * POST /api/employees/lookup → олдсон / олдоогүй / олон таарсан (сонгоно). `onDone(employees)` сонгосныг буцаана.
 */
import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { api } from '@/api';
import { errorMessage } from '@/api/errors';
import { employeeLabel } from '@/components/format';
import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import { Sheet } from '@/components/ui/sheet';
import type { EmployeeDto, LookupEmployeesResponse } from '@/domain/types/api';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/** Мөр бүр нэг token; зөвхөн ID-нууд (тоо) бол хоосон зайгаар ч хуваана. Таслал, цэг таслал, tab — тусгаарлагч. */
export function splitTokens(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split(/[\n\r,;\t]+/)) {
    const l = line.trim();
    if (!l) continue;
    const parts = l.split(/\s+/);
    if (parts.length > 1 && parts.every((p) => /^\d+$/.test(p))) out.push(...parts);
    else out.push(l);
  }
  return [...new Set(out)];
}

export function PasteLookupSheet({ visible, onClose, onDone }: { visible: boolean; onClose: () => void; onDone: (employees: EmployeeDto[]) => void }) {
  const t = useTheme();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [res, setRes] = useState<LookupEmployeesResponse | null>(null);
  /** ambiguous token → сонгосон employee id */
  const [picked, setPicked] = useState<Record<string, number>>({});

  const lookup = async () => {
    const tokens = splitTokens(text);
    if (!tokens.length) return setError('ID эсвэл нэр буулгана уу.');
    setBusy(true);
    setError(null);
    try {
      setRes(await api('POST /api/employees/lookup', { body: { tokens } }));
      setPicked({});
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setText('');
    setRes(null);
    setPicked({});
    setError(null);
  };
  const close = () => {
    reset();
    onClose();
  };

  const chosen: EmployeeDto[] = res
    ? [
        ...res.found.map((f) => f.employee),
        ...res.ambiguous.flatMap((a) => a.candidates.filter((c) => c.id === picked[a.token])),
      ].filter((e, i, arr) => arr.findIndex((x) => x.id === e.id) === i)
    : [];

  return (
    <Sheet
      visible={visible}
      title="Олон ID буулгах"
      onClose={close}
      footer={
        res ? (
          <>
            <Button variant="secondary" title="Дахин буулгах" onPress={() => setRes(null)} />
            <Button
              title={`${chosen.length} хүн сонгох`}
              disabled={!chosen.length}
              onPress={() => {
                onDone(chosen);
                reset();
              }}
            />
          </>
        ) : (
          <>
            <Button variant="secondary" title="Болих" onPress={close} />
            <Button title="Хайх" onPress={lookup} loading={busy} />
          </>
        )
      }>
      {!res ? (
        <>
          <ThemedText type="small" themeColor="textSecondary">
            Viber эсвэл Excel-ээс ID (эхний тэггүй ч болно) эсвэл «овог нэр»-ийг мөр бүрт нэгээр буулгана.
          </ThemedText>
          <TextInput
            value={text}
            onChangeText={setText}
            multiline
            placeholder={'02103\n2104\nБат Болд'}
            placeholderTextColor={t.textSecondary}
            accessibilityLabel="ID жагсаалт"
            autoCorrect={false}
            style={[styles.area, { color: t.text, borderColor: error ? t.danger : t.border }]}
          />
          {error ? (
            <ThemedText type="small" themeColor="danger">
              {error}
            </ThemedText>
          ) : (
            <ThemedText type="small" themeColor="textSecondary">
              {splitTokens(text).length} мөр
            </ThemedText>
          )}
        </>
      ) : (
        <>
          <ThemedText type="smallBold" themeColor="success">
            Олдсон: {res.found.length}
          </ThemedText>
          {res.found.map((f) => (
            <ThemedText key={f.token} type="small" numberOfLines={1}>
              {f.token} → {employeeLabel(f.employee)}
              {f.employee.current_room_no ? ` · ${f.employee.current_room_no}` : ''}
            </ThemedText>
          ))}
          {res.ambiguous.length ? (
            <>
              <ThemedText type="smallBold" themeColor="warning">
                Олон хүнтэй таарсан — сонгоно уу: {res.ambiguous.length}
              </ThemedText>
              {res.ambiguous.map((a) => (
                <View key={a.token} style={styles.amb}>
                  <ThemedText type="small">«{a.token}»</ThemedText>
                  <View style={styles.chips}>
                    {a.candidates.map((c) => (
                      <Chip
                        key={c.id}
                        label={`${employeeLabel(c)}${c.current_room_no ? ` · ${c.current_room_no}` : ''}`}
                        selected={picked[a.token] === c.id}
                        onPress={() => setPicked((p) => ({ ...p, [a.token]: p[a.token] === c.id ? 0 : c.id }))}
                      />
                    ))}
                  </View>
                </View>
              ))}
            </>
          ) : null}
          {res.not_found.length ? (
            <>
              <ThemedText type="smallBold" themeColor="danger">
                Олдоогүй: {res.not_found.length}
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {res.not_found.join(', ')}
              </ThemedText>
            </>
          ) : null}
        </>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  area: { minHeight: 140, borderWidth: 1, borderRadius: 10, padding: Spacing.two + 2, fontSize: 16, textAlignVertical: 'top' },
  amb: { gap: Spacing.one },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
});

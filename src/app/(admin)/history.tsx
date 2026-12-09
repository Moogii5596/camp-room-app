/**
 * Өөрчлөлтийн түүх (PRD §6 #12) + нэг товчоор буцаах (§6.2): GET /api/history (хугацаа, ажилтан, импорт, эх сурвалж;
 * «Цааш» = cursor), GET /api/imports, POST /api/undo (нэг үйлдэл эсвэл бүхэл импорт; 409 → useWrite).
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { api, useApi, useDevice } from '@/api';
import { ChangeRow, ImportRow, usePagedHistory } from '@/components/admin/history-list';
import { describeChange, SOURCE_LABEL } from '@/components/admin/history-format';
import { AdminBack } from '@/components/admin/nav';
import { useOnline } from '@/components/admin/use-online';
import { useDebounced } from '@/components/employees/use-debounced';
import { EmptyState, ErrorState, LoadingState, useConfirm, useToast, useWrite } from '@/components/feedback';
import { employeeLabel, isIsoDateString } from '@/components/format';
import { Screen } from '@/components/screen';
import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Chip } from '@/components/ui/chip';
import { TextField } from '@/components/ui/text-field';
import { Spacing } from '@/constants/theme';
import type { ChangeLogDto, ChangeSource, HistoryQuery, UndoResponse } from '@/domain/types/api';

const SOURCES: ChangeSource[] = ['app', 'import', 'автомат'];
const posInt = (v: unknown) => {
  const n = Number(Array.isArray(v) ? v[0] : v);
  return Number.isInteger(n) && n > 0 ? n : undefined;
};

export default function HistoryScreen() {
  const params = useLocalSearchParams<{ import_id?: string; employee_id?: string }>();
  const device = useDevice();
  const online = useOnline();
  const confirm = useConfirm();
  const toast = useToast();
  const { run, busy } = useWrite();

  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [source, setSource] = useState<ChangeSource | undefined>();
  const [importId, setImportId] = useState<number | undefined>(() => posInt(params.import_id));
  const [employee, setEmployee] = useState<{ id: number; label: string } | undefined>(() => {
    const id = posInt(params.employee_id);
    return id ? { id, label: `#${id}` } : undefined;
  });
  const [empQ, setEmpQ] = useState('');
  const [showAllImports, setShowAllImports] = useState(false);
  const q = useDebounced(empQ.trim(), 300);

  const fromOk = !from || isIsoDateString(from);
  const toOk = !to || isIsoDateString(to);
  const query: Omit<HistoryQuery, 'cursor' | 'limit'> = {
    ...(fromOk && from ? { from } : {}),
    ...(toOk && to ? { to } : {}),
    ...(source ? { source } : {}),
    ...(importId ? { import_id: importId } : {}),
    ...(employee ? { employee_id: employee.id } : {}),
  };
  const hist = usePagedHistory(query);
  const imports = useApi('GET /api/imports');
  const found = useApi('GET /api/employees', q.length >= 2 && !employee ? { query: { q, limit: 8 } } : null);

  const afterUndo = (res: (UndoResponse & { skipped?: unknown[] }) | undefined) => {
    if (!res) return;
    if (res.skipped?.length) toast.warning(`${res.skipped.length} мөрийг буцаах боломжгүй байсан (алгассан).`);
    hist.reload();
    imports.reload();
  };

  const undoChange = async (c: ChangeLogDto, title: string) => {
    const ok = await confirm({
      title: 'Энэ өөрчлөлтийг буцаах уу?',
      message: `${title}${c.employee_label ? `\n${c.employee_label}` : ''}\nНэг үйлдлээр хийгдсэн бүх мөр хамт буцна. Буцаалт ч түүхэнд үлдэнэ.`,
      confirmText: 'Буцаах',
      destructive: true,
    });
    if (!ok) return;
    afterUndo(await run((o) => api('POST /api/undo', { body: { device, change_id: c.id, ...(o.force ? { force: true } : {}) } }), { success: 'Буцаагдлаа' }));
  };

  const undoImport = async (id: number, label: string) => {
    const ok = await confirm({
      title: `Импорт #${id}-ийг бүхэлд нь буцаах уу?`,
      message: `${label}\nЭнэ импортоор нэмсэн/өөрчилсөн бүх өгөгдөл өмнөх төлөвтөө буцна (импортын нэг мөрийг тусад нь буцаахгүй). Хойно нь өөр импорт хийсэн бол буцаахгүй.`,
      confirmText: 'Импортыг буцаах',
      destructive: true,
    });
    if (!ok) return;
    afterUndo(await run((o) => api('POST /api/undo', { body: { device, import_id: id, ...(o.force ? { force: true } : {}) } }), { success: `Импорт #${id} буцаагдлаа` }));
  };

  const importList = imports.data?.imports ?? [];
  const visibleImports = showAllImports ? importList : importList.slice(0, 3);
  const filtered = !!(from || to || source || importId || employee);

  return (
    <Screen title="Өөрчлөлтийн түүх" subtitle="Хэн, хэзээ, юуг өөрчилсөн · буцаах" right={<AdminBack />} scroll>
      <Card style={styles.card}>
        <ThemedText type="smallBold">Импортууд</ThemedText>
        {imports.error ? (
          <ErrorState message={imports.error} onRetry={imports.reload} />
        ) : !imports.data ? (
          <ThemedText type="small" themeColor="textSecondary">
            Ачаалж байна…
          </ThemedText>
        ) : importList.length === 0 ? (
          <ThemedText type="small" themeColor="textSecondary">
            Импорт хийгээгүй байна.
          </ThemedText>
        ) : (
          <>
            {visibleImports.map((i) => (
              <ImportRow
                key={i.id}
                i={i}
                selected={importId === i.id}
                onSelect={() => setImportId(importId === i.id ? undefined : i.id)}
                onUndo={!i.undone && online ? () => undoImport(i.id, `«${i.file_name}» — ${i.rows} мөр.`) : undefined}
                busy={busy}
              />
            ))}
            {importList.length > 3 ? (
              <Button small variant="ghost" title={showAllImports ? 'Хураах' : `Бүгдийг харах (${importList.length})`} onPress={() => setShowAllImports((x) => !x)} />
            ) : null}
          </>
        )}
      </Card>

      <Card style={styles.card}>
        <ThemedText type="smallBold">Шүүлт</ThemedText>
        <View style={styles.row}>
          <View style={styles.date}>
            <TextField label="Эхлэх огноо" value={from} onChangeText={setFrom} placeholder="YYYY-MM-DD" error={fromOk ? null : 'YYYY-MM-DD'} />
          </View>
          <View style={styles.date}>
            <TextField label="Дуусах огноо" value={to} onChangeText={setTo} placeholder="YYYY-MM-DD" error={toOk ? null : 'YYYY-MM-DD'} />
          </View>
        </View>
        <View style={styles.chips}>
          <Chip label="Бүх эх сурвалж" selected={!source} onPress={() => setSource(undefined)} />
          {SOURCES.map((s) => (
            <Chip key={s} label={SOURCE_LABEL[s]} selected={source === s} onPress={() => setSource(source === s ? undefined : s)} />
          ))}
        </View>
        {employee ? (
          <View style={styles.chips}>
            <Chip label={`Ажилтан: ${employee.label} ✕`} selected onPress={() => setEmployee(undefined)} />
          </View>
        ) : (
          <>
            <TextField label="Ажилтнаар" value={empQ} onChangeText={setEmpQ} placeholder="ID, овог, нэр (2+ тэмдэгт)" autoCapitalize="none" />
            {found.data?.items.length ? (
              <View style={styles.chips}>
                {found.data.items.map((e) => (
                  <Chip
                    key={e.id}
                    label={employeeLabel(e)}
                    onPress={() => {
                      setEmployee({ id: e.id, label: employeeLabel(e) });
                      setEmpQ('');
                    }}
                  />
                ))}
              </View>
            ) : q.length >= 2 && found.data ? (
              <ThemedText type="small" themeColor="textSecondary">
                Ажилтан олдсонгүй.
              </ThemedText>
            ) : null}
          </>
        )}
        {importId ? (
          <View style={styles.chips}>
            <Chip label={`Импорт #${importId} ✕`} selected onPress={() => setImportId(undefined)} />
          </View>
        ) : null}
        {filtered ? (
          <Button
            small
            variant="ghost"
            title="Шүүлтийг цэвэрлэх"
            onPress={() => {
              setFrom('');
              setTo('');
              setSource(undefined);
              setImportId(undefined);
              setEmployee(undefined);
            }}
          />
        ) : null}
      </Card>

      {hist.error && !hist.items.length ? (
        <ErrorState message={hist.error} onRetry={hist.reload} />
      ) : hist.loading && !hist.items.length ? (
        <LoadingState />
      ) : hist.items.length === 0 ? (
        <EmptyState title="Өөрчлөлт алга" hint={filtered ? 'Шүүлтийг өөрчилж үзнэ үү.' : 'Засвар, импорт хийхэд энд харагдана.'} />
      ) : (
        <View style={styles.list}>
          {hist.items.map((c) => (
            <ChangeRow
              key={c.id}
              c={c}
              busy={busy}
              onEmployee={c.employee_id ? () => router.push({ pathname: '/employee/[id]', params: { id: String(c.employee_id) } }) : undefined}
              onUndo={
                !c.undone && c.action !== 'undo' && online
                  ? () => (c.import_id != null && c.source === 'import' ? undoImport(c.import_id, describeChange(c).title) : undoChange(c, describeChange(c).title))
                  : undefined
              }
              undoLabel={c.import_id != null && c.source === 'import' ? 'Импортыг буцаах' : 'Буцаах'}
            />
          ))}
          {hist.error ? (
            <ThemedText type="small" themeColor="danger">
              {hist.error}
            </ThemedText>
          ) : null}
          {hist.hasMore ? <Button variant="secondary" title="Цааш" onPress={hist.loadMore} loading={hist.loading} /> : null}
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.two },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  date: { flexGrow: 1, flexBasis: 150 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  list: { gap: Spacing.two },
});

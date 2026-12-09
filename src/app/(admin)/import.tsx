/**
 * Импорт (PRD §2.6–2.9, §6 #9–10) — вэб, зөвхөн онлайн. Файл (.xlsx) → төрлийг таних (src/domain/import|shiftchange)
 * → POST /api/import/dry-run → урьдчилсан харагдац + шийдвэр (дахин dry-run) → POST /api/import/commit
 * → ээлж солилцооны дараах асуулт: сунгалт (overtime-decisions), жолооч (drivers).
 */
import { router } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { api, errorMessage, useDevice } from '@/api';
import { ConflictList, DiffList, ShiftCodeChoices, SummaryBar, unresolvedRows } from '@/components/admin/import-preview';
import { DriversStep, OvertimeStep } from '@/components/admin/import-followup';
import { decisionsLabel, toResolutions, type Decisions, type RowDecision } from '@/components/admin/decisions';
import { AdminBack } from '@/components/admin/nav';
import { arrivalDate, dryRunBody, ImportFileError, parseAttendanceSheet, parseImportFile, type ParsedFile } from '@/components/admin/parse-file';
import { canPickFile, pickFile } from '@/components/admin/pick-file';
import { useOnline } from '@/components/admin/use-online';
import { ErrorState, LoadingState, useConfirm, useWrite } from '@/components/feedback';
import { ubToday } from '@/components/format';
import { Screen } from '@/components/screen';
import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { TextField } from '@/components/ui/text-field';
import { Spacing } from '@/constants/theme';
import { isBlockingConflict } from '@/domain/import';
import type { ImportCommitResponse, ImportDryRunRequest, ImportDryRunResponse, ImportResolution } from '@/domain/types/api';

const KIND_LABEL = { attendance: 'Ирцийн файл', shiftchange: 'Ээлж солилцооны файл' } as const;
const ACCEPT = '.xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel';

export default function ImportScreen() {
  const online = useOnline();
  const device = useDevice();
  const confirm = useConfirm();
  const { run, busy } = useWrite();

  const [reading, setReading] = useState(false);
  const [file, setFile] = useState<ParsedFile | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [month, setMonth] = useState('');
  const [base, setBase] = useState<ImportDryRunResponse | null>(null);
  const [current, setCurrent] = useState<ImportDryRunResponse | null>(null);
  const [checking, setChecking] = useState(false);
  const [dryError, setDryError] = useState<string | null>(null);
  const [decisions, setDecisions] = useState<Decisions>({});
  const [dirty, setDirty] = useState(false);
  /** Ээлж солилцоо: employee_id → true = ээлжийн кодыг солих (анхдагч хэвээр) */
  const [shiftApply, setShiftApply] = useState<Record<number, boolean>>({});
  const [done, setDone] = useState<ImportCommitResponse | null>(null);
  /** Шийдвэрийн хувилбар: dry-run явж байхад шийдвэр өөрчлөгдвөл хариу ирэхэд dirty-г арилгахгүй */
  const decisionsRev = useRef(0);
  /** Зөвхөн хамгийн сүүлийн dry-run-ийн хариуг хэрэглэнэ */
  const dryRunSeq = useRef(0);

  const reset = () => {
    dryRunSeq.current++;
    decisionsRev.current++;
    setFile(null);
    setFileError(null);
    setBase(null);
    setCurrent(null);
    setDryError(null);
    setDecisions({});
    setDirty(false);
    setShiftApply({});
    setDone(null);
    setMonth('');
  };

  const dryRun = async (f: ParsedFile, d: Decisions, first: boolean) => {
    const seq = ++dryRunSeq.current;
    const rev = decisionsRev.current;
    setChecking(true);
    setDryError(null);
    try {
      const resolutions = toResolutions(d);
      // Worker dry-run шийдвэрийг ч хүлээн авна (commit-той ижил зам) — гэрээнд resolutions талбар алга
      const body: ImportDryRunRequest & { resolutions?: ImportResolution[] } = { ...dryRunBody(f), ...(resolutions.length ? { resolutions } : {}) };
      const res = await api('POST /api/import/dry-run', { body });
      if (seq !== dryRunSeq.current) return;
      if (first) setBase(res);
      setCurrent(res);
      // Хүлээж байх хооронд шийдвэр өөрчлөгдсөн бол харагдац хуучин хэвээр → дахин шалгуулна
      setDirty(rev !== decisionsRev.current);
    } catch (e) {
      if (seq === dryRunSeq.current) setDryError(errorMessage(e));
    } finally {
      if (seq === dryRunSeq.current) setChecking(false);
    }
  };

  const choose = async () => {
    const picked = await pickFile(ACCEPT).catch(() => null);
    if (!picked) return;
    reset();
    setReading(true);
    // том файлыг уншихаас өмнө «Уншиж байна» зурагдах завсар
    await new Promise((r) => setTimeout(r, 30));
    try {
      const f = parseImportFile(picked.name, picked.data);
      setFile(f);
      if (f.kind === 'shiftchange' || f.month) await dryRun(f, {}, true);
    } catch (e) {
      setFileError(e instanceof ImportFileError ? e.message : errorMessage(e));
    } finally {
      setReading(false);
    }
  };

  const applyMonth = async () => {
    if (!file?.sheet || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month.trim())) return;
    try {
      const f = parseAttendanceSheet(file.file_name, file.sheet, month.trim());
      setFile(f);
      await dryRun(f, {}, true);
    } catch (e) {
      setFileError(errorMessage(e));
    }
  };

  const changeDecision = (src_row: number, d: RowDecision | undefined) => {
    decisionsRev.current++;
    setDecisions((x) => {
      const next = { ...x };
      if (d) next[src_row] = d;
      else delete next[src_row];
      return next;
    });
    setDirty(true);
  };

  // Анхны dry-run-ийн зөрчил + засвараас шинээр үүссэн зөрчил (base-д байхгүй мөрийг ч шийдэх боломжтой)
  const shown = useMemo<ImportDryRunResponse | null>(() => {
    if (!base || !current || base === current) return base;
    const key = (c: ImportDryRunResponse['conflicts'][number]) => `${c.src_row}|${c.kind}|${c.date ?? ''}`;
    const seen = new Set(base.conflicts.map(key));
    const extra = current.conflicts.filter((c) => !seen.has(key(c)));
    if (!extra.length) return base;
    const rows = new Set(base.diff.map((r) => r.src_row));
    return {
      ...base,
      conflicts: [...base.conflicts, ...extra].sort((a, b) => a.src_row - b.src_row),
      diff: [...base.diff, ...current.diff.filter((r) => !rows.has(r.src_row))],
    };
  }, [base, current]);

  const blockingNow = current ? new Set(current.conflicts.filter(isBlockingConflict).map((c) => c.src_row)).size : 0;
  const canCommit = !!file && !!current && !dirty && !checking && blockingNow === 0 && online;

  const commit = async () => {
    if (!file || !current) return;
    const s = current.summary;
    const ok = await confirm({
      title: 'Импортыг хадгалах уу?',
      message: `${KIND_LABEL[file.kind]} «${file.file_name}»\nШинэ ${s.added} · өөрчлөгдсөн ${s.changed} · өөрчлөлтгүй ${s.unchanged}${
        Object.keys(decisions).length ? `\nШийдвэр: ${decisionsLabel(decisions)}` : ''
      }${(current.shift_code_changes ?? []).length ? `\nЭэлжийн код: ${Object.values(shiftApply).filter(Boolean).length} солих, бусад хэвээр` : ''}\nДараа нь түүхээс бүхэлд нь буцааж болно.`,
      confirmText: 'Хадгалах',
    });
    if (!ok) return;
    const choices = file.kind === 'shiftchange' ? (current.shift_code_changes ?? []).map((c) => ({ employee_id: c.employee_id, apply: !!shiftApply[c.employee_id] })) : [];
    const res = await run(
      () => api('POST /api/import/commit', { body: { ...dryRunBody(file), device, resolutions: toResolutions(decisions), ...(choices.length ? { shift_code_choices: choices } : {}) } }),
      {
        success: 'Импорт хадгалагдлаа',
      },
    );
    if (res) setDone(res);
  };

  return (
    <Screen title="Импорт" subtitle="Ирц эсвэл ээлж солилцооны Excel" right={<AdminBack />} scroll>
      {!online ? (
        <Card style={styles.offline}>
          <ThemedText type="smallBold" themeColor="warning">
            Сүлжээгүй байна
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Импорт зөвхөн сүлжээтэй үед хийгдэнэ. Холбогдсоны дараа дахин оролдоно уу.
          </ThemedText>
        </Card>
      ) : null}

      {!done ? (
        <Card style={styles.card}>
          <ThemedText type="small" themeColor="textSecondary">
            Файлын төрлийг толгойн мөрөөр танина (нэр хамаагүй). Эхлээд урьдчилан шалгаж, зөрчлийг шийдээд хадгална.
          </ThemedText>
          <View style={styles.row}>
            <Button title={file ? 'Өөр файл сонгох' : 'Excel файл сонгох'} onPress={choose} disabled={!online || !canPickFile || reading || checking || busy} loading={reading} />
            {file ? <Button variant="ghost" title="Цэвэрлэх" onPress={reset} disabled={busy} /> : null}
          </View>
          {!canPickFile ? (
            <ThemedText type="small" themeColor="textSecondary">
              Импорт зөвхөн вэб хөтчөөс.
            </ThemedText>
          ) : null}
          {file ? (
            <ThemedText type="small">
              <ThemedText type="smallBold">{KIND_LABEL[file.kind]}</ThemedText> · {file.file_name} · хуудас «{file.sheet_name}»
              {file.month ? ` · ${file.month}` : ''} · {file.kind === 'attendance' ? file.attendance_rows.length : file.shiftchange_rows.length} мөр
              {file.skipped ? ` (${file.skipped} хоосон мөр алгассан)` : ''}
            </ThemedText>
          ) : null}
          {fileError ? (
            <ThemedText type="small" themeColor="danger" accessibilityRole="alert">
              {fileError}
            </ThemedText>
          ) : null}
        </Card>
      ) : null}

      {file && file.kind === 'attendance' && !file.month && !done ? (
        <Card style={styles.card}>
          <ThemedText type="smallBold">Сар танигдсангүй</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Хуудасны нэрээс («{file.sheet_name}») сарыг уншиж чадсангүй. Аль сарын ирц вэ?
          </ThemedText>
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <TextField value={month} onChangeText={setMonth} placeholder={ubToday().slice(0, 7)} inputMode="numeric" accessibilityLabel="Сар (YYYY-MM)" />
            </View>
            <Button title="Шалгах" onPress={applyMonth} disabled={!/^\d{4}-(0[1-9]|1[0-2])$/.test(month.trim()) || !online} />
          </View>
        </Card>
      ) : null}

      {checking && !current ? <LoadingState label="Одоогийн өгөгдөлтэй харьцуулж байна…" /> : null}
      {dryError ? <ErrorState message={dryError} onRetry={file ? () => dryRun(file, decisions, !base) : undefined} /> : null}

      {file && base && current && !done ? (
        <>
          <Card style={styles.card}>
            <ThemedText type="smallBold">Урьдчилсан харагдац{current.month ? ` · ${current.month}` : ''}</ThemedText>
            <SummaryBar res={current} />
            {current.warnings.length ? (
              <View style={styles.warnings}>
                {current.warnings.slice(0, 20).map((w, i) => (
                  <ThemedText key={i} type="small" themeColor="warning">
                    ⚠ {w}
                  </ThemedText>
                ))}
                {current.warnings.length > 20 ? (
                  <ThemedText type="small" themeColor="textSecondary">
                    …бас {current.warnings.length - 20} анхааруулга
                  </ThemedText>
                ) : null}
              </View>
            ) : null}
          </Card>

          <ConflictList file={file} res={shown ?? base} decisions={decisions} onChange={changeDecision} />

          {file.kind === 'shiftchange' ? (
            <ShiftCodeChoices
              changes={current.shift_code_changes ?? []}
              apply={shiftApply}
              onChange={(id, v) => setShiftApply((x) => ({ ...x, [id]: v }))}
            />
          ) : null}

          <Card style={styles.card}>
            {dirty ? (
              <>
                <ThemedText type="small" themeColor="warning">
                  Шийдвэр өөрчлөгдсөн ({unresolvedRows((shown ?? base).conflicts, decisions)} мөр шийдээгүй) — хадгалахаас өмнө дахин шалгана.
                </ThemedText>
                <Button title="Шийдвэрээр дахин шалгах" onPress={() => dryRun(file, decisions, false)} loading={checking} disabled={!online} />
              </>
            ) : blockingNow ? (
              <ThemedText type="small" themeColor="danger">
                {blockingNow} мөрөнд шийдээгүй зөрчил байна — засах, ажилтан сонгох эсвэл мөрийг хасна уу.
              </ThemedText>
            ) : (
              <ThemedText type="small" themeColor="success">
                Хадгалахад бэлэн.
              </ThemedText>
            )}
            <View style={styles.row}>
              <Button title="Импортыг хадгалах" onPress={commit} loading={busy} disabled={!canCommit || busy} />
            </View>
          </Card>

          <DiffList key={`${current.summary.rows}-${current.summary.added}-${current.summary.changed}`} diff={current.diff} />
        </>
      ) : null}

      {done && file ? (
        <>
          <Card style={styles.card}>
            <ThemedText type="smallBold" themeColor="success">
              Импорт хадгалагдлаа ✓
            </ThemedText>
            <ThemedText type="small">
              {KIND_LABEL[file.kind]} «{file.file_name}» · шинэ {done.added} · өөрчлөгдсөн {done.changed} · алгассан {done.skipped} · ээлжийн код солигдсон {done.shift_codes_changed ?? 0}
            </ThemedText>
            <View style={styles.row}>
              <Button variant="secondary" title="Түүхэд харах" onPress={() => router.push({ pathname: '/history', params: { import_id: String(done.import_id) } })} />
              <Button variant="ghost" title="Өөр файл импортлох" onPress={reset} />
            </View>
          </Card>
          {done.pending_overtime_decisions.length ? <OvertimeStep pending={done.pending_overtime_decisions} onDone={() => undefined} /> : null}
          {done.ask_drivers ? <DriversStep date={arrivalDate(file.shiftchange_rows) ?? ubToday()} /> : null}
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.two },
  offline: { gap: Spacing.one },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two, alignItems: 'center' },
  warnings: { gap: Spacing.one },
});

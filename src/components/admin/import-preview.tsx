/**
 * Импортын урьдчилсан харагдац (PRD §2.6): дүн, анхааруулга, зөрчилтэй мөр (засах / ажилтан сонгох / хасах /
 * гараархыг дарах / өрөө нэмэх), DB-тэй зөрүү (шинэ, өөрчлөгдсөн, өөрчлөлтгүй). Шийдвэр = `Decisions` (decisions.ts).
 */
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Chip } from '@/components/ui/chip';
import { Sheet } from '@/components/ui/sheet';
import { TextField } from '@/components/ui/text-field';
import { Spacing } from '@/constants/theme';
import { isBlockingConflict } from '@/domain/import';
import type { ImportConflict, ImportDiffRow, ImportDryRunResponse, ImportRowStatus, ParsedAttendanceRow, ParsedShiftChangeRow } from '@/domain/types/api';
import { useTheme } from '@/hooks/use-theme';

import { CONFLICT_LABEL, groupConflicts, type Decisions, type EditPatch, type RowDecision } from './decisions';
import type { ParsedFile } from './parse-file';

const PAGE = 30;

export function SummaryBar({ res }: { res: ImportDryRunResponse }) {
  const s = res.summary;
  const items: Array<[string, number, 'text' | 'success' | 'warning' | 'danger' | 'textSecondary']> = [
    ['Нийт мөр', s.rows, 'text'],
    ['Шинэ', s.added, 'success'],
    ['Өөрчлөгдсөн', s.changed, 'warning'],
    ['Өөрчлөлтгүй', s.unchanged, 'textSecondary'],
    ['Зөрчилтэй', s.conflicts, s.conflicts ? 'danger' : 'textSecondary'],
  ];
  return (
    <View style={styles.summary}>
      {items.map(([label, n, color]) => (
        <View key={label} style={styles.summaryItem} accessibilityLabel={`${label}: ${n}`}>
          <ThemedText type="subtitle" themeColor={color} style={styles.summaryNum}>
            {n}
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            {label}
          </ThemedText>
        </View>
      ))}
    </View>
  );
}

/** Шийдээгүй (commit-ийг зогсоох) зөрчилтэй мөрийн тоо — шийдвэрийг тооцно (сервер дахин шалгана). */
export function unresolvedRows(conflicts: ImportConflict[], d: Decisions): number {
  return groupConflicts(conflicts).filter(({ src_row, items }) => {
    const r = d[src_row];
    if (r?.skip) return false;
    return items.some((c) => isBlockingConflict(c) && !(c.kind === 'ambiguous_name' && r?.employee_id != null) && !(c.kind !== 'ambiguous_name' && r?.patch));
  }).length;
}

export function ConflictList({
  file,
  res,
  decisions,
  onChange,
}: {
  file: ParsedFile;
  res: ImportDryRunResponse;
  decisions: Decisions;
  onChange: (src_row: number, d: RowDecision | undefined) => void;
}) {
  const groups = useMemo(() => groupConflicts(res.conflicts), [res.conflicts]);
  const labels = useMemo(() => new Map(res.diff.map((r) => [r.src_row, r.label])), [res.diff]);
  const [shown, setShown] = useState(PAGE);
  const [editing, setEditing] = useState<number | null>(null);
  if (!groups.length) return null;
  const editRow = editing == null ? undefined : findRow(file, editing);
  return (
    <View style={styles.block}>
      <ThemedText type="smallBold">Зөрчилтэй мөр ({groups.length})</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        Улаан = шийдэхгүй бол хадгалахгүй. Гараар зассан өдөр анхдагчаар хэвээр үлдэнэ; бүртгэлгүй өрөөг нэмэхгүй бол «өрөө танигдаагүй» гэж хадгална.
      </ThemedText>
      {groups.slice(0, shown).map((g) => (
        <ConflictRow
          key={g.src_row}
          src_row={g.src_row}
          label={labels.get(g.src_row) ?? ''}
          items={g.items}
          decision={decisions[g.src_row]}
          onChange={(d) => onChange(g.src_row, d)}
          onEdit={findRow(file, g.src_row) ? () => setEditing(g.src_row) : undefined}
        />
      ))}
      {groups.length > shown ? <Button variant="secondary" small title={`Цааш (${groups.length - shown})`} onPress={() => setShown((n) => n + PAGE)} /> : null}
      {editing != null && editRow ? (
        <EditRowSheet
          kind={file.kind}
          row={editRow}
          conflicts={groups.find((g) => g.src_row === editing)?.items ?? []}
          patch={decisions[editing]?.patch}
          onClose={() => setEditing(null)}
          onSave={(patch) => {
            const cur = decisions[editing] ?? {};
            onChange(editing, { ...cur, skip: false, patch: Object.keys(patch).length ? patch : undefined });
            setEditing(null);
          }}
        />
      ) : null}
    </View>
  );
}

function findRow(file: ParsedFile, src_row: number): ParsedAttendanceRow | ParsedShiftChangeRow | undefined {
  return file.kind === 'attendance' ? file.attendance_rows.find((r) => r.src_row === src_row) : file.shiftchange_rows.find((r) => r.src_row === src_row);
}

function ConflictRow({
  src_row,
  label,
  items,
  decision,
  onChange,
  onEdit,
}: {
  src_row: number;
  label: string;
  items: ImportConflict[];
  decision: RowDecision | undefined;
  onChange: (d: RowDecision | undefined) => void;
  onEdit?: () => void;
}) {
  const t = useTheme();
  const d = decision ?? {};
  const set = (patch: Partial<RowDecision>) => {
    const next = { ...d, ...patch };
    const empty = !next.skip && !next.patch && next.employee_id == null && !next.overwrite && !next.add_room;
    onChange(empty ? undefined : next);
  };
  const blocking = items.some(isBlockingConflict);
  const resolved = d.skip || !items.some((c) => isBlockingConflict(c) && !(c.kind === 'ambiguous_name' && d.employee_id != null) && !(c.kind !== 'ambiguous_name' && d.patch));
  const candidates = items.find((c) => c.kind === 'ambiguous_name' && c.candidates?.length)?.candidates ?? [];
  const kinds = new Set(items.map((c) => c.kind));
  const color = d.skip ? t.textSecondary : blocking && !resolved ? t.danger : t.warning;
  return (
    <Card style={[styles.conflict, { borderLeftColor: color }]}>
      <View style={styles.rowHead}>
        <ThemedText type="smallBold" style={{ flex: 1 }} numberOfLines={2}>
          Мөр {src_row}
          {label ? ` · ${label}` : ''}
        </ThemedText>
        <ThemedText type="small" style={{ color }}>
          {d.skip ? 'Хасна' : blocking ? (resolved ? 'Шийдсэн' : 'Шийдэх') : 'Анхааруулга'}
        </ThemedText>
      </View>
      {items.map((c, i) => (
        <ThemedText key={i} type="small" themeColor="textSecondary">
          • {CONFLICT_LABEL[c.kind]}
          {c.date ? ` (${c.date})` : ''}: {c.message}
        </ThemedText>
      ))}
      {d.patch ? (
        <ThemedText type="small" themeColor="tint">
          Засвар: {describePatch(d.patch)}
        </ThemedText>
      ) : null}
      {!d.skip && candidates.length ? (
        <View style={styles.chips}>
          <ThemedText type="small" themeColor="textSecondary">
            Аль ажилтан бэ?
          </ThemedText>
          {candidates.map((c) => (
            <Chip key={c.employee_id} label={c.label} selected={d.employee_id === c.employee_id} onPress={() => set({ employee_id: d.employee_id === c.employee_id ? undefined : c.employee_id })} />
          ))}
        </View>
      ) : null}
      {!d.skip && kinds.has('manual_edit_differs') ? (
        <View style={styles.chips}>
          <Chip label="Гараархыг үлдээх" selected={!d.overwrite} onPress={() => set({ overwrite: false })} />
          <Chip label="Файлаар дарах" selected={!!d.overwrite} onPress={() => set({ overwrite: true })} />
        </View>
      ) : null}
      {!d.skip && kinds.has('unknown_room') ? (
        <View style={styles.chips}>
          <Chip label="Өрөөг нэмэх" selected={!!d.add_room} onPress={() => set({ add_room: true })} />
          <Chip label="Нэмэхгүй" selected={!d.add_room} onPress={() => set({ add_room: false })} />
        </View>
      ) : null}
      <View style={styles.actions}>
        {onEdit && !d.skip ? <Button small variant="secondary" title={d.patch ? 'Засварыг өөрчлөх' : 'Утга засах'} onPress={onEdit} /> : null}
        {d.patch && !d.skip ? <Button small variant="ghost" title="Засвар болих" onPress={() => set({ patch: undefined })} /> : null}
        <Button small variant={d.skip ? 'secondary' : 'ghost'} title={d.skip ? 'Буцааж оруулах' : 'Мөрийг хасах'} onPress={() => set({ skip: !d.skip })} />
      </View>
    </Card>
  );
}

const FIELD_LABEL: Record<string, string> = {
  room_no: 'Өрөө',
  shift_code: 'Ээлж',
  emp_code: 'ID',
  surname: 'Овог',
  name: 'Нэр',
  job_position: 'Албан тушаал',
  note: 'note',
  date: 'Огноо',
  phone: 'Утас',
  department: 'Хэлтэс',
};

function describePatch(p: EditPatch): string {
  return Object.entries(p)
    .filter(([k]) => k !== 'days' && k !== 'raw_room' && k !== 'raw_id')
    .map(([k, v]) => `${FIELD_LABEL[k] ?? k} = ${v ?? '—'}`)
    .concat(p.days ? ['өдрийн код'] : [])
    .join(', ');
}

type FormField = 'shift_code' | 'emp_code' | 'surname' | 'name' | 'room_no' | 'note' | 'date';
const FIELDS: Record<ParsedFile['kind'], FormField[]> = {
  attendance: ['shift_code', 'emp_code', 'surname', 'name', 'room_no'],
  shiftchange: ['shift_code', 'emp_code', 'surname', 'name', 'note', 'date', 'room_no'],
};

function EditRowSheet({
  kind,
  row,
  conflicts,
  patch,
  onClose,
  onSave,
}: {
  kind: ParsedFile['kind'];
  row: ParsedAttendanceRow | ParsedShiftChangeRow;
  conflicts: ImportConflict[];
  patch: EditPatch | undefined;
  onClose: () => void;
  onSave: (patch: EditPatch) => void;
}) {
  const merged = { ...row, ...(patch ?? {}) } as Record<string, unknown>;
  const str = (v: unknown) => (v == null ? '' : String(v));
  const [form, setForm] = useState<Record<string, string>>(() => Object.fromEntries(FIELDS[kind].map((f) => [f, str(merged[f])])));
  // ирц: зөрчилтэй өдрүүдийн код
  const conflictDates = kind === 'attendance' ? [...new Set(conflicts.map((c) => c.date).filter((d): d is string => !!d))] : [];
  const baseDays = (merged.days ?? {}) as Record<string, string>;
  const [days, setDays] = useState<Record<string, string>>(() => Object.fromEntries(conflictDates.map((d) => [d, baseDays[d] ?? ''])));

  const save = () => {
    const out: Record<string, unknown> = {};
    for (const f of FIELDS[kind]) {
      const v = form[f].trim();
      if (v !== str((row as unknown as Record<string, unknown>)[f]).trim()) out[f] = v === '' ? null : v;
    }
    if (conflictDates.length && conflictDates.some((d) => (days[d] ?? '').trim().toUpperCase() !== ((row as ParsedAttendanceRow).days[d] ?? ''))) {
      const next: Record<string, string> = { ...(row as ParsedAttendanceRow).days };
      for (const d of conflictDates) {
        const c = (days[d] ?? '').trim().toUpperCase();
        if (c) next[d] = c;
        else delete next[d];
      }
      out.days = next;
    }
    if ('surname' in out && out.surname == null) out.surname = '';
    if ('name' in out && out.name == null) out.name = '';
    onSave(out as EditPatch);
  };

  return (
    <Sheet
      visible
      title={`Мөр ${row.src_row} засах`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" title="Болих" onPress={onClose} />
          <Button title="Хэрэглэх" onPress={save} />
        </>
      }>
      {conflicts.map((c, i) => (
        <ThemedText key={i} type="small" themeColor="textSecondary">
          • {c.message}
        </ThemedText>
      ))}
      {FIELDS[kind].map((f) => (
        <TextField
          key={f}
          label={FIELD_LABEL[f]}
          value={form[f]}
          onChangeText={(v) => setForm((x) => ({ ...x, [f]: v }))}
          placeholder={f === 'date' ? 'YYYY-MM-DD' : f === 'note' ? 'R1 / D1 / OVERTIME' : undefined}
          autoCapitalize={f === 'surname' || f === 'name' ? 'words' : 'characters'}
        />
      ))}
      {conflictDates.map((d) => (
        <TextField
          key={d}
          label={`${d} өдрийн код (хоосон = кемпт байхгүй)`}
          value={days[d] ?? ''}
          onChangeText={(v) => setDays((x) => ({ ...x, [d]: v }))}
          placeholder="R, R1, D1 …"
          autoCapitalize="characters"
        />
      ))}
      <ThemedText type="small" themeColor="textSecondary">
        «Хэрэглэх»-ийн дараа «Шийдвэрээр дахин шалгах» дарж үр дүнг харна.
      </ThemedText>
    </Sheet>
  );
}

const STATUSES: ImportRowStatus[] = ['шинэ', 'өөрчлөгдсөн', 'зөрчилтэй', 'өөрчлөлтгүй'];

export function DiffList({ diff }: { diff: ImportDiffRow[] }) {
  const t = useTheme();
  const counts = useMemo(() => Object.fromEntries(STATUSES.map((s) => [s, diff.filter((d) => d.status === s).length])) as Record<ImportRowStatus, number>, [diff]);
  const [status, setStatus] = useState<ImportRowStatus>(() => STATUSES.find((s) => counts[s] > 0) ?? 'шинэ');
  const [shown, setShown] = useState(PAGE);
  const [open, setOpen] = useState<number | null>(null);
  const list = diff.filter((d) => d.status === status);
  return (
    <View style={styles.block}>
      <ThemedText type="smallBold">Одоогийн өгөгдөлтэй зөрүү</ThemedText>
      <View style={styles.chips}>
        {STATUSES.map((s) => (
          <Chip key={s} label={`${s[0].toUpperCase()}${s.slice(1)} ${counts[s]}`} selected={status === s} onPress={() => (setStatus(s), setShown(PAGE))} disabled={!counts[s]} />
        ))}
      </View>
      {list.length === 0 ? (
        <ThemedText type="small" themeColor="textSecondary">
          Энэ төлөвт мөр алга.
        </ThemedText>
      ) : (
        list.slice(0, shown).map((d) => {
          const n = d.changed_dates?.length ?? 0;
          const isOpen = open === d.src_row;
          return (
            <Card key={d.src_row} onPress={n ? () => setOpen(isOpen ? null : d.src_row) : undefined} accessibilityLabel={`Мөр ${d.src_row} ${d.label}`}>
              <View style={styles.rowHead}>
                <ThemedText type="small" style={{ flex: 1 }} numberOfLines={1}>
                  <ThemedText type="small" themeColor="textSecondary">
                    {d.src_row}.{' '}
                  </ThemedText>
                  {d.label || '—'}
                  {d.employee_id == null && d.status === 'шинэ' ? ' (шинэ ажилтан)' : ''}
                </ThemedText>
                {n ? (
                  <ThemedText type="small" themeColor="tint">
                    {n} өдөр {isOpen ? '▴' : '▾'}
                  </ThemedText>
                ) : null}
              </View>
              {isOpen && d.changed_dates ? (
                <View style={[styles.days, { borderColor: t.border }]}>
                  {d.changed_dates.map((c) => (
                    <ThemedText key={c.date} type="small" themeColor="textSecondary" style={styles.day}>
                      {c.date.slice(5)}: {c.old ?? '—'} → {c.new ?? '—'}
                    </ThemedText>
                  ))}
                </View>
              ) : null}
            </Card>
          );
        })
      )}
      {list.length > shown ? <Button variant="secondary" small title={`Цааш (${list.length - shown})`} onPress={() => setShown((x) => x + PAGE)} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  summary: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  summaryItem: { minWidth: 92, flexGrow: 1, alignItems: 'flex-start' },
  summaryNum: { fontSize: 24, lineHeight: 30 },
  block: { gap: Spacing.two },
  conflict: { borderLeftWidth: 4, gap: Spacing.two },
  rowHead: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two, alignItems: 'center' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two, justifyContent: 'flex-end' },
  days: { flexDirection: 'row', flexWrap: 'wrap', borderTopWidth: 1, paddingTop: Spacing.one, marginTop: Spacing.one },
  day: { width: 120 },
});

/**
 * Ээлж солилцоо: байгаа ажилтны ээлжийн код файлд өөр (PRD §2.9, хэрэглэгч 2026-12-09) — ажилтан бүрээр
 * «солих / хэвээр» (анхдагч хэвээр) → `ImportCommitRequest.shift_code_choices`.
 */
export function ShiftCodeChoices({
  changes,
  apply,
  onChange,
}: {
  changes: ImportDryRunResponse['shift_code_changes'];
  apply: Record<number, boolean>;
  onChange: (employee_id: number, apply: boolean) => void;
}) {
  const [shown, setShown] = useState(PAGE);
  if (!changes.length) return null;
  const n = changes.filter((c) => apply[c.employee_id]).length;
  return (
    <Card style={styles.block}>
      <ThemedText type="smallBold">Ээлжийн код зөрсөн ажилтан ({changes.length})</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        Файлд ээлж нь одоогийнхоос өөр. Анхдагчаар хэвээр үлдэнэ; солих бол «Солих» сонгоно. Ирэх/явах өдрүүд файлаар бичигдэнэ. Солих: {n}
      </ThemedText>
      <View style={styles.chips}>
        <Chip label="Бүгдийг солих" onPress={() => changes.forEach((c) => onChange(c.employee_id, true))} />
        <Chip label="Бүгдийг хэвээр" onPress={() => changes.forEach((c) => onChange(c.employee_id, false))} />
      </View>
      {changes.slice(0, shown).map((c) => (
        <View key={c.employee_id} style={styles.rowHead}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <ThemedText type="small" numberOfLines={1} style={{ fontWeight: '600' }}>
              {c.label}
            </ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              {c.old ?? 'ээлжгүй'} → {c.new} · мөр {c.src_rows.join(', ')}
            </ThemedText>
          </View>
          <Chip label="Хэвээр" selected={!apply[c.employee_id]} onPress={() => onChange(c.employee_id, false)} />
          <Chip label="Солих" selected={!!apply[c.employee_id]} onPress={() => onChange(c.employee_id, true)} />
        </View>
      ))}
      {changes.length > shown ? <Button variant="secondary" small title={`Цааш (${changes.length - shown})`} onPress={() => setShown((x) => x + PAGE)} /> : null}
    </Card>
  );
}

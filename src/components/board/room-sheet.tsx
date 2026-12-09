/**
 * Өрөөний дэлгэрэнгүй (самбараас): тухайн өдрийн хүмүүс (дарвал ажилтны хуудас), өрөөний мэдээлэл,
 * «Өрөөний тохиргоо» (PRD §6.2) — PATCH /api/rooms/:room_no, expected_updated_at-аар (409 → useWrite).
 */
import { router, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Switch, View } from 'react-native';

import { api, useDevice, useOnline, useSettings } from '@/api';
import { useToast, useWrite } from '@/components/feedback';
import { dateLabel } from '@/components/format';
import { levelStyle } from '@/components/occupancy';
import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import { Sheet } from '@/components/ui/sheet';
import { TextField } from '@/components/ui/text-field';
import { Spacing } from '@/constants/theme';
import type { OccupantKind, OptimisticMeta, RoomOccupancyDto, UpdateRoomRequest } from '@/domain/types/api';
import { useTheme } from '@/hooks/use-theme';

const KINDS: OccupantKind[] = ['үндсэн', 'туслан', 'зочин'];
/** Хос ээлжийн бэлэн сонголт (PRD §6.2 дүүргэлтийн дүрэм) */
const PAIRS = [
  ['A', 'D'],
  ['B', 'C'],
];

interface Form {
  room_size: string;
  allowed_shifts: string[];
  under_repair: boolean;
  occupant_kind: OccupantKind;
  company: string;
  is_new_hire_room: boolean;
  active: boolean;
}

const toForm = (r: RoomOccupancyDto): Form => ({
  room_size: String(r.room_size),
  allowed_shifts: [...r.allowed_shifts],
  under_repair: r.under_repair,
  occupant_kind: r.occupant_kind,
  company: r.company ?? '',
  is_new_hire_room: r.is_new_hire_room,
  active: r.active,
});

type RoomChanges = Omit<UpdateRoomRequest, keyof OptimisticMeta>;

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

export function RoomSheet({ room, date, onClose, onSaved }: { room: RoomOccupancyDto | null; date: string; onClose: () => void; onSaved: () => void }) {
  const t = useTheme();
  const device = useDevice();
  const toast = useToast();
  const { run, busy } = useWrite();
  // Өрөөний тохиргоо дараалалд ордоггүй — офлайнд хадгалах товч идэвхгүй
  const online = useOnline();
  const { settings } = useSettings();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Form | null>(room ? toForm(room) : null);

  const roomKey = room ? `${room.room_no}|${room.updated_at}` : '';
  useEffect(() => {
    setForm(room ? toForm(room) : null);
  }, [roomKey]);
  useEffect(() => setEditing(false), [room?.room_no]);

  const shiftOptions = (settings?.shift_codes ?? []).filter((s) => s.active && s.has_schedule).map((s) => s.code);
  const sizeNum = form ? Number(form.room_size) : NaN;
  const sizeError = form && (!/^\d+$/.test(form.room_size.trim()) || sizeNum < 0 || sizeNum > 50) ? 'Багтаамж 0–50 тоо байна' : null;

  const diff = (): RoomChanges => {
    if (!room || !form) return {};
    const d: RoomChanges = {};
    if (sizeNum !== room.room_size) d.room_size = sizeNum;
    if (!sameSet(form.allowed_shifts, room.allowed_shifts)) d.allowed_shifts = [...form.allowed_shifts].sort();
    if (form.under_repair !== room.under_repair) d.under_repair = form.under_repair;
    if (form.occupant_kind !== room.occupant_kind) d.occupant_kind = form.occupant_kind;
    const company = form.company.trim() || null;
    if (company !== (room.company ?? null)) d.company = company;
    if (form.is_new_hire_room !== room.is_new_hire_room) d.is_new_hire_room = form.is_new_hire_room;
    if (form.active !== room.active) d.active = form.active;
    return d;
  };

  const save = async () => {
    if (!room || !form || sizeError) return;
    const changes = diff();
    if (Object.keys(changes).length === 0) {
      toast.show('Өөрчлөлт алга');
      setEditing(false);
      return;
    }
    const res = await run(
      (o) =>
        api('PATCH /api/rooms/:room_no', {
          params: { room_no: room.room_no },
          body: {
            ...changes,
            device,
            expected_updated_at: room.updated_at,
            force: o.force || undefined,
          },
        }),
      { success: `Өрөө ${room.room_no}-ийн тохиргоо хадгалагдлаа` },
    );
    if (res) {
      setEditing(false);
      onSaved();
    }
  };

  const toggleShift = (code: string) =>
    setForm(
      (f) =>
        f && {
          ...f,
          allowed_shifts: f.allowed_shifts.includes(code) ? f.allowed_shifts.filter((x) => x !== code) : [...f.allowed_shifts, code],
        },
    );

  const openEmployee = (id: number) => {
    onClose();
    router.push(`/employee/${id}` as Href);
  };

  const s = room ? levelStyle(room.level, room.occupied) : null;
  const footer = room ? (
    editing ? (
      <>
        <Button variant="secondary" title="Болих" onPress={() => (setForm(toForm(room)), setEditing(false))} disabled={busy} />
        <Button title={online ? 'Хадгалах' : 'Сүлжээгүй'} onPress={save} loading={busy} disabled={!!sizeError || !online} />
      </>
    ) : (
      <Button variant="secondary" title="Өрөөний тохиргоо засах" onPress={() => setEditing(true)} />
    )
  ) : null;

  return (
    <Sheet visible={!!room} title={room ? `Өрөө ${room.room_no} · ${room.occupied}/${room.room_size} ор` : ''} onClose={onClose} footer={footer}>
      {room && form && s ? (
        <>
          <View style={styles.infoRow}>
            <View style={[styles.badge, { backgroundColor: s.bg }]}>
              <ThemedText type="smallBold" style={{ color: s.fg }}>
                {s.label}
              </ThemedText>
            </View>
            <ThemedText type="small" themeColor="textSecondary">
              Блок {room.block_no} · {room.room_type ?? 'төрөлгүй'} · {dateLabel(date)}
            </ThemedText>
          </View>

          {editing ? (
            <View style={styles.form}>
              <ThemedText type="smallBold">Өрөөний тохиргоо</ThemedText>
              <TextField
                label="Багтаамж (ор)"
                value={form.room_size}
                onChangeText={(v) => setForm({ ...form, room_size: v.replace(/[^\d]/g, '') })}
                inputMode="numeric"
                maxLength={2}
                error={sizeError}
              />
              <View style={styles.field}>
                <ThemedText type="small" themeColor="textSecondary">
                  Хос ээлж (хоосон = ээлжгүй)
                </ThemedText>
                <View style={styles.chips}>
                  {PAIRS.filter((p) => p.every((c) => shiftOptions.includes(c))).map((p) => (
                    <Chip key={p.join('+')} label={p.join('+')} selected={sameSet(form.allowed_shifts, p)} onPress={() => setForm({ ...form, allowed_shifts: [...p] })} />
                  ))}
                  <Chip label="Ээлжгүй" selected={form.allowed_shifts.length === 0} onPress={() => setForm({ ...form, allowed_shifts: [] })} />
                </View>
                <View style={styles.chips}>
                  {shiftOptions.map((c) => (
                    <Chip key={c} label={c} selected={form.allowed_shifts.includes(c)} onPress={() => toggleShift(c)} />
                  ))}
                </View>
              </View>
              <View style={styles.field}>
                <ThemedText type="small" themeColor="textSecondary">
                  Хэн байрлах
                </ThemedText>
                <View style={styles.chips}>
                  {KINDS.map((k) => (
                    <Chip key={k} label={k} selected={form.occupant_kind === k} onPress={() => setForm({ ...form, occupant_kind: k })} />
                  ))}
                </View>
              </View>
              <TextField label="Компани" value={form.company} onChangeText={(v) => setForm({ ...form, company: v })} placeholder="жнь Sino (хоосон = байхгүй)" />
              <Toggle
                label="Засвартай"
                hint="Засвартай өрөөнд санал болгохгүй, багтаамжид тооцохгүй"
                value={form.under_repair}
                onChange={(v) => setForm({ ...form, under_repair: v })}
              />
              <Toggle label="Шинэ ажилтны өрөө" value={form.is_new_hire_room} onChange={(v) => setForm({ ...form, is_new_hire_room: v })} />
              <Toggle label="Идэвхтэй" hint="Идэвхгүй өрөөнд оноохгүй, нийт багтаамжид тооцохгүй" value={form.active} onChange={(v) => setForm({ ...form, active: v })} />
            </View>
          ) : (
            <View style={[styles.infoGrid, { borderColor: t.border }]}>
              <Info k="Багтаамж" v={`${room.room_size} ор`} />
              <Info k="Хос ээлж" v={room.allowed_shifts.length ? room.allowed_shifts.join('+') : 'Ээлжгүй'} />
              <Info k="Хэн байрлах" v={room.occupant_kind} />
              <Info k="Компани" v={room.company ?? '—'} />
              <Info k="Засвартай" v={room.under_repair ? 'Тийм' : 'Үгүй'} />
              <Info k="Шинэ ажилтны" v={room.is_new_hire_room ? 'Тийм' : 'Үгүй'} />
              <Info k="Идэвхтэй" v={room.active ? 'Тийм' : 'Үгүй'} />
            </View>
          )}

          <View style={styles.field}>
            <ThemedText type="smallBold">Байрлаж буй ({room.occupants.length})</ThemedText>
            {room.occupants.length === 0 ? (
              <ThemedText type="small" themeColor="textSecondary">
                Энэ өдөр хүнгүй.
              </ThemedText>
            ) : (
              room.occupants.map((o) => (
                <Pressable
                  key={o.employee_id}
                  accessibilityRole="link"
                  accessibilityLabel={`${o.surname} ${o.name} — ажилтны хуудас`}
                  onPress={() => openEmployee(o.employee_id)}
                  style={({ pressed }) => [styles.person, { borderColor: t.border, backgroundColor: t.background }, pressed && { opacity: 0.7 }]}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <ThemedText type="smallBold" numberOfLines={1}>
                      {[o.surname, o.name].filter(Boolean).join(' ')}
                    </ThemedText>
                    <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                      {o.emp_code ?? 'ID-гүй'} · Ээлж {o.shift_code ?? '—'}
                    </ThemedText>
                  </View>
                  <View style={[styles.code, { backgroundColor: t.backgroundElement }]}>
                    <ThemedText type="smallBold">{o.code}</ThemedText>
                  </View>
                  <ThemedText type="default" themeColor="textSecondary">
                    ›
                  </ThemedText>
                </Pressable>
              ))
            )}
          </View>
        </>
      ) : null}
    </Sheet>
  );
}

function Info({ k, v }: { k: string; v: string }) {
  return (
    <View style={styles.info}>
      <ThemedText type="small" themeColor="textSecondary">
        {k}
      </ThemedText>
      <ThemedText type="smallBold" numberOfLines={1}>
        {v}
      </ThemedText>
    </View>
  );
}

function Toggle({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) {
  const t = useTheme();
  return (
    <View style={styles.toggle}>
      <View style={{ flex: 1 }}>
        <ThemedText type="small">{label}</ThemedText>
        {hint ? (
          <ThemedText type="small" themeColor="textSecondary" style={{ fontSize: 12 }}>
            {hint}
          </ThemedText>
        ) : null}
      </View>
      <Switch value={value} onValueChange={onChange} accessibilityLabel={label} trackColor={{ true: t.tint, false: t.border }} />
    </View>
  );
}

const styles = StyleSheet.create({
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    flexWrap: 'wrap',
  },
  badge: {
    paddingHorizontal: Spacing.two,
    paddingVertical: 2,
    borderRadius: 6,
  },
  infoGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    borderWidth: 1,
    borderRadius: 10,
    padding: Spacing.two,
    rowGap: Spacing.two,
  },
  info: { width: '50%', paddingHorizontal: Spacing.one },
  form: { gap: Spacing.three - 4 },
  field: { gap: Spacing.two },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  toggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    minHeight: 44,
  },
  person: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderWidth: 1,
    borderRadius: 10,
    padding: Spacing.two + 2,
    minHeight: 52,
  },
  code: { paddingHorizontal: Spacing.two, paddingVertical: 2, borderRadius: 6 },
});

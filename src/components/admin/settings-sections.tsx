/**
 * Тохиргооны хэсгүүд (PRD §5, §6 #11): өрөө (самбарын RoomSheet — PATCH /api/rooms/:room_no, 409), өдрийн код,
 * ээлжийн код, ээлжийн хуваарь, жолоочийн төрөл (PUT /api/settings/*). Хадгалсны дараа `reloadSettings()`.
 * Тохиргооны PUT гэрээнд `expected_updated_at` алга → 409 шалгалтгүй (өрөөнийх л шалгана).
 */
import { useMemo, useState } from 'react';
import { StyleSheet, Switch, View } from 'react-native';

import { api, reloadSettings, useApi, useDevice } from '@/api';
import { RoomSheet } from '@/components/board/room-sheet';
import { AsyncView, useConfirm, useToast, useWrite } from '@/components/feedback';
import { isIsoDateString, ubToday } from '@/components/format';
import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Chip } from '@/components/ui/chip';
import { Sheet } from '@/components/ui/sheet';
import { TextField } from '@/components/ui/text-field';
import { Spacing } from '@/constants/theme';
import type { DriverTypeDto, OccupantKind, SettingsResponse, ShiftCodeDto, ShiftScheduleDto, StayCodeDto, WriteResult } from '@/domain/types/api';
import { useTheme } from '@/hooks/use-theme';

/** Хадгалах нийтлэг урсгал: useWrite + тохиргоог дахин татах; өөрчлөлтгүй бол мэдэгдэнэ. */
function useSave() {
  const { run, busy } = useWrite();
  const toast = useToast();
  const save = async (fn: () => Promise<WriteResult>, success: string) => {
    const res = await run(fn);
    if (!res) return false;
    if (res.change_ids.length) toast.success(success);
    else toast.show('Өөрчлөлт алга');
    await reloadSettings();
    return true;
  };
  return { save, busy };
}

function Toggle({ label, value, onChange, hint }: { label: string; value: boolean; onChange: (v: boolean) => void; hint?: string }) {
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

function Row({ title, sub, onPress, muted }: { title: string; sub: string; onPress: () => void; muted?: boolean }) {
  return (
    <Card onPress={onPress} accessibilityLabel={`${title} засах`} style={muted ? { opacity: 0.6 } : undefined}>
      <View style={styles.rowHead}>
        <ThemedText type="smallBold" style={{ flex: 1 }} numberOfLines={1}>
          {title}
        </ThemedText>
        <ThemedText type="default" themeColor="textSecondary">
          ›
        </ThemedText>
      </View>
      <ThemedText type="small" themeColor="textSecondary" numberOfLines={2}>
        {sub}
      </ThemedText>
    </Card>
  );
}

// ───────── Өрөө ─────────

export function RoomsSection() {
  const date = ubToday();
  const rooms = useApi('GET /api/rooms', { query: { date } });
  const [q, setQ] = useState('');
  const [block, setBlock] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const blocks = useMemo(() => [...new Set((rooms.data?.rooms ?? []).map((r) => r.block_no))], [rooms.data]);
  const room = rooms.data?.rooms.find((r) => r.room_no === open) ?? null;
  return (
    <View style={styles.section}>
      <TextField value={q} onChangeText={setQ} placeholder="Өрөөний дугаар" accessibilityLabel="Өрөө хайх" inputMode="numeric" />
      <View style={styles.chips}>
        <Chip label="Бүх блок" selected={!block} onPress={() => setBlock(null)} />
        {blocks.map((b) => (
          <Chip key={b} label={`${b}-р блок`} selected={block === b} onPress={() => setBlock(block === b ? null : b)} />
        ))}
      </View>
      <AsyncView state={rooms} isEmpty={(d) => d.rooms.length === 0} empty={{ title: 'Өрөө бүртгэлгүй' }}>
        {(d) => {
          const list = d.rooms.filter((r) => (!block || r.block_no === block) && (!q.trim() || r.room_no.includes(q.trim())));
          return (
            <View style={styles.list}>
              <ThemedText type="small" themeColor="textSecondary">
                {list.length} өрөө · нийт {d.totals.capacity} ор (идэвхтэй)
              </ThemedText>
              {list.map((r) => (
                <Row
                  key={r.room_no}
                  title={`${r.room_no} · ${r.room_size} ор`}
                  muted={!r.active}
                  sub={[
                    r.allowed_shifts.length ? r.allowed_shifts.join('+') : 'Ээлжгүй',
                    r.occupant_kind,
                    r.company,
                    r.is_new_hire_room && 'Шинэ ажилтны',
                    r.under_repair && 'Засвартай',
                    !r.active && 'Идэвхгүй',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  onPress={() => setOpen(r.room_no)}
                />
              ))}
            </View>
          );
        }}
      </AsyncView>
      <RoomSheet room={room} date={date} onClose={() => setOpen(null)} onSaved={rooms.reload} />
    </View>
  );
}

// ───────── Өдрийн код ─────────

const FLAGS = [
  ['breakfast', 'Өглөөний хоол'],
  ['lunch', 'Өдрийн хоол'],
  ['dinner', 'Оройн хоол'],
  ['bed_night', 'Ор хоног'],
] as const;

export function StayCodesSection({ settings }: { settings: SettingsResponse }) {
  const [edit, setEdit] = useState<StayCodeDto | 'new' | null>(null);
  return (
    <View style={styles.section}>
      <ThemedText type="small" themeColor="textSecondary">
        Код бүрийн хоол, ор хоногийн тооцоо (PRD §2.2). Өөрчилбөл самбар, тайлан шууд энэ тохиргоогоор тооцно.
      </ThemedText>
      {settings.stay_codes.map((c) => (
        <Row
          key={c.code}
          title={`${c.code} · ${c.label}`}
          sub={FLAGS.filter(([k]) => c[k]).map(([, l]) => l).join(', ') || 'Хоолгүй, ор хоноггүй'}
          onPress={() => setEdit(c)}
        />
      ))}
      <Button variant="secondary" title="Шинэ өдрийн код" onPress={() => setEdit('new')} />
      {edit ? <StayCodeSheet code={edit === 'new' ? null : edit} existing={settings.stay_codes.map((c) => c.code)} onClose={() => setEdit(null)} /> : null}
    </View>
  );
}

function StayCodeSheet({ code, existing, onClose }: { code: StayCodeDto | null; existing: string[]; onClose: () => void }) {
  const device = useDevice();
  const { save, busy } = useSave();
  const [key, setKey] = useState(code?.code ?? '');
  const [label, setLabel] = useState(code?.label ?? '');
  const [flags, setFlags] = useState<Record<(typeof FLAGS)[number][0], boolean>>({
    breakfast: !!code?.breakfast,
    lunch: !!code?.lunch,
    dinner: !!code?.dinner,
    bed_night: !!code?.bed_night,
  });
  const k = key.trim().toUpperCase();
  const keyErr = code ? null : !/^[A-Z0-9]{1,10}$/.test(k) ? 'Латин үсэг, тоо (≤10)' : existing.includes(k) ? 'Ийм код бий' : null;
  const submit = async () => {
    const ok = await save(
      () =>
        api('PUT /api/settings/stay-codes/:code', {
          params: { code: code?.code ?? k },
          body: { device, label: label.trim(), ...Object.fromEntries(FLAGS.map(([f]) => [f, flags[f] ? 1 : 0])) },
        }),
      `Өдрийн код ${code?.code ?? k} хадгалагдлаа`,
    );
    if (ok) onClose();
  };
  return (
    <Sheet
      visible
      title={code ? `Өдрийн код ${code.code}` : 'Шинэ өдрийн код'}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" title="Болих" onPress={onClose} disabled={busy} />
          <Button title="Хадгалах" onPress={submit} loading={busy} disabled={!!keyErr || !label.trim()} />
        </>
      }>
      {!code ? <TextField label="Код" value={key} onChangeText={setKey} autoCapitalize="characters" error={key ? keyErr : null} placeholder="жнь R4" /> : null}
      <TextField label="Тайлбар" value={label} onChangeText={setLabel} />
      {FLAGS.map(([f, l]) => (
        <Toggle key={f} label={l} value={flags[f]} onChange={(v) => setFlags((x) => ({ ...x, [f]: v }))} />
      ))}
    </Sheet>
  );
}

// ───────── Ээлжийн код ─────────

const KINDS: OccupantKind[] = ['үндсэн', 'туслан', 'зочин'];

export function ShiftCodesSection({ settings }: { settings: SettingsResponse }) {
  const [edit, setEdit] = useState<ShiftCodeDto | 'new' | null>(null);
  return (
    <View style={styles.section}>
      <ThemedText type="small" themeColor="textSecondary">
        Ээлж ба ангиллын код (PRD §2.5). Импортод танигдаагүй код ирвэл энд нэмнэ.
      </ThemedText>
      {settings.shift_codes.map((c) => (
        <Row
          key={c.code}
          title={`${c.code} · ${c.label}`}
          muted={!c.active}
          sub={[c.kind, c.has_schedule ? 'Хуваарьтай' : 'Хуваарьгүй', c.fixed_room && `Өрөө ${c.fixed_room}`, !c.active && 'Идэвхгүй'].filter(Boolean).join(' · ')}
          onPress={() => setEdit(c)}
        />
      ))}
      <Button variant="secondary" title="Шинэ ээлжийн код" onPress={() => setEdit('new')} />
      {edit ? <ShiftCodeSheet code={edit === 'new' ? null : edit} existing={settings.shift_codes.map((c) => c.code)} onClose={() => setEdit(null)} /> : null}
    </View>
  );
}

function ShiftCodeSheet({ code, existing, onClose }: { code: ShiftCodeDto | null; existing: string[]; onClose: () => void }) {
  const device = useDevice();
  const { save, busy } = useSave();
  const [key, setKey] = useState(code?.code ?? '');
  const [label, setLabel] = useState(code?.label ?? '');
  const [kind, setKind] = useState(code?.kind ?? 'үндсэн');
  const [hasSchedule, setHasSchedule] = useState(code?.has_schedule ?? false);
  const [fixedRoom, setFixedRoom] = useState(code?.fixed_room ?? '');
  const [active, setActive] = useState(code?.active ?? true);
  const k = key.trim().toUpperCase();
  const keyErr = code ? null : !/^[A-Z0-9]{1,20}$/.test(k) ? 'Латин үсэг, тоо' : existing.includes(k) ? 'Ийм код бий' : null;
  const submit = async () => {
    const body = {
      device,
      label: label.trim(),
      kind,
      has_schedule: hasSchedule,
      fixed_room: fixedRoom.trim() || null,
      active,
    };
    // Байгаа кодонд зөвхөн өөрчлөгдсөн талбар
    if (code) {
      if (body.label === code.label) delete (body as Partial<typeof body>).label;
      if (body.kind === code.kind) delete (body as Partial<typeof body>).kind;
      if (body.has_schedule === code.has_schedule) delete (body as Partial<typeof body>).has_schedule;
      if (body.fixed_room === code.fixed_room) delete (body as Partial<typeof body>).fixed_room;
      if (body.active === code.active) delete (body as Partial<typeof body>).active;
    }
    const ok = await save(() => api('PUT /api/settings/shift-codes/:code', { params: { code: code?.code ?? k }, body }), `Ээлжийн код ${code?.code ?? k} хадгалагдлаа`);
    if (ok) onClose();
  };
  return (
    <Sheet
      visible
      title={code ? `Ээлжийн код ${code.code}` : 'Шинэ ээлжийн код'}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" title="Болих" onPress={onClose} disabled={busy} />
          <Button title="Хадгалах" onPress={submit} loading={busy} disabled={!!keyErr || !label.trim()} />
        </>
      }>
      {!code ? <TextField label="Код" value={key} onChangeText={setKey} autoCapitalize="characters" error={key ? keyErr : null} placeholder="жнь E" /> : null}
      <TextField label="Тайлбар" value={label} onChangeText={setLabel} />
      <View style={styles.field}>
        <ThemedText type="small" themeColor="textSecondary">
          Төрөл
        </ThemedText>
        <View style={styles.chips}>
          {KINDS.map((x) => (
            <Chip key={x} label={x} selected={kind === x} onPress={() => setKind(x)} />
          ))}
        </View>
      </View>
      <Toggle label="Хуваарьтай (28 хоногийн мөчлөг)" value={hasSchedule} onChange={setHasSchedule} hint="Хуваарийг «Хуваарь» хэсэгт тохируулна" />
      <TextField label="Тогтмол өрөө (хоосон = үгүй)" value={fixedRoom} onChangeText={setFixedRoom} inputMode="numeric" placeholder="жнь 912" />
      <Toggle label="Идэвхтэй" value={active} onChange={setActive} />
    </Sheet>
  );
}

// ───────── Ээлжийн хуваарь ─────────

export function ScheduleSection({ settings }: { settings: SettingsResponse }) {
  const [edit, setEdit] = useState<ShiftScheduleDto | 'new' | null>(null);
  const scheduled = settings.shift_codes.filter((c) => c.has_schedule && c.active).map((c) => c.code);
  const missing = scheduled.filter((c) => !settings.shift_schedule.some((s) => s.shift_code === c));
  return (
    <View style={styles.section}>
      <ThemedText type="small" themeColor="textSecondary">
        Ээлж бүрийн ирэх өдөр (эхлэл), мөчлөг, кемпт байх хоног (PRD §3). Автомат бөглөлт үүгээр тооцно.
      </ThemedText>
      {settings.shift_schedule.map((s) => (
        <Row
          key={s.shift_code}
          title={`${s.shift_code} ээлж`}
          sub={`Эхлэл ${s.anchor_in_date} · ${s.cycle_days} хоногийн мөчлөг · ${s.onsite_days} хоног кемпт`}
          onPress={() => setEdit(s)}
        />
      ))}
      {missing.length ? <Button variant="secondary" title={`Хуваарь нэмэх (${missing.join(', ')})`} onPress={() => setEdit('new')} /> : null}
      {edit ? <ScheduleSheet schedule={edit === 'new' ? null : edit} codes={missing} onClose={() => setEdit(null)} /> : null}
    </View>
  );
}

function ScheduleSheet({ schedule, codes, onClose }: { schedule: ShiftScheduleDto | null; codes: string[]; onClose: () => void }) {
  const device = useDevice();
  const confirm = useConfirm();
  const { save, busy } = useSave();
  const [code, setCode] = useState(schedule?.shift_code ?? codes[0] ?? '');
  const [anchor, setAnchor] = useState(schedule?.anchor_in_date ?? '');
  const [cycle, setCycle] = useState(String(schedule?.cycle_days ?? 28));
  const [onsite, setOnsite] = useState(String(schedule?.onsite_days ?? 14));
  const [recompute, setRecompute] = useState(false);
  const c = Number(cycle);
  const o = Number(onsite);
  const err = !isIsoDateString(anchor)
    ? 'Эхлэх огноо YYYY-MM-DD'
    : !Number.isInteger(c) || c < 2 || c > 366
      ? 'Мөчлөг 2–366 хоног'
      : !Number.isInteger(o) || o < 0 || o > c
        ? 'Кемпт байх хоног 0–мөчлөг'
        : null;
  const submit = async () => {
    if (
      recompute &&
      !(await confirm({
        title: 'Ирээдүйн өдрүүдийг дахин бодох уу?',
        message: `${code} ээлжийн ажилтнуудын автомат бөглөсөн өдрүүд шинэ хуваариар солигдоно. Гараар зассан өдөр хэвээр үлдэнэ.`,
        confirmText: 'Дахин бодох',
      }))
    )
      return;
    const ok = await save(
      () =>
        api('PUT /api/settings/shift-schedule/:shift_code', {
          params: { shift_code: code },
          body: { device, anchor_in_date: anchor, cycle_days: c, onsite_days: o, ...(recompute ? { recompute_future: true } : {}) },
        }),
      `${code} ээлжийн хуваарь хадгалагдлаа`,
    );
    if (ok) onClose();
  };
  return (
    <Sheet
      visible
      title={schedule ? `${schedule.shift_code} ээлжийн хуваарь` : 'Хуваарь нэмэх'}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" title="Болих" onPress={onClose} disabled={busy} />
          <Button title="Хадгалах" onPress={submit} loading={busy} disabled={!!err || !code} />
        </>
      }>
      {!schedule ? (
        <View style={styles.chips}>
          {codes.map((x) => (
            <Chip key={x} label={x} selected={code === x} onPress={() => setCode(x)} />
          ))}
        </View>
      ) : null}
      <TextField label="Ирэх өдөр (мөчлөгийн эхлэл)" value={anchor} onChangeText={setAnchor} placeholder="YYYY-MM-DD" />
      <TextField label="Мөчлөг (хоног)" value={cycle} onChangeText={(v) => setCycle(v.replace(/\D/g, ''))} inputMode="numeric" />
      <TextField label="Кемпт байх (хоног)" value={onsite} onChangeText={(v) => setOnsite(v.replace(/\D/g, ''))} inputMode="numeric" error={err} />
      <Toggle label="Ирээдүйн автомат өдрүүдийг дахин бодох" value={recompute} onChange={setRecompute} hint="Гараар зассан өдрийг хөндөхгүй" />
    </Sheet>
  );
}

// ───────── Жолооч ─────────

export function DriversSection({ settings }: { settings: SettingsResponse }) {
  const [edit, setEdit] = useState<DriverTypeDto | null>(null);
  return (
    <View style={styles.section}>
      <ThemedText type="small" themeColor="textSecondary">
        Ээлжийн автобусны жолоочийн төрөл ба өрөө (PRD §2.9). Тоог ээлж солилцооны импортын дараа эсвэл ээлж солих өдрийн самбараас оруулна.
      </ThemedText>
      {settings.driver_types.length === 0 ? (
        <ThemedText type="small" themeColor="textSecondary">
          Жолоочийн төрөл алга.
        </ThemedText>
      ) : (
        settings.driver_types.map((d) => <Row key={d.id} title={d.label} muted={!d.active} sub={`Өрөө ${d.room_no} · ${d.active ? 'Идэвхтэй' : 'Идэвхгүй'}`} onPress={() => setEdit(d)} />)
      )}
      {edit ? <DriverSheet driver={edit} onClose={() => setEdit(null)} /> : null}
    </View>
  );
}

function DriverSheet({ driver, onClose }: { driver: DriverTypeDto; onClose: () => void }) {
  const device = useDevice();
  const { save, busy } = useSave();
  const [label, setLabel] = useState(driver.label);
  const [room, setRoom] = useState(driver.room_no);
  const [active, setActive] = useState(driver.active);
  const submit = async () => {
    const body = {
      device,
      ...(label.trim() !== driver.label ? { label: label.trim() } : {}),
      ...(room.trim() !== driver.room_no ? { room_no: room.trim() } : {}),
      ...(active !== driver.active ? { active } : {}),
    };
    const ok = await save(() => api('PUT /api/settings/driver-types/:id', { params: { id: driver.id }, body }), `«${label.trim()}» хадгалагдлаа`);
    if (ok) onClose();
  };
  return (
    <Sheet
      visible
      title={`Жолоочийн төрөл · ${driver.label}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" title="Болих" onPress={onClose} disabled={busy} />
          <Button title="Хадгалах" onPress={submit} loading={busy} disabled={!label.trim() || !room.trim()} />
        </>
      }>
      <TextField label="Нэр" value={label} onChangeText={setLabel} />
      <TextField label="Өрөө" value={room} onChangeText={setRoom} inputMode="numeric" />
      <Toggle label="Идэвхтэй" value={active} onChange={setActive} />
      <ThemedText type="small" themeColor="textSecondary">
        Шинэ жолоочийн төрөл нэмэх боломж одоогоор алга (зөвхөн засна).
      </ThemedText>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  section: { gap: Spacing.two },
  list: { gap: Spacing.two },
  rowHead: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  field: { gap: Spacing.two },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, minHeight: 44 },
});

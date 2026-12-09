/**
 * Синкийн дэлгэрэнгүй + зөрчлийн жагсаалт (A08-2, PRD §6.1).
 *  - kind `conflict`: талбар бүрээр серверийн утга (хэн, хэзээ) vs миний утга → «Серверийнхийг үлдээх» / «Миний утгаар».
 *  - kind `rejected`: серверийн алдааны тайлбар; over_capacity бол «Миний утгаар» = нэмэлт ортойгоор дахин илгээнэ.
 */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useToast } from '@/components/feedback';
import { ubDateTime } from '@/components/format';
import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Sheet } from '@/components/ui/sheet';
import { Spacing } from '@/constants/theme';
import type { ConflictItem, SyncOp } from '@/domain/types/api';
import { flush, resolveConflict } from '@/offline/offline-client';
import type { SyncIssue } from '@/offline/sync-engine';
import { useSyncState } from '@/offline/use-sync-state';

const ROUTE_LABEL: Record<SyncOp['route'], string> = {
  'PATCH /api/employees/:id': 'Ажилтны мэдээлэл',
  'POST /api/employees': 'Шинэ ажилтан',
  'PUT /api/employees/:id/stays': 'Өдрийн код',
  'POST /api/stays/arrivals': 'Ирсэн бүртгэл',
  'POST /api/stays/departures': 'Явсан бүртгэл',
  'POST /api/stays/room-move': 'Өрөө солих',
};

const FIELD_LABEL: Record<string, string> = {
  code: 'Код',
  room_no: 'Өрөө',
  emp_code: 'ID',
  surname: 'Овог',
  name: 'Нэр',
  job_position: 'Албан тушаал',
  shift_code: 'Ээлж',
  phone: 'Утас',
  department: 'Хэлтэс',
  active: 'Төлөв',
  updated_at: 'Засвар',
};

function opTarget(op: SyncOp): string {
  switch (op.route) {
    case 'PATCH /api/employees/:id':
    case 'PUT /api/employees/:id/stays':
      return `ажилтан #${op.params.id}`;
    case 'POST /api/stays/room-move':
      return `ажилтан #${op.body.employee_id} → ${op.body.new_room_no}`;
    case 'POST /api/stays/arrivals':
    case 'POST /api/stays/departures':
      return `${op.body.date} · ${op.body.code} · ${op.body.employees.length} ажилтан`;
    case 'POST /api/employees':
      return [op.body.surname, op.body.name].filter(Boolean).join(' ');
    default:
      return '';
  }
}

function serverLine(c: ConflictItem): string {
  const meta = [c.server_device, c.server_updated_at ? ubDateTime(c.server_updated_at) : null].filter(Boolean).join(', ');
  return `Сервер: «${c.server_value ?? '—'}»${meta ? ` (${meta})` : ''}`;
}

export function SyncSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const s = useSyncState();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  const act = async (issue: SyncIssue, action: 'keep_server' | 'retry_mine') => {
    setBusy(`${issue.id}:${action}`);
    try {
      const overCapacity = issue.kind === 'rejected' && issue.error?.code === 'over_capacity';
      await resolveConflict(issue.id, action, action === 'retry_mine' && overCapacity ? { body: { allow_over_capacity: true } } : undefined);
      toast.show(action === 'keep_server' ? 'Серверийн утга үлдлээ' : 'Таны утгаар дахин илгээлээ', 'info');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Алдаа гарлаа.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Sheet visible={visible} title="Синк ба зөрчил" onClose={onClose}>
      <Card>
        <ThemedText type="small">
          {s.online ? 'Сүлжээтэй' : 'Сүлжээгүй — засварууд төхөөрөмжид хадгалагдаж, сүлжээ сэргэхэд илгээгдэнэ.'}
        </ThemedText>
        <ThemedText type="small" themeColor={s.pendingCount ? 'warning' : 'textSecondary'}>
          {s.pendingCount ? `${s.pendingCount} засвар хүлээгдэж байна` : 'Хүлээгдэж буй засвар алга'}
          {s.syncing ? ' · илгээж байна…' : ''}
        </ThemedText>
        {s.authRequired ? (
          <ThemedText type="small" themeColor="danger">
            Дахин нэвтэрнэ үү — нэвтэрсний дараа засварууд илгээгдэнэ.
          </ThemedText>
        ) : null}
        {s.error ? (
          <ThemedText type="small" themeColor="danger">
            Сүүлийн алдаа: {s.error.message}
          </ThemedText>
        ) : null}
        <ThemedText type="small" themeColor="textSecondary">
          Сүүлд илгээсэн: {s.lastSyncAt ? ubDateTime(s.lastSyncAt) : '—'}
        </ThemedText>
        {s.online && s.pendingCount > 0 && !s.authRequired ? (
          <View style={styles.row}>
            <Button small variant="secondary" title="Одоо илгээх" loading={s.syncing} onPress={() => void flush()} />
          </View>
        ) : null}
      </Card>

      <ThemedText type="smallBold">{s.conflicts.length ? `Зөрчил (${s.conflicts.length})` : 'Зөрчил алга'}</ThemedText>
      {s.conflicts.map((issue) => {
        const overCapacity = issue.kind === 'rejected' && issue.error?.code === 'over_capacity';
        return (
          <Card key={issue.id}>
            <ThemedText type="smallBold">
              {ROUTE_LABEL[issue.op.route] ?? issue.op.route} · {opTarget(issue.op)}
            </ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              Таны засвар: {ubDateTime(issue.op.queued_at || issue.at)} ({issue.device})
            </ThemedText>
            {issue.kind === 'conflict' ? (
              <>
                <ThemedText type="small" themeColor="warning">
                  {issue.conflict?.error.message ?? 'Өөр төхөөрөмж энэ мөрийг өөрчилсөн.'}
                </ThemedText>
                {(issue.conflict?.conflicts ?? []).map((c, i) => (
                  <View key={i} style={styles.item}>
                    <ThemedText type="small">
                      {[c.date, c.room_no ? `өрөө ${c.room_no}` : null, FIELD_LABEL[c.field] ?? c.field].filter(Boolean).join(' · ')}
                    </ThemedText>
                    <ThemedText type="small" themeColor="textSecondary">
                      {serverLine(c)}
                    </ThemedText>
                    <ThemedText type="small">Таных: «{c.your_value ?? '—'}»</ThemedText>
                  </View>
                ))}
              </>
            ) : (
              <ThemedText type="small" themeColor="danger">
                {issue.error?.message ?? 'Сервер хүлээж авсангүй.'}
              </ThemedText>
            )}
            <View style={styles.row}>
              <Button
                small
                variant="secondary"
                title={issue.kind === 'conflict' || overCapacity ? 'Серверийнхийг үлдээх' : 'Хаях'}
                disabled={!!busy}
                loading={busy === `${issue.id}:keep_server`}
                onPress={() => act(issue, 'keep_server')}
              />
              <Button
                small
                title={issue.kind === 'conflict' || overCapacity ? 'Миний утгаар' : 'Дахин илгээх'}
                disabled={!!busy}
                loading={busy === `${issue.id}:retry_mine`}
                onPress={() => act(issue, 'retry_mine')}
              />
            </View>
            {overCapacity ? (
              <ThemedText type="small" themeColor="textSecondary">
                «Миний утгаар» = нэмэлт ор тавьж оруулна.
              </ThemedText>
            ) : null}
          </Card>
        );
      })}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', gap: Spacing.two, marginTop: Spacing.two },
  item: { borderLeftWidth: 3, borderLeftColor: '#8884', paddingLeft: Spacing.two, gap: 2 },
});

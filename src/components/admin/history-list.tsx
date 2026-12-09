/**
 * Түүхийн жагсаалтын хэсгүүд: cursor-оор хуудаслах hook («Цааш»), өөрчлөлтийн мөр (буцаах товчтой),
 * импортын жагсаалт (түүхээр шүүх, бүхэлд нь буцаах).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { api, errorMessage } from '@/api';
import { ubDateTime } from '@/components/format';
import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Spacing } from '@/constants/theme';
import type { ChangeLogDto, HistoryQuery, ImportDto } from '@/domain/types/api';
import { useTheme } from '@/hooks/use-theme';

import { describeChange, SOURCE_LABEL } from './history-format';

const LIMIT = 50;

export interface PagedHistory {
  items: ChangeLogDto[];
  loading: boolean;
  error: string | null;
  hasMore: boolean;
  loadMore: () => void;
  reload: () => void;
}

/** GET /api/history — эхний хуудас query солигдоход, «Цааш» = next_cursor. */
export function usePagedHistory(query: Omit<HistoryQuery, 'cursor' | 'limit'>): PagedHistory {
  const key = JSON.stringify(query);
  const [items, setItems] = useState<ChangeLogDto[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const ctrl = useRef<AbortController | null>(null);

  const load = useCallback(
    async (after: string | null) => {
      ctrl.current?.abort();
      const c = new AbortController();
      ctrl.current = c;
      setLoading(true);
      setError(null);
      try {
        const res = await api('GET /api/history', { query: { ...(JSON.parse(key) as HistoryQuery), limit: LIMIT, ...(after ? { cursor: after } : {}) }, signal: c.signal });
        if (c.signal.aborted) return;
        setItems((xs) => (after ? [...xs, ...res.items] : res.items));
        setCursor(res.next_cursor);
      } catch (e) {
        if (c.signal.aborted || (e as Error)?.name === 'AbortError') return;
        setError(errorMessage(e));
      } finally {
        if (!c.signal.aborted) setLoading(false);
      }
    },
    [key],
  );

  useEffect(() => {
    setItems([]);
    setCursor(null);
    void load(null);
    return () => ctrl.current?.abort();
  }, [load, tick]);

  return {
    items,
    loading,
    error,
    hasMore: cursor !== null,
    loadMore: () => cursor && !loading && void load(cursor),
    reload: () => setTick((t) => t + 1),
  };
}

export function ChangeRow({ c, onUndo, undoLabel = 'Буцаах', onEmployee, busy }: { c: ChangeLogDto; onUndo?: () => void; undoLabel?: string; onEmployee?: () => void; busy?: boolean }) {
  const t = useTheme();
  const v = describeChange(c);
  return (
    <Card style={[styles.row, c.undone && { opacity: 0.6 }]}>
      <View style={styles.head}>
        <ThemedText type="small" style={styles.title} numberOfLines={2}>
          {v.title}
        </ThemedText>
        {c.undone ? (
          <View style={[styles.badge, { backgroundColor: t.backgroundElement }]}>
            <ThemedText type="small" themeColor="textSecondary">
              Буцаагдсан
            </ThemedText>
          </View>
        ) : null}
      </View>
      {c.employee_label ? (
        <ThemedText type="small" themeColor="tint" onPress={onEmployee} accessibilityRole={onEmployee ? 'link' : undefined}>
          {c.employee_label}
        </ThemedText>
      ) : null}
      {v.lines.filter(Boolean).map((l, i) => (
        <ThemedText key={i} type="small" style={styles.line}>
          {l}
        </ThemedText>
      ))}
      <View style={styles.foot}>
        <ThemedText type="small" themeColor="textSecondary" style={{ flex: 1 }}>
          {ubDateTime(c.at)} · {c.device ?? 'төхөөрөмж тодорхойгүй'} · {SOURCE_LABEL[c.source] ?? c.source}
          {c.import_id ? ` · импорт #${c.import_id}` : ''}
        </ThemedText>
        {onUndo ? <Button small variant="ghost" title={undoLabel} onPress={onUndo} disabled={busy} accessibilityLabel={`${undoLabel}: ${v.title}`} /> : null}
      </View>
    </Card>
  );
}

const KIND = { attendance: 'Ирц', shiftchange: 'Ээлж солилцоо' } as const;

export function ImportRow({ i, selected, onSelect, onUndo, busy }: { i: ImportDto; selected: boolean; onSelect: () => void; onUndo?: () => void; busy?: boolean }) {
  const t = useTheme();
  return (
    <Card style={[styles.row, selected && { borderColor: t.tint, borderWidth: 2 }, i.undone && { opacity: 0.6 }]}>
      <View style={styles.head}>
        <ThemedText type="small" style={styles.title} numberOfLines={1}>
          #{i.id} · {i.file_name}
        </ThemedText>
        {i.undone ? (
          <View style={[styles.badge, { backgroundColor: t.backgroundElement }]}>
            <ThemedText type="small" themeColor="textSecondary">
              Буцаагдсан
            </ThemedText>
          </View>
        ) : null}
      </View>
      <ThemedText type="small" themeColor="textSecondary">
        {KIND[i.file_kind]}
        {i.month ? ` · ${i.month}` : ''} · {i.rows} мөр · шинэ {i.added} · өөрчлөгдсөн {i.changed} · алгассан {i.skipped} · {ubDateTime(i.at)}
      </ThemedText>
      <View style={styles.actions}>
        <Button small variant={selected ? 'primary' : 'secondary'} title={selected ? 'Шүүлт: энэ импорт' : 'Өөрчлөлтийг харах'} onPress={onSelect} />
        {onUndo ? <Button small variant="danger" title="Импортыг буцаах" onPress={onUndo} disabled={busy} /> : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { gap: Spacing.one },
  head: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  title: { flex: 1, fontWeight: '600' },
  badge: { paddingHorizontal: Spacing.two, paddingVertical: 2, borderRadius: 6 },
  line: { fontVariant: ['tabular-nums'] },
  foot: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two, justifyContent: 'flex-end' },
});

/**
 * Дэлгэц бүрийн ачаалж буй / алдааны / хоосон төлөв (AGENTS §3).
 *   <AsyncView state={rooms} isEmpty={(d) => d.rooms.length === 0} empty={{ title: 'Өрөө алга' }}>
 *     {(d) => <List …/>}
 *   </AsyncView>
 */
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import type { ApiState } from '@/api/use-api';
import { ubDateTime } from '@/components/format';
import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

export function LoadingState({ label = 'Ачаалж байна…' }: { label?: string }) {
  const t = useTheme();
  return (
    <View style={styles.center} accessibilityLabel={label}>
      <ActivityIndicator size="large" color={t.tint} />
      <ThemedText type="small" themeColor="textSecondary">
        {label}
      </ThemedText>
    </View>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View style={styles.center} accessibilityRole="alert">
      <ThemedText type="smallBold" themeColor="danger" style={styles.text}>
        {message}
      </ThemedText>
      {onRetry ? <Button title="Дахин оролдох" variant="secondary" onPress={onRetry} /> : null}
    </View>
  );
}

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: React.ReactNode }) {
  return (
    <View style={styles.center}>
      <ThemedText type="smallBold" style={styles.text}>
        {title}
      </ThemedText>
      {hint ? (
        <ThemedText type="small" themeColor="textSecondary" style={styles.text}>
          {hint}
        </ThemedText>
      ) : null}
      {action}
    </View>
  );
}

/**
 * Офлайн кэшийн тэмдэг (A08-2): «Сүлжээгүй — HH:mm-ийн дата» (УБ цаг) ба илгээгээгүй засвартай бол «Илгээгээгүй засвартай».
 * `AsyncView` автоматаар харуулна; AsyncView-гүй дэлгэцэд `<StaleNotice state={x} />`.
 */
export function StaleNotice({ state }: { state: Pick<ApiState<unknown>, 'stale' | 'cachedAt' | 'pending'> }) {
  const t = useTheme();
  if (!state.stale && !state.pending) return null;
  const at = state.cachedAt ? ubDateTime(state.cachedAt) : null;
  const today = ubDateTime(new Date().toISOString()).slice(0, 10);
  const when = at ? (at.slice(0, 10) === today ? at.slice(11) : `${at.slice(5, 10).replace('-', '/')} ${at.slice(11)}`) : null;
  const parts = [state.stale ? `Сүлжээгүй — ${when ? `${when}-ийн` : 'хадгалсан'} дата` : null, state.pending ? 'Илгээгээгүй засвартай' : null].filter(Boolean);
  return (
    <View
      accessibilityRole="text"
      testID="stale-notice"
      style={[styles.notice, { borderColor: state.stale ? t.warning : t.tint, backgroundColor: t.backgroundElement }]}>
      <ThemedText type="small" themeColor={state.stale ? 'warning' : 'textSecondary'}>
        {parts.join(' · ')}
      </ThemedText>
    </View>
  );
}

export function AsyncView<T>({
  state,
  isEmpty,
  empty,
  loadingLabel,
  children,
}: {
  state: ApiState<T>;
  isEmpty?: (data: T) => boolean;
  empty?: { title: string; hint?: string; action?: React.ReactNode };
  loadingLabel?: string;
  children: (data: T) => React.ReactNode;
}) {
  // Өмнөх дата байвал дахин татах үед хадгална (анивчихгүй); анх л бүтэн ачаалал
  if (state.error && !state.loading) return <ErrorState message={state.error} onRetry={state.reload} />;
  if (state.data === undefined) return state.loading ? <LoadingState label={loadingLabel} /> : null;
  if (isEmpty?.(state.data) && !state.loading)
    return (
      <>
        <StaleNotice state={state} />
        <EmptyState title={empty?.title ?? 'Мэдээлэл алга'} hint={empty?.hint} action={empty?.action} />
      </>
    );
  return (
    <>
      <StaleNotice state={state} />
      {children(state.data)}
    </>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, minHeight: 200, alignItems: 'center', justifyContent: 'center', gap: Spacing.three - 4, padding: Spacing.four },
  text: { textAlign: 'center' },
  notice: { alignSelf: 'flex-start', borderWidth: 1, borderRadius: 8, paddingHorizontal: Spacing.two, paddingVertical: 2 },
});

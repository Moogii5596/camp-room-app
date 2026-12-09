/**
 * Офлайн/синкийн толгойн мөр (A08-2): сүлжээгүй, хүлээгдэж буй засвар, илгээж буй, дахин нэвтрэх, алдаа, зөрчил.
 * Бүх зүйл хэвийн бол нуугдана. Дарахад дэлгэрэнгүй + зөрчлийн жагсаалт (`SyncSheet`).
 */
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { applyUpdate, registerServiceWorker } from '@/offline/register';
import { useSyncState } from '@/offline/use-sync-state';

import { SyncSheet } from './sync-sheet';

export function SyncBar() {
  const s = useSyncState();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const [update, setUpdate] = useState<ServiceWorkerRegistration | null>(null);
  // Static HTML (expo export) нь сүлжээ/дарааллын төлөвгүй — hydration зөрөхгүйн тулд mount-ийн дараа л харуулна
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    void registerServiceWorker({ onUpdateAvailable: setUpdate });
  }, []);

  const conflicts = s.conflicts.length;
  const parts: string[] = [];
  if (!s.online) parts.push('Сүлжээгүй');
  if (s.authRequired) parts.push('Дахин нэвтэрнэ үү');
  if (s.syncing) parts.push('Илгээж байна…');
  if (s.pendingCount > 0) parts.push(`${s.pendingCount} засвар хүлээгдэж байна`);
  if (conflicts > 0) parts.push(`${conflicts} зөрчил — харах`);
  if (s.error && s.online && !s.authRequired && s.error.kind !== 'network') parts.push(s.error.message);

  // Сүүлийн зөрчлийг шийдэхэд мөр нуугдаж болно — нээлттэй цонх хэвээр («Зөрчил алга»)
  const sheet = <SyncSheet visible={open} onClose={() => setOpen(false)} />;
  if (!mounted || (!parts.length && !update)) return open ? sheet : null;
  // Ач холбогдлоор өнгө: зөрчил/нэвтрэлт → улаан, сүлжээгүй/хүлээгдэж буй → шар, бусад → цэнхэр
  const tone = conflicts > 0 || s.authRequired ? t.danger : !s.online || s.pendingCount > 0 || s.error ? t.warning : t.tint;

  return (
    <View style={{ paddingTop: insets.top, backgroundColor: t.background }}>
      {parts.length ? (
        <Pressable
          testID="sync-bar"
          accessibilityRole="button"
          accessibilityLabel={`Синкийн төлөв: ${parts.join(', ')}`}
          onPress={() => setOpen(true)}
          style={({ pressed }) => [styles.bar, { borderColor: tone, backgroundColor: t.backgroundElement }, pressed && { opacity: 0.8 }]}>
          <View style={styles.inner}>
            <View style={[styles.dot, { backgroundColor: tone }]} />
            {s.syncing ? <ActivityIndicator size="small" color={t.tint} /> : null}
            <ThemedText type="small" style={styles.text} numberOfLines={2}>
              {parts.join(' · ')}
            </ThemedText>
            <ThemedText type="small" themeColor="tint">
              Дэлгэрэнгүй
            </ThemedText>
          </View>
        </Pressable>
      ) : null}
      {update ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => applyUpdate(update)}
          style={[styles.bar, { borderColor: t.tint, backgroundColor: t.backgroundElement }]}>
          <View style={styles.inner}>
            <ThemedText type="small" style={styles.text}>
              Шинэ хувилбар бэлэн.
            </ThemedText>
            <ThemedText type="smallBold" themeColor="tint">
              Шинэчлэх
            </ThemedText>
          </View>
        </Pressable>
      ) : null}
      {sheet}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { borderBottomWidth: 2, paddingHorizontal: Spacing.three, paddingVertical: Spacing.one + 2, alignItems: 'center' },
  inner: { width: '100%', maxWidth: MaxContentWidth, flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  dot: { width: 10, height: 10, borderRadius: 5 },
  text: { flex: 1 },
});

/**
 * Үндсэн бүрхүүл (A05-1): provider-ууд (toast, confirm, нэвтрэлт), нэвтрээгүй бол нэвтрэх дэлгэц,
 * нэвтэрсэн бол доод таб: Самбар (board) · Ажилтан (employees) · Тайлан (reports) · Бусад (admin).
 */
import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { API_MOCK, AuthProvider, api, getDevice, useAuth } from '@/api';
import { LoginScreen } from '@/components/auth/login-screen';
import { ConfirmProvider, LoadingState, ToastProvider } from '@/components/feedback';
import { SyncBar } from '@/components/sync/sync-bar';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { initInstallPrompt } from '@/offline/install';
import { initOffline, resumeAfterLogin } from '@/offline/offline-client';

// A08-2: офлайн кэш + засварын дараалал (IndexedDB), синк `/api/sync`-ээр (api() → 401 бол нэвтрэх дэлгэц)
initOffline({ getDevice, transport: (body) => api('POST /api/sync', { body }) });
// A08-1: Chrome/Edge-ийн «Апп суулгах» үйл явдлыг эрт барина (InstallGuide «Бусад»-д)
initInstallPrompt();

type IconName = React.ComponentProps<typeof Ionicons>['name'];
const icon =
  (name: IconName, active: IconName) =>
  ({ focused, color, size }: { focused: boolean; color: import("react-native").ColorValue; size: number }) => <Ionicons name={focused ? active : name} color={color as string} size={size} />;

function AppTabs() {
  const t = useTheme();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: t.tint,
        tabBarInactiveTintColor: t.textSecondary,
        tabBarStyle: { backgroundColor: t.background, borderTopColor: t.border, height: 64, paddingTop: 4, paddingBottom: 8 },
        tabBarLabelStyle: { fontSize: 12 },
      }}>
      <Tabs.Screen name="(board)" options={{ title: 'Самбар', tabBarIcon: icon('grid-outline', 'grid') }} />
      <Tabs.Screen name="(employees)" options={{ title: 'Ажилтан', tabBarIcon: icon('people-outline', 'people') }} />
      <Tabs.Screen name="(reports)" options={{ title: 'Тайлан', tabBarIcon: icon('document-text-outline', 'document-text') }} />
      <Tabs.Screen name="(admin)" options={{ title: 'Бусад', tabBarIcon: icon('menu-outline', 'menu') }} />
    </Tabs>
  );
}

function Gate() {
  const { status } = useAuth();
  // Гарсан/401-ийн дараа дахин нэвтэрвэл зогссон дарааллыг үргэлжлүүлнэ
  const prev = useRef(status);
  useEffect(() => {
    if (prev.current === 'signed_out' && status === 'signed_in') void resumeAfterLogin();
    prev.current = status;
  }, [status]);
  if (status === 'loading') return <LoadingState label="Нэвтрэлтийг шалгаж байна…" />;
  if (status === 'signed_out') return <LoginScreen />;
  return <AppTabs />;
}

function MockBadge() {
  const t = useTheme();
  if (!API_MOCK) return null;
  return (
    <View pointerEvents="none" style={[styles.mock, { backgroundColor: t.warning }]}>
      <ThemedText type="small" style={styles.mockText}>
        MOCK өгөгдөл
      </ThemedText>
    </View>
  );
}

export default function RootLayout() {
  const t = useTheme();
  return (
    <SafeAreaProvider>
      <View style={[styles.root, { backgroundColor: t.background }]}>
        <ToastProvider>
          <ConfirmProvider>
            <AuthProvider>
              <SyncBar />
              <Gate />
            </AuthProvider>
          </ConfirmProvider>
        </ToastProvider>
        <MockBadge />
      </View>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  mock: { position: 'absolute', right: 6, bottom: 62, paddingHorizontal: 6, borderRadius: 6, opacity: 0.85 },
  mockText: { fontSize: 10, lineHeight: 14, color: '#000' },
});

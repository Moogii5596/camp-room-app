/**
 * «Бусад»: цэс (импорт, түүх, тохиргоо — тус бүр тусдаа файл), төхөөрөмжийн нэр (change_log.device), гарах.
 */
import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { API_MOCK, errorMessage, setDevice, useAuth, useDevice } from '@/api';
import { LogoutOfflineError } from '@/api/logout';
import { useConfirm, useToast } from '@/components/feedback';
import { Screen } from '@/components/screen';
import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { TextField } from '@/components/ui/text-field';
import { Spacing } from '@/constants/theme';
import { getSyncState } from '@/offline/offline-client';
import { InstallGuide } from '@/offline/InstallGuide';

const MENU = [
  { href: '/import', title: 'Импорт', hint: 'Ирц эсвэл ээлж солилцооны Excel файл оруулах' },
  { href: '/history', title: 'Өөрчлөлтийн түүх', hint: 'Хэн, хэзээ, юуг өөрчилсөн · буцаах' },
  { href: '/settings', title: 'Тохиргоо', hint: 'Өрөө, өдрийн код, ээлж, хуваарь, жолооч' },
] as const;

export default function MoreScreen() {
  const device = useDevice();
  const [name, setName] = useState(device);
  const { logout } = useAuth();
  const confirm = useConfirm();
  const toast = useToast();

  return (
    <Screen title="Бусад" scroll>
      <Card>
        <TextField label="Төхөөрөмжийн нэр" value={name} onChangeText={setName} hint="Өөрчлөлтийн түүхэнд «хэн зассан» гэж энэ нэр гарна." />
        <View style={styles.actions}>
          <Button
            small
            title="Хадгалах"
            disabled={!name.trim() || name.trim() === device}
            onPress={() => {
              setDevice(name);
              toast.success('Төхөөрөмжийн нэр хадгалагдлаа');
            }}
          />
        </View>
      </Card>
      <View style={styles.menu}>
        {MENU.map((m) => (
          <Card key={m.href} onPress={() => router.push(m.href)} accessibilityLabel={m.title}>
            <View style={styles.menuRow}>
              <View style={{ flex: 1 }}>
                <ThemedText type="smallBold">{m.title}</ThemedText>
                <ThemedText type="small" themeColor="textSecondary">
                  {m.hint}
                </ThemedText>
              </View>
              <ThemedText type="default" themeColor="textSecondary">
                ›
              </ThemedText>
            </View>
          </Card>
        ))}
      </View>
      <InstallGuide showOnDesktop />
      {API_MOCK ? (
        <Card>
          <ThemedText type="smallBold">Mock горим</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Өгөгдөл туршилтынх (санах ойд). Хуудсыг дахин ачаалахад анхны төлөвтөө буцна.
          </ThemedText>
        </Card>
      ) : null}
      <Button
        variant="danger"
        title="Гарах"
        onPress={async () => {
          // Гарахад төхөөрөмж дээрх офлайн өгөгдөл (синк хийгдээгүй засвар орно) устна
          const pending = getSyncState().pendingCount;
          const message =
            pending > 0
              ? `Синк хийгдээгүй ${pending} өөрчлөлт устна. Гарах уу?`
              : 'Дахин нэвтрэхэд нууц үг шаардлагатай.';
          if (!(await confirm({ title: 'Гарах уу?', message, confirmText: 'Гарах', destructive: true }))) return;
          try {
            await logout();
          } catch (e) {
            // Сүлжээгүй → «Сүлжээгүй үед гарах боломжгүй…»; нэвтэрсэн хэвээр үлдэнэ
            toast.error(e instanceof LogoutOfflineError ? e.message : errorMessage(e));
          }
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: Spacing.two },
  menu: { gap: Spacing.two },
  menuRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
});

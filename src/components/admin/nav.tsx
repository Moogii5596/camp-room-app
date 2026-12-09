/** «Бусад»-ын дэд дэлгэцүүдийн буцах товч (түүхгүй бол /more руу). */
import { router } from 'expo-router';
import { Pressable, StyleSheet } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';

export function AdminBack() {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Бусад руу буцах"
      onPress={() => (router.canGoBack() ? router.back() : router.replace('/more'))}
      style={({ pressed }) => [styles.back, pressed && { opacity: 0.6 }]}>
      <ThemedText type="smallBold" themeColor="tint">
        ‹ Бусад
      </ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  back: { minHeight: 40, justifyContent: 'center', paddingHorizontal: Spacing.one },
});

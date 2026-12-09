// «Утсанд суулгах» заавар (PRD §6.2). Вэб дээр л харагдана; суулгасан (standalone) үед нуугдана.
import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

import { getInstallState, initInstallPrompt, onInstallStateChange, promptInstall, type InstallState } from './install';

export type InstallGuideProps = {
  /** Компьютер дээр ч харуулах эсэх (анхдагч: зөвхөн утас). */
  showOnDesktop?: boolean;
};

export function InstallGuide({ showOnDesktop = false }: InstallGuideProps) {
  const theme = useTheme();
  const [state, setState] = useState<InstallState | null>(null);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    initInstallPrompt();
    const refresh = () => setState(getInstallState());
    refresh();
    return onInstallStateChange(refresh);
  }, []);

  if (!state || state.standalone || state.installed) return null;
  if (state.platform === 'desktop' && !showOnDesktop && !state.canPrompt) return null;

  const steps = stepsFor(state.platform, state.canPrompt);

  return (
    <ThemedView type="backgroundElement" style={styles.box}>
      <ThemedText type="smallBold">Утсанд суулгах</ThemedText>
      {steps.map((s, i) => (
        <ThemedText key={i} type="small" themeColor="textSecondary">
          {steps.length > 1 ? `${i + 1}. ${s}` : s}
        </ThemedText>
      ))}
      {state.canPrompt && (
        <Pressable
          accessibilityRole="button"
          onPress={() => void promptInstall()}
          style={[styles.button, { backgroundColor: theme.tint }]}>
          <ThemedText type="smallBold" style={styles.buttonText}>
            Апп суулгах
          </ThemedText>
        </Pressable>
      )}
    </ThemedView>
  );
}

function stepsFor(platform: InstallState['platform'], canPrompt: boolean): string[] {
  switch (platform) {
    case 'ios-safari':
      return ['Доод талын «Хуваалцах» (□↑) товчийг дарна.', '«Add to Home Screen» (Нүүр дэлгэцэд нэмэх)-ийг сонгоно.', '«Add» дарна.'];
    case 'ios-other':
      return ['Энэ хуудсыг Safari-д нээнэ.', 'Хуваалцах (□↑) → «Add to Home Screen».'];
    case 'android-chrome':
      return canPrompt
        ? ['Доорх «Апп суулгах» товчийг дарна.']
        : ['Chrome-ийн цэс (⋮) → «Апп суулгах» (эсвэл «Нүүр дэлгэцэд нэмэх»).'];
    case 'android-other':
      return ['Энэ хуудсыг Chrome-д нээнэ.', 'Chrome-ийн цэс (⋮) → «Апп суулгах».'];
    default:
      return canPrompt
        ? ['Доорх «Апп суулгах» товчийг дарна.']
        : ['Хаягийн мөрний баруун талын суулгах (⊕) товчийг дарна.'];
  }
}

const styles = StyleSheet.create({
  box: {
    borderRadius: 12,
    padding: Spacing.three,
    gap: Spacing.one,
  },
  button: {
    marginTop: Spacing.two,
    alignSelf: 'flex-start',
    borderRadius: 8,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.three,
  },
  buttonText: { color: '#FFFFFF' },
});

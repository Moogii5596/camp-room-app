import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

export interface SheetProps {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  /** Доод талын товчнууд (хадгалах/болих) */
  footer?: React.ReactNode;
}

/** Доороос гарах цонх (утсанд) — компьютерт голд. Вэбд Esc / гадна дарж хаана. */
export function Sheet({ visible, title, onClose, children, footer }: SheetProps) {
  const t = useTheme();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Хаах" />
        <View style={[styles.sheet, { backgroundColor: t.background }]}>
          <View style={[styles.header, { borderColor: t.border }]}>
            <ThemedText type="smallBold" style={styles.title} numberOfLines={2}>
              {title}
            </ThemedText>
            <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Хаах" style={styles.close}>
              <ThemedText type="default" themeColor="textSecondary">
                ✕
              </ThemedText>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
          {footer ? <View style={[styles.footer, { borderColor: t.border }]}>{footer}</View> : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end', alignItems: 'center' },
  sheet: {
    width: '100%',
    maxWidth: MaxContentWidth,
    maxHeight: '90%',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    overflow: 'hidden',
  },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: Spacing.three, paddingVertical: Spacing.two + 4, borderBottomWidth: 1 },
  title: { flex: 1, fontSize: 17 },
  close: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  body: { padding: Spacing.three, gap: Spacing.three },
  footer: { flexDirection: 'row', gap: Spacing.two, padding: Spacing.three, borderTopWidth: 1, justifyContent: 'flex-end', flexWrap: 'wrap' },
});

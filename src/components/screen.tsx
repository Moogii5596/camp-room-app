/** Дэлгэцийн үндсэн хүрээ: дээд гарчиг + баруун талын үйлдэл, агуулга MaxContentWidth-ээр голлоно. */
import { ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

export function Screen({
  title,
  subtitle,
  right,
  children,
  scroll = false,
  contentStyle,
  maxWidth = MaxContentWidth,
}: {
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
  children: React.ReactNode;
  /** true = бүх агуулга ScrollView-д (FlatList-гүй дэлгэцэд) */
  scroll?: boolean;
  contentStyle?: StyleProp<ViewStyle>;
  /** Агуулгын дээд өргөн (самбар өргөн дэлгэцэнд илүү) */
  maxWidth?: number;
}) {
  const t = useTheme();
  const body = <View style={[styles.content, { maxWidth }, contentStyle]}>{children}</View>;
  return (
    <SafeAreaView edges={['top']} style={[styles.root, { backgroundColor: t.backgroundElement }]}>
      <View style={[styles.header, { backgroundColor: t.background, borderColor: t.border }]}>
        <View style={[styles.headerInner, { maxWidth }]}>
          <View style={{ flex: 1 }}>
            <ThemedText type="smallBold" style={styles.title} numberOfLines={1}>
              {title}
            </ThemedText>
            {subtitle ? (
              <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                {subtitle}
              </ThemedText>
            ) : null}
          </View>
          {right}
        </View>
      </View>
      {scroll ? <ScrollView contentContainerStyle={styles.scroll}>{body}</ScrollView> : body}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { borderBottomWidth: 1, paddingHorizontal: Spacing.three, paddingVertical: Spacing.two + 2, alignItems: 'center' },
  headerInner: { width: '100%', maxWidth: MaxContentWidth, flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  title: { fontSize: 20, lineHeight: 26 },
  scroll: { flexGrow: 1, alignItems: 'center' },
  content: { flex: 1, width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center', padding: Spacing.three, gap: Spacing.three },
});

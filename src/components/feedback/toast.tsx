/**
 * Нийтлэг toast (вэбд `Alert.alert` ажиллахгүй — AGENTS §2). `useToast().show('Хадгаллаа')`.
 */
import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

export type ToastKind = 'success' | 'error' | 'info' | 'warning';
interface ToastItem {
  id: number;
  message: string;
  kind: ToastKind;
}
interface ToastApi {
  show: (message: string, kind?: ToastKind, ms?: number) => void;
  success: (message: string) => void;
  error: (message: string) => void;
  warning: (message: string) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const t = useTheme();
  const insets = useSafeAreaInsets();

  const dismiss = useCallback((id: number) => setItems((xs) => xs.filter((x) => x.id !== id)), []);
  const show = useCallback(
    (message: string, kind: ToastKind = 'info', ms?: number) => {
      const id = nextId.current++;
      setItems((xs) => [...xs.slice(-2), { id, message, kind }]);
      setTimeout(() => dismiss(id), ms ?? (kind === 'error' ? 6000 : 3000));
    },
    [dismiss],
  );
  const api = useMemo<ToastApi>(
    () => ({ show, success: (m) => show(m, 'success'), error: (m) => show(m, 'error'), warning: (m) => show(m, 'warning', 5000) }),
    [show],
  );
  const color = { success: t.success, error: t.danger, warning: t.warning, info: t.tint };

  return (
    <ToastContext.Provider value={api}>
      {children}
      <View pointerEvents="box-none" style={[styles.host, { top: insets.top + Spacing.two }]}>
        {items.map((it) => (
          <Pressable
            key={it.id}
            onPress={() => dismiss(it.id)}
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            style={[styles.toast, { backgroundColor: t.text, borderLeftColor: color[it.kind] }]}>
            <ThemedText type="small" style={{ color: t.background }}>
              {it.message}
            </ThemedText>
          </Pressable>
        ))}
      </View>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const v = useContext(ToastContext);
  if (!v) throw new Error('useToast: ToastProvider алга');
  return v;
}

const styles = StyleSheet.create({
  host: { position: 'absolute', left: 0, right: 0, alignItems: 'center', gap: Spacing.two, paddingHorizontal: Spacing.three, zIndex: 1000 },
  toast: {
    width: '100%',
    maxWidth: MaxContentWidth / 1.6,
    paddingVertical: Spacing.two + 2,
    paddingHorizontal: Spacing.three,
    borderRadius: 10,
    borderLeftWidth: 5,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
});

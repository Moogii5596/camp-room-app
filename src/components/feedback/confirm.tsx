/**
 * Нийтлэг баталгаажуулах цонх (`Alert.alert`-ийн оронд, вэб + native).
 *   const confirm = useConfirm();
 *   if (await confirm({ title: 'Явуулах уу?', message: '…', confirmText: 'Тийм', destructive: true })) …
 */
import React, { createContext, useCallback, useContext, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

export interface ConfirmOptions {
  title: string;
  message?: string | React.ReactNode;
  confirmText?: string;
  cancelText?: string;
  destructive?: boolean;
  /** false = зөвхөн «Ойлголоо» товч (мэдээлэл) */
  cancellable?: boolean;
}

type ConfirmFn = (opts: ConfirmOptions) => Promise<boolean>;
const ConfirmContext = createContext<ConfirmFn | null>(null);

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [opts, setOpts] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<((v: boolean) => void) | null>(null);
  const t = useTheme();

  const confirm = useCallback<ConfirmFn>(
    (o) =>
      new Promise<boolean>((resolve) => {
        resolver.current?.(false);
        resolver.current = resolve;
        setOpts(o);
      }),
    [],
  );
  const close = (v: boolean) => {
    resolver.current?.(v);
    resolver.current = null;
    setOpts(null);
  };
  const cancellable = opts?.cancellable !== false;

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {/* Нээх үед л mount: вэбд сүүлд mount болсон Modal дээр гардаг → Sheet-ийн дээр харагдана */}
      {opts ? (
      <Modal visible transparent animationType="fade" onRequestClose={() => close(false)}>
        <View style={styles.overlay}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => cancellable && close(false)} accessibilityLabel="Болих" />
          <View style={[styles.box, { backgroundColor: t.background }]} accessibilityRole="alert">
            <ThemedText type="smallBold" style={styles.title}>
              {opts?.title}
            </ThemedText>
            {typeof opts?.message === 'string' ? (
              <ThemedText type="small" themeColor="textSecondary">
                {opts.message}
              </ThemedText>
            ) : (
              opts?.message
            )}
            <View style={styles.actions}>
              {cancellable ? <Button variant="secondary" title={opts?.cancelText ?? 'Болих'} onPress={() => close(false)} /> : null}
              <Button
                variant={opts?.destructive ? 'danger' : 'primary'}
                title={opts?.confirmText ?? (cancellable ? 'Тийм' : 'Ойлголоо')}
                onPress={() => close(true)}
              />
            </View>
          </View>
        </View>
      </Modal>
      ) : null}
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): ConfirmFn {
  const v = useContext(ConfirmContext);
  if (!v) throw new Error('useConfirm: ConfirmProvider алга');
  return v;
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', padding: Spacing.three },
  box: { width: '100%', maxWidth: 420, borderRadius: 14, padding: Spacing.three + 4, gap: Spacing.three - 4 },
  title: { fontSize: 18, lineHeight: 24 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: Spacing.two, marginTop: Spacing.two, flexWrap: 'wrap' },
});

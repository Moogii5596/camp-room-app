/**
 * Нэвтрэх дэлгэц (PRD §4.1, A01-2 гэрээ). Нэг түр нэр/нууц үг + Turnstile.
 */
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, StyleSheet, View } from 'react-native';

import { ApiError, errorMessage, useAuth } from '@/api';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/text-field';
import { Spacing } from '@/constants/theme';

import { Turnstile } from './turnstile';

export function LoginScreen() {
  const { login, turnstileSiteKey, error: meError, refresh } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resetKey, setResetKey] = useState(0);

  const needsTurnstile = !!turnstileSiteKey;
  const canSubmit = username.trim() && password && (!needsTurnstile || token) && !busy;

  const submit = async () => {
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      await login({ username: username.trim(), password, turnstile_token: token ?? '' });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'rate_limited') {
        const s = Number(e.details?.retry_after_s ?? 0);
        setError(`Олон буруу оролдлого. ${s ? `${Math.ceil(s / 60)} минутын дараа` : 'Түр хүлээгээд'} дахин оролдоно уу.`);
      } else if (e instanceof ApiError && e.code === 'invalid_credentials') setError('Нэр эсвэл нууц үг буруу.');
      else setError(errorMessage(e));
      setToken(null);
      setResetKey((k) => k + 1); // Turnstile токен нэг удаагийнх
    } finally {
      setBusy(false);
    }
  };

  return (
    <ThemedView style={styles.root}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.center}>
        <ThemedView type="backgroundElement" style={styles.card}>
          <ThemedText type="subtitle" style={styles.title}>
            Кемпийн бүртгэл
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Нэвтэрч орно уу.
          </ThemedText>
          <TextField label="Нэвтрэх нэр" value={username} onChangeText={setUsername} autoCapitalize="none" autoComplete="username" autoCorrect={false} />
          <TextField
            label="Нууц үг"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="current-password"
            onSubmitEditing={submit}
            returnKeyType="go"
          />
          {needsTurnstile ? <Turnstile siteKey={turnstileSiteKey} onToken={setToken} onError={setError} resetKey={resetKey} /> : null}
          {error || meError ? (
            <View accessibilityRole="alert">
              <ThemedText type="small" themeColor="danger">
                {error ?? meError}
              </ThemedText>
            </View>
          ) : null}
          <Button title="Нэвтрэх" onPress={submit} loading={busy} disabled={!canSubmit} />
          {meError ? <Button title="Дахин шалгах" variant="ghost" onPress={refresh} /> : null}
        </ThemedView>
      </KeyboardAvoidingView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: Spacing.three },
  card: { width: '100%', maxWidth: 380, borderRadius: 16, padding: Spacing.four, gap: Spacing.three },
  title: { fontSize: 26, lineHeight: 32 },
});

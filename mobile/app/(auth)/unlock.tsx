import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '../../components/ui/Button';
import { THEME, brandWordmark } from '../../constants/theme';
import { useAuthStore } from '../../store/authStore';

export default function UnlockScreen() {
  const router = useRouter();
  const {
    unlockWithBiometrics,
    continueWithoutBiometrics,
    isLoading,
    biometricLabel,
    needsUnlock,
    isAuthenticated,
  } = useAuthStore();
  const [triedAuto, setTriedAuto] = useState(false);

  useEffect(() => {
    if (isAuthenticated) {
      router.replace('/(tabs)/home');
    }
  }, [isAuthenticated, router]);

  useEffect(() => {
    if (!needsUnlock || triedAuto) return;
    setTriedAuto(true);
    unlockWithBiometrics().then((ok) => {
      if (ok) router.replace('/(tabs)/home');
    });
  }, [needsUnlock, triedAuto, unlockWithBiometrics, router]);

  const handleUnlock = async () => {
    const ok = await unlockWithBiometrics();
    if (ok) router.replace('/(tabs)/home');
  };

  const handleUsePassword = async () => {
    await continueWithoutBiometrics();
    router.replace('/(auth)/login');
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.content}>
        <Text style={styles.logo}>MyClosetPal</Text>
        <Text style={styles.title}>Welcome back</Text>
        <Text style={styles.subtitle}>
          Unlock with {biometricLabel} to continue where you left off.
        </Text>

        <Button
          title={`Unlock with ${biometricLabel}`}
          onPress={handleUnlock}
          loading={isLoading}
          variant="editorial"
          style={styles.primary}
        />
        <Button
          title="Use password or social sign-in"
          onPress={handleUsePassword}
          disabled={isLoading}
          variant="editorialOutline"
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: THEME.editorial.background,
  },
  content: {
    flex: 1,
    padding: 24,
    justifyContent: 'center',
  },
  logo: {
    ...brandWordmark(36),
    textAlign: 'center',
    marginBottom: 24,
  },
  title: {
    fontSize: 22,
    fontWeight: '600',
    color: THEME.brand.ink,
    textAlign: 'center',
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 15,
    color: THEME.editorial.textMuted,
    textAlign: 'center',
    marginBottom: 32,
    lineHeight: 22,
  },
  primary: {
    marginBottom: 12,
  },
});

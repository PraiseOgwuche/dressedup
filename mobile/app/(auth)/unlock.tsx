import React, { useEffect } from 'react';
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
    biometricUnlockEnabled,
    loadUser,
    error,
    isAuthenticated,
  } = useAuthStore();

  useEffect(() => {
    if (isAuthenticated) {
      router.replace('/(tabs)/home');
    }
  }, [isAuthenticated, router]);

  // Face ID was already asked for at launch, so wait for a tap before asking again.
  const handleUnlock = async () => {
    if (biometricUnlockEnabled) await unlockWithBiometrics();
    else await loadUser();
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
          {error ??
            (biometricUnlockEnabled
              ? `Unlock with ${biometricLabel} to continue where you left off.`
              : 'Try again to continue where you left off.')}
        </Text>

        <Button
          title={biometricUnlockEnabled ? `Unlock with ${biometricLabel}` : 'Try again'}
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

import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';

const ENABLED_KEY = 'biometric_unlock_enabled';
const PROMPT_SEEN_KEY = 'biometric_prompt_seen';

export async function isBiometricAvailable(): Promise<boolean> {
  try {
    const hasHardware = await LocalAuthentication.hasHardwareAsync();
    if (!hasHardware) return false;
    const enrolled = await LocalAuthentication.isEnrolledAsync();
    return enrolled;
  } catch {
    return false;
  }
}

export async function getBiometricLabel(): Promise<string> {
  try {
    const types = await LocalAuthentication.supportedAuthenticationTypesAsync();
    if (types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION)) {
      return 'Face ID';
    }
    if (types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT)) {
      return 'Touch ID';
    }
  } catch {
    // fall through
  }
  return 'Biometrics';
}

export async function authenticateWithBiometrics(
  reason = 'Unlock MyClosetPal',
): Promise<boolean> {
  try {
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage: reason,
      cancelLabel: 'Cancel',
      disableDeviceFallback: false,
    });
    return result.success;
  } catch {
    return false;
  }
}

export async function isBiometricUnlockEnabled(): Promise<boolean> {
  const value = await SecureStore.getItemAsync(ENABLED_KEY);
  return value === '1';
}

export async function setBiometricUnlockEnabled(enabled: boolean): Promise<void> {
  await SecureStore.setItemAsync(ENABLED_KEY, enabled ? '1' : '0');
}

export async function hasSeenBiometricPrompt(): Promise<boolean> {
  const value = await SecureStore.getItemAsync(PROMPT_SEEN_KEY);
  return value === '1';
}

export async function markBiometricPromptSeen(): Promise<void> {
  await SecureStore.setItemAsync(PROMPT_SEEN_KEY, '1');
}

/** Clear Face ID preference on logout so a new account can enroll fresh. */
export async function clearBiometricPreferences(): Promise<void> {
  await SecureStore.deleteItemAsync(ENABLED_KEY);
  await SecureStore.deleteItemAsync(PROMPT_SEEN_KEY);
}

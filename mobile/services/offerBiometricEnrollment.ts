import { Alert } from 'react-native';

import { useAuthStore } from '../store/authStore';

/** Offer one-time Face ID enrollment after a successful sign-in. */
export async function offerBiometricEnrollmentIfNeeded(): Promise<void> {
  const {
    shouldOfferBiometricEnrollment,
    biometricLabel,
    enableBiometricUnlock,
    declineBiometricEnrollment,
  } = useAuthStore.getState();

  if (!shouldOfferBiometricEnrollment) return;

  return new Promise((resolve) => {
    Alert.alert(
      `Unlock with ${biometricLabel}?`,
      `Use ${biometricLabel} next time to open MyClosetPal without entering your password.`,
      [
        {
          text: 'Not now',
          style: 'cancel',
          onPress: async () => {
            await declineBiometricEnrollment();
            resolve();
          },
        },
        {
          text: 'Enable',
          onPress: async () => {
            try {
              await enableBiometricUnlock();
            } catch (error: any) {
              Alert.alert(
                'Could not enable',
                error?.message || `Confirm ${biometricLabel} and try again from Profile.`,
              );
            }
            resolve();
          },
        },
      ],
    );
  });
}

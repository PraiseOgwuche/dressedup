import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as AppleAuthentication from 'expo-apple-authentication';
import * as Google from 'expo-auth-session/providers/google';
import * as WebBrowser from 'expo-web-browser';
import Svg, { Path } from 'react-native-svg';

import { THEME } from '../constants/theme';

WebBrowser.maybeCompleteAuthSession();

type Props = {
  loading?: boolean;
  onApple: (payload: { identityToken: string; fullName?: string | null }) => Promise<void>;
  onGoogle: (idToken: string) => Promise<void>;
};

function fullNameFromApple(
  name: AppleAuthentication.AppleAuthenticationFullName | null | undefined,
): string | null {
  if (!name) return null;
  const parts = [name.givenName, name.middleName, name.familyName].filter(Boolean);
  const joined = parts.join(' ').trim();
  return joined || null;
}

function GoogleGMark({ size = 18 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48">
      <Path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <Path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <Path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <Path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </Svg>
  );
}

export function SocialAuthButtons({ loading = false, onApple, onGoogle }: Props) {
  const [appleAvailable, setAppleAvailable] = useState(false);
  const [busy, setBusy] = useState<'apple' | 'google' | null>(null);
  const googleClientId =
    process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID?.trim() ||
    process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID?.trim() ||
    '';

  const [request, response, promptAsync] = Google.useIdTokenAuthRequest({
    iosClientId: googleClientId || undefined,
    // Required by the hook; unused when only iosClientId is set for native iOS.
    clientId: googleClientId || 'unused.apps.googleusercontent.com',
  });

  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    AppleAuthentication.isAvailableAsync()
      .then(setAppleAvailable)
      .catch(() => setAppleAvailable(false));
  }, []);

  useEffect(() => {
    if (response?.type !== 'success') return;
    const idToken = response.params.id_token;
    if (!idToken) {
      Alert.alert('Google Sign-In failed', 'No identity token returned.');
      return;
    }
    setBusy('google');
    onGoogle(idToken)
      .catch((error: any) => {
        Alert.alert('Google Sign-In failed', error?.message || 'Please try again.');
      })
      .finally(() => setBusy(null));
  }, [response, onGoogle]);

  const handleApple = async () => {
    setBusy('apple');
    try {
      const credential = await AppleAuthentication.signInAsync({
        requestedScopes: [
          AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
          AppleAuthentication.AppleAuthenticationScope.EMAIL,
        ],
      });
      if (!credential.identityToken) {
        throw new Error('Apple did not return an identity token.');
      }
      await onApple({
        identityToken: credential.identityToken,
        fullName: fullNameFromApple(credential.fullName),
      });
    } catch (error: any) {
      if (error?.code === 'ERR_REQUEST_CANCELED') return;
      Alert.alert('Apple Sign-In failed', error?.message || 'Please try again.');
    } finally {
      setBusy(null);
    }
  };

  const handleGoogle = async () => {
    if (!googleClientId) {
      Alert.alert(
        'Google Sign-In not configured',
        'Set EXPO_PUBLIC_GOOGLE_CLIENT_ID (or EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID) in mobile/.env.',
      );
      return;
    }
    await promptAsync();
  };

  const disabled = loading || busy != null;

  return (
    <View style={styles.wrap}>
      <View style={styles.dividerRow}>
        <View style={styles.rule} />
        <Text style={styles.dividerText}>or continue with</Text>
        <View style={styles.rule} />
      </View>

      {appleAvailable ? (
        <AppleAuthentication.AppleAuthenticationButton
          buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN}
          buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
          cornerRadius={12}
          style={styles.appleButton}
          onPress={handleApple}
        />
      ) : null}

      <Pressable
        onPress={handleGoogle}
        disabled={disabled || !request}
        style={({ pressed }) => [
          styles.googleButton,
          (disabled || !request) && styles.disabled,
          pressed && !disabled && styles.googlePressed,
        ]}
        accessibilityRole="button"
        accessibilityLabel="Continue with Google"
      >
        {busy === 'google' ? (
          <ActivityIndicator color="#1F1F1F" />
        ) : (
          <View style={styles.googleContent}>
            <GoogleGMark />
            <Text style={styles.googleText}>Continue with Google</Text>
          </View>
        )}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: 8, gap: 12 },
  dividerRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginVertical: 8 },
  rule: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: THEME.editorial.border },
  dividerText: {
    fontSize: 12,
    letterSpacing: 0.4,
    textTransform: 'uppercase',
    color: THEME.editorial.textMuted,
  },
  appleButton: { width: '100%', height: 48 },
  googleButton: {
    width: '100%',
    minHeight: 48,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DADCE0',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  googlePressed: {
    backgroundColor: '#F8F9FA',
  },
  googleContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  googleText: {
    fontSize: 16,
    fontWeight: '600',
    color: '#1F1F1F',
    letterSpacing: 0.15,
  },
  disabled: {
    opacity: 0.45,
  },
});

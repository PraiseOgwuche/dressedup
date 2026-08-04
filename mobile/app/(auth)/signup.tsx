import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Alert,
} from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuthStore } from '../../store/authStore';
import { getApiErrorMessage } from '../../services/errors';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { SocialAuthButtons } from '../../components/SocialAuthButtons';
import { THEME, utilityTitle, brandWordmark } from '../../constants/theme';
import { offerBiometricEnrollmentIfNeeded } from '../../services/offerBiometricEnrollment';

export default function SignupScreen() {
  const router = useRouter();
  const { register, loginWithApple, loginWithGoogle, isLoading, error, clearError } = useAuthStore();

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [errors, setErrors] = useState<{
    fullName?: string;
    email?: string;
    password?: string;
    confirmPassword?: string;
  }>({});

  const validate = () => {
    const newErrors: {
      fullName?: string;
      email?: string;
      password?: string;
      confirmPassword?: string;
    } = {};

    if (!fullName) {
      newErrors.fullName = 'Full name is required';
    }

    if (!email) {
      newErrors.email = 'Email is required';
    } else if (!/\S+@\S+\.\S+/.test(email)) {
      newErrors.email = 'Email is invalid';
    }

    if (!password) {
      newErrors.password = 'Password is required';
    } else if (password.length < 6) {
      newErrors.password = 'Password must be at least 6 characters';
    }

    if (!confirmPassword) {
      newErrors.confirmPassword = 'Please confirm your password';
    } else if (password !== confirmPassword) {
      newErrors.confirmPassword = 'Passwords do not match';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const goHomeAfterAuth = async () => {
    await offerBiometricEnrollmentIfNeeded();
    router.replace('/(tabs)/home');
  };

  const handleSignup = async () => {
    if (!validate()) return;

    clearError();
    try {
      await register({
        full_name: fullName,
        email,
        password,
      });
      await goHomeAfterAuth();
    } catch (error: any) {
      Alert.alert('Registration Failed', getApiErrorMessage(error, 'Please try again.'));
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.keyboardView}
      >
        <ScrollView contentContainerStyle={styles.scrollContent}>
          <View style={styles.content}>
            <View style={styles.header}>
              <Text style={styles.logo}>MyClosetPal</Text>
              <Text style={styles.title}>Create account</Text>
              <Text style={styles.subtitle}>Join MyClosetPal today</Text>
            </View>

            <View style={styles.form}>
              <Input
                label="Full Name"
                placeholder="Enter your full name"
                value={fullName}
                onChangeText={setFullName}
                error={errors.fullName}
              />

              <Input
                label="Email"
                placeholder="Enter your email"
                value={email}
                onChangeText={setEmail}
                keyboardType="email-address"
                autoCapitalize="none"
                error={errors.email}
              />

              <Input
                label="Password"
                placeholder="Create a password"
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                error={errors.password}
              />

              <Input
                label="Confirm Password"
                placeholder="Confirm your password"
                value={confirmPassword}
                onChangeText={setConfirmPassword}
                secureTextEntry
                error={errors.confirmPassword}
              />

              {error && (
                <Text style={styles.errorText}>{error}</Text>
              )}

              <Button
                title="Sign Up"
                onPress={handleSignup}
                loading={isLoading}
                variant="editorial"
                style={styles.signupButton}
              />

              <SocialAuthButtons
                loading={isLoading}
                onApple={async ({ identityToken, fullName }) => {
                  clearError();
                  await loginWithApple({ identityToken, fullName });
                  await goHomeAfterAuth();
                }}
                onGoogle={async (idToken) => {
                  clearError();
                  await loginWithGoogle(idToken);
                  await goHomeAfterAuth();
                }}
              />

              <View style={styles.altAuth}>
                <Text style={styles.altAuthPrompt}>Already have an account?</Text>
                <Text style={styles.altAuthLink} onPress={() => router.back()}>
                  Log In
                </Text>
              </View>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: THEME.editorial.background,
  },
  keyboardView: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
  },
  content: {
    flex: 1,
    padding: 24,
    justifyContent: 'center',
  },
  header: {
    alignItems: 'center',
    marginBottom: 48,
  },
  logo: {
    ...brandWordmark(36),
    marginBottom: 16,
  },
  title: {
    ...utilityTitle(24),
    marginTop: 20,
    marginBottom: 6,
  },
  subtitle: {
    fontSize: 15,
    color: THEME.editorial.textMuted,
  },
  form: {
    width: '100%',
  },
  signupButton: {
    marginBottom: 12,
  },
  altAuth: {
    marginTop: 28,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  altAuthPrompt: {
    fontSize: 15,
    color: THEME.editorial.textMuted,
  },
  altAuthLink: {
    fontSize: 15,
    fontWeight: '600',
    color: THEME.brand.ink,
  },
  errorText: {
    color: THEME.shared.error,
    textAlign: 'center',
    marginBottom: 16,
  },
});

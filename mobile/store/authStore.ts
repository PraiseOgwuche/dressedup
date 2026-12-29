import { create } from 'zustand';
import * as SecureStore from 'expo-secure-store';
import { authAPI } from '../services/api';
import { getApiErrorMessage } from '../services/errors';
import {
  authenticateWithBiometrics,
  clearBiometricPreferences,
  getBiometricLabel,
  hasSeenBiometricPrompt,
  isBiometricAvailable,
  isBiometricUnlockEnabled,
  markBiometricPromptSeen,
  setBiometricUnlockEnabled,
} from '../services/biometrics';
import { useClosetStore } from './closetStore';
import { useImportStore } from './importStore';
import { User, LoginCredentials, RegisterData } from '../types';

interface AuthState {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;
  /** Token exists but Face ID gate has not passed yet. */
  needsUnlock: boolean;
  biometricUnlockEnabled: boolean;
  biometricAvailable: boolean;
  biometricLabel: string;
  shouldOfferBiometricEnrollment: boolean;

  login: (credentials: LoginCredentials) => Promise<void>;
  loginWithApple: (payload: { identityToken: string; fullName?: string | null }) => Promise<void>;
  loginWithGoogle: (idToken: string) => Promise<void>;
  register: (data: RegisterData) => Promise<void>;
  logout: () => Promise<void>;
  loadUser: () => Promise<void>;
  unlockWithBiometrics: () => Promise<boolean>;
  continueWithoutBiometrics: () => Promise<void>;
  enableBiometricUnlock: () => Promise<void>;
  disableBiometricUnlock: () => Promise<void>;
  declineBiometricEnrollment: () => Promise<void>;
  refreshBiometricState: () => Promise<void>;
  updateProfile: (changes: Partial<Pick<User, 'full_name' | 'avatar_config'>>) => Promise<void>;
  deleteAccount: () => Promise<void>;
  clearError: () => void;
}

/** Only the server saying so ends a session; a dropped connection doesn't. */
function sessionEnded(error: any): boolean {
  return [401, 403, 404].includes(error?.response?.status);
}

async function afterSuccessfulAuth(
  set: (partial: Partial<AuthState>) => void,
  get: () => AuthState,
) {
  await get().refreshBiometricState();
  const { biometricAvailable, biometricUnlockEnabled } = get();
  const seen = await hasSeenBiometricPrompt();
  set({
    shouldOfferBiometricEnrollment: biometricAvailable && !biometricUnlockEnabled && !seen,
  });
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  isAuthenticated: false,
  isLoading: false,
  error: null,
  needsUnlock: false,
  biometricUnlockEnabled: false,
  biometricAvailable: false,
  biometricLabel: 'Face ID',
  shouldOfferBiometricEnrollment: false,

  refreshBiometricState: async () => {
    const [available, enabled, label] = await Promise.all([
      isBiometricAvailable(),
      isBiometricUnlockEnabled(),
      getBiometricLabel(),
    ]);
    set({
      biometricAvailable: available,
      biometricUnlockEnabled: enabled,
      biometricLabel: label,
    });
  },

  login: async (credentials) => {
    set({ isLoading: true, error: null });
    try {
      const { access_token } = await authAPI.login(credentials);
      await SecureStore.setItemAsync('access_token', access_token);

      const user = await authAPI.getCurrentUser();
      set({ user, isAuthenticated: true, isLoading: false, needsUnlock: false });
      await afterSuccessfulAuth(set, get);
    } catch (error: any) {
      const errorMessage = getApiErrorMessage(error, 'Login failed');
      set({ error: errorMessage, isLoading: false });
      throw error;
    }
  },

  loginWithApple: async ({ identityToken, fullName }) => {
    set({ isLoading: true, error: null });
    try {
      const { access_token } = await authAPI.loginWithApple({
        identity_token: identityToken,
        full_name: fullName ?? undefined,
      });
      await SecureStore.setItemAsync('access_token', access_token);
      const user = await authAPI.getCurrentUser();
      set({ user, isAuthenticated: true, isLoading: false, needsUnlock: false });
      await afterSuccessfulAuth(set, get);
    } catch (error: any) {
      const errorMessage = getApiErrorMessage(error, 'Apple Sign-In failed');
      set({ error: errorMessage, isLoading: false });
      throw error;
    }
  },

  loginWithGoogle: async (idToken) => {
    set({ isLoading: true, error: null });
    try {
      const { access_token } = await authAPI.loginWithGoogle({ id_token: idToken });
      await SecureStore.setItemAsync('access_token', access_token);
      const user = await authAPI.getCurrentUser();
      set({ user, isAuthenticated: true, isLoading: false, needsUnlock: false });
      await afterSuccessfulAuth(set, get);
    } catch (error: any) {
      const errorMessage = getApiErrorMessage(error, 'Google Sign-In failed');
      set({ error: errorMessage, isLoading: false });
      throw error;
    }
  },

  register: async (data) => {
    set({ isLoading: true, error: null });
    try {
      await authAPI.register(data);
      await get().login({
        email: data.email,
        password: data.password,
      });
    } catch (error: any) {
      const errorMessage = getApiErrorMessage(error, 'Registration failed');
      set({ error: errorMessage, isLoading: false });
      throw error;
    }
  },

  logout: async () => {
    await SecureStore.deleteItemAsync('access_token');
    await clearBiometricPreferences();
    // The next person to sign in on this phone starts with their own closet.
    useClosetStore.setState({ items: [], laundry: null });
    useImportStore.getState().reset();
    set({
      user: null,
      isAuthenticated: false,
      error: null,
      needsUnlock: false,
      biometricUnlockEnabled: false,
      shouldOfferBiometricEnrollment: false,
    });
  },

  loadUser: async () => {
    set({ isLoading: true, error: null });
    try {
      await get().refreshBiometricState();
      const token = await SecureStore.getItemAsync('access_token');
      if (!token) {
        set({ isLoading: false, needsUnlock: false, isAuthenticated: false });
        return;
      }

      const biometricOn = await isBiometricUnlockEnabled();
      const available = await isBiometricAvailable();
      if (biometricOn && available) {
        const ok = await authenticateWithBiometrics('Unlock MyClosetPal');
        if (!ok) {
          set({
            isLoading: false,
            isAuthenticated: false,
            needsUnlock: true,
            user: null,
          });
          return;
        }
      }

      const user = await authAPI.getCurrentUser();
      set({
        user,
        isAuthenticated: true,
        isLoading: false,
        needsUnlock: false,
      });
    } catch (error) {
      const offline = !sessionEnded(error);
      if (!offline) await SecureStore.deleteItemAsync('access_token');
      set({
        user: null,
        isAuthenticated: false,
        isLoading: false,
        // Still signed in, just not reachable: the unlock screen offers a retry.
        needsUnlock: offline,
        error: offline ? "Can't reach MyClosetPal. Check your connection and try again." : null,
      });
    }
  },

  unlockWithBiometrics: async () => {
    set({ isLoading: true, error: null });
    try {
      const ok = await authenticateWithBiometrics('Unlock MyClosetPal');
      if (!ok) {
        set({ isLoading: false });
        return false;
      }
      const token = await SecureStore.getItemAsync('access_token');
      if (!token) {
        set({ isLoading: false, needsUnlock: false });
        return false;
      }
      const user = await authAPI.getCurrentUser();
      set({
        user,
        isAuthenticated: true,
        isLoading: false,
        needsUnlock: false,
      });
      return true;
    } catch (error) {
      const offline = !sessionEnded(error);
      if (!offline) await SecureStore.deleteItemAsync('access_token');
      set({
        user: null,
        isAuthenticated: false,
        isLoading: false,
        // Still signed in, just not reachable: the unlock screen offers a retry.
        needsUnlock: offline,
        error: offline ? "Can't reach MyClosetPal. Check your connection and try again." : null,
      });
      return false;
    }
  },

  continueWithoutBiometrics: async () => {
    // Drop the locked session so the user can sign in with password/social.
    // Keep Face ID preference so it applies again after they sign back in.
    await SecureStore.deleteItemAsync('access_token');
    set({
      user: null,
      isAuthenticated: false,
      needsUnlock: false,
      error: null,
    });
  },

  enableBiometricUnlock: async () => {
    const available = await isBiometricAvailable();
    if (!available) {
      throw new Error('Biometrics are not available on this device.');
    }
    const label = await getBiometricLabel();
    const ok = await authenticateWithBiometrics(`Enable ${label} for MyClosetPal`);
    if (!ok) {
      throw new Error(`${label} was not confirmed.`);
    }
    await setBiometricUnlockEnabled(true);
    await markBiometricPromptSeen();
    set({
      biometricUnlockEnabled: true,
      shouldOfferBiometricEnrollment: false,
      biometricLabel: label,
    });
  },

  disableBiometricUnlock: async () => {
    await setBiometricUnlockEnabled(false);
    await markBiometricPromptSeen();
    set({ biometricUnlockEnabled: false, shouldOfferBiometricEnrollment: false });
  },

  declineBiometricEnrollment: async () => {
    await markBiometricPromptSeen();
    set({ shouldOfferBiometricEnrollment: false });
  },

  updateProfile: async (changes) => {
    const user = await authAPI.updateProfile(changes);
    set({ user });
  },

  deleteAccount: async () => {
    await authAPI.deleteAccount();
    await get().logout();
  },

  clearError: () => set({ error: null }),
}));

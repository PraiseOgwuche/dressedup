import { Redirect } from 'expo-router';
import { useAuthStore } from '../store/authStore';

export default function Index() {
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const needsUnlock = useAuthStore((state) => state.needsUnlock);

  if (isAuthenticated) {
    return <Redirect href="/(tabs)/home" />;
  }
  if (needsUnlock) {
    return <Redirect href="/(auth)/unlock" />;
  }
  return <Redirect href="/(auth)/login" />;
}

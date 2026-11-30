import AsyncStorage from '@react-native-async-storage/async-storage'

// The signed-in user's role, remembered on the phone after every successful online
// check, so a collector or technician who is already signed in can open the app with
// no signal (the session itself is already stored on the phone). Keyed by user id, so
// a shared phone never uses another person's role.

const key = (userId: string) => `role-cache:v1:${userId}`
export type CachedRole = 'customer' | 'technician' | 'collector' | 'admin'

export async function rememberRole(userId: string, role: string | null | undefined) {
  if (!role) return
  await AsyncStorage.setItem(key(userId), role).catch(() => {})
}

export async function cachedRole(userId: string): Promise<CachedRole | null> {
  const role = await AsyncStorage.getItem(key(userId)).catch(() => null)
  return role === 'customer' || role === 'technician' || role === 'collector' || role === 'admin' ? role : null
}

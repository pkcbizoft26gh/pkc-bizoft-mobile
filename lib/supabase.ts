import 'react-native-url-polyfill/auto'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { createClient } from '@supabase/supabase-js'

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL
const supabaseKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY

if (!supabaseUrl || !supabaseKey) {
  throw new Error(
    'Missing EXPO_PUBLIC_SUPABASE_URL or EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY. Create .env from .env.example.'
  )
}

export const supabase = createClient(supabaseUrl, supabaseKey, {
  auth: {
    storage: AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false
  },
  // Android's network layer can keep copies of answers; data here must always be fresh.
  global: {
    headers: { 'Cache-Control': 'no-cache, no-store', Pragma: 'no-cache' },
  },
})

// Customer data a collector saves for offline use goes away at every sign-out,
// whichever screen signed them out.
export const OFFLINE_CUSTOMER_LIST_KEY = 'collect-bills:v1'
supabase.auth.onAuthStateChange((event) => {
  if (event === 'SIGNED_OUT') void AsyncStorage.removeItem(OFFLINE_CUSTOMER_LIST_KEY).catch(() => {})
})

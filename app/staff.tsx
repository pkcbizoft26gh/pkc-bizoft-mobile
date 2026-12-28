import { useState } from 'react'
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from 'react-native'
import { router } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'

import { supabase } from '@/lib/supabase'
import { STAFF_SITE_URL } from '@/lib/staffAccount'
import { colors, radii, type } from '@/constants/theme'

// Shown to admin, accounting, inventory and stockman accounts: their work is on the website.
// Signing out here only signs out this phone, so the website stays signed in.
export default function StaffAccountScreen() {
  const [leaving, setLeaving] = useState(false)

  async function signOutHere() {
    setLeaving(true)
    await supabase.auth.signOut({ scope: 'local' }).catch(() => {})
    router.replace('/login')
  }

  return (
    <View style={styles.container}>
      <View style={styles.iconWrap}>
        <Ionicons name="desktop-outline" size={34} color={colors.accent} />
      </View>
      <Text style={styles.title}>This account uses the website</Text>
      <Text style={styles.message}>
        Admin, accounting, inventory and stockman accounts work on the website, bizoftph.com. The app is for customers,
        technicians and collectors.
      </Text>

      <Pressable
        onPress={() => Linking.openURL(STAFF_SITE_URL).catch(() => {})}
        style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
        accessibilityRole="link"
      >
        <Ionicons name="open-outline" size={17} color="#001018" />
        <Text style={styles.primaryText}>Open the website</Text>
      </Pressable>

      <Pressable
        onPress={() => void signOutHere()}
        disabled={leaving}
        style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
        accessibilityRole="button"
      >
        {leaving ? <ActivityIndicator color={colors.text} /> : <Text style={styles.secondaryText}>Sign out of the app</Text>}
      </Pressable>
      <Text style={styles.note}>Signing out here does not sign you out of the website.</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
    backgroundColor: colors.bg,
  },
  iconWrap: {
    width: 76,
    height: 76,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 22,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 38,
    backgroundColor: colors.accentSoft,
  },
  title: { ...type.title, color: colors.text, textAlign: 'center', marginBottom: 10 },
  message: { ...type.body, maxWidth: 340, color: colors.muted, textAlign: 'center', marginBottom: 26 },
  primary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    width: '100%',
    maxWidth: 340,
    minHeight: 50,
    borderRadius: radii.md,
    backgroundColor: colors.accent,
  },
  primaryText: { color: '#001018', fontSize: 15, fontWeight: '800' },
  secondary: {
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    maxWidth: 340,
    minHeight: 50,
    marginTop: 12,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    backgroundColor: colors.card,
  },
  secondaryText: { color: colors.text, fontSize: 15, fontWeight: '700' },
  pressed: { opacity: 0.85 },
  note: { ...type.caption, marginTop: 14, color: colors.muted, textAlign: 'center' },
})

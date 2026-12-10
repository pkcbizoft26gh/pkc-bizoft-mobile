import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import * as ImagePicker from 'expo-image-picker'
import { Ionicons } from '@expo/vector-icons'

import { supabase } from '@/lib/supabase'
import { photoBytes } from '@/lib/photoBytes'
import { peso } from '@/lib/billing'
import { friendlyError } from '@/lib/errors'
import { Alert } from '@/components/AppAlert'
import { colors } from '@/constants/theme'

// Cash installation fee on an installation job: the technician hands the cash to
// Accounting, presses Remit and takes a photo of the money. Accounting sees the photo
// on the pending payment in Payment verification and then verifies it.

type CashRow = {
  submission_id: string
  client_id: string
  amount: number
  remit_proof_path: string | null
  remit_at: string | null
}

/** `refreshKey` reloads it from outside; `onChange` fires after a remit photo is sent. */
export function InstallRemit({ jobId, refreshKey, onChange }: { jobId: string; refreshKey?: number; onChange?: () => void }) {
  const [rows, setRows] = useState<CashRow[]>([])
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('job_install_cash', { p_job: jobId })
    if (!error) setRows((data || []) as CashRow[])
  }, [jobId])

  useEffect(() => {
    void load()
  }, [load, refreshKey])

  async function remit(row: CashRow) {
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync()
      if (!permission.granted) {
        Alert.alert('Camera needed', 'Allow the camera to take the remit photo.')
        return
      }
      // Camera only: a photo from the gallery could be an old one.
      const result = await ImagePicker.launchCameraAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, quality: 0.7 })
      if (result.canceled || !result.assets?.[0]?.uri) return

      setBusy(row.submission_id)
      const { data: session } = await supabase.auth.getSession()
      const uid = session.session?.user.id
      if (!uid) throw new Error('Your session ended. Sign in again, then retry.')
      const bytes = await photoBytes(result.assets[0].uri, 1600, 0.7)
      const path = `${uid}/${row.client_id}/remit-${row.submission_id}-${Date.now()}.jpg`
      const up = await supabase.storage.from('payment-proofs').upload(path, bytes, { contentType: 'image/jpeg', upsert: false })
      if (up.error) throw up.error
      const { error } = await supabase.rpc('set_remit_proof', { p_submission: row.submission_id, p_path: path })
      if (error) throw error
      Alert.alert('Remit sent', 'Accounting can now see your photo and verify the payment.')
      await load()
      onChange?.()
    } catch (err) {
      Alert.alert('Could not send the remit', friendlyError(err, 'Please try again.'))
    } finally {
      setBusy(null)
    }
  }

  if (rows.length === 0) return null

  return (
    <View style={styles.box}>
      {rows.map(row => {
        const sent = !!row.remit_proof_path
        const working = busy === row.submission_id
        return (
          <View key={row.submission_id}>
            <View style={styles.row}>
              <Ionicons name={sent ? 'checkmark-circle' : 'cash-outline'} size={16} color={sent ? colors.success : colors.warning} />
              <Text style={[styles.text, { color: sent ? colors.success : colors.warning }]}>
                {sent
                  ? `Cash installation fee ${peso(row.amount)}: remit photo sent. Waiting for Accounting to verify.`
                  : `Cash installation fee ${peso(row.amount)}: hand the cash to Accounting, then press Remit and take a photo of it.`}
              </Text>
            </View>
            <Pressable
              onPress={() => void remit(row)}
              disabled={working}
              accessibilityRole="button"
              style={({ pressed }) => [styles.button, sent && styles.buttonGhost, (pressed || working) && { opacity: 0.6 }]}
            >
              {working ? (
                <ActivityIndicator size="small" color={sent ? colors.accent : colors.bg} />
              ) : (
                <Ionicons name="camera-outline" size={16} color={sent ? colors.accent : colors.bg} />
              )}
              <Text style={[styles.buttonText, sent && { color: colors.accent }]}>
                {working ? 'Sending…' : sent ? 'Retake remit photo' : 'Remit'}
              </Text>
            </Pressable>
          </View>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  box: { marginTop: 10, gap: 10 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  text: { flex: 1, fontSize: 13, fontWeight: '600' },
  button: {
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: colors.accent,
    borderRadius: 12,
    paddingVertical: 12,
  },
  buttonGhost: { backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.accent },
  buttonText: { color: colors.bg, fontWeight: '800' },
})

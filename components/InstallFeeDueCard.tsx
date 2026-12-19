import React, { useState } from 'react'
import { ActivityIndicator, Image, Pressable, Text, TextInput, View, StyleSheet } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import * as ImagePicker from 'expo-image-picker'

import { Alert } from '@/components/AppAlert'
import { GlassCard } from '@/components/GlassCard'
import { PayQrCard } from '@/components/GcashQrCard'
import { QR_METHODS, QR_WALLETS, type QrMethod } from '@/lib/payQr'
import { supabase } from '@/lib/supabase'
import { photoBytes } from '@/lib/photoBytes'
import { friendlyError } from '@/lib/errors'
import { normalizeMobile, todayPH } from '@/lib/billing'
import { colors, radii } from '@/constants/theme'

function peso(value: number) {
  return `₱${Number(value || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/**
 * Shown on the Payment screen when a customer's line is already installed but the
 * one-time installation fee is still unpaid (their install request sits at
 * "Installed - payment pending" with no payment waiting for Accounting). This can
 * happen when the first install payment was withdrawn or rejected: the normal
 * plan/install payment form is hidden for an active+installed account, so without
 * this card there is no way to pay. Online only (the technician has already left;
 * cash after install goes through a collector, like bill payments).
 */
export function InstallFeeDueCard({
  clientId,
  fee,
  pending,
  onPaid,
}: {
  clientId: string
  fee: number
  pending?: boolean
  onPaid: () => void
}) {
  const [method, setMethod] = useState<QrMethod>('GCash')
  const [reference, setReference] = useState('')
  const [gcashMobile, setGcashMobile] = useState('')
  const [proofUri, setProofUri] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  // Already submitted: just reassure them it is with Accounting.
  if (pending) {
    return (
      <GlassCard style={styles.card}>
        <View style={styles.titleRow}>
          <Ionicons name="time-outline" size={22} color={colors.accent} />
          <Text style={styles.title}>Installation fee submitted</Text>
        </View>
        <Text style={styles.body}>
          Your installation fee of {peso(fee)} is with Accounting for verification. You will get a
          notification once it is confirmed. No need to pay again.
        </Text>
      </GlassCard>
    )
  }

  async function chooseProof() {
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync()
      if (!permission.granted) {
        Alert.alert('Photo permission required', 'Please allow photo access so you can attach your receipt.')
        return
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: false,
        quality: 0.8,
      })
      if (result.canceled || !result.assets?.[0]?.uri) return
      setProofUri(result.assets[0].uri)
    } catch {
      Alert.alert('Unable to select receipt', 'Please try selecting the image again.')
    }
  }

  async function submit() {
    if (!reference.trim()) {
      Alert.alert('Reference required', `Enter the ${QR_WALLETS[method].label} transaction reference number from your receipt.`)
      return
    }
    if (method === 'GCash' && !normalizeMobile(gcashMobile)) {
      Alert.alert('GCash number required', 'Enter the GCash mobile number you paid from.')
      return
    }
    if (!proofUri) {
      Alert.alert('Receipt required', `Attach your ${QR_WALLETS[method].app} receipt so Accounting can check it.`)
      return
    }

    setSubmitting(true)
    try {
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser()
      if (authError) throw authError
      if (!user) throw new Error('Please sign in again.')

      // Proof path must start with the signed-in user's id (the RPC enforces this).
      const arrayBuffer = await photoBytes(proofUri, 1600, 0.7)
      const path = `${user.id}/${clientId}/${Date.now()}-install-fee.jpg`
      const { error: uploadError } = await supabase.storage
        .from('payment-proofs')
        .upload(path, arrayBuffer, { contentType: 'image/jpeg', upsert: false })
      if (uploadError) throw uploadError

      const { error: rpcError } = await supabase.rpc('pay_install_fee', {
        p_client_id: clientId,
        p_payment_method: method,
        p_reference_number: reference.trim(),
        p_gcash_mobile: method === 'GCash' ? normalizeMobile(gcashMobile) : null,
        p_payment_date: todayPH(),
        p_payment_proof_path: path,
      })
      if (rpcError) throw rpcError

      setReference('')
      setGcashMobile('')
      setProofUri(null)
      Alert.alert(
        'Installation fee submitted',
        'Thank you! Accounting will verify your payment and confirm your account. You will get a notification once it is done.',
      )
      onPaid()
    } catch (error) {
      Alert.alert('Could not submit payment', friendlyError(error, 'Please try again.'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <GlassCard style={styles.card}>
      <View style={styles.titleRow}>
        <Ionicons name="alert-circle-outline" size={22} color={colors.accent} />
        <Text style={styles.title}>Installation fee due</Text>
      </View>
      <Text style={styles.body}>
        Your line is installed. Please settle the one-time installation fee of{' '}
        <Text style={styles.amount}>{peso(fee)}</Text> to complete your account. Pay online below, then
        enter the reference and attach your receipt.
      </Text>

      <Text style={styles.label}>PAYMENT METHOD</Text>
      <View style={styles.methodRow}>
        {QR_METHODS.map((m) => {
          const active = method === m
          return (
            <Pressable
              key={m}
              onPress={() => setMethod(m)}
              style={({ pressed }) => [styles.methodChip, active && styles.methodChipActive, pressed && styles.pressed]}
            >
              <Text style={[styles.methodChipText, active && styles.methodChipTextActive]}>{QR_WALLETS[m].label}</Text>
            </Pressable>
          )
        })}
      </View>

      <PayQrCard method={method} amountText={peso(fee)} />

      {method === 'GCash' ? (
        <>
          <Text style={styles.label}>GCASH MOBILE NUMBER YOU PAID FROM</Text>
          <TextInput
            value={gcashMobile}
            onChangeText={setGcashMobile}
            placeholder="09xx xxx xxxx"
            placeholderTextColor={colors.muted}
            keyboardType="phone-pad"
            style={styles.input}
          />
        </>
      ) : null}

      <Text style={styles.label}>{QR_WALLETS[method].label.toUpperCase()} REFERENCE (AFTER PAYMENT)</Text>
      <TextInput
        value={reference}
        onChangeText={setReference}
        placeholder="Reference number"
        placeholderTextColor={colors.muted}
        autoCapitalize="characters"
        style={styles.input}
      />

      <Pressable
        onPress={chooseProof}
        style={({ pressed }) => [styles.proofButton, pressed && styles.pressed]}
      >
        <Ionicons name={proofUri ? 'checkmark-circle' : 'image-outline'} size={20} color={proofUri ? colors.success : colors.accent} />
        <Text style={styles.proofButtonText}>{proofUri ? 'Receipt attached — tap to change' : 'Attach receipt'}</Text>
      </Pressable>
      {proofUri ? <Image source={{ uri: proofUri }} style={styles.preview} resizeMode="cover" /> : null}

      <Pressable
        onPress={() => void submit()}
        disabled={submitting}
        style={({ pressed }) => [styles.submit, (submitting || pressed) && styles.pressed, submitting && styles.submitDisabled]}
      >
        {submitting ? (
          <ActivityIndicator color="#fff" />
        ) : (
          <Text style={styles.submitText}>Submit installation fee · {peso(fee)}</Text>
        )}
      </Pressable>
    </GlassCard>
  )
}

const styles = StyleSheet.create({
  card: { gap: 10, borderColor: colors.accent, borderWidth: 1 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { color: colors.text, fontSize: 17, fontWeight: '800' },
  body: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  amount: { color: colors.text, fontWeight: '900' },
  label: { color: colors.muted, fontSize: 11, fontWeight: '800', letterSpacing: 0.5, marginTop: 6 },
  methodRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  methodChip: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  methodChipActive: { borderColor: colors.accent, backgroundColor: `${colors.accent}1A` },
  methodChipText: { color: colors.muted, fontWeight: '700' },
  methodChipTextActive: { color: colors.text },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: colors.text,
    fontSize: 15,
  },
  proofButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderStyle: 'dashed',
    marginTop: 4,
  },
  proofButtonText: { color: colors.text, fontWeight: '700' },
  preview: { width: '100%', height: 160, borderRadius: radii.md, marginTop: 6 },
  submit: {
    backgroundColor: colors.accent,
    borderRadius: radii.md,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 6,
  },
  submitDisabled: { opacity: 0.7 },
  submitText: { color: '#fff', fontWeight: '800', fontSize: 15 },
  pressed: { opacity: 0.85 },
})

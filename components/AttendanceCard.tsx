import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native'
import { CameraView, useCameraPermissions } from 'expo-camera'
import * as Location from 'expo-location'
import { Ionicons } from '@expo/vector-icons'

import { colors, radii, spacing } from '../constants/theme'
import { supabase } from '@/lib/supabase'
import { friendlyError } from '@/lib/errors'
import { Alert } from '@/components/AppAlert'
import { GlassCard } from '@/components/GlassCard'

// Time in / time out for HR. Two ways:
//  * Scan office QR: the QR posted at the office; the server also checks the phone's
//    GPS is near the office, so a photo of the QR does not work elsewhere.
//  * Field: starting (or ending) the day at a customer; the GPS spot is saved.

type Log = { kind: 'in' | 'out'; method: 'qr' | 'field'; at: string }
type Mine = { timed_in: boolean; work_start: string | null; logs: Log[] }

const time = (iso: string) => new Date(iso).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' })
const isToday = (iso: string) =>
  new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }) === new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' })

function newRef() {
  return `att-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

async function gpsFix() {
  let permission = await Location.getForegroundPermissionsAsync()
  if (permission.status !== 'granted') permission = await Location.requestForegroundPermissionsAsync()
  if (permission.status !== 'granted') throw new Error('Allow location (GPS) for the app to time in or out.')
  const fix = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High })
  return { lat: fix.coords.latitude, lng: fix.coords.longitude, accuracy: fix.coords.accuracy ?? null }
}

export function AttendanceCard() {
  const [mine, setMine] = useState<Mine | null>(null)
  const [busy, setBusy] = useState(false)
  const [scanning, setScanning] = useState<null | 'in' | 'out'>(null)
  const [permission, requestPermission] = useCameraPermissions()
  const scanned = useRef(false)

  const load = useCallback(async () => {
    const { data } = await supabase.rpc('my_attendance', { p_days: 1 })
    if (data) setMine(data as Mine)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function punch(kind: 'in' | 'out', method: 'qr' | 'field', qr: string | null) {
    setBusy(true)
    try {
      const where = await gpsFix()
      const { data, error } = await supabase.rpc('attendance_punch', {
        p_kind: kind,
        p_method: method,
        p_lat: where.lat,
        p_lng: where.lng,
        p_accuracy: where.accuracy,
        p_qr: qr,
        p_client_ref: newRef(),
      })
      if (error) throw error
      const late = Boolean((data as { late?: boolean } | null)?.late)
      Alert.alert(
        kind === 'in' ? 'Timed in' : 'Timed out',
        `${kind === 'in' ? 'Time in' : 'Time out'} at ${time(new Date().toISOString())}${method === 'field' ? ' (field)' : ' (office)'}.` +
          (late ? ' You are late today.' : ''),
      )
      await load()
    } catch (err) {
      Alert.alert('Could not save', friendlyError(err, 'Please try again.'))
    } finally {
      setBusy(false)
    }
  }

  async function openScanner(kind: 'in' | 'out') {
    if (!permission?.granted) {
      const asked = await requestPermission()
      if (!asked.granted) {
        Alert.alert('Camera needed', 'Allow the camera to scan the office QR, or use the field option.')
        return
      }
    }
    scanned.current = false
    setScanning(kind)
  }

  function choose(kind: 'in' | 'out') {
    Alert.alert(kind === 'in' ? 'Time in' : 'Time out', 'Where are you?', [
      { text: 'At the office: scan QR', onPress: () => void openScanner(kind) },
      { text: kind === 'in' ? 'Starting in the field' : 'Ending in the field', onPress: () => void punch(kind, 'field', null) },
      { text: 'Cancel', style: 'cancel' },
    ])
  }

  const today = (mine?.logs || []).filter((l) => isToday(l.at))
  const firstIn = [...today].reverse().find((l) => l.kind === 'in')
  const lastOut = today.find((l) => l.kind === 'out')
  const timedIn = Boolean(mine?.timed_in)

  return (
    <GlassCard>
      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <Text style={styles.eyebrow}>ATTENDANCE</Text>
          <Text style={styles.status}>
            {timedIn ? 'You are timed in' : today.length ? 'You are timed out' : 'Not timed in yet today'}
          </Text>
          <Text style={styles.meta}>
            {firstIn ? `In ${time(firstIn.at)}${firstIn.method === 'field' ? ' (field)' : ''}` : `Work starts ${String(mine?.work_start || '08:00').slice(0, 5)}`}
            {lastOut && !timedIn ? ` · Out ${time(lastOut.at)}` : ''}
          </Text>
        </View>
        <Pressable
          onPress={() => choose(timedIn ? 'out' : 'in')}
          disabled={busy || !mine}
          style={[styles.btn, { backgroundColor: timedIn ? colors.danger : colors.success }, (busy || !mine) && { opacity: 0.6 }]}
          accessibilityRole="button"
        >
          {busy ? (
            <ActivityIndicator color={colors.bg} />
          ) : (
            <Text style={styles.btnText}>{timedIn ? 'Time out' : 'Time in'}</Text>
          )}
        </Pressable>
      </View>

      <Modal visible={scanning !== null} animationType="slide" onRequestClose={() => setScanning(null)}>
        <View style={styles.scanner}>
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={({ data }) => {
              if (scanned.current || !scanning) return
              scanned.current = true
              const kind = scanning
              setScanning(null)
              void punch(kind, 'qr', String(data || ''))
            }}
          />
          <Text style={styles.scanHint}>Point the camera at the office QR</Text>
          <Pressable onPress={() => setScanning(null)} style={styles.close} accessibilityRole="button" accessibilityLabel="Close scanner">
            <Ionicons name="close" size={28} color={colors.white} />
          </Pressable>
        </View>
      </Modal>
    </GlassCard>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  eyebrow: { color: colors.accent, fontSize: 12, fontWeight: '900', letterSpacing: 1 },
  status: { color: colors.text, fontSize: 16, fontWeight: '800', marginTop: 2 },
  meta: { color: colors.muted, fontSize: 12, marginTop: 2 },
  btn: { borderRadius: radii.round, paddingHorizontal: spacing.lg, paddingVertical: 12, minWidth: 110, alignItems: 'center' },
  btnText: { color: colors.bg, fontWeight: '900' },
  scanner: { flex: 1, backgroundColor: '#000', justifyContent: 'flex-end', alignItems: 'center' },
  scanHint: { color: colors.white, fontSize: 16, fontWeight: '700', marginBottom: 60, backgroundColor: 'rgba(0,0,0,0.5)', padding: 10, borderRadius: radii.sm },
  close: { position: 'absolute', top: 50, right: 20, padding: 8 },
})

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import { colors } from '@/constants/theme'
import { GlassCard } from '@/components/GlassCard'
import { Alert } from '@/components/AppAlert'
import { supabase } from '@/lib/supabase'
import { ACTION_LABELS, queueDeviceCommand, type LineAction } from '@/lib/routerCommands'
import { friendlyError } from '@/lib/errors'

// Admin router control on mobile — a mirror of the web app's RouterLinePanel.
// Pick the core a line is on, its uplink group (G1/G2), provision a new secret, and
// suspend / reconnect / change plan / disconnect. Each button queues a `device_commands`
// row that the VPS gateway applies within seconds; the result shows under the line.
// Shown only to admins (same gating as the web), so no extra permission is needed.

type ServiceRow = {
  id: string
  tenant_id: string
  pppoe_name: string | null
  plan_id: string | null
  device_id: string | null
  group_code: string | null
  status: string | null
  installation_status: string | null
}
type DeviceRow = { id: string; name: string; status: string | null }
type MapRow = { device_id: string; plan_id: string; group_code: string; profile_name: string }
type PlanRow = { id: string; plan_name: string }
type CommandRow = {
  id: string
  client_service_id: string
  action: string
  status: string
  desired_profile: string | null
  last_error: string | null
  created_at: string
}
type PlanOption = { plan_id: string; profile_name: string; plan_name: string; group_code: string }

const GROUP_LABEL: Record<string, string> = { G1: 'G1 (main #1)', G2: 'G2 (main #2)' }

const toneColor = (s?: string | null) => {
  const v = (s || '').toLowerCase()
  if (/done|online|active/.test(v)) return colors.success
  if (/pending|running|applied/.test(v)) return colors.warning
  if (/fail|needs_review|error|offline/.test(v)) return colors.danger
  return colors.muted
}

export default function RouterLinePanel({ clientId, tenantId }: { clientId: string; tenantId: string | null }) {
  const [lines, setLines] = useState<ServiceRow[]>([])
  const [devices, setDevices] = useState<Record<string, DeviceRow>>({})
  const [deviceList, setDeviceList] = useState<DeviceRow[]>([])
  const [plansByDevice, setPlansByDevice] = useState<Record<string, PlanOption[]>>({})
  const [commands, setCommands] = useState<CommandRow[]>([])
  const [secretKeys, setSecretKeys] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [featureBlocked, setFeatureBlocked] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const aliveRef = useRef(true)
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const load = useCallback(async () => {
    let q = supabase
      .from('client_services')
      .select('id, tenant_id, pppoe_name, plan_id, device_id, group_code, status, installation_status')
      .eq('client_id', clientId)
    if (tenantId) q = q.eq('tenant_id', tenantId)
    const { data: svc, error } = await q
    if (!aliveRef.current) return
    if (error) {
      if ((error.message || '').toLowerCase().includes('feature_not_in_plan')) setFeatureBlocked(true)
      setLoaded(true)
      return
    }
    const services = (svc || []) as ServiceRow[]
    setLines(services)

    const tid = tenantId || services[0]?.tenant_id || null
    const serviceIds = services.map((s) => s.id)

    let deviceRows: DeviceRow[] = []
    if (tid) {
      const { data: dev } = await supabase
        .from('network_devices')
        .select('id, name, status')
        .eq('tenant_id', tid)
        .eq('device_type', 'mikrotik')
        .order('name')
      deviceRows = (dev || []) as DeviceRow[]
    }
    if (!aliveRef.current) return
    setDeviceList(deviceRows)
    const devMap: Record<string, DeviceRow> = {}
    for (const d of deviceRows) devMap[d.id] = d
    setDevices(devMap)

    const deviceIds = deviceRows.map((d) => d.id)
    if (deviceIds.length) {
      const { data: maps } = await supabase
        .from('plan_profile_map')
        .select('device_id, plan_id, group_code, profile_name')
        .in('device_id', deviceIds)
      const mapRows = (maps || []) as MapRow[]
      const planIds = Array.from(new Set(mapRows.map((m) => m.plan_id)))
      const planName: Record<string, string> = {}
      if (planIds.length) {
        const { data: plans } = await supabase.from('internet_plans').select('id, plan_name').in('id', planIds)
        for (const p of (plans || []) as PlanRow[]) planName[p.id] = p.plan_name
      }
      const byDevice: Record<string, PlanOption[]> = {}
      for (const m of mapRows) {
        ;(byDevice[m.device_id] ||= []).push({
          plan_id: m.plan_id,
          profile_name: m.profile_name,
          plan_name: planName[m.plan_id] || 'Plan',
          group_code: m.group_code || 'G1',
        })
      }
      setPlansByDevice(byDevice)

      const { data: secs } = await supabase.from('router_secrets').select('device_id, username').in('device_id', deviceIds)
      const keys = new Set<string>()
      for (const sec of (secs || []) as { device_id: string; username: string }[]) keys.add(`${sec.device_id}|${sec.username}`)
      setSecretKeys(keys)
    }

    if (serviceIds.length) {
      const { data: cmds } = await supabase
        .from('device_commands')
        .select('id, client_service_id, action, status, desired_profile, last_error, created_at')
        .in('client_service_id', serviceIds)
        .order('created_at', { ascending: false })
        .limit(30)
      if (!aliveRef.current) return
      setCommands((cmds || []) as CommandRow[])
    }
    if (aliveRef.current) setLoaded(true)
  }, [clientId, tenantId])

  const scheduleReload = useCallback(
    (ms: number) => {
      if (reloadTimer.current) clearTimeout(reloadTimer.current)
      reloadTimer.current = setTimeout(() => {
        if (aliveRef.current) load()
      }, ms)
    },
    [load]
  )

  useEffect(() => {
    aliveRef.current = true
    load()
    return () => {
      aliveRef.current = false
      if (reloadTimer.current) clearTimeout(reloadTimer.current)
    }
  }, [load])

  const optsFor = (line: ServiceRow): PlanOption[] => {
    if (!line.device_id) return []
    const g = line.group_code || 'G1'
    return (plansByDevice[line.device_id] || []).filter((p) => p.group_code === g)
  }
  const profileFor = (line: ServiceRow): PlanOption | null => {
    if (!line.plan_id) return null
    return optsFor(line).find((p) => p.plan_id === line.plan_id) || null
  }
  const hasSecret = (line: ServiceRow): boolean =>
    Boolean(line.device_id && line.pppoe_name && secretKeys.has(`${line.device_id}|${line.pppoe_name}`))

  const runAct = async (line: ServiceRow, action: LineAction, planId?: string) => {
    if (!line.device_id || !line.pppoe_name) return
    let desiredProfile: string | null | undefined
    if (action === 'reconnect' || action === 'create') desiredProfile = profileFor(line)?.profile_name
    if (action === 'change_profile') {
      const pid = planId || line.plan_id || ''
      desiredProfile = optsFor(line).find((p) => p.plan_id === pid)?.profile_name
    }
    setBusy(line.id)
    setMessage(null)
    const res = await queueDeviceCommand({
      tenantId: line.tenant_id,
      deviceId: line.device_id,
      clientServiceId: line.id,
      username: line.pppoe_name,
      action,
      desiredProfile,
    })
    setBusy(null)
    setMessage(
      res.ok
        ? { ok: true, text: `${ACTION_LABELS[action]} queued. The gateway applies it shortly.` }
        : { ok: false, text: res.error || 'Could not queue the command.' }
    )
    if (res.ok) scheduleReload(1500)
  }

  // Confirm before queuing a real command on a live customer line (a plan chip is a
  // single tap, so this guards against mis-taps re-profiling / cutting a customer).
  const act = (line: ServiceRow, action: LineAction, planId?: string) => {
    if (!line.device_id || !line.pppoe_name) {
      setMessage({ ok: false, text: 'Set a PPPoE username on the Details tab before controlling this line.' })
      return
    }
    const label = ACTION_LABELS[action]
    const dev = devices[line.device_id]?.name || 'its router'
    Alert.alert(`${label}?`, `${label} "${line.pppoe_name}" on ${dev}?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: label,
        style: action === 'disconnect' || action === 'suspend' ? 'destructive' : 'default',
        onPress: () => {
          void runAct(line, action, planId)
        },
      },
    ])
  }

  const setDevice = async (line: ServiceRow, deviceId: string) => {
    if (!deviceId || deviceId === (line.device_id || '')) return
    setBusy(line.id)
    setMessage(null)
    const { error } = await supabase.from('client_services').update({ device_id: deviceId }).eq('id', line.id)
    setBusy(null)
    if (error) {
      setMessage({ ok: false, text: friendlyError(error, 'Could not set the router for this line.') })
      return
    }
    setMessage({ ok: true, text: `Router set to ${devices[deviceId]?.name || 'the selected core'}. Set the uplink group, then Provision.` })
    scheduleReload(300)
  }

  const setGroup = async (line: ServiceRow, group: string) => {
    if (group === (line.group_code || 'G1')) return
    setBusy(line.id)
    setMessage(null)
    const { error } = await supabase.from('client_services').update({ group_code: group }).eq('id', line.id)
    setBusy(null)
    if (error) {
      setMessage({ ok: false, text: friendlyError(error, 'Could not change the uplink group.') })
      return
    }
    setMessage({ ok: true, text: `Uplink group set to ${group}. Reconnect or change the plan to apply it on the router.` })
    scheduleReload(300)
  }

  if (!loaded)
    return (
      <View style={s.pad}>
        <ActivityIndicator color={colors.accent} />
      </View>
    )
  if (featureBlocked) return <Text style={s.notice}>Router control isn&apos;t included in this business&apos;s plan.</Text>
  if (!lines.length) return <Text style={s.notice}>This customer has no service lines on file.</Text>

  return (
    <View>
      {message && <Text style={[s.notice, { color: message.ok ? colors.success : colors.danger }]}>{message.text}</Text>}

      {lines.map((line) => {
        const device = line.device_id ? devices[line.device_id] : null
        const linked = Boolean(line.device_id)
        const planProfile = profileFor(line)
        const options = optsFor(line)
        const group = line.group_code || 'G1'
        const recent = commands.filter((c) => c.client_service_id === line.id).slice(0, 5)
        const working = busy === line.id
        const canAct = linked && Boolean(line.pppoe_name) // every command needs a device + a pppoe username

        return (
          <GlassCard key={line.id} style={s.card}>
            <View style={s.headerRow}>
              <Text style={s.pppoe}>{line.pppoe_name || '(no PPPoE name)'}</Text>
              <Text style={[s.status, { color: toneColor(line.status || line.installation_status) }]}>
                {(line.status || line.installation_status || 'unknown').toUpperCase()}
              </Text>
            </View>

            <Text style={s.summary}>
              {linked
                ? `Router: ${device?.name || 'unknown'}${device?.status ? ` (${device.status})` : ''}  ·  Uplink: ${
                    GROUP_LABEL[group] || group
                  }${planProfile ? `  ·  Profile: ${planProfile.profile_name}` : '  ·  no profile for this plan + group'}`
                : 'Not linked to a router yet — pick the core, set the uplink, then Provision.'}
            </Text>

            {deviceList.length > 0 && (
              <View style={s.rowGroup}>
                <Text style={s.fieldLabel}>Router</Text>
                <View style={s.chips}>
                  {deviceList.map((d) => {
                    const on = line.device_id === d.id
                    return (
                      <Pressable key={d.id} disabled={working} onPress={() => setDevice(line, d.id)} style={[s.chip, on && s.chipOn]}>
                        <Text style={[s.chipText, on && s.chipTextOn]}>{d.name}</Text>
                      </Pressable>
                    )
                  })}
                </View>
              </View>
            )}

            {linked && !line.pppoe_name && (
              <Text style={s.hintWarn}>Set a PPPoE username on the Details tab to enable these controls.</Text>
            )}

            {linked && (
              <View style={s.rowGroup}>
                <Text style={s.fieldLabel}>Uplink group</Text>
                <View style={s.chips}>
                  {['G1', 'G2'].map((g) => {
                    const on = group === g
                    return (
                      <Pressable key={g} disabled={working} onPress={() => setGroup(line, g)} style={[s.chip, on && s.chipOn]}>
                        <Text style={[s.chipText, on && s.chipTextOn]}>{GROUP_LABEL[g]}</Text>
                      </Pressable>
                    )
                  })}
                </View>
                <Text style={s.hint}>reconnect / change plan to apply on the router</Text>
              </View>
            )}

            {linked && options.length > 0 && (
              <View style={s.rowGroup}>
                <Text style={s.fieldLabel}>Plan</Text>
                <View style={s.chips}>
                  {options.map((o) => {
                    const on = line.plan_id === o.plan_id
                    return (
                      <Pressable
                        key={o.plan_id}
                        disabled={working || !line.pppoe_name}
                        onPress={() => {
                          if (!on) act(line, 'change_profile', o.plan_id)
                        }}
                        style={[s.chip, on && s.chipOn]}
                      >
                        <Text style={[s.chipText, on && s.chipTextOn]}>{o.plan_name}</Text>
                      </Pressable>
                    )
                  })}
                </View>
                <Text style={s.hint}>tap a different plan to change it on the router</Text>
              </View>
            )}

            <View style={s.actions}>
              {linked && line.pppoe_name && planProfile && !hasSecret(line) && (
                <Pressable disabled={working} onPress={() => act(line, 'create')} style={[s.btn, s.btnPrimary]}>
                  <Text style={s.btnPrimaryText}>{ACTION_LABELS.create}</Text>
                </Pressable>
              )}
              <Pressable disabled={!canAct || working} onPress={() => act(line, 'suspend')} style={[s.btn, (!canAct || working) && s.btnDisabled]}>
                <Text style={s.btnText}>{ACTION_LABELS.suspend}</Text>
              </Pressable>
              <Pressable
                disabled={!canAct || !planProfile || working}
                onPress={() => act(line, 'reconnect')}
                style={[s.btn, (!canAct || !planProfile || working) && s.btnDisabled]}
              >
                <Text style={s.btnText}>{ACTION_LABELS.reconnect}</Text>
              </Pressable>
              <Pressable disabled={!canAct || working} onPress={() => act(line, 'disconnect')} style={[s.btn, (!canAct || working) && s.btnDisabled]}>
                <Text style={s.btnText}>{ACTION_LABELS.disconnect}</Text>
              </Pressable>
              {working && <ActivityIndicator color={colors.accent} style={{ marginLeft: 6 }} />}
            </View>

            {recent.length > 0 && (
              <View style={s.recent}>
                <Text style={s.recentTitle}>RECENT COMMANDS</Text>
                {recent.map((c) => (
                  <View key={c.id} style={s.recentRow}>
                    <Text style={[s.recentStatus, { color: toneColor(c.status) }]}>{c.status}</Text>
                    <Text style={s.recentText}>
                      {c.action}
                      {c.desired_profile ? ` → ${c.desired_profile}` : ''}
                    </Text>
                    {c.last_error ? <Text style={s.recentErr}>· {c.last_error}</Text> : null}
                  </View>
                ))}
              </View>
            )}
          </GlassCard>
        )
      })}
    </View>
  )
}

const s = StyleSheet.create({
  pad: { paddingVertical: 16, alignItems: 'center' },
  notice: { color: colors.muted, fontSize: 13, paddingVertical: 8 },
  card: { marginBottom: 14, padding: 16 },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  pppoe: { color: colors.text, fontSize: 15, fontWeight: '800' },
  status: { fontSize: 11, fontWeight: '800', letterSpacing: 0.5 },
  summary: { color: colors.muted, fontSize: 12.5, marginTop: 6, marginBottom: 12, lineHeight: 18 },
  rowGroup: { marginBottom: 12 },
  fieldLabel: { color: colors.muted, fontSize: 11, fontWeight: '700', marginBottom: 6, letterSpacing: 0.6 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.cardLight },
  chipOn: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  chipText: { color: colors.muted, fontSize: 13, fontWeight: '600' },
  chipTextOn: { color: colors.accent },
  hint: { color: colors.muted, fontSize: 11, marginTop: 6 },
  hintWarn: { color: colors.warning, fontSize: 12, marginBottom: 12 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 4 },
  btn: { paddingVertical: 10, paddingHorizontal: 14, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.cardLight },
  btnText: { color: colors.text, fontSize: 13, fontWeight: '700' },
  btnPrimary: { borderColor: colors.accent, backgroundColor: colors.accent },
  btnPrimaryText: { color: colors.bg, fontSize: 13, fontWeight: '800' },
  btnDisabled: { opacity: 0.4 },
  recent: { marginTop: 12 },
  recentTitle: { color: colors.muted, fontSize: 10, fontWeight: '800', letterSpacing: 0.8, marginBottom: 6 },
  recentRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 2 },
  recentStatus: { fontSize: 12, fontWeight: '800' },
  recentText: { color: colors.text, fontSize: 12 },
  recentErr: { color: colors.danger, fontSize: 12 },
})

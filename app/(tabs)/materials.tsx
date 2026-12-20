import { friendlyError } from '@/lib/errors'
import { SkeletonScreen } from '@/components/Skeleton'
import React, { useCallback, useEffect, useMemo, useState } from 'react'

import {
  ActivityIndicator,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { Alert } from '@/components/AppAlert'

import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'

import { colors, radii } from '../../constants/theme'
import { GlassCard } from '../../components/GlassCard'
import { TruckStockCard } from '@/components/TruckStockCard'
import { supabase } from '@/lib/supabase'
import { tourRef, tourScroll } from '@/lib/tour'
import { useLiveRefresh } from '@/lib/live'
import { fetchMyOpenJobs, type JobRef } from '@/lib/jobMaterials'
import { JobMaterialsSheet } from '@/components/JobMaterialsSheet'


// Lets the app tour scroll this screen to the element it points at.
const tourScrollRef = tourScroll('/materials')
type JobType = 'new_installation' | 'repair' | 'replacement' | 'upgrade' | 'other'

type CatalogItem = {
  id: string
  tenant_id: string
  sku: string | null
  name: string
  category: string
  unit: string
  quantity_on_hand: number
  reorder_level: number
  location: string | null
}

type ClientRow = { id: string; customer_name: string | null; area: string | null }

type Kit = {
  id: string
  name: string
  job_type: JobType
  description: string | null
  inventory_kit_items: { item_id: string; quantity: number; is_optional: boolean }[]
}

type Move = {
  id: string
  item_id: string
  movement_type: 'installation_use' | 'return'
  quantity_change: number
  client_id: string | null
  job_type: JobType | null
  install_location: string | null
  replaced_item_id: string | null
  notes: string | null
  checkout_id: string | null
  repair_id: string | null
  backbone_job_id: string | null
  created_at: string
}

type CartLine = {
  key: string
  itemId: string
  qty: number
  location: string
  replacesId: string | null
}

const JOB_TYPES: { value: JobType; label: string; icon: React.ComponentProps<typeof Ionicons>['name'] }[] = [
  { value: 'new_installation', label: 'New install', icon: 'hammer-outline' },
  { value: 'repair', label: 'Repair', icon: 'build-outline' },
  { value: 'replacement', label: 'Replacement', icon: 'swap-horizontal-outline' },
  { value: 'upgrade', label: 'Upgrade', icon: 'arrow-up-circle-outline' },
  { value: 'other', label: 'Other', icon: 'ellipsis-horizontal-circle-outline' },
]

const jobLabel = (v: JobType | null) => JOB_TYPES.find((j) => j.value === v)?.label ?? 'Job'

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, ''))

function uuid() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}

function when(iso: string) {
  const d = new Date(iso)
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

export default function MaterialsScreen() {
  const router = useRouter()

  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [blocked, setBlocked] = useState(false)

  // History sub-view: materials taken out (used on jobs) vs materials returned.
  const [histSide, setHistSide] = useState<'out' | 'returned'>('out')

  const [catalog, setCatalog] = useState<CatalogItem[]>([])
  const [clients, setClients] = useState<ClientRow[]>([])
  const [moves, setMoves] = useState<Move[]>([])

  const [myJobs, setMyJobs] = useState<JobRef[]>([])
  const [materialsJob, setMaterialsJob] = useState<Pick<JobRef, 'kind' | 'id' | 'title'> | null>(null)
  const [returning, setReturning] = useState<null | { itemId: string; clientId: string; max: number }>(null)

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true)
      setError('')
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser()
        if (!user) {
          router.replace('/login')
          return
        }

        const [catRes, clientRes, moveRes, jobList] = await Promise.all([
          supabase.from('inventory_catalog').select('*').order('name'),
          supabase.from('clients').select('id, customer_name, area').order('customer_name'),
          supabase
            .from('inventory_movements')
            .select(
              'id, item_id, movement_type, quantity_change, client_id, job_type, install_location, replaced_item_id, notes, checkout_id, repair_id, backbone_job_id, created_at',
            )
            .order('created_at', { ascending: false })
            .limit(100),
          fetchMyOpenJobs().catch(() => [] as JobRef[]),
        ])

        if (catRes.error) throw catRes.error
        if (clientRes.error) throw clientRes.error
        if (moveRes.error) throw moveRes.error

        setCatalog((catRes.data ?? []) as CatalogItem[])
        setClients((clientRes.data ?? []) as ClientRow[])
        setMoves((moveRes.data ?? []) as Move[])
        setMyJobs(jobList)
        // An account without inventory access just gets an empty catalog.
        setBlocked((catRes.data ?? []).length === 0)
      } catch (e: any) {
        setError(friendlyError(e, 'Could not load materials.'))
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [router],
  )

  // Truck stock and the store's items: show changes as they happen.
  useLiveRefresh(['truck_stock', 'truck_stock_log', 'inventory_items'], () => load(true))

  useEffect(() => {
    load()
  }, [load])

  const itemById = useMemo(() => new Map(catalog.map((i) => [i.id, i])), [catalog])
  const clientById = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients])
  const clientName = (id: string | null) => (id ? clientById.get(id)?.customer_name ?? 'Client' : '—')

  // Jobs this technician took materials for (newest first), to declare used / return leftovers.
  const jobsWithMaterials = useMemo(() => {
    const seen = new Map<string, Pick<JobRef, 'kind' | 'id' | 'title'>>()
    for (const m of moves) {
      const id = m.repair_id ?? m.backbone_job_id
      if (!id || seen.has(id)) continue
      const open = myJobs.find((j) => j.id === id)
      const customer = m.client_id ? clientById.get(m.client_id)?.customer_name : null
      seen.set(id, {
        kind: m.repair_id ? 'client' : 'backbone',
        id,
        title: open?.title ?? (m.repair_id ? customer ?? 'Customer job' : 'Backbone job'),
      })
    }
    return [...seen.values()]
  }, [moves, myJobs, clientById])

  // Older checkouts that were linked only to a customer: net amount still held per client + item.
  const outstanding = useMemo(() => {
    const map = new Map<string, number>()
    for (const m of moves) {
      if (!m.client_id || m.repair_id || m.backbone_job_id) continue
      const key = `${m.client_id}|${m.item_id}`
      map.set(key, (map.get(key) ?? 0) - Number(m.quantity_change))
    }
    return map
  }, [moves])

  // Two columns in History: what went out to the field vs what came back.
  const takenOut = useMemo(() => moves.filter((m) => m.movement_type === 'installation_use'), [moves])
  const returned = useMemo(() => moves.filter((m) => m.movement_type === 'return'), [moves])

  // One compact movement card, used in both History columns.
  const renderMove = (m: Move) => {
    const item = itemById.get(m.item_id)
    const took = m.movement_type === 'installation_use'
    const left = m.client_id ? outstanding.get(`${m.client_id}|${m.item_id}`) ?? 0 : 0
    return (
      <GlassCard key={m.id} style={styles.histCompact}>
        <Text style={styles.histQty}>
          {fmt(Math.abs(Number(m.quantity_change)))} {item?.unit ?? ''}
        </Text>
        <Text style={styles.histName} numberOfLines={2}>
          {item?.name ?? 'item'}
        </Text>
        <Text style={styles.muted} numberOfLines={2}>
          {clientName(m.client_id)}
          {m.job_type ? ` · ${jobLabel(m.job_type)}` : ''}
        </Text>
        {m.install_location ? (
          <Text style={styles.muted} numberOfLines={1}>
            Where: {m.install_location}
          </Text>
        ) : null}
        {m.replaced_item_id ? (
          <Text style={styles.muted} numberOfLines={1}>
            Replaces: {itemById.get(m.replaced_item_id)?.name ?? 'item'}
          </Text>
        ) : null}
        <Text style={styles.when}>{when(m.created_at)}</Text>
        {took && m.client_id && !m.repair_id && !m.backbone_job_id && left > 0 ? (
          <Pressable
            onPress={() => setReturning({ itemId: m.item_id, clientId: m.client_id!, max: left })}
            style={styles.returnBtn}
          >
            <Text style={styles.link}>Return unused ({fmt(left)})</Text>
          </Pressable>
        ) : null}
      </GlassCard>
    )
  }

  const submitReturn = async (qty: number, damagedNote: string | null) => {
    if (!returning) return
    try {
      // Broken items go back as returned and are written off at once, so the store
      // count does not go up.
      const { error: insertError } = damagedNote
        ? await supabase.rpc('inventory_return_damaged', {
            p_item: returning.itemId,
            p_qty: qty,
            p_note: damagedNote,
            p_client: returning.clientId,
          })
        : await supabase.from('inventory_movements').insert({
            tenant_id: itemById.get(returning.itemId)?.tenant_id,
            item_id: returning.itemId,
            movement_type: 'return',
            quantity_change: qty,
            client_id: returning.clientId,
            notes: 'Returned unused',
          })
      if (insertError) throw insertError
      setReturning(null)
      await load(true)
    } catch (e: any) {
      Alert.alert('Could not return', friendlyError(e, 'Please try again.'))
    }
  }

  if (loading) {
    return <SkeletonScreen variant="list" />
  }

  if (blocked && !error) {
    return (
      <View style={styles.center}>
        <Ionicons name="lock-closed-outline" size={34} color={colors.muted} />
        <Text style={styles.emptyTitle}>No materials available</Text>
        <Text style={[styles.muted, { textAlign: 'center', marginTop: 6 }]}>
          Either there is no stock yet, or this account is not set up as a technician for inventory. Ask an admin.
        </Text>
      </View>
    )
  }

  return (
    <View style={styles.root}>
      <ScrollView
        ref={tourScrollRef}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true)
              load(true)
            }}
            tintColor={colors.accent}
          />
        }
      >
        <Text style={styles.eyebrow}>TECHNICIAN</Text>
        <Text style={styles.title}>Materials</Text>

        <View ref={tourRef('truck-card')} collapsable={false}>
          <TruckStockCard />
        </View>

        {error ? <Text style={styles.error}>{error}</Text> : null}

        <>
            {jobsWithMaterials.length > 0 ? (
              <>
                <Text style={styles.label}>Jobs — declare used, return leftovers</Text>
                {jobsWithMaterials.map((j) => (
                  <GlassCard key={j.id} onPress={() => setMaterialsJob(j)} style={[styles.pickRow, { marginBottom: 8 }]}>
                    <Ionicons name={j.kind === 'backbone' ? 'git-network-outline' : 'person-outline'} size={18} color={colors.accent} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.pickMain}>{j.title}</Text>
                      <Text style={styles.muted}>{j.kind === 'backbone' ? 'Backbone job' : 'Customer job'}</Text>
                    </View>
                    <Text style={styles.kitUse}>Open</Text>
                  </GlassCard>
                ))}
                <Text style={styles.label}>All movements</Text>
              </>
            ) : null}
            {moves.length === 0 ? (
              <Text style={styles.muted}>No materials recorded yet. Materials you use are logged when you finish a job.</Text>
            ) : (
              <>
                <View style={[styles.segment, { marginTop: 6 }]}>
                  {(['out', 'returned'] as const).map((s) => (
                    <Pressable key={s} onPress={() => setHistSide(s)} style={[styles.segBtn, histSide === s && styles.segBtnOn]}>
                      <Text style={[styles.segText, histSide === s && styles.segTextOn]}>
                        {s === 'out' ? `Taken out (${takenOut.length})` : `Returned (${returned.length})`}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                {(histSide === 'out' ? takenOut : returned).length === 0 ? (
                  <Text style={styles.muted}>
                    {histSide === 'out' ? 'Nothing taken out yet.' : 'Nothing returned yet.'}
                  </Text>
                ) : (
                  (histSide === 'out' ? takenOut : returned).map(renderMove)
                )}
              </>
            )}
          </>
      </ScrollView>

      <JobMaterialsSheet job={materialsJob} onClose={() => setMaterialsJob(null)} onChanged={() => void load(true)} />

      <ReturnModal
        data={returning}
        itemName={returning ? itemById.get(returning.itemId)?.name ?? 'item' : ''}
        onClose={() => setReturning(null)}
        onSubmit={submitReturn}
      />
    </View>
  )
}

function ReturnModal({
  data,
  itemName,
  onClose,
  onSubmit,
}: {
  data: null | { itemId: string; clientId: string; max: number }
  itemName: string
  onClose: () => void
  onSubmit: (qty: number, damagedNote: string | null) => void
}) {
  const [value, setValue] = useState('')
  const [damaged, setDamaged] = useState(false)
  const [note, setNote] = useState('')
  useEffect(() => {
    setValue(data ? String(data.max) : '')
    setDamaged(false)
    setNote('')
  }, [data])
  if (!data) return null

  const qty = Number(value)
  const valid = Number.isFinite(qty) && qty > 0 && qty <= data.max && (!damaged || note.trim().length > 2)

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <Text style={styles.heading}>Return {itemName}</Text>
          <Text style={styles.muted}>You can return up to {fmt(data.max)}.</Text>
          <TextInput
            value={value}
            onChangeText={setValue}
            keyboardType="decimal-pad"
            style={[styles.input, { marginVertical: 12 }]}
            placeholderTextColor={colors.muted}
          />
          <Pressable
            onPress={() => setDamaged((d) => !d)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 }}
          >
            <Ionicons name={damaged ? 'checkbox' : 'square-outline'} size={22} color={damaged ? colors.danger : colors.muted} />
            <Text style={{ color: colors.text, fontWeight: '700' }}>These are damaged / broken</Text>
          </Pressable>
          {damaged ? (
            <TextInput
              value={note}
              onChangeText={setNote}
              placeholder="What is wrong? (e.g. connector cracked)"
              placeholderTextColor={colors.muted}
              style={[styles.input, { marginBottom: 12 }]}
              maxLength={200}
            />
          ) : null}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Pressable onPress={onClose} style={[styles.submit, styles.ghost, { flex: 1 }]}>
              <Text style={[styles.submitText, { color: colors.text }]}>Cancel</Text>
            </Pressable>
            <Pressable
              disabled={!valid}
              onPress={() => onSubmit(qty, damaged ? note.trim() : null)}
              style={[styles.submit, { flex: 1 }, !valid && { opacity: 0.4 }, damaged && { backgroundColor: colors.danger }]}
            >
              <Text style={styles.submitText}>{damaged ? 'Return as damaged' : 'Return'}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: 'transparent' },
  center: { flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', padding: 28 },
  content: { padding: 20, paddingTop: 16, paddingBottom: 120 },
  eyebrow: { color: colors.accent, fontSize: 12, fontWeight: '800', letterSpacing: 1.6 },
  title: { color: colors.text, fontSize: 24, fontWeight: '800', marginBottom: 14 },
  heading: { color: colors.text, fontSize: 16, fontWeight: '800', marginBottom: 4 },
  label: { color: colors.text, fontSize: 13, fontWeight: '800', marginTop: 20, marginBottom: 8 },
  muted: { color: colors.muted, fontSize: 12, lineHeight: 17 },
  emptyTitle: { color: colors.text, fontSize: 16, fontWeight: '800', marginTop: 12 },
  error: { color: colors.danger, fontSize: 12, marginBottom: 8 },
  segment: {
    flexDirection: 'row',
    backgroundColor: colors.panel,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 4,
  },
  segBtn: { flex: 1, paddingVertical: 10, borderRadius: radii.sm, alignItems: 'center' },
  segBtnOn: { backgroundColor: colors.accentSoft },
  segText: { color: colors.muted, fontSize: 12, fontWeight: '800' },
  segTextOn: { color: colors.accent },
  pickRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  pickMain: { color: colors.text, fontSize: 14, fontWeight: '700' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radii.round,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.panel,
  },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { color: colors.text, fontSize: 12, fontWeight: '700' },
  kit: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, marginBottom: 8 },
  kitUse: { color: colors.accent, fontWeight: '800', fontSize: 13 },
  line: { padding: 14, marginBottom: 10 },
  lineTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  qty: { color: colors.text, fontSize: 16, fontWeight: '800', minWidth: 28, textAlign: 'center' },
  lineActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 16, marginTop: 10 },
  link: { color: colors.accent, fontSize: 12, fontWeight: '800' },
  input: {
    backgroundColor: colors.input,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.sm,
    color: colors.text,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    marginTop: 10,
  },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    borderRadius: radii.md,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.border,
  },
  addText: { color: colors.accent, fontWeight: '800', fontSize: 13 },
  submit: {
    marginTop: 18,
    backgroundColor: colors.accent,
    borderRadius: radii.md,
    paddingVertical: 15,
    alignItems: 'center',
  },
  ghost: { backgroundColor: colors.panel, borderWidth: 1, borderColor: colors.border },
  submitText: { color: colors.bg, fontWeight: '900', fontSize: 14 },
  hist: { padding: 14, marginTop: 10 },
  histCompact: { padding: 12, marginTop: 8 },
  histQty: { color: colors.accent, fontSize: 14, fontWeight: '800' },
  histName: { color: colors.text, fontSize: 13, fontWeight: '700', marginTop: 1 },
  when: { color: colors.muted, fontSize: 12, marginTop: 4 },
  returnBtn: { marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.line },
  modalHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', padding: 24 },
  sheet: { backgroundColor: colors.panel, borderRadius: radii.lg, padding: 20, borderWidth: 1, borderColor: colors.border },
})

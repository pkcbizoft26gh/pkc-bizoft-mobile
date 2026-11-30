import { useEffect, useState } from 'react'
import { ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'

import { colors, radii, spacing } from '../constants/theme'
import { supabase } from '@/lib/supabase'
import { friendlyError } from '@/lib/errors'

export type StoreItem = { id: string; name: string; unit: string | null; category: string | null; quantity_on_hand: number }

// Finishing a job: pick a material from the store that Inventory did not release
// for this job beforehand. Lists active items with stock (tech_store_items).
export function StoreItemPicker({
  visible,
  onClose,
  onPick,
}: {
  visible: boolean
  onClose: () => void
  onPick: (item: StoreItem) => void
}) {
  const [search, setSearch] = useState('')
  const [items, setItems] = useState<StoreItem[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!visible) return
    let cancelled = false
    const timer = setTimeout(async () => {
      setLoading(true)
      setError('')
      const { data, error: rpcError } = await supabase.rpc('tech_store_items', { p_search: search.trim() || null })
      if (cancelled) return
      if (rpcError) setError(friendlyError(rpcError, 'Could not load the store list.'))
      else setItems((data || []) as StoreItem[])
      setLoading(false)
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [visible, search])

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.title}>Add from the store</Text>
            <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close">
              <Ionicons name="close" size={22} color={colors.muted} />
            </Pressable>
          </View>
          <Text style={styles.hint}>
            Only for materials Inventory did not release for this job. It comes off the store stock and Inventory sees it.
          </Text>
          <TextInput
            style={styles.search}
            placeholder="Search item"
            placeholderTextColor={colors.muted}
            value={search}
            onChangeText={setSearch}
            autoFocus
          />
          {loading ? (
            <ActivityIndicator color={colors.accent} style={{ marginTop: spacing.lg }} />
          ) : error ? (
            <Text style={styles.error}>{error}</Text>
          ) : (
            <FlatList
              data={items}
              keyExtractor={(item) => item.id}
              keyboardShouldPersistTaps="handled"
              ListEmptyComponent={<Text style={styles.hint}>No item with stock matches that.</Text>}
              renderItem={({ item }) => (
                <Pressable style={styles.row} onPress={() => onPick(item)} accessibilityRole="button">
                  <View style={{ flex: 1 }}>
                    <Text style={styles.name}>{item.name}</Text>
                    <Text style={styles.sub}>
                      {item.category ? `${item.category} · ` : ''}
                      {Number(item.quantity_on_hand)} {item.unit || ''} in store
                    </Text>
                  </View>
                  <Ionicons name="add-circle" size={24} color={colors.accent} />
                </Pressable>
              )}
            />
          )}
        </View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' },
  sheet: {
    maxHeight: '80%',
    backgroundColor: colors.panel,
    borderTopLeftRadius: radii.lg,
    borderTopRightRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
  },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { color: colors.text, fontSize: 18, fontWeight: '800' },
  hint: { color: colors.muted, fontSize: 12, marginTop: spacing.xs, marginBottom: spacing.sm, lineHeight: 17 },
  search: {
    backgroundColor: colors.input,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.sm,
    color: colors.text,
    paddingHorizontal: spacing.sm,
    paddingVertical: 10,
    marginBottom: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  name: { color: colors.text, fontSize: 15, fontWeight: '700' },
  sub: { color: colors.muted, fontSize: 12, marginTop: 2 },
  error: { color: colors.danger, marginTop: spacing.md },
})

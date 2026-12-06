// "Line: House ▾" — picks which of the customer's lines (connections) the screens show.
// Hidden for customers with one line. Lists each line's account number and open balance.
import { useState } from 'react'
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { colors, radii } from '@/constants/theme'
import { useCurrentLine } from '../lib/currentLine'

const peso = (n: number) => `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export function LinePicker() {
  const { line, lines, setLine } = useCurrentLine()
  const [open, setOpen] = useState(false)
  if (lines.length < 2 || !line) return null
  const total = lines.reduce((sum, l) => sum + (l.open_balance || 0), 0)

  return (
    <>
      <Pressable style={styles.chip} onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={`Line: ${line.label}. Change line`}>
        <Ionicons name="git-branch-outline" size={14} color={colors.accent} />
        <Text style={styles.chipText} numberOfLines={1}>
          Line: {line.label}
        </Text>
        <Ionicons name="chevron-down" size={14} color={colors.muted} />
      </Pressable>

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)}>
          <Pressable style={styles.sheet} onPress={() => undefined}>
            <Text style={styles.title}>Your lines</Text>
            <Text style={styles.sub}>Each line has its own address, plan and bills.</Text>
            {lines.map((l) => {
              const active = l.id === line.id
              return (
                <Pressable
                  key={l.id}
                  style={[styles.row, active && styles.rowActive]}
                  onPress={async () => {
                    await setLine(l.id)
                    setOpen(false)
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>{l.label}</Text>
                    <Text style={styles.rowSub}>
                      {l.account_id} · {l.plan_name || 'no plan'}
                      {l.is_holder ? ' · main' : ''}
                    </Text>
                  </View>
                  <Text style={[styles.balance, l.open_balance > 0 ? styles.due : styles.paid]}>
                    {l.open_balance > 0 ? peso(l.open_balance) : 'Paid up'}
                  </Text>
                  {active && <Ionicons name="checkmark-circle" size={18} color={colors.accent} />}
                </Pressable>
              )
            })}
            <View style={styles.totalRow}>
              <Text style={styles.totalLabel}>All lines</Text>
              <Text style={styles.totalValue}>{total > 0 ? peso(total) : 'Paid up'}</Text>
            </View>
            <Text style={styles.hint}>Pick a line, then pay its bills in Plan & Bills.</Text>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  )
}

const styles = StyleSheet.create({
  chip: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: radii.round,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    marginBottom: 12,
    maxWidth: '100%',
  },
  chipText: { color: colors.text, fontSize: 13, fontWeight: '700', flexShrink: 1 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.panel,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    padding: 20,
    paddingBottom: 32,
    gap: 8,
  },
  title: { color: colors.text, fontSize: 18, fontWeight: '800' },
  sub: { color: colors.muted, fontSize: 12, marginBottom: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  rowActive: { borderColor: colors.accent },
  rowTitle: { color: colors.text, fontSize: 15, fontWeight: '700' },
  rowSub: { color: colors.muted, fontSize: 11, marginTop: 2 },
  balance: { fontSize: 13, fontWeight: '700' },
  due: { color: colors.warning },
  paid: { color: colors.success },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6, paddingHorizontal: 4 },
  totalLabel: { color: colors.muted, fontSize: 13, fontWeight: '700' },
  totalValue: { color: colors.text, fontSize: 15, fontWeight: '800' },
  hint: { color: colors.muted, fontSize: 11, paddingHorizontal: 4 },
})

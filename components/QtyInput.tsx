import { useEffect, useState } from 'react'
import { Pressable, StyleSheet, TextInput, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'

import { colors, radii } from '@/constants/theme'

/** Rounds to 2 decimals so 0.1 + 0.2 style sums stay clean. */
const round2 = (n: number) => Math.round(n * 100) / 100

function toText(n: number) {
  return Number.isInteger(n) ? String(n) : String(round2(n))
}

/**
 * A quantity the person can type straight in (number keyboard), with optional
 * - / + buttons for small changes. Big numbers (e.g. 150 m of cable) are typed,
 * not tapped. The value is kept between 0 and max.
 */
export function QtyInput({
  value,
  max,
  onChange,
  label,
}: {
  value: number
  max?: number
  onChange: (next: number) => void
  /** Item name, for screen readers. */
  label: string
}) {
  const [text, setText] = useState(toText(value))

  // Follow outside changes (the buttons, or a reset), but not while the text
  // already means the same number (so "1." or "0.5" stay as typed).
  useEffect(() => {
    if (Number(text || 0) !== value) setText(toText(value))
  }, [value])

  const clamp = (n: number) => {
    const low = Math.max(0, round2(n))
    return max == null ? low : Math.min(max, low)
  }

  function onType(raw: string) {
    // Digits and one decimal point only.
    let clean = raw.replace(',', '.').replace(/[^0-9.]/g, '')
    const dot = clean.indexOf('.')
    if (dot !== -1) clean = clean.slice(0, dot + 1) + clean.slice(dot + 1).replace(/\./g, '').slice(0, 2)
    const n = Number(clean || 0)
    if (max != null && n > max) {
      // Over what is available: snap to the most allowed.
      setText(toText(max))
      onChange(max)
      return
    }
    setText(clean)
    onChange(clamp(n))
  }

  return (
    <View style={styles.wrap}>
      <Pressable
        onPress={() => onChange(clamp(value - 1))}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel={`One less ${label}`}
        style={styles.btn}
      >
        <Ionicons name="remove" size={18} color={colors.accent} />
      </Pressable>
      <TextInput
        value={text}
        onChangeText={onType}
        onBlur={() => setText(toText(value))}
        keyboardType="decimal-pad"
        selectTextOnFocus
        maxLength={8}
        accessibilityLabel={`How many ${label}`}
        style={styles.input}
      />
      <Pressable
        onPress={() => onChange(clamp(value + 1))}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel={`One more ${label}`}
        style={styles.btn}
      >
        <Ionicons name="add" size={18} color={colors.accent} />
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  btn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    borderColor: colors.accentDark,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    minWidth: 56,
    height: 38,
    paddingHorizontal: 8,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.sm,
    backgroundColor: colors.input,
    color: colors.text,
    fontSize: 16,
    fontWeight: '800',
    textAlign: 'center',
  },
})

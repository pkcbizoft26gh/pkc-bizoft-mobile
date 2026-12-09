// Guide tab (technicians): PKC NetLink's FTTH troubleshooting flow as a step-by-step guide,
// so every technician follows the same next move. Guide only: no reporting, nothing saved.
import { useMemo, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'

import { colors, radii } from '../../constants/theme'
import { GlassCard } from '../../components/GlassCard'
import { BOUNDARY, PLAYBOOKS, SCOPES, SECTIONS, type Scope, type Section, type Symptom } from '@/lib/troubleshootingGuide'

export default function TroubleshootingScreen() {
  const [scope, setScope] = useState<Scope | null>(null)
  const [symptom, setSymptom] = useState<Symptom | null>(null)
  const [done, setDone] = useState<Record<string, boolean>>({})
  const [open, setOpen] = useState<string | null>(null)

  const scopeInfo = SCOPES.find((s) => s.key === scope)
  const play = PLAYBOOKS.find((p) => p.key === symptom)
  const doneCount = play ? play.steps.filter((_, i) => done[`${play.key}:${i}`]).length : 0
  const nextIdx = play ? play.steps.findIndex((_, i) => !done[`${play.key}:${i}`]) : -1

  const toggle = (k: string) => setDone((d) => ({ ...d, [k]: !d[k] }))
  const restart = () => { setScope(null); setSymptom(null); setDone({}) }

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <Text style={styles.eyebrow}>FTTH FIELD GUIDE</Text>
      <Text style={styles.title}>Troubleshooting</Text>
      <Text style={styles.muted}>
        Same steps for every technician. Isolate the fault before replacing hardware or changing settings: a complaint is a symptom, not a diagnosis.
      </Text>

      {/* Step 1: scope */}
      <Text style={styles.label}>1 · Who is affected?</Text>
      <View style={styles.chips}>
        {SCOPES.map((s) => (
          <Chip key={s.key} label={s.label} on={scope === s.key} onPress={() => setScope(scope === s.key ? null : s.key)} />
        ))}
      </View>
      {scopeInfo ? (
        <GlassCard style={styles.card}>
          <Text style={[styles.badge, { color: scopeInfo.level.startsWith('P1') ? colors.danger : scopeInfo.level.startsWith('P2') ? colors.warning : colors.accent }]}>
            {scopeInfo.level}
          </Text>
          <Text style={styles.body}>{scopeInfo.where}</Text>
          <Text style={[styles.muted, { marginTop: 6 }]}>Check in this order: {scope === 'one' ? BOUNDARY.one : BOUNDARY.many}</Text>
        </GlassCard>
      ) : null}

      {/* Step 2: symptom */}
      <Text style={styles.label}>2 · What is the problem?</Text>
      <View style={styles.chips}>
        {PLAYBOOKS.map((p) => (
          <Chip key={p.key} label={p.label} icon={p.icon} on={symptom === p.key} onPress={() => setSymptom(symptom === p.key ? null : p.key)} />
        ))}
      </View>

      {/* Step 3: the steps */}
      {play ? (
        <GlassCard style={styles.card}>
          <View style={styles.rowBetween}>
            <Text style={styles.heading}>3 · Next steps</Text>
            <Text style={styles.muted}>{doneCount} / {play.steps.length} done</Text>
          </View>
          {play.steps.map((step, i) => {
            const k = `${play.key}:${i}`
            const isNext = i === nextIdx
            return (
              <Pressable key={k} onPress={() => toggle(k)} style={[styles.step, isNext && styles.stepNext]}>
                <Ionicons
                  name={done[k] ? 'checkmark-circle' : isNext ? 'arrow-forward-circle' : 'ellipse-outline'}
                  size={20}
                  color={done[k] ? colors.success : isNext ? colors.accent : colors.muted}
                />
                <Text style={[styles.stepText, done[k] && styles.stepDone]}>
                  <Text style={styles.stepNum}>{i + 1}. </Text>
                  {step}
                </Text>
              </Pressable>
            )
          })}
          {nextIdx === -1 ? <Text style={[styles.body, { color: colors.success, marginTop: 8 }]}>All steps done. Go through "Before you leave" below.</Text> : null}
          {play.note ? <Text style={styles.note}>{play.note}</Text> : null}
          <Pressable onPress={restart} style={styles.restart}>
            <Ionicons name="refresh" size={14} color={colors.muted} />
            <Text style={styles.muted}> Start over</Text>
          </Pressable>
        </GlassCard>
      ) : (
        <Text style={[styles.muted, { marginTop: 8 }]}>Pick the problem to see the steps in order.</Text>
      )}

      {/* Reference sections */}
      <Text style={styles.label}>Reference</Text>
      {SECTIONS.map((s) => (
        <SectionCard key={s.key} s={s} open={open === s.key} onToggle={() => setOpen(open === s.key ? null : s.key)} />
      ))}
    </ScrollView>
  )
}

function Chip({ label, icon, on, onPress }: { label: string; icon?: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[styles.chip, on && styles.chipOn]}>
      {icon ? <Ionicons name={icon as any} size={14} color={on ? colors.bg : colors.accent} style={{ marginRight: 5 }} /> : null}
      <Text style={[styles.chipText, on && { color: colors.bg }]}>{label}</Text>
    </Pressable>
  )
}

function SectionCard({ s, open, onToggle }: { s: Section; open: boolean; onToggle: () => void }) {
  const table = useMemo(() => s.table, [s])
  return (
    <GlassCard style={styles.card}>
      <Pressable onPress={onToggle} style={styles.rowBetween}>
        <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
          <Ionicons name={s.icon as any} size={18} color={colors.accent} />
          <Text style={[styles.heading, { marginLeft: 8, marginBottom: 0, flex: 1 }]}>{s.title}</Text>
        </View>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.muted} />
      </Pressable>
      {open ? (
        <View style={{ marginTop: 10 }}>
          {s.intro ? <Text style={[styles.muted, { marginBottom: 6 }]}>{s.intro}</Text> : null}
          {s.groups.map((g, gi) => (
            <View key={gi} style={{ marginBottom: 8 }}>
              {g.title ? <Text style={styles.groupTitle}>{g.title}</Text> : null}
              {g.items.map((it, ii) => (
                <View key={ii} style={styles.bulletRow}>
                  {g.mono ? null : <Text style={styles.bullet}>•</Text>}
                  <Text style={g.mono ? styles.mono : styles.body} selectable={!!g.mono}>{it}</Text>
                </View>
              ))}
            </View>
          ))}
          {table ? (
            <View style={styles.table}>
              <View style={[styles.tr, styles.th]}>
                {table.head.map((h, i) => <Text key={i} style={[styles.td, styles.thText]}>{h}</Text>)}
              </View>
              {table.rows.map((r, ri) => (
                <View key={ri} style={[styles.tr, ri % 2 ? { backgroundColor: colors.cardLight } : null]}>
                  {r.map((c, ci) => <Text key={ci} style={styles.td}>{c}</Text>)}
                </View>
              ))}
            </View>
          ) : null}
          {s.note ? <Text style={styles.note}>{s.note}</Text> : null}
        </View>
      ) : null}
    </GlassCard>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: 'transparent' },
  content: { padding: 20, paddingTop: 16, paddingBottom: 120 },
  eyebrow: { color: colors.accent, fontSize: 12, fontWeight: '800', letterSpacing: 1.6 },
  title: { color: colors.text, fontSize: 24, fontWeight: '800', marginBottom: 8 },
  heading: { color: colors.text, fontSize: 16, fontWeight: '800', marginBottom: 6 },
  label: { color: colors.text, fontSize: 13, fontWeight: '800', marginTop: 20, marginBottom: 8 },
  muted: { color: colors.muted, fontSize: 12, lineHeight: 17 },
  body: { color: colors.text, fontSize: 13, lineHeight: 19, flex: 1 },
  badge: { fontSize: 12, fontWeight: '800', letterSpacing: 0.8, marginBottom: 4 },
  card: { marginTop: 10, padding: 14 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8, borderRadius: radii.round, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.panel },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { color: colors.text, fontSize: 12, fontWeight: '700' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  step: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 9, paddingHorizontal: 8, borderRadius: radii.xs, marginTop: 2 },
  stepNext: { backgroundColor: colors.accentSoft },
  stepText: { color: colors.text, fontSize: 13, lineHeight: 19, flex: 1 },
  stepNum: { color: colors.accent, fontWeight: '800' },
  stepDone: { color: colors.muted, textDecorationLine: 'line-through' },
  note: { color: colors.warning, fontSize: 12, lineHeight: 17, marginTop: 10 },
  restart: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-end', marginTop: 10, padding: 4 },
  groupTitle: { color: colors.accent, fontSize: 12, fontWeight: '800', marginBottom: 4, marginTop: 4 },
  bulletRow: { flexDirection: 'row', gap: 6, marginBottom: 4 },
  bullet: { color: colors.accent, fontSize: 13, lineHeight: 19 },
  mono: { color: colors.text, fontSize: 12, fontFamily: 'monospace', backgroundColor: colors.input, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, flex: 1 },
  table: { borderWidth: 1, borderColor: colors.line, borderRadius: radii.xs, overflow: 'hidden', marginTop: 4 },
  tr: { flexDirection: 'row' },
  th: { backgroundColor: colors.card },
  td: { flex: 1, color: colors.text, fontSize: 11, lineHeight: 15, padding: 6 },
  thText: { color: colors.accent, fontWeight: '800' },
})

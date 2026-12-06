// Pure part of the current-line logic (multi-line accounts). No React Native imports,
// so it can run under node --test.
export type Line = {
  id: string
  account_id: string | null
  label: string
  plan_name: string | null
  installation_status: string | null
  is_holder: boolean
  open_balance: number
}

/** The line the app works on: the stored one if it is still mine, else the main line, else the first. */
export function chooseLine(lines: Line[], storedId: string | null): Line | null {
  if (lines.length === 0) return null
  return lines.find((l) => l.id === storedId) ?? lines.find((l) => l.is_holder) ?? lines[0]
}

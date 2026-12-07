import { normalizeTaskHighlight } from '../shared/task-highlight'
import { cfg, rScheme } from './state'

// Rows.tsx owns the primary StateDot in the leading slot. Restrict :has to
// that slot so hover cards, row actions and other plugins cannot claim a row.
const STATES = ['done', 'warning', 'error'] as const
type HighlightState = typeof STATES[number]
const selector = (state: HighlightState): string =>
  `[data-row-key^="session:"]:not([class*="_archived"]):has(> [class*="_slot"] > [data-state="${state}"]),`
  + `[class*="_searchResultRow"]:not([class*="_archived"]):has(> [class*="_searchResultHeading"] > [class*="_slot"] > [data-state="${state}"])`
const PREFIX = '--dsh-any-task-'
const NAMES = [...STATES.flatMap(state => ['fill', 'ink', 'marker'].map(name => `${state}-${name}`)), 'text-shadow']
let styleEl: HTMLStyleElement | null = null

function luminance(rgb: number[]): number {
  const v = rgb.map(channel => {
    const c = channel / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * v[0]! + 0.7152 * v[1]! + 0.0722 * v[2]!
}

function paint(accent: [number, number, number], dark: boolean, strength: number) {
  // Match the slider's alpha exactly. Estimate foreground contrast on the
  // theme surface; wallpaper detail remains visible through the actual fill.
  const rgba = (alpha: number) => `rgba(${accent.join(',')},${alpha.toFixed(3)})`
  const base = dark ? [24, 26, 32] : [250, 251, 253]
  const lightness = luminance(accent.map((c, i) => c * strength + base[i]! * (1 - strength)))
  const white = 1.05 / (lightness + 0.05), black = (lightness + 0.05) / 0.05
  return {
    fill: rgba(strength),
    ink: white >= black ? '#ffffff' : '#000000',
    marker: rgba(0.8 + strength * 0.2),
  }
}

/** Independent status accent, also used by the settings color swatches. */
export function taskHighlightColor(state: HighlightState = 'done'): string {
  const highlight = normalizeTaskHighlight(cfg.taskHighlight)
  const dark = rScheme() === 'dark'
  if (state === 'done') return highlight.color ?? (dark ? '#86c9ac' : '#477e66')
  return highlight.noticeColor ?? (state === 'error'
    ? dark ? '#df969a' : '#b7666b'
    : dark ? '#d6bb86' : '#957449')
}

/** Paint completion/attention states, independently of which task is selected. */
export function applyTaskHighlight(): void {
  const { opacity } = normalizeTaskHighlight(cfg.taskHighlight)
  if (opacity === 0) { removeTaskHighlight(); return }
  const dark = rScheme() === 'dark'
  document.documentElement.style.setProperty(`${PREFIX}text-shadow`, dark
    ? '0 1px 2px rgba(0,0,0,0.8),0 0 1px rgba(0,0,0,0.65)'
    : '0 1px 2px rgba(255,255,255,0.8),0 0 1px rgba(255,255,255,0.65)')
  for (const state of STATES) {
    const n = Number.parseInt(taskHighlightColor(state).slice(1), 16)
    const accent: [number, number, number] = [n >> 16, (n >> 8) & 255, n & 255]
    for (const [name, value] of Object.entries(paint(accent, dark, opacity))) {
      document.documentElement.style.setProperty(`${PREFIX}${state}-${name}`, value)
    }
  }
  if (styleEl?.isConnected) return
  styleEl = document.createElement('style')
  styleEl.dataset.plugin = 'dsh-any-background-task-highlight'
  const rule = (selector: string, part: string) => `${selector}{`
    + `background-color:var(${PREFIX}${part}fill)!important;`
    + `box-shadow:inset 2px 0 0 var(${PREFIX}${part}marker)!important;`
    + `color:var(${PREFIX}${part}ink)!important;`
    + `text-shadow:var(${PREFIX}text-shadow)!important;`
    + `--dsw-alias-label-primary:var(${PREFIX}${part}ink);`
    + `--dsw-alias-label-secondary:var(${PREFIX}${part}ink);`
    + `--dsw-alias-label-tertiary:var(${PREFIX}${part}ink)}`
  styleEl.textContent = STATES.map(state => rule(selector(state), `${state}-`)).join('')
  document.head.append(styleEl)
}

/** Restore host status paint on disable or plugin disposal. */
export function removeTaskHighlight(): void {
  styleEl?.remove()
  styleEl = null
  for (const name of NAMES) document.documentElement.style.removeProperty(PREFIX + name)
}

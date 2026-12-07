/** Appearance of unread completion and attention states in sidebar tasks. */
export interface TaskHighlight {
  /** null uses the muted completion green; custom values use six-digit hex. */
  color: string | null
  /** null uses muted gold for pending interactions and rose for execution errors. */
  noticeColor: string | null
  /** Translucent tint strength, independent of sidebar opacity; zero disables it. */
  opacity: number
}

export const DEFAULT_TASK_HIGHLIGHT: Readonly<TaskHighlight> = { color: null, noticeColor: null, opacity: 0.32 }

function normalizeColor(raw: unknown): string | null {
  if (typeof raw !== 'string' || !/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(raw)) return null
  const color = raw.toLowerCase()
  return color.length === 4 ? '#' + color.slice(1).split('').map(c => c + c).join('') : color
}

/** Normalize file/RPC values identically in the host and browser halves. */
export function normalizeTaskHighlight(raw: unknown): TaskHighlight {
  const value = raw !== null && typeof raw === 'object' ? raw as Partial<TaskHighlight> : {}
  return {
    color: normalizeColor(value.color),
    noticeColor: normalizeColor(value.noticeColor),
    opacity: typeof value.opacity === 'number' && Number.isFinite(value.opacity)
      ? Math.min(1, Math.max(0, value.opacity)) : DEFAULT_TASK_HIGHLIGHT.opacity,
  }
}

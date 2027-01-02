/** Shared node/client release routing. Facts are earned by the version adapters. */
export type HostChannel = '0.2.2' | '0.2.3' | '0.3.0' | '0.4.0' | '0.4.1' | 'unknown'
export type KnownChannel = Exclude<HostChannel, 'unknown'>

export interface SupportedRelease {
  readonly channel: KnownChannel
  readonly release: string
}

/** Oldest first. Minimum support is the 0.2.2 series, including prereleases. */
export const SUPPORTED_RELEASES: readonly SupportedRelease[] = [
  { channel: '0.2.2', release: '0.2.2-alpha.2' },
  { channel: '0.2.2', release: '0.2.2-alpha.3' },
  { channel: '0.2.2', release: '0.2.2-rc.1' },
  { channel: '0.2.2', release: '0.2.2-rc.2' },
  { channel: '0.2.2', release: '0.2.2-rc.3' },
  { channel: '0.2.2', release: '0.2.2-rc.4' },
  { channel: '0.2.2', release: '0.2.2-rc.5' },
  { channel: '0.2.3', release: '0.2.3-alpha.1' },
  { channel: '0.2.3', release: '0.2.3-alpha.2' },
  { channel: '0.2.3', release: '0.2.3-alpha.3' },
  { channel: '0.2.3', release: '0.2.3-alpha.4' },
  // Source and CSS checked at 741a7ae1a55f760398cf93ae3fd9dbd97cb07e90.
  { channel: '0.3.0', release: '0.3.0-alpha.1' },
  { channel: '0.3.0', release: '0.3.0-rc.1' },
  { channel: '0.3.0', release: '0.3.0-rc.2' },
  // Source and CSS checked at e018ed8b99eca2bef24dcd5299146e4e9ab002c4.
  { channel: '0.4.0', release: '0.4.0-alpha.1' },
  // Source and CSS checked at 361c7c02f1cdfd9afb63042cbbdf7f909d127754.
  { channel: '0.4.1', release: '0.4.1-alpha.2' },
]

/** exact: checked build; line: unchecked build on a checked patch line;
 * nearest: unchecked line; unresolved: no parseable host release. */
export type ChannelMatch = 'exact' | 'line' | 'nearest' | 'unresolved'
export interface HostVerdict {
  readonly channel: HostChannel
  readonly match: ChannelMatch
}

/** Resolved facts carried by the node half's read RPC. */
export interface HostInfo {
  version: string | null
  channel: HostChannel
}
export const UNKNOWN_HOST_INFO: HostInfo = { version: null, channel: 'unknown' }

const VERSION_RE = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/
export function looksLikeVersion(value: string): boolean {
  return VERSION_RE.test(value)
}

function core(version: string): readonly number[] | null {
  const match = VERSION_RE.exec(version)
  return match === null ? null : [Number(match[1]), Number(match[2]), Number(match[3])]
}
function compare(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i]! < b[i]! ? -1 : 1
  }
  return 0
}
const TABLE = SUPPORTED_RELEASES.map(row => ({ ...row, core: core(row.release)! }))

/** A checked patch line uses its line adapter. Unseen patch lines use the
 * conservative public-marker adapter; the manifest owns the admission floor. */
export function classifyRelease(version: string | null): HostVerdict {
  const host = version === null ? null : core(version)
  if (host === null) return { channel: 'unknown', match: 'unresolved' }
  const sameLine = TABLE.find(row => compare(row.core, host) === 0)
  if (sameLine !== undefined) {
    return { channel: sameLine.channel, match: TABLE.some(row => row.release === version) ? 'exact' : 'line' }
  }
  return { channel: 'unknown', match: 'nearest' }
}

export function channelOf(version: string | null): HostChannel {
  return classifyRelease(version).channel
}

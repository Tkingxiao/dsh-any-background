/**
 * The front door: resolve which DSH release this plugin is running under.
 *
 * WHY IT RUNS HERE (node) AND NOT IN THE BROWSER
 * The optional browser boot release describes the page at startup. Use the
 * serving profile's installation for the verdict shared by both halves.
 *
 * Two sources, most authoritative first:
 *   1. `ctx.get('profileContext')?.installAnchor` — the absolute path of the running
 *      app's own manifest (`<…>/node_modules/@deepseek-ai/dsh/package.json`; the
 *      host passes exactly that file, `new URL('../package.json', import.meta.url)`
 *      of its `dsh` package). Whatever process is serving this plugin is what that
 *      manifest versioned, so it needs no path guessing. Provided by
 *      `dsh-app-boot` only in a dsh-launched profile, hence optional.
 *   2. The installed manifest next to the launcher home:
 *      `<root>/versions/<ver>/node_modules/@deepseek-ai/dsh/package.json`, reached
 *      from `$DSH_HOME`'s `homes/<ver>` layout. For a host that gives no
 *      `profileContext`.
 * A home directory name alone is user-controlled and says nothing about the
 * release. Unresolved versions and unverified lines use the unknown adapter.
 *
 * @module
 */
import { readFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import { classifyRelease, looksLikeVersion, SUPPORTED_RELEASES, type HostInfo } from './channel'

export type { HostInfo } from './channel'

const SUPPORTED_HINT = [...new Set(SUPPORTED_RELEASES.map(row => row.channel))].join(', ')

/** Read the `version` field of a package manifest, or null when the file is
 *  missing, unreadable, not JSON or does not declare a release-looking version —
 *  every one of which just means "this hop has no answer". */
async function manifestVersion(file: string): Promise<string | null> {
  try {
    const raw = JSON.parse(await readFile(file, 'utf8')) as { name?: unknown; version?: unknown }
    if (raw.name !== '@deepseek-ai/dsh') return null
    if (typeof raw.version === 'string' && looksLikeVersion(raw.version.trim())) return raw.version.trim()
  } catch {
    /* not our layout, not our answer */
  }
  return null
}

/** A custom composition's own version is not the DSH release. */
async function versionFromAnchor(anchor: unknown): Promise<string | null> {
  if (typeof anchor !== 'string' || anchor === '') return null
  if (!/[/\\]package\.json$/.test(anchor)) return null
  return manifestVersion(anchor)
}

/** Hop 2: the installed manifest two levels up from a launcher home
 *  (`<root>/homes/<ver>` → `<root>/versions/<ver>`), or null when the layout does
 *  not apply (plain `~/.dsh`, non-launcher hosts). */
async function versionFromLauncher(homeDir: string): Promise<string | null> {
  const root = dirname(dirname(homeDir))
  const versionSeg = basename(homeDir)
  if (!looksLikeVersion(versionSeg)) return null
  return manifestVersion(
    join(root, 'versions', versionSeg, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'),
  )
}

/** The caller retains one promise per plugin mount, including after profile changes. */
export async function resolveHostInfo(installAnchor: unknown): Promise<HostInfo> {
  const version = await versionFromAnchor(installAnchor) ?? await versionFromLauncher(dshHomePath())
  const verdict = classifyRelease(version)
  if (verdict.match === 'nearest') {
    console.log(`dsh-any-background: host release ${version} is outside the verified lines, styling it as ${verdict.channel} (supports ${SUPPORTED_HINT})`)
  }
  return { version, channel: verdict.channel }
}

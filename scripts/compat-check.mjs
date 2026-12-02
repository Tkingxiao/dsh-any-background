/** Exercise release routing from the shipped source, including unverified hosts. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { SUPPORTED_RELEASES, classifyRelease } from '../src/host-compat/channel.ts'

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const declared = Object.keys(manifest.dsh.compatibility.dshReleases)
const registered = SUPPORTED_RELEASES.map(row => row.release)
assert.equal(new Set(registered).size, registered.length, 'duplicate release registration')
assert.deepEqual(registered, declared, 'manifest and adapter evidence must name the same releases in order')
for (const { release, channel } of SUPPORTED_RELEASES) {
  assert.deepEqual(classifyRelease(release), { channel, match: 'exact' }, release)
}

for (const [version, channel, match] of [
  ['0.2.1', '0.2.1', 'line'],
  ['0.2.2-alpha.99', '0.2.2', 'line'],
  ['0.2.3-alpha.99', '0.2.3', 'line'],
  ['0.2.3', '0.2.3', 'line'],
  ['0.2.4-alpha.1', '0.2.3', 'nearest'],
  ['1.0.0', '0.2.3', 'nearest'],
  ['0.2.0-rc.1', '0.2.1', 'nearest'],
  [null, 'unknown', 'unresolved'],
  ['', 'unknown', 'unresolved'],
  ['not-a-release', 'unknown', 'unresolved'],
]) {
  assert.deepEqual(classifyRelease(version), { channel, match }, String(version))
}

console.log(`compat: PASS - ${registered.length} exact releases and unverified-host fallback routing`)

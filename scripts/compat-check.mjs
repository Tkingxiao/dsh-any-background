/** Exercise release routing from the shipped source, including unverified hosts. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import semver from 'semver'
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
  ['0.2.2', '0.2.2', 'line'],
  ['0.2.2-alpha.99', '0.2.2', 'line'],
  ['0.2.3-alpha.99', '0.2.3', 'line'],
  ['0.2.3', '0.2.3', 'line'],
  ['0.2.4-alpha.1', 'unknown', 'nearest'],
  ['0.3.0-alpha.99', '0.3.0', 'line'],
  ['0.3.0-rc.3', '0.3.0', 'line'],
  ['0.3.0-rc.4+local.1', '0.3.0', 'line'],
  ['0.3.0', '0.3.0', 'line'],
  ['0.4.0-alpha.2', '0.4.0', 'line'],
  ['0.4.0-rc.1', '0.4.0', 'line'],
  ['0.4.0', '0.4.0', 'line'],
  ['0.4.1-alpha.3', '0.4.1', 'line'],
  ['0.4.1-rc.1', '0.4.1', 'line'],
  ['0.4.1', '0.4.1', 'line'],
  ['1.0.0', 'unknown', 'nearest'],
  [null, 'unknown', 'unresolved'],
  ['', 'unknown', 'unresolved'],
  ['not-a-release', 'unknown', 'unresolved'],
  ['0.3.0-rc..3', 'unknown', 'unresolved'],
]) {
  assert.deepEqual(classifyRelease(version), { channel, match }, String(version))
}

// npm ignores prereleases on a different tuple unless that tuple is named in
// the comparator set. DSH and dshmarket use includePrerelease instead (#47).
for (const includePrerelease of [false, true]) {
  const admits = version => semver.satisfies(version, manifest.engines.dsh, { includePrerelease })
  for (const version of [...registered, '0.2.2', '0.2.3', '0.3.0-alpha.2', '0.3.0-rc.3', '0.3.0-rc.4', '0.3.0', '0.4.0-alpha.2', '0.4.0-rc.1', '0.4.0', '0.4.1-alpha.1', '0.4.1-alpha.3', '0.4.1-rc.1', '0.4.1']) {
    assert.ok(admits(version), `must admit ${version} (includePrerelease=${includePrerelease})`)
  }
  for (const version of ['0.2.1', '0.2.2-alpha.1', '0.3.1-0', '0.3.1-alpha.1', '0.3.1-rc.1', '0.3.1', '0.4.0-alpha.0', '0.4.1-0', '0.4.2-0', '0.4.2-alpha.1', '0.4.2']) {
    assert.ok(!admits(version), `must reject ${version} (includePrerelease=${includePrerelease})`)
  }
}
console.log(`compat: PASS - ${registered.length} exact releases, adapter fallback and npm/DSH admission boundaries`)

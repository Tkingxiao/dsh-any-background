/**
 * Persistence smoke test — the config round trip that issues #28/#29 broke.
 *
 * Boots the BUILT host half (`lib/index.js`) against a fake host context and a
 * real HTTP server on two ephemeral ports, using a throwaway `$DSH_HOME`, then
 * drives the plugin's own RPC channel exactly the way the browser half does:
 *
 *   writeConfig -> theme-config.json on disk -> read -> same values back
 *
 * It exists because the config shape is declared in two halves and a key that
 * only one half knows is silently dropped by the server's sanitizer: the slider
 * moves, the write succeeds, and the value reverts on the next load (v0.2.8,
 * v0.2.9, and the「标题栏」 keys in 0.3.7). Run with `npm test`.
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const sandbox = mkdtempSync(join(tmpdir(), 'dab-smoke-'))
const home = join(sandbox, '0.2.2-rc.5')
mkdirSync(home)
process.env.DSH_HOME = home
const RPC_PATH = '/dsh-any-background'
// The browser half calls `ctx.connection.rpc.call('/dsh-any-background',
// 'dshAnyBackground/<method>', payload)`, which the host transport turns into
// POST <channel>/<endpoint> with the endpoint repeated as the envelope method.
const NS = 'dshAnyBackground'
const legacy = process.argv.includes('--legacy-auth')
const directAdmission = process.argv.includes('--admit-auth')
const ownerPeer = { id: 'webserver-admitted-peer', principal: { kind: 'owner' } }
const nonOwnerPeer = { id: 'webserver-viewer-peer', principal: { kind: 'viewer' } }
const admittedPeer = legacy || directAdmission ? undefined : ownerPeer
let admissionCalls = 0

const warnings = []
const originalWarn = console.warn
console.warn = (...args) => { warnings.push(args.join(' ')) }

const routes = new Map()
const installAnchor = join(sandbox, 'package.json')
writeFileSync(installAnchor, JSON.stringify({ name: directAdmission ? 'custom-composition' : '@deepseek-ai/dsh', version: '0.3.0-rc.2' }))
const ctx = {
  ...(legacy ? { profileContext: { installAnchor } } : { get: key => key === 'profileContext' ? { installAnchor } : undefined }),
  inject: (_deps, cb) => cb({
    effect: (fn) => { fn() },
    connection: legacy
      ? { requestRejection: req => req.headers['x-smoke-reject'] === '1' ? 403 : undefined }
      : { admit: req => {
        admissionCalls++
        assert.equal(directAdmission, true, 'already admitted WebServer requests must not reauthenticate')
        const rejection = Number(req.headers['x-smoke-reject'])
        return [401, 403, 503].includes(rejection) ? { rejection } : { peer: ownerPeer }
      } },
    webServer: {
      register: (route) => {
        routes.set(route.path, route)
        return () => routes.delete(route.path)
      },
    },
  }),
}

const plugin = await import('../lib/index.js')
plugin.apply(ctx)

// The plugin registers `/dsh-any-background` as a prefix and serves its own
// envelope protocol; a plain HTTP relay is all the test needs.
const prefix = routes.get(RPC_PATH)
assert.ok(prefix !== undefined, 'plugin did not register its RPC prefix')
assert.equal(prefix.auth, 'required', 'modern WebServer must authenticate the RPC route')
for (const route of routes.values()) {
  assert.equal(route.auth, route.path.endsWith('/upload') || route.path === RPC_PATH ? 'required' : 'anonymous',
    `${route.path}: writes require authentication; media can load without custom browser headers`)
}

const server = createServer((req, res) => {
  void prefix.handler(req, res, admittedPeer)
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const { port } = server.address()

async function rpc(method, payload) {
  const endpoint = `${NS}/${method}`
  const res = await fetch(`http://127.0.0.1:${port}${RPC_PATH}/${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'client-request', rpcId: 'smoke', method: endpoint, payload }),
  })
  const body = await res.json()
  assert.equal(body.type, 'server-response', `${method}: envelope type`)
  assert.equal(body.result.ok, true, `${method}: ${JSON.stringify(body.result.error)}`)
  return body.result.value
}

const configFile = join(home, '.dsh-any-background-data', 'theme-config.json')
const onDisk = () => JSON.parse(readFileSync(configFile, 'utf8'))

try {
  if (legacy || directAdmission) {
    for (const route of [RPC_PATH, '/dsh-any-background/wallpaper/upload', '/dsh-any-background/video/upload', '/dsh-any-background/font/upload']) {
      const rejectedServer = createServer((req, res) => { void routes.get(route).handler(req, res) })
      await new Promise(resolve => rejectedServer.listen(0, '127.0.0.1', resolve))
      try {
        for (const status of directAdmission ? [401, 403, 503] : [403]) {
          const denied = await fetch(`http://127.0.0.1:${rejectedServer.address().port}${route}`, {
            method: 'POST', headers: { 'x-smoke-reject': legacy ? '1' : String(status) },
          })
          assert.equal(denied.status, status, `${route}: request admission remains enforced`)
        }
      } finally { await new Promise(resolve => rejectedServer.close(resolve)) }
    }
  }
  for (const routePath of [RPC_PATH, '/dsh-any-background/wallpaper/upload', '/dsh-any-background/video/upload', '/dsh-any-background/font/upload']) {
    const route = routes.get(routePath)
    assert.ok(route !== undefined, `${routePath}: route registered for principal check`)
    const foreignServer = createServer((req, res) => { void route.handler(req, res, nonOwnerPeer) })
    await new Promise(resolve => foreignServer.listen(0, '127.0.0.1', resolve))
    try {
      const denied = await fetch(`http://127.0.0.1:${foreignServer.address().port}${routePath}`, { method: 'POST' })
      assert.equal(denied.status, 403, `${routePath}: authenticated non-owner must not reach a write route`)
    } finally {
      await new Promise(resolve => foreignServer.close(resolve))
    }
  }
  // 1. A fresh home materializes defaults, including the「标题栏」keys.
  const first = await rpc('read', {})
  assert.deepEqual(first.host, directAdmission ? { version: null, channel: 'unknown' } : { version: '0.3.0-rc.2', channel: '0.3.0' },
    'use the DSH install anchor, never a custom manifest version or the home directory name')
  assert.equal(first.firstRun, true, 'first read should report firstRun')
  assert.equal(first.config.blurs.headerBar, 30, 'default blurs.headerBar')
  assert.equal(first.config.headerBarOpacity, 0.5, 'default headerBarOpacity')
  assert.equal(first.config.strokes.headerBar.width, 0, 'default strokes.headerBar')
  assert.equal(first.config.captionInk, 'auto', 'default captionInk')
  assert.deepEqual(first.config.taskHighlight, { color: null, noticeColor: null, opacity: 0.32 }, 'default task highlight')
  assert.equal(first.config.protectThirdParty, true, 'default protectThirdParty')
  assert.deepEqual(first.config.bgStates, {}, 'default bgStates (no picture framed yet)')
  assert.equal(first.wallpaperKey, null, 'default read: no wallpaper content key')

  // 2. Values written through the RPC survive the sanitizer, on disk and on read.
  await rpc('writeConfig', {
    config: {
      blurs: { headerBar: 42, header: 44 },
      headerBarOpacity: 0.77,
      headerOpacity: 0.33,
      captionInk: 'theme',
      taskHighlight: { color: '#F80', noticeColor: '#A2F', opacity: 0.7 },
      protectThirdParty: false,
      bgStates: { '0123456789abcdef': { zoom: 1.5, x: 0.4, y: 0.6, iw: 800, ih: 600 } },
      strokes: { headerBar: { width: 2, color: 'theme', customColor: '#123456' } },
      profiles: [{
        id: 'smoke-profile',
        name: 'Smoke',
        createdAt: '2026-01-01T00:00:00.000Z',
        config: {
          taskHighlight: { color: '#12ABef', noticeColor: '#F30', opacity: 0.45 },
          blurs: { headerBar: 33, header: 22 },
          headerBarOpacity: 0.9,
          headerOpacity: 0.2,
          strokes: { headerBar: { width: 1, color: 'gray', customColor: '#808080' } },
        },
      }],
    },
  })

  const disk = onDisk()
  assert.equal(disk.blurs.headerBar, 42, 'disk: blurs.headerBar')
  assert.equal(disk.headerBarOpacity, 0.77, 'disk: headerBarOpacity')
  assert.equal(disk.strokes.headerBar.width, 2, 'disk: strokes.headerBar.width')
  assert.equal(disk.strokes.headerBar.color, 'theme', 'disk: strokes.headerBar.color')
  assert.equal(disk.blurs.header, 44, 'disk: existing blurs.header untouched')
  assert.equal(disk.headerOpacity, 0.33, 'disk: existing headerOpacity untouched')
  assert.equal(disk.captionInk, 'theme', 'disk: captionInk')
  assert.deepEqual(disk.taskHighlight, { color: '#ff8800', noticeColor: '#aa22ff', opacity: 0.7 }, 'disk: highlight normalized and persisted')
  assert.deepEqual(disk.profiles[0].config.taskHighlight, { color: '#12abef', noticeColor: '#ff3300', opacity: 0.45 }, 'disk: profile highlight kept')
  assert.equal(disk.protectThirdParty, false, 'disk: protectThirdParty')
  assert.deepEqual(disk.bgStates['0123456789abcdef'], { zoom: 1.5, x: 0.4, y: 0.6, iw: 800, ih: 600 }, 'disk: per-picture framing kept')
  assert.equal(disk.profiles.length, 1, 'disk: profile kept')
  assert.equal(disk.profiles[0].config.blurs.headerBar, 33, 'disk: profile blurs.headerBar')
  assert.equal(disk.profiles[0].config.blurs.header, 22, 'disk: profile blurs.header')
  assert.equal(disk.profiles[0].config.headerBarOpacity, 0.9, 'disk: profile headerBarOpacity')
  assert.equal(disk.profiles[0].config.strokes.headerBar.width, 1, 'disk: profile strokes.headerBar')

  // 3. A reload reads the same values back (the reported symptom was a reversion
  //    to defaults here).
  const reloaded = await rpc('read', {})
  assert.equal(reloaded.firstRun, false, 'second read is not a first run')
  assert.equal(reloaded.config.blurs.headerBar, 42, 'read: blurs.headerBar')
  assert.equal(reloaded.config.headerBarOpacity, 0.77, 'read: headerBarOpacity')
  assert.equal(reloaded.config.strokes.headerBar.width, 2, 'read: strokes.headerBar.width')
  assert.equal(reloaded.config.profiles[0].config.blurs.headerBar, 33, 'read: profile headerBar')
  assert.equal(reloaded.config.captionInk, 'theme', 'read: captionInk')
  assert.deepEqual(reloaded.config.taskHighlight, disk.taskHighlight, 'read: highlight round-trip')
  assert.deepEqual(reloaded.config.profiles[0].config.taskHighlight, disk.profiles[0].config.taskHighlight, 'read: profile highlight round-trip')
  assert.equal(reloaded.config.protectThirdParty, false, 'read: protectThirdParty')
  assert.deepEqual(reloaded.config.bgStates['0123456789abcdef'], { zoom: 1.5, x: 0.4, y: 0.6, iw: 800, ih: 600 }, 'read: per-picture framing round-trips')

  // 4. A value the host half does not know collapses to the default rather than
  //    reaching the browser half, where `rCaptionInk` would have to guess again.
  await rpc('writeConfig', { config: { captionInk: 'hot-pink' } })
  assert.equal(onDisk().captionInk, 'auto', 'disk: an unknown captionInk falls back to auto')
  for (const [raw, expected] of [
    [{ color: 'red;display:none', noticeColor: 'var(--x)', opacity: '0' }, { color: null, noticeColor: null, opacity: 0.32 }],
    [{ color: '#ffffff', noticeColor: '#ABC', opacity: 4 }, { color: '#ffffff', noticeColor: '#aabbcc', opacity: 1 }],
    [{ color: '#000000', opacity: -1 }, { color: '#000000', noticeColor: null, opacity: 0 }],
    [null, { color: null, noticeColor: null, opacity: 0.32 }],
  ]) {
    await rpc('writeConfig', { config: { taskHighlight: raw, profiles: [{ id: 'highlight', config: { taskHighlight: raw } }] } })
    assert.deepEqual(onDisk().taskHighlight, expected, 'disk: invalid highlight normalized')
    assert.deepEqual(onDisk().profiles[0].config.taskHighlight, expected, 'disk: invalid profile highlight normalized')
  }
  //    A boolean switch gets the same treatment: a string is not "truthy means on",
  //    it is an unknown value, and the pin must not silently switch itself off
  //    because some editor wrote `"false"` with quotes.
  await rpc('writeConfig', { config: { protectThirdParty: 'yes' } })
  assert.equal(onDisk().protectThirdParty, true, 'disk: a non-boolean protectThirdParty falls back to true')
  //    The per-picture framing map is content-keyed: a non-hex key or an entry
  //    with no intrinsic size is noise, not a frame, and must not reach the disk.
  await rpc('writeConfig', { config: { bgStates: {
    'not-a-hash': { zoom: 2, x: 0, y: 0, iw: 10, ih: 10 },
    'abcdef0123456789': { zoom: 2, x: 0, y: 0, iw: 0, ih: 0 },
  } } })
  assert.deepEqual(onDisk().bgStates, {}, 'disk: invalid / unframed bgStates entries are dropped')

  // 5. The rotation pool: same-millisecond adds get distinct file names, a
  //    manual activation persists the cursor server-side, and a remove keeps
  //    the cursor in range.
  const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
  const add1 = await rpc('rotationAdd', { dataUrl: PNG_1PX, thumb: PNG_1PX })
  assert.equal(add1.items.length, 1, 'rotationAdd: one item after the first add')
  const add2 = await rpc('rotationAdd', { dataUrl: PNG_1PX, thumb: PNG_1PX })
  assert.equal(add2.items.length, 2, 'rotationAdd: two items after the second add')
  assert.notEqual(add2.items[0].file, add2.items[1].file, 'rotationAdd: same-ms adds must not collide on one file name')
  assert.match(add2.items[1].file, /^wp-[\w-]+\.png$/i, 'rotationAdd: server-generated name shape')

  const activated = await rpc('rotationSet', { index: 1 })
  assert.equal(activated.wallpaperUrl, '/dsh-any-background/wallpaper', 'rotationSet: serve URL returned')
  // Issue #42: the response must identify the picture by CONTENT, because the
  // serve URL and the slot file name are the same for every pool item.
  assert.match(activated.wallpaperKey, /^[0-9a-f]{16}$/, 'rotationSet: content key returned')
  assert.equal(onDisk().rotation.current, 1, 'rotationSet: cursor persisted server-side')

  const removed = await rpc('rotationRemove', { index: 0 })
  assert.equal(removed.items.length, 1, 'rotationRemove: one item left')
  assert.ok(onDisk().rotation.current <= removed.items.length - 1, 'rotationRemove: cursor stays in range')

  // 5b. Server-side advance inside `read`: a due pool advances the cursor and
  //     persists the new state — the shared cadence math (src/shared/rotation.ts)
  //     exercised end-to-end through the real handler.
  const extra = await rpc('rotationAdd', { dataUrl: PNG_1PX, thumb: PNG_1PX })
  assert.equal(extra.items.length, 2, 'rotationAdd: pool re-filled to two items')
  await rpc('writeConfig', { config: { rotation: { enabled: true, mode: 'order', interval: 'daily', current: 0, items: extra.items, lastRotate: '2020-01-01T00:00:00.000Z' } } })
  const advanced = await rpc('read', {})
  assert.equal(advanced.rotated, true, 'read: a due rotation reports rotated')
  assert.equal(onDisk().rotation.current, 1, 'read: advanced cursor persisted')
  assert.notEqual(onDisk().rotation.lastRotate, '2020-01-01T00:00:00.000Z', 'read: lastRotate refreshed')
  // And the steady state: a lastRotate from today must not advance again.
  await rpc('writeConfig', { config: { rotation: { ...onDisk().rotation, lastRotate: new Date().toISOString() } } })
  const steady = await rpc('read', {})
  assert.equal(steady.rotated, false, 'read: a fresh lastRotate is not due again')

  // 5c. The 'hourly' cadence survives the sanitizer; an unknown interval still
  //     collapses to 'daily'.
  await rpc('writeConfig', { config: { rotation: { enabled: true, mode: 'order', interval: 'hourly', current: 0, items: [], lastRotate: null } } })
  assert.equal(onDisk().rotation.interval, 'hourly', 'writeConfig: hourly interval persists')
  await rpc('writeConfig', { config: { rotation: { enabled: true, mode: 'order', interval: 'minute', current: 0, items: [], lastRotate: null } } })
  assert.equal(onDisk().rotation.interval, 'daily', 'writeConfig: unknown interval falls back to daily')

  // 5d. rotationRestore rebuilds the pool wholesale: bytes land under the
  //     exported names, the config list matches, and activation works.
  const restored = await rpc('rotationRestore', { items: [{ file: 'wp-export-test.png', thumb: '', dataUrl: PNG_1PX }] })
  assert.equal(restored.ok, true, 'rotationRestore: ok')
  assert.equal(restored.items.length, 1, 'rotationRestore: item list rebuilt')
  assert.ok(existsSync(join(home, '.dsh-any-background-data', 'rotation', 'wp-export-test.png')), 'rotationRestore: file written under the exported name')
  assert.equal(onDisk().rotation.items[0].file, 'wp-export-test.png', 'rotationRestore: config points at the restored file')
  const activatedRestored = await rpc('rotationSet', { index: 0 })
  assert.equal(activatedRestored.wallpaperUrl, '/dsh-any-background/wallpaper', 'rotationSet: a restored item activates')

  // 5e. Named profiles capture image/video bytes outside theme-config.json,
  //     activate them back into the live slots, and prune/restore the
  //     content-addressed asset store for deletion and portable export.
  const captured = await rpc('profileCapture', { type: 'image' })
  assert.equal(captured.ok, true, 'profileCapture: active image captured')
  assert.match(captured.asset, /^[0-9a-f]{32}\.png$/, 'profileCapture: content-addressed safe file name')
  const assetPath = join(home, '.dsh-any-background-data', 'profile-assets', captured.asset)
  assert.ok(existsSync(assetPath), 'profileCapture: asset file written')
  await rpc('profileAssetsPrune', { keep: [captured.asset] })
  assert.ok(existsSync(assetPath), 'profileAssetsPrune: referenced asset kept')
  const cleared = await rpc('profileActivate', { kind: 'none', asset: null })
  assert.equal(cleared.wallpaperUrl, null, 'profileActivate: empty profile clears the image slot')
  const activatedProfile = await rpc('profileActivate', { kind: 'image', asset: captured.asset })
  assert.equal(activatedProfile.ok, true, 'profileActivate: image restored from profile asset')
  assert.match(activatedProfile.wallpaperKey, /^[0-9a-f]{16}$/, 'profileActivate: restored image has a content key')
  await rpc('profileAssetsPrune', { keep: [] })
  assert.equal(existsSync(assetPath), false, 'profileAssetsPrune: unreferenced asset removed')
  const restoredAsset = await rpc('profileAssetsRestore', { assets: { [captured.asset]: PNG_1PX } })
  assert.equal(restoredAsset.ok, true, 'profileAssetsRestore: exported asset restored')
  assert.ok(existsSync(assetPath), 'profileAssetsRestore: file recreated')
  await rpc('writeConfig', { config: { profiles: [{
    id: 'wallpaper-profile',
    name: 'Wallpaper',
    createdAt: '2026-01-01T00:00:00.000Z',
    config: {},
    background: {
      type: 'image',
      mode: 'fill',
      generatedBg: null,
      videoMime: null,
      bgState: { zoom: 1.4, x: 0.3, y: 0.7, iw: 1, ih: 1 },
      videoBgState: { zoom: 1, x: 0, y: 0, iw: 0, ih: 0 },
      asset: captured.asset,
    },
  }] } })
  assert.deepEqual(onDisk().profiles[0].background, {
    type: 'image',
    mode: 'fill',
    generatedBg: null,
    videoMime: null,
    bgState: { zoom: 1.4, x: 0.3, y: 0.7, iw: 1, ih: 1 },
    videoBgState: { zoom: 1, x: 0, y: 0, iw: 0, ih: 0 },
    asset: captured.asset,
  }, 'writeConfig: profile background metadata and asset reference round-trip')
  await rpc('writeConfig', { config: { profiles: [{ id: 'bad-asset', config: {}, background: { type: 'image', asset: '../wallpaper.png' } }] } })
  assert.equal(onDisk().profiles[0].background.asset, null, 'writeConfig: traversal-shaped profile asset reference is dropped')

  // And the name fence: a traversal-shaped name is refused at the handler
  // (the outer envelope is still ok:true — the refusal rides in value.ok).
  const badRestore = await fetch(`http://127.0.0.1:${port}${RPC_PATH}/${NS}/rotationRestore`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'client-request', rpcId: 'smoke', method: `${NS}/rotationRestore`, payload: { items: [{ file: '../evil.png', thumb: '', dataUrl: PNG_1PX }] } }),
  })
  const badBody = await badRestore.json()
  assert.equal(badBody.result.value.ok, false, 'rotationRestore: path traversal refused')

  // 5e. Issue #35 ②: the urlRefresh config round-trips and its fence holds —
  //     only http(s) URLs pass, unknown shapes collapse to the defaults, and
  //     a stored value survives the sanitizer (a key only the client declared
  //     would be dropped here with an "ignoring unknown config field" warning,
  //     which the drift check above would catch).
  await rpc('writeConfig', { config: { urlRefresh: { enabled: true, url: 'https://example.com/daily.jpg', last: '2020-01-01T00:00:00.000Z' } } })
  assert.deepEqual(onDisk().urlRefresh, { enabled: true, url: 'https://example.com/daily.jpg', last: '2020-01-01T00:00:00.000Z' }, 'writeConfig: urlRefresh persists')
  await rpc('writeConfig', { config: { urlRefresh: { enabled: true, url: 'javascript:alert(1)', last: 42 } } })
  assert.deepEqual(onDisk().urlRefresh, { enabled: true, url: '', last: null }, 'writeConfig: non-http url and non-string last collapse to defaults')
  await rpc('writeConfig', { config: { urlRefresh: null } })
  assert.deepEqual(onDisk().urlRefresh, { enabled: false, url: '', last: null }, 'writeConfig: absent urlRefresh normalizes to defaults')

  // 6. The wallpaper upload route refuses a body whose bytes are not an image
  //    even when the Content-Type claims one (the same fence as the URL
  //    download), and accepts real PNG bytes.
  const uploadRoute = routes.get('/dsh-any-background/wallpaper/upload')
  assert.ok(uploadRoute !== undefined, 'wallpaper upload route registered')
  const uploadServer = createServer((req, res) => { void uploadRoute.handler(req, res, admittedPeer) })
  await new Promise(resolve => uploadServer.listen(0, '127.0.0.1', resolve))
  try {
    const uploadBase = `http://127.0.0.1:${uploadServer.address().port}/dsh-any-background/wallpaper/upload`
    const bad = await fetch(uploadBase, {
      method: 'POST',
      headers: { 'Content-Type': 'image/png' },
      body: Buffer.from('this is definitely not an image'),
    })
    assert.equal(bad.status, 415, 'wallpaper upload: non-image bytes refused with 415')
    const good = await fetch(uploadBase, {
      method: 'POST',
      headers: { 'Content-Type': 'image/png' },
      body: Buffer.from(PNG_1PX.slice('data:image/png;base64,'.length), 'base64'),
    })
    assert.equal(good.status, 200, 'wallpaper upload: real PNG bytes accepted')
    const goodBody = await good.json()
    assert.match(goodBody.wallpaperKey, /^[0-9a-f]{16}$/, 'wallpaper upload: content key returned')
    // The same bytes must hash to the same key through a later `read`, or the
    // client would store one frame under a key the next boot cannot find.
    const keyed = await rpc('read', {})
    assert.equal(keyed.wallpaperKey, goodBody.wallpaperKey, 'read: wallpaperKey matches the uploaded bytes')
  } finally {
    await new Promise(resolve => uploadServer.close(resolve))
  }

  // 7. The sanitizer must not call any of these keys unknown — that warning is
  //    exactly what the bug report captured.
  const drift = warnings.filter(w => w.includes('ignoring unknown config field'))
  assert.deepEqual(drift, [], `unexpected config drift warnings: ${drift.join(' | ')}`)

  // 8. Version gate + bundle freshness (§C, §0). `app-boot`'s `unmetRequirements`
  //    reads `engines.dsh` ALONE when present and ignores peerDependencies, so the
  //    four manifest places can silently disagree; and `lib/` is the publishable, so
  //    a `src/` change that was never bundled ships the OLD version facts.
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const gateStrings = {
    'engines.dsh': manifest.engines.dsh,
    'dsh.compatibility.dsh': manifest.dsh.compatibility.dsh,
    'dependency @deepseek-ai/dsh-home-paths': manifest.dependencies['@deepseek-ai/dsh-home-paths'],
    ...Object.fromEntries(Object.entries(manifest.peerDependencies)
      .filter(([name]) => name.startsWith('@deepseek-ai/dsh-'))
      .map(([name, range]) => [`peer ${name}`, range])),
  }
  const verified = Object.keys(manifest.dsh.compatibility.dshReleases)
  assert.ok(verified.length > 0, 'dshReleases names no verified host build')
  assert.equal(Object.keys(gateStrings).length, 9, 'engine, compatibility, home-paths and six client peers')
  for (const [where, range] of Object.entries(gateStrings)) {
    assert.equal(range, manifest.engines.dsh, `${where} disagrees with the enforced host gate`)
    assert.ok(range.length <= 256, `${where} would be discarded by dshmarket (#47)`)
  }
  //    A FIFTH gate place lives outside package.json: `pnpm-lock.yaml` records each peer
  //    range as an importer `specifier`, and CI installs the publish job with
  //    `--frozen-lockfile`. Widen the range without re-resolving the lock and the release
  //    cuts a GitHub release whose npm publish silently never happens (`b25114a`, v0.5.1).
  const lock = readFileSync(new URL('../pnpm-lock.yaml', import.meta.url), 'utf8').replaceAll('\r\n', '\n')
  const packagesAt = lock.indexOf('\npackages:')
  const importers = packagesAt > 0 ? lock.slice(0, packagesAt) : lock
  for (const [name, range] of Object.entries({ ...manifest.peerDependencies, ...manifest.dependencies })) {
    if (!name.startsWith('@deepseek-ai/dsh')) continue
    const spec = new RegExp(`'${name}':\\n[ ]*specifier: (.+)`).exec(importers)?.[1]?.trim().replace(/^'(.*)'$/, '$1')
    assert.equal(spec, range,
      `pnpm-lock.yaml disagrees with package.json for ${name} — CI's --frozen-lockfile install fails and the release never reaches npm (§C)`)
  }
  const reactSpec = /\n      react:\n[ ]*specifier: (.+)/.exec(importers.replaceAll('\r\n', '\n'))?.[1]?.trim()
  assert.equal(reactSpec, manifest.peerDependencies.react, 'React peer range must also match the lock importer')
  // Each verified build must route to an adapter folder, through a channel the
  // client bundle actually carries — a `SUPPORTED_RELEASES` row whose channel has
  // no folder is a runtime crash the type system cannot see from here.
  const clientBundle = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
  const hostBundle = readFileSync(new URL('../lib/index.js', import.meta.url), 'utf8')
  for (const release of verified) {
    assert.ok(hostBundle.includes(`'${release}'`) || hostBundle.includes(`"${release}"`),
      `lib/index.js was not rebuilt after ${release} joined SUPPORTED_RELEASES (§0: lib/ IS the release)`)
  }
  const channels = new Set(
    (hostBundle.match(/channel: (['"])(0\.[^'"]+)\1/g) ?? []).map(s => s.slice(10, -1)),
  )
  assert.ok(channels.size >= 2, `expected one channel per verified patch line, got ${[...channels].join(',') || '(none)'}`)
  for (const channel of channels) {
    assert.ok(clientBundle.includes(`'${channel}'`) || clientBundle.includes(`"${channel}"`),
      `channel ${channel} is routed by the node half but has no adapter in lib/client.js (§D)`)
  }

  // Inline `code` chips (:not(pre)>code) must never receive backdrop-filter:
  // when laid out as `display:inline` and wrapped across lines (e.g. prose
  // tables in dsh-genui or compact markdown), Chromium frosts the union
  // bounding box across lines and obscures sibling text on the same line.
  assert.doesNotMatch(
    clientBundle,
    /:not\(pre\)>code\{[^}]*backdrop-filter:var\(--dsh-any-blur-prod/,
    'lib/client.js must not apply backdrop-filter to :not(pre)>code (cross-line blur mosaic)',
  )
  assert.match(
    clientBundle,
    /:not\(pre\)>code\{background-color:color-mix\(/,
    'lib/client.js must retain alpha modulation (color-mix) for :not(pre)>code',
  )

  if (!legacy) assert.equal(admissionCalls > 0, directAdmission, 'direct admission only runs without a WebServer peer')
  originalWarn(`smoke: PASS (${legacy ? 'requestRejection' : directAdmission ? 'connection.admit' : 'WebServer admitted peer'}) — settings, profiles, rotation pool, uploads, version gate`)
} finally {
  console.warn = originalWarn
  await new Promise(resolve => server.close(resolve))
  rmSync(sandbox, { recursive: true, force: true })
}

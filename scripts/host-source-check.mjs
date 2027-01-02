/** Read-only verification against a pinned host source tree, not a host boot. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const host = resolve(process.argv[2] ?? '')
assert.ok(process.argv[2], 'expected <host-root>')
const git = (...args) => execFileSync('git', args, { cwd: host, encoding: 'utf8' }).trim()
const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const baselines = [
  ['0.3.0-alpha.1', '741a7ae1a55f760398cf93ae3fd9dbd97cb07e90'],
  ['0.3.0-rc.1', 'bb6cdc38265d7e445b9ae6e18ff025cc918a9b87'],
  ['0.3.0-rc.2', '3c8592f5417a5cb74e52832ac656260f3a3b58ee'],
  ['0.4.0-alpha.1', 'e018ed8b99eca2bef24dcd5299146e4e9ab002c4'],
  ['0.4.1-alpha.2', '361c7c02f1cdfd9afb63042cbbdf7f909d127754'],
]
for (const [version, expected] of baselines) {
  const ref = 'dsh-v' + version
  const sha = git('rev-parse', `${ref}^{commit}`)
  assert.equal(sha, expected, ref)
  assert.equal(manifest.dsh.compatibility.dshReleases[version], 'compatible')
  checkSource(ref, sha, version)
}
// Allow the caller to check a post-tag checkout reporting the same version.
if (process.argv[3]) checkSource(process.argv[3], git('rev-parse', `${process.argv[3]}^{commit}`), baselines.at(-1)[0])

function checkSource(ref, sha, version) {
  const source = path => git('show', `${sha}:${path}`)
  const client = path => source(`packages/client/${path}`)
  const gate = source('packages/boot/app-boot/src/plugin-compatibility.ts')
  assert.match(gate, /includePrerelease: true/)
  assert.match(gate, /Object\.hasOwn\(engines, 'dsh'\)/)
  for (const path of ['apps/cli/package.json', 'packages/boot/app-boot/package.json']) {
    assert.equal(JSON.parse(source(path)).version, version, path)
  }
  for (const pkg of ['store', 'locale', 'connection', 'ui-settings', 'ui-theme', 'ui-sidebar-right']) {
    const pkgManifest = JSON.parse(source(`packages/client/${pkg}/package.json`))
    assert.ok(pkgManifest.exports['.'], `${pkg}: public root export`)
    if (pkg !== 'store') assert.ok(pkgManifest.exports['./client'], `${pkg}: public client export`)
    else assert.equal(pkgManifest.exports['./client'], undefined, 'store is a static library with a root-only public entry')
  }
  assert.match(client('store/src/index.ts'), /export \* from '\.\/client\/index.ts'/)
  assert.match(client('store/src/client/index.ts'), /create\(scopeKey\?: string\)/)
  assert.match(client('modules/src/client/system.ts'), /private resolveModuleId/)
  assert.match(client('connection/src/client/rpc.ts'), /async call\(channel, endpoint, payload/)
  assert.match(client('connection/src/rpc-host.ts'), /admit\(request: ConnectionTrustRequest\): PeerAdmission/)
  const web = source('packages/host/webserver/src/index.ts')
  assert.match(web, /await responder.handler\(req, res, admission.peer\)/)
  assert.match(web, /auth\?: WebAuthenticationRule/)
  assert.doesNotMatch(web, /\badmit\(/, 'admit belongs to Connection, not WebServer')
  assert.match(client('ui-settings/src/client/contract/slots.ts'), /'settings.section': \{ kind: 'list'; scope: 'root'/)
  assert.match(client('ui-settings-general/src/client/SettingsRoot.tsx'), /renderSlot\('settings.section.icon'.*?only: row.id/s)
  assert.match(client('ui-sidebar-right/src/client/contract/slots.ts'), /'sidebar.right.pane.tab'/)
  assert.match(client('ui-sidebar-right/src/client/tab-registry.ts'), /register\(definition: SidebarRightTabDefinition/)
  const theme = client('ui-theme/src/client/index.ts')
  for (const method of ['getTheme', 'setTheme', 'register', 'overrideTokens']) assert.ok(theme.includes(`${method}(`), method)
  const tokens = client('ui-theme/src/styles/design-platform.css')
  for (const name of ['--dsw-alias-brand-primary', '--dsw-alias-label-primary-inverted',
    '--dsw-alias-bg-base', '--dsw-specific-sidebar-fill', '--dsw-specific-sidebar-wash-top',
    '--dsw-specific-sidebar-wash-bottom', '--dsw-alias-bg-layer-1', '--dsw-alias-bg-layer-2', '--dsw-alias-bg-layer-3',
    '--dsw-specific-input-major', '--dsw-specific-menu', '--dsw-menu-surface-fill', '--dsw-alias-menu-group-header-fill',
    '--dsw-alias-hovercard-bg']) assert.ok(tokens.includes(`${name}:`), name)
  assert.match(client('ui-theme/src/styles/gradient-shadow-text.css'), /--dsw-menu-backdrop-filter:/)
  assert.match(client('ui-theme/src/styles/base.css'), /body\s*\{[\s\S]*?--dsw-font-family:/)
  const slots = client('ui-conversation/src/client/skeleton/ConversationSession.tsx')
  for (const key of ['conversation.session.header.actions', 'conversation.session.header.utilities',
    'conversation.session.header.corner', 'conversation.session.header.lineage']) assert.ok(slots.includes(`'${key}'`), key)
  assert.match(client('ui-renderer/src/client/scoped-slots.tsx'), /data-slot=\{slotKey\}/)
  assert.match(client('ui-renderer/src/client/styles/document-styles.ts'), /setAttribute\('data-plugin', owner\)/)
  assert.match(client('ui-primitives/src/client/HoverCard.module.css'), /\.surfaceTheme\s*\{[\s\S]*?background: var\(--dsw-alias-bg-layer-1\)/)
  const layout = client('ui-layout/src/client/AppFrame.tsx')
  assert.match(layout, /css\.sidebarCol.*<CenterColumn .*<RightbarColumn /s)
  assert.match(layout, /data-rightbar-col/)
  assert.match(client('ui-primitives/src/client/MenuSurface.tsx'), /data-menu-material/)
  assert.match(client('ui-primitives/src/client/MenuSurface.module.css'), /\.material\s*\{[^}]*z-index: -1;[^}]*background: var\(--dsw-menu-surface-fill\);[^}]*backdrop-filter: var\(--dsw-menu-backdrop-filter\)/)
  const manager = client('ui-plugin-manager/src/client/PluginManagerPage.tsx')
  assert.match(manager, /data-plugin-panel/)
  if (version.startsWith('0.4.')) {
    const workspace = client('ui-plugin-manager/src/client/MyPluginsWorkspace.tsx')
    assert.match(manager, /data-plugin-body/)
    assert.match(workspace, /data-plugin-scroll-list/)
    assert.match(workspace, /data-mine-group=\{group\.id\}/)
    assert.match(client('connection/src/rpc-host.ts'), /peer\.principal\.kind !== 'owner'/)
    const rowPaths = git('ls-tree', '-r', '--name-only', sha, 'packages/client/ui-workspace/src/client/rows').split(/\r?\n/)
    const splitSearchRow = rowPaths.find(path => path.endsWith('/SearchResultItem.tsx'))
    const searchRows = splitSearchRow === undefined
      ? client('ui-workspace/src/client/rows/Rows.tsx')
      : source(splitSearchRow)
    assert.match(searchRows, /css\.searchResultRow[\s\S]*?css\.searchResultHeading[\s\S]*?css\.slot[\s\S]*?SessionStatusDots/,
      'search status remains in the leading slot regardless of component file placement')
  } else {
    assert.match(manager, /data-plugin-scope="global".*?<ul className=\{css\.cards\}/s)
    assert.match(manager, /data-plugin-loading.*?<ul className=\{css\.cards\}/s)
  }
  console.log(`host source: PASS - ${ref} ${sha}; public exports, services, slots, tokens, layout and HTTP admission`)
}

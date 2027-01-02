/** Optional source/CSS fixture audit; requires a host checkout with web test deps.
 * node scripts/compat-browser-check.mjs <host-root> <output-dir> [before-wallpaper.ts]
 * This does not boot DSH or test native desktop window composition.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { SUPPORTED_RELEASES } from '../src/host-compat/channel.ts'
import { UI_CSS } from '../src/client/components/ui.css.ts'
import { checkWallpaperRoot } from './wallpaper-root-check.mjs'
import { checkMenuSurfaces } from './menu-surface-check.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const [hostArg, outputArg, beforeArg] = process.argv.slice(2)
assert.ok(hostArg && outputArg, 'expected <host-root> <output-dir> [before-wallpaper.ts]')
const hostRoot = resolve(hostArg)
const output = resolve(outputArg)
mkdirSync(output, { recursive: true })
const localRequire = createRequire(resolve(root, 'package.json'))
const hostRequire = createRequire(resolve(hostRoot, 'apps/web/package.json'))
const buildRequire = createRequire(localRequire.resolve('tsdown'))
const { rolldown } = await import(pathToFileURL(buildRequire.resolve('rolldown')).href)
const { transform } = hostRequire('lightningcss')
const { chromium } = hostRequire('playwright')
const wallpaperPath = resolve(root, 'src/client/wallpaper.ts')
const sourceImport = path => JSON.stringify(path.replaceAll('\\', '/'))

async function bundle(wallpaperSource) {
  const entry = '\0dab-compat-fixture'
  const build = await rolldown({
    input: entry,
    platform: 'browser',
    plugins: [{
      name: 'compat-fixture',
      resolveId: id => id === entry ? entry : null,
      load(id) {
        if (wallpaperSource && resolve(id) === wallpaperPath) return wallpaperSource
        if (id !== entry) return null
        return `
          import {applyWp, applyPartBlurs, partHighlightElements, teardownWp, PRODUCED_RULE, STROKE_RULE} from ${sourceImport(wallpaperPath)};
          import {adoptHostInfo, rHostAdapter} from ${sourceImport(resolve(root, 'src/client/host-compat/release.ts'))};
          import {mountStaticStyles} from ${sourceImport(resolve(root, 'src/client/host-compat/styles.ts'))};
          import {cfg, DEFAULT_CONFIG, setWpImageUrl, setWpVideoUrl, setWpUrl} from ${sourceImport(resolve(root, 'src/client/state.ts'))};
          import {defaultParamsFor} from ${sourceImport(resolve(root, 'src/client/utils/bg-generators.ts'))};
          import {applyTaskHighlight, removeTaskHighlight} from ${sourceImport(resolve(root, 'src/client/task-highlight.ts'))};
          window.dabAudit = {applyWp, applyPartBlurs, partHighlightElements, teardownWp, PRODUCED_RULE, STROKE_RULE,
            adoptHostInfo, rHostAdapter, mountStaticStyles, cfg, DEFAULT_CONFIG, setWpImageUrl, setWpVideoUrl, setWpUrl,
            defaultParamsFor, applyTaskHighlight, removeTaskHighlight};
        `
      },
    }],
  })
  try {
    const result = await build.generate({ format: 'iife' })
    return result.output.find(item => item.type === 'chunk').code
  } finally {
    await build.close()
  }
}

const code = await bundle()
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const results = { browser: browser.version(), hostHead: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: hostRoot, encoding: 'utf8' }).trim(), layouts: [], pr: null }
try {
  results.wallpaperRoot = await checkWallpaperRoot(browser, code, output)
  results.settings = []
  for (const width of [320, 390, 620, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, reducedMotion: 'reduce' })
    try {
      await page.setContent(`<!doctype html><style>body{margin:0;font:14px Arial}${UI_CSS}</style>
        <div style="padding:0 16px"><div class="dab-root" data-dab-surface="settings"><div class="dab-shell">
          <nav class="dab-nav"><div class="dab-brand"><div class="dab-brand-tile">*</div>
            <div><div class="dab-brand-name">主题</div><div class="dab-brand-tag">外观定制</div></div></div>
            <div class="dab-nav-list">${['色彩', '界面', '字体', '背景', '配置'].map(label =>
              `<button class="dab-nav-item"><span style="width:16px;flex:none">*</span><span>${label}</span></button>`).join('')}</div>
          </nav><div class="dab-page"><section class="dab-card dab-task-highlight">
            <div class="dab-part-name dab-task-title">任务状态高亮</div>
            ${['完成未读颜色', '通知待处理颜色'].map(label => `<div class="dab-row-head"><span class="dab-slider-label">${label}</span><div class="dab-task-colors">
              <input class="dab-task-color" type="color"><button class="dab-icon-btn">*</button></div></div>`).join('')}
            <div class="dab-slider-block"><span class="dab-slider-label">高亮强度</span>
              <div style="display:flex;align-items:center;gap:10px"><input type="range" class="dab-slider">
                <span class="dab-slider-val">100%</span><input type="number" class="dab-slider-num" value="100"></div>
            </div></section><button class="dab-btn dab-btn-primary">Upload</button>
            <button class="dab-chip is-active">Auto</button><span class="dab-type-check">✓</span></div></div></div></div>`)
      const bounds = await page.evaluate(() => {
        const root = document.querySelector('.dab-root').getBoundingClientRect()
        const body = document.querySelector('.dab-page').getBoundingClientRect()
        const card = document.querySelector('.dab-task-highlight')
        const controls = [...card.querySelectorAll('input,button')].map(el => {
          const rect = el.getBoundingClientRect()
          return { left: rect.left, right: rect.right }
        })
        const nav = document.querySelector('.dab-nav-list')
        const tabsFit = () => nav.scrollWidth <= nav.clientWidth && [...nav.children].every(tab => {
          const rect = tab.getBoundingClientRect()
          return rect.left >= root.left && rect.right <= root.right + 0.5
        })
        const zh = tabsFit()
        const labels = ['Color', 'Interface', 'Font', 'Background', 'Profile']
        nav.querySelectorAll('button span:last-child').forEach((el, i) => { el.textContent = labels[i] })
        document.querySelector('.dab-brand-tag').textContent = 'Appearance'
        const en = tabsFit()
        // DSH's default palette uses the same color for brand-text and brand-primary.
        const legible = ['#111', '#eee'].every((fill, i) => {
          const style = document.body.style
          style.setProperty('--dsw-alias-brand-primary', fill)
          style.setProperty('--dsw-alias-brand-text', fill)
          style.setProperty('--dsw-alias-label-primary-inverted', i ? '#000' : '#fff')
          return [...document.querySelectorAll('.dab-brand-tile,.dab-btn-primary,.dab-chip,.dab-type-check')].every(el => {
            const cs = getComputedStyle(el)
            return cs.color === (i ? 'rgb(0, 0, 0)' : 'rgb(255, 255, 255)') && cs.color !== cs.backgroundColor
          })
        })
        return { zh, en, legible, root: { left: root.left, right: root.right }, body: { left: body.left, right: body.right },
          overflow: card.scrollWidth > card.clientWidth, controls }
      })
      assert.ok(bounds.body.left >= bounds.root.left && bounds.body.right <= bounds.root.right + 0.5,
        `${width}px: settings page must stay inside its container: ${JSON.stringify(bounds)}`)
      assert.equal(bounds.overflow, false, `${width}px: highlight controls must fit`)
      assert.ok(bounds.zh && bounds.en, `${width}px: all five navigation labels must fit in both locales`)
      assert.ok(bounds.legible, `${width}px: icons and button labels must contrast with default light and dark fills`)
      assert.ok(bounds.controls.every(rect => rect.left >= bounds.root.left && rect.right <= bounds.root.right + 0.5),
        `${width}px: inputs must stay visible`)
      results.settings.push({ width, ...bounds })
    } finally { await page.close() }
  }
  for (const { release, channel } of SUPPORTED_RELEASES) {
    const tag = `dsh-v${release}`
    const filename = 'packages/client/ui-layout/src/client/AppFrame.module.css'
    const hostCss = execFileSync('git', ['show', `${tag}:${filename}`], { cwd: hostRoot })
    const compiled = transform({ filename, code: hostCss, cssModules: { pattern: '[hash]_[local]' } })
    const classes = Object.fromEntries(Object.entries(compiled.exports).map(([name, value]) => [name, value.name]))
    const rowsFilename = 'packages/client/ui-workspace/src/client/rows/Rows.module.css'
    const rows = transform({ filename: rowsFilename,
      code: execFileSync('git', ['show', `${tag}:${rowsFilename}`], { cwd: hostRoot }), cssModules: { pattern: '[hash]_[local]' } })
    const rowClasses = Object.fromEntries(Object.entries(rows.exports).map(([name, value]) => [name, value.name]))
    const rowSource = execFileSync('git', ['show', `${tag}:${rowsFilename.replace('.module.css', '.tsx')}`], { cwd: hostRoot, encoding: 'utf8' })
    const rowPaths = execFileSync('git', ['ls-tree', '-r', '--name-only', tag, 'packages/client/ui-workspace/src/client/rows'], { cwd: hostRoot, encoding: 'utf8' }).split(/\r?\n/)
    const splitSearchRow = rowPaths.find(path => path.endsWith('/SearchResultItem.tsx'))
    const searchSource = splitSearchRow === undefined
      ? rowSource
      : execFileSync('git', ['show', `${tag}:${splitSearchRow}`], { cwd: hostRoot, encoding: 'utf8' })
    const searchBody = searchSource.slice(searchSource.indexOf('export function SearchResultItem'))
    const searchRowStart = searchBody.slice(0, searchBody.indexOf('css.searchResultRow'))
    const searchTag = [...searchRowStart.matchAll(/<(button|div)\b/g)].at(-1)?.[1]
    assert.ok(searchTag, `${tag}: search row element is read from native Rows.tsx`)
    const dotPath = execFileSync('git', ['ls-tree', '-r', '--name-only', tag, 'packages/client/ui-primitives/src'], { cwd: hostRoot, encoding: 'utf8' })
      .split(/\r?\n/).find(path => path.endsWith('/StateDot.tsx'))
    assert.ok(dotPath, `${tag}: native StateDot source exists`)
    const dotSource = execFileSync('git', ['show', `${tag}:${dotPath}`], { cwd: hostRoot, encoding: 'utf8' })
    assert.ok(dotSource.includes('data-state={state}') && rowSource.includes('<StateDot state={statuses[0].state}')
      && rowSource.includes('<span className={css.slot}>'), `${tag}: primary status remains in the leading slot`)
    assert.ok(classes.sidebarCol && classes.centerCol && classes.rightbarCol && classes.overlayLayer, `${tag}: missing column classes`)
    const primitivePaths = execFileSync('git', ['ls-tree', '-r', '--name-only', tag, 'packages/client/ui-primitives/src'], { cwd: hostRoot, encoding: 'utf8' }).split(/\r?\n/)
    let primitiveCss = ''
    const primitiveClasses = {}
    for (const name of ['MenuSurface', 'HoverCard']) {
      const path = primitivePaths.find(path => path.endsWith(`/${name}.module.css`))
      assert.ok(path, `${tag}: ${name} source CSS`)
      const css = transform({ filename: path, code: execFileSync('git', ['show', `${tag}:${path}`], { cwd: hostRoot }), cssModules: { pattern: '[hash]_[local]' } })
      primitiveCss += css.code.toString()
      Object.assign(primitiveClasses, Object.fromEntries(Object.entries(css.exports).map(([key, value]) => [key, value.name])))
    }
    results.surfaces ??= []
    results.surfaces.push(await checkMenuSurfaces(browser, code, { release, primitiveCss, classes: primitiveClasses,
      themeSurface: !!primitiveClasses.surfaceTheme }, output))
    for (const [width, height, drawer] of [[1280, 800, false], [390, 844, false], ...(classes.drawerMask ? [[390, 844, true]] : [])]) {
      const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' })
      const pageErrors = []
      page.on('pageerror', error => pageErrors.push(error.message))
      try {
        await page.setContent(`<style>
          :root{--dsw-alias-bg-base:#fff;--dsw-specific-sidebar-fill:#eee;--dsw-alias-border-l3:#bbb;
            --dsw-alias-bg-mask-1:#0005;--dsw-mask-blur:blur(4px);--ds-transition-duration-slow:0s}
          html,body{height:100%;margin:0}button{margin:24px}
          ${compiled.code.toString()}
          ${rows.code.toString()}
          :root{--dsh-sidebar-row-padding:16px;--dsh-sidebar-label-gap:8px;--dsh-sidebar-paint-inset:4px;
            --dsw-alias-label-primary:#17191f;--dsw-alias-interactive-bg-hover:rgba(20,30,40,.08)}
          </style>
          <div id="frame" class="${classes.frame}" ${drawer ? 'data-sidebar-drawer' : ''}
            style="grid-template-columns:${drawer ? '0px' : '180px'} minmax(0,1fr) 80px">
            ${drawer ? `<div id="mask" class="${classes.drawerMask}" data-sidebar-mask></div>` : ''}
            <div id="sidebar" class="${classes.sidebarCol}" ${drawer ? 'style="width:280px"' : ''}>
              <div id="workspace" data-row-key="workspace:one" class="${rowClasses.projectRow}"><span class="${rowClasses.folderActive}">Folder</span><span class="${rowClasses.title}">Workspace</span></div>
              <div id="task" role="treeitem" aria-selected="false" data-row-key="session:one" class="${rowClasses.sessionRow}"><span class="${rowClasses.slot}"><span data-state="done"></span></span><span class="${rowClasses.title}">Unread completion</span></div>
              <div id="other" role="treeitem" aria-selected="true" data-row-key="session:two" class="${rowClasses.sessionRow} ${rowClasses.selected}">Selected idle task</div>
              <div id="notice" data-row-key="session:three" class="${rowClasses.sessionRow}"><span class="${rowClasses.slot}"><span data-state="warning"></span></span>Waiting for approval</div>
              <div id="failed" data-row-key="session:four" class="${rowClasses.sessionRow}"><span class="${rowClasses.slot}"><span data-state="error"></span></span>Execution failed</div>
              <div id="running" data-row-key="session:five" class="${rowClasses.sessionRow}"><span class="${rowClasses.slot}"><span data-state="ongoing"></span></span>Running task</div>
              <div id="archived" data-row-key="session:six" class="${rowClasses.sessionRow} ${rowClasses.archived}"><span class="${rowClasses.slot}"><span data-state="done"></span></span>Archived task</div>
              <div id="nested" data-row-key="session:seven" class="${rowClasses.sessionRow}"><span class="${rowClasses.slot}"></span><span class="${rowClasses.rowActions}"><span data-state="warning"></span></span>Unrelated nested state</div>
              <div id="other-workspace" data-row-key="workspace:two" class="${rowClasses.projectRow}">Other workspace</div>
              <${searchTag} id="search" role="treeitem" aria-selected="false" class="${rowClasses.searchResultRow}"><span class="${rowClasses.searchResultHeading}"><span class="${rowClasses.slot}"><span data-state="done"></span></span>Search result</span></${searchTag}>
              <button id="unrelated" aria-selected="true">Unrelated selection</button>
              <div id="fixed-popup" style="position:fixed;left:300px;top:100px;width:40px;height:40px;z-index:100;background:red"></div>
            </div>
            <div id="center" class="${classes.centerCol}"><p>Conversation</p></div>
            <div id="right" class="${classes.rightbarCol}" data-rightbar-col></div>
            <div class="${classes.bottomRow}" data-shell-bottom></div>
            <div class="${classes.overlayLayer}" data-shell-overlay></div>
          </div>`)
        await page.addScriptTag({ content: code })
        const measured = await page.evaluate(({ release }) => {
          const a = window.dabAudit
          a.adoptHostInfo({ version: release })
          const unmount = a.mountStaticStyles()
          const blurs = { ...a.DEFAULT_CONFIG.blurs, bg: 14, sidebar: 22 }
          a.cfg.blurs = blurs
          const sidebar = document.querySelector('#sidebar')
          const originalPosition = getComputedStyle(sidebar).position
          a.applyPartBlurs(blurs)
          const readPaint = id => {
            const el = document.getElementById(id)
            const cs = getComputedStyle(el)
            return { background: cs.backgroundColor, color: cs.color, shadow: cs.boxShadow, textShadow: cs.textShadow,
              rect: JSON.stringify(el.getBoundingClientRect().toJSON()) }
          }
          const ids = ['task', 'other', 'notice', 'failed', 'running', 'archived', 'nested', 'workspace', 'other-workspace', 'search', 'unrelated']
          const before = Object.fromEntries(ids.map(id => [id, readPaint(id)]))
          const highlight = []
          for (const scheme of ['light', 'dark']) {
            a.cfg.schemeOverride = scheme
            for (const color of [null, '#ffffff', '#000000', '#ff8800', '#2370ef']) {
              for (const opacity of [0.32, 1]) {
                a.cfg.taskHighlight = { color, noticeColor: color, opacity }
                a.applyTaskHighlight()
                const current = readPaint('task')
                const channels = css => css.match(/[\d.]+/g).map(Number)
                const lum = rgb => {
                  const v = rgb.map(c => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 })
                  return v[0] * 0.2126 + v[1] * 0.7152 + v[2] * 0.0722
                }
                const contrast = id => {
                  const cs = readPaint(id)
                  const rgba = channels(cs.background), alpha = rgba[3] ?? 1
                  const surface = scheme === 'dark' ? [24, 26, 32] : [250, 251, 253]
                  const bg = lum(surface.map((channel, index) => rgba[index] * alpha + channel * (1 - alpha)))
                  const fg = lum(channels(cs.color).slice(0, 3))
                  return (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05)
                }
                highlight.push({ scheme, color, opacity, taskContrast: contrast('task'), noticeContrast: contrast('notice'), errorContrast: contrast('failed'),
                  fillAlpha: channels(current.background)[3] ?? 1,
                  translucent: ['task', 'notice', 'failed'].every(id => {
                    const alpha = channels(readPaint(id).background)[3] ?? 1
                    return alpha > 0 && alpha <= 1 && (opacity === 1 || alpha < 1) && readPaint(id).textShadow !== 'none'
                  }),
                  matchingSearch: readPaint('search').background === current.background,
                  unchangedGeometry: ids.every(id => readPaint(id).rect === before[id].rect),
                  otherUntouched: ['other', 'running', 'archived', 'nested', 'workspace', 'other-workspace', 'unrelated']
                    .every(id => JSON.stringify(readPaint(id)) === JSON.stringify(before[id])),
                  distinctStates: color !== null || (readPaint('notice').background !== current.background
                    && readPaint('failed').background !== readPaint('notice').background),
                  marked: ['task', 'notice', 'failed'].every(id => readPaint(id).shadow !== 'none') })
              }
            }
          }
          // Acknowledgement and attention resolution change the native dot.
          // Selection alone must never opt an ordinary row into the highlight.
          document.querySelector('#task [data-state]').setAttribute('data-state', 'idle')
          document.querySelector('#notice [data-state]').setAttribute('data-state', 'ongoing')
          const switched = JSON.stringify(readPaint('task')) === JSON.stringify(before.task)
            && JSON.stringify(readPaint('notice')) === JSON.stringify(before.notice)
            && readPaint('other').shadow === before.other.shadow
          document.querySelector('#task [data-state]').setAttribute('data-state', 'done')
          document.querySelector('#notice [data-state]').setAttribute('data-state', 'warning')
          a.cfg.taskHighlight = { color: null, noticeColor: null, opacity: 0 }
          a.applyTaskHighlight()
          const highlightCleared = !document.querySelector('style[data-plugin="dsh-any-background-task-highlight"]')
            && ![...document.documentElement.style].some(name => name.startsWith('--dsh-any-task-'))
            && ids.every(id => JSON.stringify(readPaint(id)) === JSON.stringify(before[id]))
          a.cfg.schemeOverride = 'auto'
          const own = Object.fromEntries(['sidebar', 'center', 'right'].map(part => [part, a.partHighlightElements(part).map(el => el.id)]))
          const filter = id => getComputedStyle(document.querySelector(`#${id}`)).backdropFilter
          const sideUnderlay = sidebar.querySelector(':scope > .dab-part-underlay')
          const centerUnderlay = document.querySelector('#center > .dab-part-underlay')
          const mask = document.querySelector('#mask')
          const active = { sidebarZ: getComputedStyle(sidebar).zIndex, maskZ: mask ? getComputedStyle(mask).zIndex : null,
            sidebarTransform: getComputedStyle(sidebar).transform,
            popupEscapes: document.elementFromPoint(320, 120)?.id === 'fixed-popup',
            sidebarFilter: getComputedStyle(sideUnderlay).backdropFilter, centerFilter: getComputedStyle(centerUnderlay).backdropFilter,
            hostFilters: ['sidebar', 'center', 'right'].map(filter), rightUnderlay: !!document.querySelector('#right > .dab-part-underlay') }
          const dialog = document.createElement('div')
          dialog.setAttribute('role', 'dialog')
          sidebar.append(dialog)
          const modal = { z: getComputedStyle(sidebar).zIndex, isolation: getComputedStyle(sidebar).isolation }
          dialog.remove()
          a.applyPartBlurs({ ...blurs, bg: 0, sidebar: 0 })
          const cleared = { underlays: document.querySelectorAll('.dab-part-underlay').length,
            classes: document.querySelectorAll('.dab-part-blur,.dab-part-blur-side').length,
            position: getComputedStyle(sidebar).position, patched: sidebar.hasAttribute('data-dab-pos-patched') }
          a.applyPartBlurs(blurs)
          a.teardownWp()
          unmount()
          return { channel: a.rHostAdapter().channel, own, active, modal, originalPosition, cleared, highlight, switched, highlightCleared,
            disposed: document.querySelectorAll('.dab-part-underlay,.dab-part-blur,.dab-part-blur-side,style[data-plugin^="dsh-any-background"]').length }
        }, { release })
        assert.equal(measured.channel, channel)
        for (const sample of measured.highlight) {
          assert.ok(sample.taskContrast >= 4.5 && sample.noticeContrast >= 4.5 && sample.errorContrast >= 4.5, `${tag}: readable status on theme surface ${JSON.stringify(sample)}`)
          assert.ok(sample.translucent && Math.abs(sample.fillAlpha - sample.opacity) < 0.002, `${tag}: slider percentage equals real tint alpha`)
          assert.ok(sample.matchingSearch && sample.unchangedGeometry && sample.otherUntouched && sample.marked && sample.distinctStates, `${tag}: scoped status paint`)
        }
        assert.ok(measured.switched && measured.highlightCleared, `${tag}: resolved status / zero restores host paint`)
        if ((release === '0.2.3-alpha.4' || channel === '0.3.0') && drawer) {
          assert.equal(measured.active.sidebarTransform, 'none', `${tag}: open drawer must not trap fixed popovers`)
          assert.equal(measured.active.popupEscapes, true, 'fixed popover remains visible past the frosted drawer edge')
        }
        assert.deepEqual(measured.own, { sidebar: ['sidebar'], center: ['center'], right: ['right'] })
        assert.equal(measured.active.sidebarFilter, 'blur(22px)')
        assert.equal(measured.active.centerFilter, 'blur(14px)')
        assert.deepEqual(measured.active.hostFilters, ['none', 'none', 'none'])
        assert.equal(measured.active.rightUnderlay, false)
        assert.equal(measured.active.sidebarZ, drawer ? '71' : '1')
        assert.equal(measured.active.maskZ, drawer ? '70' : null)
        assert.deepEqual(measured.modal, { z: drawer ? '71' : 'auto', isolation: 'auto' })
        assert.deepEqual(measured.cleared, { underlays: 0, classes: 0, position: measured.originalPosition, patched: false })
        assert.equal(measured.disposed, 0)
        assert.deepEqual(pageErrors, [])
        if (release === SUPPORTED_RELEASES.at(-1).release) {
          await page.evaluate(() => {
            const a = window.dabAudit
            a.mountStaticStyles()
            a.applyPartBlurs(a.cfg.blurs)
            a.cfg.taskHighlight = { color: null, noticeColor: null, opacity: 0.5 }
            a.applyTaskHighlight()
          })
          await page.screenshot({ path: resolve(output, `layout-${width}-${drawer ? 'drawer' : 'columns'}.png`) })
        }
        results.layouts.push({ release, width, height, drawer, ...measured })
      } finally {
        await page.close()
      }
    }
  }

  {
    const variants = beforeArg
      ? { before: await bundle(readFileSync(resolve(beforeArg), 'utf8')), after: code }
      : { after: code }
    results.pr = {}
    for (const [variant, source] of Object.entries(variants)) {
      const page = await browser.newPage({ viewport: { width: 960, height: 700 }, deviceScaleFactor: 1 })
      try {
        await page.setContent(`<style>
          :root{--dsh-any-blur-prod:blur(30px);--dsh-any-prod-pct:40%;--dsw-alias-markdown-inline-code:#ddd;
            --dsw-alias-markdown-code-block:#eee}
          body{margin:32px;background:white;color:#111;font:18px/1.65 Arial}
          td{width:380px;padding:16px;border:1px solid #aaa}code{font:inherit;background:#ddd}
          .wrap code{display:inline;overflow-wrap:anywhere;white-space:normal;box-decoration-break:clone}
          #single{display:inline-flex}h1{font-size:22px}pre{padding:12px}
          </style><h1>PR 44 inline code fixture</h1>
          <table class="wrap"><tr><td><span id="prefix">Readable text before code. </span><code id="wrapped">long_inline_code_fragment_with_many_words_that_wraps_across_several_lines_for_testing</code><span id="suffix"> Readable text after code.</span></td></tr></table>
          <p>Single capsule: <code id="single">inline-flex</code></p>
          <div data-markdown-variant="compact"><p>Compact: <code id="compact">inline</code></p></div>
          <div data-code-block-content><pre id="block">Block code keeps its blur.</pre></div>`)
        await page.addScriptTag({ content: source })
        const metrics = await page.evaluate(() => {
          const a = window.dabAudit
          const style = document.createElement('style')
          style.textContent = a.PRODUCED_RULE + a.STROKE_RULE
          document.head.append(style)
          const read = id => {
            const el = document.querySelector(`#${id}`)
            const cs = getComputedStyle(el)
            const canvas = document.createElement('canvas')
            canvas.width = canvas.height = 1
            const ctx = canvas.getContext('2d')
            ctx.fillStyle = cs.backgroundColor
            ctx.fillRect(0, 0, 1, 1)
            const alpha = ctx.getImageData(0, 0, 1, 1).data[3]
            document.documentElement.style.setProperty('--dsh-any-stroke-produced-w', '1px')
            document.documentElement.style.setProperty('--dsh-any-stroke-produced-c', '#111')
            const stroke = getComputedStyle(el).webkitTextStrokeWidth
            document.documentElement.style.removeProperty('--dsh-any-stroke-produced-w')
            document.documentElement.style.removeProperty('--dsh-any-stroke-produced-c')
            return { filter: cs.backdropFilter, display: cs.display, background: cs.backgroundColor,
              fragments: el.getClientRects().length, alpha, stroke }
          }
          return Object.fromEntries(['wrapped', 'single', 'compact', 'block'].map(id => [id, read(id)]))
        })
        assert.ok(metrics.wrapped.fragments > 1, 'fixture must wrap code across lines')
        assert.equal(metrics.wrapped.filter, variant === 'before' ? 'blur(30px)' : 'none')
        assert.equal(metrics.single.filter, variant === 'before' ? 'blur(30px)' : 'none')
        assert.equal(metrics.compact.filter, 'none')
        assert.equal(metrics.block.filter, 'blur(30px)')
        for (const id of ['wrapped', 'single', 'compact']) {
          assert.equal(metrics[id].alpha, 102, `${id}: 40% inline alpha must survive the fix`)
          assert.equal(metrics[id].stroke, '1px', `${id}: produced stroke control must still reach inline code`)
        }
        const png = await page.screenshot({ path: resolve(output, `pr44-${variant}.png`) })
        metrics.siblingPixels = await page.evaluate(async base64 => {
          const image = new Image()
          image.src = `data:image/png;base64,${base64}`
          await image.decode()
          const canvas = document.createElement('canvas')
          canvas.width = image.width
          canvas.height = image.height
          const ctx = canvas.getContext('2d')
          ctx.drawImage(image, 0, 0)
          return Object.fromEntries(['prefix', 'suffix'].map(id => {
            let dark = 0
            for (const rect of document.querySelector(`#${id}`).getClientRects()) {
              const pixels = ctx.getImageData(Math.floor(rect.x), Math.floor(rect.y), Math.ceil(rect.width), Math.ceil(rect.height)).data
              for (let i = 0; i < pixels.length; i += 4) {
                if (pixels[i] < 100 && pixels[i + 1] < 100 && pixels[i + 2] < 100) dark++
              }
            }
            return [id, dark]
          }))
        }, png.toString('base64'))
        results.pr[variant] = metrics
      } finally {
        await page.close()
      }
    }
    if (results.pr.before) {
      assert.equal(results.pr.before.wrapped.background, results.pr.after.wrapped.background, 'fix must retain inline alpha modulation')
      assert.equal(results.pr.before.wrapped.stroke, results.pr.after.wrapped.stroke, 'fix must retain inline stroke behavior')
      assert.ok(results.pr.after.siblingPixels.suffix > results.pr.before.siblingPixels.suffix,
        'removing the inline filter must restore dark glyph pixels in the trailing sibling text')
    }
  }
  writeFileSync(resolve(output, 'results.json'), JSON.stringify(results, null, 2) + '\n')
  console.log(`browser compat: PASS - ${SUPPORTED_RELEASES.length} tags, ${results.layouts.length} layout cases, ${results.settings.length} settings widths, PR 44 regression${beforeArg ? ' with before/after comparison' : ''}; artifacts: ${output}`)
} finally {
  await browser.close()
}

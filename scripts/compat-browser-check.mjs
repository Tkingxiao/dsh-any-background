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
          import {applyPartBlurs, partHighlightElements, teardownWp, PRODUCED_RULE, STROKE_RULE} from ${sourceImport(wallpaperPath)};
          import {adoptHostInfo, rHostAdapter} from ${sourceImport(resolve(root, 'src/client/host-compat/release.ts'))};
          import {mountStaticStyles} from ${sourceImport(resolve(root, 'src/client/host-compat/styles.ts'))};
          import {cfg, DEFAULT_CONFIG} from ${sourceImport(resolve(root, 'src/client/state.ts'))};
          window.dabAudit = {applyPartBlurs, partHighlightElements, teardownWp, PRODUCED_RULE, STROKE_RULE,
            adoptHostInfo, rHostAdapter, mountStaticStyles, cfg, DEFAULT_CONFIG};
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
  for (const { release, channel } of SUPPORTED_RELEASES) {
    const tag = `dsh-v${release}`
    const filename = 'packages/client/ui-layout/src/client/AppFrame.module.css'
    const hostCss = execFileSync('git', ['show', `${tag}:${filename}`], { cwd: hostRoot })
    const compiled = transform({ filename, code: hostCss, cssModules: { pattern: '[hash]_[local]' } })
    const classes = Object.fromEntries(Object.entries(compiled.exports).map(([name, value]) => [name, value.name]))
    assert.ok(classes.sidebarCol && classes.centerCol && classes.rightbarCol && classes.overlayLayer, `${tag}: missing column classes`)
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
          </style>
          <div id="frame" class="${classes.frame}" ${drawer ? 'data-sidebar-drawer' : ''}
            style="grid-template-columns:${drawer ? '0px' : '180px'} minmax(0,1fr) 80px">
            ${drawer ? `<div id="mask" class="${classes.drawerMask}" data-sidebar-mask></div>` : ''}
            <div id="sidebar" class="${classes.sidebarCol}" ${drawer ? 'style="width:280px"' : ''}><button>Sidebar</button></div>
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
          const own = Object.fromEntries(['sidebar', 'center', 'right'].map(part => [part, a.partHighlightElements(part).map(el => el.id)]))
          const filter = id => getComputedStyle(document.querySelector(`#${id}`)).backdropFilter
          const sideUnderlay = sidebar.querySelector(':scope > .dab-part-underlay')
          const centerUnderlay = document.querySelector('#center > .dab-part-underlay')
          const mask = document.querySelector('#mask')
          const active = { sidebarZ: getComputedStyle(sidebar).zIndex, maskZ: mask ? getComputedStyle(mask).zIndex : null,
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
          return { channel: a.rHostAdapter().channel, own, active, modal, originalPosition, cleared,
            disposed: document.querySelectorAll('.dab-part-underlay,.dab-part-blur,.dab-part-blur-side,style[data-plugin^="dsh-any-background"]').length }
        }, { release })
        assert.equal(measured.channel, channel)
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
        if (release === '0.2.3-alpha.3') {
          await page.evaluate(() => {
            const a = window.dabAudit
            a.mountStaticStyles()
            a.applyPartBlurs(a.cfg.blurs)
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
  console.log(`browser compat: PASS - ${SUPPORTED_RELEASES.length} tags, ${results.layouts.length} layout cases, PR 44 regression${beforeArg ? ' with before/after comparison' : ''}; artifacts: ${output}`)
} finally {
  await browser.close()
}

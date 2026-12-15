/** Computed paint from the real per-tag primitive CSS and current plugin rules. */
import assert from 'node:assert/strict'
import { resolve } from 'node:path'

export async function checkMenuSurfaces(browser, code, { release, primitiveCss, classes, themeSurface }, output) {
  const page = await browser.newPage({ viewport: { width: 700, height: 500 }, reducedMotion: 'reduce' })
  try {
    await page.setContent(`<style>
      :root{--dsw-radius-lg:8px;--dsw-menu-surface-fill:rgb(220,230,240);--dsw-menu-backdrop-filter:blur(40px);
        --dsw-alias-hovercard-bg:#304050;--dsw-alias-bg-layer-1:rgba(240,245,250,.2)}
      html,body{margin:0;height:100%}body{background:repeating-linear-gradient(45deg,#167573 0 10px,#dedde1 10px 20px)}
      ${primitiveCss}
      #menu{position:absolute;left:30px;top:30px;width:240px;height:150px}
      #plain,#preview,#theme{position:absolute;top:230px;height:100px;width:180px}
      #plain{left:20px}#preview{left:240px}#theme{left:460px}
      </style>
      <div id="menu" data-menu-material="translucent" class="${classes.surface}"><div id="material" class="${classes.material}"></div>
        <div id="fixed" style="position:fixed;left:620px;top:40px;width:40px;height:40px;background:red"></div></div>
      <div id="plain" class="${classes.card}" style="--dsh-hover-preview-fade:0ms">Plain</div>
      <div id="preview" class="${classes.card} ${classes.preview}" style="--dsh-hover-preview-fade:0ms">Preview</div>
      ${themeSurface ? `<div id="theme" class="${classes.card} ${classes.surfaceTheme}" style="--dsh-hover-preview-fade:0ms">Theme</div>` : ''}`)
    await page.addScriptTag({ content: code })
    const result = await page.evaluate(({ release, themeSurface }) => {
      const a = window.dabAudit
      const rgba = css => {
        const c = document.createElement('canvas'); c.width = c.height = 1
        const ctx = c.getContext('2d'); ctx.fillStyle = css; ctx.fillRect(0, 0, 1, 1)
        return [...ctx.getImageData(0, 0, 1, 1).data]
      }
      const read = id => { const cs = getComputedStyle(document.getElementById(id)); return { color: rgba(cs.backgroundColor), filter: cs.backdropFilter } }
      const ids = ['plain', 'preview', ...(themeSurface ? ['theme'] : [])]
      const before = Object.fromEntries(ids.map(id => [id, read(id)]))
      a.adoptHostInfo({ version: release })
      a.mountStaticStyles()
      const root = document.documentElement
      root.style.setProperty('--dsh-any-blur-card-panels', 'blur(18px)')
      root.style.setProperty('--dsh-any-blur-prod', 'blur(12px)')
      root.style.setProperty('--dsh-any-prod-pct', '40%')
      root.style.setProperty('--dsh-any-prod-layer-1', 'rgba(240,245,250,.4)')
      const after = Object.fromEntries(ids.map(id => [id, read(id)]))
      const active = { rootFilter: read('menu').filter, material: read('material').filter,
        popup: document.elementFromPoint(635, 55)?.id }
      root.style.removeProperty('--dsh-any-blur-card-panels')
      const zero = read('material').filter
      a.adoptHostInfo({ version: null })
      return { before, after, active, zero, unknownRoot: read('menu').filter,
        unknownMaterial: read('material').filter,
        unknownPromotion: a.rHostAdapter().panelFragments().promotion }
    }, { release, themeSurface })
    assert.equal(result.active.rootFilter, 'none', `${release}: no menu-root backdrop root`)
    assert.equal(result.active.material, 'blur(18px)', `${release}: host material carries the filter`)
    assert.equal(result.active.popup, 'fixed', `${release}: menu leaves fixed descendants viewport-positioned`)
    assert.equal(result.zero, 'none', `${release}: zero disables host menu frost`)
    assert.equal(result.unknownRoot, 'none')
    assert.equal(result.unknownMaterial, 'none')
    assert.equal(result.unknownPromotion, '')
    for (const [id, paint] of Object.entries(result.after)) {
      assert.equal(paint.filter, 'blur(12px)', `${release}/${id}: produced filter`)
      assert.ok(Math.abs(paint.color[3] - 102) <= 1, `${release}/${id}: one 40% alpha, without card-alpha multiplication`)
      const expected = id === 'plain' ? result.before.plain.color : [240, 245, 250]
      assert.ok(paint.color.slice(0, 3).every((v, index) => Math.abs(v - expected[index]) <= 2), `${release}/${id}: host surface color preserved`)
    }
    if (release === '0.3.0-rc.2') await page.screenshot({ path: resolve(output, 'menu-hover-surfaces.png') })
    return { release, themeSurface, ...result }
  } finally { await page.close() }
}

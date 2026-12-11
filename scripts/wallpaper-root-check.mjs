/** Issue #46: shell-owned #root paint must yield only while a wallpaper exists. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export async function checkWallpaperRoot(browser, code, output) {
  // Fixture: ffmpeg -f lavfi -i color=c=0x3157cd:s=32x32:r=10 -t 1 -an -c:v libvpx wallpaper-root-fixture.webm
  const video = readFileSync(new URL('./wallpaper-root-fixture.webm', import.meta.url)).toString('base64')
  const results = []
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: 'reduce' })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    try {
      await page.setContent(`<style>
        html,body,#root{height:100%;margin:0}
        body{--dsw-alias-bg-base:#fff;background:var(--dsw-alias-bg-base)}
        #root{background:#f1f2f3!important}
        #unrelated{position:fixed;right:0;bottom:0;width:20px;height:20px;background:#123456}
        </style><div id="root"><div id="unrelated"></div></div>`)
      await page.addScriptTag({ content: code })
      await page.evaluate(() => {
        const a = window.dabAudit
        a.adoptHostInfo({ version: '0.2.3-alpha.4' })
        window.unmountDab = a.mountStaticStyles()
        a.cfg.blurs = Object.fromEntries(Object.keys(a.DEFAULT_CONFIG.blurs).map(key => [key, 0]))
        a.cfg.taskHighlight = { color: null, noticeColor: null, opacity: 0 }
        a.cfg.bgMode = 'stretch'
        const image = document.createElement('canvas')
        image.width = image.height = 32
        const ctx = image.getContext('2d')
        ctx.fillStyle = '#23a67b'
        ctx.fillRect(0, 0, 32, 32)
        window.wallpaperImage = image.toDataURL('image/png')
        a.applyWp()
      })
      const background = () => page.locator('#root').evaluate(el => getComputedStyle(el).backgroundColor)
      const sample = async name => {
        const png = await page.screenshot({ path: resolve(output, `root-${width}-${name}.png`) })
        return page.evaluate(async base64 => {
          const image = new Image()
          image.src = `data:image/png;base64,${base64}`
          await image.decode()
          const canvas = document.createElement('canvas')
          canvas.width = image.width
          canvas.height = image.height
          const ctx = canvas.getContext('2d')
          ctx.drawImage(image, 0, 0)
          return [...ctx.getImageData(80, 80, 1, 1).data]
        }, png.toString('base64'))
      }
      const activateImage = () => page.evaluate(() => {
        const a = window.dabAudit
        a.cfg.backgroundType = 'image'
        a.setWpImageUrl(window.wallpaperImage)
        a.applyWp()
      })
      assert.equal(await background(), 'rgb(241, 242, 243)', 'no wallpaper preserves shell paint')
      await activateImage()
      const imagePixel = await sample('image')
      assert.equal(await background(), 'rgba(0, 0, 0, 0)', 'active wallpaper clears the opaque shell #root (issue #46)')
      assert.deepEqual(imagePixel, [35, 166, 123, 255], 'wallpaper pixels must actually be visible')

      // Desktop appearance events can insert or replace the shell sheet after ours.
      await page.addStyleTag({ content: '#root{background:linear-gradient(#b52a41,#b52a41) #b52a41!important}' })
      assert.equal(await background(), 'rgba(0, 0, 0, 0)', 'late shell !important must not cover the wallpaper')
      assert.equal(await page.locator('#root').evaluate(el => getComputedStyle(el).backgroundImage), 'none')
      assert.deepEqual(await sample('late-shell'), imagePixel)

      await page.evaluate(base64 => {
        const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0))
        const a = window.dabAudit
        a.cfg.backgroundType = 'video'
        a.setWpVideoUrl(URL.createObjectURL(new Blob([bytes], { type: 'video/webm' })), 'video/webm')
        a.applyWp()
      }, video)
      await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2)
      assert.equal(await background(), 'rgba(0, 0, 0, 0)', 'video wallpaper clears shell paint')
      const videoPixel = await sample('video')
      assert.ok(videoPixel[2] > 180 && videoPixel[0] < 80, 'video frame is visible through #root')
      await page.evaluate(() => { window.dabAudit.setWpVideoUrl(null, null); window.dabAudit.applyWp() })
      assert.equal(await background(), 'rgb(181, 42, 65)', 'empty video restores current shell paint')

      const generated = []
      for (const type of ['mesh', 'shader', 'pattern']) {
        await page.evaluate(type => {
          const a = window.dabAudit
          a.teardownWp()
          a.cfg.backgroundType = type
          a.cfg.generatedBg = a.defaultParamsFor(type)
          a.cfg.generatedBg.seed = 46
          a.applyWp()
        }, type)
        assert.equal(await background(), 'rgba(0, 0, 0, 0)', `${type} wallpaper clears shell paint`)
        assert.equal(await page.locator('[data-dsh-any-background-wallpaper] canvas').count(), 1)
        const pixel = await sample(type)
        assert.notDeepEqual(pixel.slice(0, 3), [181, 42, 65], `${type} canvas is actually visible`)
        generated.push({ type, pixel })
      }
      await page.evaluate(() => {
        const a = window.dabAudit
        a.cfg.backgroundType = 'image'
        a.setWpImageUrl(null)
        a.setWpUrl(null)
        a.applyWp()
      })
      assert.equal(await background(), 'rgb(181, 42, 65)', 'removing wallpaper restores the latest shell background')
      const removedPixel = await sample('removed')
      assert.ok(removedPixel.every((channel, i) => Math.abs(channel - [181, 42, 65, 255][i]) <= 2),
        `shell pixels restored after removal: ${removedPixel}`)
      await activateImage()
      await page.evaluate(() => { window.dabAudit.teardownWp(); window.dabAudit.teardownWp() })
      assert.equal(await background(), 'rgb(181, 42, 65)', 'idempotent teardown restores shell paint')
      assert.equal(await page.locator('[data-dsh-any-background-wallpaper]').count(), 0)
      await activateImage()
      assert.equal(await background(), 'rgba(0, 0, 0, 0)', 'wallpaper reactivation clears shell again')
      await page.evaluate(() => window.unmountDab())
      assert.equal(await background(), 'rgb(181, 42, 65)', 'stylesheet disposal restores shell paint')
      assert.equal(await page.locator('#unrelated').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(18, 52, 86)', 'unrelated surfaces keep their paint')
      await page.evaluate(() => window.dabAudit.teardownWp())
      assert.deepEqual(errors, [], 'wallpaper lifecycle has no browser errors')
      results.push({ width, imagePixel, videoPixel, generated, errors })
    } finally {
      await page.close()
    }
  }
  return results
}

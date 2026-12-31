/*
 * Captures the README screenshots (docs/*.png: the hero with desktop and phone, and the four feature shots as cards of one size) from the English live demo with headless Chrome (scripts/chrome.js).
 * Only the inspector itself is captured, not the site around it.
 *   npm run screenshots                                         the live demo
 *   PAGE=http://localhost:8787/?lang=en npm run screenshots     the local demo (npm run demo in another terminal)
 *   CHROME=/path/to/chrome                                      another browser
 *   PAGE_URL=https://…                                          the address links on screen start with (default jmlabdev.com/miw)
 * It opens Microsoft Learn from the registry, runs a tool, opens Debug, the Share box and the Add to AI popup, so it needs the network.
 * The OAuth debugging cards come from scripts/screenshots-debug.js, the pictures of the guides from scripts/screenshots-showcase.js,
 * and the moving picture at the top of the README from scripts/screenshots-share.js.
 */
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { openChrome } from './chrome.js'

const PAGE = process.env.PAGE || 'https://jmlabdev.com/miw'
const outDir = new URL('../docs/', import.meta.url)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const browser = await openChrome({ width: 1200, height: 900, scale: 2 })
const save = (name, png) => {
  writeFileSync(new URL(name, outDir), png)
  console.log('wrote', fileURLToPath(new URL(name, outDir)))
}
const grab = async (clipExpr) => browser.shot(await browser.run(clipExpr))
/* The four feature shots share one shape: taken in a window NARROW wide, each cut SIDE by FRAME (CSS pixels), so they line up in the README's table. */
const NARROW = 560
const SIDE = 510
const FRAME = 610

/*
 * Captured from the local demo, the links on screen would start with localhost. The page is told its public address instead
 * (the pageUrl option), so the Share box and the popup show the links people will get.
 */
const SHOWN = process.env.PAGE_URL || 'https://jmlabdev.com/miw'
await browser.send('Page.addScriptToEvaluateOnNewDocument', {
  source: `(() => { let options; Object.defineProperty(window, 'MCP_INSPECTOR', { configurable: true, get: () => options, set: (given) => { options = Object.assign({}, given, { pageUrl: ${JSON.stringify(SHOWN)} }) } }) })()`,
})

try {
  await browser.go(PAGE)
  await browser.until(`[...document.querySelectorAll('.mcpi-reg')].some((entry) => entry.textContent.includes('Microsoft Learn'))`, 20000)
  await browser.run(`[...document.querySelectorAll('.mcpi-reg')].find((entry) => entry.textContent.includes('Microsoft Learn')).click()`)
  await browser.until(`document.querySelector('.mcpi-status')?.textContent === 'Connected'`, 20000)
  await sleep(500)

  /* A site's sticky header would cover the inspector in full-page captures. */
  await browser.run(
    `for (const element of document.querySelectorAll('body *')) { const position = getComputedStyle(element).position; if ((position === 'sticky' || position === 'fixed') && !element.closest('.mcpi')) element.style.display = 'none' }`,
  )

  await browser.run('window.scrollTo(0, 0)')
  const desktop = await browser.shot(
    await browser.run(
      `(() => { const rect = document.querySelector('.mcpi').getBoundingClientRect(); return { x: rect.x - 16, y: rect.y + scrollY - 16, width: rect.width + 32, height: 760 } })()`,
    ),
  )

  await browser.send('Emulation.setDeviceMetricsOverride', { width: NARROW, height: 900, deviceScaleFactor: 2, mobile: false })
  await sleep(300)
  /* Each is cut from inside its box (the server's, or the popup's), SIDE wide from the element named down: no outer border, a white ground. */
  const clipFrom = (selector, box = '.mcpi-main') =>
    `(() => { const outer = document.querySelector(${JSON.stringify(box)}).getBoundingClientRect(); const rect = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: outer.x + (outer.width - ${SIDE}) / 2, y: Math.max(rect.y, outer.y + 2) + scrollY, width: ${SIDE}, height: ${FRAME} } })()`

  /* The inspector link's popup, in the middle, over the page it opened from. */
  await browser.run(
    `document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap').querySelector('.mcpi-card-share').click(); document.querySelector('dialog.mcpi-popup').style.width = '${SIDE - 40}px'; document.activeElement.blur()`,
  )
  await sleep(400)
  const share = await grab(
    `(() => { const rect = document.querySelector('dialog.mcpi-popup').getBoundingClientRect(); return { x: rect.x + (rect.width - ${SIDE}) / 2, y: rect.y + scrollY + (rect.height - ${FRAME}) / 2, width: ${SIDE}, height: ${FRAME} } })()`,
  )
  await browser.run(`document.querySelector('dialog.mcpi-popup').close()`)

  await browser.run(
    `(() => { const input = document.querySelector('.mcpi-pane [data-field=query]'); input.value = 'Model Context Protocol'; input.dispatchEvent(new Event('input')); document.querySelector('.mcpi-pane .mcpi-run').click() })()`,
  )
  await browser.until(`/ms$/.test(document.querySelector('.mcpi-pane .mcpi-out-bar span').textContent)`, 20000)
  await sleep(300)
  const tool = await grab(clipFrom('.mcpi-tabs'))

  await browser.run(`[...document.querySelectorAll('.mcpi-tab')].find((tab) => tab.textContent.startsWith('Debug')).click()`)
  await sleep(200)
  await browser.run(
    `(() => { const row = [...document.querySelectorAll('.mcpi-dbg-row')].find((candidate) => /tools\\/call/.test(candidate.textContent)); if (row) row.open = true })()`,
  )
  await sleep(200)
  const debug = await grab(clipFrom('.mcpi-tabs'))

  /* A command client is picked, so nothing tries to open an app here. */
  await browser.run(`document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap').querySelector('.mcpi-card-ai').click()`)
  await browser.until(`document.querySelector('dialog.mcpi-addto')`, 5000)
  await browser.run(`document.querySelector('dialog.mcpi-addto .mcpi-addto-tile[data-client=claude-code]').click()`)
  await sleep(1200)
  /*
   * Down to the end of what opens under the client: its name, its website and Share, and how to add it. The height is fixed first:
   * taking the picture makes the window taller for a moment, and a popup that grew with it would be back at its top.
   */
  await browser.run(
    `(() => { const dialog = document.querySelector('dialog.mcpi-addto'); dialog.style.maxHeight = dialog.style.height = '${FRAME + 24}px'; dialog.style.marginTop = '24px'; dialog.scrollTop += dialog.querySelector('.mcpi-addto-detail').getBoundingClientRect().bottom - dialog.getBoundingClientRect().bottom + 28 })()`,
  )
  await sleep(300)
  const addTo = await grab(clipFrom('dialog.mcpi-addto', 'dialog.mcpi-addto'))
  await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)

  await browser.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true })
  await browser.go(PAGE + (PAGE.includes('?') ? '&' : '?') + 'r=com.microsoft/microsoft-learn-mcp')
  await browser.until(`document.querySelector('.mcpi-status')?.textContent === 'Connected'`, 20000)
  /* The tab open last comes back, here Debug. */
  await browser.run(`[...document.querySelectorAll('.mcpi-tab')].find((tab) => tab.textContent.startsWith('Tools')).click()`)
  await browser.run(
    `for (const element of document.querySelectorAll('body *')) { const position = getComputedStyle(element).position; if ((position === 'sticky' || position === 'fixed') && !element.closest('.mcpi')) element.style.display = 'none' }`,
  )
  await browser.run(
    `(() => { const input = document.querySelector('.mcpi-pane [data-field=query]'); input.value = 'Model Context Protocol'; input.dispatchEvent(new Event('input')); document.querySelector('.mcpi-pane .mcpi-run').click() })()`,
  )
  await browser.until(`/ms$/.test(document.querySelector('.mcpi-pane .mcpi-out-bar span').textContent)`, 20000)
  await sleep(400)
  /* One phone screen, from the server's name down to the first lines of its answer. */
  await browser.run(`document.querySelector('.mcpi-main').scrollIntoView({ block: 'start' }); window.scrollBy(0, -7)`)
  await sleep(300)
  const phone = await browser.shot(null)
  await browser.send('Emulation.clearDeviceMetricsOverride')

  const uri = (png) => 'data:image/png;base64,' + png.toString('base64')
  const html = `<!doctype html><meta charset="utf-8"><style>
    body{margin:0;background:#fff;font:13px -apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif}
    #hero{position:relative;width:1200px;height:700px;background:#f6f8fb;border-radius:16px;overflow:hidden}
    .win{position:absolute;left:40px;top:44px;width:900px;border-radius:12px;background:#fff;box-shadow:0 12px 36px rgba(11,31,58,.16),0 0 0 1px #d5dde8;overflow:hidden}
    .bar{display:flex;align-items:center;gap:6px;height:32px;padding:0 12px;background:#eef3f9;border-bottom:1px solid #d5dde8}
    .bar i{width:10px;height:10px;border-radius:50%;background:#c3cddb}
    .bar span{margin-left:12px;flex:1;max-width:340px;padding:3px 12px;border-radius:999px;background:#fff;border:1px solid #d5dde8;color:#5b6b80;font-size:12px}
    .win img{display:block;width:900px}
    .phone{position:absolute;right:44px;top:96px;width:250px;padding:9px;border-radius:38px;background:#16181d;box-shadow:0 16px 40px rgba(11,31,58,.3)}
    .phone img{display:block;width:250px;border-radius:29px}
  </style><div id="hero"><div class="win"><div class="bar"><i></i><i></i><i></i><span>${SHOWN.replace(/^https?:\/\//, '')}</span></div><img src="${uri(desktop)}"></div><div class="phone"><img src="${uri(phone)}"></div></div>`
  await browser.send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 700, deviceScaleFactor: 2, mobile: false })
  await browser.go('about:blank')
  const { frameTree } = await browser.send('Page.getFrameTree')
  await browser.send('Page.setDocumentContent', { frameId: frameTree.frame.id, html })
  await browser.until(`[...document.images].length === 2 && [...document.images].every((image) => image.complete && image.naturalWidth)`, 10000)
  save('hero.png', await browser.shot({ x: 0, y: 0, width: 1200, height: 700 }))

  const cardW = 588
  const cardH = Math.round((cardW * FRAME) / SIDE)
  const card = async (name, png) => {
    const cardHtml = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#fff}#c{box-sizing:border-box;width:${cardW}px;height:${cardH}px;border:1px solid #d5dde8;border-radius:12px;overflow:hidden;padding:10px 12px 0;background:#fff}#c img{display:block;width:100%}</style><div id="c"><img src="${uri(png)}"></div>`
    await browser.send('Page.setDocumentContent', { frameId: frameTree.frame.id, html: cardHtml })
    await browser.until(`document.images.length === 1 && document.images[0].complete && document.images[0].naturalWidth`, 10000)
    save(name, await browser.shot({ x: 0, y: 0, width: cardW, height: cardH }))
  }
  await card('feature-inspect.png', tool)
  await card('feature-debug.png', debug)
  await card('feature-inspector-link.png', share)
  await card('feature-connect-link.png', addTo)
  await browser.send('Emulation.clearDeviceMetricsOverride')
} finally {
  await browser.close()
}

/*
 * Captures the README's two OAuth debugging cards (docs/debug-worked.png, docs/debug-failed.png): a sign-in that worked and
 * one that failed, as cards of one size like the feature cards of scripts/screenshots.js.
 * A sign-in cannot be driven on someone else's server, so these use the test MCP server (test/support/mcp-server.ts)
 * and the local demo page, both started here. Run `npm run build` first.
 *   node scripts/screenshots-debug.js
 */
import { writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { openChrome } from './chrome.js'
import { startMcpServer } from '../test/support/mcp-server.ts'

const PORT = 8790
const page = 'http://localhost:' + PORT + '/?lang=en'
const outDir = new URL('../docs/', import.meta.url)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const serve = spawn(process.execPath, [fileURLToPath(new URL('./serve.js', import.meta.url))], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' })
const mcp = await startMcpServer({ cors: true })
const browser = await openChrome({ width: 1200, height: 900, scale: 2 })
/* Taken in a narrow window so the text stays readable at README size; each cut SIDE by FRAME from inside the server's box. */
const NARROW = 560
const SIDE = 510
const FRAME = 610
const grab = async (selector) =>
  browser.shot(
    await browser.run(
      `(() => { const main = document.querySelector('.mcpi-main').getBoundingClientRect(); const rect = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: main.x + (main.width - ${SIDE}) / 2, y: Math.max(rect.y, main.y + 2) + scrollY, width: ${SIDE}, height: ${FRAME} } })()`,
    ),
  )
const signIn = `[...document.querySelectorAll('button')].find((button) => button.textContent === 'Connect with OAuth (PKCE)').click()`
const debugTab = `[...document.querySelectorAll('.mcpi-tab')].find((tab) => tab.textContent.startsWith('Debug')).click()`

try {
  await browser.send('Emulation.setDeviceMetricsOverride', { width: NARROW, height: 900, deviceScaleFactor: 2, mobile: false })
  await sleep(500)
  /* All eight steps done, with the token exchange open (its code and verifier hidden). */
  await browser.go(page + '&u=' + mcp.base + '/oauth-mcp&oauth')
  await browser.until(`document.querySelector('.mcpi-status')?.textContent === 'Sign-in needed'`, 10000)
  await browser.run(signIn)
  await browser.until(`!/code=/.test(location.search) && document.querySelector('.mcpi-status')?.textContent === 'Connected'`, 20000)
  await browser.run(debugTab)
  await browser.run(`document.querySelector('.mcpi-dbg-flow').open = true`)
  await sleep(400)
  const worked = await grab('.mcpi-tabs')

  await browser.run('sessionStorage.clear(); localStorage.clear()')
  await browser.go(page + '&u=' + mcp.base + '/nocors-mcp&oauth')
  await browser.until(`document.querySelector('.mcpi-status')?.textContent === 'Sign-in needed'`, 10000)
  await browser.run(signIn)
  await browser.until(`location.port === '${PORT}' && /is there/.test(document.querySelector('.mcpi-dbg-notice:not([hidden])')?.innerText || '')`, 20000)
  await sleep(300)
  await browser.run(`[...document.querySelectorAll('button')].find((button) => button.textContent === 'Show in Debug').click()`)
  await sleep(400)
  /* The sign-in form, the time limits and the instructions sit between the notice and the failed step, so they are hidden to fit both in one card. */
  await browser.run(
    `for (const element of document.querySelectorAll('.mcpi-main .mcpi-auth, .mcpi-main .mcpi-conn, .mcpi-main .mcpi-instr')) element.style.display = 'none'; window.scrollTo(0, 0)`,
  )
  await sleep(200)
  const failed = await grab('.mcpi-main')

  const uri = (png) => 'data:image/png;base64,' + png.toString('base64')
  const save = (name, png) => {
    writeFileSync(new URL(name, outDir), png)
    console.log('wrote', fileURLToPath(new URL(name, outDir)))
  }
  const cardW = 588
  const cardH = Math.round((cardW * FRAME) / SIDE)
  await browser.send('Emulation.setDeviceMetricsOverride', { width: cardW, height: cardH, deviceScaleFactor: 2, mobile: false })
  await browser.go('about:blank')
  const { frameTree } = await browser.send('Page.getFrameTree')
  const card = async (name, png) => {
    const html = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#fff}#c{box-sizing:border-box;width:${cardW}px;height:${cardH}px;border:1px solid #d5dde8;border-radius:12px;overflow:hidden;padding:10px 12px 0;background:#fff}#c img{display:block;width:100%}</style><div id="c"><img src="${uri(png)}"></div>`
    await browser.send('Page.setDocumentContent', { frameId: frameTree.frame.id, html })
    await browser.until(`document.images.length === 1 && document.images[0].complete && document.images[0].naturalWidth`, 10000)
    save(name, await browser.shot({ x: 0, y: 0, width: cardW, height: cardH }))
  }
  await card('debug-worked.png', worked)
  await card('debug-failed.png', failed)
} finally {
  await browser.close()
  mcp.close()
  serve.kill()
}

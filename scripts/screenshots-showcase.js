/*
 * Captures the README pictures of what a person does with a server, from the example weather server (scripts/showcase-server.js)
 * and the local demo page, both started here: a server opened from the registry by a link, a tool's answer with its parts, a tool
 * link and what whoever opens it sees, a tool's screen (MCP Apps), several header tokens, an OAuth client made beforehand, and a server
 * asking to open an address and asking for a model's reply (sampling).
 * Run `npm run build` first. The page runs on port 8787, the port `npx mcp-inspector-web` uses, since one picture shows its address.
 *   node scripts/screenshots-showcase.js            into docs/
 *   OUT=/some/dir node scripts/screenshots-showcase.js
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { openChrome } from './chrome.js'
import { startShowcase, REGISTRY_NAME, API_KEY } from './showcase-server.js'

const PORT = 8787
const page = 'http://localhost:' + PORT + '/?lang=en'
const outDir = process.env.OUT ? pathToFileURL(process.env.OUT.replace(/\/?$/, '/')) : new URL('../docs/', import.meta.url)
mkdirSync(outDir, { recursive: true })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const serve = spawn(process.execPath, [fileURLToPath(new URL('./serve.js', import.meta.url))], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' })
const showcase = await startShowcase()
const browser = await openChrome({
  width: 1200,
  height: 900,
  scale: 2,
  /* A tool's screen in a process of its own is cut off in a picture taken beyond the viewport, so it stays in the page's. */
  args: ['--host-resolver-rules=' + showcase.resolverRules, '--ignore-certificate-errors', '--disable-features=IsolateSandboxedIframes'],
})
/* The page reads this registry, and its links start with the public address, as in scripts/screenshots.js. */
await browser.send('Page.addScriptToEvaluateOnNewDocument', {
  source: `(() => { let options; Object.defineProperty(window, 'MCP_INSPECTOR', { configurable: true, get: () => options, set: (given) => { options = Object.assign({}, given, { pageUrl: 'https://jmlabdev.com/miw', registry: 'https://registry.example/v0.1/servers', featured: null }) } }) })()`,
})
/* Taken in a narrow window, as the other cards are, and cut SIDE wide from inside the box they show. */
const NARROW = 560
const SIDE = 510
const shots = []
/*
 * name: the file. selector: where the picture starts (from moves it, in CSS pixels). It ends height below, or under the element to
 * (with some room). box: the element it is centered on; left instead starts it a little left of the selector, for a box narrower than SIDE.
 */
const grab = async (name, selector, height, { box = '.mcpi-main', from = 0, to = null, left = false } = {}) => {
  const clip = await browser.run(
    `(() => {
      const outer = document.querySelector(${JSON.stringify(box)}).getBoundingClientRect()
      const rect = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect()
      const top = Math.max(rect.y, outer.y + 2) + ${from}
      const end = ${JSON.stringify(to)} ? document.querySelector(${JSON.stringify(to)}).getBoundingClientRect().bottom + 14 : top + ${height}
      return { x: ${left} ? rect.x - 14 : outer.x + (outer.width - ${SIDE}) / 2, y: top + scrollY, width: ${SIDE}, height: Math.round(end - top) }
    })()`,
  )
  shots.push({ name, height: clip.height, png: await browser.shot(clip) })
}
const helpers = `window.$s = {
  set: (element, value) => { element.value = value; element.dispatchEvent(new Event('input', { bubbles: true })); element.dispatchEvent(new Event('change', { bubbles: true })) },
  button: (text, scope = document) => [...scope.querySelectorAll('button')].find((button) => button.textContent.trim() === text),
  pick: (name) => [...document.querySelectorAll('.mcpi-pick')].find((option) => option.textContent === name).click(),
  field: (name, scope = '.mcpi-pane') => document.querySelector(scope + ' [data-field="' + name + '"]'),
  status: () => document.querySelector('.mcpi-main .mcpi-status')?.textContent,
}; true`
const open = async (query) => {
  await browser.run('try { sessionStorage.clear(); localStorage.clear() } catch {}')
  await browser.go(page + query)
  await browser.run(helpers)
}
const typeKey = async () => {
  await browser.run(
    `(() => { const value = document.querySelector('.mcpi-main .mcpi-header-row input:not([data-name])[type=password], .mcpi-main .mcpi-header-row input + * input, .mcpi-main .mcpi-header-row .mcpi-secret input'); $s.set(value, ${JSON.stringify(API_KEY)}); $s.button('Save & reconnect').click() })()`,
  )
  await browser.until(`$s.status() === 'Connected'`, 15000)
}

try {
  await browser.send('Emulation.setDeviceMetricsOverride', { width: NARROW, height: 1400, deviceScaleFactor: 2, mobile: false })
  await sleep(500)

  /* Opened by its registry name from a link: its website and repository, what the link asks for, About, and what the registry says of its header. */
  await open('&r=' + REGISTRY_NAME)
  await browser.until(`$s.status() === 'Sign-in needed' && document.querySelector('.mcpi-main .mcpi-header-help')`, 15000)
  await browser.run(`document.activeElement.blur(); window.scrollTo(0, 0)`)
  await sleep(300)
  await grab('registry-link.png', '.mcpi-main', 0, { to: '.mcpi-main .mcpi-auth' })

  /* Once the key is in: a tool's answer with text, audio, a link to a page and structured content. */
  await typeKey()
  await browser.run(
    `$s.pick('forecast'); for (const check of document.querySelectorAll('.mcpi-pane .mcpi-secret-check input')) check.click(); $s.set($s.field('city'), 'Seoul'); $s.set($s.field('days'), '2'); document.querySelector('.mcpi-arrival .mcpi-arrival-close')?.click(); true`,
  )
  await browser.run(`document.querySelector('.mcpi-pane .mcpi-run').click()`)
  await browser.until(`document.querySelector('.mcpi-pane .mcpi-res audio')`, 15000)
  await browser.run(`(() => { const box = document.querySelector('.mcpi-pane .mcpi-structured'); if (box) box.open = true })()`)
  await sleep(600)
  await grab('answer-parts.png', '.mcpi-pane .mcpi-out', 0, { from: -12, to: '.mcpi-pane .mcpi-out' })

  /* A tool link: Share beside Run, and the values the link will hold, first. */
  await browser.run(`document.querySelector('.mcpi-pane .mcpi-tool-share').click()`)
  await browser.until(`document.querySelector('dialog.mcpi-popup .mcpi-share-values')`, 5000)
  await browser.run(
    `(() => { const dialog = document.querySelector('dialog.mcpi-popup'); dialog.style.width = '${SIDE - 40}px'; dialog.querySelector('[data-tab=link]').click(); document.activeElement.blur() })()`,
  )
  await sleep(400)
  const link = await browser.run(`document.querySelector('dialog.mcpi-popup .mcpi-share-link').value`)
  await grab('tool-link-share.png', 'dialog.mcpi-popup', 520, { box: 'dialog.mcpi-popup', from: -12 })
  await browser.run(`document.querySelector('dialog.mcpi-popup').close()`)

  /* Whoever opens it: asked for the key first, then the form filled in, and nothing run. */
  await open('&' + link.split('?')[1])
  await browser.until(`$s.status() === 'Sign-in needed' && document.querySelector('.mcpi-main .mcpi-header-row')`, 15000)
  await typeKey()
  await browser.until(`$s.field('city')?.value === 'Seoul' && /filled in/.test(document.querySelector('.mcpi-arrival')?.textContent || '')`, 15000)
  /* The token form, the protocol line and About sit between the notice and the form, so they are hidden to fit both in one card. */
  await browser.run(
    `for (const element of document.querySelectorAll('.mcpi-main .mcpi-auth, .mcpi-main .mcpi-conn, .mcpi-main .mcpi-proto-note, .mcpi-main .mcpi-instr')) element.style.display = 'none'; document.activeElement.blur(); window.scrollTo(0, 0)`,
  )
  await sleep(300)
  await grab('tool-link-open.png', '.mcpi-main', 0, { to: '.mcpi-pane .mcpi-secret-note' })

  /* The server asks to open an address: shown whole, opened only by a press. */
  await browser.run(`$s.pick('connect_calendar'); document.querySelector('.mcpi-pane .mcpi-run').click()`)
  await browser.until(`document.querySelector('.mcpi-asks .mcpi-ask .mcpi-ask-url')`, 15000)
  await browser.run(`document.activeElement.blur(); document.querySelector('.mcpi-asks').scrollIntoView({ block: 'start' })`)
  await sleep(300)
  await grab('open-address.png', '.mcpi-asks', 0, { from: -8, to: '.mcpi-asks .mcpi-ask' })

  await browser.run(`$s.button('Cancel', document.querySelector('.mcpi-asks')).click()`)
  await browser.until(`!document.querySelector('.mcpi-asks .mcpi-ask')`, 5000)

  /* A tool with a screen of its own: the chart under its answer. */
  await browser.run(`$s.pick('week_chart'); $s.set($s.field('city'), 'Seoul'); document.querySelector('.mcpi-pane .mcpi-run').click()`)
  await browser.until(
    `parseFloat(document.querySelector('.mcpi-app iframe')?.style.height) && document.querySelector('.mcpi-app iframe').style.height !== '400px'`,
    15000,
  )
  await browser.run(`document.activeElement.blur(); document.querySelector('.mcpi-pane .mcpi-out').scrollIntoView({ block: 'start' })`)
  await sleep(500)
  await grab('app-screen.png', '.mcpi-pane .mcpi-out', 0, { from: -12, to: '.mcpi-pane .mcpi-app' })

  /* The server asks for a model's reply: what it sent, and a reply written by hand. */
  await browser.run(`$s.pick('packing_tip'); document.querySelector('.mcpi-pane .mcpi-run').click()`)
  await browser.until(`document.querySelector('.mcpi-asks .mcpi-sample textarea')`, 15000)
  await browser.run(
    `$s.set(document.querySelector('.mcpi-asks .mcpi-sample textarea'), 'A warm coat, gloves and waterproof shoes: snow on day three.'); document.activeElement.blur(); document.querySelector('.mcpi-asks').scrollIntoView({ block: 'start' })`,
  )
  await sleep(300)
  await grab('sampling.png', '.mcpi-asks', 0, { from: -8, to: '.mcpi-asks .mcpi-sample' })

  /* Several header tokens, in the form that adds a server. */
  await open('')
  await browser.run(`(() => {
    const add = document.querySelector('.mcpi-add')
    $s.set(add.querySelector('input'), 'https://weather.example/mcp')
    add.querySelector('details').open = true
    const pick = add.querySelector('select')
    $s.set(pick, 'header')
    return true
  })()`)
  await sleep(200)
  await browser.run(`(() => {
    const add = document.querySelector('.mcpi-add')
    add.querySelector('.mcpi-header-add').click()
    const [name, value, team, teamValue] = add.querySelectorAll('.mcpi-add-header input:not([type=checkbox])')
    $s.set(name, 'X-Api-Key'); $s.set(value, 'example-key'); $s.set(team, 'X-Team'); $s.set(teamValue, 'forecasters')
    add.querySelectorAll('.mcpi-secret-check input')[1].click()
    /* Narrower than the window, so the rows fit in the picture with their remove buttons. */
    add.style.maxWidth = '${SIDE - 28}px'
    add.style.boxSizing = 'border-box'
    document.activeElement.blur(); window.scrollTo(0, 0)
    return true
  })()`)
  await sleep(300)
  await grab('several-headers.png', '.mcpi-add', 0, { box: '.mcpi-add', from: -10, to: '.mcpi-add .mcpi-header-add', left: true })

  /* An authorization server that registers no clients: said so, and the client made there goes under Client settings. */
  await open('&u=weather.example/sso/mcp&oauth')
  await browser.until(`$s.status() === 'Sign-in needed'`, 15000)
  await browser.run(`$s.button('Connect with OAuth (PKCE)').click()`)
  await browser.until(`document.querySelector('.mcpi-main .mcpi-client-needed:not([hidden])')`, 15000)
  await browser.run(
    `$s.button('Open client settings', document.querySelector('.mcpi-main .mcpi-client-needed')).click(); document.activeElement.blur(); document.querySelector('.mcpi-main .mcpi-auth').scrollIntoView({ block: 'start' }); true`,
  )
  await sleep(300)
  await grab('oauth-client.png', '.mcpi-main .mcpi-auth', 0, { from: -8, to: '.mcpi-main .mcpi-client-redirect' })

  /* Each as a card like the others: a thin border and rounded corners on white. */
  const cardW = 588
  const uri = (png) => 'data:image/png;base64,' + png.toString('base64')
  await browser.go('about:blank')
  const { frameTree } = await browser.send('Page.getFrameTree')
  for (const { name, height, png } of shots) {
    const cardH = Math.round((cardW * height) / SIDE)
    await browser.send('Emulation.setDeviceMetricsOverride', { width: cardW, height: cardH, deviceScaleFactor: 2, mobile: false })
    const html = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#fff}#c{box-sizing:border-box;width:${cardW}px;height:${cardH}px;border:1px solid #d5dde8;border-radius:12px;overflow:hidden;padding:10px 12px 0;background:#fff}#c img{display:block;width:100%}</style><div id="c"><img src="${uri(png)}"></div>`
    await browser.send('Page.setDocumentContent', { frameId: frameTree.frame.id, html })
    await browser.until(`document.images.length === 1 && document.images[0].complete && document.images[0].naturalWidth`, 10000)
    writeFileSync(new URL(name, outDir), await browser.shot({ x: 0, y: 0, width: cardW, height: cardH }))
    console.log('wrote', fileURLToPath(new URL(name, outDir)))
  }
} finally {
  await browser.close()
  showcase.close()
  serve.kill()
}

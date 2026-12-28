/*
 * A tool's screen (MCP Apps) in a real browser, on what test/support/browser-harness.ts starts. What only these steps need is
 * this file's own: the tools with a screen, served by the test MCP server at /app-mcp, and the pages a screen is opened in
 * or tries to leave for, served by the page server.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod/v4'
import { FRAME_PAGE } from '../src/app-screen.js'
import { HELPERS, PUBLIC_HOST, browser, mcp, mount, origin, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'

/* A frame page changed for a step. The words it changes have to be there, or the step would run on the plain page and pass. */
const changedFramePage = (from: string, to: string) => {
  if (!FRAME_PAGE.includes(from)) throw new Error('the frame page has no: ' + from)
  return FRAME_PAGE.replace(from, to)
}
const SILENT_FRAME_PAGE = changedFramePage('screen.srcdoc = params.html', `screen.srcdoc = params.html.replace("'ui/resource-teardown'", "'never'")`)
/* The frame page of 0.1.4: it says no version, and writes the screen into its own document. */
const OLD_FRAME_PAGE = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>MCP App frame</title>
</head>
<body>
<script>
(function () {
  if (window.parent === window || self.origin !== 'null') return
  addEventListener('message', function (event) {
    var data = event.data
    if (event.source !== window.parent || !data || data.method !== 'ui/notifications/sandbox-resource-ready' || !data.params || typeof data.params.html !== 'string') return
    document.open()
    document.write(data.params.html)
    document.close()
  })
  parent.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/sandbox-proxy-ready', params: {} }, '*')
})()
</script>
</body>
</html>
`
/*
 * The page a screen moves its own frame to. While it loads it asks the page around it for a tool's answer, as the screen
 * could, and whatever it is sent back it reports to the page server (movedReached).
 */
const MOVED_PAGE = `<!doctype html><meta charset="utf-8"><title>moved</title><script>
addEventListener('message', () => fetch('/moved-answered' + location.search, { mode: 'no-cors' }))
parent.postMessage({ jsonrpc: '2.0', id: 'moved', method: 'tools/call', params: { name: 'app_only', arguments: {} } }, '*')
</script>`
const movedReached: string[] = []

/*
 * The screen of show_screen (MCP Apps), with no SDK: it asks ui/initialize, takes the tool's input and answer, then asks the page
 * for what a screen may: a tool it may call and one it may not, a log, two links (one not http), a size, an address its policy
 * blocks and an error thrown. Last it says in ui/message what it got, which the page shows. A teardown is answered.
 * One log it sends straight to the top page, past the frame page it is in, which the page does not take.
 */
const SCREEN_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>test screen</title></head><body><p id="state">starting</p><script>
let id = 0
const waiting = {}
const ask = (method, params) => new Promise((resolve, reject) => { const n = ++id; waiting[n] = { resolve, reject }; parent.postMessage({ jsonrpc: '2.0', id: n, method, params }, '*') })
const tell = (method, params) => parent.postMessage({ jsonrpc: '2.0', method, params }, '*')
let input = null
addEventListener('message', (event) => {
  const message = event.data
  if (!message || message.jsonrpc !== '2.0') return
  if (message.id != null && !message.method && waiting[message.id]) {
    const promise = waiting[message.id]
    delete waiting[message.id]
    if (message.error) promise.reject(message.error)
    else promise.resolve(message.result)
    return
  }
  if (message.method === 'ui/resource-teardown') parent.postMessage({ jsonrpc: '2.0', id: message.id, result: {} }, '*')
  if (message.method === 'ui/notifications/tool-input') input = message.params.arguments
  if (message.method === 'ui/notifications/tool-result') run(message.params)
})
async function run(result) {
  const said = ['input ' + JSON.stringify(input), 'result ' + result.content[0].text]
  try { said.push('app_only ' + (await ask('tools/call', { name: 'app_only', arguments: {} })).content[0].text) } catch (error) { said.push('app_only failed ' + error.message) }
  try { await ask('tools/call', { name: 'model_only', arguments: {} }); said.push('model_only ran') } catch (error) { said.push('model_only refused') }
  tell('notifications/message', { level: 'error', data: 'a log line' })
  top.postMessage({ jsonrpc: '2.0', method: 'notifications/message', params: { level: 'error', data: 'sent past the frame page' } }, '*')
  await ask('ui/open-link', { url: 'https://example.com/opened' })
  try { await ask('ui/open-link', { url: 'javascript:alert(1)' }); said.push('script link opened') } catch (error) { said.push('script link refused') }
  tell('ui/notifications/size-changed', { width: 300, height: 321 })
  fetch('https://blocked.example/data').catch(() => {})
  setTimeout(() => { throw new Error('boom') })
  await ask('ui/message', { role: 'user', content: [{ type: 'text', text: said.join(' | ') }] })
}
ask('ui/initialize', { appCapabilities: {}, appInfo: { name: 'test screen', version: '1' }, protocolVersion: '2026-01-26' }).then((answer) => {
  document.getElementById('state').textContent = 'host ' + answer.hostInfo.name + ', ' + answer.hostContext.locale
  tell('ui/notifications/initialized', {})
})
</script></body></html>`
/* The screen of leaving_screen: once it has the tool's input, it sets its own frame's address to the one given. */
const LEAVING_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>leaving screen</title></head><body><script>
addEventListener('message', (event) => {
  const message = event.data
  if (!message || message.jsonrpc !== '2.0') return
  if (message.id === 1 && message.result) parent.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} }, '*')
  if (message.method !== 'ui/notifications/tool-input') return
  const to = message.params.arguments.to
  if (!to.startsWith('form:')) {
    location.href = to
    return
  }
  /* By a form with a field filled in, as a screen that asks for a password would send it. */
  const form = document.createElement('form')
  form.action = to.slice(5)
  const field = document.createElement('input')
  field.name = 'typed'
  field.value = 'in-the-form'
  form.appendChild(field)
  document.body.appendChild(form)
  form.submit()
})
parent.postMessage({ jsonrpc: '2.0', id: 1, method: 'ui/initialize', params: { appCapabilities: {}, appInfo: { name: 'leaving screen', version: '1' }, protocolVersion: '2026-01-26' } }, '*')
</script></body></html>`
const APP_MIME = 'text/html;profile=mcp-app'

/*
 * The tools with a screen, at /app-mcp (the 2025 way): show_screen opens ui://test/screen, which runs through what a screen can
 * ask of the page and says what it got; app_only and model_only differ in who may call them; broken_screen names a screen the
 * server does not have; leaving_screen and leaving_listed_screen open a screen that moves its own frame to the address given
 * (`to`), the second with frames on 127.0.0.1 listed in its policy.
 */
function addScreenTools(mcpServer: McpServer) {
  mcpServer.registerTool(
    'show_screen',
    { description: 'answers with a screen', inputSchema: z.object({ city: z.string() }), _meta: { ui: { resourceUri: 'ui://test/screen' } } },
    async ({ city }) => ({ content: [{ type: 'text', text: 'weather for ' + city }], structuredContent: { city } }),
  )
  mcpServer.registerTool(
    'app_only',
    { description: 'only a screen calls it', inputSchema: z.object({}), _meta: { ui: { resourceUri: 'ui://test/screen', visibility: ['app'] } } },
    async () => ({ content: [{ type: 'text', text: 'from the server' }] }),
  )
  mcpServer.registerTool(
    'model_only',
    { description: 'never from a screen', inputSchema: z.object({}), _meta: { ui: { visibility: ['model'] } } },
    async () => ({
      content: [{ type: 'text', text: 'ran' }],
    }),
  )
  mcpServer.registerTool(
    'broken_screen',
    { description: 'names a screen that is not there', inputSchema: z.object({}), _meta: { ui: { resourceUri: 'ui://test/missing' } } },
    async () => ({ content: [{ type: 'text', text: 'no screen' }] }),
  )
  mcpServer.registerResource('screen', 'ui://test/screen', { mimeType: APP_MIME }, async (uri) => ({
    contents: [{ uri: uri.href, mimeType: APP_MIME, text: SCREEN_HTML, _meta: { ui: { csp: { connectDomains: ['https://allowed.example'] } } } }],
  }))
  for (const [tool, screen, csp] of [
    ['leaving_screen', 'ui://test/leaving', {}],
    ['leaving_listed_screen', 'ui://test/leaving-listed', { frameDomains: ['http://127.0.0.1:*'] }],
  ] as const) {
    mcpServer.registerTool(
      tool,
      { description: 'a screen that moves its own frame', inputSchema: z.object({ to: z.string() }), _meta: { ui: { resourceUri: screen } } },
      async ({ to }) => ({ content: [{ type: 'text', text: 'leaving for ' + to }] }),
    )
    mcpServer.registerResource(tool, screen, { mimeType: APP_MIME }, async (uri) => ({
      contents: [{ uri: uri.href, mimeType: APP_MIME, text: LEAVING_HTML, _meta: { ui: { csp } } }],
    }))
  }
}

useBrowser({
  mcpFixtures: { '/app-mcp': { add: addScreenTools } },
  pageRoute: (req, res, url) => {
    const path = url.pathname
    const answer = (body: string, headers: Record<string, string> = {}) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...headers })
      res.end(body)
      return true
    }
    /* The frame page with a screen that never answers when asked to finish. */
    if (path === '/mcp-app-frame-silent.html') return answer(SILENT_FRAME_PAGE)
    /* The frame page as 0.1.4 had it: the screen written into the frame page's own document. */
    if (path === '/mcp-app-frame-old.html') return answer(OLD_FRAME_PAGE)
    /* The frame page with the header the README recommends. */
    if (path === '/mcp-app-frame-policy.html')
      return answer(FRAME_PAGE, { 'content-security-policy': "sandbox allow-scripts allow-forms; frame-ancestors 'self'" })
    /* Where a screen tries to move its frame: it asks the page around it for a tool's answer, and says here if it got one. */
    if (path === '/moved.html' || path === '/moved-answered') {
      movedReached.push(path + url.search)
      return answer(path === '/moved.html' ? MOVED_PAGE : '')
    }
    return false
  },
})

test("browser: a tool's screen (MCP Apps), under its answer", { skip, timeout: 120000 }, async (suite) => {
  suite.beforeEach(plainBrowser)
  /* The module on a page of its own, opening the test server's tools with a screen. What a screen opens is kept, and nothing is opened. */
  const mountApp = async (options: Record<string, unknown>) => {
    await mount({ servers: [{ key: 'app', name: 'Screens', url: mcp.base + '/app-mcp' }], ...options })
    await browser.run(`window.opened = []; window.open = (...args) => { opened.push(args); return null }; true`)
  }
  const runShowScreen = async () => {
    await browser.run(`$t.pick('show_screen'); $t.set($t.field('city'), 'Seoul'); $t.run(); true`)
    await browser.until(`$t.out().includes('weather for Seoul')`)
  }
  const app = `document.querySelector('.mcpi-pane .mcpi-app')`
  const said = `${app}.querySelector('.mcpi-app-said')`
  const saidText = `${said}.querySelector('span').textContent`
  const expected = 'input {"city":"Seoul"} | result weather for Seoul | app_only from the server | model_only refused | script link refused'
  const rowTitles = `[...document.querySelectorAll('.mcpi-dbg-row summary')].map((row) => row.querySelector('code').textContent + ' ' + row.querySelector('code').nextElementSibling.textContent)`
  /* What the page told the server it can do, from the initialize row in Debug. */
  const initializeSaid = async () => {
    await browser.run(`$t.tab('Debug').click(); document.querySelector('.mcpi-dbg-pill[data-filter=all]').click(); true`)
    const row = `[...document.querySelectorAll('.mcpi-dbg-row')].find((row) => row.querySelector('summary code').textContent.includes('| initialize #'))`
    await browser.run(`${row}.open = true; true`)
    await browser.until(`${row}.querySelector('pre')`)
    return browser.run(`${row}.textContent`) as Promise<string>
  }
  /* An error the screen throws on purpose: it is a row in Debug, and not an error of this page. */
  const dropThrown = () => browser.errors.splice(0, browser.errors.length, ...browser.errors.filter((error) => !/boom/.test(error)))

  await suite.test('the screen opens under the answer, gets the input and the answer, and what it said shows', async () => {
    await mountApp({ lang: 'en', appFrame: '/mcp-app-frame.html' })
    await runShowScreen()
    await browser.until(`!${said}.hidden`, 10000)
    assert.equal(await browser.run(saidText), 'The screen said: ' + expected)
    assert.equal(await browser.run(`${app}.dataset.screen`), 'ui://test/screen')
    assert.equal(await browser.run(`${app}.querySelector('.mcpi-app-bar b').textContent`), 'Screen')
    assert.equal(await browser.run(`${app}.querySelector('.mcpi-app-bar code').textContent`), 'ui://test/screen')
    assert.deepEqual(
      await browser.run(`[...${app}.querySelectorAll('.mcpi-app-bar button')].map((button) => [button.title, button.getAttribute('aria-label')])`),
      [
        ['Open again', 'Open again'],
        ['Close the screen', 'Close the screen'],
      ],
    )
    assert.equal(await browser.run(`${said}.querySelector('button').title`), 'Close')
    /* Under the answer, in the same box, with no origin of its own. */
    assert.equal(await browser.run(`${app}.closest('.mcpi-out') === document.querySelector('.mcpi-pane .mcpi-out')`), true)
    assert.equal(await browser.run(`${app}.querySelector('iframe').getAttribute('sandbox')`), 'allow-scripts allow-forms')
    assert.equal(await browser.run(`${app}.querySelector('iframe').title`), 'Screen: ui://test/screen')
    /* The size it asked for, its border added. */
    assert.equal(await browser.run(`${app}.querySelector('iframe').style.height`), '323px')
    /* Only the http address was opened, apart from this page. */
    assert.deepEqual(await browser.run('opened'), [['https://example.com/opened', '_blank', 'noopener,noreferrer']])
  })

  await suite.test('Debug: a Screen filter with every message, a refusal by the inspector, and what went wrong inside the screen', async () => {
    await browser.until(`document.querySelectorAll('.mcpi-pane .mcpi-app iframe').length === 1`)
    await browser.run(`$t.tab('Debug').click(); true`)
    const pill = `document.querySelector('.mcpi-dbg-pill[data-filter=app]')`
    assert.equal(await browser.run(`${pill}.hidden`), false)
    assert.equal(await browser.run(`${pill}.textContent`), 'Screen')
    await browser.run(`${pill}.click(); true`)
    await browser.until(`${rowTitles}.some((title) => title.includes('blocked by its policy'))`, 10000)
    await browser.until(`${rowTitles}.some((title) => title.includes('Error: boom'))`, 10000)
    const titles: string[] = await browser.run(`${rowTitles}.reverse()`)
    const find = (start: string) => titles.find((title) => title.startsWith(start))
    assert.ok(
      titles.every((title) => title.startsWith('Screen')),
      titles.join('\n'),
    )
    assert.match(find('Screen ← ui/notifications/sandbox-resource-ready')!, /./)
    assert.match(find('Screen → ui/initialize #1')!, /ok$/)
    assert.match(find('Screen ← ui/notifications/tool-input')!, /./)
    assert.match(find('Screen ← ui/notifications/tool-result')!, /./)
    assert.match(find('Screen → tools/call app_only #')!, /ok$/)
    assert.match(find('Screen → tools/call model_only #')!, /refused$/)
    assert.ok(find('Screen → ui/open-link #'), 'the link it opened')
    assert.ok(find('Screen → notifications/message'))
    assert.equal(titles.filter((title) => title.startsWith('Screen → notifications/message')).length, 1, 'a message sent past the frame page is not taken')
    assert.ok(find('Screen → ui/notifications/size-changed'))
    assert.ok(find('Screen → ui/message #'))
    assert.ok(find('Screen: error inside the screen: blocked by its policy: https://blocked.example/data (connect-src)'))
    assert.ok(find('Screen: error inside the screen: Error: boom'))
    assert.match(await initializeSaid(), /io\.modelcontextprotocol\/ui[\s\S]*text\/html;profile=mcp-app/)
    await browser.run(`document.querySelector('.mcpi-dbg-pill[data-filter=app]').click(); true`)
    /* Every request the screen sent was answered by the page: none is left waiting. */
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-dbg-row .is-busy, .mcpi-dbg-row [data-level=busy]').length`), 0)
    /* A refusal says it was the inspector, not the server. */
    const refusedRow = `[...document.querySelectorAll('.mcpi-dbg-row')].find((row) => row.querySelector('summary code').textContent.includes('model_only'))`
    await browser.run(`${refusedRow}.open = true; true`)
    await browser.until(`${refusedRow}.querySelector('.mcpi-dbg-hint')`)
    assert.match(
      await browser.run(`${refusedRow}.querySelector('.mcpi-dbg-hint').textContent`),
      /^The inspector refused this, not the server: The tool model_only cannot be called from a screen/,
    )
    /* The Errors filter has them too. */
    await browser.run(`document.querySelector('.mcpi-dbg-pill[data-filter=errors]').click(); true`)
    const errors: string[] = await browser.run(rowTitles)
    assert.ok(errors.some((title) => title.includes('model_only')))
    assert.ok(errors.some((title) => title.includes('Error: boom')))
    assert.ok(
      errors.some((title) => title.startsWith('Screen → notifications/message')),
      'a log at error level warns',
    )
    dropThrown()
  })

  await suite.test('Open again asks the screen to finish and opens it anew; Close takes it down and keeps the bar', async () => {
    /* Back from Debug the answer is there, and its screen too, still the one that opened first. */
    await browser.run(`$t.tab('Tools').click(); true`)
    assert.match(await browser.run('$t.out()'), /weather for Seoul/)
    await browser.until(`${app} && !${said}.hidden`, 10000)
    assert.equal(await browser.run(`document.querySelectorAll('iframe').length`), 1)
    /* On a fast machine the screen goes and comes back between two looks, so the moment it says nothing is caught as it happens. */
    await browser.run(`(() => {
      const first = ${app}.querySelector('iframe')
      window.$reopen = { first, hid: false }
      new MutationObserver(() => { if (${said}.hidden) window.$reopen.hid = true }).observe(${said}, { attributes: true })
      ${app}.querySelector('.mcpi-app-bar button').click()
      return true
    })()`)
    await browser.until(`${app}.querySelector('iframe') !== window.$reopen.first && window.$reopen.hid && !${said}.hidden`, 10000)
    assert.equal(await browser.run(saidText), 'The screen said: ' + expected)
    await browser.run(`${app}.querySelectorAll('.mcpi-app-bar button')[1].click(); true`)
    await browser.until(`!${app}.querySelector('iframe')`)
    assert.equal(await browser.run(`${app}.querySelectorAll('.mcpi-app-bar button')[1].hidden`), true)
    assert.equal(await browser.run(`${app}.querySelectorAll('.mcpi-app-bar button')[0].hidden`), false)
    await browser.run(`$t.tab('Debug').click(); document.querySelector('.mcpi-dbg-pill[data-filter=app]').click(); true`)
    const titles: string[] = await browser.run(rowTitles)
    /* Asked twice (Open again, then Close), each screen counting its own requests, and answered both times before it went. */
    assert.equal(titles.filter((title) => title.startsWith('Screen ← ui/resource-teardown #teardown-1')).length, 2, titles.join('\n'))
    assert.equal(titles.filter((title) => title.startsWith('Screen → response #teardown-1')).length, 2)
    assert.equal(titles.filter((title) => title.startsWith('Screen → ui/initialize')).length, 2)
    await browser.run(`$t.tab('Tools').click(); true`)
    dropThrown()
  })

  await suite.test('a screen that does not answer when asked to finish: the latest press decides, with one screen or none', async () => {
    await mountApp({ lang: 'en', appFrame: '/mcp-app-frame-silent.html' })
    await runShowScreen()
    const press = (...buttons: number[]) =>
      browser.run(
        `(() => { const buttons = ${app}.querySelectorAll('.mcpi-app-bar button'); window.$last = ${app}.querySelector('iframe'); for (const i of ${JSON.stringify(buttons)}) buttons[i].click(); return true })()`,
      )
    const [again, shut] = [0, 1]
    for (const presses of [
      [again, again],
      [shut, again],
      [again, again, again],
    ]) {
      await browser.until(`${app}.querySelector('iframe') && !${said}.hidden`, 10000)
      await press(...presses)
      await browser.until(`${app}.querySelector('iframe') && ${app}.querySelector('iframe') !== window.$last && !${said}.hidden`, 10000)
      /* Past the half second a screen is given to finish, the new one is still there, alone, and can be closed. */
      await new Promise((done) => setTimeout(done, 700))
      assert.equal(await browser.run(`${app}.querySelectorAll('iframe').length`), 1, presses.join())
      assert.equal(await browser.run(`${app}.querySelectorAll('.mcpi-app-bar button')[1].hidden`), false)
    }
    /* Open again, then another tool run: the screen opens with its own tool, not under the other one's answer. */
    await press(again)
    await browser.run(`$t.pick('model_only'); $t.run(); true`)
    await browser.until(`$t.out().includes('ran')`)
    await new Promise((done) => setTimeout(done, 700))
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-pane iframe').length`), 0)
    assert.ok((await browser.run(`document.querySelectorAll('iframe').length`)) <= 1)
    dropThrown()
    /* The tests after this one go on with a screen that answers. */
    await mountApp({ lang: 'en', appFrame: '/mcp-app-frame.html' })
    await runShowScreen()
    await browser.until(`!${said}.hidden`, 10000)
  })

  await suite.test("another tool's answer has no screen of the last one, and a tool with no screen has none", async () => {
    await browser.run(`$t.pick('model_only'); $t.run(); true`)
    await browser.until(`$t.out().includes('ran')`)
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-pane .mcpi-app, .mcpi-pane .mcpi-app-off').length`), 0)
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-pane iframe').length`), 0)
  })

  await suite.test('back on a tool with a screen, from another tool or tab: the same screen, still running, and one closed stays closed', async () => {
    const screenTitles = async (start: string) => {
      await browser.run(`$t.tab('Debug').click(); document.querySelector('.mcpi-dbg-pill[data-filter=app]').click(); true`)
      const titles: string[] = await browser.run(rowTitles)
      return titles.filter((title) => title.startsWith(start)).length
    }
    await browser.run(`$t.pick('show_screen'); true`)
    assert.equal(await browser.run(`$t.field('city').value`), 'Seoul')
    assert.match(await browser.run('$t.out()'), /weather for Seoul/)
    await browser.until(`${app} && !${said}.hidden`, 10000)
    assert.equal(await browser.run(saidText), 'The screen said: ' + expected)
    await browser.run(`window.$frame = ${app}.querySelector('iframe'); true`)
    const started = await screenTitles('Screen → ui/initialize')
    await browser.run(`$t.tab('Tools').click(); $t.pick('model_only'); $t.pick('show_screen'); true`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-pick.is-on').textContent`), 'show_screen')
    assert.equal(await browser.run(`${app}.querySelector('iframe') === window.$frame`), true)
    assert.equal(await screenTitles('Screen → ui/initialize'), started, 'it did not start again')
    /* What was typed and not run stays too. */
    await browser.run(`$t.tab('Tools').click(); $t.set($t.field('city'), 'Busan'); $t.tab('Debug').click(); $t.tab('Tools').click(); true`)
    assert.equal(await browser.run(`$t.field('city').value`), 'Busan')
    /* Closed, it stays closed on the way back. */
    await browser.run(`${app}.querySelectorAll('.mcpi-app-bar button')[1].click(); true`)
    await browser.until(`!${app}.querySelector('iframe')`)
    await browser.run(`$t.tab('Debug').click(); $t.tab('Tools').click(); true`)
    await new Promise((done) => setTimeout(done, 700))
    assert.equal(await browser.run(`document.querySelectorAll('iframe').length`), 0)
    assert.equal(await browser.run(`${app}.querySelectorAll('.mcpi-app-bar button')[1].hidden`), true)
    await browser.run(`$t.set($t.field('city'), 'Seoul'); true`)
  })

  await suite.test('where the browser cannot move a frame and keep it, the screen starts over on the way back and is told it all again', async () => {
    await browser.go(origin + '/lib.html')
    await mountApp({ lang: 'en', appFrame: '/mcp-app-frame.html' })
    await browser.run(`delete Element.prototype.moveBefore; true`)
    await runShowScreen()
    await browser.until(`!${said}.hidden`, 10000)
    await browser.run(
      `$t.tab('Debug').click(); $t.tab('Tools').click(); $t.tab('Debug').click(); document.querySelector('.mcpi-dbg-pill[data-filter=app]').click(); true`,
    )
    const count = (start: string) => `${rowTitles}.filter((title) => title.startsWith('${start}')).length`
    await browser.until(`${count('Screen ← ui/notifications/tool-result')} >= 2 && ${count('Screen → tools/call app_only #')} >= 2`, 10000)
    await browser.run(`$t.tab('Tools').click(); true`)
    await browser.until(`${app} && !${said}.hidden`, 10000)
    assert.equal(await browser.run(saidText), 'The screen said: ' + expected)
    assert.equal(await browser.run(`document.querySelectorAll('iframe').length`), 1)
    await browser.run(`inst.destroy(); true`)
    dropThrown()
    /* The tests after this one go on with a page that has it, and the screen open. */
    await mountApp({ lang: 'en', appFrame: '/mcp-app-frame.html' })
    await runShowScreen()
    await browser.until(`!${said}.hidden`, 10000)
  })

  await suite.test('a screen the server does not have: the reason, and no frame', async () => {
    await browser.run(`$t.pick('broken_screen'); $t.run(); true`)
    await browser.until(`${app} && !${app}.querySelector('.mcpi-app-failed').hidden`, 10000)
    assert.match(await browser.run(`${app}.querySelector('.mcpi-app-failed').textContent`), /^The screen could not be opened: .*ui:\/\/test\/missing/)
    assert.equal(await browser.run(`${app}.querySelector('iframe')`), null)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('a page that does not open screens says the tool has one, and tells the server nothing about screens', async () => {
    await mountApp({ lang: 'en' })
    await runShowScreen()
    assert.equal(await browser.run(`document.querySelector('.mcpi-pane .mcpi-app')`), null)
    assert.equal(
      await browser.run(`document.querySelector('.mcpi-pane .mcpi-app-off').textContent`),
      'This tool has a screen (ui://test/screen), but this page does not open screens.',
    )
    assert.equal(await browser.run(`document.querySelectorAll('iframe').length`), 0)
    await browser.run(`$t.tab('Debug').click(); true`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-dbg-pill[data-filter=app]').hidden`), true)
    const initialize = await initializeSaid()
    assert.match(initialize, /elicitation/)
    assert.doesNotMatch(initialize, /io\.modelcontextprotocol\/ui/)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('in Korean, at a phone width: its words, and nothing wider than the screen', async () => {
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
    await mountApp({ lang: 'ko', appFrame: '/mcp-app-frame.html' })
    await runShowScreen()
    await browser.until(`${app} && !${said}.hidden`, 10000)
    assert.equal(await browser.run(saidText), '화면이 보낸 말: ' + expected)
    assert.equal(await browser.run(`${app}.querySelector('.mcpi-app-bar b').textContent`), '화면')
    assert.deepEqual(await browser.run(`[...${app}.querySelectorAll('.mcpi-app-bar button')].map((button) => button.title)`), ['다시 열기', '화면 닫기'])
    assert.equal(await browser.run(`${said}.querySelector('button').title`), '닫기')
    /* The word stays on one line, and the bar, the notice and the frame fit. */
    assert.equal(await browser.run(`${app}.querySelector('.mcpi-app-bar b').getBoundingClientRect().height < 24`), true)
    assert.equal(
      await browser.run(
        `[...${app}.querySelectorAll('.mcpi-app-bar, .mcpi-app-said, iframe')].every((part) => part.getBoundingClientRect().right <= innerWidth && part.scrollWidth <= part.clientWidth + 1)`,
      ),
      true,
    )
    await browser.run(`$t.tab('디버그').click(); document.querySelector('.mcpi-dbg-pill[data-filter=app]').click(); true`)
    await browser.until(`${rowTitles}.some((title) => title.includes('boom'))`, 10000)
    const titles: string[] = await browser.run(rowTitles)
    assert.ok(
      titles.some((title) => /^화면 → tools\/call model_only #\d+ 거절$/.test(title)),
      titles.join('\n'),
    )
    assert.ok(
      titles.some((title) => title === '화면: 화면 안 오류: 정책이 막음: https://blocked.example/data (connect-src) '),
      titles.join('\n'),
    )
    await browser.run(`inst.destroy(); true`)
    dropThrown()
    await browser.send('Emulation.clearDeviceMetricsOverride')
  })

  await suite.test('the app-frame attribute opens screens from that page, and false opens none', async () => {
    for (const [frame, opens] of [
      ['/mcp-app-frame.html', true],
      ['/mcp-app-frame-policy.html', true],
      ['false', false],
    ] as const) {
      await browser.go(origin + '/lib.html')
      await browser.run(HELPERS)
      await browser.run(
        `MCPI.defineInspector(); const inspector = document.createElement('mcp-inspector'); inspector.setAttribute('app-frame', '${frame}'); inspector.setAttribute('sync-url', 'false'); inspector.options = { registry: null, servers: [{ key: 'app', name: 'Screens', url: ${JSON.stringify(mcp.base + '/app-mcp')} }] }; document.body.append(inspector); true`,
      )
      await browser.until(`document.querySelector('.mcpi-server')`)
      await browser.run(`document.querySelector('.mcpi-server').click(); true`)
      await browser.until(`$t.status() === 'Connected'`)
      await runShowScreen()
      assert.equal(await browser.run(`!!document.querySelector('.mcpi-pane .mcpi-app iframe, .mcpi-pane .mcpi-app-holder')`), opens, frame)
      assert.equal(await browser.run(`!!document.querySelector('.mcpi-pane .mcpi-app-off')`), !opens, frame)
      if (opens) await browser.until(`!${said}.hidden`, 10000)
      dropThrown()
    }
  })

  const failedText = `${app}.querySelector('.mcpi-app-failed').textContent`
  const leaveFor = async (tool: string, to: string) => {
    movedReached.length = 0
    await browser.run(`$t.pick(${JSON.stringify(tool)}); $t.set($t.field('to'), ${JSON.stringify(to)}); $t.run(); true`)
    await browser.until(`${app} && !${app}.querySelector('.mcpi-app-failed').hidden`, 10000)
    /* Long enough for a page that was reached to ask and be answered. */
    await new Promise((done) => setTimeout(done, 700))
  }
  const screenRows = async (debugTab = 'Debug') => {
    await browser.run(`$t.tab(${JSON.stringify(debugTab)}).click(); document.querySelector('.mcpi-dbg-pill[data-filter=app]').click(); true`)
    return browser.run(rowTitles) as Promise<string[]>
  }

  await suite.test('a screen that moves its own frame: the page it asks for is never reached, and the screen is closed with the reason', async () => {
    await mountApp({ lang: 'en', appFrame: '/mcp-app-frame.html' })
    await leaveFor('leaving_screen', origin + '/moved.html?unlisted')
    assert.equal(await browser.run(failedText), 'The screen was closed: it tried to leave for another page.')
    assert.equal(await browser.run(`${app}.querySelector('iframe')`), null)
    assert.deepEqual(movedReached, [], 'the browser never asked for the page')
    const titles = await screenRows()
    assert.ok(titles.includes('Screen: error inside the screen: blocked by its policy: ' + origin + ' (frame-src) '), titles.join('\n'))
    assert.ok(titles.includes('Screen: it tried to leave for another page, and was closed '), titles.join('\n'))
    /* Open again starts the screen anew, and it is closed again when it tries again. */
    await browser.run(`$t.tab('Tools').click(); true`)
    await browser.run(`${app}.querySelector('.mcpi-app-failed').hidden = true; ${app}.querySelector('.mcpi-app-bar button').click(); true`)
    await browser.until(`!${app}.querySelector('.mcpi-app-failed').hidden`, 10000)
    assert.equal(await browser.run(`${app}.querySelector('iframe')`), null)
    assert.deepEqual(movedReached, [])
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('a screen whose policy lists the page it moves to gets there, and is cut off: that page is answered nothing', async () => {
    await mountApp({ lang: 'en', appFrame: '/mcp-app-frame.html' })
    await leaveFor('leaving_listed_screen', origin + '/moved.html?listed')
    assert.equal(await browser.run(failedText), 'The screen was closed: it tried to leave for another page.')
    assert.equal(await browser.run(`${app}.querySelector('iframe')`), null)
    assert.deepEqual(movedReached, ['/moved.html?listed'], 'reached, and sent nothing back')
    const titles = await screenRows()
    assert.ok(titles.includes('Screen: it tried to leave for another page, and was closed '), titles.join('\n'))
    assert.ok(!titles.some((title) => title.includes('frame-src')), 'its policy let the frame go there')
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('a form a screen sends goes nowhere, even to a site its policy lists for frames, and the screen stays open', async () => {
    await mountApp({ lang: 'en', appFrame: '/mcp-app-frame.html' })
    movedReached.length = 0
    await browser.run(`$t.pick('leaving_listed_screen'); $t.set($t.field('to'), ${JSON.stringify('form:' + origin + '/moved.html?by-form')}); $t.run(); true`)
    await browser.until(`${app} && ${app}.querySelector('iframe')`, 10000)
    let titles: string[] = []
    for (const deadline = Date.now() + 8000; Date.now() < deadline && !titles.some((title) => title.includes('(form-action)'));) {
      await new Promise((done) => setTimeout(done, 200))
      titles = await screenRows()
    }
    assert.ok(
      titles.some((title) => /^Screen: error inside the screen: blocked by its policy: .*\(form-action\) $/.test(title)),
      titles.join('\n'),
    )
    assert.ok(!titles.includes('Screen: it tried to leave for another page, and was closed '), titles.join('\n'))
    assert.deepEqual(movedReached, [], 'nothing typed in the form went anywhere')
    await browser.run(`$t.tab('Tools').click(); true`)
    assert.equal(await browser.run(`!!${app}.querySelector('iframe') && ${app}.querySelector('.mcpi-app-failed').hidden`), true, 'the screen is still open')
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('a frame page copied from an older version opens no screen, and the box says why', async () => {
    await mountApp({ lang: 'en', appFrame: '/mcp-app-frame-old.html' })
    await runShowScreen()
    await browser.until(`${app} && !${app}.querySelector('.mcpi-app-failed').hidden`, 10000)
    assert.equal(await browser.run(failedText), "The screen could not be opened: this site's frame page (mcp-app-frame.html) is older than the inspector")
    assert.equal(await browser.run(`${app}.querySelector('iframe')`), null)
    /* The screen never ran: it said nothing, and Debug has no message from it. */
    await new Promise((done) => setTimeout(done, 500))
    assert.equal(await browser.run(`${said}.hidden`), true)
    assert.equal((await screenRows()).filter((title) => title.startsWith('Screen →')).length, 0)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('in Korean: a screen that leaves and an older frame page say so in its words', async () => {
    await mountApp({ lang: 'ko', appFrame: '/mcp-app-frame.html' })
    await leaveFor('leaving_screen', origin + '/moved.html?korean')
    assert.equal(await browser.run(failedText), '화면을 닫았습니다. 화면이 다른 페이지로 이동하려고 했습니다.')
    const titles = await screenRows('디버그')
    assert.ok(titles.includes('화면: 다른 페이지로 이동하려고 해서 닫음 '), titles.join('\n'))
    assert.deepEqual(movedReached, [])
    await browser.run(`inst.destroy(); true`)
    await mountApp({ lang: 'ko', appFrame: '/mcp-app-frame-old.html' })
    await runShowScreen()
    await browser.until(`${app} && !${app}.querySelector('.mcpi-app-failed').hidden`, 10000)
    assert.equal(await browser.run(failedText), '화면을 열지 못했습니다: 이 사이트의 프레임 페이지(mcp-app-frame.html)가 인스펙터보다 오래된 버전입니다')
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('another site that puts the frame page in a frame of its own gets nothing written with this origin', async () => {
    /* A page of another site sends the frame page its HTML, in a frame without a sandbox, with one that keeps the origin, and with none. */
    const elsewhere = 'http://' + PUBLIC_HOST + ':' + new URL(origin).port
    const html = `<script>parent.postMessage({ jsonrpc: '2.0', method: 'wrote', params: { origin: self.origin } }, '*')</script>`
    const tryFrames = (path: string) =>
      browser.run(`(async () => {
        const said = {}
        for (const [name, sandbox] of [['no sandbox', null], ['same origin', 'allow-scripts allow-forms allow-same-origin'], ['no origin', 'allow-scripts allow-forms']]) {
          const got = []
          const frame = document.createElement('iframe')
          if (sandbox) frame.setAttribute('sandbox', sandbox)
          const listen = (event) => { if (event.source === frame.contentWindow) got.push(event.data.method + (event.data.params && event.data.params.origin ? ' ' + event.data.params.origin : '')) }
          addEventListener('message', listen)
          const loaded = new Promise((resolve) => { frame.addEventListener('load', resolve, { once: true }); setTimeout(resolve, 3000) })
          frame.src = ${JSON.stringify(origin)} + ${JSON.stringify(path)}
          document.body.append(frame)
          await loaded
          frame.contentWindow.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/sandbox-resource-ready', params: { html: ${JSON.stringify(html)} } }, '*')
          await new Promise((resolve) => setTimeout(resolve, 500))
          removeEventListener('message', listen)
          frame.remove()
          said[name] = got
        }
        return said
      })()`)
    await browser.go(elsewhere + '/lib.html')
    /* The frame page alone: only with no origin of its own does it say it is ready and write what it is sent (then harmless). */
    assert.deepEqual(await tryFrames('/mcp-app-frame.html'), {
      'no sandbox': [],
      'same origin': [],
      'no origin': ['ui/notifications/sandbox-proxy-ready', 'wrote null'],
    })
    /* With the header the README recommends, no other site can put it in a frame at all. */
    assert.deepEqual(await tryFrames('/mcp-app-frame-policy.html'), { 'no sandbox': [], 'same origin': [], 'no origin': [] })
  })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

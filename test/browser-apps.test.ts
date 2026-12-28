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
/* The page a person opens from a screen's link, and what the browser said of where it came from. */
const linksOpened: { path: string; from: string | undefined }[] = []

/*
 * The screen of show_screen (MCP Apps), with no SDK: it asks ui/initialize, takes the tool's input and answer, then asks the page
 * for what a screen may: a tool it may call and one it may not, a log, a link that is no address of a site, a size, an address its
 * policy blocks and an error thrown. Last it says in ui/message what it got, which the page shows. A teardown is answered.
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
  said.push('script link ' + ((await ask('ui/open-link', { url: 'javascript:alert(1)' })).isError ? 'refused' : 'opened'))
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
/*
 * The screen of driven_screen: it asks the page for what a step tells it to (drive, below), one at a time or several at once, and
 * gives the step each answer. The steps reach it through the frame page, which passes on whatever its own page sends.
 */
const DRIVEN_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>driven screen</title></head><body><p>A driven screen</p><button id="inside">inside</button><script>
let id = 0
const waiting = {}
const send = (message) => parent.postMessage(message, '*')
const ask = (method, params, then) => { waiting[++id] = then; send({ jsonrpc: '2.0', id, method, params }) }
addEventListener('message', ({ data }) => {
  if (data.id != null && !data.method && waiting[data.id]) return waiting[data.id](data)
  if (data.method === 'ui/resource-teardown') send({ jsonrpc: '2.0', id: data.id, result: {} })
  if (data.method === 'ui/notifications/tool-result') document.title = 'told'
  if (data.method === 'test/ask') ask(data.params.method, data.params.params, (answer) => send({ test: 'answer', tag: data.params.tag, answer }))
  if (data.method === 'test/tell') send({ jsonrpc: '2.0', method: data.params.method, params: data.params.params })
  if (data.method === 'test/focus') document.getElementById('inside').focus()
})
ask('ui/initialize', { appCapabilities: {}, appInfo: { name: 'driven screen', version: '1' }, protocolVersion: '2026-01-26' }, () => {
  send({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} })
  send({ jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { width: 300, height: 180 } })
  send({ test: 'started' })
})
</script></body></html>`

const APP_MIME = 'text/html;profile=mcp-app'

/*
 * The tools with a screen, at /app-mcp (the 2025 way): show_screen opens ui://test/screen, which runs through what a screen can
 * ask of the page and says what it got; app_only and model_only differ in who may call them; broken_screen names a screen the
 * server does not have; leaving_screen and leaving_listed_screen open a screen that moves its own frame to the address given
 * (`to`), the second with frames on 127.0.0.1 listed in its policy; driven_screen opens one that asks what a step tells it to.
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
  mcpServer.registerTool(
    'driven_screen',
    { description: 'a screen a step drives', inputSchema: z.object({}), _meta: { ui: { resourceUri: 'ui://test/driven' } } },
    async () => ({ content: [{ type: 'text', text: 'driven' }] }),
  )
  /* The same screen with what the server gives for _meta.ui.domain: an address, nothing, or something that is not text. */
  for (const [tool, domain] of [
    ['domain_screen', 'a904794854a047f6.claudemcpcontent.com'],
    ['empty_domain_screen', ''],
    ['odd_domain_screen', { host: 'x' }],
  ] as const) {
    const uri = 'ui://test/' + tool
    mcpServer.registerTool(
      tool,
      { description: 'a screen for an origin of its own', inputSchema: z.object({}), _meta: { ui: { resourceUri: uri } } },
      async () => ({
        content: [{ type: 'text', text: tool + ' ran' }],
      }),
    )
    mcpServer.registerResource(tool, uri, { mimeType: APP_MIME }, async () => ({
      contents: [{ uri, mimeType: APP_MIME, text: DRIVEN_HTML, _meta: { ui: { domain } } }],
    }))
  }
  mcpServer.registerResource('driven', 'ui://test/driven', { mimeType: APP_MIME }, async (uri) => ({
    contents: [{ uri: uri.href, mimeType: APP_MIME, text: DRIVEN_HTML }],
  }))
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
    if (path === '/opened.html') {
      linksOpened.push({ path: path + url.search, from: req.headers.referer })
      return answer('<!doctype html><title>opened</title>')
    }
    return false
  },
})

test("browser: a tool's screen (MCP Apps), under its answer", { skip, timeout: 120000 }, async (suite) => {
  suite.beforeEach(plainBrowser)
  /* The module on a page of its own, opening the test server's tools with a screen. Nothing on this page opens a window by script. */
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
    /* What it said is under the frame, and so is why its link was not opened. */
    assert.deepEqual(await browser.run(`[...${app}.children].filter((part) => part.offsetHeight).map((part) => part.className)`), [
      'mcpi-app-bar',
      'mcpi-app-holder',
      'mcpi-app-said',
      'mcpi-app-said is-warn',
      'mcpi-app-said',
    ])
    assert.equal(
      await browser.run(`${app}.querySelector('.mcpi-app-said.is-warn > span').textContent`),
      'A link the screen tried to open was blocked. Only an https address can be opened: javascript:alert(1)',
    )
    assert.deepEqual(await browser.run('opened'), [])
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
    assert.match(find('Screen → ui/open-link #')!, /refused$/)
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

  await suite.test('a screen still open when the person ends the connection is told so in words, and connects nothing', async () => {
    await browser.run(`document.querySelector('.mcpi-conn').open = true; $t.button('Disconnect').click(); true`)
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-pane .mcpi-app iframe').length`), 1, 'it stays')
    /* Moved where the browser cannot keep it, it starts over and asks for its tool. */
    await browser.run(
      `window.$move = Element.prototype.moveBefore; delete Element.prototype.moveBefore; $t.tab('Debug').click(); $t.tab('Tools').click(); true`,
    )
    await browser.until(`/app_only failed/.test(${saidText})`, 10000)
    await browser.run(`Element.prototype.moveBefore = $move; true`)
    assert.match(await browser.run(saidText), /\| app_only failed Not connected \|/)
    await browser.run(`${app}.querySelector('.mcpi-app-bar button').click(); true`)
    await browser.until(`${app}.textContent.includes('The screen could not be opened: Not connected')`, 10000)
    assert.equal(await browser.run(`document.querySelector('.mcpi-status').dataset.state`), 'idle')
    dropThrown()
    /* A press of the person's own connects again, and the screen is answered as before. */
    await runShowScreen()
    await browser.until(`!${said}.hidden && ${saidText} === ${JSON.stringify('The screen said: ' + expected)}`, 10000)
    assert.equal(await browser.run(`document.querySelector('.mcpi-status').dataset.state`), 'connected')
    await browser.run(`document.querySelector('.mcpi-conn').open = false; true`)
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
    assert.equal(await browser.run(failedText), '화면을 닫았어요. 화면이 다른 페이지로 이동하려고 했어요.')
    const titles = await screenRows('디버그')
    assert.ok(titles.includes('화면: 다른 페이지로 이동하려고 해서 닫음 '), titles.join('\n'))
    assert.deepEqual(movedReached, [])
    await browser.run(`inst.destroy(); true`)
    await mountApp({ lang: 'ko', appFrame: '/mcp-app-frame-old.html' })
    await runShowScreen()
    await browser.until(`${app} && !${app}.querySelector('.mcpi-app-failed').hidden`, 10000)
    assert.equal(await browser.run(failedText), '화면을 열지 못했어요: 이 사이트의 프레임 페이지(mcp-app-frame.html)가 인스펙터보다 오래된 버전이에요')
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

test("browser: what a tool's screen asks the page to do", { skip, timeout: 120000 }, async (suite) => {
  suite.beforeEach(plainBrowser)
  const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
  const app = `document.querySelector('.mcpi-pane .mcpi-app')`
  const frame = `${app}.querySelector('iframe')`
  const box = `${app}.querySelector('.mcpi-app-ask .mcpi-ask')`
  const opener = `${box}.querySelector('.mcpi-ask-open')`
  const boxText = (part: string) => `${box}.querySelector('${part}')?.textContent`
  const warning = `${app}.querySelector('.mcpi-app-said.is-warn')`
  const link = 'https://weather.example/seoul/hourly?day=fri'
  /*
   * In the page: drive() has the screen ask for something and keeps its answer by a tag, and every press on Open is written down as
   * the page left it (where it goes, or 'held back'), and then goes nowhere. clock, when a step sets it, is the page's time, and madeAt
   * the time a press was made, when that is earlier.
   */
  const SPIES = `window.clock = null; window.madeAt = null; const pageNow = performance.now.bind(performance); performance.now = () => (clock == null ? pageNow() : clock)
    Object.defineProperty(Event.prototype, 'timeStamp', { get: () => (madeAt == null ? performance.now() : madeAt) })
    window.answers = {}; window.pressed = []; window.started = 0
    window.drive = (tag, method, params) => { ${frame}.contentWindow.postMessage({ jsonrpc: '2.0', method: 'test/ask', params: { tag, method, params } }, '*'); return true }
    window.addEventListener('message', ({ data }) => { if (data && data.test === 'answer') answers[data.tag] = data.answer.error || data.answer.result; if (data && data.test === 'started') started++ })
    for (const type of ['click', 'auxclick']) window.addEventListener(type, (event) => {
      const link = event.target.closest('a.mcpi-ask-open')
      if (!link || window.letOpen) return
      pressed.push(event.defaultPrevented ? 'held back' : [link.href, link.target, link.rel].join(' '))
      event.preventDefault()
    }); true`
  const openDriven = async (options: Record<string, unknown> = {}, before = 'true') => {
    await mount({ servers: [{ key: 'app', name: 'Screens', url: mcp.base + '/app-mcp' }], lang: 'en', appFrame: '/mcp-app-frame.html', ...options })
    await browser.run(`${before}; ${SPIES}; $t.pick('driven_screen'); $t.run(); true`)
    await browser.until(`started === 1`)
  }
  const askLink = async (tag: string, url: unknown = link) => {
    await browser.run(`drive('${tag}', 'ui/open-link', ${JSON.stringify({ url })})`)
  }
  const answerTo = (tag: string) => browser.until(`answers['${tag}'] && JSON.stringify(answers['${tag}'])`)
  const decline = () => browser.run(`$t.button('Decline', ${box}).click(); true`)
  /* A real press, with what happens in the page between down and up. */
  const mouse = async (selector: string, button = 'left', between = 'true') => {
    const [left, top] = await browser.run(
      `(() => { const at = ${selector}.getBoundingClientRect(); return [at.left + at.width / 2, at.top + at.height / 2] })()`,
    )
    await browser.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: left, y: top, button, clickCount: 1 })
    await browser.run(between)
    await browser.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: left, y: top, button, clickCount: 1 })
  }
  const key = (type: 'keyDown' | 'keyUp', name: string, more: Record<string, unknown> = {}) =>
    browser.send('Input.dispatchKeyEvent', {
      type,
      key: name,
      code: name,
      windowsVirtualKeyCode: name === 'Enter' ? 13 : 9,
      ...(name === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}),
      ...more,
    })
  /* The next time the page is drawn, with all that runs then. */
  const drawn = () => browser.run(`new Promise((done) => requestAnimationFrame(() => setTimeout(done, 0, true)))`)
  /* The page is drawn as it is now, and then its time goes on by this much, drawn on the way. A long step at once would be a page that stood still. */
  const later = async (ms: number) => {
    await browser.run('clock ??= pageNow(); true')
    await drawn()
    for (let left = ms; left > 0; left -= 400) {
      await browser.run(`clock += ${Math.min(left, 400)}; true`)
      await drawn()
    }
  }
  /* The wait before a press on Open counts, and a little more. */
  const settle = () => later(600)

  await suite.test('a link: asked in a box above the screen, which is dimmed and out of reach, and nothing opens until Open is pressed', async () => {
    await openDriven()
    await askLink('first')
    await browser.until(box)
    assert.equal(await browser.run(boxText('.mcpi-label')), 'The screen asks')
    assert.equal(await browser.run(boxText('.mcpi-ask-msg')), 'This screen wants to open a link.')
    assert.equal(await browser.run(boxText('.mcpi-ask-url')), link)
    assert.equal(await browser.run(boxText('.mcpi-ask-url b')), 'weather.example')
    assert.equal(await browser.run(boxText('.mcpi-ask-note')), 'Open opens it in a new tab.')
    assert.deepEqual(
      await browser.run(`[...${box}.querySelectorAll('.mcpi-actions > *')].map((part) => [part.tagName, part.textContent, !!part.querySelector('svg')])`),
      [
        ['A', 'Open', true],
        ['BUTTON', 'Decline', true],
      ],
    )
    assert.deepEqual(await browser.run(`['href', 'target', 'rel'].map((name) => ${opener}.getAttribute(name))`), [link, '_blank', 'noopener noreferrer'])
    assert.equal(await browser.run(`${box}.querySelectorAll('.is-warn').length`), 0, 'nothing to warn about')
    /* Between the bar and the frame, read out when it comes, and named for a screen reader. */
    assert.equal(await browser.run(`${box}.parentElement.previousElementSibling.className`), 'mcpi-app-bar')
    assert.equal(await browser.run(`${box}.getBoundingClientRect().bottom <= ${frame}.getBoundingClientRect().top`), true)
    assert.equal(await browser.run(`${box}.parentElement.getAttribute('aria-live')`), 'polite')
    assert.deepEqual(await browser.run(`['role', 'aria-label'].map((name) => ${box}.getAttribute(name))`), ['group', 'The screen asks'])
    assert.equal(await browser.run(`getComputedStyle(${frame}.parentElement).opacity`), '0.4')
    assert.equal(await browser.run(`${frame}.closest('[inert]') === ${frame}.parentElement`), true)
    assert.equal(
      await browser.run(`(() => { const at = ${frame}.getBoundingClientRect(); return document.elementFromPoint(at.left + 20, at.top + 10) === ${frame} })()`),
      false,
      'the pointer does not reach the screen',
    )
    /* The screen cannot take the keyboard back while it asks. */
    await browser.run(`${frame}.contentWindow.postMessage({ jsonrpc: '2.0', method: 'test/focus' }, '*'); true`)
    await pause(200)
    assert.equal(await browser.run(`document.activeElement === ${frame}`), false)
    /* One question at a time: another one is refused at once, and the first stays. */
    await askLink('second', 'https://other.example/')
    assert.equal(await answerTo('second'), '{"isError":true}')
    assert.equal(await browser.run(boxText('.mcpi-ask-url')), link)
    assert.equal(await browser.run(`${warning}.hidden`), true)
    assert.equal(await browser.run(`answers.first`), undefined)
    assert.equal(await browser.run(`performance.getEntriesByType('resource').some((entry) => entry.name.includes('weather.example'))`), false)
    /* Decline counts at once. */
    await decline()
    assert.equal(await answerTo('first'), '{"isError":true}')
    assert.equal(await browser.run(box), null)
    assert.equal(await browser.run(`!!${frame}.closest('[inert]') || getComputedStyle(${frame}.parentElement).opacity !== '1'`), false)
    assert.deepEqual(await browser.run('pressed'), [])
  })

  await suite.test('Open: a press within half a second of the box is held back and starts the wait again, and then it opens', async () => {
    await browser.run('window.clock = 1000; true')
    await askLink('early')
    await browser.until(box)
    await mouse(opener)
    assert.deepEqual(await browser.run('pressed'), ['held back'])
    /* 400 ms after the box and again 400 ms after that: each less than half a second from the press before. */
    for (let i = 0; i < 2; i++) {
      await browser.run('clock += 400; true')
      await mouse(opener)
    }
    assert.deepEqual(await browser.run('pressed'), ['held back', 'held back', 'held back'])
    /* Pressed down too early and let go in time: the press began before the box could be read. */
    await browser.run('clock += 499; true')
    await mouse(opener, 'left', 'clock += 10')
    assert.deepEqual(await browser.run('pressed'), ['held back', 'held back', 'held back', 'held back'])
    assert.equal(await browser.run(`!!${box} && answers.early === undefined`), true, 'the question stays open')
    await browser.run('clock += 500; true')
    await mouse(opener)
    assert.equal(await answerTo('early'), '{}')
    assert.deepEqual(await browser.run('pressed.pop()'), link + ' _blank noopener noreferrer')
    assert.equal(await browser.run(box), null)
    /* The middle button opens it as well, and waits as well. */
    await browser.run('pressed.length = 0; true')
    await askLink('middle')
    await browser.until(box)
    await mouse(opener, 'middle')
    assert.deepEqual(await browser.run('pressed'), ['held back'])
    await browser.run('clock += 500; true')
    await mouse(opener, 'middle')
    assert.equal(await answerTo('middle'), '{}')
    assert.deepEqual(await browser.run('pressed'), ['held back', link + ' _blank noopener noreferrer'])
    /* Decline has no wait. */
    await askLink('no')
    await browser.until(box)
    await decline()
    assert.equal(await answerTo('no'), '{"isError":true}')
  })

  await suite.test('a box that moves under the pointer: the wait starts again', async () => {
    const shift = (margin: string, then = 'true') => browser.run(`${app}.style.marginTop = '${margin}'; ${then}; true`)
    for (const [how, margin] of [
      ['far', '60px'],
      ['a little', '3px'],
    ]) {
      await browser.run('pressed.length = 0; answers = {}; true')
      await askLink('moved')
      await browser.until(box)
      await later(2000)
      /* What is above the screen grows, and a press comes with it: in the same turn, before the page is drawn again. */
      await shift(margin, `${opener}.click()`)
      assert.deepEqual(await browser.run('pressed'), ['held back'], how)
      await later(2000)
      /* It moves with no press: the page notices as it is drawn. */
      await shift('')
      await later(499)
      await mouse(opener)
      assert.deepEqual(await browser.run('pressed'), ['held back', 'held back'], how)
      await later(500)
      await mouse(opener)
      assert.equal(await answerTo('moved'), '{}', how)
    }
    /* A box that shakes is held off for ten seconds in all, and no more. One that then goes far has a whole wait again. */
    const shake = async () => {
      for (let i = 0; i < 22; i++) {
        await shift(i % 2 ? '' : '3px')
        await later(530)
      }
    }
    await browser.run('pressed.length = 0; true')
    await askLink('shaken')
    await browser.until(box)
    await shake()
    await shift('3px', `${opener}.click()`)
    assert.equal(await answerTo('shaken'), '{}')
    await browser.run('pressed.length = 0; true')
    await askLink('then far')
    await browser.until(box)
    await shake()
    await shift('60px', `${opener}.click()`)
    assert.deepEqual(await browser.run('pressed'), ['held back'])
    await later(499)
    await browser.run(`${opener}.click(); true`)
    assert.deepEqual(await browser.run('pressed'), ['held back', 'held back'])
    await later(500)
    await browser.run(`${opener}.click(); true`)
    assert.equal(await answerTo('then far'), '{}')
    await shift('')
  })

  await suite.test(
    'a box out of sight: the wait begins once it is seen, in a tab that comes to the front, from under a popup, on a page that was busy',
    async () => {
      /* A real press right now, which has to be held back, and one after the wait, which opens it. */
      const heldBackThenOpens = async (when: string) => {
        await mouse(opener)
        assert.deepEqual(await browser.run('pressed'), ['held back'], when)
        await later(500)
        await mouse(opener)
        assert.deepEqual(await browser.run('pressed'), ['held back', link + ' _blank noopener noreferrer'], when)
        assert.equal(await browser.run(box), null, when)
        await browser.run('pressed.length = 0; true')
      }
      const page = (await browser.send('Target.getTargets')).targetInfos.find(
        (target: { type: string; url: string }) => target.type === 'page' && target.url.includes('/lib.html'),
      )
      const other = await browser.send('Target.createTarget', { url: 'about:blank' })
      const toFront = async (tab: { targetId: string }) => {
        await browser.send('Target.activateTarget', { targetId: tab.targetId })
        await browser.until(`document.hidden === ${tab === other}`, 20000)
      }
      try {
        await browser.run('pressed.length = 0; clock = pageNow(); true')
        await toFront(other)
        /* Asked in the screen's name: behind, its own process can stand still for seconds. */
        await browser.run(
          `window.dispatchEvent(new MessageEvent('message', { source: ${frame}.contentWindow, data: { jsonrpc: '2.0', id: 'behind', method: 'ui/open-link', params: { url: '${link}' } } })); true`,
        )
        await browser.until(box)
        await browser.run('clock += 300; true')
        await toFront(page)
        await browser.run('clock += 300; true')
        await heldBackThenOpens('asked behind')
        await askLink('left and back')
        await browser.until(box)
        await later(2000)
        await toFront(other)
        await browser.run('clock += 5000; true')
        await toFront(page)
        await heldBackThenOpens('left and back')
      } finally {
        /* Behind, the page is not drawn, and every step after this one would wait for that. */
        await browser.send('Target.activateTarget', { targetId: page.targetId })
        await browser.send('Target.closeTarget', { targetId: other.targetId })
      }
      /* Asked while the Share popup is over the page, which then closes. */
      await browser.run(`document.querySelector('.mcpi-card-share').click(); true`)
      await browser.until(`document.querySelector('dialog[open]')`)
      await askLink('under a popup')
      await browser.until(box)
      await later(2000)
      await browser.run(`document.querySelector('dialog[open]').close(); true`)
      await heldBackThenOpens('under a popup')
      /* Pressed 450 ms after the box came. The page was busy, and hears of it only after the half second. */
      await askLink('busy')
      await browser.until(box)
      await later(400)
      await browser.run('madeAt = clock + 50; clock += 300; true')
      await mouse(opener)
      assert.deepEqual(await browser.run('pressed'), ['held back'])
      await browser.run('madeAt = null; true')
      await later(500)
      await mouse(opener)
      assert.equal(await answerTo('busy'), '{}')
    },
  )

  await suite.test('the keyboard: it goes to the box and not to Open, a held Enter opens nothing, and it goes back to the screen', async () => {
    await browser.run(`pressed.length = 0; ${frame}.focus(); true`)
    await askLink('keys')
    await browser.until(box)
    assert.equal(await browser.run(`document.activeElement === ${box}`), true)
    await settle()
    /* Enter held since before Open had the keyboard. Chrome opens nothing on a repeat by itself, other browsers do, so it has to be held back here. */
    await browser.run(
      `${opener}.focus(); window.repeats = []; window.addEventListener('keydown', (event) => event.repeat && repeats.push(event.defaultPrevented)); true`,
    )
    for (let i = 0; i < 5; i++) await key('keyDown', 'Enter', { autoRepeat: true })
    await key('keyUp', 'Enter')
    assert.deepEqual(await browser.run('pressed'), [])
    assert.deepEqual(await browser.run('repeats'), [true, true, true, true, true])
    assert.equal(await browser.run(`!!${box}`), true)
    /* Tab goes from Open to Decline and not into the screen. */
    await key('keyDown', 'Tab')
    await key('keyUp', 'Tab')
    assert.equal(await browser.run(`document.activeElement.textContent`), 'Decline')
    await browser.run(`${opener}.focus(); true`)
    await settle()
    await key('keyDown', 'Enter')
    await key('keyUp', 'Enter')
    assert.equal(await answerTo('keys'), '{}')
    assert.deepEqual(await browser.run('pressed'), [link + ' _blank noopener noreferrer'])
    assert.equal(await browser.run(`document.activeElement === ${frame}`), true)
    /* A question that comes while the keyboard is somewhere else on the page leaves it there. */
    await browser.run(`document.querySelector('.mcpi-pane .mcpi-run').focus(); true`)
    await askLink('elsewhere')
    await browser.until(box)
    assert.equal(await browser.run(`document.activeElement === document.querySelector('.mcpi-pane .mcpi-run')`), true)
    await decline()
    await answerTo('elsewhere')
    assert.equal(await browser.run(`document.activeElement === document.querySelector('.mcpi-pane .mcpi-run')`), true)
    /* Someone typing in the screen looks up late: the Tab and the Enter that would have sent a form there open nothing. */
    await browser.run(`pressed.length = 0; ${frame}.focus(); true`)
    await askLink('typed on')
    await browser.until(box)
    await later(2000)
    for (const name of ['Tab', 'Enter']) {
      await key('keyDown', name)
      await key('keyUp', name)
    }
    assert.equal(await browser.run(`document.activeElement === ${opener}`), true)
    await later(499)
    await key('keyDown', 'Enter')
    await key('keyUp', 'Enter')
    assert.deepEqual(await browser.run('[pressed.length, "typed on" in answers]'), [0, false])
    await later(500)
    await key('keyDown', 'Enter')
    await key('keyUp', 'Enter')
    assert.equal(await answerTo('typed on'), '{}')
  })

  await suite.test('three declines in a row: the screen is not asked about again until it is opened again', async () => {
    await openDriven()
    const declineOne = async (tag: string) => {
      await askLink(tag)
      await browser.until(box)
      await decline()
      assert.equal(await answerTo(tag), '{"isError":true}')
    }
    await declineOne('no 1')
    await declineOne('no 2')
    /* An Open between them starts the count again. */
    await askLink('yes')
    await browser.until(box)
    await settle()
    await browser.run(`${opener}.click(); true`)
    assert.equal(await answerTo('yes'), '{}')
    await declineOne('no 3')
    await declineOne('no 4')
    assert.equal(await browser.run(`${warning}.hidden`), true)
    await declineOne('no 5')
    const stopped = 'Links from this screen are now blocked without asking. You declined 3 in a row. Open the screen again to be asked again.'
    assert.equal(await browser.run(`!${warning}.hidden && ${warning}.querySelector('span').textContent`), stopped)
    assert.equal(await browser.run(`${warning}.getBoundingClientRect().top >= ${frame}.getBoundingClientRect().bottom`), true, 'under the frame')
    /* Closed by its X, and back when the screen tries again. */
    await browser.run(`${warning}.querySelector('button').click(); true`)
    assert.equal(await browser.run(`${warning}.hidden`), true)
    await askLink('blocked')
    assert.equal(await answerTo('blocked'), '{"isError":true}')
    assert.equal(await browser.run(box), null)
    assert.equal(await browser.run(`!${warning}.hidden && ${warning}.querySelector('span').textContent`), stopped)
    /* Open again: asked again, and the line is gone. */
    await browser.run(`${app}.querySelector('.mcpi-app-bar button').click(); true`)
    await browser.until(`started === 2`)
    assert.equal(await browser.run(`${warning}.hidden`), true)
    await askLink('anew')
    await browser.until(box)
    await decline()
  })

  await suite.test('an address that is not opened: no question, and a line under the frame with the address, without its password and cut short', async () => {
    await openDriven()
    const lead = 'A link the screen tried to open was blocked. Only an https address can be opened: '
    const long = 'http://weather.example/' + 'a'.repeat(500)
    for (const [url, shown] of [
      ['http://weather.example/seoul/hourly', 'http://weather.example/seoul/hourly'],
      ['http://user:hunter2@weather.example/x', 'http://weather.example/x'],
      ['http://user:hunter2@', 'http://'],
      ['http://192.168.0.1/admin', 'http://192.168.0.1/admin'],
      ['http://localhost.weather.example/', 'http://localhost.weather.example/'],
      ['javascript:alert(1)', 'javascript:alert(1)'],
      ['/seoul/hourly', '/seoul/hourly'],
      ['weather.example/\u202ebackwards', 'weather.example/backwards'],
      [long, long.slice(0, 200) + '…'],
    ]) {
      await browser.run(`clock ??= pageNow(); clock += 5000; ${warning}.hidden = true; answers = {}; true`)
      await askLink('bad', url)
      assert.equal(await answerTo('bad'), '{"isError":true}', url)
      assert.equal(await browser.run(box), null)
      assert.equal(await browser.run(`!${warning}.hidden && ${warning}.querySelector('span').textContent`), lead + shown)
      assert.equal(await browser.run(`${warning}.getAttribute('aria-live')`), 'polite')
    }
    assert.equal(await browser.run(`${warning}.querySelector('button').title`), 'Close')
    /* Another one right after it is shown and not read out. */
    await browser.run(`clock += 4999; answers = {}; true`)
    await askLink('bad', 'http://weather.example/again')
    await answerTo('bad')
    assert.equal(await browser.run(`${warning}.querySelector('span').textContent`), lead + 'http://weather.example/again')
    assert.equal(await browser.run(`${warning}.getAttribute('aria-live')`), 'off')
    /* All of its words in the warning color, in light and dark: on a page that goes by the computer, as the inspector goes by its page. */
    await browser.run(`document.documentElement.style.colorScheme = 'light dark'; true`)
    for (const [scheme, warn] of [
      ['light', 'rgb(161, 92, 0)'],
      ['dark', 'rgb(240, 179, 90)'],
    ]) {
      await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] })
      await browser.until(`document.querySelector('.mcpi').dataset.mcpiTheme === '${scheme}'`)
      assert.deepEqual(
        await browser.run(`[${warning}, ${warning}.querySelector('.mcpi-app-said-who')].map((part) => getComputedStyle(part).color)`),
        [warn, warn],
        scheme,
      )
    }
    await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] })
    await browser.run(`document.documentElement.style.colorScheme = ''; true`)
    await browser.until(`document.querySelector('.mcpi').dataset.mcpiTheme === 'light'`)
    /* These do not count as declined: the next good one is asked. A request with no address at all is an error. */
    await askLink('none', '')
    assert.match(await answerTo('none'), /-32602.*The link has no address/)
    await askLink('number', 7)
    assert.match(await answerTo('number'), /-32602/)
    await browser.run('answers = {}; true')
    await askLink('good', 'http://127.0.0.1:8080/here')
    await browser.until(box)
    assert.equal(await browser.run(boxText('.mcpi-ask-url b')), '127.0.0.1:8080', 'http on this computer')
    await decline()
    /* A name before @, and letters from outside a to z: both said in the box. */
    await askLink('odd', 'https://weather.example@аpple.example/login')
    await browser.until(`${box}?.querySelector('.mcpi-ask-named')`)
    assert.equal(await browser.run(boxText('.mcpi-ask-url b')), 'xn--pple-43d.example')
    assert.equal(await browser.run(boxText('.mcpi-ask-named')), 'The part before @ is not the site. This opens xn--pple-43d.example.')
    assert.equal(
      await browser.run(boxText('.mcpi-ask-punycode')),
      "The part with xn-- stands for letters from outside a to z. They can look like another site's name.",
    )
    await decline()
  })

  /* The links a screen asked for, as Debug has them, the oldest first: what became of each, and the reason its row gives once it is open. */
  const linkRows = async (): Promise<[string, string][]> => {
    await browser.run(`document.querySelector('.mcpi-tab:last-child').click(); document.querySelector('.mcpi-dbg-pill[data-filter=app]').click(); true`)
    const rows = `[...document.querySelectorAll('.mcpi-dbg-row')].filter((row) => row.querySelector('code').textContent.includes('ui/open-link')).reverse()`
    await browser.run(`for (const row of ${rows}) if (!row.open) row.querySelector('summary').click(); true`)
    await browser.until(`${rows}.every((row) => row.querySelector('.mcpi-dbg-part'))`)
    return browser.run(
      `${rows}.map((row) => [row.querySelector('code').nextElementSibling.textContent, row.querySelector('.mcpi-dbg-hint')?.textContent.trim()])`,
    )
  }

  await suite.test('Debug says why a link was refused, and the log too, in English and in Korean', async () => {
    for (const [lang, refused, whys] of [
      [
        'en',
        'refused',
        {
          asking: 'Refused without asking: another link was waiting for your answer.',
          declined: 'You declined this link.',
          blocked: 'Blocked without asking: only an https address, or http on this computer, can be opened.',
          stopped: 'Refused without asking: you declined 3 in a row. Open the screen again to be asked again.',
          gone: 'Refused without an answer: the screen was closed, left or started over, or its connection ended.',
        },
      ],
      [
        'ko',
        '거절',
        {
          asking: '묻지 않고 거절했어요. 다른 링크가 답을 기다리고 있었어요.',
          declined: '이 링크를 거절했어요.',
          blocked: '묻지 않고 막았어요. https 주소와 이 컴퓨터의 http 주소만 열 수 있어요.',
          stopped: '묻지 않고 거절했어요. 거절이 3번 이어졌어요. 화면을 다시 열면 풀려요.',
          gone: '답하기 전에 화면이 닫혔거나 바뀌었거나, 연결이 끊겨서 거절로 답했어요.',
        },
      ],
    ] as const) {
      await openDriven({ lang })
      const refusedLink = async (tag: string, url = link) => {
        await askLink(tag, url)
        assert.equal(await answerTo(tag), '{"isError":true}', 'the screen is not told why')
      }
      const declineOne = async (tag: string) => {
        if (tag !== 'first') await askLink(tag)
        await browser.until(box)
        await browser.run(`${box}.querySelector('.mcpi-actions button').click(); true`)
        await answerTo(tag)
      }
      await askLink('first')
      await browser.until(box)
      await refusedLink('second')
      await declineOne('first')
      await refusedLink('http', 'http://weather.example/')
      await declineOne('two')
      await declineOne('three')
      await refusedLink('four')
      await browser.run(`${app}.querySelector('.mcpi-app-bar button').click(); true`)
      await browser.until(`started === 2`)
      await askLink('last')
      await browser.until(box)
      await browser.run(`${app}.querySelectorAll('.mcpi-app-bar button')[1].click(); true`)
      await answerTo('last')
      const reasons = ['declined', 'asking', 'blocked', 'declined', 'declined', 'stopped', 'gone'] as const
      assert.deepEqual(
        await linkRows(),
        reasons.map((why) => [refused, whys[why]]),
      )
      const log: string = await browser.run(
        `document.querySelector('.mcpi-dbg-pill[data-mode=log]').click(); document.querySelector('.mcpi-dbg-log').textContent`,
      )
      assert.deepEqual(
        [...log.matchAll(/ui\/open-link #\S+ {2}refused \((\w+)\)$/gm)].map((found) => found[1]),
        reasons,
      )
    }
    /* A page can put one of them in its own words. The others stay. */
    await openDriven({ debugUi: { why: { declined: 'No thanks.' } } })
    await askLink('one')
    await browser.until(box)
    await decline()
    await askLink('two', 'http://weather.example/')
    await answerTo('two')
    assert.deepEqual(await linkRows(), [
      ['refused', 'No thanks.'],
      ['refused', 'Blocked without asking: only an https address, or http on this computer, can be opened.'],
    ])
  })

  await suite.test('the question goes with its screen, pane, page and connection, and is answered as refused', async () => {
    const question = async (tag: string) => {
      await askLink(tag)
      await browser.until(box)
    }
    for (const [how, press] of [
      ['closed', `${app}.querySelectorAll('.mcpi-app-bar button')[1].click()`],
      ['opened again', `${app}.querySelectorAll('.mcpi-app-bar button')[0].click()`],
      ['another run', `$t.run()`],
      ['another tool', `$t.pick('model_only')`],
      ['another tab', `$t.tab('Prompts') ? $t.tab('Prompts').click() : $t.tab('Resources').click()`],
      ['reconnected', `$t.button('Reconnect').click()`],
    ]) {
      await openDriven()
      await question(how)
      await browser.run(`window.$slot = ${app}.querySelector('.mcpi-app-ask'); window.$holder = ${frame}.parentElement; ${press}; true`)
      await browser.until(`!$slot.firstChild`)
      assert.equal(await browser.run(`$holder.inert`), false, how)
      await browser.until(`$t.status() === 'Connected'`)
      assert.deepEqual(await linkRows(), [['refused', 'Refused without an answer: the screen was closed, left or started over, or its connection ended.']], how)
      /* A screen that was asked to finish heard the answer first. */
      if (how === 'closed' || how === 'opened again') assert.equal(await answerTo(how), '{"isError":true}')
    }
    /* Back on the tool, the screen can ask again. */
    await openDriven()
    await question('before')
    await browser.run(`$t.pick('model_only'); true`)
    await answerTo('before')
    /* While its pane is away a screen asks nothing. */
    await browser.run(
      `window.$frame = document.querySelector('.mcpi-parked iframe'); $frame.contentWindow.postMessage({ jsonrpc: '2.0', method: 'test/ask', params: { tag: 'away', method: 'ui/open-link', params: { url: '${link}' } } }, '*'); true`,
    )
    assert.equal(await answerTo('away'), '{"isError":true}')
    await browser.run(`$t.pick('driven_screen'); true`)
    await question('after')
    /* Off the page with a question open: nothing is left, and nothing throws. */
    await browser.run(`inst.destroy(); true`)
    await pause(200)
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-ask').length`), 0)
  })

  await suite.test('a screen that starts over where the browser cannot keep a moved frame: what the one before asked is not answered to it', async () => {
    await openDriven({}, 'delete Element.prototype.moveBefore')
    /* Both screens number their requests from 1, so an answer to the first one's tool would pass for an answer to the second one's link. */
    await browser.run(`drive('slow', 'tools/call', { name: 'slow', arguments: { steps: 50 } })`)
    await askLink('kept')
    await browser.until(box)
    await browser.run(`$t.pick('model_only'); $t.pick('driven_screen'); true`)
    await browser.until(`started === 2`)
    assert.equal(await browser.run(box), null)
    await askLink('next')
    await browser.until(box)
    await pause(2500)
    assert.deepEqual(await browser.run(`Object.keys(answers)`), [])
    await decline()
    assert.equal(await answerTo('next'), '{"isError":true}')
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('in Korean at 360px: the words of the box and the lines, and nothing wider than the page', async () => {
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
    await openDriven({ lang: 'ko' })
    const fits = `[...${app}.querySelectorAll('.mcpi-ask, .mcpi-ask *, .mcpi-app-said:not([hidden]), .mcpi-app-said:not([hidden]) *')].every((part) => part.getBoundingClientRect().right <= ${app}.getBoundingClientRect().right && part.getBoundingClientRect().left >= ${app}.getBoundingClientRect().left)`
    await askLink('ko', 'https://weather.example@аpple.example/' + 'b'.repeat(3000))
    await browser.until(box)
    assert.equal(await browser.run(boxText('.mcpi-label')), '화면의 요청')
    assert.equal(await browser.run(boxText('.mcpi-ask-msg')), '이 화면이 링크를 열려고 해요.')
    assert.equal(await browser.run(boxText('.mcpi-ask-note')), '열기를 누르면 새 탭에서 열려요.')
    assert.equal(await browser.run(boxText('.mcpi-ask-punycode')), 'xn-- 부분은 영문이 아닌 글자를 바꿔 적은 거예요. 다른 사이트 이름과 비슷해 보일 수 있어요.')
    assert.deepEqual(await browser.run(`[...${box}.querySelectorAll('.mcpi-actions > *')].map((part) => part.textContent)`), ['열기', '거절'])
    assert.equal(await browser.run(fits), true)
    assert.equal(await browser.run(`${box}.offsetHeight < 560`), true, 'a long address scrolls in its block')
    assert.equal(await browser.run(`${box}.querySelector('.mcpi-ask-url').scrollTop`), 0, 'from its start, where the host is in sight there')
    for (const tag of ['a', 'b', 'c']) {
      if (tag !== 'a') await askLink(tag)
      await browser.until(box)
      await browser.run(`$t.button('거절', ${box}).click(); true`)
    }
    const lineText = `!${warning}.hidden && ${warning}.querySelector('span').textContent`
    await browser.until(lineText)
    assert.equal(await browser.run(lineText), '이 화면이 여는 링크는 더 묻지 않고 막아요. 거절이 3번 이어졌어요. 화면을 다시 열면 풀려요.')
    assert.equal(await browser.run(fits), true)
    await browser.run(`${app}.querySelector('.mcpi-app-bar button').click(); true`)
    await browser.until(`started === 2`)
    await askLink('http', 'http://weather.example/' + 'c'.repeat(500))
    await answerTo('http')
    assert.match(await browser.run(lineText), /^화면이 열려던 링크를 막았어요\. https 주소만 열 수 있어요: http:\/\/weather\.example\/c+…$/)
    assert.equal(await browser.run(fits), true)
    /* A name before the @ that fills the block by itself: the block starts at the host. The rest of the address is still in it. */
    const named = 'https://' + 'a'.repeat(1200) + '@evil.example/' + 'b'.repeat(3000)
    const hostInSight = `(() => { const [block, host] = ['.mcpi-ask-url', '.mcpi-ask-url b'].map((part) => ${box}.querySelector(part).getBoundingClientRect()); return host.top >= block.top && host.bottom <= block.bottom })()`
    await askLink('named', named)
    await browser.until(box)
    assert.equal(await browser.run(boxText('.mcpi-ask-url')), named)
    assert.equal(await browser.run(hostInSight), true)
    assert.equal(await browser.run(`${box}.querySelector('.mcpi-ask-url').scrollTop > 0`), true)
    await browser.run(`${box}.querySelector('.mcpi-actions button').click(); true`)
    await browser.run(`inst.destroy(); true`)
    await browser.send('Emulation.clearDeviceMetricsOverride')
  })

  const toolLine = `[...${app}.querySelectorAll('.mcpi-app-said')].at(-1)`
  const toolText = `!${toolLine}.hidden && ${toolLine}.querySelector('span').textContent`
  const callTool = async (tag: string, name: unknown, args: Record<string, unknown> = {}) => {
    await browser.run(`answers = {}; drive('${tag}', 'tools/call', ${JSON.stringify({ name, arguments: args })})`)
    return answerTo(tag) as Promise<string>
  }

  await suite.test('the tools a screen runs: no question, and one line under the frame with their names and how many times', async () => {
    await openDriven()
    assert.equal(await browser.run(`${toolLine}.hidden`), true, 'nothing before the first one')
    assert.match(await callTool('one', 'app_only'), /from the server/)
    assert.equal(await browser.run(toolText), 'Tools the screen ran: app_only')
    assert.equal(await browser.run(box), null)
    assert.equal(await browser.run(`${toolLine}.getBoundingClientRect().top >= ${frame}.getBoundingClientRect().bottom`), true)
    for (let i = 0; i < 2; i++) await callTool('again ' + i, 'app_only')
    assert.equal(await browser.run(`${toolLine}.getAttribute('aria-live')`), 'off', 'a count that goes up is not read out')
    await callTool('echo', 'echo', { text: 'hi' })
    assert.equal(await browser.run(toolText), 'Tools the screen ran: app_only ×3, echo')
    assert.equal(await browser.run(`${toolLine}.getAttribute('aria-live')`), 'polite')
    /* Closed by its X until the next call. */
    assert.equal(await browser.run(`${toolLine}.querySelector('button').title`), 'Close')
    await browser.run(`${toolLine}.querySelector('button').click(); true`)
    assert.equal(await browser.run(toolText), false)
    /* One that fails on the server ran too. */
    await callTool('bad arguments', 'echo', { text: 7 })
    assert.equal(await browser.run(toolText), 'Tools the screen ran: app_only ×3, echo ×2')
    await browser.run(`${app}.querySelector('.mcpi-app-bar button').click(); true`)
    await browser.until(`started === 2`)
    assert.equal(await browser.run(toolText), false, 'a screen opened again starts its own line')
  })

  await suite.test('a tool the server does not list, or lists for the model only, is refused before anything is sent', async () => {
    const sent = async () => {
      await browser.run(`$t.tab('Debug').click(); document.querySelector('.mcpi-dbg-pill[data-filter=all]').click(); true`)
      const rows: string[] = await browser.run(`[...document.querySelectorAll('.mcpi-dbg-row summary code')].map((code) => code.textContent)`)
      await browser.run(`$t.tab('Tools').click(); true`)
      return rows.filter((row) => row.startsWith('POST') && row.includes('tools/call')).length
    }
    const before = await sent()
    for (const [name, reason] of [
      ['not_there', 'The server lists no tool named not_there.'],
      ['app_only ', 'The server lists no tool named app_only .'],
      ['a'.repeat(500), 'The server lists no tool named ' + 'a'.repeat(60) + '…'],
      ['model_only', 'The tool model_only cannot be called from a screen: its visibility is model.'],
      [undefined, 'The server lists no tool named undefined.'],
      [['app_only'], 'The server lists no tool named app_only.'],
    ] as const) {
      const answer = JSON.parse(await callTool('refused', name))
      assert.equal(answer.code, -32602, String(name))
      assert.ok(answer.message.startsWith(reason), answer.message)
    }
    assert.equal(await sent(), before)
    assert.equal(await browser.run(toolText), false, 'none of them ran')
  })

  await suite.test('the list counts as it is when the screen calls: a tool the server adds can be run, on a server that is not the open one too', async () => {
    const servers = [
      { key: 'app', name: 'Screens', url: mcp.base + '/app-mcp' },
      { key: 'other', name: 'Other', url: mcp.base + '/mcp' },
    ]
    const openCard = (key: string) => browser.run(`document.querySelector('.mcpi-server[data-key=${key}]').click(); true`)
    for (const away of [false, true]) {
      await openDriven({ servers })
      const count = await browser.run(`$t.count('Tools')`)
      await browser.run(
        `window.$screen = ${frame}; window.drive = (tag, method, params) => { $screen.contentWindow.postMessage({ jsonrpc: '2.0', method: 'test/ask', params: { tag, method, params } }, '*'); return true }; true`,
      )
      if (away) {
        await openCard('other')
        await browser.until(`$t.status() === 'Connected' && $t.count('Tools') < ${count}`)
      }
      assert.match(await callTool('too early', 'added'), /-32602/)
      assert.match(await callTool('add', 'add_tool'), /added/)
      for (const deadline = Date.now() + 8000; Date.now() < deadline && !(await callTool('added', 'added')).includes('"hi"');) await pause(50)
      assert.match(await callTool('added', 'added'), /"hi"/, away ? 'another server open' : 'its own server open')
      if (away) {
        await openCard('app')
        await browser.until(app)
        assert.match(await browser.run(toolText), /^Tools the screen ran: add_tool, added/)
      }
    }
  })

  await suite.test('the tools line in Korean at 360px, with more tools than it names', async () => {
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
    await openDriven({ lang: 'ko' })
    for (const [i, name] of ['app_only', 'echo', 'app_only', 'wipe', 'slow', 'add_tool', 'show_screen'].entries()) await callTool('ko ' + i, name)
    assert.equal(await browser.run(toolText), '화면이 실행한 도구: …, app_only ×2, wipe, slow, add_tool, show_screen')
    assert.equal(await browser.run(`${toolLine}.scrollWidth <= ${toolLine}.clientWidth && ${toolLine}.getBoundingClientRect().right <= innerWidth`), true)
    await browser.run(`inst.destroy(); true`)
    await browser.send('Emulation.clearDeviceMetricsOverride')
  })

  await suite.test('a screen its server wants on an origin of its own: one line says this page has none for it, in English and in Korean', async () => {
    const hint = `${app}.querySelector('.mcpi-app-origin')`
    await openDriven()
    assert.equal(await browser.run(`${hint}.hidden`), true, 'not for a screen that asks for none')
    let screens = 1
    for (const [tool, says] of [
      ['domain_screen', true],
      ['empty_domain_screen', false],
      ['odd_domain_screen', false],
    ] as const) {
      await browser.run(`$t.pick('${tool}'); $t.run(); true`)
      await browser.until(`started === ${++screens}`)
      assert.equal(await browser.run(`!${hint}.hidden`), says, tool)
    }
    await browser.run(`$t.pick('domain_screen'); true`)
    assert.equal(
      await browser.run(`${hint}.textContent`),
      'This screen asks for an origin of its own. This page runs screens with none, so parts that need it, such as its API calls, may not work.',
    )
    assert.equal(await browser.run(`${hint}.getBoundingClientRect().top >= ${frame}.getBoundingClientRect().bottom`), true)
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-pane [src*="claudemcpcontent"], .mcpi-pane [href*="claudemcpcontent"]').length`), 0)
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
    await openDriven({ lang: 'ko' })
    await browser.run(`$t.pick('domain_screen'); $t.run(); true`)
    await browser.until(`started === 2`)
    assert.equal(
      await browser.run(`${hint}.textContent`),
      '이 화면은 전용 origin을 원해요. 이 페이지는 화면을 origin 없이 열어서, API 요청처럼 origin이 필요한 부분은 안 될 수 있어요.',
    )
    assert.equal(
      await browser.run(`!${hint}.hidden && ${hint}.scrollWidth <= ${hint}.clientWidth && ${hint}.getBoundingClientRect().right <= innerWidth`),
      true,
    )
    await browser.run(`inst.destroy(); true`)
    await browser.send('Emulation.clearDeviceMetricsOverride')
  })

  await suite.test('the browser itself: a click on Open and a middle click each open the page in a tab of its own', async () => {
    await openDriven()
    await browser.run(`window.letOpen = true; true`)
    const tabs = async () =>
      (await browser.send('Target.getTargets')).targetInfos.filter(
        (target: { type: string; url: string }) => target.type === 'page' && target.url.includes('/opened.html'),
      )
    for (const button of ['left', 'middle']) {
      linksOpened.length = 0
      await askLink(button, origin + '/opened.html?' + button)
      await browser.until(box)
      await settle()
      await mouse(opener, button)
      assert.equal(await answerTo(button), '{}')
      for (const deadline = Date.now() + 8000; Date.now() < deadline && !linksOpened.length;) await pause(50)
      assert.deepEqual(linksOpened, [{ path: '/opened.html?' + button, from: undefined }])
      const opened = await tabs()
      assert.equal(opened.length, 1, button)
      for (const { targetId } of opened) await browser.send('Target.closeTarget', { targetId })
    }
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

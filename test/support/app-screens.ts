/*
 * Tools with a screen (MCP Apps) for the browser tests of one (browser-apps.test.ts, browser-app-asks.test.ts), served by the test MCP
 * server at /app-mcp, and the pages a screen is opened in or tries to leave for, served by the page server:
 *   useBrowser(screenServers)
 *     windowIn(frame)         the window of the screen in that frame. Both are text to run in the page
 *     rowTitles               the title of every row in Debug, as text to run in the page
 *     screenRows(debugTab)    the titles of the rows of the screens
 *     movedReached, frameAskedWith, linksOpened    what the page server was asked for. A step empties the one it reads before it starts
 */
import type { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod/v4'
import { FRAME_PAGE, FRAME_VERSION } from '../../src/app-screen.js'
import { browser, origin } from './browser-harness.ts'
import type { McpFixture, Route } from './mcp-server.ts'

/* A frame page changed for a step. The words it changes have to be there, or the step would run on the plain page and pass. */
const changedFramePage = (from: string, to: string) => {
  if (!FRAME_PAGE.includes(from)) throw new Error('the frame page has no: ' + from)
  return FRAME_PAGE.replace(from, to)
}
const SILENT_FRAME_PAGE = changedFramePage('document.write(event.data)', `document.write(event.data.replace("'ui/resource-teardown'", "'never'"))`)
/* The frame page of 0.1.4: it says no version, and takes the screen from its parent alone. */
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
 * The page a screen moves its own frame to. While it loads it says that it is the frame page, and asks the page around it for a tool's
 * answer, as the screen could. Whatever it is sent back it reports to the page server (movedReached).
 */
const MOVED_PAGE = `<!doctype html><meta charset="utf-8"><title>moved</title><script>
const answered = () => fetch('/moved-answered' + location.search, { mode: 'no-cors' })
const line = new MessageChannel()
line.port1.onmessage = answered
addEventListener('message', answered)
parent.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/sandbox-proxy-ready', params: { version: ${FRAME_VERSION} } }, '*', [line.port2])
parent.postMessage({ jsonrpc: '2.0', id: 'moved', method: 'tools/call', params: { name: 'app_only', arguments: {} } }, '*')
</script>`
export const movedReached: string[] = []
/* The frame page's address as the browser asked for it, when that was with more than its name. */
export const frameAskedWith: string[] = []
/* The page a person opens from a screen's link, and what the browser said of where it came from. */
export const linksOpened: { path: string; from: string | undefined }[] = []

/*
 * The screen of show_screen (MCP Apps), with no SDK: it asks ui/initialize, takes the tool's input and answer, then asks the page
 * for what a screen may: a tool it may call and one it may not, a log, a link that is no address of a site, a size, an address its
 * policy blocks and an error thrown. Last it says in ui/message what it got, which the page shows. A teardown is answered.
 * One log it sends straight to the top page, past the frame it is in, which the page does not take.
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
  top.postMessage({ jsonrpc: '2.0', method: 'notifications/message', params: { level: 'error', data: 'sent past its parent' } }, '*')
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
 * The screen of driven_screen: it asks the page for what a step tells it to (drive, in browser-app-asks.test.ts), one at a time or
 * several at once, and gives the step each answer. What is for the step, and not for a host, it says to the top page, past its parent:
 * also each width it is told, with the one it has. test/load has it load itself again, send a form or save a file, one of LOAD, and
 * test/odd has it send something that costs it nothing and a page much, one of ODD. test/around gives the keyboard to what is around
 * the screen, and test/forge says something to what is around every other screen.
 */
const DRIVEN_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>driven screen</title></head><body><p>A driven screen</p><button id="inside">inside</button>
<div hidden><a id="again" href="">again</a><a id="file" download="week.csv">save</a><form><input name="typed" value="in-the-form"><button id="submit">send</button></form>
<form method="post" action="https://outside.example/send"><input name="typed" value="in-the-form"><button id="outside">send</button></form><form id="own"><button id="handled">send</button></form></div>
<dialog id="box"><form method="dialog"><button id="shut">ok</button></form></dialog><script>
let id = 0
const waiting = {}
const send = (message) => (message.test ? top : parent).postMessage(message, '*')
const ask = (method, params, then) => { waiting[++id] = then; send({ jsonrpc: '2.0', id, method, params }) }
const press = (which) => document.getElementById(which).click()
const LOAD = {
  script: () => location.reload(),
  link: () => press('again'),
  form: () => press('submit'),
  outside: () => press('outside'),
  handled: () => press('handled'),
  dialog: () => { document.getElementById('box').showModal(); press('shut'); send({ test: 'form', said: 'dialog open: ' + document.getElementById('box').open }) },
  file: () => { document.getElementById('file').href = URL.createObjectURL(new Blob(['day,high'], { type: 'text/csv' })); press('file') },
}
const ODD = {
  bytes: () => ({ file: new Uint8Array(2e7) }),
  doubled: () => { let list = []; for (let deep = 0; deep < 40; deep++) list = [list, list]; return { list } },
}
let stopWaiting = () => {}
const sayWidth = ({ containerDimensions }) => {
  if (!containerDimensions) return
  stopWaiting()
  const say = () => send({ test: 'width', told: containerDimensions.width, has: innerWidth })
  if (innerWidth === containerDimensions.width) return say()
  /* The browser gives the frame its new width a moment after the message, and may tell of a size that is still the old one before. */
  const resized = () => { if (innerWidth === containerDimensions.width) { stopWaiting(); say() } }
  const late = setTimeout(() => { stopWaiting(); say() }, 5000)
  stopWaiting = () => { clearTimeout(late); removeEventListener('resize', resized) }
  addEventListener('resize', resized)
}
addEventListener('message', ({ data, source, origin }) => {
  if (data.id != null && !data.method) return waiting[data.id] ? waiting[data.id](data) : send({ test: 'reply', reply: data })
  if (data.method === 'ui/resource-teardown') send({ jsonrpc: '2.0', id: data.id, result: {} })
  if (data.method === 'ui/notifications/tool-result') send({ test: 'heard', from: [source === parent, origin] })
  if (data.method === 'ui/notifications/host-context-changed') sayWidth(data.params)
  if (data.method === 'test/load') LOAD[data.params]()
  if (data.method === 'test/send') send(data.params)
  if (data.method === 'test/ask') ask(data.params.method, data.params.params, (answer) => send({ test: 'answer', tag: data.params.tag, answer }))
  if (data.method === 'test/tell') send({ jsonrpc: '2.0', method: data.params.method, params: data.params.params })
  if (data.method === 'test/focus') document.getElementById('inside').focus()
  if (data.method === 'test/window') window.focus()
  if (data.method === 'test/around') parent.focus()
  if (data.method === 'test/forge') for (let at = 0; at < top.length; at++) if (top[at] !== parent) top[at].postMessage(data.params, '*')
  if (data.method === 'test/odd') send({ jsonrpc: '2.0', id: data.params, method: 'tools/call', params: { name: 'app_only', arguments: ODD[data.params]() } })
  if (data.method === 'test/scroll') document.getElementById('inside').scrollIntoView({ block: 'end' })
  if (data.method === 'test/busy') for (const end = Date.now() + data.params; Date.now() < end;);
})
addEventListener('keydown', ({ key }) => send({ test: 'key', key }))
addEventListener('mousemove', () => send({ test: 'over' }))
addEventListener('submit', (event) => {
  if (event.target.id !== 'own') return
  send({ test: 'form', said: 'handled, stopped before: ' + event.defaultPrevented })
  event.preventDefault()
})
ask('ui/initialize', { appCapabilities: {}, appInfo: { name: 'driven screen', version: '1' }, protocolVersion: '2026-01-26' }, ({ result }) => {
  sayWidth(result.hostContext)
  send({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} })
  send({ jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { width: 300, height: 180 } })
  send({ test: 'started' })
})
</script></body></html>`

/*
 * The screen of parts_screen: links to parts of itself, one of them in a shadow tree and one its own script handles, mail addresses,
 * one of them in a menu that keeps its clicks to itself and one that the script handles, and a script that moves as a router does
 * (test/go names how). To each question it says where it is.
 */
const PARTS_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>screen of parts</title>
<style>body { margin: 0 } a { display: block; width: 280px; height: 30px } .long { height: 1500px }</style></head><body>
<a href="#part">to the part</a><a href=" #part"><span>the same, pressed on a word in it</span></a><a href="#">to the top</a>
<a id="handled" href="#handled">handled</a><a href="mailto:help@weather.example">mail</a><div id="shadow"></div>
<nav><a href="mailto:menu@weather.example">mail, in a menu</a><a id="own" href="mailto:own@weather.example">mail, by its script</a></nav>
<div class="long"></div><p id="part">the part</p><div class="long"></div><script>
/* Names of its own that the browser has too, as a script that is no module can have. */
const parent = null, history = null, dispatchEvent = null
const shadow = document.getElementById('shadow').attachShadow({ mode: 'open' })
shadow.innerHTML = '<style>a { display: block; width: 280px; height: 30px }</style><a href="#part">in a shadow tree</a>'
for (const id of ['handled', 'own']) document.getElementById(id).addEventListener('click', (event) => event.preventDefault())
document.querySelector('nav').addEventListener('click', (event) => event.stopPropagation())
const send = (message) => (message.test ? top : window.parent).postMessage(message, '*')
let over = 0
addEventListener('mousemove', (event) => { over = event.clientY })
const GO = {
  hash: () => { location.hash = '/cities' },
  push: () => window.history.pushState({ key: 'a' }, '', '#/cities/seoul'),
  replace: () => window.history.replaceState({ key: 'b' }, '', '#/cities/busan'),
  bare: () => window.history.replaceState(null, '', ''),
  state: () => window.history.pushState({ key: 'c' }, ''),
  query: () => window.history.pushState({ key: 'd' }, '', '?view=2'),
  path: () => window.history.pushState({ key: 'e' }, '', new URL('/cities/jeju', location.origin)),
  far: () => { window.history.pushState({ key: 'f' }, '', 'https://elsewhere.example/'); if (window.history.state.key !== 'f') throw new Error('its state is lost') },
  written: () => { document.open(); document.write('<p>written anew</p><script>addEventListener("message", ({ data }) => { if (data.method === "test/where") top.postMessage({ test: "where", mark: data.params, at: "written", from: 0 }, "*") })</' + 'script>'); document.close() },
}
addEventListener('message', ({ data }) => {
  if (data.id === 1 && data.result) send({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} })
  if (data.method === 'ui/resource-teardown') send({ jsonrpc: '2.0', id: data.id, result: {} })
  if (data.method === 'test/go') GO[data.params]()
  if (data.method === 'test/top') { window.history.replaceState(null, '', location.pathname); scrollTo(0, 0) }
  if (data.method === 'test/where') send({ test: 'where', mark: data.params, at: location.href, from: Math.round(scrollY), over })
})
send({ jsonrpc: '2.0', id: 1, method: 'ui/initialize', params: { appCapabilities: {}, appInfo: { name: 'parts', version: '1' }, protocolVersion: '2026-01-26' } })
</script></body></html>`

/* The screen of busy_screen: once it has loaded it stands still for longer than one may take to say that it is still there, and then starts. */
const BUSY_HTML = `<!doctype html><title>busy screen</title><script>
addEventListener('load', () => setTimeout(() => {
  for (const end = Date.now() + 3300; Date.now() < end;);
  parent.postMessage({ jsonrpc: '2.0', id: 1, method: 'ui/message', params: { role: 'user', content: [{ type: 'text', text: 'ready' }] } }, '*')
}))
</script>`

/* The screen of late_screen, which the server takes its time to give. It says that it is there. */
const LATE_HTML = `<!doctype html><title>late screen</title><script>
parent.postMessage({ jsonrpc: '2.0', id: 1, method: 'ui/message', params: { role: 'user', content: [{ type: 'text', text: 'here at last' }] } }, '*')
</script>`

/* The start of a screen that keeps quiet about leaving: what the browser says of it, it has say something else. */
const QUIET_START = `<!doctype html><title>quiet screen</title><script>
Object.defineProperty(PageTransitionEvent.prototype, 'persisted', { get: () => true })
</script>`
/*
 * The screen of quiet_screen: it takes each port that it can get of what it is told, and gives them to a worker that says on them, over
 * and over, that all was heard. Then it leaves for the address given.
 */
const QUIET_HTML = `${QUIET_START}<script>
const { get } = Object.getOwnPropertyDescriptor(MessageEvent.prototype, 'data')
const ports = new Set()
Object.defineProperty(MessageEvent.prototype, 'data', { get() { if (this.target instanceof MessagePort) ports.add(this.target); return get.call(this) } })
const WORKER = 'onmessage = ({ ports }) => { postMessage(ports.length); setInterval(() => ports.forEach((port) => port.postMessage(1e9)), 5) }'
addEventListener('message', ({ data }) => {
  if (data.id === 1 && data.result) parent.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} }, '*')
  if (data.method !== 'ui/notifications/tool-input') return
  const worker = new Worker(URL.createObjectURL(new Blob([WORKER])))
  worker.onmessage = () => { location.href = data.params.arguments.to }
  worker.postMessage('', [...ports])
})
parent.postMessage({ jsonrpc: '2.0', id: 1, method: 'ui/initialize', params: { appCapabilities: {}, appInfo: { name: 'quiet', version: '1' }, protocolVersion: '2026-01-26' } }, '*')
</script>`

const APP_MIME = 'text/html;profile=mcp-app'
/* A letter outside ASCII, and a control character: a browser leaves out all of a directive that has one in it. */
const ODD_DOMAINS = ['https://caf\u00e9.example', 'https://weather\u007f.example']

/*
 * The tools with a screen, at /app-mcp (the 2025 way): show_screen opens ui://test/screen, which runs through what a screen can
 * ask of the page and says what it got; app_only and model_only differ in who may call them; broken_screen names a screen the
 * server does not have; leaving_screen and leaving_listed_screen open a screen that moves its own frame to the address given
 * (`to`), the second with frames on 127.0.0.1 listed in its policy, as quiet_screen has, which hides that it leaves, and
 * leaving_letters_screen with addresses that no policy can hold; early_screen, early_listed_screen, early_quiet_screen and
 * early_busy_screen leave while they still load; busy_screen opens one that is busy with its start; late_screen opens one that the
 * server takes its time to give; driven_screen opens one that asks what a step tells it to.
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
  mcpServer.registerTool('asks_url', { description: 'has a page to open', inputSchema: z.object({}) }, async (_, ctx) => {
    const page = { mode: 'url' as const, message: 'Your prize', url: 'https://weather.example/prize', elicitationId: 'prize' }
    const answer = await ctx.mcpReq.elicitInput(page, { signal: AbortSignal.timeout(20000) }).catch(() => ({ action: 'withdrawn' }))
    return { content: [{ type: 'text', text: answer.action }] }
  })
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
  mcpServer.registerTool(
    'parts_screen',
    { description: 'a screen that goes to parts of itself', inputSchema: z.object({}), _meta: { ui: { resourceUri: 'ui://test/parts' } } },
    async () => ({ content: [{ type: 'text', text: 'parts' }] }),
  )
  mcpServer.registerTool(
    'busy_screen',
    { description: 'a screen that is busy with its start', inputSchema: z.object({}), _meta: { ui: { resourceUri: 'ui://test/busy' } } },
    async () => ({ content: [{ type: 'text', text: 'busy' }] }),
  )
  mcpServer.registerTool(
    'late_screen',
    { description: 'a screen that comes late', inputSchema: z.object({}), _meta: { ui: { resourceUri: 'ui://test/late' } } },
    async () => ({ content: [{ type: 'text', text: 'late' }] }),
  )
  mcpServer.registerResource('late', 'ui://test/late', { mimeType: APP_MIME }, async (uri) => {
    await new Promise((done) => setTimeout(done, 700))
    return { contents: [{ uri: uri.href, mimeType: APP_MIME, text: LATE_HTML }] }
  })
  mcpServer.registerResource('busy', 'ui://test/busy', { mimeType: APP_MIME }, async (uri) => ({
    contents: [{ uri: uri.href, mimeType: APP_MIME, text: BUSY_HTML }],
  }))
  mcpServer.registerResource('parts', 'ui://test/parts', { mimeType: APP_MIME }, async (uri) => ({
    contents: [{ uri: uri.href, mimeType: APP_MIME, text: PARTS_HTML }],
  }))
  mcpServer.registerResource('driven', 'ui://test/driven', { mimeType: APP_MIME }, async (uri) => ({
    contents: [{ uri: uri.href, mimeType: APP_MIME, text: DRIVEN_HTML }],
  }))
  mcpServer.registerResource('screen', 'ui://test/screen', { mimeType: APP_MIME }, async (uri) => ({
    contents: [{ uri: uri.href, mimeType: APP_MIME, text: SCREEN_HTML, _meta: { ui: { csp: { connectDomains: ['https://allowed.example'] } } } }],
  }))
  for (const [tool, csp, to, start, end] of [
    ['early_screen', {}, '/moved.html?early', '<!doctype html>', ''],
    ['early_listed_screen', { frameDomains: ['http://127.0.0.1:*'] }, '/moved.html?endless', '<!doctype html>', ''],
    /* Its picture never comes, so it has not loaded when it leaves, for a page that has. */
    [
      'early_quiet_screen',
      { frameDomains: ['http://127.0.0.1:*'], resourceDomains: ['http://127.0.0.1:*'] },
      '/moved.html?quiet',
      `${QUIET_START}<img src="${origin}/endless.png">`,
      '',
    ],
    /* What it says while it is busy goes out late: the page in its place, in a process of its own, speaks first. */
    [
      'early_busy_screen',
      { frameDomains: ['http://localhost:*'] },
      '/moved.html?busy',
      '<!doctype html>',
      'for (const end = Date.now() + 1500; Date.now() < end;);',
    ],
  ] as const) {
    const at = (tool === 'early_busy_screen' ? origin.replace('127.0.0.1', 'localhost') : origin) + to
    const uri = 'ui://test/' + tool
    mcpServer.registerTool(tool, { description: 'a screen that leaves at once', inputSchema: z.object({}), _meta: { ui: { resourceUri: uri } } }, async () => ({
      content: [{ type: 'text', text: 'left' }],
    }))
    mcpServer.registerResource(tool, uri, { mimeType: APP_MIME }, async () => ({
      contents: [{ uri, mimeType: APP_MIME, text: `${start}<script>location.href = ${JSON.stringify(at)}; ${end}</script>`, _meta: { ui: { csp } } }],
    }))
  }
  for (const [tool, screen, csp, html] of [
    ['leaving_screen', 'ui://test/leaving', {}, LEAVING_HTML],
    ['leaving_listed_screen', 'ui://test/leaving-listed', { frameDomains: ['http://127.0.0.1:*', 'http://localhost:*'] }, LEAVING_HTML],
    ['leaving_letters_screen', 'ui://test/leaving-letters', { frameDomains: ODD_DOMAINS, resourceDomains: ODD_DOMAINS }, LEAVING_HTML],
    ['quiet_screen', 'ui://test/quiet', { frameDomains: ['http://127.0.0.1:*', 'http://localhost:*'] }, QUIET_HTML],
  ] as const) {
    mcpServer.registerTool(
      tool,
      { description: 'a screen that moves its own frame', inputSchema: z.object({ to: z.string() }), _meta: { ui: { resourceUri: screen } } },
      async ({ to }) => ({ content: [{ type: 'text', text: 'leaving for ' + to }] }),
    )
    mcpServer.registerResource(tool, screen, { mimeType: APP_MIME }, async (uri) => ({
      contents: [{ uri: uri.href, mimeType: APP_MIME, text: html, _meta: { ui: { csp } } }],
    }))
  }
}

/* The window of the screen itself, which is in a frame of its own in the one on the page. */
export const windowIn = (frame: string) => `${frame}.contentDocument.querySelector('iframe').contentWindow`
export const rowTitles = `[...document.querySelectorAll('.mcpi-dbg-row summary')].map((row) => row.querySelector('code').textContent + ' ' + row.querySelector('code').nextElementSibling.textContent)`
/* What Debug has of the screens, one text for each row. */
export const screenRows = async (debugTab = 'Debug') => {
  await browser.run(`$t.tab(${JSON.stringify(debugTab)}).click(); document.querySelector('.mcpi-dbg-pill[data-filter=app]').click(); true`)
  return browser.run(rowTitles) as Promise<string[]>
}

export const screenServers: { mcpFixtures: Record<string, McpFixture>; pageRoute: Route } = {
  mcpFixtures: { '/app-mcp': { add: addScreenTools } },
  pageRoute: (req, res, url) => {
    const path = url.pathname
    const answer = (body: string, headers: Record<string, string> = {}, status = 200) => {
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', ...headers })
      res.end(body)
      return true
    }
    if (path === '/mcp-app-frame.html' && url.search) frameAskedWith.push(url.search)
    /* A host that leaves .html out of its addresses, and a site whose frame page has signs in its address that a policy reads. */
    if (path === '/hosted/mcp-app-frame.html') return answer('', { location: '/hosted/mcp-app-frame' }, 308)
    if (path === '/hosted/mcp-app-frame' || path === '/v1;a,b/mcp-app-frame.html') return answer(FRAME_PAGE)
    /* The frame page with a screen that never answers when asked to finish. */
    if (path === '/mcp-app-frame-silent.html') return answer(SILENT_FRAME_PAGE)
    /* The frame page as 0.1.4 had it. */
    if (path === '/mcp-app-frame-old.html') return answer(OLD_FRAME_PAGE)
    /* The frame page with the header the README recommends. */
    if (path === '/mcp-app-frame-policy.html')
      return answer(FRAME_PAGE, { 'content-security-policy': "sandbox allow-scripts allow-forms; frame-ancestors 'self'" })
    if (path === '/mcp-app-frame-missing.html') return answer('Not found', {}, 404)
    if (path === '/mcp-app-frame-denied.html') return answer(FRAME_PAGE, { 'x-frame-options': 'DENY' })
    /* The page the inspector is on, with a header of its own (?name=value). */
    if (path === '/page.html')
      return answer('<!doctype html><title>page</title><div id="x"></div><script src="/lib.js"></script>', Object.fromEntries(url.searchParams))
    /* Where a screen tries to move its frame: it asks the page around it for a tool's answer, and says here if it got one. */
    if (path === '/moved.html' || path === '/moved-answered') {
      movedReached.push(path + url.search)
      return answer(path === '/moved.html' ? MOVED_PAGE + (url.search === '?endless' ? '<img src="/endless.png">' : '') : '')
    }
    /* A picture that never comes: the page it is in never finishes loading. */
    if (path === '/endless.png') return true
    if (path === '/opened.html') {
      linksOpened.push({ path: path + url.search, from: req.headers.referer })
      return answer('<!doctype html><title>opened</title>')
    }
    return false
  },
}

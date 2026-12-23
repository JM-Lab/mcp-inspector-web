/*
 * A tool's screen (MCP Apps, io.modelcontextprotocol/ui, 2026-01-26): the ui:// page a tool names in _meta.ui.resourceUri,
 * opened under its answer. The page runs in a frame with no origin: the frame page (FRAME_PAGE, served by the site and named
 * by options.appFrame) is opened with sandbox="allow-scripts allow-forms" and no allow-same-origin, and puts the screen's
 * HTML in a frame of its own, inside it. The screen then speaks JSON-RPC with postMessage, the frame page passes each message
 * on, and this page answers as a host: ui/initialize, the tool's input and answer, tools/call (only the tools a screen may
 * call), resources/read, logs, ui/open-link (asked first, app-link.js), ui/message and size changes. Every message goes into
 * the connection's trace, which Debug draws.
 *
 *   FRAME_PAGE                        the frame page's HTML (npm run build writes it to dist/mcp-app-frame.html)
 *   FRAME_VERSION                     what the frame page says of itself when ready (an older copy is not used)
 *   screenOf(tool)                    the ui:// address of a tool's screen, or ''
 *   visibilityOf(tool), appMayCall(tool)   who may call a tool (default model and app), and whether a screen may
 *   cspOf(csp)                        the Content-Security-Policy for a screen's _meta.ui.csp (no csp: nothing outside)
 *   frameSources(csp)                 the frames that policy lets the screen open, which is also where its own frame may go
 *   screenDocument(html, csp)         the screen's HTML with its policy and the error reporter in front
 *   htmlOf(readResult, uri)           the HTML and _meta.ui of a resources/read answer, or an Error
 *   textOf(content)                   the words of a ui/message's content
 *   toolRuns() → { add(name), text() }     the tools a screen ran, in a few words
 *   openScreen(opts) → { el, close() }    the screen, mounted (see below)
 */
import { h } from './dom.js'
import { lineIcon } from './icons.js'
import { fillWords } from './lib.js'
import { CLIENT_INFO } from './conn.js'
import { inLine, linkAsks } from './app-link.js'
import { themeOf } from './theme.js'

export const APP_PROTOCOL = '2026-01-26'
/* The messages between the frame page and this page, before the screen is in it (names the specification keeps for them). */
const PROXY_READY = 'ui/notifications/sandbox-proxy-ready'
const RESOURCE_READY = 'ui/notifications/sandbox-resource-ready'
/* What the reporter written in front of the screen sends: an uncaught error, a rejection, or an address its policy blocked. */
const SCREEN_ERROR = 'ui/notifications/sandbox-error'
/* What the frame page sends when the screen's frame loads a second time: the screen left its page, or tried to. */
const SCREEN_LEFT = 'ui/notifications/sandbox-left'
/* A frame page that does not say this version or a later one keeps the screen in its own document, where the screen can leave. */
export const FRAME_VERSION = 2
/* A screen is no taller than this, whatever it asks for, and starts at the second (as the reference host does) until it says its size. */
const MAX_HEIGHT = 6000
const FIRST_HEIGHT = 400

/*
 * The frame page. It is opened with no origin, so nothing in it can reach this page or the site's storage.
 * It puts what this page sends in a frame of its own (srcdoc, the same sandbox) and passes the messages on, both ways.
 * The screen is one frame further in because only the page around a frame can keep it where it is: a screen that sets
 * location.href, sends a form or follows a link moves its own frame to a page with no policy, which still talks to its parent.
 * So the frame page takes frame-src for itself (the frames the screen's server lists, or none), which the browser asks about
 * each time the frame inside moves, and when that frame loads a second time it takes the frame out and tells this page.
 * The screen cannot move the frame page: a sandbox lets a frame move only itself and the frames inside it.
 * It does nothing unless it has no origin (self.origin is 'null'), as when this page opens it. Any other site can put the frame
 * page in a frame of its own without a sandbox, and then what it sends would run with the origin of the site that serves the
 * frame page, and could read and change that site's storage. A site that serves it can also send the header in the README
 * (Content-Security-Policy: sandbox ...; frame-ancestors 'self'), as npx mcp-inspector-web does.
 */
export const FRAME_PAGE = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="color-scheme" content="light dark">
<meta name="robots" content="noindex">
<title>MCP App frame</title>
<style>
html, body { height: 100%; margin: 0 }
iframe { display: block; width: 100%; height: 100%; border: 0 }
</style>
</head>
<body>
<script>
(function () {
  if (window.parent === window || self.origin !== 'null') return
  var host = window.parent
  var screen = null
  var left = false
  var tell = function (method, params) { host.postMessage({ jsonrpc: '2.0', method: method, params: params }, '*') }
  var open = function (params) {
    var loads = 0
    screen = document.createElement('iframe')
    screen.setAttribute('sandbox', 'allow-scripts allow-forms')
    screen.title = typeof params.title === 'string' ? params.title : document.title
    screen.srcdoc = params.html
    screen.addEventListener('load', function () {
      loads++
      if (loads < 2 || left) return
      left = true
      screen.remove()
      tell('${SCREEN_LEFT}', {})
    })
    document.body.appendChild(screen)
    var policy = document.createElement('meta')
    policy.httpEquiv = 'Content-Security-Policy'
    policy.content = 'frame-src ' + (typeof params.frames === 'string' && params.frames ? params.frames : "'none'")
    document.head.appendChild(policy)
  }
  document.addEventListener('securitypolicyviolation', function (event) {
    tell('${SCREEN_ERROR}', { kind: 'csp', blocked: String(event.blockedURI).slice(0, 2000), directive: String(event.effectiveDirective).slice(0, 2000) })
  })
  addEventListener('message', function (event) {
    var data = event.data
    var method = data && data.method
    if (left) return
    if (event.source === host) {
      if (!screen) {
        if (method === '${RESOURCE_READY}' && data.params && typeof data.params.html === 'string') open(data.params)
      } else if (method !== '${RESOURCE_READY}') screen.contentWindow.postMessage(data, '*')
      return
    }
    if (!screen || event.source !== screen.contentWindow || method === '${PROXY_READY}' || method === '${SCREEN_LEFT}') return
    host.postMessage(data, '*')
  })
  tell('${PROXY_READY}', { version: ${FRAME_VERSION} })
})()
</script>
</body>
</html>
`

/* The reporter in front of the screen: what goes wrong in it is sent on to this page, which cannot look inside a frame with no origin. */
const REPORTER = `(function () {
  var say = function (params) { try { parent.postMessage({ jsonrpc: '2.0', method: '${SCREEN_ERROR}', params: params }, '*') } catch (_) {} }
  var cut = function (text) { return String(text == null ? '' : text).slice(0, 2000) }
  addEventListener('error', function (event) {
    var error = event.error
    say({ kind: 'error', message: cut(error && error.message ? error.name + ': ' + error.message : event.message), source: cut(event.filename), line: event.lineno || 0 })
  })
  addEventListener('unhandledrejection', function (event) {
    var reason = event.reason
    say({ kind: 'rejection', message: cut(reason && reason.message ? reason.name + ': ' + reason.message : reason) })
  })
  document.addEventListener('securitypolicyviolation', function (event) {
    say({ kind: 'csp', blocked: cut(event.blockedURI), directive: cut(event.effectiveDirective) })
  })
})()`

export function screenOf(tool) {
  const meta = (tool && tool._meta) || {}
  const uri = (meta.ui && meta.ui.resourceUri) || meta['ui/resourceUri']
  return typeof uri === 'string' && uri.startsWith('ui://') ? uri : ''
}

export function visibilityOf(tool) {
  const visibility = tool && tool._meta && tool._meta.ui && tool._meta.ui.visibility
  return Array.isArray(visibility) ? visibility : ['model', 'app']
}
export const appMayCall = (tool) => visibilityOf(tool).includes('app')

/* A domain a server lists goes into the policy only when it cannot end a directive or add a keyword (; quotes, spaces). */
const cspDomains = (list) => (Array.isArray(list) ? list : []).filter((domain) => typeof domain === 'string' && domain && !/[;\r\n'"\s,]/.test(domain))
/* The frames a screen's server lists, as frame-src takes them: for the screen's policy, and for the frame page around it. */
export const frameSources = (csp) => cspDomains(csp && csp.frameDomains).join(' ')

/*
 * The policy of the specification, with what the reference host adds for screens that bundle their libraries (eval, blob: and
 * data:, workers). 'self' is left out everywhere: the frame page is on this site, which is not the server's.
 * form-action is not in the specification: a form that is sent would take what was typed in it to another site, and move the
 * frame there. A form the screen's own script handles is not sent, so it works as before.
 */
export function cspOf(csp) {
  const given = csp && typeof csp === 'object' ? csp : {}
  const resources = cspDomains(given.resourceDomains).join(' ')
  const connect = cspDomains(given.connectDomains).join(' ')
  const frames = frameSources(given)
  const bases = cspDomains(given.baseUriDomains).join(' ')
  return [
    "default-src 'none'",
    `script-src 'unsafe-inline' 'unsafe-eval' blob: data: ${resources}`,
    `style-src 'unsafe-inline' blob: data: ${resources}`,
    `img-src data: blob: ${resources}`,
    `font-src data: blob: ${resources}`,
    `media-src data: blob: ${resources}`,
    `connect-src ${connect || "'none'"}`,
    `worker-src blob: ${resources}`,
    `frame-src ${frames || "'none'"}`,
    "object-src 'none'",
    "form-action 'none'",
    `base-uri ${bases || "'none'"}`,
  ]
    .map((directive) => directive.trim())
    .join('; ')
}

const attribute = (text) => String(text).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

/* The policy goes first, so it holds for every script of the screen, and the reporter right after it. */
export function screenDocument(html, csp) {
  return '<!DOCTYPE html><meta http-equiv="Content-Security-Policy" content="' + attribute(cspOf(csp)) + '"><script>' + REPORTER + '</script>' + String(html)
}

const failure = (message) => Object.assign(new Error(message), { screen: true })

export function htmlOf(readResult, uri) {
  const contents = (readResult && Array.isArray(readResult.contents) && readResult.contents) || []
  const item = contents.find((content) => content && content.uri === uri) || contents[0]
  if (!item) throw failure('the server sent no content for ' + uri)
  const mimeType = String(item.mimeType || '')
  if (mimeType && !/^text\/html(\s*;|$)/i.test(mimeType)) throw failure(uri + ' is ' + mimeType + ', not HTML')
  let html = typeof item.text === 'string' ? item.text : null
  if (html == null && typeof item.blob === 'string') {
    try {
      html = new TextDecoder().decode(Uint8Array.from(atob(item.blob), (char) => char.charCodeAt(0)))
    } catch (_) {
      throw failure(uri + ' is not base64')
    }
  }
  if (html == null) throw failure(uri + ' has no text')
  return { html, meta: (item._meta && item._meta.ui) || {} }
}

export function textOf(content) {
  return []
    .concat(content || [])
    .map((part) => (part && part.type === 'text' && typeof part.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n')
}

/*
 * The tools a screen ran, each with how many times, for the line under it. A screen can run any number of them: the ones run last
 * are kept, in the order they first ran, and … stands for the rest.
 */
const MOST_NAMES = 5
const LONGEST_NAME = 60
export function toolRuns() {
  const runs = new Map()
  let total = 0
  let dropped = false
  return {
    /* Whether the name is new in the line. */
    add(name) {
      const known = runs.get(name)
      runs.set(name, { times: known ? known.times + 1 : 1, last: ++total })
      if (runs.size > MOST_NAMES) {
        dropped = true
        runs.delete([...runs].reduce((oldest, entry) => (entry[1].last < oldest[1].last ? entry : oldest))[0])
      }
      return !known
    },
    text: () => (dropped ? ['…'] : []).concat([...runs].map(([name, { times }]) => inLine(name, LONGEST_NAME) + (times > 1 ? ' ×' + times : ''))).join(', '),
  }
}

/* What a host answers when the person says no to a link, or the page does: a result, not an error (as the SDK of MCP Apps does). */
const LINK_REFUSED = { isError: true }

/* An error to answer the screen with. refused: the inspector said no (a tool the screen may not call), not the server. */
const rpcError = (code, message, refused) => Object.assign(new Error(message), { code, refused })

/*
 * openScreen({ frameUrl, conn, tools, tool, args, result, ui, lang })
 *   frameUrl   the frame page          conn  () → the open connection (conn.js), whose trace gets the messages
 *   tools      () → the server's tools as they are listed now    tool, args, result  the call the screen is for
 * Returns { el, close() }: close() takes the screen down (after asking it, for a moment, to finish) and keeps the bar to open it again.
 */
export function openScreen(opts) {
  const { ui, tool } = opts
  const uri = screenOf(tool)
  const holder = h('div', { class: 'mcpi-app-holder' })
  const slot = h('div', { class: 'mcpi-app-ask', 'aria-live': 'polite' })
  const said = noteLine(ui, 'chat')
  const link = noteLine(ui, 'warn', 'is-warn')
  const ran = noteLine(ui, 'tool')
  const noOrigin = h('p', { class: 'mcpi-hint is-shown mcpi-app-origin', hidden: true, text: ui.appNoOrigin })
  const failed = h('p', { class: 'mcpi-hint is-shown is-warn mcpi-app-failed', hidden: true })
  const reopen = h('button', { type: 'button', class: 'mcpi-btn mcpi-icon-btn', title: ui.appReload, 'aria-label': ui.appReload }, lineIcon('refresh', 14))
  const shut = h('button', { type: 'button', class: 'mcpi-btn mcpi-icon-btn', title: ui.appClose, 'aria-label': ui.appClose }, lineIcon('close', 14))
  const bar = h(
    'div',
    { class: 'mcpi-app-bar' },
    lineIcon('screen', 15),
    h('b', { text: ui.appScreen }),
    h('code', { class: 'mcpi-part-tag', text: uri, title: uri }),
    h('span', { class: 'mcpi-app-gap' }),
    reopen,
    shut,
  )
  const el = h('div', { class: 'mcpi-app', 'data-screen': uri }, bar, slot, failed, holder, said.el, link.el, ran.el, noOrigin)
  let live = null
  /* The screen on its way out, and a count of presses: only the latest one opens a screen, once the last screen has gone. */
  let closing = Promise.resolve()
  let presses = 0
  reopen.addEventListener('click', () => {
    const gone = close('reopened')
    const press = presses
    gone.then(() => {
      if (press === presses) start()
    })
  })
  shut.addEventListener('click', () => close('closed by the person'))

  function start() {
    said.hide()
    link.hide()
    ran.hide()
    noOrigin.hidden = true
    failed.hidden = true
    shut.hidden = false
    const runs = toolRuns()
    live = mountFrame(opts, uri, holder, {
      slot,
      said: (text) => said.show(ui.appSaid, text),
      link: link.show,
      /* Read out for each tool once: a screen can call the same one every second. */
      ran(name) {
        const first = runs.add(name)
        ran.show(ui.appRan, runs.text(), !first)
      },
      noOrigin: () => (noOrigin.hidden = false),
      failed(text) {
        failed.textContent = text
        failed.hidden = false
      },
    })
  }
  function close(reason) {
    const leaving = live
    live = null
    presses++
    shut.hidden = true
    if (leaving) closing = leaving.close(reason)
    return closing
  }
  start()
  return { el, close: () => close('the answer changed') }
}

/* A line under the screen: an icon, a few words, what they are about, and an X. Hidden until there is something to say. */
function noteLine(ui, icon, kind = '') {
  const el = h('p', { class: ('mcpi-app-said ' + kind).trim(), hidden: true, role: 'status' })
  const close = h(
    'button',
    { type: 'button', class: 'mcpi-icon-btn mcpi-app-said-close', title: ui.close, 'aria-label': ui.close, onclick: () => (el.hidden = true) },
    lineIcon('close', 12),
  )
  const words = h('span')
  el.append(lineIcon(icon, 14), words, close)
  return {
    el,
    hide: () => (el.hidden = true),
    show(lead, text, quiet = false) {
      el.setAttribute('aria-live', quiet ? 'off' : 'polite')
      /* The same words again, still there: nothing to read out a second time. */
      if (el.hidden || words.textContent !== lead + ' ' + text) words.replaceChildren(h('span', { class: 'mcpi-app-said-who', text: lead + ' ' }), text)
      el.hidden = false
    },
  }
}

function mountFrame(opts, uri, holder, show) {
  const { conn, tools, tool, args, result, lang, ui } = opts
  const trace = () => conn().trace
  const frame = h('iframe', {
    class: 'mcpi-app-frame',
    sandbox: 'allow-scripts allow-forms',
    title: ui.appScreen + ': ' + uri,
    src: opts.frameUrl,
    style: 'height:' + FIRST_HEIGHT + 'px',
  })
  let doc = null
  let initialized = false
  let closed = false
  let shown = false
  let nextId = 1
  /* How many times the frame page was ready: what an earlier screen asked for is not answered to the one after it. */
  let round = 0
  const waiting = new Map()
  const links = linkAsks({ ui, slot: show.slot, holder, connected: () => conn().client, tell: show.link })
  const record = (entry) => {
    try {
      return trace().app(Object.assign({ screen: uri }, entry))
    } catch (_) {
      return null
    }
  }
  const post = (message) => {
    if (!closed && frame.contentWindow) frame.contentWindow.postMessage(message, '*')
  }
  const notify = (method, params) => {
    record({ dir: 'out', method, message: { jsonrpc: '2.0', method, params } })
    post({ jsonrpc: '2.0', method, params })
  }
  const width = () => Math.round(holder.clientWidth || frame.clientWidth || 0)
  const context = () => ({
    toolInfo: { tool },
    theme: themeOf(frame),
    displayMode: 'inline',
    availableDisplayModes: ['inline'],
    containerDimensions: { width: width(), maxHeight: MAX_HEIGHT },
    locale: lang,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    userAgent: 'mcp-inspector-web/' + CLIENT_INFO.version,
    platform: 'web',
    deviceCapabilities: {
      touch: typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches,
      hover: typeof matchMedia === 'function' && matchMedia('(hover: hover)').matches,
    },
  })

  /* refuse(why): what is answered is a refusal, though not an error. why is for Debug, the screen is not told. */
  async function answer(method, params, refuse) {
    if (method === 'ui/initialize')
      return {
        protocolVersion: APP_PROTOCOL,
        hostInfo: { name: CLIENT_INFO.name, version: CLIENT_INFO.version },
        hostCapabilities: {
          openLinks: {},
          serverTools: {},
          serverResources: {},
          logging: {},
          sandbox: { csp: doc ? doc.csp : {} },
        },
        hostContext: context(),
      }
    if (method === 'ping') return {}
    if (method === 'tools/call') {
      const name = params && params.name
      const known = (tools() || []).find((candidate) => candidate.name === name)
      if (!known) throw rpcError(-32602, 'The server lists no tool named ' + inLine(name, LONGEST_NAME) + '.', true)
      if (!appMayCall(known))
        throw rpcError(-32602, 'The tool ' + name + ' cannot be called from a screen: its visibility is ' + visibilityOf(known).join(', ') + '.', true)
      show.ran(known.name)
      return conn().send('tools/call', params)
    }
    if (method === 'resources/read') return conn().send('resources/read', params)
    if (method === 'ui/open-link') {
      if (typeof params.url !== 'string' || !params.url) throw rpcError(-32602, 'The link has no address.', true)
      const came = await links.ask(params.url)
      if (came === 'opened') return {}
      refuse(came)
      return LINK_REFUSED
    }
    if (method === 'ui/message') {
      const text = textOf(params && params.content)
      if (!text) throw rpcError(-32602, 'The message has no text.', true)
      show.said(text)
      return {}
    }
    if (method === 'ui/update-model-context') return {}
    if (method === 'ui/request-display-mode') return { mode: 'inline' }
    throw rpcError(-32601, 'Method not found: ' + method, true)
  }

  async function onRequest(message) {
    const event = record({ dir: 'in', method: message.method, id: message.id, message })
    const askedIn = round
    let reply
    let refused = false
    let why
    const refuse = (reason) => {
      refused = true
      why = reason
    }
    try {
      reply = { jsonrpc: '2.0', id: message.id, result: (await answer(message.method, message.params || {}, refuse)) || {} }
    } catch (error) {
      refused = !!(error && error.refused)
      reply = {
        jsonrpc: '2.0',
        id: message.id,
        error: { code: (error && typeof error.code === 'number' && error.code) || -32000, message: String((error && error.message) || error) },
      }
    }
    if (event) trace().appReply(event, reply, refused, why)
    if (askedIn === round) post(reply)
  }

  function onNotification(message) {
    const { method } = message
    const params = message.params || {}
    if (method === PROXY_READY) {
      if (!doc) return
      if (!(params.version >= FRAME_VERSION)) {
        show.failed(fillWords(ui.appFailed, { v: ui.appFrameOld }))
        dispose()
        return
      }
      /* Ready again: the frame loaded anew (moved where the browser cannot keep it), so the screen starts over and is told it all again. */
      initialized = false
      round++
      links.end()
      record({ dir: 'out', method: RESOURCE_READY, message: { jsonrpc: '2.0', method: RESOURCE_READY, params: { csp: doc.csp } } })
      post({
        jsonrpc: '2.0',
        method: RESOURCE_READY,
        params: { html: screenDocument(doc.html, doc.csp), csp: doc.csp, frames: frameSources(doc.csp), title: frame.title },
      })
      return
    }
    if (method === SCREEN_LEFT) {
      record({ dir: 'in', kind: 'error', method, message: { params: { kind: 'left' } } })
      show.failed(ui.appLeft)
      dispose()
      return
    }
    if (method === SCREEN_ERROR) {
      record({ dir: 'in', kind: 'error', method, message: { params } })
      return
    }
    record({ dir: 'in', method, message })
    if (method === 'ui/notifications/initialized' && !initialized) {
      initialized = true
      notify('ui/notifications/tool-input', { arguments: args || {} })
      notify('ui/notifications/tool-result', result)
    } else if (method === 'ui/notifications/size-changed' && typeof params.height === 'number' && params.height >= 0) {
      /* The height the screen gives is its content's: the frame's border is added, or the screen would scroll and ask again. */
      const style = getComputedStyle(frame)
      const border = style.boxSizing === 'border-box' ? parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth) || 0 : 0
      frame.style.height = Math.min(Math.ceil(params.height + border), MAX_HEIGHT) + 'px'
    }
  }

  const onMessage = (event) => {
    if (closed) return
    /* The pane was drawn again (another tab, another tool) and took the frame with it: let go at the next message on the page. */
    if (shown && !frame.isConnected) return dispose()
    if (event.source !== frame.contentWindow) return
    const message = event.data
    if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0') return
    if (message.method && message.id != null) onRequest(message)
    else if (message.method) onNotification(message)
    else if (message.id != null && waiting.has(message.id)) {
      record({ dir: 'in', method: message.error ? 'error' : 'response', id: message.id, message })
      waiting.get(message.id)()
    }
  }
  window.addEventListener('message', onMessage)
  /* The width of the box changes (a phone turned, the window made narrower): the screen is told. */
  let lastWidth = 0
  const resized =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => {
          const now = width()
          if (!initialized || !now || now === lastWidth) return
          lastWidth = now
          notify('ui/notifications/host-context-changed', { containerDimensions: { width: now, maxHeight: MAX_HEIGHT } })
        })
      : null
  if (resized) resized.observe(holder)

  /* The page is read first, so a server that cannot give it says so before a frame is made. */
  ;(async () => {
    try {
      const read = await conn().send('resources/read', { uri })
      if (closed) return
      const found = htmlOf(read, uri)
      doc = { html: found.html, csp: found.meta.csp && typeof found.meta.csp === 'object' ? found.meta.csp : {} }
      holder.append(frame)
      shown = true
      lastWidth = width()
      /* _meta.ui.domain: the origin a server asks a host to run the screen on, for sign-ins and APIs that allow that origin alone. */
      if (typeof found.meta.domain === 'string' && found.meta.domain) show.noOrigin()
    } catch (error) {
      if (!closed) show.failed(fillWords(ui.appFailed, { v: String((error && error.message) || error) }))
    }
  })()

  function dispose() {
    links.end(true)
    closed = true
    window.removeEventListener('message', onMessage)
    if (resized) resized.disconnect()
    frame.remove()
  }

  return {
    async close(reason) {
      if (closed) return
      links.end(true)
      if (initialized && frame.contentWindow) {
        const id = 'teardown-' + nextId++
        const done = new Promise((resolve) => {
          waiting.set(id, resolve)
          setTimeout(resolve, 500)
        })
        record({ dir: 'out', method: 'ui/resource-teardown', id, message: { jsonrpc: '2.0', id, method: 'ui/resource-teardown', params: { reason } } })
        post({ jsonrpc: '2.0', id, method: 'ui/resource-teardown', params: { reason } })
        await done
      }
      dispose()
    },
  }
}

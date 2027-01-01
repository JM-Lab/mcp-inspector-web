/*
 * A tool's screen (MCP Apps, io.modelcontextprotocol/ui, 2026-01-26): the ui:// page a tool names in _meta.ui.resourceUri,
 * opened under its answer. The page runs in a frame with no origin: the frame page (FRAME_PAGE, served by the site and named
 * by options.appFrame) is opened with sandbox="allow-scripts allow-forms" and no allow-same-origin, and the screen's HTML is
 * written in its place. A frame of this page's own around it keeps it there (screenIn). The screen then speaks JSON-RPC with
 * postMessage, and this page answers as a host: ui/initialize, the tool's input and answer, tools/call (only the tools a screen
 * may call), resources/read, logs, ui/open-link (asked first, app-link.js), ui/message and size changes. Every message goes
 * into the connection's trace, which Debug draws.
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
 *   unlessSettled(time, isSettled, then)   then() after a time (ms), unless it is settled by then
 *   openScreen(opts) → { el, close() }    the screen, mounted (see below)
 */
import { focusedAt, h, onKeyboardTaken } from './dom.js'
import { lineIcon } from './icons.js'
import { fillWords } from './lib.js'
import { canParse } from './can-parse.js'
import { wordOf } from './trace.js'
import { CLIENT_INFO } from './conn.js'
import { inLine, linkAsks } from './app-link.js'
import { onTheme, themeOf } from './theme.js'
import { live, say, wordsOf } from './words.js'

export const APP_PROTOCOL = '2026-01-26'
/* The messages between the frame page and this page, before the screen is in it (names the specification keeps for them). */
const PROXY_READY = 'ui/notifications/sandbox-proxy-ready'
const RESOURCE_READY = 'ui/notifications/sandbox-resource-ready'
/* What the reporter written in front of the screen sends: an uncaught error, a rejection, or an address its policy blocked. */
const SCREEN_ERROR = 'ui/notifications/sandbox-error'
/* What stands in Debug for a screen that left its page, or tried to. */
const SCREEN_LEFT = 'ui/notifications/sandbox-left'
/* A frame page that does not say this version or a later one takes the screen from its parent alone, which here is an empty frame. */
export const FRAME_VERSION = 2
/* How long the screen may take to say that it is still there (ms): one busy with drawing says so late, one that said it leaves does not at all. */
const ANSWER_WAIT = 3000
const LEAVING_WAIT = 200
/* How often a screen out of sight is looked at, whether it has the keyboard (ms). */
const LOOK_AGAIN = 100
/* A screen is no taller than this, whatever it asks for, and starts at the second (as the reference host does) until it says its size. */
const MAX_HEIGHT = 6000
const FIRST_HEIGHT = 400

/*
 * The frame page, in whose place a screen is written. It is opened with no origin, so nothing in it can reach this page or the site's
 * storage. It has an address, by which a router in a screen finds its way (a page made of srcdoc has none, and routers stop at that).
 * When it is there it gives the page around it a port, and what comes by that port is the screen, with two ports for the reporter in it.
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
</head>
<body>
<script>
(function () {
  if (window.parent === window || self.origin !== 'null') return
  var line = new MessageChannel()
  line.port1.onmessage = function (event) {
    line.port1.close()
    window.mcpAppPorts = event.ports
    document.open()
    document.write(event.data)
    document.close()
  }
  parent.postMessage({ jsonrpc: '2.0', method: '${PROXY_READY}', params: { version: ${FRAME_VERSION} } }, '*', [line.port2])
})()
</script>
</body>
</html>
`

/*
 * The reporter in front of the screen: what goes wrong in it is sent on to this page, which cannot look inside a frame with no origin.
 * It takes the two ports that came with the screen before anything of the screen runs, so that nothing else can come by them. What it
 * uses it takes first as well: a name of the screen's own (const history, parent) can stand in front of the browser's.
 * What this page says comes by one port, and the reporter gives it to the screen as a message of its parent's, which is where a screen
 * expects one from. By the other it answers that the screen is still there: it reads nothing of a question (a getter of the screen's
 * would get the event, and the port with it), it counts.
 * It also keeps the screen where it is when a link in it is for another program (mailto:), which no frame can open: the link is made one
 * for a new window for as long as the click takes, which a sandbox refuses with nothing moved, whatever the screen's own listeners do.
 * A form that nothing in the screen handles is stopped here, last of all that hears of it: the screen's policy sends no form, but Chrome
 * asks the policy of the frame around the screen first, which has the screen leave for it.
 * And when the screen gives its place an address that the browser refuses, at which routers go there as a page instead: that address is
 * left out, and said once. Safari refuses every other path to a frame with no origin.
 */
const REPORTER = `(function () {
  var line = window.mcpAppPorts[0]
  var words = window.mcpAppPorts[1]
  delete window.mcpAppPorts
  var host = window.parent
  var give = window.dispatchEvent.bind(window)
  var say = function (params) { try { host.postMessage({ jsonrpc: '2.0', method: '${SCREEN_ERROR}', params: params }, '*') } catch (_) {} }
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
  var answer = line.postMessage.bind(line)
  var asked = 0
  line.onmessage = function () { answer(++asked) }
  words.onmessage = function (event) {
    give(new MessageEvent('message', { data: event.data.message, origin: event.data.origin, source: host }))
  }
  addEventListener('load', function (event) { if (event.isTrusted) answer('loaded') })
  addEventListener('pagehide', function (event) { if (!event.persisted) answer('leaving') })
  addEventListener('click', function (event) {
    var link = event.composedPath().find(function (at) { return at.matches && at.matches('a[href], area[href]') })
    var to = link ? link.getAttribute('href').trim() : ''
    if (!/^(?!(https?|about|blob|data|javascript):)[a-z][a-z0-9+.-]*:/i.test(to)) return
    var target = link.getAttribute('target')
    link.setAttribute('target', '_blank')
    setTimeout(function () {
      if (target === null) link.removeAttribute('target')
      else link.setAttribute('target', target)
      if (!event.defaultPrevented) say({ kind: 'csp', blocked: cut(to), directive: 'frame-src' })
    })
  }, true)
  var stopForm = function (event) {
    var button = event.submitter
    var given = function (name) { return (button && button.getAttribute('form' + name)) || event.target.getAttribute(name) || '' }
    if (!event.isTrusted || event.defaultPrevented || /^dialog$/i.test(given('method'))) return
    event.preventDefault()
    say({ kind: 'csp', blocked: cut(given('action') || location.href), directive: 'form-action' })
  }
  addEventListener('submit', function () { addEventListener('submit', stopForm, { once: true }) }, true)
  var isLeftOut = false
  ;['pushState', 'replaceState'].forEach(function (name) {
    var own = history[name]
    history[name] = function (state, title, url) {
      try {
        return own.apply(this, arguments)
      } catch (error) {
        if (error.name !== 'SecurityError' || url == null) throw error
        own.call(this, state, title)
        if (!isLeftOut) say({ kind: 'error', message: cut('history.' + name + ': this browser takes no address such as ' + url + ' here, so it is left out') })
        isLeftOut = true
      }
    }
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

/*
 * A domain a server lists goes into the policy only when it cannot end a directive or add a keyword (; quotes, spaces), and when it is
 * plain ASCII: browsers leave out a whole directive with any other letter in it, and what it was there to stop is allowed then.
 */
const cspDomains = (list) =>
  (Array.isArray(list) ? list : []).filter((domain) => typeof domain === 'string' && /^[!-~]+$/.test(domain) && !/[;'",]/.test(domain))
/* The frames a screen's server lists, as frame-src takes them: for the screen's policy, and for the frame around it. */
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
/* A message of a screen's is shown up to here (characters): a browser can take minutes to draw a word of a million letters. Debug has it all. */
const LONGEST_SAID = 10000
/* A message with more values than this is not read. A list that holds the same list twice, and so on, costs a screen nothing to send. */
const MOST_VALUES = 1e6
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

/*
 * The time passes in steps, so that one in which this page stands still counts as a single step. In Safari a screen that is busy holds this
 * page up as well, and what the screen said before that comes later than a timer that is due.
 */
const WAIT_STEPS = 10
export function unlessSettled(time, isSettled, then, steps = WAIT_STEPS) {
  if (isSettled()) return
  if (steps) setTimeout(unlessSettled, time / WAIT_STEPS, time, isSettled, then, steps - 1)
  else then()
}

/* What a host answers when the person says no to a link, or the page does: a result, not an error (as the SDK of MCP Apps does). */
const LINK_REFUSED = { isError: true }

/* An error to answer the screen with. refused: the inspector said no (a tool the screen may not call), not the server. */
const rpcError = (code, message, refused) => Object.assign(new Error(message), { code, refused })

/*
 * openScreen({ frameUrl, conn, tools, tool, args, result, ui, lang })
 *   frameUrl   the frame page          conn  () → the open connection (conn.js), whose trace gets the messages
 *   lang       () → the language now, which the screen is told, and told again when it is another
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
  const noOrigin = h('p', { class: 'mcpi-hint is-shown mcpi-app-origin', hidden: true, text: () => ui.appNoOrigin })
  const failed = h('p', { class: 'mcpi-hint is-shown is-warn mcpi-app-failed', hidden: true })
  const reopen = h(
    'button',
    { type: 'button', class: 'mcpi-btn mcpi-icon-btn', title: () => ui.appReload, 'aria-label': () => ui.appReload },
    lineIcon('refresh', 14),
  )
  const shut = h(
    'button',
    { type: 'button', class: 'mcpi-btn mcpi-icon-btn', title: () => ui.appClose, 'aria-label': () => ui.appClose },
    lineIcon('close', 14),
  )
  const bar = h(
    'div',
    { class: 'mcpi-app-bar' },
    lineIcon('screen', 15),
    h('b', { text: () => ui.appScreen }),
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
      said: (text) => said.show(() => ui.appSaid, text),
      link: link.show,
      /* Read out for each tool once: a screen can call the same one every second. */
      ran(name) {
        const first = runs.add(name)
        ran.show(() => ui.appRan, runs.text(), !first)
      },
      noOrigin: () => (noOrigin.hidden = false),
      failed(text) {
        say(failed, text)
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
    { type: 'button', class: 'mcpi-icon-btn mcpi-app-said-close', title: () => ui.close, 'aria-label': () => ui.close, onclick: () => (el.hidden = true) },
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
      if (el.hidden || words.textContent !== lead() + ' ' + wordsOf(text))
        words.replaceChildren(...h('span', null, h('span', { class: 'mcpi-app-said-who', text: () => lead() + ' ' }), text).childNodes)
      el.hidden = false
    },
  }
}

/*
 * The screen's own frame, inside the frame that this page keeps around it (around), which is empty but for that and a policy.
 * Only the page around a frame can keep it where it is: a screen that sets location.href, sends a form or follows a link moves its frame
 * to a page with no policy, which still talks to its parent. So the empty frame has frame-src (the frames the screen's server lists, or
 * none), which the browser asks about each time the frame inside moves. The frame page itself has to come in, so it is let in from the
 * start, and no more by a second policy once it is there. The browser takes a new policy in its own time, and a screen that leaves as it
 * starts can be faster than that: the first one, long in force by then, still keeps it from every other site. A policy cannot name every
 * address (http://[::1]/, file:, blob:, a host with _ in it). With such a frame page there is the second one alone.
 * The screen cannot move the empty frame: a sandbox lets a frame move only itself and the frames inside it.
 * A screen that asks for its own page (location.reload(), a link with no address) is refused as well, and is to be started over: again().
 * When the screen is gone from its frame, left('gone') is told. Whether it is gone is asked by a port that only the document written there
 * has, since it comes with it, so a page that took its place cannot answer:
 *   for each message of the screen's, which counts once the screen has answered. A page in its place could speak before anything else
 *   says that the screen left
 *   when the screen says that it leaves, and when its frame loads, with a time to answer in. A load is no proof by itself: Safari has one
 *   also when a screen goes to another part of itself (#part), and any browser when a screen writes itself anew. The first is the screen's
 *   own when the screen has said that it loaded, which it does before anything of its own runs for it: that can keep it busy for long
 * What this page has to say goes by a port of that document too, so no page in its place hears it.
 *   screenIn(around, { url, title, html, frames, theme, ready(version), hear(message), again(), left(why) })
 *       → { post(message), wear(theme), end() }
 *     ready    the frame page is there. Its answer is whether the screen may be written
 *     left     'blocked' and 'missing': the frame page itself never came, since the policy of this page does not let it in, or since what is
 *              at that address is no frame page
 *     wear     a screen with no colors of its own is light or dark as the frame around it is, and that one does not know the inspector's
 */
function screenIn(around, { url, title, html, frames, theme, ready, hear, again, left }) {
  const page = around.contentDocument
  const screen = h('iframe', { sandbox: 'allow-scripts allow-forms', title, src: url })
  Object.assign(screen.style, { display: 'block', width: '100%', height: '100%', border: '0' })
  const wear = (scheme) => (page.documentElement.style.colorScheme = scheme)
  wear(theme)
  page.documentElement.style.height = '100%'
  Object.assign(page.body.style, { height: '100%', margin: '0' })
  const waiting = []
  /* Both are there from when the screen is written. */
  let line = null
  let words = null
  let asked = 0
  let answered = 0
  let loads = 0
  let hasLoaded = false
  let isOver = false
  const leave = (why = 'gone') => {
    if (isOver) return
    isOver = true
    left(why)
  }
  /* The screen counts the questions, and answers each with its number. */
  const ask = () => {
    line.postMessage(null)
    return ++asked
  }
  const check = (time, isKnown = () => false) => {
    const mark = ask()
    unlessSettled(time, () => isOver || answered >= mark || isKnown(), leave)
  }
  const answer = ({ data }) => {
    if (isOver) return
    if (data === 'leaving') return check(LEAVING_WAIT)
    if (data === 'loaded') return (hasLoaded = true)
    answered = data
    while (!isOver && waiting.length && waiting[0].mark <= answered) hear(waiting.shift().data)
  }
  const letIn = (places) => {
    const policy = page.createElement('meta')
    policy.httpEquiv = 'Content-Security-Policy'
    policy.content = 'frame-src ' + (places || "'none'")
    page.head.append(policy)
  }
  /* The address of the frame page as a violation has it: in full with a query, or its site alone when that is not the site of this page. */
  const { origin, pathname, hostname } = new URL(url)
  const ownPlace = origin === location.origin ? origin + pathname : origin
  /* In a policy ; and , end something. */
  if (/^https?:/.test(url) && /^[a-z0-9.-]+$/.test(hostname)) letIn((origin + pathname.replace(/[;,]/g, encodeURIComponent) + ' ' + frames).trim())
  /* A move that both policies refuse is told twice, one after the other. */
  let told = null
  /* A policy that only reports (disposition) stops nothing. */
  page.addEventListener('securitypolicyviolation', ({ blockedURI, effectiveDirective, disposition, originalPolicy }) => {
    if (isOver || disposition === 'report') return
    const blocked = String(blockedURI).slice(0, 2000)
    const isTold = told && told.blocked === blocked && told.originalPolicy !== originalPolicy
    told = isTold ? null : { blocked, originalPolicy }
    if (isTold) return
    const isMove = effectiveDirective === 'frame-src'
    if (isMove && line && blocked.split('?')[0] === ownPlace) {
      isOver = true
      return again()
    }
    hear({ jsonrpc: '2.0', method: SCREEN_ERROR, params: { kind: 'csp', blocked, directive: String(effectiveDirective).slice(0, 2000) } })
    if (!isMove) return
    /* Safari asks the policy about a file that a link saves as well, which moves nothing. */
    if (line && /^(blob|data)\b/.test(blocked)) check(LEAVING_WAIT)
    else leave(line ? 'gone' : 'blocked')
  })
  around.contentWindow.addEventListener('message', ({ source, data, ports }) => {
    if (isOver || source !== screen.contentWindow) return
    const { method, params } = data || {}
    if (line) waiting.push({ mark: ask(), data })
    else if (method === PROXY_READY && ready((ports.length && params && params.version) || 0)) {
      /* Once the frame page has loaded itself, so that every load after this is of what is written, or of what took its place. */
      framePage.then(() => {
        if (isOver) return
        letIn(frames)
        const [asking, saying] = [new MessageChannel(), new MessageChannel()]
        ;[line, words] = [asking.port1, saying.port1]
        line.onmessage = answer
        ports[0].postMessage(html, [asking.port2, saying.port2])
      })
    }
  })
  const framePage = new Promise((loaded) => screen.addEventListener('load', loaded, { once: true }))
  framePage.then(() =>
    unlessSettled(
      ANSWER_WAIT,
      () => isOver || line,
      () => leave('missing'),
    ),
  )
  screen.addEventListener('load', () => {
    if (!line || isOver) return
    const isFirst = ++loads === 1
    check(ANSWER_WAIT, () => isFirst && hasLoaded)
  })
  page.body.append(screen)
  return {
    post(message) {
      if (words && !isOver) words.postMessage({ message, origin: location.origin })
    },
    wear,
    end: () => (isOver = true),
  }
}

/* Gives an element the keyboard. To a tool's screen, that is the frame inside the one that stands on the page. */
const focusOn = (element) => {
  const screen = element.classList.contains('mcpi-app-frame') && element.contentDocument.querySelector('iframe')
  ;(screen || element).focus({ preventScroll: true })
}
/* A header token, say, or a client secret. */
const isSecretField = (element) => !!element && !!element.matches && element.matches('.mcpi-secret input')
/* The keyboard is in the screen itself, not only in the empty frame around it, where a screen can put it (parent.focus()) and no key is heard. */
const isInScreen = (frame) => frame.contentDocument.activeElement === frame.contentDocument.querySelector('iframe')

function mountFrame(opts, uri, holder, show) {
  const { conn, tools, tool, args, result, lang, ui } = opts
  const trace = () => conn().trace
  const frame = h('iframe', { class: 'mcpi-app-frame', title: () => ui.appScreen + ': ' + uri, style: 'height:' + FIRST_HEIGHT + 'px' })
  let doc = null
  let inside = null
  let initialized = false
  let closed = false
  let shown = false
  let nextId = 1
  /* How many times the screen was opened in it: what an earlier one asked for is not answered to the one after it. */
  let round = 0
  const waiting = new Map()
  const links = linkAsks({ ui, slot: show.slot, holder, connected: () => conn().client, tell: show.link, focus: () => focusOn(frame) })
  const record = (entry) => {
    try {
      return trace().app(Object.assign({ screen: uri }, entry))
    } catch (_) {
      return null
    }
  }
  const post = (message) => {
    if (!closed && inside) inside.post(message)
  }
  const notify = (method, params) => {
    record({ dir: 'out', method, message: { jsonrpc: '2.0', method, params } })
    post({ jsonrpc: '2.0', method, params })
  }
  const width = () => frame.clientWidth
  const context = () => ({
    toolInfo: { tool },
    theme: themeOf(frame),
    displayMode: 'inline',
    availableDisplayModes: ['inline'],
    containerDimensions: { width: width(), maxHeight: MAX_HEIGHT },
    locale: lang(),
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
      if (!known) throw rpcError(-32602, 'The server lists no tool named ' + inLine(wordOf(name), LONGEST_NAME) + '.', true)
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
      show.said(text.length > LONGEST_SAID ? text.slice(0, LONGEST_SAID) + '…' : text)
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

  /*
   * As JSON has it, which is all that a server or Debug can take of it: a screen can send whatever the browser copies (a BigInt, a list
   * that holds itself, a method that is no word, a picture's bytes). What JSON cannot hold, or not without holding this page up, is
   * answered with an error, and is a row in Debug.
   */
  function readable(data) {
    if (!data || typeof data !== 'object' || data.jsonrpc !== '2.0') return null
    const idOf = ({ id }) => (typeof id === 'string' || typeof id === 'number' ? id : null)
    let values = 0
    const counted = (_name, value) => {
      if (ArrayBuffer.isView(value)) throw new TypeError('it has bytes in it (' + value.constructor.name + ')')
      if (++values > MOST_VALUES) throw new TypeError('it has more than a million values in it')
      return value
    }
    try {
      const message = JSON.parse(JSON.stringify(data, counted))
      if (message.method != null && typeof message.method !== 'string') throw new TypeError('its method is no text')
      if (message.id != null && idOf(message) === null) throw new TypeError('its id is neither text nor a number')
      return message
    } catch (error) {
      const why = 'The screen sent a message that is not JSON-RPC: ' + String(error.message).split('\n')[0]
      record({ dir: 'in', kind: 'error', method: SCREEN_ERROR, message: { params: { kind: 'error', message: why } } })
      if (data.method != null && idOf(data) !== null) post({ jsonrpc: '2.0', id: data.id, error: { code: -32600, message: why } })
      return null
    }
  }
  const hear = (data) => {
    const message = readable(data)
    if (!message) return
    if (message.method && message.id != null) onRequest(message)
    else if (message.method) onNotification(message)
    else if (message.id != null && waiting.has(message.id)) {
      record({ dir: 'in', method: message.error ? 'error' : 'response', id: message.id, message })
      waiting.get(message.id)()
    }
  }
  const fail = (words) => {
    show.failed(words)
    dispose()
  }
  const cannotOpen = (why) => fail(() => fillWords(ui.appFailed, { v: why() }))
  /*
   * Each time the empty frame is there. That is again when it was moved where the browser cannot keep it, and when the screen loads itself
   * again: the screen starts over then, and is told it all again.
   */
  frame.addEventListener('load', () => {
    if (closed) return
    if (inside) inside.end()
    initialized = false
    round++
    links.end()
    /* A frame inside a sandbox that keeps the origin from this page keeps it from the frame too, which this page then cannot reach. */
    if (!frame.contentDocument) return cannotOpen(() => ui.appFrameNoOrigin)
    /* As a link reads it: in full, by this page's address. */
    const url = h('a', { href: opts.frameUrl }).href
    if (!canParse(url)) return cannotOpen(() => fillWords(ui.appFrameMissing, { u: url }))
    inside = screenIn(frame, {
      url,
      title: frame.title,
      html: screenDocument(doc.html, doc.csp),
      frames: frameSources(doc.csp),
      theme: themeOf(frame),
      ready(version) {
        const isUsable = version >= FRAME_VERSION
        if (isUsable) record({ dir: 'out', method: RESOURCE_READY, message: { jsonrpc: '2.0', method: RESOURCE_READY, params: { csp: doc.csp } } })
        else cannotOpen(() => ui.appFrameOld)
        return isUsable
      },
      hear,
      again: () => holder.replaceChildren(frame),
      left(why) {
        if (why === 'blocked') return cannotOpen(() => ui.appFrameBlocked)
        if (why === 'missing') return cannotOpen(() => fillWords(ui.appFrameMissing, { u: url }))
        record({ dir: 'in', kind: 'error', method: SCREEN_LEFT, message: { params: { kind: 'left' } } })
        fail(() => ui.appLeft)
      },
    })
  })
  /*
   * Put away with its pane, the screen runs on, and one that was pressed before could still take the keyboard and read what is typed for
   * another server. It is given back to what had it. A key can reach the screen in between, so one that does it again is closed.
   * When the keyboard goes from one frame to another, the page hears nothing of it, so a screen out of sight is looked at as well.
   * The same goes for a screen in sight while the keyboard is in a field for a secret. No press reaches the screen then (inert), so nobody
   * but the screen itself can have taken it from there. The first press on it leaves the field, and the next one is the screen's.
   */
  let taken = 0
  let looking = 0
  let isTaking = false
  const giveBack = (to) => {
    if (closed || focusedAt(frame) !== frame) return
    const isFromSecret = isSecretField(to)
    const isAllowed = !isFromSecret && frame.getClientRects().length > 0
    if (isAllowed) taken = 0
    if (isAllowed && isInScreen(frame)) return
    frame.blur()
    if (to && to.isConnected) focusOn(to)
    if (isAllowed || ++taken < 2) return
    record({
      dir: 'in',
      kind: 'error',
      method: SCREEN_ERROR,
      message: { params: { kind: 'error', message: 'It took the keyboard ' + (isFromSecret ? 'from a field for a secret' : 'while it was out of sight') } },
    })
    fail(() => (isFromSecret ? ui.appTookSecret : ui.appTook))
  }
  const lookAfter = (isAway) => {
    clearInterval(looking)
    /* What had the keyboard when it was put away took nothing. One that has just taken it is about to be counted, and the keyboard given back. */
    if (isAway && !isTaking && focusedAt(frame) === frame) frame.blur()
    let had = null
    const look = () => {
      /* Its pane was dropped while it was put away, where the box around it changes no more. The frame comes with what the server gives. */
      if (!(shown ? frame : holder).isConnected) return dispose()
      const now = focusedAt(frame)
      /* A moment later: when the page has just heard the keyboard go, it knows what had it and is about to give it back. */
      if (now === frame) setTimeout(() => giveBack(had))
      else had = now
    }
    if (isAway) looking = setInterval(look, LOOK_AGAIN)
  }
  const ignoreKeyboard = onKeyboardTaken(
    (from) => {
      isTaking = false
      giveBack(from)
    },
    () => (isTaking = true),
  )
  /* Heard where the frame stands: of a keyboard that goes from field to field inside a shadow tree, the document hears nothing. */
  let ignoreSecrets = () => {}
  const watchSecrets = () => {
    const page = frame.getRootNode()
    const update = () => (frame.inert = isSecretField(focusedAt(frame)))
    const left = () => setTimeout(update)
    page.addEventListener('focusin', update)
    page.addEventListener('focusout', left)
    ignoreSecrets = () => {
      page.removeEventListener('focusin', update)
      page.removeEventListener('focusout', left)
    }
    update()
  }
  /* The width of the box changes (a phone turned, the window made narrower): the screen is told. */
  let lastWidth = 0
  const resized =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => {
          /* The pane was drawn again (another tab, another tool) and took the frame with it. */
          if (shown && !frame.isConnected) return dispose()
          const now = width()
          lookAfter(!now)
          if (!initialized || !now || now === lastWidth) return
          lastWidth = now
          notify('ui/notifications/host-context-changed', { containerDimensions: { width: now, maxHeight: MAX_HEIGHT } })
        })
      : null
  if (resized) resized.observe(holder)
  let ignoreTheme = () => {}
  live(holder, 'locale', () => initialized && notify('ui/notifications/host-context-changed', { locale: lang() }))

  /* The page is read first, so a server that cannot give it says so before a frame is made. */
  ;(async () => {
    try {
      const read = await conn().send('resources/read', { uri })
      if (closed) return
      const found = htmlOf(read, uri)
      doc = { html: found.html, csp: found.meta.csp && typeof found.meta.csp === 'object' ? found.meta.csp : {} }
      ignoreTheme = onTheme(holder, (theme) => {
        if (inside) inside.wear(theme)
        if (initialized) notify('ui/notifications/host-context-changed', { theme })
      })
      shown = true
      holder.append(frame)
      watchSecrets()
      lastWidth = width()
      /* _meta.ui.domain: the origin a server asks a host to run the screen on, for sign-ins and APIs that allow that origin alone. */
      if (!closed && typeof found.meta.domain === 'string' && found.meta.domain) show.noOrigin()
    } catch (error) {
      if (!closed) show.failed(() => fillWords(ui.appFailed, { v: String((error && error.message) || error) }))
    }
  })()

  function dispose() {
    links.end(true)
    closed = true
    if (inside) inside.end()
    ignoreKeyboard()
    ignoreSecrets()
    lookAfter(false)
    if (resized) resized.disconnect()
    ignoreTheme()
    live(holder, 'locale', null)
    frame.remove()
  }

  return {
    async close(reason) {
      if (closed) return
      links.end(true)
      if (initialized && frame.isConnected) {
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

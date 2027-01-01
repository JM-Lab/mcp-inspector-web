/*
 * The debugger: what a connection did, drawn from its trace (trace.js). A UI component of its own: it knows nothing about the
 * inspector, brings its own styles and strings, and works with any MCP client that records into a trace.
 *
 *   import { createTrace, debugView, debugNotice } from 'mcp-inspector-web/debug'
 *   const trace = createTrace({ url })
 *   const transport = new StreamableHTTPClientTransport(new URL(url), { fetch: trace.fetch, authProvider })
 *   trace.tap(transport)
 *   const view = debugView(trace, { lang: 'en' })
 *   document.body.append(debugNotice(trace, { onShow: (seq) => view.show(seq) }).el, view.el)
 *
 *   debugView(trace, opts) → { el, show(seq), showFailure(), refresh(), setLang(lang), destroy() }
 *     The OAuth flow as eight steps (when there was a sign-in), then every HTTP request with the JSON-RPC messages it carried,
 *     newest first. Filters (all, JSON-RPC, HTTP, errors only), a list or a plain log, and a copy button.
 *     show(seq) opens that row and scrolls to it; showFailure() does so for what failed last.
 *     setLang(lang) changes the words where they stand: what is open stays open.
 *   debugNotice(trace, opts) → { el, refresh(), setLang(lang), destroy() }
 *     One line saying what failed and where, with a button that calls opts.onShow(seq). Hidden while nothing failed.
 *     opts.active(): show only while this is true (the inspector: while the connection is failed).
 *     opts.fallback(): the sentence when the trace holds no failure (an error that was not an HTTP request).
 *     opts.reason(): why it failed, when the client alone knows (a time limit passed): said in place of what the trace makes of the
 *     answers. '' for nothing.
 *     opts.act(): a button to act on it, { icon, words, press, text }, after Show in Debug. text: one more sentence under the others, or
 *     nothing. null for no button.
 *   failureText(failure, opts) → { title, detail }   the same sentence as data
 *     opts   { lang: 'en' | 'ko', ui: { ...strings }, help }   help: where How to fix it on the server links go (false: none)
 *   debugView and debugNotice also take opts.root: an element of the tree they are shown in (a shadow tree), which gets the styles.
 *   With none, the document does.
 *   An opened request has a button that copies it as one curl command (toCurl in trace.js), what is hidden as places to fill.
 *
 * Everything shown and copied comes from the trace, where secrets were already replaced. Copy leaves out JSON-RPC content
 * (tool arguments and results) unless "include message content" is ticked.
 */
import {
  createTrace,
  judge,
  rowsOf,
  protocolOf,
  revisionLevel,
  toLog,
  toCurl,
  hiddenEvent,
  noAnswerHint,
  masked,
  maskedUrl,
  kindOf,
  tripStore,
  wordOf,
  HIDE,
  MODERN_REVISION,
  NEWEST_LEGACY_REVISION,
} from './trace.js'
import { STRINGS } from './debug-strings.js'
import { addStyle } from './debug-style.js'
import { lineIcon } from './icons.js'
import { withParticles } from './particle.js'
import { liveText, rewrite, say } from './words.js'

export {
  createTrace,
  judge,
  rowsOf,
  protocolOf,
  revisionLevel,
  toLog,
  masked,
  maskedUrl,
  kindOf,
  tripStore,
  HIDE,
  MODERN_REVISION,
  NEWEST_LEGACY_REVISION,
  STRINGS,
}

function el(tag, attrs, ...children) {
  const element = document.createElement(tag)
  for (const [name, value] of Object.entries(attrs || {})) {
    if (value == null || value === false) continue
    if (name === 'class') element.className = value
    else if (name === 'text') say(element, value)
    else if (name.startsWith('on')) element.addEventListener(name.slice(2), value)
    else say(element, value === true ? '' : value, name)
  }
  for (const child of children.flat(Infinity)) if (child != null && child !== false) element.append(typeof child === 'function' ? liveText(child) : child)
  return element
}

const stringsOf = (opts = {}) => {
  const base = STRINGS.en
  const lang = STRINGS[opts.lang] || {}
  const ui = opts.ui || {}
  const out = Object.assign({}, base, lang, ui)
  for (const group of ['steps', 'short', 'status', 'how', 'why', 'hints']) out[group] = Object.assign({}, base[group], lang[group], ui[group])
  return out
}
const fill = (template, vars) =>
  withParticles(
    String(template || '')
      .replace(/\{(\w+)\}/g, (_, name) => (vars && vars[name] != null ? vars[name] : ''))
      .trimEnd(),
  ).replace(/\.\s*\.$/, '.')
const STEP_KEYS = ['unauth', 'resource', 'server', 'register', 'redirect', 'return', 'token', 'ready']
const ICON = { ok: 'check', fail: 'cross', warn: 'warn', info: 'dot', busy: 'dot', skip: 'dot', none: 'ring' }
const mark = (level, size = 14) => el('span', { class: 'is-' + level, 'aria-hidden': 'true' }, lineIcon(ICON[level] || 'dot', size))
/* A cause that says more of an https address has a sentence for it, under its code with Https after it. */
const hintText = (hint, strings) => (hint ? fill((hint.https && strings.hints[hint.code + 'Https']) || strings.hints[hint.code] || hint.code, hint) : '')

const HELP_URL = 'https://github.com/JM-Lab/mcp-inspector-web/blob/main/docs/cors.md'
const HELP_SECTION = {
  cors: 'blocked',
  noAnswer: 'blocked',
  corsHeader: 'headers',
  modernBlocked: 'headers',
  probeBlocked: 'headers',
  noWww: 'sign-in',
  sessionHidden: 'session-id',
  mixed: 'https',
  local: 'local',
}
const helpHref = (hint, help) => {
  const section = hint && HELP_SECTION[hint.code]
  return section && help !== false ? (help || HELP_URL) + '#' + section : ''
}
const helpLink = (hint, strings, help) => {
  const href = helpHref(hint, help)
  return href ? el('a', { class: 'mcpi-dbg-help', href, target: '_blank', rel: 'noreferrer', text: strings.help }) : null
}

export function failureText(failure, opts) {
  const strings = opts && opts.hints ? opts : stringsOf(opts)
  if (!failure) return null
  if (failure.step) {
    const stepNumber = STEP_KEYS.indexOf(failure.step) + 1
    return { title: fill(strings.stopped, { n: stepNumber, step: strings.steps[failure.step] }), detail: hintText(failure.hint, strings) }
  }
  return { title: strings.failed, detail: hintText(failure.hint, strings) }
}

/* Redraws at most once a frame: a connection records many events in a burst. */
function onChange(trace, fn) {
  let queued = 0
  const run = () => {
    queued = 0
    fn()
  }
  const off = trace.subscribe(() => {
    if (queued) return
    queued = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(run) : setTimeout(run, 16)
  })
  return () => {
    off()
    if (queued && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(queued)
  }
}

/* Host (left out when it is the MCP server's), path and query, cut from the text: URL would percent-encode what stands for a hidden value. */
const hostPath = (url, mcpHost) => {
  const match = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/?#@]*@)?([^/?#]*)([^#]*)/i.exec(String(url))
  return match ? (match[1].toLowerCase() === mcpHost ? '' : match[1]) + (match[2] || '/') : String(url)
}
const pretty = (value) => (typeof value === 'string' ? value : JSON.stringify(value, null, 2))
const headerText = (headers) =>
  Object.entries(headers || {})
    .map(([name, value]) => name + ': ' + value)
    .join('\n')
const clock = (at) => new Date(at).toLocaleTimeString()

export function debugView(trace, opts = {}) {
  addStyle(opts.root)
  const strings = stringsOf(opts)
  let lang = opts.lang
  const state = { filter: 'all', mode: 'list', messages: false, open: new Set(), hit: null }
  const protoBox = el('p', { class: 'mcpi-dbg-proto', hidden: true })
  const flowBox = el('details', { class: 'mcpi-dbg-flow', hidden: true })
  const rows = el('div', { class: 'mcpi-dbg-rows' })
  const logPre = el('pre', { class: 'mcpi-dbg-log', hidden: true })
  const note = el('p', { class: 'mcpi-dbg-note', hidden: true, text: () => strings.messagesNote })
  const pill = (group, value, label) =>
    el('button', {
      type: 'button',
      class: 'mcpi-dbg-pill',
      ['data-' + group]: value,
      'aria-pressed': String(state[group] === value),
      text: label,
      onclick: () => {
        state[group] = value
        refresh()
      },
    })
  const filters = el(
    'div',
    { class: 'mcpi-dbg-pills', role: 'group' },
    pill('filter', 'all', () => strings.all),
    pill('filter', 'rpc', () => strings.rpc),
    pill('filter', 'http', () => strings.http),
    pill('filter', 'app', () => strings.app),
    pill('filter', 'errors', () => strings.errors),
  )
  /* The Screen pill shows once a tool's screen has said something (MCP Apps). */
  const appPill = filters.querySelector('[data-filter=app]')
  appPill.hidden = true
  const modes = el(
    'div',
    { class: 'mcpi-dbg-pills', role: 'group' },
    pill('mode', 'list', () => strings.list),
    pill('mode', 'log', () => strings.log),
  )
  const withMsg = el('input', {
    type: 'checkbox',
    onchange: (changeEvent) => {
      state.messages = changeEvent.target.checked
      refresh()
    },
  })
  const copy = el('button', { type: 'button', class: 'mcpi-dbg-copy', title: () => strings.copy, 'aria-label': () => strings.copy }, lineIcon('copy', 16))
  copy.addEventListener('click', async () => {
    const text = logText()
    try {
      await navigator.clipboard.writeText(text)
      copy.replaceChildren(lineIcon('check', 16))
      copy.classList.add('is-done')
    } catch (_) {
      copy.textContent = '✕'
    }
    setTimeout(() => {
      copy.replaceChildren(lineIcon('copy', 16))
      copy.classList.remove('is-done')
    }, 1500)
  })
  const bar = el(
    'div',
    { class: 'mcpi-dbg-bar' },
    filters,
    el(
      'div',
      { class: 'mcpi-dbg-pills' },
      modes,
      el('label', { class: 'mcpi-dbg-check' }, withMsg, () => strings.withMessages),
      copy,
    ),
  )
  const root = el('div', { class: 'mcpi-dbg' }, protoBox, flowBox, bar, note, rows, logPre)
  let flowOpen = null
  let flowSig = null
  /* Rows by event number, each with what it was drawn from: one that did not change is left in place, untouched. */
  const drawn = new Map()
  flowBox.addEventListener('toggle', () => {
    flowOpen = flowBox.open
  })

  let mcpHost = ''
  try {
    mcpHost = new URL(opts.url || '').host
  } catch (_) {
    mcpHost = ''
  }
  /* Drawn from the stored event once more through the scrubber: a value learned to be secret later is hidden in earlier rows too. */
  const safe = (value) => trace.scrub(value)
  const shownOf = (event) => hiddenEvent(event, trace.scrub)
  /* tools/call #3 */
  const callOf = (event, more = '') => event.method + more + (event.id != null ? ' #' + event.id : '')

  const buildModel = () => rowsOf(trace.events)
  const levelOf = (event, model) => model.level(event)
  const keep = (event, model) => model.keep(event, state.filter)

  function nameOf(event, model) {
    if (event.type === 'http') {
      const rpc = (model.carried.get(event.seq) || []).filter((carried) => carried.dir === 'out').map((carried) => callOf(carried))
      const named = rpc.length ? rpc : (event.rpc || []).map((message) => callOf({ dir: 'out', ...message }))
      const kind = event.kind !== 'mcp' && event.kind !== 'other' ? strings.steps[event.kind] : ''
      return event.method + ' ' + hostPath(event.url, mcpHost) + (named.length ? ' | ' + named.join(', ') : kind ? ' | ' + kind : '')
    }
    if (event.type === 'note') {
      if (event.kind === 'start') return '● ' + strings.start
      if (event.kind === 'register') return strings.steps.register + ': ' + (strings.how[event.how] || event.how)
      if (event.kind === 'server') return '✕ ' + strings.steps.server + ': ' + strings.how[event.how]
      if (event.kind === 'redirect' && event.held) return '✕ ' + strings.steps.redirect + ': ' + strings.heldShort
      if (event.kind === 'redirect')
        return '↗ ' + strings.steps.redirect + (event.params && event.params.code_challenge_method ? ': ' + event.params.code_challenge_method : '')
      if (event.how) return '↙ ' + strings.returned + ': ' + strings.how[event.how]
      return '↙ ' + strings.returned + (event.params && event.params.error ? ': ' + safe(event.params.error) : event.ok ? ': code' : '')
    }
    if (event.type === 'app') return appTitle(event)
    return (event.dir === 'in' ? '← ' : '→ ') + callOf(event)
  }

  /* A screen's message: Screen → what it sent (with the tool it calls), Screen ← what it was sent, or what went wrong in it. */
  function appTitle(event) {
    const said = event.message && event.message.params
    if (event.kind === 'error') {
      if (said && said.kind === 'left') return strings.app + ': ' + strings.appLeft
      const what =
        said && said.kind === 'csp'
          ? fill(strings.appBlocked, { v: safe(wordOf(said.blocked)), d: safe(wordOf(said.directive)) })
          : (said && said.kind === 'rejection' ? strings.appRejection + ': ' : '') + safe(wordOf(said && said.message))
      return strings.app + ': ' + strings.appError + ': ' + what
    }
    const tool = event.method === 'tools/call' && said && said.name ? ' ' + safe(wordOf(said.name)) : ''
    return strings.app + (event.dir === 'in' ? ' → ' : ' ← ') + callOf(event, tool)
  }

  const titleOf = (event, model) => safe(nameOf(event, model))

  const noAnswerWord = (event) => (event.aborted ? strings.ended : strings.noAnswer)
  function sideOf(event) {
    if (event.type === 'http')
      return [
        event.status === null ? strings.busy : event.redirected ? strings.redirected : event.status === 0 ? noAnswerWord(event) : String(event.status),
        event.ms != null ? event.ms + ' ms' : '',
      ]
    if (event.type === 'app' && event.dir === 'in' && event.id != null && event.method !== 'response' && event.method !== 'error')
      return [
        event.reply == null ? strings.busy : event.refused ? strings.appRefused : event.reply.error ? strings.appFailed : strings.appOk,
        event.ms != null ? event.ms + ' ms' : clock(event.at),
      ]
    return ['', clock(event.at)]
  }

  function part(label, ...blocks) {
    const items = blocks.filter(
      (block) =>
        block && block[1] !== undefined && block[1] !== '' && !(typeof block[1] === 'object' && !Array.isArray(block[1]) && !Object.keys(block[1]).length),
    )
    if (!items.length) return null
    return el(
      'div',
      { class: 'mcpi-dbg-part' },
      el('h4', { text: label }),
      items.map(([heading, value]) => [heading ? el('h4', { text: heading }) : null, el('pre', { text: typeof value === 'string' ? value : pretty(value) })]),
    )
  }

  /* The request under its heading, with a button that gives it as a curl command. The command is made when pressed, as the checkbox then says. */
  function withCurl(request, event, carried) {
    const said = el('p', { class: 'mcpi-dbg-curl-said', role: 'status', hidden: true })
    const label = (icon, words) => [lineIcon(icon, 13), el('span', { text: words })]
    const button = el('button', { type: 'button', class: 'mcpi-dbg-curl', title: strings.curlTitle, 'aria-label': strings.curlTitle }, label('copy', 'curl'))
    let restore = 0
    button.addEventListener('click', async () => {
      const { command, places } = toCurl(
        shownOf(event),
        carried.map((entry) => shownOf(entry)),
        { messages: state.messages },
      )
      clearTimeout(restore)
      try {
        await navigator.clipboard.writeText(command)
        said.textContent = places.length ? fill(strings.curlFill, { list: places.join(', ') }) : strings.copied
        said.hidden = false
        button.replaceChildren(...label('check', 'curl'))
        button.classList.add('is-done')
      } catch (_) {
        said.hidden = true
        button.replaceChildren(el('span', { text: '✕ curl' }))
      }
      restore = setTimeout(() => {
        button.replaceChildren(...label('copy', 'curl'))
        button.classList.remove('is-done')
      }, 1500)
    })
    const heading = request.querySelector('h4')
    const head = el('div', { class: 'mcpi-dbg-parthead' })
    heading.replaceWith(head)
    head.append(heading, button)
    head.after(said)
    return request
  }

  function detailOf(event, model, level) {
    const out = []
    const shown = shownOf(event)
    const hint = level === 'fail' || level === 'warn' || level === 'info' ? rowHint(event, model) : ''
    if (hint) {
      const coded = typeof hint === 'object' ? hint : null
      out.push(el('p', { class: 'mcpi-dbg-hint is-' + level }, safe(coded ? hintText(coded, strings) : hint), ' ', helpLink(coded, strings, opts.help)))
    }
    if (event.type === 'http') {
      const request = part(
        strings.request,
        ['', shown.method + ' ' + shown.url],
        [strings.headers, headerText(shown.reqHeaders)],
        [strings.body, shown.request],
      )
      out.push(withCurl(request, event, model.carried.get(event.seq) || []))
      for (const { dir, method, message } of (model.carried.get(event.seq) || []).map(shownOf))
        out.push(part(dir === 'out' ? strings.sent + ': ' + method : strings.received, ['', message]))
      if (event.redirected) out.push(part(strings.response, ['', strings.redirected]))
      else if (event.status === 0) out.push(part(strings.response, ['', noAnswerWord(event) + (shown.error ? ' (' + shown.error + ')' : '')]))
      else if (event.status != null)
        out.push(part(strings.response, ['', String(event.status)], [strings.headers, headerText(shown.resHeaders)], [strings.body, shown.response]))
    } else if (event.type === 'note') {
      if (event.url) out.push(part(strings.request, ['', shown.url]))
      if (event.params) out.push(part(strings.body, ['', shown.params]))
    } else {
      out.push(part(event.dir === 'out' ? strings.sent : strings.received, ['', shown.message]))
      if (event.type === 'app' && event.reply) out.push(part(strings.response, ['', shown.reply]))
    }
    return out
  }

  /* For a failed row: the step's own hint when the row is where a step failed, else the request's. A hint code, or a sentence. */
  function rowHint(event, model) {
    const known = model.judged.hintFor(event)
    if (known) return known
    const flow = model.judged.flow
    if (flow)
      for (const step of flow.steps) if (step.hint && (step.at === event.seq || (step.status === 'warn' && step.events.includes(event.seq)))) return step.hint
    if (model.judged.failure && model.judged.failure.seq === event.seq) return model.judged.failure.hint
    const protocol = protocolOf(model.events)
    if (protocol.fellBack && protocol.probe && protocol.probe.seq === event.seq)
      return { code: protocol.probe.reach === 'cors' ? 'probeBlocked' : 'probe', asked: protocol.probe.asked || MODERN_REVISION }
    if (event.type === 'http' && event.kind === 'mcp' && event.method === 'GET' && !event.ok) return { code: 'noStream', status: event.status || '' }
    if (event.type === 'http' && event.status === 0) return noAnswerHint(event)
    if (event.type === 'app') {
      const appErr = event.reply && event.reply.error
      if (event.why) return strings.why[event.why] || ''
      if (appErr && event.refused) return fill(strings.appRefusedHint, { v: appErr.message })
      return appErr ? 'JSON-RPC ' + appErr.code + ' ' + appErr.message : ''
    }
    const rpcErr =
      event.type === 'rpc'
        ? event.message && event.message.error
        : (model.carried.get(event.seq) || []).map((carried) => carried.message && carried.message.error).find(Boolean)
    if (rpcErr) return 'JSON-RPC ' + rpcErr.code + ' ' + rpcErr.message
    return ''
  }

  /*
   * Which way the protocol is spoken on this connection, and how that was found: server/discover answered (2026-07-28),
   * or it was not and initialize was used. An earlier or older revision is said as what it is, never as a failure.
   */
  let protoSig = null
  /* What came of the server/discover sent first. With no answer there is nothing to quote: the browser blocked it (CORS), or it is not known why. */
  function fellBackText(probe) {
    const asked = probe.asked || MODERN_REVISION
    if (probe.status === 0) return fill(probe.reach === 'cors' ? strings.protoBlocked : strings.protoNoAnswer, { asked })
    const why = [probe.status, probe.error]
      .filter((reason) => reason != null && reason !== '')
      .join(' ')
      .replace(/[.。]\s*$/, '')
    return why ? fill(strings.protoFellBack, { asked, why }) : fill(strings.protoNoAnswer, { asked })
  }
  function drawProtocol(model) {
    const protocol = protocolOf(model.events)
    const sig = JSON.stringify([protocol, trace.learned, lang])
    if (sig === protoSig) return
    protoSig = sig
    protoBox.hidden = !protocol.era
    if (!protocol.era) return
    const how = protocol.era === 'modern' ? strings.protoModern : protocol.fellBack ? safe(fellBackText(protocol.probe)) : strings.protoLegacy
    /* The earlier way is fine, but not said right after what the server can change to be spoken to the newer way. */
    const isBlocked = protocol.fellBack && protocol.probe.reach === 'cors'
    const stands = protocol.level === 'info' && !isBlocked ? strings.protoInfo : protocol.level === 'warn' ? strings.protoWarn : ''
    protoBox.className = 'mcpi-dbg-proto' + (protocol.level ? ' is-' + protocol.level : '')
    protoBox.dataset.era = protocol.era
    protoBox.dataset.level = protocol.level || ''
    protoBox.replaceChildren(
      el('b', { text: safe(fill(strings.protocol, { v: protocol.version || '?' })) }),
      el('span', { text: ' | ' + how + (stands ? ' ' + stands : '') }),
      ...(protocol.fellBack && protocol.probe.seq != null
        ? [' ', el('button', { type: 'button', text: strings.protoShowProbe, onclick: () => show(protocol.probe.seq) })]
        : []),
    )
  }

  function drawFlow(model) {
    const flow = model.judged.flow
    flowBox.hidden = !flow
    /* Drawn again only when a step changed, so what is open or selected in it stays while messages keep coming. */
    const sig = flow ? JSON.stringify([flow.steps, trace.learned, lang]) : ''
    if (sig === flowSig) return
    flowSig = sig
    if (!flow) return
    const failed = flow.failed
    const busy = flow.steps.some((step) => step.status === 'busy')
    const done = flow.steps[7].status === 'ok'
    const summary = failed ? fill(strings.flowStopped, { n: STEP_KEYS.indexOf(failed.key) + 1 }) : done ? strings.flowDone : busy ? strings.flowBusy : ''
    flowBox.className = 'mcpi-dbg-flow' + (failed ? ' is-fail' : '')
    if (flowOpen === null && failed) flowBox.open = true
    const strip = el(
      'span',
      { class: 'mcpi-dbg-strip' },
      flow.steps.map((step, i) => [
        i ? el('i', { text: '›' }) : null,
        el(
          'span',
          {
            class: 'is-' + step.status,
            title: strings.steps[step.key] + ': ' + strings.status[step.status],
            'data-step': step.key,
            'data-status': step.status,
          },
          lineIcon(ICON[step.status], 12),
          strings.short[step.key],
        ),
      ]),
    )
    const list = el(
      'ol',
      { class: 'mcpi-dbg-steps' },
      flow.steps.map((step, i) => {
        const last = step.at != null ? step.at : step.events[step.events.length - 1]
        const name = i + 1 + '. ' + strings.steps[step.key]
        return el(
          'li',
          { class: 'is-' + step.status, 'data-step': step.key },
          mark(step.status),
          el(
            'span',
            null,
            last != null ? el('button', { type: 'button', text: name, onclick: () => show(last) }) : name,
            el('small', { class: 'is-' + step.status, text: ': ' + (step.how ? strings.how[step.how] : strings.status[step.status]) }),
          ),
          step.hint ? el('p', { class: 'is-' + step.status }, safe(hintText(step.hint, strings)), ' ', helpLink(step.hint, strings, opts.help)) : null,
        )
      }),
    )
    flowBox.replaceChildren(
      el(
        'summary',
        null,
        el('span', { text: strings.flow }),
        el('small', { class: failed ? 'is-fail' : done ? 'is-ok' : 'is-info', text: summary ? ': ' + summary : '' }),
        strip,
      ),
      list,
    )
  }

  function logText() {
    const model = buildModel()
    /* Hidden before it is written as text: there, a quote or a backslash in a secret no longer looks the same. */
    const kept = model.events.filter((event) => keep(event, model)).map(shownOf)
    return safe(toLog(kept, { messages: state.messages }))
  }

  function refresh() {
    const model = buildModel()
    drawProtocol(model)
    drawFlow(model)
    appPill.hidden = !model.events.some((event) => event.type === 'app')
    if (appPill.hidden && state.filter === 'app') state.filter = 'all'
    for (const pillButton of root.querySelectorAll('.mcpi-dbg-pill'))
      pillButton.setAttribute(
        'aria-pressed',
        String(state[pillButton.dataset.filter ? 'filter' : 'mode'] === (pillButton.dataset.filter || pillButton.dataset.mode)),
      )
    note.hidden = !state.messages
    logPre.hidden = state.mode !== 'log'
    rows.hidden = state.mode !== 'list'
    if (state.mode === 'log') {
      logPre.textContent = logText() || strings.empty
      return
    }
    const shown = model.list.filter((event) => keep(event, model)).reverse()
    if (!shown.length) {
      drawn.clear()
      rows.replaceChildren(el('p', { class: 'mcpi-dbg-empty', text: model.events.length ? strings.none : strings.empty }))
      return
    }
    const want = shown.map((event) => {
      const level = levelOf(event, model)
      const [status, right] = sideOf(event)
      const title = titleOf(event, model)
      const hit = state.hit === event.seq
      const sig = JSON.stringify([
        level,
        status,
        right,
        title,
        hit,
        event.reach,
        event.error,
        event.response === undefined,
        (model.carried.get(event.seq) || []).map((carried) => carried.seq),
        rowHint(event, model),
        trace.learned,
        lang,
      ])
      const previous = drawn.get(event.seq)
      if (previous && previous.sig === sig) return previous
      /* A row drawn again (its answer came) stays as the person left it: the toggle event of a row just opened may not have fired yet. */
      if (previous && previous.el.open) state.open.add(event.seq)
      const row = el(
        'details',
        { class: 'mcpi-dbg-row is-' + level + (hit ? ' is-hit' : ''), 'data-seq': String(event.seq), 'data-level': level, open: state.open.has(event.seq) },
        el(
          'summary',
          null,
          mark(level),
          el('code', { text: title }),
          el('span', { class: 'is-' + (level === 'fail' ? 'fail' : 'info'), text: status }),
          el('span', { text: right }),
        ),
      )
      /* Details are drawn when opened: a long session has many rows. */
      const fillIn = () => {
        if (row.childElementCount < 2) row.append(...detailOf(event, model, level).filter(Boolean))
      }
      if (row.open) fillIn()
      row.addEventListener('toggle', () => {
        if (row.open) {
          state.open.add(event.seq)
          fillIn()
        } else state.open.delete(event.seq)
      })
      return { seq: event.seq, sig, el: row }
    })
    drawn.clear()
    for (const drawnRow of want) drawn.set(drawnRow.seq, drawnRow)
    /* Put in order with as few moves as it takes: rows already in place are not touched (focus, selection and scroll in them stay). */
    let at = rows.firstChild
    for (const drawnRow of want) {
      if (drawnRow.el === at) at = at.nextSibling
      else rows.insertBefore(drawnRow.el, at)
    }
    while (at) {
      const next = at.nextSibling
      at.remove()
      at = next
    }
  }

  function show(seq) {
    if (seq == null) return
    /* A message folded into its request is shown by opening that request. */
    const target = trace.events.find((other) => other.seq === seq)
    if (target && target.type === 'rpc') {
      const request = target.dir === 'in' && target.to != null ? trace.events.find((other) => other.seq === target.to) : target
      if (request && request.http != null && trace.events.some((other) => other.seq === request.http)) seq = request.http
    }
    state.mode = 'list'
    state.open.add(seq)
    state.hit = seq
    refresh()
    const find = () => rows.querySelector('[data-seq="' + seq + '"]')
    /* Filtered out (a step that only warned, under Errors only): show everything, so the press always lands. */
    if (!find() && state.filter !== 'all') {
      state.filter = 'all'
      refresh()
    }
    const row = find()
    if (row && row.scrollIntoView) row.scrollIntoView({ block: 'center' })
  }
  function showFailure() {
    const failure = judge(trace.events).failure
    if (failure) show(failure.seq)
    else refresh()
  }

  function setLang(next) {
    lang = next
    Object.assign(strings, stringsOf({ ...opts, lang }))
    rewrite(root)
    refresh()
  }

  const off = onChange(trace, refresh)
  refresh()
  return { el: root, show, showFailure, refresh, setLang, destroy: off }
}

export function debugNotice(trace, opts = {}) {
  addStyle(opts.root)
  const strings = stringsOf(opts)
  const title = el('b')
  const detail = el('span')
  const helpAnchor = el('a', { class: 'mcpi-dbg-help', target: '_blank', rel: 'noreferrer', text: () => strings.help, hidden: true })
  const button = el('button', { type: 'button' }, lineIcon('bug', 15), el('span', { text: () => strings.showDebug }))
  const moreText = el('span', { class: 'mcpi-dbg-more', hidden: true })
  const sentences = el('p', null, title, detail, ' ', helpAnchor, moreText)
  const box = el('div', { class: 'mcpi-dbg-notice', role: 'alert', hidden: true }, lineIcon('warn', 18), sentences, button)
  let seq = null
  let act = null
  /* Drawn again only when it says something else: the trace changes under a button that has the focus. */
  function showAct(next) {
    const isSame = act && next && act.icon === next.icon && act.words === next.words && act.text === next.text
    act = next
    if (isSame) return
    while (button.nextSibling) button.nextSibling.remove()
    moreText.textContent = (next && next.text) || ''
    moreText.hidden = !moreText.textContent
    if (!next) return
    box.append(el('button', { type: 'button' }, lineIcon(next.icon, 15), el('span', { text: next.words })))
    box.lastChild.addEventListener('click', () => act.press())
  }
  button.addEventListener('click', () => {
    if (opts.onShow) opts.onShow(seq)
  })
  function refresh() {
    const active = opts.active ? opts.active() : true
    const failure = judge(trace.events).failure
    const reason = opts.reason ? opts.reason() : ''
    const text = reason ? { title: strings.failed, detail: reason } : failure ? failureText(failure, strings) : null
    const fallback = opts.fallback ? opts.fallback() : ''
    seq = failure ? failure.seq : null
    if (!active || (!text && !fallback)) {
      box.hidden = true
      showAct(null)
      return
    }
    title.textContent = trace.scrub(text ? text.title : fallback)
    detail.textContent = trace.scrub(text ? text.detail || (fallback && fallback !== text.title ? fallback : '') : '')
    const href = failure && !reason ? helpHref(failure.hint, opts.help) : ''
    helpAnchor.hidden = !href
    if (href) helpAnchor.href = href
    showAct((opts.act && opts.act()) || null)
    box.hidden = false
  }
  function setLang(lang) {
    Object.assign(strings, stringsOf({ ...opts, lang }))
    rewrite(box)
    refresh()
  }
  const off = onChange(trace, refresh)
  refresh()
  return { el: box, refresh, setLang, destroy: off }
}

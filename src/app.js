/*
 * MCP Inspector Web: an MCP client that runs entirely in the browser.
 * It connects through the official SDK (@modelcontextprotocol/client). Pinned servers come from options.servers,
 * anything else is found in the official MCP Registry or added by address.
 * Covers: Streamable HTTP, Tools, Prompts, Resources, templates, completion, Ping, server notifications,
 * resource subscriptions, cancelling a request, elicitation, header tokens and OAuth with PKCE.
 * Not covered, since this is a web page: stdio servers, servers that do not allow CORS, and the older HTTP+SSE transport.
 * Sampling and roots are not declared. README.md lists these with what to use instead.
 *
 * This file holds the page state (servers, connections, the open server and tab) and lays the parts out:
 *   lib.js       logic with no UI          conn.js      one connection
 *   oauth.js     OAuth storage             form.js      inputs from a JSON Schema
 *   output.js    the answer box            panes.js     tool, prompt, resource and History panes
 *   cards.js     server cards              registry.js  the MCP Registry panel
 *   header-rows.js   the header token fields, one row per header
 *   oauth-client-fields.js   the OAuth client made beforehand: client ID, scope and secret
 *   share.js     links into the page        add-to-ai.js     add a server to an AI client (stands alone)
 *   qr.js        a QR code                  qr-card.js       a picture of a link with its QR code (stands alone)
 *   trace.js     what a connection did      debug.js     draws it: the Debug tab and the failure notice (stands alone)
 *
 *   mount(root, options)   see README.md for every option; returns { destroy() }
 */
import { Conn } from './conn.js'
import { STRINGS } from './strings.js'
import { rowEnd, h, infoNote, iconButton, removeButton, setLabel } from './dom.js'
import { lineIcon } from './icons.js'
import { oauthStore } from './oauth.js'
import { form } from './form.js'
import { panes } from './panes.js'
import { historyStore } from './history.js'
import { cardOf } from './cards.js'
import { instructionsView, foldView } from './instructions.js'
import { openSharePopup, sharePrefs } from './share-popup.js'
import { clientTarget, PICK, TRY } from './badge.js'
import { registryPanel } from './registry.js'
import {
  linkOf,
  readLink,
  registryEntry,
  mergeQuery,
  withoutKeys,
  pageLink,
  RETURN_KEYS,
  handoffStore,
  PICK_CLIENT,
  toolQuery,
  linkValues,
  TOOL_LINK_MAX,
} from './share.js'
import { openAddToAi, clientsFor } from './add-to-ai.js'
import { qrCardView } from './qr-card.js'
import { debugView, debugNotice, tripStore, maskedUrl } from './debug.js'
import {
  CAP,
  REGISTRY,
  STORE_PREFIX,
  storageOr,
  hostOf,
  cleanUrl,
  isPrivateAddress,
  isLoopbackAddress,
  pushFront,
  filled,
  loadStore,
  saveStore,
  explainError,
  registryCard,
  isActive,
  revisionNote,
  serverLinks,
  headerNamesOf,
  repositoryIcon,
  needOf,
  oauthClientOf,
  addressToOpen,
  looksLikeCredential,
  fillWords,
  layoutOf,
  pinnedServers,
} from './lib.js'
import { isPrivateFromPublic } from './address.js'
import { headerRows } from './header-rows.js'
import { oauthClientFields } from './oauth-client-fields.js'

/* The last tab is the debugger: every HTTP request and JSON-RPC message, and the OAuth flow. Its key stays 'history'. */
const TABS = [
  ['tools', 'Tools', 'tool'],
  ['prompts', 'Prompts', 'chat'],
  ['resources', 'Resources', 'page'],
  ['history', 'Debug', 'bug'],
]
const LEVELS = ['debug', 'info', 'notice', 'warning', 'error', 'critical', 'alert', 'emergency']

export function mount(root, options) {
  const cfg = Object.assign(
    {
      lang: 'en',
      servers: [],
      featured: null,
      registry: REGISTRY,
      layout: null,
      storagePrefix: STORE_PREFIX,
      clientInfo: null,
      oauth: {},
      syncUrl: true,
      pageUrl: null,
      badgeBase: null,
      card: {},
      cardUi: {},
      history: true,
      appFrame: null,
    },
    options,
  )
  const ui = Object.assign({}, STRINGS.en, STRINGS[cfg.lang], cfg.ui)
  /* The blocks to show and their order, read once here. The inspector itself opens under the card pressed, wherever that is. */
  const layout = layoutOf(cfg.layout, { registry: Boolean(cfg.registry) })
  const storagePrefix = cfg.storagePrefix
  root.classList.add('mcpi')

  /* Where the browser refuses storage, these are kept in memory: the page still works, and forgets on reload. */
  const local = storageOr(() => localStorage)
  const session = storageOr(() => sessionStorage)
  const explain = (error, oauth) => explainError(error, oauth, ui)
  /* The sign-in recorded so far goes into storage as the page leaves for the authorization page, and is read back on return (secrets already hidden). */
  const trip = tripStore(local, storagePrefix)
  /* The calls run here, with their answers, in IndexedDB (secrets hidden). options.history: false keeps none. */
  const callHistory = cfg.history === false ? null : historyStore(storagePrefix)
  const onRedirect = (server, url, leaving) => {
    const connection = conns[server.key]
    if (!connection) return
    connection.trace.redirect(url, { held: !leaving })
    if (leaving) trip.save(server.url, connection.trace.export())
  }
  /* Servers whose sign-in button was just pressed: only their connect may leave for the authorization page. */
  const pressedSignIn = new Set()
  const auth = oauthStore({
    prefix: storagePrefix,
    oauth: cfg.oauth,
    local,
    session,
    page: location,
    onRedirect,
    allowRedirect: (server) => pressedSignIn.has(server.key) && current === server,
  })
  /* A server's link, with the AI app and the tool a link named while they still wait, so a reload before then keeps them. */
  const addressQuery = (server) => {
    const call = toolCalls.peek(server.url)
    const to = handoff.peek(server.url)
    return linkOf(server) + (to ? '&to=' + encodeURIComponent(to) : '') + (call ? toolQuery(call.tool, call.values) : '')
  }
  /*
   * The page's address, kept in step with what is open. With syncUrl: false the host page owns its address: nothing is written,
   * and only what an authorization server put on it coming back (code, state) is taken off.
   */
  const setQuery = (nextQuery) => {
    try {
      const search = cfg.syncUrl ? mergeQuery(location.search, nextQuery) : withoutKeys(location.search, RETURN_KEYS)
      if (search !== location.search) history.replaceState(null, '', location.pathname + search + location.hash)
    } catch (error) {
      /* ignore */
    }
  }

  /* Servers: pinned (options.servers) + added by address (mine) + recently viewed (recent). The last two keep CAP each in this browser. */
  /* Header token values live in sessionStorage and go when the tab closes; the list of servers in localStorage has none. */
  const stored = loadStore(local, storagePrefix, session)
  const fromStore = (kind) => (server) => Object.assign({}, server, { key: server.url, custom: true, kind })
  /* options.servers is the list, or the address of a JSON file with it, fetched below. */
  const serversUrl = typeof cfg.servers === 'string' ? cfg.servers : ''
  let servers = (Array.isArray(cfg.servers) ? cfg.servers : [])
    .map((server) => Object.assign({ custom: false }, server))
    .concat(stored.mine.map(fromStore('mine')), stored.recent.map(fromStore('recent')))
  const ofKind = (kind) => servers.filter((server) => server.kind === kind)
  const save = () => saveStore(local, { mine: ofKind('mine'), recent: ofKind('recent') }, storagePrefix, session)
  /* A token an earlier version left in localStorage: saving again takes it out of there. */
  if (stored.moved) save()
  const hooks = {
    onLog: (connection) => logChanged(connection),
    onListsChanged: (connection) => listsChanged(connection),
    onElicit: (connection, params, signal) => elicit(connection, params, signal),
    onElicitComplete: (connection, elicitationId) => elicitComplete(connection, elicitationId),
    authProvider: (server) => auth.provider(server),
    hasTokens: (server) => auth.hasTokens(server),
    explain,
    clientInfo: cfg.clientInfo,
    apps: Boolean(cfg.appFrame),
  }
  const newConn = (server) => new Conn(server, hooks)
  const conns = {}
  const views = {}
  const notices = {}
  const viewOf = (connection) =>
    views[connection.server.key] ||
    (views[connection.server.key] = debugView(connection.trace, { lang: cfg.lang, ui: cfg.debugUi, help: cfg.debugHelp, url: connection.server.url }))
  const noticeOf = (connection) =>
    notices[connection.server.key] ||
    (notices[connection.server.key] = debugNotice(connection.trace, {
      lang: cfg.lang,
      ui: cfg.debugUi,
      help: cfg.debugHelp,
      active: () => connection.state === 'failed',
      fallback: () => connection.error,
      onShow: (seq) => {
        if (!current || conns[current.key] !== connection) return
        selectTab('history')
        viewOf(connection).show(seq)
      },
    }))
  const data = {}
  let current = null
  let tab = 'tools'
  /* Set by destroy(): what was still on its way (a registry answer, a fetched link) opens nothing after that. */
  let destroyed = false
  /* The item the pane shows, so a list that changed redraws only the list when that item is still the same. */
  let shownItem = null
  let shownKey = ''
  /* A link with &to=<client>: once that server connects here, it goes on to that AI client (the add-to-ai popup, its one-click link tried at once). */
  const handoff = handoffStore(session, storagePrefix + ':handoff')
  /* A link with &tool=: that tool opens, with the link's values, once its server lists it. */
  const toolCalls = handoffStore(session, storagePrefix + ':tool')

  const instructions = instructionsView()
  const about = foldView({ label: ui.about, className: 'mcpi-about' })
  const el = {
    servers: h('div', { class: 'mcpi-servers' }),
    /* The blocks the layout puts after the registry. */
    serversAfter: h('div', { class: 'mcpi-servers' }),
    name: h('h2'),
    url: h('code'),
    links: h('p', { class: 'mcpi-links', hidden: true }),
    arrival: h('div', { class: 'mcpi-arrival', role: 'status', hidden: true }),
    status: h('span', { class: 'mcpi-status' }),
    info: h('p', { class: 'mcpi-info' }),
    proto: h('p', { class: 'mcpi-proto-note', hidden: true }),
    tabs: h('div', { class: 'mcpi-tabs', role: 'tablist' }),
    list: h('nav', { class: 'mcpi-list' }),
    select: h('select', { class: 'mcpi-select', 'aria-label': ui.labelItems }),
    pane: h('section', { class: 'mcpi-pane' }),
    asks: h('div', { class: 'mcpi-asks' }),
    alert: h('div', { class: 'mcpi-alert' }),
    auth: h('div', { class: 'mcpi-auth', hidden: true }),
    level: h(
      'select',
      { class: 'mcpi-level', 'aria-label': ui.labelLogLevel, hidden: true },
      LEVELS.map((level) => h('option', { value: level, text: 'log: ' + level, selected: level === 'info' })),
    ),
  }
  const main = h('div', { class: 'mcpi-main', hidden: true })

  const conn = () => conns[current.key]
  const snap = () => data[current.key]
  const pane = panes({ cfg, ui, current: () => current, conn, snap, connect: ready, renderHead, explain, history: callHistory, shareTool })

  function logChanged(connection) {
    if (!current || conns[current.key] !== connection) return
    if (tab === 'history') {
      connection.unseen = 0
      showDebug(connection)
    } else if (el.tabs.firstChild) renderTabs()
  }

  async function listsChanged(connection) {
    if (!connection.client) return
    try {
      const lists = await connection.lists(connection.client)
      data[connection.server.key] = Object.assign({}, data[connection.server.key], lists)
      if (current && conns[current.key] === connection && tab !== 'history') selectTab(tab, el.pane.dataset.item, true)
    } catch (error) {
      /* keep the old lists */
    }
  }

  /* The questions a server is asking, per connection: answered with cancel when it reconnects or is removed, so no box answers a dead request. */
  const asking = new Map()
  const endAsks = (connection) => {
    for (const done of [...(asking.get(connection) || [])]) done({ action: 'cancel' })
  }
  function elicit(connection, params, signal) {
    return new Promise((resolve) => {
      const openAsks = asking.get(connection) || asking.set(connection, new Set()).get(connection)
      let answered = false
      const answer = (result) => {
        answered = true
        resolve(result)
      }
      /* Takes the box away, answering with result when nothing was answered yet. */
      const done = (result) => {
        if (!openAsks.delete(done)) return
        /* A box that goes with the keyboard in it hands it back to the item it was asked from, not to the top of the page. */
        const hadFocus = box.contains(document.activeElement)
        box.remove()
        const run = hadFocus && el.pane.querySelector('.mcpi-run')
        /* While the call still runs, Run is off and Cancel stands beside it. */
        if (run) (run.disabled ? run.nextElementSibling : run).focus({ preventScroll: true })
        answer(result)
      }
      const atAddress = params.mode === 'url'
      if (atAddress) done.elicitationId = params.elicitationId
      openAsks.add(done)
      if (signal) {
        const takenBack = () => {
          if (!answered) done({ action: 'cancel' })
        }
        if (signal.aborted) queueMicrotask(takenBack)
        else signal.addEventListener('abort', takenBack, { once: true })
      }
      const title = h('p', { class: 'mcpi-label', text: 'Elicitation: ' + connection.server.name })
      const head = h('div', { class: 'mcpi-ask-head' }, title)
      const box = h(
        'div',
        { class: 'mcpi-ask', role: 'group', 'aria-label': ui.labelAsk },
        head,
        h('p', { class: 'mcpi-ask-msg', text: params.message || ui.elicit }),
        atAddress ? addressQuestion(params, head, answer, done) : formQuestion(params, done),
      )
      el.asks.append(box)
      box.scrollIntoView({ block: 'nearest' })
    })
  }

  /* The server says what it asked for at an address is finished: its box goes. One still waiting for an answer is cancelled, not accepted. */
  function elicitComplete(connection, elicitationId) {
    for (const done of [...(asking.get(connection) || [])]) if (done.elicitationId === elicitationId) done({ action: 'cancel' })
  }

  const refusals = (done) => [
    iconButton('ban', 'Decline', { class: 'mcpi-btn', onclick: () => done({ action: 'decline' }) }),
    iconButton('close', 'Cancel', { class: 'mcpi-btn', onclick: () => done({ action: 'cancel' }) }),
  ]

  function formQuestion(params, done) {
    const elicitForm = form(params.requestedSchema, ui)
    for (const formField of elicitForm.fields) {
      if (!looksLikeCredential(formField.name)) continue
      const warning = h('p', { id: formField.input.id + '-secret', class: 'mcpi-hint is-shown is-warn mcpi-ask-secret', text: ui.askSecret })
      formField.el.lastChild.append(warning)
      formField.input.setAttribute('aria-describedby', warning.id)
    }
    const accept = iconButton('check', 'Accept', {
      class: 'mcpi-run',
      onclick: () => {
        let content
        try {
          content = elicitForm.values()
        } catch (error) {
          return
        }
        done({ action: 'accept', content })
      },
    })
    return [elicitForm.el, h('div', { class: 'mcpi-actions' }, accept, refusals(done))]
  }

  /* Nothing is loaded from the address before Open is pressed: it is only written out. */
  function addressQuestion(params, head, answer, done) {
    let answered = false
    const address = addressToOpen(params.url)
    const note = h('p', {
      class: 'mcpi-hint is-shown mcpi-ask-note' + (address.openable ? '' : ' is-warn'),
      role: 'status',
      text: address.openable ? ui.askUrl : ui.askUrlNotHttps,
    })
    const actions = h('div', { class: 'mcpi-actions' })
    const opened = () => {
      if (answered) return
      answered = true
      answer({ action: 'accept' })
      /* A server of the 2026 revision gives no id, so it has no way to say it is finished. */
      note.textContent = params.elicitationId ? ui.askUrlWaiting : ui.askUrlOpened
      actions.remove()
      const close = removeButton(ui.close, { class: 'mcpi-ask-close' })
      close.addEventListener('click', () => done({ action: 'cancel' }))
      head.append(close)
      /* The pressed button is gone: the keyboard goes on from the one that closes the box. */
      close.focus()
    }
    /*
     * A link rather than window.open: a link the person presses is never held back as a pop-up, so "opened" is true when it is said,
     * and hovering it shows where it goes. A middle click opens it too.
     */
    const link = address.openable
      ? h(
          'a',
          { class: 'mcpi-run mcpi-ask-open', href: address.href, target: '_blank', rel: 'noopener noreferrer' },
          lineIcon('external', 15),
          h('span', { text: 'Open' }),
        )
      : null
    if (link) {
      link.addEventListener('click', opened)
      link.addEventListener('auxclick', (event) => event.button === 1 && opened())
    }
    actions.append(...[link, ...refusals(done)].filter(Boolean))
    const namedWarning = address.named
      ? h('p', { class: 'mcpi-hint is-shown is-warn mcpi-ask-named', text: fillWords(ui.askUrlNamed, { v: address.host }) })
      : null
    return [h('p', { class: 'mcpi-ask-url' }, address.before, h('b', { text: address.host }), address.after), namedWarning, note, actions]
  }

  const itemsOf = (key) => {
    const snapshot = snap()
    if (!snapshot) return []
    return key === 'resources' ? (snapshot.resources || []).concat(snapshot.templates || []) : snapshot[key] || []
  }
  const nameOf = (item) => item.name || item.uri || item.uriTemplate

  function debugMark() {
    const connection = conn()
    if (!connection) return null
    if (connection.state === 'failed') return h('i', { class: 'is-bad', text: '!', title: connection.error })
    return connection.unseen ? h('i', { class: 'is-new', text: connection.unseen }) : null
  }
  function renderTabs() {
    el.tabs.replaceChildren(
      ...TABS.map(([tabKey, label, icon]) =>
        h(
          'button',
          {
            type: 'button',
            class: 'mcpi-tab' + (tabKey === tab ? ' is-on' : ''),
            role: 'tab',
            'aria-selected': tabKey === tab ? 'true' : 'false',
            onclick: () => selectTab(tabKey),
          },
          lineIcon(icon, 15),
          h('span', null, label, tabKey === 'history' ? debugMark() : h('i', { text: itemsOf(tabKey).length })),
        ),
      ),
    )
  }

  /* The view keeps itself current, so it is only put in place, not drawn again on each message. */
  function showDebug(connection) {
    const view = viewOf(connection)
    if (el.pane.firstChild !== view.el || el.pane.childNodes.length !== 1) el.pane.replaceChildren(view.el)
  }

  /* keepPane: when the item kept is still there and unchanged, only the list is drawn again (what was typed and shown stays). */
  function selectTab(key, keep, keepPane) {
    tab = key
    renderTabs()
    const body = el.pane.parentNode
    body.classList.toggle('is-wide', key === 'history')
    if (key === 'history') {
      conn().unseen = 0
      renderTabs()
      el.list.replaceChildren()
      el.select.replaceChildren()
      shownItem = null
      showDebug(conn())
      return
    }
    const all = itemsOf(key)
    if (!all.length) {
      body.classList.add('is-wide')
      el.list.replaceChildren()
      el.select.replaceChildren()
      const connection = conn()
      /* A failure is said once, in the notice under the server's name. */
      shownItem = null
      el.pane.replaceChildren(
        h('p', {
          class: 'mcpi-empty' + (connection.state === 'connecting' ? ' mcpi-busy' : ''),
          text: connection.state === 'connecting' ? ui.connecting : ui.empty,
        }),
      )
      return
    }
    const linked = key === 'tools' ? toolCalls.peek(current.url) : null
    const sought = linked ? linked.tool : keep
    const wanted = sought != null ? all.findIndex((item) => nameOf(item) === sought) : -1
    const mark = (i) => {
      ;[...el.list.children].forEach((button, index) => button.classList.toggle('is-on', index === i))
      el.select.selectedIndex = i
    }
    const pick = (i) => {
      mark(i)
      el.pane.dataset.item = nameOf(all[i])
      shownItem = all[i]
      shownKey = current.key
      /* Once only: a tool the server does not have is dropped here too. */
      const call = key === 'tools' ? toolCalls.take(current.url) : null
      if (call && cfg.syncUrl) setQuery(addressQuery(current))
      el.pane.replaceChildren(pane[key](all[i], call && call.tool === nameOf(all[i]) ? call.values : null).pane)
      el.pane.scrollTop = 0
      markShare()
    }
    el.list.replaceChildren(...all.map((item, i) => h('button', { type: 'button', class: 'mcpi-pick', text: nameOf(item), onclick: () => pick(i) })))
    el.select.replaceChildren(...all.map((item) => h('option', { text: nameOf(item) })))
    el.select.onchange = () => pick(el.select.selectedIndex)
    if (!linked && keepPane && wanted >= 0 && shownKey === current.key && JSON.stringify(all[wanted]) === JSON.stringify(shownItem)) {
      shownItem = all[wanted]
      mark(wanted)
    } else pick(wanted >= 0 ? wanted : 0)
  }

  function renderHead() {
    if (!current) return
    main.hidden = false
    const connection = conn()
    const snapshot = snap()
    el.name.textContent = current.name
    el.url.textContent = current.url
    /* A server that only wants sign-in has not failed: it waits for the OAuth button or a token. */
    el.status.textContent =
      connection.state === 'connected'
        ? 'Connected'
        : connection.state === 'connecting'
          ? ui.connecting
          : connection.state === 'failed'
            ? connection.needAuth
              ? ui.needSignIn
              : 'Failed'
            : 'Not connected'
    el.status.dataset.state = shownState(connection)
    const info = snapshot && snapshot.info
    const serverInfo = (info && info.serverInfo) || {}
    /* An older protocol revision gets a note, never an error. */
    const rev = info && info.protocolVersion ? revisionNote(info.protocolVersion) : { level: null, missing: [] }
    const protoText =
      !info || !info.protocolVersion
        ? ''
        : rev.level === 'current'
          ? ui.protoCurrent
          : rev.level === 'info'
            ? ui.protoEarlier
            : rev.level === 'warn'
              ? ui.protoOld
              : '{v}'
    const featName = { elicitation: ui.featElicitation, titles: ui.featTitles, annotations: ui.featAnnotations, completions: ui.featCompletions }
    const protoNote =
      rev.level === 'info'
        ? ui.protoInfo
        : rev.level === 'warn'
          ? rev.missing.length
            ? fillWords(ui.protoWarn, { list: rev.missing.map((feature) => featName[feature]).join(', ') })
            : ui.protoWarnNone
          : ''
    /* Between the parts of the server line: a plain bar. */
    const bar = () => document.createTextNode(' | ')
    const parts = info
      ? [
          [serverInfo.name, serverInfo.version].filter(Boolean).join(' ') || null,
          info.protocolVersion
            ? h(
                'span',
                {
                  class: 'mcpi-proto' + (rev.level ? ' is-' + rev.level : ''),
                  'data-level': rev.level || '',
                  'data-era': info.era || '',
                  title: fillWords(protoNote, { v: info.protocolVersion }) || null,
                },
                'protocol ' + fillWords(protoText, { v: info.protocolVersion }),
              )
            : null,
          Object.keys(info.capabilities || {}).join(', ') || null,
        ].filter(Boolean)
      : []
    el.info.replaceChildren(...parts.flatMap((part, i) => (i ? [bar(), part] : [part])))
    el.proto.hidden = !protoNote
    el.proto.className = 'mcpi-proto-note' + (rev.level ? ' is-' + rev.level : '')
    el.proto.textContent = fillWords(protoNote, { v: (info && info.protocolVersion) || '' })
    instructions.show((info && info.instructions) || '')
    about.show(current.desc || '')
    renderLinks()
    for (const card of serverCards()) {
      card.classList.toggle('is-on', card.dataset.key === current.key)
      card.setAttribute('aria-pressed', card.dataset.key === current.key ? 'true' : 'false')
      card.dataset.state = conns[card.dataset.key] ? shownState(conns[card.dataset.key]) : 'idle'
    }
    /* logging/setLevel is of the 2025 revisions only; the modern one has no such request. */
    el.level.hidden = !(connection.state === 'connected' && info && info.capabilities && info.capabilities.logging && info.era !== 'modern')
    ping.title = connection.state === 'connected' && info && info.era === 'modern' ? ui.pingModern : ping.querySelector('span').textContent
    /* A server that once asked for authentication keeps its OAuth button (if it vanished after a failed OAuth, nobody would know what happened). */
    if (connection.needAuth) current.wantsAuth = true
    const wants = connection.needAuth || current.wantsAuth
    /* Headers named by a link (&h=) or by the registry show their fields right away, before any 401. */
    const named = headerNamesOf(current)
    el.auth.hidden = !(current.custom && (wants || connection.state === 'failed' || named.length || current.oauthClient))
    signIn.hidden = !wants
    showClient()
    clientNeeded.hidden = !(connection.state === 'failed' && wants && !current.oauthClient && noRegistration(connection))
    /* What to do next stays by the sign-in controls. What failed and where is the notice above, with its way into Debug. */
    authNote.textContent = connection.state === 'failed' && connection.needAuth ? ui.failAuth : ''
    const notice = noticeOf(connection)
    notice.refresh()
    if (el.alert.firstChild !== notice.el) el.alert.replaceChildren(notice.el)
    /* A server shared for sign-in waits for it: the arrival notice says what to do, so it is not shown as a failure. */
    el.alert.hidden = renderArrival(connection) === 'auth'
    if (el.tabs.firstChild) renderTabs()
    showHeaders(named)
  }

  /*
   * Arriving by a link, one notice under the server's name says where things stand: connecting, connected (and what comes next),
   * shared for OAuth or for header tokens and waiting for them. A failure is the failure notice's. Picking a card shows none.
   */
  let arrival = { key: '', to: '', closed: false, shown: '' }
  /* The notice of a link that waits for a press. It goes when its server is connected by any button, or taken off the list. */
  let holdNote = { server: null, el: null }
  function dropHoldNote(server) {
    if (!server || holdNote.server !== server) return
    holdNote.el.remove()
    holdNote = { server: null, el: null }
  }
  /* What a notice says of the tool the link names, before the server is connected. */
  const toolNext = (words) => [words, arrival.tool ? fillWords(ui.arriveToolNext, { tool: arrival.tool }) : ''].filter(Boolean).join(' ')
  function arrivalOf(connection) {
    if (connection.state === 'connected') {
      const snapshot = snap() || {}
      const counts = fillWords(ui.arriveCounts, {
        t: (snapshot.tools || []).length,
        p: (snapshot.prompts || []).length,
        r: (snapshot.resources || []).length + (snapshot.templates || []).length,
      })
      const client = arrival.to && arrival.to !== PICK_CLIENT && clientsFor({ url: current.url }).find((candidate) => candidate.id === arrival.to)
      const next = client ? fillWords(ui.arriveNext, { c: client.label }) : arrival.to ? ui.arriveNextAny : ''
      if (!arrival.tool) return { kind: 'ok', icon: 'check', title: ui.arriveOk, words: [counts, next].filter(Boolean).join(' ') }
      const listed = (snapshot.tools || []).find((tool) => tool.name === arrival.tool)
      /* The tool may have changed since the link was made: it is said to be filled only if it still has one of the inputs. */
      const filled = !!listed && arrival.inputs.some((input) => Object.hasOwn((listed.inputSchema && listed.inputSchema.properties) || {}, input))
      const toolWords = fillWords(listed ? (filled ? ui.arriveToolFilled : ui.arriveTool) : ui.arriveToolMissing, { tool: arrival.tool })
      return { kind: listed ? 'ok' : 'warn', icon: listed ? 'check' : 'warn', title: ui.arriveOk, words: [toolWords, next].filter(Boolean).join(' ') }
    }
    if (connection.state !== 'failed') return { kind: 'wait', title: ui.arriveWait, words: '' }
    if (!connection.needAuth) return null
    /* A link that asked for OAuth is announced as OAuth, though the registry may name a key the server also takes. */
    const names = arrival.oauth && !(current.authHeaders || []).length ? [] : headerNamesOf(current)
    if (names.length) {
      const empty = names.filter((name) => !(current.headers || {})[name])
      if (!empty.length) return null
      const button = { icon: 'down', words: ui.arriveToFields, press: showFields }
      const words = toolNext(fillWords(ui.arriveHeaderNext, { list: empty.join(', ') }))
      return { kind: 'auth', icon: 'key', title: ui.arriveHeader, words, button }
    }
    if (clientFields.missing()) {
      return {
        kind: 'auth',
        icon: 'key',
        title: ui.arriveOauth,
        words: toolNext(ui.arriveSecretNext),
        button: { icon: 'down', words: ui.arriveToSecret, press: clientFields.focusSecret },
      }
    }
    return {
      kind: 'auth',
      icon: 'key',
      title: ui.arriveOauth,
      words: toolNext(ui.arriveOauthNext),
      button: { icon: 'key', words: ui.oauthBtn, press: () => signIn.click() },
    }
  }
  /* Drawn again only when what it says changes, so a screen reader hears each change once. Returns its kind. */
  function renderArrival(connection) {
    const notice = current && arrival.key === current.key && !arrival.closed ? arrivalOf(connection) : null
    const shown = notice ? notice.kind + notice.title + notice.words : ''
    el.arrival.hidden = !notice
    if (shown === arrival.shown) return notice && notice.kind
    arrival.shown = shown
    if (!notice) {
      el.arrival.replaceChildren()
      return null
    }
    el.arrival.className = 'mcpi-arrival is-' + notice.kind
    el.arrival.replaceChildren(
      notice.kind === 'wait' ? h('span', { class: 'mcpi-arrival-spin', 'aria-hidden': 'true' }) : lineIcon(notice.icon, 18),
      h(
        'div',
        { class: 'mcpi-arrival-text' },
        h('b', { text: notice.title }),
        notice.words ? h('p', { text: notice.words }) : null,
        notice.button ? iconButton(notice.button.icon, notice.button.words, { class: 'mcpi-btn', onclick: notice.button.press }) : null,
      ),
      notice.kind === 'wait'
        ? null
        : removeButton(ui.close, {
            class: 'mcpi-arrival-close',
            onclick: () => {
              arrival.closed = true
              renderHead()
            },
          }),
    )
    return notice.kind
  }
  /* To the first empty header value, so only the value is left to write. */
  function showFields() {
    const fieldToFill = tokenForm.querySelector('input[aria-invalid]') || tokenForm.querySelector('input')
    fieldToFill.scrollIntoView({ block: 'center' })
    fieldToFill.focus()
  }

  /*
   * A row for each header the server is sent, its value when there is one. They are written again only when that changes
   * (another server, a save), so what is being typed into the other rows stays.
   */
  let headersShown = ''
  function showHeaders(names) {
    const rows = names.map((name) => ({ name, value: (current.headers || {})[name] || '', need: needOf(current, name), asked: true }))
    const shown = current.key + JSON.stringify(rows)
    if (shown === headersShown || tokenRows.editing()) return
    headersShown = shown
    tokenRows.set(rows)
    showMissing()
  }
  function showMissing() {
    const missing = tokenRows.missing()
    headersMissing.hidden = !missing.length
    headersMissing.textContent = fillWords(ui.headersEmpty, { n: missing.length, list: missing.join(', ') })
  }

  function renderLinks() {
    const links = serverLinks(current)
    const withoutScheme = (url) => url.replace(/^https:\/\//, '').replace(/\/+$/, '')
    const link = (icon, words, url) =>
      h(
        'a',
        { href: url, target: '_blank', rel: 'noopener', class: 'mcpi-link', title: words + ': ' + url },
        lineIcon(icon, 14),
        h('span', { text: withoutScheme(url) }),
      )
    el.links.replaceChildren(
      ...[links.web ? link('globe', ui.website, links.web) : null, links.repo ? link(repositoryIcon(links.repo), ui.repo, links.repo) : null].filter(Boolean),
    )
    el.links.hidden = !el.links.firstChild
  }

  const pageUrl = () => cfg.pageUrl || location.origin + location.pathname
  const shareLink = (server, more = '') => pageLink(pageUrl(), linkOf(server) + more)
  /* &to= joins the server's own keys, not the end of the address: a page address with a #part would otherwise take it into the fragment. */
  const connectLinkOf = (server, clientId) => pageLink(pageUrl(), linkOf(server) + '&to=' + clientId)
  /* A registry card has no key of its own yet: until it is opened, it is linked as a server added by its registry name. */
  const linkable = (server) => (server.key ? server : { custom: true, id: server.id, url: server.url, hint: server.hint, needs: server.needs })
  /*
   * An address with a key in its path or query (as some hosted servers give out) is the link itself when the link is ?u=<address>:
   * the link's place says so, and has no badges, which are for a public README.
   */
  const hasSecretInLink = (server) => maskedUrl(server.url) !== server.url && /[?&]u=/.test(linkOf(linkable(server)))
  /* Reachable from a browser: connected, or asking for sign-in (its 401 came back readable). */
  const answered = (connection) => !!connection && (connection.state === 'connected' || (connection.state === 'failed' && !!connection.needAuth))
  const nameOfServer = (server) => server.name || hostOf(server.url)
  /*
   * A link to a server that has not answered here may not answer anyone else either, so sharing waits for it.
   * Both addresses are cleaned: a pinned or registry address is kept as it was written.
   */
  const canShare = (url) => servers.some((server) => cleanUrl(server.url) === cleanUrl(url) && answered(conns[server.key]))
  /* Why a server cannot be shared yet, or '': a link to localhost opens whoever gets it on their own computer, so never. */
  const shareOffWhy = (url) => (isLoopbackAddress(url) ? ui.shareLocal : canShare(url) ? '' : ui.shareWhen)
  function markShare() {
    for (const wrap of root.querySelectorAll('.mcpi-card-wrap')) {
      const button = wrap.querySelector('.mcpi-card-share')
      if (!button) continue
      const why = shareOffWhy(wrap.dataset.url)
      button.disabled = !!why
      button.title = why || ui.shareTip
      button.setAttribute('aria-label', button.title)
    }
    for (const button of root.querySelectorAll('.mcpi-tool-share')) {
      const why = current ? shareOffWhy(current.url) : ui.shareWhen
      button.disabled = !!why
      button.title = why || ui.shareToolTip
      button.setAttribute('aria-label', button.title)
    }
  }
  /* A server waiting for sign-in has answered: it is shown in the warning color, on its card as in the status, never as failed. */
  function shownState(connection) {
    return connection.state === 'failed' && connection.needAuth ? 'auth' : connection.state
  }

  const prefs = sharePrefs(local, storagePrefix)
  /*
   * What openSharePopup (share-popup.js) needs to know of one server and one of its links: the inspector link,
   * or with to, a connect link for that AI app (a client of add-to-ai.js), or for whichever its receiver picks (PICK_CLIENT).
   * With call ({ tool, values }), the inspector link opens that tool with those input texts.
   */
  function shareOf(server, to, call) {
    const linked = linkable(server)
    const name = nameOfServer(server)
    const client = to && to !== PICK_CLIENT ? to : null
    const link = to ? connectLinkOf(linked, client ? client.id : PICK_CLIENT) : shareLink(linked, call ? toolQuery(call.tool, call.values) : '')
    const notes = []
    /* A badge pointing at this computer opens only here, which no one who sees it elsewhere could tell. */
    if (isPrivateAddress(pageUrl())) notes.push({ class: 'mcpi-badge-local', text: fillWords(ui.badgeLocal, { v: hostOf(pageUrl()) }) })
    /* Not secrets, but in the link for anyone who sees it. */
    const tokenHeaders = headerNamesOf({ headers: linked.headers, authHeaders: linked.authHeaders, authHeader: linked.authHeader })
    if (oauthClientOf(linked.oauthClient) && !tokenHeaders.length) notes.push({ class: 'mcpi-share-client', text: ui.shareClientId })
    return {
      name,
      host: hostOf(server.url),
      ui,
      link,
      /* The icon of the button on a card that opens the same screen. */
      icon: to ? 'ai' : 'flask',
      title: client ? fillWords(ui.shareAppTitle, { c: client.label }) : to ? ui.shareAnyTitle : ui.shareTryTitle,
      does: client ? fillWords(ui.shareAppNote, { c: client.label }) : to ? ui.shareAnyNote : ui.shareTryNote,
      badge: client
        ? { target: clientTarget(client), alt: fillWords(ui.badgeAltClient, { v: name, c: client.label }) }
        : to
          ? { target: PICK, alt: fillWords(ui.badgeAltConnect, { v: name }) }
          : { target: TRY, alt: fillWords(ui.badgeAlt, { v: call ? fillWords(ui.badgeAltTool, { tool: call.tool, v: name }) : name }) },
      notes,
      secret: hasSecretInLink(server),
      /* A link to localhost is never shared; one to a private network opens only there. */
      network: isPrivateAddress(server.url) ? ui.shareNetwork : '',
      folder: cfg.badgeBase,
      prefs,
      /* A connect link says on the card where the server is added: the AI app it names, or one's own. options.card is what the site puts on it. */
      qrView: () =>
        qrCardView(
          { link, name, url: maskedUrl(server.url), tools: toolCountOf(server), client: client ? client.label : to ? ui.shareOwnApp : undefined },
          { lang: cfg.lang, ui: cfg.cardUi, card: cfg.card, root },
        ),
      root,
    }
  }
  const showShare = (server, to) => openSharePopup(shareOf(server, to))
  /* A link to one tool of the open server. The popup says first what values go in it, and which are left out. */
  function shareTool(tool, typed) {
    const { carried, leftOut } = linkValues(typed, conn().trace.scrub)
    const share = shareOf(current, '', { tool: tool.name, values: carried })
    openSharePopup({
      ...share,
      title: ui.shareToolTitle,
      does: ui.shareToolNote,
      subject: tool.name,
      carries: { values: carried, leftOut },
      tooLong: share.link.length > TOOL_LINK_MAX ? fillWords(ui.shareToolLong, { n: share.link.length, max: TOOL_LINK_MAX }) : '',
    })
  }

  /* The popup gets the token so it can put it in what is copied; the links it offers never carry one. */
  const addTo = (server, extra) =>
    openAddToAi(
      {
        url: server.url,
        name: server.name,
        id: server.id,
        headers: server.headers,
        headerNames: headerNamesOf(server),
        hint: server.hint,
        oauth: !!server.wantsAuth && !server.headers,
      },
      Object.assign(
        {
          onShare: (client) => showShare(server, client || PICK_CLIENT),
          shareOff: shareOffWhy(server.url),
          lang: cfg.lang,
          ui: cfg.addToAiUi,
          root,
        },
        extra,
      ),
    )
  /* The tool count once listed here, else the one its card gives. */
  const toolCountOf = (server) => {
    const listed = server.key && data[server.key]
    if (listed && Array.isArray(listed.tools)) return listed.tools.length
    return server.counts && typeof server.counts.tools === 'number' ? server.counts.tools : null
  }
  /*
   * Before a request a person pressed for: waits for a connect that is under way (starting another would end it), connects when
   * there is none, and says so when the connection is still not there (overtaken by Reconnect), where sending would fail as if the network had.
   */
  const connecting = {}
  async function ready(server) {
    const connection = conns[server.key]
    while (connection.state === 'connecting' && connecting[server.key]) await connecting[server.key].catch(() => {})
    if (connection.state !== 'connected') await connect(server, true)
    if (connection.state !== 'connected') throw Object.assign(new Error(ui.failRestarted), { restarted: true })
  }

  async function connect(server, quiet, opts) {
    const connection = conns[server.key]
    /* Held servers are never connected on their own (arrive, openDefault), so a connect is the person's press: no longer held. */
    if (server.held) {
      delete server.held
      save()
      dropHoldNote(server)
    }
    connection.state = 'connecting'
    if (current === server) renderHead()
    markShare()
    try {
      connecting[server.key] = connection.connect(opts)
      const live = await connecting[server.key]
      const old = data[server.key] || {}
      data[server.key] = Object.assign({}, old, live)
      /* Connected, so the server is known to answer: now it can go on to the AI client the link named. */
      const to = connection.state === 'connected' && handoff.take(server.url)
      if (to && cfg.syncUrl && current === server) setQuery(addressQuery(server))
      if (to === PICK_CLIENT) setTimeout(() => addTo(server, { verified: true }), 0)
      else if (to) setTimeout(() => addTo(server, { client: to, verified: true, autoOpen: true }), 0)
    } catch (error) {
      /* Overtaken by Reconnect, or closed by remove or destroy: the newer run draws what is right. */
      if (error && error.superseded) return
      markShare()
      if (current === server) {
        renderHead()
        if (!quiet && !itemsOf(tab).length) selectTab(tab)
      }
      throw error
    }
    markShare()
    if (current === server) renderHead()
  }

  /* wrap: the card pressed, when it was pressed in the registry list (the inspector opens under it there). */
  async function select(server, wrap, quiet, hold) {
    if (destroyed) return
    /* The notice of a link is for the server it opened: another one opened, it does not come back. */
    if (arrival.key && arrival.key !== server.key) arrival = { key: '', to: '', closed: false, shown: '' }
    current = server
    pressed = wrap || null
    if (!conns[server.key]) conns[server.key] = newConn(server)
    if (cfg.syncUrl && !quiet) setQuery(addressQuery(server))
    renderHead()
    placeMain()
    selectTab('tools')
    if (hold) return
    if (conns[server.key].state === 'idle' || conns[server.key].state === 'failed') {
      const had = itemsOf('tools').length
      try {
        await connect(server, true)
        if (current === server) {
          renderHead()
          if (!had) selectTab('tools')
          else renderTabs()
        }
      } catch (error) {
        if (current === server && !had) selectTab(tab)
      }
    }
  }

  async function reopen(server, opts) {
    endAsks(conn())
    conn().close()
    const press = !!(opts && opts.oauth && !opts.callback)
    /* A sign-in starts afresh: nothing kept from one that never came back. */
    if (press) {
      pressedSignIn.add(server.key)
      auth.startSignIn(server)
      trip.drop(server.url)
    }
    try {
      await connect(server, true, opts)
    } catch (error) {
      /* shown in head */
    } finally {
      if (press) pressedSignIn.delete(server.key)
    }
    if (current === server) {
      renderHead()
      /* The item open is kept as it is when the server still has it unchanged: what was typed, and a call waiting for this connection. */
      selectTab(tab, el.pane.dataset.item, true)
    }
  }

  /*
   * Servers are laid out as cards. Pressing one opens its inspector right under that card's row, across the whole row:
   * in the person's own cards, or in the registry list when it was pressed there.
   * Rows depend on the width and lists are drawn again, so it is placed again after each of those.
   */
  let pressed = null
  function placeMain() {
    const ownCard = current && serverCards().find((card) => card.dataset.key === current.key)
    const wrap = pressed && pressed.isConnected && !pressed.hidden ? pressed : ownCard ? ownCard.closest('.mcpi-card-wrap') : null
    /* A registry card it opened under is marked as the open one, like the person's own cards. */
    for (const registryButton of root.querySelectorAll('.mcpi-reg'))
      registryButton.classList.toggle('is-on', !main.hidden && registryButton.parentElement === wrap)
    if (!wrap) {
      if (main.previousElementSibling !== el.servers) el.servers.after(main)
      return
    }
    const last = rowEnd(wrap, main)
    if (last.nextElementSibling !== main) last.after(main)
  }
  let placing = 0
  const onResize = () => {
    cancelAnimationFrame(placing)
    placing = requestAnimationFrame(placeMain)
  }
  window.addEventListener('resize', onResize)

  const serverCards = () => [el.servers, el.serversAfter].flatMap((container) => [...container.querySelectorAll('.mcpi-server')])
  function renderServers() {
    const card = (server) => cardOf(server, { ui, onOpen: open, onRemove: remove, onShare: (shared) => showShare(shared), onAdd: addTo })
    const group = (label, list) => [
      h('p', { class: 'mcpi-label' }, label, list[0].custom ? h('span', { text: ' ' + list.length + ' / ' + CAP }) : null),
      h('div', { class: 'mcpi-cards' }, list.map(card)),
    ]
    const pinned = servers.filter((server) => !server.custom)
    const blocks = {
      servers: () => (pinned.length ? group(ui.ours, pinned) : []),
      add: () => [addForm],
      mine: () => (ofKind('mine').length ? group(ui.mine, ofKind('mine')) : []),
      recent: () => (ofKind('recent').length ? group(ui.recent, ofKind('recent')) : []),
    }
    const cut = layout.includes('registry') ? layout.indexOf('registry') : layout.length
    const drawn = (names) => names.filter((name) => blocks[name]).flatMap((name) => blocks[name]())
    el.servers.replaceChildren(...drawn(layout.slice(0, cut)))
    el.serversAfter.replaceChildren(...drawn(layout.slice(cut + 1)))
    if (current) renderHead()
    placeMain()
    markShare()
  }
  function reveal(always, instant) {
    const top = main.getBoundingClientRect().top
    if (!always && top < window.innerHeight * 0.55) return
    main.scrollIntoView({ block: 'start', behavior: instant || window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }
  /*
   * Arriving by a link (?s=, ?r=, ?u=) scrolls to the inspector. When the cards above (the registry list) fill in late, the inspector is
   * pushed down and the view stops halfway (seen in iPhone Safari). If the person has not scrolled meanwhile, align once more after they fill in.
   */
  function revealOnArrival(cardsFilled) {
    let moved = false
    const watching = new AbortController()
    const stop = () => {
      moved = true
      watching.abort()
    }
    for (const eventName of ['wheel', 'touchstart', 'keydown']) window.addEventListener(eventName, stop, { passive: true, signal: watching.signal })
    reveal(true, true)
    Promise.resolve(cardsFilled)
      .catch(() => {})
      .then(() =>
        requestAnimationFrame(() => {
          if (!moved && current) reveal(true, true)
          watching.abort()
        }),
      )
  }
  function open(server, wrap) {
    select(server, wrap)
    reveal(true)
  }

  /*
   * One server is always open. With no link, that is the first well-known one, else the first in the lists; a page that pins servers
   * and gives no featured list of its own opens its first pinned one. After the open one is removed, the lists come first. Either opens quietly: no scrolling, and the address stays as it is. options.openFirst: false turns it off.
   */
  function openDefault(removedUrl) {
    if (destroyed || current || cfg.openFirst === false) return
    const next = servers.find((server) => server.url !== removedUrl && !server.held)
    const ownFirst = cfg.featured == null && servers.some((server) => !server.custom)
    const firstKnown = !ownFirst && registry && registry.first()
    if (firstKnown && firstKnown.card.url !== removedUrl && (!removedUrl || !next)) {
      const server = add(firstKnown.card.url, 'recent', cardMeta(firstKnown.card))
      if (server) select(server, firstKnown.wrap && firstKnown.wrap.isConnected ? firstKnown.wrap : null, true)
    } else if (next) select(next, null, true)
  }

  function forget(server) {
    dropHoldNote(server)
    if (conns[server.key]) {
      endAsks(conns[server.key])
      asking.delete(conns[server.key])
      conns[server.key].close()
    }
    for (const widget of [views[server.key], notices[server.key]]) if (widget) widget.destroy()
    delete conns[server.key]
    delete connecting[server.key]
    delete data[server.key]
    delete views[server.key]
    delete notices[server.key]
  }

  function remove(server) {
    /* Closed before its connection goes: renderHead reads the connection of the open server. */
    if (current === server) {
      current = null
      main.hidden = true
      setQuery('')
    }
    const none = !current
    forget(server)
    trip.drop(server.url)
    auth.forget(server)
    if (callHistory) callHistory.forget(server.url)
    servers = servers.filter((other) => other !== server)
    save()
    renderServers()
    if (none) openDefault(server.url)
  }

  /*
   * Adds a server to the list and saves it. kind is 'mine' (added by address) or 'recent' (opened from the registry).
   * An existing address returns that server (pinned and added servers never move down to recent). Past CAP the oldest drop off.
   */
  function add(url, kind, meta) {
    const clean = cleanUrl(url)
    if (!clean) return null
    const had = servers.find((other) => other.url === clean)
    if (had && (!had.custom || (had.kind === 'mine' && kind === 'recent'))) return had
    const server = Object.assign(had || { key: clean, custom: true }, filled(meta), { url: clean, kind })
    if (!server.name) server.name = hostOf(clean)
    const others = servers.filter((other) => other !== server)
    const same = others.filter((other) => other.kind === kind)
    const kept = pushFront(same, server, CAP)
    for (const other of same)
      if (!kept.includes(other)) {
        forget(other)
        trip.drop(other.url)
        auth.clearVerifier(other)
        if (callHistory) callHistory.forget(other.url)
      }
    const keptOf = (otherKind) => (otherKind === kind ? kept : others.filter((other) => other.kind === otherKind))
    servers = others.filter((other) => !other.custom).concat(keptOf('mine'), keptOf('recent'))
    if (current && !servers.includes(current)) {
      current = null
      main.hidden = true
    }
    save()
    renderServers()
    return server
  }

  /* With OAuth chosen, the authorization page opens right away, unless the server needs no auth. */
  const urlInput = h('input', {
    type: 'url',
    name: 'url',
    placeholder: 'https://example.com/mcp',
    required: true,
    spellcheck: 'false',
    autocomplete: 'off',
    'aria-label': ui.labelServerUrl,
  })
  const authPick = h(
    'select',
    { class: 'mcpi-add-auth', 'aria-label': ui.labelAuth },
    h('option', { value: 'none', text: ui.authNone }),
    h('option', { value: 'header', text: ui.token }),
    h('option', { value: 'oauth', text: 'OAuth (PKCE)' }),
  )
  const [addInfo, addInfoNote] = infoNote(ui.tokenNote, lineIcon)
  const addRows = headerRows({ ui, tokenNote: addInfo })
  addRows.set([])
  const headerRow = h('div', { class: 'mcpi-add-header', hidden: true }, addRows.el, addInfoNote)
  const addHint = h('p', { class: 'mcpi-hint is-shown', hidden: true, text: ui.addHint })
  /* From a public page, the browser asks before the page may reach this computer or a private network: said before it asks. */
  const addLocal = h('p', { class: 'mcpi-hint is-shown is-warn mcpi-add-local', hidden: true })
  /* An address typed with its port and no scheme (localhost:3000/mcp) reads as a scheme of its own: it is http on this computer or network, https elsewhere. */
  const typedAddress = () => {
    const typed = urlInput.value.trim()
    if (cleanUrl(typed) || !typed) return typed
    return (isPrivateAddress('http://' + typed) ? 'http://' : 'https://') + typed
  }
  const markAddLocal = () => {
    const url = cleanUrl(typedAddress())
    const isLocalFromPublic = !!url && isPrivateFromPublic(url)
    addLocal.hidden = !isLocalFromPublic
    if (isLocalFromPublic) addLocal.textContent = isLoopbackAddress(url) ? ui.addLocal : ui.addNetwork
  }
  urlInput.addEventListener('input', markAddLocal)
  const addClient = oauthClientFields({ ui, redirectUrl: location.origin + location.pathname })
  addClient.set(null)
  addClient.el.hidden = true
  const addRow = h('div', { class: 'mcpi-add-row' }, authPick, headerRow)
  authPick.addEventListener('change', () => {
    headerRow.hidden = authPick.value !== 'header'
    addRow.classList.toggle('has-headers', !headerRow.hidden)
    addHint.hidden = authPick.value !== 'oauth'
    addClient.el.hidden = authPick.value !== 'oauth'
  })
  const addForm = h(
    'form',
    { class: 'mcpi-add' },
    h('p', { class: 'mcpi-label', text: ui.addTitle }),
    urlInput,
    iconButton('plug', ui.addConnect, { type: 'submit', class: 'mcpi-run' }),
    addLocal,
    h('details', null, h('summary', { text: ui.authLabel }), addRow, addHint, addClient.el),
  )
  addForm.addEventListener('submit', async (event) => {
    event.preventDefault()
    const mode = authPick.value
    const headers = mode === 'header' ? addRows.values() : null
    const oauthFields = mode === 'oauth' ? { oauthClient: addClient.client(), clientSecret: addClient.secret() } : {}
    const server = add(typedAddress(), 'mine', Object.assign({ headers }, oauthFields))
    if (!server) {
      urlInput.focus()
      return
    }
    urlInput.value = ''
    addLocal.hidden = true
    addRows.set([])
    authPick.value = 'none'
    headerRow.hidden = true
    addRow.classList.remove('has-headers')
    addHint.hidden = true
    addClient.set(null)
    addClient.el.hidden = true
    if (conns[server.key]) {
      conns[server.key].close()
      conns[server.key].server = server
    }
    if (mode === 'oauth') server.wantsAuth = true
    const done = select(server)
    reveal(true)
    await done
    if (mode === 'oauth' && current === server && conns[server.key] && conns[server.key].needAuth) reopen(server, { oauth: true })
  })

  const reconnect = iconButton('refresh', 'Reconnect', { class: 'mcpi-btn' }, { compact: true })
  reconnect.addEventListener('click', () => {
    /* The AI app a link named was opened once: a later connection does not open it again, so the notice no longer says it will. */
    if (arrival.key === current.key) arrival.to = ''
    reopen(current)
  })
  const ping = iconButton('pulse', 'Ping', { class: 'mcpi-btn' }, { compact: true })
  ping.addEventListener('click', async () => {
    const connection = conn()
    ping.disabled = true
    ping.setAttribute('aria-busy', 'true')
    try {
      const wasConnected = connection.state === 'connected'
      await ready(current)
      /* Connected by this press: the pane, drawn while there was no connection, is drawn with what the server has. */
      if (!wasConnected && conn() === connection) selectTab(tab)
      await connection.send('ping')
      setLabel(ping, 'Ping ' + connection.lastMs + ' ms', null, { keep: true })
    } catch (error) {
      setLabel(ping, 'Ping failed', null, { keep: true })
    }
    ping.disabled = false
    ping.removeAttribute('aria-busy')
    renderHead()
  })
  el.level.addEventListener('change', async () => {
    try {
      await conn().send('logging/setLevel', { level: el.level.value })
    } catch (error) {
      /* shown in Debug */
    }
  })

  const tokenRows = headerRows({ ui, onChange: () => showMissing() })
  const headersMissing = h('p', { class: 'mcpi-headers-missing', role: 'status', hidden: true })
  const authNote = h('p', { class: 'mcpi-auth-note' })
  const signIn = iconButton('key', ui.oauthBtn, { class: 'mcpi-btn' })
  const tokenSave = iconButton('save', 'Save & reconnect', { type: 'submit', class: 'mcpi-btn' })
  const tokenForm = h('form', { class: 'mcpi-token' }, headersMissing, tokenRows.el, tokenSave)
  const [tokenInfo, tokenInfoNote] = infoNote(ui.tokenNote, lineIcon)
  tokenForm.addEventListener('submit', (event) => {
    event.preventDefault()
    const server = current
    server.headers = tokenRows.values()
    if (server.headers) {
      server.authHeaders = Object.keys(server.headers)
      server.authHeader = server.authHeaders[0]
    }
    save()
    if (cfg.syncUrl && current === server) setQuery(addressQuery(server))
    document.activeElement.blur()
    reopen(server)
  })
  signIn.addEventListener('click', () => reopen(current, { oauth: true }))
  /* What is typed is the server's at once, so the link, the sign-in and a reload all have it. */
  const clientFields = oauthClientFields({
    ui,
    redirectUrl: location.origin + location.pathname,
    onChange: () => {
      current.oauthClient = clientFields.client()
      current.clientSecret = clientFields.secret()
      if (current.oauthClient) current.wantsAuth = true
      save()
      if (cfg.syncUrl) setQuery(addressQuery(current))
      renderHead()
    },
  })
  /* The fields are written again only for another server or another client of it (added again with one), so what is being typed stays. */
  let clientShown = ''
  function showClient() {
    const shown = current.key + '\n' + JSON.stringify(oauthClientOf(current.oauthClient))
    if (clientShown === shown || (clientShown.startsWith(current.key + '\n') && clientFields.el.contains(document.activeElement))) return
    clientShown = shown
    clientFields.set(current.oauthClient, current.clientSecret)
  }
  /* An authorization server with no registration_endpoint cannot be signed in to without a client made beforehand. */
  const noRegistration = (connection) =>
    connection.trace.events.some(
      (event) =>
        event.type === 'http' &&
        event.kind === 'server' &&
        event.ok &&
        event.response &&
        typeof event.response === 'object' &&
        !event.response.registration_endpoint,
    ) && !connection.trace.events.some((event) => event.type === 'note' && event.kind === 'redirect')
  const clientNeeded = h(
    'div',
    { class: 'mcpi-client-needed', hidden: true },
    h('p', { text: ui.needClient }),
    iconButton('pencil', ui.openClient, { class: 'mcpi-btn', onclick: () => clientFields.open() }),
  )
  el.auth.append(
    authNote,
    h('p', { class: 'mcpi-label', text: 'OAuth' }),
    signIn,
    clientNeeded,
    clientFields.el,
    h('p', { class: 'mcpi-label mcpi-label-info' }, h('span', { class: 'mcpi-label-text', text: ui.token }), tokenInfo),
    tokenInfoNote,
    tokenForm,
  )

  const cardMeta = (card) => ({
    id: card.id,
    name: card.name,
    desc: card.desc,
    icon: card.icon,
    web: card.web,
    repo: card.repo,
    hint: card.hint,
    hintValue: card.hintValue,
    needs: card.needs,
  })
  const registry = layout.includes('registry')
    ? registryPanel({
        cfg,
        ui,
        onShare: (card) => showShare(Object.assign({}, cardMeta(card), { url: card.url })),
        onAdd: (card) => addTo(Object.assign({}, cardMeta(card), { url: card.url })),
        onPick: (card, wrap) => open(add(card.url, 'recent', cardMeta(card)), wrap),
        onRender: () => {
          placeMain()
          markShare()
        },
      })
    : null

  main.append(
    h(
      'div',
      { class: 'mcpi-top' },
      h('div', { class: 'mcpi-id' }, el.name, el.url, el.links),
      h('div', { class: 'mcpi-top-actions' }, el.status, el.level, ping, reconnect),
    ),
    el.arrival,
    el.alert,
    el.info,
    el.proto,
    about.el,
    el.auth,
    instructions.el,
    el.asks,
    el.tabs,
    h('div', { class: 'mcpi-body' }, el.list, el.select, el.pane),
  )
  root.replaceChildren(el.servers, main, ...(registry ? [registry.el] : []), el.serversAfter)
  renderServers()
  /* Pinned servers from a JSON file come before the first one is opened. A file that fails to load leaves the list without them. */
  const pinnedReady = serversUrl
    ? fetch(serversUrl)
        .then((response) => (response.ok ? response.json() : null))
        .catch(() => null)
        .then((json) => {
          if (destroyed) return
          const fetched = pinnedServers(json)
          /* A recently viewed copy gives way to the pinned one, unless it is in use. One the person added stays, since it may hold their sign-in. */
          const pinnedUrls = new Set(fetched.map((server) => server.url))
          servers = servers.filter((server) => server.kind !== 'recent' || conns[server.key] || !pinnedUrls.has(server.url))
          const taken = new Set(servers.map((server) => server.key))
          servers = fetched
            .filter((server) => !taken.has(server.key))
            .map((server) => Object.assign({ custom: false }, server))
            .concat(servers)
          save()
          renderServers()
        })
    : Promise.resolve()
  const regReady = Promise.all([registry ? registry.search() : null, pinnedReady])

  const query = new URLSearchParams(location.search)
  const returned = query.get('code') || query.get('error')
  const pending = returned ? auth.takePending(Date.now(), query.get('state')) : null
  if (pending) {
    const server = add(pending.url, 'recent', { name: pending.name })
    handoff.restore()
    toolCalls.restore()
    const call = toolCalls.peek(server.url)
    arrival = {
      key: server.key,
      to: handoff.peek(server.url) || '',
      tool: call ? call.tool : '',
      inputs: call ? Object.keys(call.values) : [],
      closed: false,
      shown: '',
    }
    current = server
    conns[server.key] = conns[server.key] || newConn(server)
    /* The sign-in recorded before leaving, then what came back (a code or an error, both hidden). */
    conns[server.key].trace.restore(trip.take(server.url))
    conns[server.key].trace.returned(query)
    server.wantsAuth = true
    setQuery(addressQuery(server))
    renderHead()
    selectTab('tools')
    revealOnArrival(regReady)
    /* Pass back whatever returned, code or error. If the authorization server refused (error), the reason stays on screen. */
    connect(server, true, { oauth: true, callback: query })
      .catch(() => {})
      .then(() => {
        auth.clearVerifier(server)
        if (current === server) {
          renderHead()
          selectTab('tools')
        }
      })
  } else if (returned) {
    /* Back from authorization with no record of starting (another browser, or over 30 minutes). Say so instead of doing nothing. */
    setQuery('')
    root.prepend(h('p', { class: 'mcpi-auth-note mcpi-notice', role: 'alert', text: ui.oauthLost }))
    regReady.then(() => openDefault())
  } else {
    arrive(readLink(query))
  }

  /*
   * Arriving by a link (share.js): ?s=, ?r= or ?u=, with &oauth or &h= when it needs sign-in.
   * &oauth only shows the sign-in button. The redirect starts when the person presses it, never from a link alone.
   */
  async function arrive(link) {
    /* A link may name a server of the file, so the file comes first. A card pressed meanwhile stays open. */
    if (serversUrl) {
      await pinnedReady
      if (destroyed) return
      if (current) {
        handoff.drop()
        toolCalls.drop()
        return
      }
    }
    let server = null
    const known = (url) => servers.some((other) => other.url === cleanUrl(url))
    let isNew = false
    if (link.registry && cfg.registry) {
      let card = null
      let gone = false
      try {
        const response = await fetch(registryEntry(cfg.registry, link.registry))
        if (response.ok) {
          const json = await response.json()
          /* A deprecated or deleted entry is not opened: say so rather than connect to what its author retired. */
          gone = !isActive(json)
          if (!gone) card = registryCard(json.server || json, { http: location.protocol === 'http:' })
        }
      } catch (error) {
        /* not found below */
      }
      if (destroyed) return
      if (!card) {
        root.prepend(h('p', { class: 'mcpi-auth-note mcpi-notice', role: 'alert', text: gone ? ui.regInactive : ui.regMissing }))
        setQuery('')
        regReady.then(() => openDefault())
        return
      }
      isNew = !known(card.url)
      server = add(card.url, 'recent', cardMeta(card))
    } else if (link.url) {
      isNew = !known(link.url)
      server = add(link.url, 'recent', {})
    } else if (link.server) {
      server = servers.find((other) => other.key === link.server) || null
    }
    if (!server) {
      handoff.drop()
      toolCalls.drop()
      regReady.then(() => openDefault())
      return
    }
    if (server.custom && link.auth === 'oauth') server.wantsAuth = true
    if (server.custom && link.oauthClient && !oauthClientOf(server.oauthClient)) {
      server.oauthClient = link.oauthClient
      save()
    }
    if (server.custom && link.auth === 'header' && !server.headers) {
      server.authHeaders = link.headers
      server.authHeader = link.header
      save()
    }
    if (link.to) handoff.keep(server.url, link.to)
    else handoff.drop()
    if (link.tool) toolCalls.keep(server.url, { tool: link.tool, values: link.values })
    else toolCalls.drop()
    /*
     * A new private-network address from a link may come from someone else, so a public page waits for the person to press connect.
     * A page on a private address itself is the person's own setup and connects.
     */
    const holds = cfg.holdPrivate === true || (cfg.holdPrivate !== false && isPrivateFromPublic(server.url))
    if ((isNew || server.held) && isPrivateAddress(server.url) && holds) {
      /* Kept with the server, so opening the link again (when it is no longer new) waits for the press too. */
      server.held = true
      save()
      const note = h(
        'p',
        { class: 'mcpi-auth-note mcpi-notice mcpi-hold', role: 'alert' },
        h('span', { text: fillWords(ui.holdLocal, { v: server.url }) + ' ' }),
        iconButton('plug', ui.holdConnect, {
          class: 'mcpi-btn',
          onclick: () => {
            dropHoldNote(server)
            if (current === server) reopen(server)
          },
        }),
      )
      dropHoldNote(holdNote.server)
      holdNote = { server, el: note }
      root.prepend(note)
      select(server, null, false, true)
      return
    }
    arrival = {
      key: server.key,
      to: link.to,
      oauth: link.auth === 'oauth',
      tool: link.tool || '',
      inputs: Object.keys(link.values || {}),
      closed: false,
      shown: '',
    }
    const done = select(server)
    revealOnArrival(Promise.all([regReady, done]))
  }

  /* Takes the inspector off the page: closes every connection and empties root (servers kept in this browser stay). */
  return {
    destroy() {
      destroyed = true
      pressedSignIn.clear()
      for (const key of Object.keys(conns)) forget({ key })
      if (callHistory) callHistory.close()
      current = null
      window.removeEventListener('resize', onResize)
      /* A popup still open is closed, not only taken away: closing is what lets the page behind it scroll again. */
      for (const dialog of root.querySelectorAll('dialog[open]')) dialog.close()
      root.replaceChildren()
      root.classList.remove('mcpi')
    },
  }
}

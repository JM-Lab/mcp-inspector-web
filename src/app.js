/*
 * MCP Inspector Web: an MCP client that runs entirely in the browser.
 * It connects through the official SDK (@modelcontextprotocol/client). Pinned servers come from options.servers,
 * anything else is found in the official MCP Registry or added by address.
 * Covers: Streamable HTTP, Tools, Prompts, Resources, templates, completion, Ping, server notifications,
 * resource subscriptions, cancelling a request, elicitation, sampling answered by hand, header tokens and OAuth with PKCE.
 * Not covered, since this is a web page: stdio servers, servers that do not allow CORS, and the older HTTP+SSE transport.
 * Roots are not declared. README.md lists these with what to use instead.
 *
 * This file holds the page state (servers, connections, the open server and tab) and lays the parts out:
 *   lib.js       logic with no UI          conn.js      one connection
 *   timeouts.js  its time limits           timeouts-form.js   the form for them
 *   timeouts-store.js   keeps those of the pinned servers
 *   connection-fold.js   the line about the server, with the facts of the connection and that form folded in it
 *   negotiate.js   whether a server is asked once more, with initialize
 *   oauth.js     OAuth storage             form.js      inputs from a JSON Schema
 *   output.js    the answer box            panes.js     tool, prompt, resource and History panes
 *   failure.js   what an error is, and the words for it
 *   left-out.js   the items of a list that are not as MCP has them, left out so that the others can be used
 *   mirror-headers.js   the headers a tool asks for beside its arguments (Mcp-Param-*)
 *   output-check.js   whether an answer fits the tool's output schema
 *   app-screen.js    a tool's screen         app-link.js  a link a screen asks to open
 *   cards.js     server cards              registry.js  the MCP Registry panel
 *   header-rows.js   the header token fields, one row per header
 *   hold.js      a hidden value, shown while a button is held
 *   oauth-client-fields.js   the OAuth client made beforehand: client ID, scope and secret
 *   oauth-revoke.js   signing out, with the tokens revoked
 *   oauth-refresh.js  one refresh of a token for all who ask at the same moment
 *   sign-in-fold.js   the sign-in of the open server, folded into one row while it works
 *   sign-in-ended.js  a sign-in that ends, or is not enough, in the middle of a visit
 *   share.js     links into the page        add-to-ai.js     add a server to an AI client (stands alone)
 *   add-only.js  adding a server that was not tried here, or that the browser was kept from
 *   qr.js        a QR code                  qr-card.js       a picture of a link with its QR code (stands alone)
 *   trace.js     what a connection did      debug.js     draws it: the Debug tab and the failure notice (stands alone)
 *   theme.js     light or dark, by the page the inspector is on
 *   invisible.js characters nobody sees in a server's words   invisible-note.js  the line that says so
 *
 *   mount(root, options)   see docs/embed.md for every option; returns what the page that hosts it reads and asks of it:
 *                          { servers(), open(), connect(), disconnect(), request(), setLang(), destroy() }
 */
import { Conn, secretMarksOf } from './conn.js'
import { STRINGS } from './strings.js'
import { rewrite, say } from './words.js'
import { followTheme } from './theme.js'
import { focusedAt, fold, rowEnd, h, holdFieldOnPress, infoNote, iconButton, removeButton, said, setLabel } from './dom.js'
import { lineIcon } from './icons.js'
import { oauthStore } from './oauth.js'
import { panes } from './panes.js'
import { serverAsks } from './asks.js'
import { keptPanes } from './kept-panes.js'
import { historyStore } from './history.js'
import { cardOf } from './cards.js'
import { cardShelf } from './card-shelf.js'
import { instructionsView, foldView } from './instructions.js'
import { invisibleNote } from './invisible-note.js'
import { openSharePopup, sharePrefs } from './share-popup.js'
import { clientTarget, PICK, TRY } from './badge.js'
import { registryPanel } from './registry.js'
import {
  linkOf,
  readLink,
  isLinkTo,
  registryEntry,
  mergeQuery,
  withoutKeys,
  pageLink,
  RETURN_KEYS,
  handoffStore,
  PICK_CLIENT,
  toolQuery,
  linkValues,
  toolLinkValues,
  TOOL_LINK_MAX,
} from './share.js'
import { openAddToAi, clientsFor } from './add-to-ai.js'
import { addOnlyNote, blockedByBrowser } from './add-only.js'
import { forgetWords, qrCardView } from './qr-card.js'
import { debugView, debugNotice, maskedUrl } from './debug.js'
import { hiddenIn, judge, tripIn, secretHider, secretsInUrl, requestTrace } from './trace.js'
import {
  CAP,
  REGISTRY,
  STORE_PREFIX,
  hostOf,
  cleanUrl,
  serverUrl,
  hostLines,
  isPrivateAddress,
  isLoopbackAddress,
  pushFront,
  filled,
  explainError,
  registryCard,
  isActive,
  serverLinks,
  headerNamesOf,
  repositoryIcon,
  needOf,
  oauthClientOf,
  fillWords,
  layoutOf,
  pinnedServers,
} from './lib.js'
import { isPrivateFromPublic } from './address.js'
import { withoutEndSlashes } from './end-slashes.js'
import { headerRows } from './header-rows.js'
import { oauthClientFields } from './oauth-client-fields.js'
import { pinnedTimeouts } from './timeouts-store.js'
import { connectionFold } from './connection-fold.js'
import { signInFold } from './sign-in-fold.js'
import { clearSignIn } from './oauth-revoke.js'
import { failureOf, failureWords } from './failure.js'
import { lastPlace } from './last-place.js'
import { openKept } from './kept.js'
import { caughtUp, fromList, readLists, writeLists } from './server-lists.js'
import { scopeAsked, scopeShown, scopesTogether, signInOf } from './sign-in-ended.js'

/* The last tab is the debugger: every HTTP request and JSON-RPC message, and the OAuth flow. Its key stays 'history'. */
const TABS = [
  ['tools', 'tabTools', 'tool'],
  ['prompts', 'tabPrompts', 'chat'],
  ['resources', 'tabResources', 'page'],
  ['history', 'tabDebug', 'bug'],
]
const LEVELS = ['debug', 'info', 'notice', 'warning', 'error', 'critical', 'alert', 'emergency']
/* How long a connect link's popup waits for the lists of the site: one that has not come by then lists nothing. */
const LIST_WAIT = 5000
/* How long scrolling to the open server may still be under way. */
const REVEAL_MS = 1200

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
      readUrl: true,
      pageUrl: null,
      badgeBase: null,
      card: {},
      cardUi: {},
      history: true,
      appFrame: null,
      share: true,
      icons: true,
    },
    options,
  )
  /* share: false leaves out every way of passing a server on (its links, the QR card, the badge, Add to AI). icons: false asks for no picture. */
  const shares = cfg.share !== false
  /* With readUrl: false a link to this page would open nothing: none is written in the address, and none is offered unless pageUrl names another page. */
  if (cfg.readUrl === false) cfg.syncUrl = false
  const sharesLinks = shares && (cfg.readUrl !== false || !!cfg.pageUrl)
  const drawsIcons = cfg.icons !== false
  const stringsIn = (lang) => Object.assign({}, STRINGS.en, STRINGS[lang], cfg.ui)
  /* Always this one object, whose strings setLang() changes: what is drawn from it takes its words as functions (words.js). */
  const ui = stringsIn(cfg.lang)
  /* The blocks to show and their order, read once here. The inspector itself opens under the card pressed, wherever that is. */
  const layout = layoutOf(cfg.layout, { registry: Boolean(cfg.registry) })
  const storagePrefix = cfg.storagePrefix
  root.classList.add('mcpi')
  const theme = followTheme(root)
  const stopHolding = holdFieldOnPress(root)

  /* Where the browser refuses storage, these are kept in memory: the page still works, and forgets on reload. */
  const storage = openKept({ prefix: storagePrefix })
  const { kept: stores } = storage
  const explain = (error, oauth) => {
    const scope = scopeAsked(error)
    return scope ? fillWords(ui.scopeNeeded, { v: scopeShown(scope) }) : explainError(error, oauth, ui)
  }
  /* The sign-in recorded so far goes into storage as the page leaves for the authorization page, and is read back on return (secrets already hidden). */
  const trip = tripIn(stores.trip)
  /* The calls run here, with their answers, in IndexedDB (secrets hidden). options.history: false keeps none. */
  const callHistory = cfg.history === false ? null : historyStore(storagePrefix, { forTab: stores.calls })
  if (callHistory) storage.join(callHistory)
  const onRedirect = (server, url, leaving) => {
    const connection = conns[server.key]
    if (!connection) return
    connection.trace.redirect(url, { held: !leaving })
    if (!leaving) return
    trip.save(server.url, connection.trace.export())
    /* Kept only now that the page leaves: a sign-in that stops before that leaves nothing behind. */
    if (tripCall && tripCall.url === server.url) callsOverTrip.keep(server.url, tripCall.call)
  }
  /* The open tool and what is typed in it, to go along when the page leaves for a sign-in that a button started: { url, call }. */
  let tripCall = null
  /*
   * Servers whose sign-in ended while they were connected (a 401 in the middle of a visit), by key: they wait for a sign-in as one
   * refused while connecting does. And what is said of a sign-in under the head, when no press on a tool brought it up: { key, notice() }.
   */
  const endedSignIn = new Set()
  const NO_NOTICE = { key: '', notice: () => null }
  let signNotice = NO_NOTICE
  /* Servers whose sign-in button was just pressed, each with its latest press: only their connect may leave for the authorization page. */
  const pressedSignIn = new Map()
  const auth = oauthStore({
    kept: stores,
    oauth: cfg.oauth,
    page: location,
    onRedirect,
    allowRedirect: (server) => pressedSignIn.has(server.key) && current === server,
  })
  /* A server's link, with the AI app and the tool a link named while they still wait, so a reload before then keeps them. */
  const addressQuery = (server) => {
    /* What a link named. What a person typed before a sign-in waits too, and is never put in an address. */
    const waiting = toolCalls.peek(server.url)
    const call = waiting && !waiting.typed ? waiting : null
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

  /*
   * Servers: pinned (options.servers) + added by address (mine) + recently connected (recent). The last two keep CAP each in this browser.
   * One opened from the registry or a link is 'opened' until it connects: kept for this tab only, and in no list.
   */
  const stored = readLists(stores)
  /* options.servers is the list, or the address of a JSON file with it, fetched below. */
  const serversUrl = typeof cfg.servers === 'string' ? cfg.servers : ''
  const pinnedStore = pinnedTimeouts(stores.timeouts)
  const fromSite = (server) => pinnedStore.put(Object.assign({ custom: false }, server))
  /* One that is only open in this tab, and that another tab connected to since, is in its list and not twice here. */
  const listed = new Set(stored.mine.concat(stored.recent).map((server) => server.url))
  const storedOpened = (stored.opened || []).filter((server) => !listed.has(server.url))
  let servers = (Array.isArray(cfg.servers) ? cfg.servers : [])
    .map(fromSite)
    .concat(stored.mine.map(fromList('mine')), stored.recent.map(fromList('recent')), storedOpened.map(fromList('opened')))
  const ofKind = (kind) => servers.filter((server) => server.kind === kind)
  /* The last connected first. The cards on screen keep their places, so none moves away under the pointer; the order shows at the next visit. */
  const lastConnectedFirst = (list) => [...list].sort((first, second) => (second.connectedTurn || 0) - (first.connectedTurn || 0))
  let connectedTurns = 0
  const save = () => writeLists(stores, { mine: ofKind('mine'), recent: lastConnectedFirst(ofKind('recent')), opened: ofKind('opened') })
  /* A token an earlier version left in localStorage: saving again takes it out of there. So it does one that is in a list by now. */
  if (stored.moved || storedOpened.length < (stored.opened || []).length) save()
  /* The time limits of a server. They are read when it connects. */
  function keepTimeouts(server, timeouts) {
    server.timeouts = timeouts
    if (server.custom) save()
    else pinnedStore.keep(server)
  }
  const hooks = {
    onLog: (connection) => logChanged(connection),
    onListsChanged: (connection) => listsChanged(connection),
    onStream: (connection) => {
      if (!current || conns[current.key] !== connection) return
      renderConnection()
      /* A subscription may have ended with it. */
      const view = shownItem && shownKey === current.key && kept.find({ server: current.key, tab, name: nameOf(shownItem) }, shownItem, connection)
      if (view && view.refresh) view.refresh()
    },
    onElicit: (connection, params, signal) => questions.elicit(connection, params, signal),
    onElicitComplete: (connection, elicitationId) => questions.elicitComplete(connection, elicitationId),
    onSample: (connection, params, signal) => questions.sample(connection, params, signal),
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
    (views[connection.server.key] = debugView(connection.trace, { lang: cfg.lang, ui: cfg.debugUi, help: cfg.debugHelp, url: connection.server.url, root }))
  const noticeOf = (connection) =>
    notices[connection.server.key] ||
    (notices[connection.server.key] = debugNotice(connection.trace, {
      lang: cfg.lang,
      ui: cfg.debugUi,
      help: cfg.debugHelp,
      root,
      active: () => connection.state === 'failed',
      fallback: () => connection.error,
      /* The connection alone knows of a time limit that passed. The trace has what was answered before it. */
      reason: () => (limitPassed(connection) ? connection.error : ''),
      act: () => {
        const limit = limitPassed(connection)
        if (limit) return { icon: 'pencil', words: ui.changeLimit, press: () => connFold.openAt(limit) }
        const press = () => addTo(connection.server)
        return shares && blockedByBrowser(connection) ? { text: ui.failBlockedAdd, icon: 'ai', words: ui.addAiShort, press } : null
      },
      onShow: (seq) => {
        if (!current || conns[current.key] !== connection) return
        selectTab('history')
        viewOf(connection).show(seq)
      },
    }))
  const data = {}
  let current = null
  /*
   * For the page that hosts the inspector: mcpi:change on the root when a server is added or removed, another one is opened, a
   * connection changes its state, starts or stops waiting for a sign-in, or fails for another reason, a server asks the person
   * something or is answered, the picture of its card shows or gives way to the initials, or what a connected server lists is read
   * again. Once for all that changed in one go, and with nothing in it: the page reads servers() of what mount() returned.
   */
  const listIds = new WeakMap()
  let listsRead = 0
  const idOfLists = (lists) => {
    if (!lists) return 0
    if (!listIds.has(lists)) listIds.set(lists, ++listsRead)
    return listIds.get(lists)
  }
  const stateOf = (server) => (conns[server.key] ? conns[server.key].state : 'idle')
  /* It waits for a sign-in: refused for one while connecting, or connected and the sign-in ended or is not enough. */
  const needsAuth = (server) => !!conns[server.key] && shownState(conns[server.key]) === 'auth'
  /* Why connecting failed, as the page says it, with no secret the server may have repeated in its own words. */
  const errorOf = (server) => (stateOf(server) === 'failed' ? String(conns[server.key].trace.scrub(conns[server.key].error || '')) : '')
  /* The questions a server has up for the person (asks.js), waiting for an answer. */
  const askingOf = (server) => (conns[server.key] ? questions.count(conns[server.key]) : 0)
  /*
   * The picture on the card of each server, by its key: the address of the one that loaded, '' while the card has the initials of
   * its name or still waits for a picture. A card drawn again keeps what the one before it showed until its own picture is settled,
   * and only the card that is on the page now is listened to.
   */
  const pictures = {}
  const cardsDrawn = {}
  const pictureOf = (server) => pictures[server.key] || ''
  const pictureTold = (server) => {
    const card = (cardsDrawn[server.key] = {})
    return (address) => {
      if (cardsDrawn[server.key] !== card || pictureOf(server) === address) return
      pictures[server.key] = address
      tellHost()
    }
  }
  const seenByHost = () =>
    servers
      .map((server) =>
        [
          server.key,
          server.name,
          stateOf(server),
          current === server,
          needsAuth(server),
          errorOf(server),
          askingOf(server),
          pictureOf(server),
          stateOf(server) === 'connected' ? idOfLists(data[server.key]) : 0,
        ].join('\n'),
      )
      .join('\n\n')
  let toldHost = null
  let tellingHost = 0
  function tellHost() {
    if (tellingHost || destroyed) return
    tellingHost = setTimeout(() => {
      tellingHost = 0
      if (destroyed) return
      const seen = seenByHost()
      if (seen === toldHost) return
      toldHost = seen
      root.dispatchEvent(new CustomEvent('mcpi:change', { bubbles: true }))
    }, 0)
  }
  let tab = 'tools'
  /* Set by destroy(): what was still on its way (a registry answer, a fetched link) opens nothing after that. */
  let destroyed = false
  /* The item the pane shows, so a list that changed redraws only the list when that item is still the same. */
  let shownItem = null
  let shownKey = ''
  /* A link with &to=<client>: once that server connects here, it goes on to that AI client (the add-to-ai popup, its one-click link tried at once). */
  const handoff = handoffStore(stores.handoff)
  /* A link with &tool=: that tool opens, with the link's values, once its server lists it. */
  const toolCalls = handoffStore(stores.tool)
  /*
   * The tool a page that hosts the inspector opens with values (open() with values), until its server lists it: { server, tool, values }.
   * Held here only: such values are not a link's, and go into no storage and no address.
   */
  let handedCall = null
  /* Written to the same place for the page that comes back from a sign-in. This page, still drawing while it leaves, must not take it. */
  const callsOverTrip = handoffStore(stores.tool)

  const instructions = instructionsView(ui)
  const about = foldView({ label: () => ui.about, className: 'mcpi-about' })
  const unseen = invisibleNote(ui)
  const el = {
    servers: h('div', { class: 'mcpi-servers' }),
    /* The blocks the layout puts after the registry. */
    serversAfter: h('div', { class: 'mcpi-servers' }),
    name: h('h2'),
    url: h('code'),
    links: h('p', { class: 'mcpi-links', hidden: true }),
    arrival: h('div', { class: 'mcpi-arrival', role: 'status', hidden: true }),
    status: h('span', { class: 'mcpi-status' }),
    tabs: h('div', { class: 'mcpi-tabs', role: 'tablist' }),
    list: h('nav', { class: 'mcpi-list' }),
    select: h('select', { class: 'mcpi-select', 'aria-label': () => ui.labelItems }),
    pane: h('section', { class: 'mcpi-pane' }),
    leftOut: h('div', { class: 'mcpi-left-out' }),
    parked: h('div', { class: 'mcpi-parked', hidden: true }),
    asks: h('div', { class: 'mcpi-asks' }),
    alert: h('div', { class: 'mcpi-alert' }),
    level: h(
      'select',
      { class: 'mcpi-level', 'aria-label': () => ui.labelLogLevel, hidden: true },
      LEVELS.map((level) => h('option', { value: level, text: () => fillWords(ui.logLevel, { v: level }), selected: level === 'info' })),
    ),
  }
  const questions = serverAsks({ ui, asks: el.asks, pane: () => el.pane, onCount: tellHost })
  const main = h('div', { class: 'mcpi-main', hidden: true })

  const conn = () => conns[current.key]
  const snap = (server = current) => data[server.key]
  const connFold = connectionFold({
    ui,
    lang: () => cfg.lang,
    onDisconnect: disconnect,
    onReconnect: () => reconnect.click(),
    onSave: saveAll,
    onDefaults: () => reopenWith(pinnedStore.usual(current)),
  })
  const pane = panes({
    cfg,
    ui,
    current: () => current,
    conn,
    snap,
    connect: ready,
    renderHead,
    explain,
    /* A call can end after its server was removed, by that: nothing of it is kept then. */
    history: callHistory && {
      ...callHistory,
      add: async (record) => (servers.some((server) => server.url === record.server) ? callHistory.add(record) : null),
    },
    inputs(kind, item) {
      const { url } = current
      const where = JSON.stringify([kind, item])
      return { kept: stores.inputs.read(url, where), keep: (entries) => stores.inputs.keepSoon(url, where, entries) }
    },
    shareTool: sharesLinks ? shareTool : null,
    openLimit: connFold.openAt,
    signInFor(answer, connection, typed) {
      const button = signInAfter(answer.failure, connection, typed)
      /* Said in the answer, it is not said under the head too. */
      if (signInOf(answer.failure) && signNotice.key === connection.server.key) signNotice = NO_NOTICE
      return button ? iconButton(button.icon, button.words, { class: 'mcpi-btn', onclick: button.press }) : null
    },
  })

  function logChanged(connection) {
    if (!current || conns[current.key] !== connection) return
    if (tab === 'history') {
      connection.unseen = 0
      showDebug(connection)
    } else if (el.tabs.firstChild) renderTabs()
  }

  /* One reading at a time for a connection: a server that adds forty tools says so forty times. What it says meanwhile is read once more after it. */
  const rereading = new Map()
  async function listsChanged(connection) {
    if (!connection.client) return
    if (rereading.has(connection)) {
      rereading.set(connection, true)
      return
    }
    rereading.set(connection, false)
    try {
      const lists = await connection.lists(connection.client)
      data[connection.server.key] = Object.assign({}, data[connection.server.key], lists)
      tellHost()
      if (current && conns[current.key] === connection && tab !== 'history') selectTab(tab, el.pane.dataset.item, true, true)
    } catch (error) {
      /* The old lists stay. */
      signInUnasked(error, connection)
    } finally {
      const isToldSince = rereading.get(connection)
      rereading.delete(connection)
      if (isToldSince) listsChanged(connection)
    }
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
    /* The buttons are made anew: the one in the place of the one that had the focus gets it, or the keyboard would start over at the first. */
    const focused = [...el.tabs.children].indexOf(focusedAt(el.tabs))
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
          h('span', null, ui[label], tabKey === 'history' ? debugMark() : h('i', { text: itemsOf(tabKey).length })),
        ),
      ),
    )
    if (focused >= 0) el.tabs.children[focused].focus({ preventScroll: true })
  }

  /* The view keeps itself current, so it is only put in place, not drawn again on each message. */
  function showDebug(connection) {
    const view = viewOf(connection)
    if (el.pane.firstChild !== view.el || el.pane.childNodes.length !== 1) showInPane(view.el)
  }

  /* The item open last in each tab of each server on this visit: going back to a tab opens it again. */
  const openedIn = new Map()
  const openedKey = (key) => JSON.stringify([current.key, key])
  /* The tab open last of each server, by its key. */
  const openedTab = new Map()
  /* Where the person was at the visit before: opened again once the server lists it. */
  const place = lastPlace(stores.last)
  storage.join(place)
  function goBackTo(last) {
    if (!last.tab) return
    openedTab.set(last.server, last.tab)
    if (last.item != null) openedIn.set(JSON.stringify([last.server, last.tab]), last.item)
  }
  function keepPlace() {
    if (destroyed || !current || current.kind === 'opened' || current.held) return
    /* Not connected, a server has nothing open: what was open in it before stays kept. */
    if (stateOf(current) !== 'connected') {
      const last = place.read()
      if (!last || last.server !== current.key) place.keep({ server: current.key })
      return
    }
    if (tab !== 'history' && !snap()) return
    const isShown = !!shownItem && shownKey === current.key
    place.keep({ server: current.key, tab, ...(isShown ? { item: nameOf(shownItem) } : {}) })
  }
  window.addEventListener('pagehide', storage.flush)
  /* The lists as the browser keeps them now: another tab changed them, or the page comes back having heard of nothing meanwhile. */
  function catchUp() {
    const there = readLists(stores)
    const { gone, servers: now } = caughtUp(servers, there, current)
    servers = now
    for (const server of gone) letGoOf(server)
    for (const { key } of servers) if (conns[key]) conns[key].markSecrets()
    /* The order there is the order here: or the next save would undo it, and the one connected to last there would be the first to drop off. */
    for (const { url } of [...there.recent].reverse()) {
      const server = servers.find((other) => other.kind === 'recent' && other.url === url)
      if (server) server.connectedTurn = ++connectedTurns
    }
    renderServersInPlace()
  }
  const stopWatching = storage.watch((name) => (name === 'servers' || name === 'headers') && catchUp())
  const kept = keptPanes()
  /* moveBefore keeps a screen's frame running where the browser has it. Elsewhere the frame loads again and the screen starts over. */
  const move = (parent, node, before = null) => (node.isConnected && parent.moveBefore ? parent.moveBefore(node, before) : parent.insertBefore(node, before))
  function showInPane(node) {
    for (const child of [...el.pane.childNodes]) if (child !== node) child.dataset && child.dataset.kept ? move(el.parked, child) : child.remove()
    if (node.parentNode !== el.pane) move(el.pane, node)
  }
  const letGo = (views) => views.forEach((view) => view.pane.remove())

  const LEFT_OUT = { tools: 'leftOutTools', prompts: 'leftOutPrompts', resources: 'leftOutResources' }
  /* What is not there of the list in this tab: all of it, when the server could not give it, or what is not as MCP has it: how many, and the first. */
  function leftOutLines(key) {
    const { leftOut, unread } = snap() || {}
    const lines = unread && unread[key] ? [() => fillWords(ui.listUnread, { v: unread[key] })] : []
    if (leftOut && leftOut[key]) {
      const { count, first } = leftOut[key]
      const reason = () => (first.why ? (first.at ? first.at + ': ' : '') + first.why : fillWords(ui.leftOutMissing, { v: first.at }))
      lines.push(() => fillWords(ui[LEFT_OUT[key]], { v: count, a: first.name || ui.leftOutNoName, b: reason() }))
    }
    return lines.map((line) => said(line, { warn: true }))
  }

  /*
   * keepPane: when the item kept is still there and unchanged, only the list is drawn again (what was typed and shown stays).
   * keepAnswer: nobody picks an item, the server says that its lists changed or the connection ends. While a call of the open item runs or
   * its answer shows, the pane then stays until something is picked, also when the item is another now or gone: that call may have changed it.
   */
  function selectTab(key, keep, keepPane, keepAnswer) {
    tab = key
    openedTab.set(current.key, key)
    renderTabs()
    const body = el.pane.parentNode
    body.classList.toggle('is-wide', key === 'history')
    el.leftOut.replaceChildren(...leftOutLines(key))
    if (key === 'history') {
      conn().unseen = 0
      renderTabs()
      el.list.replaceChildren()
      el.select.replaceChildren()
      shownItem = null
      keepPlace()
      showDebug(conn())
      return
    }
    const all = itemsOf(key)
    const linked = key === 'tools' ? toolCalls.peek(current.url) : null
    const sought = linked ? linked.tool : keep != null ? keep : openedIn.get(openedKey(key))
    const isShown = !linked && keepPane && !!shownItem && shownKey === current.key && nameOf(shownItem) === sought
    const isInUse = keepAnswer && isShown && !!el.pane.querySelector('.mcpi-out:not([hidden])')
    /* An item the server no longer lists is let go, with a screen it had open. */
    const letGoUnlisted = (inUse = []) => letGo(kept.prune(current.key, key, all.map(nameOf).concat(inUse)))
    if (!all.length && !isInUse) {
      body.classList.add('is-wide')
      el.list.replaceChildren()
      el.select.replaceChildren()
      const isConnecting = conn().state === 'connecting'
      const { unread } = snap() || {}
      /* A failure is said once, in the notice under the server's name. */
      shownItem = null
      if (snap()) letGoUnlisted()
      /* What is in a list that the server could not give is not known, so nothing says that it is empty. */
      const isUnread = !!unread && unread[key]
      const words = isConnecting ? 'connecting' : isUnread ? '' : isUnknown(conn()) ? 'connectFirst' : 'empty'
      showInPane(h('p', { class: 'mcpi-empty' + (isConnecting ? ' mcpi-busy' : ''), text: words && (() => ui[words]) }))
      return
    }
    const wanted = sought != null ? all.findIndex((item) => nameOf(item) === sought) : -1
    const mark = (i) => {
      ;[...el.list.children].forEach((button, index) => button.classList.toggle('is-on', index === i))
      el.select.selectedIndex = i
    }
    const pick = (i) => {
      /* Once only: a tool the server does not have is dropped here too. */
      const call = key === 'tools' ? toolCalls.take(current.url) : null
      if (call && cfg.syncUrl) setQuery(addressQuery(current))
      const linkTexts = call && call.tool === nameOf(all[i]) ? call.values : null
      /* Once only as well, and for the server it was handed for. */
      const handed = key === 'tools' && handedCall && handedCall.server === current.key ? handedCall : null
      if (handed) handedCall = null
      const given = handed && handed.tool === nameOf(all[i]) ? handed.values : null
      const where = { server: current.key, tab: key, name: nameOf(all[i]) }
      let view = kept.find(where, all[i], conn(), linkTexts || given)
      if (!view) {
        view = pane[key](all[i], linkTexts, given)
        view.pane.dataset.kept = 'true'
        letGo([kept.keep(where, all[i], conn(), view)].filter(Boolean))
      }
      mark(i)
      el.pane.dataset.item = nameOf(all[i])
      openedIn.set(openedKey(key), nameOf(all[i]))
      shownItem = all[i]
      shownKey = current.key
      keepPlace()
      showInPane(view.pane)
      letGoUnlisted()
      /* What the connection changed while it was away, such as subscriptions ended by a reconnect. */
      if (view.refresh) view.refresh()
      el.pane.scrollTop = 0
      markShare()
    }
    el.list.replaceChildren(...all.map((item, i) => h('button', { type: 'button', class: 'mcpi-pick', text: nameOf(item), onclick: () => pick(i) })))
    el.select.replaceChildren(...all.map((item) => h('option', { text: nameOf(item) })))
    el.select.onchange = () => pick(el.select.selectedIndex)
    if (isInUse || (isShown && wanted >= 0 && JSON.stringify(all[wanted]) === JSON.stringify(shownItem))) {
      letGoUnlisted([sought])
      mark(wanted)
      const view = kept.find({ server: current.key, tab: key, name: sought }, shownItem, conn(), null)
      if (view && view.refresh) view.refresh()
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
    const hasEnded = connection.state === 'connected' && endedSignIn.has(current.key)
    el.status.textContent =
      connection.state === 'connected'
        ? hasEnded
          ? ui.needSignIn
          : ui.statusConnected
        : connection.state === 'connecting'
          ? ui.connecting
          : connection.state === 'failed'
            ? connection.needAuth
              ? ui.needSignIn
              : ui.statusFailed
            : ui.statusIdle
    el.status.dataset.state = shownState(connection)
    const info = snapshot && snapshot.info
    const serverInfo = (info && info.serverInfo) || {}
    renderConnection()
    showConnectNow(connection)
    instructions.show((info && info.instructions) || '')
    about.show(current.desc || '')
    unseen.show([
      [ui.unseenServer, current.name],
      [ui.unseenServer, serverInfo.name],
      [ui.unseenServer, serverInfo.title],
      [ui.unseenServer, serverInfo.version],
      [ui.about, current.desc],
      [ui.instructions, info && info.instructions],
    ])
    renderLinks()
    markCards()
    /* logging/setLevel is of the 2025 revisions only; the modern one has no such request. */
    el.level.hidden = !(connection.state === 'connected' && info && info.capabilities && info.capabilities.logging && info.era !== 'modern')
    ping.title = connection.state === 'connected' && info && info.era === 'modern' ? ui.pingModern : ping.querySelector('span').textContent
    /* A server that once asked for authentication keeps its OAuth button (if it vanished after a failed OAuth, nobody would know what happened). */
    if (connection.needAuth) current.wantsAuth = true
    /* A sign-in kept from before a reload is one too: the server is not asked again whether it wants one. */
    const wants = connection.needAuth || current.wantsAuth || (current.custom && auth.hasTokens(current))
    /* Headers named by a link (&h=) or by the registry show their fields right away, before any 401. */
    const named = headerNamesOf(current)
    signFold.el.hidden = !(current.custom && (wants || connection.state === 'failed' || named.length || current.oauthClient))
    signIn.hidden = !wants
    showClient()
    showClientNeeded(connection, wants)
    /* What to do next stays by the sign-in controls. What failed and where is the notice above, with its way into Debug. */
    const needed = (connection.state === 'failed' && connection.needAuth) || hasEnded
    authNote.textContent = needed ? ui.failAuth : ''
    const toType = named.some((name) => !(current.headers || {})[name]) || clientFields.missing()
    signFold.render({ server: current, state: connection.state, needed, toType, names: named })
    const notice = noticeOf(connection)
    notice.refresh()
    if (el.alert.firstChild !== notice.el) el.alert.replaceChildren(notice.el)
    /* A server shared for sign-in waits for it: the arrival notice says what to do, so it is not shown as a failure. */
    el.alert.hidden = renderArrival(connection) === 'auth'
    if (el.tabs.firstChild) renderTabs()
    showHeaders(named)
  }

  /* Never connected, so what it has is not known: there are no lists to show, not empty ones. */
  const isUnknown = (connection) => connection.state === 'idle' && !snap()
  /* A server held for the press on its notice has its button there. */
  function showConnectNow(connection) {
    const waits = connection.state === 'idle' && holdNote.server !== current
    const hadFocus = focusedAt(root) === connectNow
    connectNow.hidden = !waits
    ping.hidden = reconnect.hidden = waits
    if (hadFocus && !waits) reconnect.focus({ preventScroll: true })
    el.tabs.hidden = isUnknown(connection)
  }

  function markCards() {
    for (const card of serverCards()) {
      const isOpen = !!current && card.dataset.key === current.key
      card.classList.toggle('is-on', isOpen)
      card.setAttribute('aria-pressed', isOpen ? 'true' : 'false')
      card.dataset.state = conns[card.dataset.key] ? shownState(conns[card.dataset.key]) : 'idle'
    }
    tellHost()
  }
  /* A server left while it connects goes on without the page: its card alone tells how it ended. */
  const showState = (server) => (current === server ? renderHead() : markCards())

  function renderConnection() {
    const snapshot = snap()
    connFold.render({ server: current, connection: conn(), info: snapshot && snapshot.info, usual: pinnedStore.usual(current) })
  }
  /* The time limits and what is typed as header values, by either of the two buttons that save: neither loses the other's. */
  function saveAll() {
    const typed = connFold.read()
    if (!typed) return
    if (current.custom) takeHeaders(current)
    reopenWith(typed.timeouts)
  }
  async function reopenWith(timeouts) {
    const server = current
    keepTimeouts(server, timeouts)
    await reopen(server)
    /* On a phone the form's end is far below what says that it failed. Whoever is still there is shown it. */
    const isStillThere = current === server && conn().state === 'failed' && connFold.el.matches(':focus-within')
    if (isStillThere) (el.alert.hidden ? el.arrival : el.alert).scrollIntoView({ block: 'nearest' })
  }
  /*
   * The connection of a server is ended, by the person for the open one or by the page that hosts the inspector for any. What was read
   * from the server stays on the page, and the next request of the person connects again.
   */
  function disconnectFrom(server) {
    const connection = conns[server.key]
    if (!connection) return
    questions.end(connection)
    connection.disconnect()
    if (arrival.key === server.key) arrival.closed = true
    showState(server)
    markShare()
    if (current === server) selectTab(tab, el.pane.dataset.item, true, true)
  }
  function disconnect() {
    disconnectFrom(current)
  }
  /*
   * The person signs out of the open server. Its connection ends and what is kept of the sign-in goes at once, then the authorization
   * server is asked to take the tokens back: resolves to what became of that. Nothing connects again by itself.
   */
  function signOut() {
    const server = current
    questions.end(conn())
    endedSignIn.delete(server.key)
    if (signNotice.key === server.key) signNotice = NO_NOTICE
    pressedSignIn.delete(server.key)
    trip.drop(server.url)
    /* The row stays, to say what became of it and to sign in again. */
    server.wantsAuth = true
    const asked = clearSignIn(auth, server, { conn: conn() })
    if (arrival.key === server.key) arrival.closed = true
    renderHead()
    markShare()
    selectTab(tab, el.pane.dataset.item, true, true)
    return asked
  }
  /*
   * The person signs in to a server by a button, again when it is signed in to: as the first time, or with asked, a scope, besides what
   * the sign-in has. A server refused for its scope while connecting is signed in to for that scope.
   */
  function signInAgain(server, asked) {
    const held = auth.signedIn(server)
    const needed = asked || scopeAsked(conns[server.key] && conns[server.key].failure) || ''
    return reopen(server, { oauth: true, anew: !!held, scope: needed ? scopesTogether(held && held.scope, needed) : '' })
  }
  /* The open tool and the texts typed in it, when a tool is what is open. */
  function openTyped() {
    if (!current || tab !== 'tools' || !shownItem || shownKey !== current.key) return null
    const view = kept.find({ server: current.key, tab, name: nameOf(shownItem) }, shownItem, conn(), null)
    return view && view.typed ? { tool: nameOf(shownItem), values: view.typed() } : null
  }
  /*
   * A failure says that the sign-in of a connected server ended (401), or is not enough for what was asked (403 insufficient_scope).
   * The failure is told what only the page knows of it (failure.js), a server whose sign-in ended waits for one, and what comes back is
   * the button to sign in with: { icon, words, press }, or null where there is nothing to press. typed: the open tool and its texts,
   * which go along when the page leaves, but for the inputs that could hold a secret.
   */
  function signInAfter(failure, connection, typed) {
    const why = signInOf(failure)
    const { server } = connection
    if (!why || connection.state !== 'connected') return null
    const held = server.custom ? auth.signedIn(server) : null
    const sorted = typed ? linkValues(typed.values, connection.trace.scrub) : null
    const leaving = (start) => () => {
      const pressed = sorted ? { url: server.url, call: { tool: typed.tool, values: sorted.carried, typed: true } } : null
      tripCall = pressed
      /* A press that ends without leaving takes back what it set, and not what a later press did. */
      const forget = () => {
        if (tripCall === pressed) tripCall = null
      }
      start().then(forget, forget)
    }
    if (why === 'scope') {
      if (!held) return null
      if (held.scope) failure.held = held.scope
      return { icon: 'key', words: () => ui.scopeAsk, press: leaving(() => signInAgain(server, failure.scope)) }
    }
    endedSignIn.add(server.key)
    /* Refused with no sign-in at all: the server lets anybody connect, and asks for one only here. */
    failure.first = !connection.signsIn && !headerNamesOf(server).length
    /* What a link's arrival said of the connection is no longer so. */
    if (arrival.key === server.key) arrival.closed = true
    if (!server.custom) {
      failure.ended = 'only'
      return null
    }
    server.wantsAuth = true
    /* A header token is typed on this page, which stays. A sign-in with OAuth leaves it. */
    if (headerNamesOf(server).length && !held) {
      failure.ended = 'again'
      return { icon: 'down', words: () => ui.arriveToFields, press: showFields }
    }
    failure.ended = !sorted ? 'only' : sorted.leftOut.length ? 'secrets' : 'again'
    return { icon: 'key', words: () => (failure.first ? ui.oauthBtn : ui.signAgain), press: leaving(() => signInAgain(server)) }
  }
  /* The same when no press on a tool, a prompt or a resource brought it up (a list read again, a ping): said under the head. */
  function signInUnasked(error, connection) {
    const failure = failureOf(error, connection.trace.events)
    if (!signInOf(failure) || connection.state !== 'connected') return
    const isOpen = !!current && conns[current.key] === connection
    const button = signInAfter(failure, connection, isOpen ? openTyped() : null)
    /* There is nothing here to run once more: the first line says it all, but for a scope, where the second says what still works. */
    const notice = () => {
      const { title, means } = failureWords(failure, ui)
      return { kind: 'auth', icon: 'key', title, words: failure.why === 'scope' ? means : '', button }
    }
    signNotice = { key: connection.server.key, notice }
    /* One that is not open is told by its card alone, as one left while it connects is. */
    showState(connection.server)
  }
  /* The time limit that ended connecting, by its name, or ''. */
  const limitPassed = ({ failure }) => (failure && failure.code === 'REQUEST_TIMEOUT' && failure.data && failure.data.limit) || ''

  /*
   * Arriving by a link, one notice under the server's name says where things stand: connecting, connected (and what comes next),
   * shared for OAuth or for header tokens and waiting for them. A failure is the failure notice's. Picking a card shows none.
   */
  const noArrival = () => ({ key: '', to: '', closed: false, shown: '' })
  let arrival = noArrival()
  /* The notice of a link that waits for a press. It goes when its server is connected by any button, or taken off the list. */
  let holdNote = { server: null, el: null }
  function dropHoldNote(server) {
    if (!server || holdNote.server !== server) return
    holdNote.el.remove()
    holdNote = { server: null, el: null }
  }
  /* The server refuses the token of a sign-in just done: another one is not the way on, and the failure notice says what happened. */
  const isTokenRefused = ({ trace }) => {
    const { hint } = judge(trace.events).failure || {}
    return !!hint && hint.code === 'stillDenied' && hint.status === 401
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
      /* What the person typed before signing in again is theirs, not a link's. */
      const filledWords = arrival.typed ? ui.arriveToolBack : arrival.handed ? ui.arriveToolGiven : ui.arriveToolFilled
      const toolWords = fillWords(listed ? (filled ? filledWords : ui.arriveTool) : ui.arriveToolMissing, { tool: arrival.tool })
      return { kind: listed ? 'ok' : 'warn', icon: listed ? 'check' : 'warn', title: ui.arriveOk, words: [toolWords, next].filter(Boolean).join(' ') }
    }
    if (connection.state !== 'failed') return { kind: 'wait', title: ui.arriveWait, words: '' }
    if (!connection.needAuth || isTokenRefused(connection)) return null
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
        button: { icon: 'down', words: ui.arriveToSecret, press: showSecret },
      }
    }
    return {
      kind: 'auth',
      icon: 'key',
      title: arrival.oauth || current.oauthClient ? ui.arriveOauth : ui.arriveSignIn,
      words: toolNext(ui.arriveOauthNext),
      button: { icon: 'key', words: ui.oauthBtn, press: () => signIn.click() },
    }
  }
  /* Drawn again only when what it says changes, so a screen reader hears each change once. Returns its kind. */
  function renderArrival(connection) {
    /* A sign-in that ended or is not enough is said in the same box, in place of what a link's arrival says. */
    const told = current && signNotice.key === current.key ? signNotice.notice() : null
    const notice = told || (current && arrival.key === current.key && !arrival.closed ? arrivalOf(connection) : null)
    const shown = notice ? notice.kind + notice.title + notice.words + (told ? ' ' : '') : ''
    el.arrival.hidden = !notice
    if (shown === arrival.shown) return notice && notice.kind
    arrival.shown = shown
    if (!notice) {
      el.arrival.replaceChildren()
      return null
    }
    el.arrival.className = 'mcpi-arrival is-' + notice.kind
    el.arrival.setAttribute('role', told ? 'alert' : 'status')
    el.arrival.replaceChildren(
      notice.kind === 'wait' ? h('span', { class: 'mcpi-arrival-spin', 'aria-hidden': 'true' }) : lineIcon(notice.icon, 18),
      h(
        'div',
        { class: 'mcpi-arrival-text' },
        h('b', { text: notice.title }),
        notice.words ? h('p', { text: notice.words }) : null,
        notice.button ? iconButton(notice.button.icon, notice.button.words, { class: 'mcpi-btn', onclick: notice.button.press }) : null,
      ),
    )
    if (notice.kind !== 'wait')
      el.arrival.append(
        removeButton(() => ui.close, {
          class: 'mcpi-arrival-close',
          onclick: () => {
            if (told) signNotice = NO_NOTICE
            else arrival.closed = true
            renderHead()
          },
        }),
      )
    return notice.kind
  }
  /* To the first empty header value, so only the value is left to write. */
  function showFields() {
    signFold.open()
    const fieldToFill = tokenForm.querySelector('input[aria-invalid]') || tokenForm.querySelector('input')
    fieldToFill.scrollIntoView({ block: 'center' })
    fieldToFill.focus()
  }
  function showSecret() {
    signFold.open()
    clientFields.focusSecret()
  }

  /*
   * A row for each header the server is sent, its value when there is one. They are written again only when that changes
   * (another server, a save), so what is being typed into the other rows stays.
   */
  let headersShown = ''
  function showHeaders(names) {
    const rows = names.map((name) => ({
      name,
      value: (current.headers || {})[name] || '',
      isSecret: !(current.plainHeaders || []).includes(name),
      need: needOf(current, name),
      asked: true,
    }))
    const shown = current.key + JSON.stringify(rows)
    if (shown === headersShown || tokenRows.editing()) return
    headersShown = shown
    tokenRows.set(rows)
    showMissing()
  }
  function showMissing() {
    const missing = tokenRows.missing()
    headersMissing.hidden = !missing.length
    say(headersMissing, () => fillWords(ui.headersEmpty, { n: missing.length, list: missing.join(', ') }))
  }

  function renderLinks() {
    const links = serverLinks(current)
    /* As the browser reads it: a host in other letters shows its xn-- form. */
    const withoutScheme = (url) => withoutEndSlashes(new URL(url).href.replace(/^https:\/\//, ''))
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
  const connectLinkOf = (server, clientId, addOnly) => pageLink(pageUrl(), linkOf(server) + '&to=' + clientId + (addOnly ? '&add' : ''))
  /* A registry card has no key of its own yet: until it is opened, it is linked as a server added by its registry name. */
  const linkable = (server) => (server.key ? server : { custom: true, id: server.id, url: server.url, hint: server.hint, needs: server.needs })
  /*
   * An address with a key in its path or query (as some hosted servers give out) is the link itself when the link is ?u=<address>:
   * the link's place says so, and has no badges, which are for a public README.
   */
  const hasSecretInLink = (server) => maskedUrl(server.url) !== server.url && /[?&]u=/.test(linkOf(linkable(server)))
  /* Reachable from a browser: connected, or asking for sign-in (its 401 came back readable). */
  const answered = (connection) =>
    !!connection && (connection.state === 'connected' || connection.disconnected || (connection.state === 'failed' && !!connection.needAuth))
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
    const waits = connection.state === 'failed' ? connection.needAuth : connection.state === 'connected' && endedSignIn.has(connection.server.key)
    return waits ? 'auth' : connection.state
  }

  const prefs = sharePrefs(stores)
  /*
   * What openSharePopup (share-popup.js) needs to know of one server and one of its links: the inspector link,
   * or with to, a connect link for that AI app (a client of add-to-ai.js), or for whichever its receiver picks (PICK_CLIENT).
   * With call ({ tool, values }), the inspector link opens that tool with those input texts.
   * With addOnly, the connect link only adds (&add): whoever opens it gets the popup, and their page asks the server nothing.
   */
  function shareOf(server, to, call, addOnly) {
    const linked = linkable(server)
    const name = nameOfServer(server)
    const client = to && to !== PICK_CLIENT ? to : null
    const link = to ? connectLinkOf(linked, client ? client.id : PICK_CLIENT, addOnly) : shareLink(linked, call ? toolQuery(call.tool, call.values) : '')
    const notes = []
    /* A badge pointing at this computer opens only here, which no one who sees it elsewhere could tell. */
    if (isPrivateAddress(pageUrl())) notes.push({ class: 'mcpi-badge-local', text: fillWords(ui.badgeLocal, { v: hostOf(pageUrl()) }) })
    /* Not secrets, but in the link for anyone who sees it. */
    const tokenHeaders = headerNamesOf({ headers: linked.headers, authHeaders: linked.authHeaders, authHeader: linked.authHeader })
    if (oauthClientOf(linked.oauthClient) && !tokenHeaders.length) notes.push({ class: 'mcpi-share-client', text: ui.shareClientId })
    return {
      name,
      host: hostOf(server.url),
      /* As they are now: a popup stays in the language it was opened in. */
      ui: { ...ui },
      link,
      /* The icon of the button on a card that opens the same screen. */
      icon: to ? 'ai' : 'flask',
      title: client ? fillWords(ui.shareAppTitle, { c: client.label }) : to ? ui.shareAnyTitle : ui.shareTryTitle,
      does: addOnly ? ui.shareAddOnly : client ? fillWords(ui.shareAppNote, { c: client.label }) : to ? ui.shareAnyNote : ui.shareTryNote,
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
  const showShare = (server, to, addOnly) => openSharePopup(shareOf(server, to, null, addOnly))
  /*
   * A link to one tool of the open server. The popup says first what values go in it, and which are left out.
   * secretNames: the inputs marked Secret.
   */
  function shareTool(tool, typed, secretNames) {
    const { carried, leftOut, marked } = toolLinkValues(typed, secretNames, conn().trace.scrub)
    const share = shareOf(current, '', { tool: tool.name, values: carried })
    openSharePopup({
      ...share,
      title: ui.shareToolTitle,
      does: ui.shareToolNote,
      subject: tool.name,
      carries: { values: carried, leftOut, marked },
      tooLong: share.link.length > TOOL_LINK_MAX ? fillWords(ui.shareToolLong, { n: share.link.length, max: TOOL_LINK_MAX }) : '',
    })
  }

  /*
   * The popup gets the token so it can put it in what is copied; the links it offers never carry one.
   * A server the browser was kept from cannot be shared as one that answers here, but it can be passed on to be added: its links only add.
   */
  const addTo = (server, extra) => {
    const here = servers.find((other) => serverUrl(other.url) === serverUrl(server.url))
    const addOnly = blockedByBrowser(here && conns[here.key])
    return openAddToAi(
      {
        url: server.url,
        name: server.name,
        id: server.id,
        headers: server.headers,
        headerNames: headerNamesOf(server),
        headerExamples: Object.fromEntries(headerNamesOf(server).map((name) => [name, (needOf(server, name) || {}).example || ''])),
        hint: server.hint,
        oauth: !!server.wantsAuth && !server.headers,
      },
      Object.assign(
        {
          ...(sharesLinks ? { onShare: (client) => showShare(server, client || PICK_CLIENT, addOnly) } : {}),
          shareOff: addOnly ? '' : shareOffWhy(server.url),
          lang: cfg.lang,
          ui: cfg.addToAiUi,
          root,
          ...(drawsIcons ? {} : { icons: false }),
        },
        extra,
      ),
    )
  }
  /*
   * The server as this site itself lists it, by address: pinned, or in its featured list.
   * A name in the registry (&r=) does not make it one: whoever made the link chose the name, and anyone can publish there.
   */
  async function listedHere(server) {
    if (!server.custom) return server
    await pinnedReady
    const url = serverUrl(server.url)
    return servers.find((other) => !other.custom && serverUrl(other.url) === url) || (registry && registry.listed(url))
  }
  /* The same, without waiting long for the site's lists: one that does not come in time lists nothing. */
  let listWait = 0
  async function soon(listing) {
    const late = new Promise((resolve) => (listWait = setTimeout(resolve, LIST_WAIT)))
    const listed = await Promise.race([listing.catch(() => null), late])
    clearTimeout(listWait)
    return listed
  }
  const listedSoon = (server) => soon(listedHere(server))
  /* On to the AI client a connect link named, once the server answers here. */
  async function handOn(server, to) {
    const listed = await listedSoon(server)
    /* Over another server that the person opened meanwhile, no popup comes up. */
    if (destroyed || !conns[server.key] || current !== server) return
    /* The address is the site's, but its name came from a registry entry of somebody else's: it goes on as the site lists it. */
    const known = listed && server.id && server.id !== listed.id ? { ...server, ...cardMeta(listed) } : server
    const client = to === PICK_CLIENT ? {} : { client: to, autoOpen: true }
    setTimeout(() => addTo(known, { ...client, verified: true, unlisted: !listed }), 0)
  }
  /* The tool count once listed here, else the one its card gives. */
  const toolCountOf = (server) => {
    const listed = server.key && data[server.key]
    if (listed && Array.isArray(listed.tools)) return listed.tools.length
    return server.counts && typeof server.counts.tools === 'number' ? server.counts.tools : null
  }
  /*
   * Before a request a person pressed for: waits for a connect that is under way (starting another would end it), connects when
   * there is none, and says so when the connection is still not there (overtaken by Reconnect), where sending would fail as if the network had.
   * signal: the person cancelled that request. Nothing connects for it any more.
   */
  const connecting = {}
  async function ready(server, signal) {
    const connection = conns[server.key]
    const waits = connection.state === 'connecting'
    while (connection.state === 'connecting' && connecting[server.key]) await connecting[server.key].catch(() => {})
    if (signal && signal.aborted) return
    /* Ended by the person meanwhile (signed out, disconnected): nothing connects again by itself. */
    const wasEnded = waits && connection.state === 'idle'
    if (connection.state !== 'connected' && !wasEnded) {
      await connect(server, true)
      showListsOf(server)
    }
    if (connection.state === 'connected') return
    const words = () => (wasEnded ? ui.cancelled : ui.failRestarted)
    throw Object.assign(new Error(words()), { restarted: true, words })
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
    /* Connecting anew is the answer to a sign-in that ended: what was said of it is over. */
    endedSignIn.delete(server.key)
    if (signNotice.key === server.key) signNotice = NO_NOTICE
    showState(server)
    /* What was said of a server that is not connected is not so any more. */
    if (current === server && !snap()) selectTab(tab)
    markShare()
    try {
      connecting[server.key] = connection.connect(opts)
      const live = await connecting[server.key]
      const old = data[server.key] || {}
      data[server.key] = Object.assign({}, old, live)
      if (connection.state === 'connected') keepConnected(server)
      /* Connected, so the server is known to answer: now it can go on to the AI client the link named. */
      const to = shares && connection.state === 'connected' && handoff.take(server.url)
      if (to && cfg.syncUrl && current === server) setQuery(addressQuery(server))
      if (to) handOn(server, to)
    } catch (error) {
      /* Overtaken by Reconnect, or closed by remove or destroy: the newer run draws what is right. */
      if (error && error.superseded) return
      markShare()
      showState(server)
      if (current === server && !quiet && !itemsOf(tab).length) selectTab(tab)
      throw error
    }
    markShare()
    showState(server)
  }

  /* After a connection made in place of one that ended: what the server lists may be other than before. */
  const showListsOf = (server) => current === server && selectTab(tab, el.pane.dataset.item, true, true)

  /* wrap: the card pressed, when it was pressed in the registry list (the inspector opens under it there). */
  /* where: the tab to show in place of the first one, and the item of it, for a page that opens a server at a place ({ tab, item, values }). */
  async function select(server, wrap, quiet, hold, where) {
    if (destroyed) return
    const again = !where && current === server && stateOf(server) === 'connected'
    const first = (where && where.tab) || (where || toolCalls.peek(server.url) ? 'tools' : openedTab.get(server.key)) || 'tools'
    /* By its name, as the lists have it, or by the address of a resource. Looked for at each try: the lists are read once it connects. */
    const itemAsked = () => {
      if (!where || where.item == null) return undefined
      const found = itemsOf(first).find((item) => [nameOf(item), item.uri, item.uriTemplate].includes(where.item))
      return found ? nameOf(found) : where.item
    }
    /* The notice of a link is for the server it opened: another one opened, it does not come back. */
    if (arrival.key && arrival.key !== server.key) arrival = noArrival()
    current = server
    pressed = wrap || null
    if (!conns[server.key]) conns[server.key] = newConn(server)
    if (stateOf(server) !== 'connected') keepPlace()
    /* An address connects whoever opens it, so one that waits for the person's press is not in it yet, or a reload would connect. */
    if (cfg.syncUrl && !quiet) setQuery(hold && !server.held && stateOf(server) !== 'connected' ? '' : addressQuery(server))
    /* One that has not connected yet has a card only while it is open. */
    if (ofKind('opened').length) renderServers()
    else {
      renderHead()
      placeMain()
    }
    /* Pressed while it is the open one: what is in it stays as it is. */
    if (again) selectTab(tab, el.pane.dataset.item, true)
    else selectTab(first, itemAsked())
    if (hold) return
    if (conns[server.key].state === 'idle' || conns[server.key].state === 'failed') {
      const had = itemsOf('tools').length
      try {
        await connect(server, true)
        if (current === server) {
          renderHead()
          if (!had) selectTab(first, itemAsked())
          else showListsOf(server)
        }
      } catch (error) {
        if (current === server && !had) selectTab(tab)
      }
    }
  }

  async function reopen(server, opts) {
    questions.end(conn())
    conn().close()
    const press = opts && opts.oauth && !opts.callback ? Symbol('press') : null
    /* An earlier press is given up with its connect: an answer that still comes for it does not take the page away. */
    pressedSignIn.delete(server.key)
    /* A sign-in starts afresh: nothing kept from one that never came back. */
    if (press) {
      pressedSignIn.set(server.key, press)
      auth.startSignIn(server, { anew: !!opts.anew })
      trip.drop(server.url)
    }
    try {
      await connect(server, true, opts)
    } catch (error) {
      /* shown in head */
    } finally {
      /* Pressed again meanwhile: the later press is still under way. */
      if (press && pressedSignIn.get(server.key) === press) pressedSignIn.delete(server.key)
    }
    if (current === server) {
      renderHead()
      /* The item open is kept as it is when the server still has it unchanged: what was typed, and a call waiting for this connection. */
      selectTab(tab, el.pane.dataset.item, true)
    }
  }

  /*
   * The Back button brings this page back as it was left, in browsers that keep it (Safari), but with every request and event stream of it
   * ended. So each connection ends, and the open server is connected again as by a page loaded anew: with the sign-in there was, where
   * another one was given up. A moment after this Safari empties the fields that browsers are not to fill in, typed in or not: what was in
   * them is put back. While it was kept the page heard of no change to the lists, so they are read again.
   */
  const onBack = ({ persisted }) => {
    if (!persisted) return
    catchUp()
    const fields = [...root.querySelectorAll('input[autocomplete=off]')].map((field) => [field, field.value])
    setTimeout(() => {
      for (const [field, value] of fields) if (!field.value) field.value = value
    })
    const wasOpen = current && conn().state !== 'idle'
    for (const connection of Object.values(conns)) {
      questions.end(connection)
      connection.close()
    }
    if (wasOpen) reopen(current)
  }
  window.addEventListener('pageshow', onBack)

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
    /* Hidden (a site's own tabs), a list has no rows to go by. What is open in it stays there until it shows. */
    if (wrap && !wrap.parentElement.clientWidth && main.parentElement === wrap.parentElement) return
    const shelfOf = wrap && [...Object.values(shelves), ...(registry ? [registry.shelf] : [])].find((one) => one.row === wrap.parentElement)
    const inShelf = shelfOf && shelfOf.slides() ? shelfOf.el : null
    const last = inShelf || (wrap ? rowEnd(wrap, main) : el.servers)
    if (inShelf) requestAnimationFrame(() => wrap.isConnected && shelfOf.show(wrap))
    /* No parent: the page took the inspector down before this ran. */
    if (last.parentNode && last.nextElementSibling !== main) move(last.parentNode, main, last.nextSibling)
  }
  /* Out of cards that are about to be drawn again: gone with them, a tool's screen in it would start over. */
  const takeOutMain = (...lists) => {
    if (lists.some((list) => list.contains(main))) move(root, main)
  }
  let placing = 0
  let placedAt = 0
  /* The width that counts is the root's: a page can open or close a column beside the inspector with its window as it was. */
  const widthWatch = new ResizeObserver(() => {
    if (root.clientWidth === placedAt) return
    placedAt = root.clientWidth
    cancelAnimationFrame(placing)
    placing = requestAnimationFrame(() => {
      placeMain()
      theme.check()
    })
  })
  widthWatch.observe(root)

  const serverCards = () => [el.servers, el.serversAfter].flatMap((container) => [...container.querySelectorAll('.mcpi-server')])
  /* Puts these in place of what was there. The address form is in both and is not taken out, so who types in it types on. */
  function replaceAll(container, nodes) {
    for (const child of [...container.childNodes]) if (!nodes.includes(child)) child.remove()
    let next = container.firstChild
    for (const node of nodes)
      if (node === next) next = next.nextSibling
      else container.insertBefore(node, next)
  }
  /* What has the focus and is drawn anew or moved, to give it back: the setting over the cards, or a button of a card. */
  function keepFocus() {
    const focused = focusedAt(root)
    if (focused === connectsOnSelect) return () => connectsOnSelect.focus({ preventScroll: true })
    const isOfRow = focused && Object.values(shelves).some(({ el: shelf, toggle }) => focused === toggle || focused.parentElement === shelf)
    if (isOfRow) return () => focused.focus({ preventScroll: true })
    const wrap = focused && focused.closest('.mcpi-card-wrap')
    if (!wrap || !(el.servers.contains(wrap) || el.serversAfter.contains(wrap))) return () => {}
    const at = [...wrap.querySelectorAll('button')].indexOf(focused)
    return () => {
      const again = [...root.querySelectorAll('.mcpi-server')].find((card) => card.parentElement.dataset.url === wrap.dataset.url)
      const button = again && again.parentElement.querySelectorAll('button')[at]
      if (button) button.focus({ preventScroll: true })
    }
  }
  const newShelf = () => cardShelf({ words: () => ui.shelf, onToggle: () => placeMain() })
  const shelves = { mine: newShelf(), recent: newShelf() }
  function renderServers() {
    tellHost()
    /* Opened by a link and not connected yet: a card of its own while it is open. One pressed in the registry list has its card there. */
    const openOnly = current && current.kind === 'opened' && !(pressed && pressed.isConnected) ? [current] : []
    const withCard = servers.filter((server) => server.kind !== 'opened').concat(openOnly)
    const lines = hostLines(withCard.map((server) => server.url))
    const card = (server) => {
      const sub = lines[withCard.indexOf(server)]
      const passOn = { onShare: sharesLinks ? (shared) => showShare(shared) : null, onAdd: shares ? addTo : null }
      return cardOf(server, { ui, sub, icons: drawsIcons, onIcon: pictureTold(server), onOpen: open, onRemove: remove, ...passOn })
    }
    /* The setting for pressing a card stands once, by the title of the first cards: the registry's when there are no others. */
    let hasSetting = false
    const group = (label, list) => {
      const title = h('p', { class: 'mcpi-label' }, label, list[0].custom && list !== openOnly ? h('span', { text: ' ' + list.length + ' / ' + CAP }) : null)
      const head = hasSetting ? title : h('div', { class: 'mcpi-list-head' }, title, connectsRow)
      hasSetting = true
      return [head, h('div', { class: 'mcpi-cards' }, list.map(card))]
    }
    const shelf = (label, kind, empty) => {
      const list = ofKind(kind)
      const title = h(
        'p',
        { class: 'mcpi-label' },
        label,
        ' ',
        h('span', { class: 'mcpi-list-end' }, h('span', { class: 'mcpi-list-count', text: list.length + ' / ' + CAP }), shelves[kind].toggle),
      )
      const head = hasSetting ? title : h('div', { class: 'mcpi-list-head' }, title, connectsRow)
      hasSetting = true
      shelves[kind].draw(list.length ? list.map(card) : [h('p', { class: 'mcpi-shelf-empty', text: empty })])
      return [head, shelves[kind].el]
    }
    const pinned = servers.filter((server) => !server.custom)
    const blocks = {
      servers: () => (pinned.length ? group(() => ui.ours, pinned) : []),
      add: () => [addForm],
      mine: () => (ofKind('mine').length ? shelf(() => ui.mine, 'mine') : []),
      recent: () => [
        ...(openOnly.length ? group(() => ui.opened, openOnly) : []),
        ...shelf(
          () => ui.recent,
          'recent',
          () => ui.shelf.empty,
        ),
      ],
    }
    const cut = layout.includes('registry') ? layout.indexOf('registry') : layout.length
    const drawn = (names) => names.filter((name) => blocks[name]).flatMap((name) => blocks[name]())
    const focusAgain = keepFocus()
    takeOutMain(el.servers, el.serversAfter)
    replaceAll(el.servers, drawn(layout.slice(0, cut)))
    replaceAll(el.serversAfter, drawn(layout.slice(cut + 1)))
    if (!hasSetting && registry) registry.head.append(connectsRow)
    focusAgain()
    if (current) renderHead()
    placeMain()
    markShare()
  }
  let revealedAt = -Infinity
  /* The person scrolls on their own: they are not taken back. */
  const leaveReveal = () => (revealedAt = -Infinity)
  const SCROLLED_BY = ['wheel', 'touchmove', 'keydown']
  for (const eventName of SCROLLED_BY) window.addEventListener(eventName, leaveReveal, { passive: true })
  function reveal(always, instant) {
    const top = main.getBoundingClientRect().top
    if (!always && top < window.innerHeight * 0.55) return
    revealedAt = performance.now()
    main.scrollIntoView({ block: 'start', behavior: instant || window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }
  /* A card that comes in above the open server pushes it down: what the person reads stays where it was. */
  function renderServersInPlace() {
    const top = main.getBoundingClientRect().top
    renderServers()
    if (main.hidden || !window.scrollY) return
    /* Still on the way to the open server: on to where it is now. */
    if (performance.now() - revealedAt < REVEAL_MS) return reveal(true)
    const pushed = main.getBoundingClientRect().top - top
    if (pushed) window.scrollBy({ top: pushed, behavior: 'instant' })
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
    select(server, wrap, false, !connectsOnSelect.checked)
    reveal(true)
  }

  /*
   * One server is always open. With no link, that is the first well-known one, else the first in the lists; a page that pins servers
   * and gives no featured list of its own opens its first pinned one. After the open one is removed, the lists come first. Either opens quietly: no scrolling, and the address stays as it is. options.openFirst: false turns it off.
   */
  function openDefault(removedUrl) {
    if (destroyed || current || cfg.openFirst === false) return
    const next = servers.find((server) => server.url !== removedUrl && !server.held && server.kind !== 'opened')
    const last = removedUrl ? null : place.read()
    const lastServer = last && servers.find((server) => server.key === last.server && !server.held && server.kind !== 'opened')
    if (lastServer) {
      goBackTo(last)
      select(lastServer, null, true, !connectsOnSelect.checked)
      return
    }
    /* The person took the last one off: nothing comes into the list by itself. */
    if (!next && (removedUrl || (last && !last.server))) return
    const ownFirst = cfg.featured == null && servers.some((server) => !server.custom)
    const firstKnown = !ownFirst && registry && registry.first()
    if (firstKnown && !removedUrl) {
      const server = add(firstKnown.card.url, 'opened', cardMeta(firstKnown.card))
      if (server) select(server, firstKnown.wrap && firstKnown.wrap.isConnected ? firstKnown.wrap : null, true, !connectsOnSelect.checked)
    } else if (next) select(next, null, true, !connectsOnSelect.checked)
  }

  function forget(server) {
    dropHoldNote(server)
    if (conns[server.key]) {
      questions.forget(conns[server.key])
      conns[server.key].close()
    }
    for (const widget of [views[server.key], notices[server.key]]) if (widget) widget.destroy()
    letGo(kept.dropServer(server.key))
    openedTab.delete(server.key)
    endedSignIn.delete(server.key)
    if (signNotice.key === server.key) signNotice = NO_NOTICE
    delete conns[server.key]
    delete connecting[server.key]
    delete data[server.key]
    delete views[server.key]
    delete notices[server.key]
    delete pictures[server.key]
    delete cardsDrawn[server.key]
  }

  /* Out of the lists: its connection ends, and all that is kept of it goes. */
  function letGoOf(server) {
    forget(server)
    auth.forget(server)
    storage.forget(server.url)
    /* What a link asked of it, or a call set aside for a sign-in, and the notice that says so. */
    for (const asked of [handoff, toolCalls, callsOverTrip]) asked.take(server.url)
    if (arrival.key === server.key) arrival = noArrival()
    /*
     * Kept by the link, which names the server. A name in the registry can be that of two in the list, with one link. A server of the site's
     * own has a link of another kind.
     */
    const others = servers.filter((other) => other !== server && other.custom)
    forgetWords(undefined, (link) => isLinkTo(link, server) && !others.some((other) => isLinkTo(link, other)))
  }
  function remove(server) {
    /* Closed before its connection goes: renderHead reads the connection of the open server. */
    if (current === server) {
      current = null
      main.hidden = true
      setQuery('')
    }
    const none = !current
    letGoOf(server)
    servers = servers.filter((other) => other !== server)
    save()
    renderServers()
    if (none) openDefault(server.url)
  }

  /*
   * Puts a server first among those of its kind. Past CAP the oldest drop off; of the connected ones, those not connected to for the
   * longest. The open one is in use and is not the one to go.
   */
  function putFirst(server, kind) {
    server.kind = kind
    const others = servers.filter((other) => other !== server)
    const same = others.filter((other) => other.kind === kind)
    const inOrder = lastConnectedFirst(same)
    const kept = pushFront([...inOrder.filter((other) => other === current), ...inOrder.filter((other) => other !== current)], server, CAP)
    for (const other of same) if (!kept.includes(other)) letGoOf(other)
    const ofOthers = (otherKind) => others.filter((other) => other.kind === otherKind && (otherKind !== kind || kept.includes(other)))
    const listOf = (otherKind) => (otherKind === kind ? [server] : []).concat(ofOthers(otherKind))
    servers = others.filter((other) => !other.custom).concat(listOf('mine'), listOf('recent'), listOf('opened'))
    if (current && !servers.includes(current)) {
      current = null
      main.hidden = true
    }
    save()
  }

  /*
   * Adds a server and saves it. kind is 'mine' (added by address) or 'opened' (from the registry or a link: it goes to the recently
   * connected ones once it connects). An existing address returns that server, which stays where it is unless it is now added by address.
   */
  function add(url, kind, meta) {
    const clean = serverUrl(url)
    if (!clean) return null
    const had = servers.find((other) => serverUrl(other.url) === clean)
    if (had && (!had.custom || (had.kind === 'mine' && kind === 'opened'))) return had
    const server = Object.assign(had || { key: clean, custom: true }, filled(meta), { url: clean })
    if (!server.name) server.name = hostOf(clean)
    /* One already among the recently connected keeps its place: picked again from another list, its card does not jump to the front. */
    if (had && had.kind === 'recent' && kind === 'opened') save()
    else putFirst(server, kind)
    renderServers()
    return server
  }

  /* Connected: from now on this browser keeps it, among the recently connected ones unless it was added by address. */
  function keepConnected(server) {
    if (!server.custom || !servers.includes(server)) return
    const isFirst = lastConnectedFirst(ofKind(server.kind))[0] === server
    server.connectedTurn = ++connectedTurns
    if (server.kind !== 'opened') {
      if (server.kind === 'recent' && !isFirst) save()
      return
    }
    putFirst(server, 'recent')
    renderServersInPlace()
  }

  /* With OAuth chosen, the authorization page opens right away, unless the server needs no auth. */
  const urlInput = h('input', {
    type: 'url',
    name: 'url',
    placeholder: 'https://example.com/mcp',
    required: true,
    spellcheck: 'false',
    autocomplete: 'off',
    'aria-label': () => ui.labelServerUrl,
  })
  const authPick = h(
    'select',
    { class: 'mcpi-add-auth', 'aria-label': () => ui.labelAuth },
    h('option', { value: 'none', text: () => ui.authNone }),
    h('option', { value: 'header', text: () => ui.token }),
    h('option', { value: 'oauth', text: 'OAuth (PKCE)' }),
  )
  const addRows = headerRows({ ui, tokenNote: infoNote(() => ui.tokenNote, lineIcon) })
  addRows.set([])
  const headerRow = h('div', { class: 'mcpi-add-header', hidden: true }, addRows.el)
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
    if (isLocalFromPublic) say(addLocal, () => (isLoopbackAddress(url) ? ui.addLocal : ui.addNetwork))
  }
  urlInput.addEventListener('input', markAddLocal)
  const addClient = oauthClientFields({ ui, redirectUrl: auth.redirectUrl })
  addClient.set(null)
  addClient.el.hidden = true
  const addRow = h('div', { class: 'mcpi-add-row' }, authPick, headerRow)
  authPick.addEventListener('change', () => {
    headerRow.hidden = authPick.value !== 'header'
    addRow.classList.toggle('has-headers', !headerRow.hidden)
    addClient.el.hidden = authPick.value !== 'oauth'
  })
  /* Whether a card that is pressed connects at once. Kept in this browser only when it does not. A link connects either way. */
  const connectsOnSelect = h('input', { type: 'checkbox', checked: stores.connectOnSelect.get() !== 'false' })
  connectsOnSelect.addEventListener('change', () => stores.connectOnSelect.set(connectsOnSelect.checked ? null : 'false'))
  const connectsRow = h('label', { class: 'mcpi-connects' }, connectsOnSelect, h('span', { text: () => ui.connectOnSelect }))
  const addAuth = fold(() => ui.authLabel)
  addAuth.body.append(addRow, addClient.el)
  const addForm = h(
    'form',
    { class: 'mcpi-add' },
    h('p', { class: 'mcpi-label', text: () => ui.addTitle }),
    urlInput,
    iconButton('plug', () => ui.addConnect, { type: 'submit', class: 'mcpi-run' }),
    addLocal,
    addAuth.el,
  )
  addForm.addEventListener('submit', async (event) => {
    event.preventDefault()
    const mode = authPick.value
    const headers = mode === 'header' ? addRows.values() : null
    const oauthFields = mode === 'oauth' ? { oauthClient: addClient.client(), clientSecret: addClient.secret() } : {}
    const server = add(
      typedAddress(),
      'mine',
      Object.assign({ headers, authHeaders: headers && Object.keys(headers), plainHeaders: headers && addRows.plain() }, oauthFields),
    )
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

  const reconnect = iconButton('refresh', () => ui.btnReconnect, { class: 'mcpi-btn' }, { compact: true })
  reconnect.addEventListener('click', () => {
    /* The AI app a link named was opened once: a later connection does not open it again, so the notice no longer says it will. */
    if (arrival.key === current.key) arrival.to = ''
    reopen(current)
  })
  /* In place of those two while the open server is not connected. */
  const connectNow = iconButton('plug', () => ui.addConnect, { class: 'mcpi-run', hidden: true })
  connectNow.addEventListener('click', () => {
    if (cfg.syncUrl) setQuery(addressQuery(current))
    reopen(current)
  })
  const ping = iconButton('pulse', () => ui.btnPing, { class: 'mcpi-btn' }, { compact: true })
  ping.addEventListener('click', async () => {
    const connection = conn()
    ping.disabled = true
    ping.setAttribute('aria-busy', 'true')
    try {
      await ready(current)
      await connection.send('ping')
      setLabel(ping, () => fillWords(ui.pingMs, { v: connection.lastMs }), null, { keep: true })
    } catch (error) {
      setLabel(ping, () => ui.pingFailed, null, { keep: true })
      signInUnasked(error, connection)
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

  const tokenRows = headerRows({
    ui,
    onChange: () => showMissing(),
    /* The check moves a value that is saved at once. One being typed goes where the check says when it is saved. */
    onSecret() {
      current.plainHeaders = tokenRows.plain()
      save()
      if (conns[current.key]) conns[current.key].markSecrets()
    },
  })
  const headersMissing = h('p', { class: 'mcpi-headers-missing', role: 'status', hidden: true })
  const authNote = h('p', { class: 'mcpi-auth-note' })
  const signIn = iconButton('key', () => ui.oauthBtn, { class: 'mcpi-btn' })
  const tokenSave = iconButton('save', () => ui.btnSaveReconnect, { type: 'submit', class: 'mcpi-btn' })
  const tokenForm = h('form', { class: 'mcpi-token' }, headersMissing, tokenRows.el, tokenSave)
  const [tokenInfo, tokenInfoNote] = infoNote(() => ui.tokenNote, lineIcon)
  function takeHeaders(server) {
    const had = JSON.stringify(server.headers || null)
    server.headers = tokenRows.values()
    if (server.headers) {
      server.authHeaders = Object.keys(server.headers)
      server.authHeader = server.authHeaders[0]
    }
    server.plainHeaders = tokenRows.plain()
    save()
    /* A server that opened by itself is not in the address, and saving something else for it does not put it there. */
    if (cfg.syncUrl && JSON.stringify(server.headers) !== had) setQuery(addressQuery(server))
  }
  tokenForm.addEventListener('submit', (event) => {
    event.preventDefault()
    const typedIn = focusedAt(tokenForm)
    if (typedIn) typedIn.blur()
    saveAll()
  })
  signIn.addEventListener('click', () => signInAgain(current))
  /* What is typed is the server's at once, so the link, the sign-in and a reload all have it. */
  const clientFields = oauthClientFields({
    ui,
    redirectUrl: auth.redirectUrl,
    onChange: () => {
      current.oauthClient = clientFields.client()
      current.clientSecret = clientFields.secret()
      /* The client ID cleared: typed again, the client goes to whichever authorization server its next sign-in finds. */
      if (!current.oauthClient) auth.unbindClient(current)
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
    const isSameServer = clientShown.startsWith(current.key + '\n')
    if (clientShown === shown || (isSameServer && clientFields.el.contains(focusedAt(clientFields.el)))) return
    clientShown = shown
    clientFields.set(current.oauthClient, current.clientSecret, { anew: !isSameServer })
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
    h('p', { text: () => ui.needClient }),
    iconButton('pencil', () => ui.openClient, { class: 'mcpi-btn', onclick: () => clientFields.open() }),
  )
  function showClientNeeded(connection, wants) {
    clientNeeded.hidden = !(wants && connection.state === 'failed' && !current.oauthClient && noRegistration(connection))
  }
  const signFold = signInFold({
    ui,
    lang: () => cfg.lang,
    signedIn: auth.signedIn,
    note: authNote,
    signIn,
    onSignOut: signOut,
    parts: [
      clientNeeded,
      clientFields.el,
      h('div', { class: 'mcpi-label mcpi-label-info' }, h('span', { class: 'mcpi-label-text', text: () => ui.token }), tokenInfo, tokenInfoNote),
      tokenForm,
    ],
  })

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
        onShare: sharesLinks ? (card) => showShare(Object.assign({}, cardMeta(card), { url: serverUrl(card.url) || card.url })) : null,
        onAdd: shares ? (card) => addTo(Object.assign({}, cardMeta(card), { url: serverUrl(card.url) || card.url })) : null,
        onPick: (card, wrap) => open(add(card.url, 'opened', cardMeta(card)), wrap),
        onToggle: () => placeMain(),
        onClear: () => takeOutMain(registry.el),
        onRender: () => {
          /* The card it was pressed on is gone from the list: until it connects, it gets one of its own. */
          if (current && current.kind === 'opened' && pressed && !pressed.isConnected) renderServers()
          else placeMain()
          markShare()
        },
      })
    : null

  main.append(
    h(
      'div',
      { class: 'mcpi-top' },
      h('div', { class: 'mcpi-id' }, el.name, el.url, el.links),
      h('div', { class: 'mcpi-top-actions' }, el.status, el.level, connectNow, ping, reconnect),
    ),
    el.arrival,
    el.alert,
    connFold.el,
    connFold.note,
    about.el,
    signFold.el,
    instructions.el,
    unseen.el,
    el.asks,
    el.tabs,
    el.leftOut,
    h('div', { class: 'mcpi-body' }, el.list, el.select, el.pane),
    el.parked,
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
          /* A copy opened from the registry or a link gives way to the pinned one, unless it is in use. One the person added stays, since it may hold their sign-in. */
          const pinnedUrls = new Set(fetched.map((server) => server.url))
          const givesWay = (server) => server.custom && server.kind !== 'mine' && !conns[server.key] && pinnedUrls.has(server.url)
          /* With it go the header values it had: a pinned server takes none, and there is no card left to remove them with. */
          for (const { url } of servers.filter(givesWay)) stores.headers.forget(url)
          servers = servers.filter((server) => !givesWay(server))
          const taken = new Set(servers.map((server) => server.key))
          servers = fetched
            .filter((server) => !taken.has(server.key))
            .map(fromSite)
            .concat(servers)
          save()
          renderServers()
        })
    : Promise.resolve()
  const regReady = Promise.all([registry ? registry.search() : null, pinnedReady])

  const query = new URLSearchParams(location.search)
  /*
   * With readUrl: false the host page owns its address and no link is read from it, only a sign-in that comes back. Where nothing is
   * passed on, a link that goes on to an AI app (&to=) or only adds (&add) opens its server as a plain one does.
   */
  const link = readLink(cfg.readUrl === false ? new URLSearchParams() : query)
  if (!shares) Object.assign(link, { to: '', add: false })
  const returned = query.get('code') || query.get('error')
  auth.dropLostSignIns()
  const pending = returned ? auth.takePending(Date.now(), query.get('state')) : null
  function comeBack() {
    const server = add(pending.url, 'opened', { name: pending.name })
    handoff.restore()
    toolCalls.restore()
    const call = toolCalls.peek(server.url)
    arrival = {
      key: server.key,
      to: (shares && handoff.peek(server.url)) || '',
      tool: call ? call.tool : '',
      inputs: call ? Object.keys(call.values) : [],
      typed: !!(call && call.typed),
      closed: false,
      shown: '',
    }
    current = server
    conns[server.key] = conns[server.key] || newConn(server)
    /* The sign-in recorded before leaving, then what came back (a code or an error, both hidden). */
    conns[server.key].trace.restore(trip.take(server.url))
    conns[server.key].trace.returned(query, pending.expected)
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
  }
  if (pending) {
    /*
     * The server may be one of the file, so the file comes first here too, or it would come in as a second one. What came back is hidden at
     * once. A file that takes too long is not waited for: the sign-in is good for a short time only.
     */
    if (serversUrl) {
      setQuery('')
      soon(pinnedReady).then(() => !destroyed && comeBack())
    } else comeBack()
  } else if (returned) {
    /* Back from authorization with no record of starting (another browser, or over 30 minutes). Say so instead of doing nothing. */
    setQuery('')
    root.prepend(h('p', { class: 'mcpi-auth-note mcpi-notice', role: 'alert', text: () => ui.oauthLost }))
    regReady.then(() => openDefault())
  } else {
    arrive(link)
  }

  /*
   * A new private-network address from a link may come from someone else, so a public page waits for the person to press connect.
   * A page on a private address itself is the person's own setup and connects.
   */
  function isHeldAddress(url) {
    return isPrivateAddress(url) && (cfg.holdPrivate === true || (cfg.holdPrivate !== false && isPrivateFromPublic(url)))
  }
  /* The server waits for the person's press, with a notice at the top that has the button for it. */
  function holdFor(server) {
    /* Kept with the server, so opening the link again (when it is no longer new) waits for the press too. */
    server.held = true
    save()
    const note = h(
      'p',
      { class: 'mcpi-auth-note mcpi-notice mcpi-hold', role: 'alert' },
      h('span', { text: () => fillWords(ui.holdLocal, { v: server.url }) + ' ' }),
      iconButton('plug', () => ui.holdConnect, {
        class: 'mcpi-btn',
        onclick: () => {
          dropHoldNote(server)
          if (current === server) reopen(server)
          else select(server)
        },
      }),
    )
    dropHoldNote(holdNote.server)
    holdNote = { server, el: note }
    root.prepend(note)
  }
  /* What a link says of the sign-in of a server, as far as the person has not set it. */
  function askedByLink(link, server) {
    return {
      ...(link.auth === 'oauth' ? { wantsAuth: true } : {}),
      ...(link.oauthClient && !oauthClientOf(server.oauthClient) ? { oauthClient: link.oauthClient } : {}),
      ...(link.auth === 'header' && !server.headers ? { authHeaders: link.headers, authHeader: link.header } : {}),
    }
  }
  /*
   * Arriving by a link (share.js): ?s=, ?r= or ?u=, with &oauth or &h= when it needs sign-in.
   * &oauth only shows the sign-in button. The redirect starts when the person presses it, never from a link alone.
   */
  async function arrive(link, pressed, asked, where) {
    /* A link may name a server of the file, so the file comes first. A card pressed meanwhile stays open, unless this is a press itself. */
    if (serversUrl) {
      await pinnedReady
      if (destroyed) return
      if (current && !pressed && !asked) {
        handoff.drop()
        toolCalls.drop()
        return
      }
    }
    let server = null
    const known = (url) => servers.some((other) => serverUrl(other.url) === serverUrl(url))
    let isNew = false
    /* Kept with the server from the start: its card is drawn at once, and asks for an icon unless it is held. */
    const holdOf = (url) => (isNew && !pressed && isHeldAddress(url) ? { held: true } : {})
    if (link.registry && cfg.registry) {
      let card = null
      let gone = false
      try {
        const response = await fetch(registryEntry(cfg.registry, link.registry))
        if (response.ok) {
          const json = await response.json()
          /* A deprecated or deleted entry is not opened: say so rather than connect to what its author retired. */
          gone = !isActive(json)
          /* A server with several addresses opens at the one its card here has. A link shared with OAuth keeps the registry's first. */
          const entry = json.server || json
          const several = (entry.remotes || []).length > 1 && link.auth !== 'oauth'
          const listed = !gone && several && registry ? await soon(registry.named(link.registry)) : null
          if (!gone) card = registryCard(entry, { http: location.protocol === 'http:', listed })
        }
      } catch (error) {
        /* not found below */
      }
      if (destroyed) return
      if (!card) {
        root.prepend(h('p', { class: 'mcpi-auth-note mcpi-notice', role: 'alert', text: () => (gone ? ui.regInactive : ui.regMissing) }))
        setQuery('')
        regReady.then(() => openDefault())
        return
      }
      if (link.add) return arriveToAdd(link, Object.assign(cardMeta(card), { url: card.url }))
      isNew = !known(card.url)
      server = add(card.url, 'opened', { ...cardMeta(card), ...holdOf(card.url) })
    } else if (link.url) {
      if (link.add) return arriveToAdd(link, { url: link.url })
      isNew = !known(link.url)
      server = add(link.url, 'opened', holdOf(link.url))
    } else if (link.server) {
      server = servers.find((other) => other.key === link.server) || null
      if (link.add && server) return arriveToAdd(link, server)
    }
    if (!server) {
      handoff.drop()
      toolCalls.drop()
      regReady.then(() => openDefault())
      return
    }
    if (server.custom && (link.auth || link.oauthClient)) {
      Object.assign(server, askedByLink(link, server))
      save()
    }
    if (link.to) handoff.keep(server.url, link.to)
    else handoff.drop()
    if (link.tool) toolCalls.keep(server.url, { tool: link.tool, values: link.values })
    else toolCalls.drop()
    /* A server that waits for the person's press is not opened at a place, and what was handed for one before is not for this one. */
    handedCall = null
    if (!pressed && (isNew || server.held) && isHeldAddress(server.url)) {
      holdFor(server)
      select(server, null, false, true)
      return
    }
    const given = where && where.values
    if (given) handedCall = { server: server.key, tool: where.item, values: given }
    arrival = {
      key: server.key,
      to: link.to,
      oauth: link.auth === 'oauth',
      tool: link.tool || (given ? where.item : ''),
      inputs: Object.keys(link.values || given || {}),
      handed: !!given,
      closed: false,
      shown: '',
    }
    const last = where || link.tool ? null : place.read()
    if (last && last.server === server.key) goBackTo(last)
    const done = select(server, null, false, false, where)
    revealOnArrival(Promise.all([regReady, done]))
  }

  /*
   * A link that only adds (&add): the Add to AI popup opens for the server it names, and this page asks that server nothing. The
   * server goes into no list and no other server is opened, so the visit stays as it came, and so does the address: a reload does the
   * same. The notice left at the top is the way on: its press is the person's, and from there the link is one without &add or &to=.
   */
  async function arriveToAdd(link, found) {
    handoff.drop()
    toolCalls.drop()
    const url = serverUrl(found.url)
    if (!url) {
      regReady.then(() => openDefault())
      return
    }
    const kept = servers.find((other) => serverUrl(other.url) === url)
    const known = kept || Object.assign({ key: url, custom: true, name: hostOf(url) }, filled(found), { url })
    const server = known.custom ? { ...known, ...askedByLink(link, known) } : known
    let isTried = false
    const note = addOnlyNote(ui, url, () => {
      isTried = true
      note.remove()
      arrive({ ...link, add: false, to: '' }, true)
    })
    root.prepend(note)
    const listed = await listedSoon(server)
    if (destroyed || isTried) return
    /* The address is the site's, but its name came from a registry entry of somebody else's: it is shown as the site lists it. */
    const shown = listed && server.id && server.id !== listed.id ? { ...server, ...cardMeta(listed) } : server
    const client = link.to && link.to !== PICK_CLIENT ? { client: link.to } : {}
    addTo(shown, { ...client, untried: true, unlisted: !listed })
  }

  /* What the page reads from what is returned here needs no telling: only what changes after this is told. */
  toldHost = seenByHost()
  /*
   * A server as the page that hosts the inspector reads it: the state of its connection and, while it is connected, what it lists.
   * Only what the page shows of a server: no header value marked Secret, token, client secret or sign-in is in it.
   */
  const seenOf = (server) => {
    const hide = hiderOf(server)
    const copyOf = (list) => (Array.isArray(list) ? hide(list) : [])
    /*
     * What is called or filled in by its name keeps it, also with a secret in it (issues in list_issues, or in the input issues_per_page):
     * hidden, the page could not use it. inputsOf(item) gives the inputs of one, with their names.
     */
    const calledByName = (list, inputsOf) =>
      (Array.isArray(list) ? list : []).map((item) => {
        const shown = hide(item)
        return typeof shown === 'object' ? { ...shown, ...inputsOf(item), name: item.name } : { name: item.name }
      })
    const toolInputs = (tool) => ({ inputSchema: hide(tool.inputSchema, true) })
    const promptInputs = ({ arguments: inputs }) => (inputs ? { arguments: inputs.map((input) => ({ ...hide(input), name: input.name })) } : {})
    const lists = (stateOf(server) === 'connected' && data[server.key]) || {}
    return {
      key: server.key,
      name: hide(String(server.name || '')),
      url: server.url,
      state: stateOf(server),
      open: current === server,
      needAuth: needsAuth(server),
      error: hide(errorOf(server)),
      asking: askingOf(server),
      icon: hide(pictureOf(server)),
      tools: calledByName(lists.tools, toolInputs),
      prompts: calledByName(lists.prompts, promptInputs),
      resources: copyOf(lists.resources),
      resourceTemplates: copyOf(lists.templates),
    }
  }
  /* What a key or an address names: the server of the page that has it, and the address when it is one. */
  const namedBy = (target) => {
    const text = typeof target === 'string' ? target : ''
    const address = serverUrl(text)
    const known = servers.find((server) => server.key === text) || (address && servers.find((server) => serverUrl(server.url) === address))
    return { address, known: (!destroyed && known) || null }
  }
  /* The values a page hands a tool's form, as a copy of what JSON can say of them. Anything else (no object, one that holds itself) is none. */
  const copiedValues = (values) => {
    if (!values || typeof values !== 'object' || Array.isArray(values)) return null
    try {
      return JSON.parse(JSON.stringify(values))
    } catch (_) {
      return null
    }
  }
  /* The place a page asks open() for, as select() takes it: the Debug tab is kept under another key here. */
  const placeOf = (where) => {
    const { tab: asked, item, values } = where && typeof where === 'object' ? where : {}
    const tabKey = asked === 'debug' ? 'history' : ['tools', 'prompts', 'resources'].includes(asked) ? asked : ''
    /* None: opened as it was never open before, wherever the person left it. */
    if (!tabKey && typeof item !== 'string') return { tab: 'tools' }
    const place = { tab: tabKey || 'tools', item: typeof item === 'string' ? item : undefined }
    const given = place.tab === 'tools' && place.item !== undefined ? copiedValues(values) : null
    return given ? { ...place, values: given } : place
  }
  const refusal = (code, words) => Object.assign(new Error(words), { code })
  /*
   * Hides what this browser holds for a server to say who it is (the header values marked Secret, those the site gave, the client secret,
   * the tokens of a sign-in, a key in its address) wherever the server repeats one, in what it lists, in an answer or in the words of an
   * error, as a text, a number or the name of a field: the page that hosts the inspector is handed none of them that has six characters or more,
   * but in the name of a tool, a prompt or an input of one (seenOf). What it gives is a copy.
   */
  const scrubOf = (server) => {
    const secrets = secretHider()
    const { marked, given } = secretMarksOf(server)
    secrets.mark(marked)
    for (const secret of [...given, ...auth.secretsOf(server), ...secretsInUrl(server.url)]) secrets.learn(secret)
    return secrets.scrub
  }
  const hiderOf = (server) => {
    const scrub = scrubOf(server)
    return (content, keepsNames) => hiddenIn(content, scrub, keepsNames)
  }
  /* An error as it is handed on: what it says, its name and its code. Nothing else of the request goes along (no cause, no response). */
  const handedOn = (error, hide) => {
    const told = new Error(hide(String((error && error.message) || error)))
    if (error && error.name) told.name = error.name
    for (const name of ['code', 'data', 'headers']) if (error && error[name] !== undefined) told[name] = hide(error[name])
    return told
  }
  /* Connects a server where it is: the open server and what the page shows stay as they are. One that connects already is waited for. */
  async function attach(server) {
    if (!conns[server.key]) conns[server.key] = newConn(server)
    const connection = conns[server.key]
    while (connection.state === 'connecting' && connecting[server.key]) await connecting[server.key].catch(() => {})
    if (connection.state === 'connected') return
    await connect(server, true).catch(() => {})
    showListsOf(server)
  }
  return {
    /* The servers of the page, as seenOf has them. A new copy at each call. */
    servers() {
      return destroyed ? [] : servers.map(seenOf)
    },
    /*
     * Opens a server of the page by its key or its address, or a new one by its address, as an inspector link does: an address on
     * this computer or a private network that the person has not connected to waits for their press. False when there is nothing to open.
     * where: { tab, item } shows a tab ('tools', 'prompts', 'resources', 'debug') in place of the first one, and the item of it with
     * that name, or the resource with that address. An item the server does not list leaves the tab as it opens.
     * values, with a tool as the item, fills its form with them (the inputs it has, the rest left empty) and runs nothing: Run is the
     * person's to press. A tool that is open already is drawn again with them, on the connection it has.
     */
    open(target, where) {
      const { address, known } = namedBy(target)
      if (destroyed || (!known && !address)) return false
      const place = placeOf(where)
      arrive(known ? { server: known.key } : { url: address }, false, true, place)
      return true
    },
    /*
     * Connects a server of the page, or a new one by its address, and leaves the open server and the screen as they are. The rules are
     * those of open(): an address on this computer or a private network that the person has not connected to waits for their press
     * (resolved at once, still idle), and a server that wants a sign-in is not signed in to (resolved as failed, with needAuth).
     * Resolves to the server as servers() has it. Rejects when there is nothing to connect.
     */
    async connect(target) {
      if (serversUrl) await pinnedReady
      const { address, known } = namedBy(target)
      if (destroyed || (!known && !address)) throw refusal('NO_SERVER', 'No such server')
      const server = known || add(address, 'opened', isHeldAddress(address) ? { held: true } : {})
      if ((!known || server.held) && isHeldAddress(server.url)) {
        if (holdNote.server !== server) holdFor(server)
        return seenOf(server)
      }
      await attach(server)
      if (destroyed || !servers.includes(server)) throw refusal('NO_SERVER', 'No such server')
      return seenOf(server)
    },
    /* Ends the connection of a server of the page, as its Disconnect button does. Nothing connects it again by itself. */
    disconnect(target) {
      const { known } = namedBy(target)
      if (known) disconnectFrom(known)
    },
    /*
     * One request on the connection of a server of the page, answered with its result (Conn.send): the same connection the person
     * uses, so it is in the Debug tab with theirs. Rejects for a server that is not connected (nothing connects by itself here), and
     * after destroy(). signal ends the request and tells the server so, and timeout is its time limit in milliseconds.
     * onTrace is called once as the request ends, however it ends, with what it left in the Debug tab as a trace to read
     * (requestTrace in trace.js). A request that is refused here went nowhere, and has none.
     */
    async request(target, method, params, { signal, timeout, onTrace } = {}) {
      const { known } = namedBy(target)
      if (!known) throw refusal('NO_SERVER', 'No such server')
      const connection = conns[known.key]
      if (!connection || connection.state !== 'connected') throw refusal('NOT_CONNECTED', 'Not connected')
      const limit = Number.isFinite(timeout) && timeout >= 0 ? { timeout } : {}
      const sent = []
      const traced = typeof onTrace === 'function' ? { onSent: (seq) => sent.push(seq) } : {}
      try {
        const result = await connection.send(String(method), params, {
          ...(signal ? { signal } : {}),
          ...limit,
          ...traced,
        })
        return hiderOf(known)(result)
      } catch (error) {
        /* Ended by the page itself: the SDK gives that the code of a time limit that passed, which it is not. */
        if (signal && signal.aborted) throw Object.assign(new Error('Cancelled'), { name: 'AbortError' })
        /* A sign-in that ended or is not enough is said on the page, where the person signs in again. */
        if (!destroyed && conns[known.key] === connection) signInUnasked(error, connection)
        throw handedOn(error, hiderOf(known))
      } finally {
        try {
          if (traced.onSent) {
            /* Those of a sign-in that no request had in it yet, a refresh token say. */
            for (const secret of auth.secretsOf(known)) connection.trace.learn(secret)
            connection.markSecrets()
            onTrace(requestTrace(connection.trace, sent))
          }
        } catch (_) {
          /* the page's own problem: the request ends as it did */
        }
      }
    },
    /*
     * The page in another language, 'en' or 'ko': only the words change. What is connected, open, typed, answered or scrolled to stays as
     * it is. A popup that is open keeps the language it was opened in.
     */
    setLang(lang) {
      if (destroyed || lang === cfg.lang) return
      cfg.lang = lang
      Object.assign(ui, stringsIn(lang))
      for (const connection of Object.values(conns)) if (connection.explained) connection.error = connection.explained()
      rewrite(root)
      for (const widget of [...Object.values(views), ...Object.values(notices)]) widget.setLang(lang)
      renderHead()
      markShare()
      tellHost()
    },
    /* Takes the inspector off the page: closes every connection and empties root (servers kept in this browser stay). */
    destroy() {
      destroyed = true
      clearTimeout(tellingHost)
      pressedSignIn.clear()
      for (const key of Object.keys(conns)) forget({ key })
      if (callHistory) callHistory.close()
      current = null
      clearTimeout(listWait)
      window.removeEventListener('pageshow', onBack)
      window.removeEventListener('pagehide', storage.flush)
      stopWatching()
      storage.flush()
      for (const eventName of SCROLLED_BY) window.removeEventListener(eventName, leaveReveal)
      widthWatch.disconnect()
      cancelAnimationFrame(placing)
      theme.stop()
      stopHolding()
      signFold.destroy()
      /* A popup still open is closed, not only taken away: closing is what lets the page behind it scroll again. */
      for (const dialog of root.querySelectorAll('dialog[open]')) dialog.close()
      root.replaceChildren()
      root.classList.remove('mcpi')
    },
  }
}

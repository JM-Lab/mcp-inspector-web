/*
 * The line about the open server (its name, its protocol, what it can do), and what it folds: the facts of the connection, the button
 * that ends it, and the time limits it is held to (timeouts-form.js). While nothing is known of the server, the line is "Time limits"
 * and folds those alone.
 *   connectionFold({ ui, lang, onDisconnect, onReconnect, onSave, onDefaults })
 *     → { el, note, render({ server, connection, info, usual }), openAt(name), read() }
 *     lang()     the language now
 *     el         the fold
 *     note       what an older protocol revision lacks: a warning, so it stands beside the fold and not in it
 *     render()   draws what is so now. info: what connecting told (conn.js connect), or nothing. usual: the time limits a site gave the server
 *     openAt()   unfolds the time limits and goes to one, by its name
 *     read()     { timeouts }, what is typed in the form, or null when something in it is wrong: then it is open at that
 */
import { copyButton, fold, h, iconButton, said, setLabel, timeText } from './dom.js'
import { DOTS, holdToShow } from './hold.js'
import { lineIcon } from './icons.js'
import { fillWords, revisionNote } from './lib.js'
import { changedLimits } from './timeouts.js'
import { timeoutsForm } from './timeouts-form.js'

/* A server can name as many things as it likes, as long as it likes. */
const MOST_NAMES = 50
const LONGEST_NAME = 200
const clipped = (value) => {
  const text = typeof value === 'string' ? value : JSON.stringify(value) || ''
  return text.length > LONGEST_NAME ? text.slice(0, LONGEST_NAME - 1) + '…' : text
}
const listOf = (names) =>
  names
    .slice(0, MOST_NAMES)
    .map(clipped)
    .concat(names.length > MOST_NAMES ? ['…'] : [])
    .join(', ')
/* The extensions by their names, where the capabilities have one entry for them all. */
const abilities = (capabilities) =>
  Object.entries(capabilities || {}).flatMap(([name, value]) => (name === 'extensions' && value && typeof value === 'object' ? Object.keys(value) : [name]))

export function connectionFold({ ui, lang, onDisconnect, onReconnect, onSave, onDefaults }) {
  const time = (at) => timeText(at, lang())
  const protocolWords = (level) => ({ current: ui.protoCurrent, info: ui.protoEarlier, warn: ui.protoOld })[level] || '{v}'
  const FEATURE = { elicitation: 'featElicitation', titles: 'featTitles', annotations: 'featAnnotations', completions: 'featCompletions' }
  /* An older protocol revision gets a note, never an error. */
  function revisionOf(version) {
    const { level, missing } = version ? revisionNote(version) : { level: null, missing: [] }
    const missed = fillWords(ui.protoWarn, { list: missing.map((feature) => ui[FEATURE[feature]]).join(', ') })
    const note = level === 'info' ? ui.protoInfo : level === 'warn' ? (missing.length ? missed : ui.protoWarnNone) : ''
    return { level: level || '', words: fillWords(protocolWords(level), { v: version }), note: fillWords(note, { v: version }) }
  }

  const note = h('p', { class: 'mcpi-proto-note is-warn', hidden: true })
  const facts = h('dl', { class: 'mcpi-facts' })
  /* One button, so what it turned into stands where it was pressed and keeps the focus. */
  const button = iconButton('stop', () => ui.btnDisconnect, { class: 'mcpi-btn' })
  const jsonToggle = iconButton('braces', 'JSON', { class: 'mcpi-json', 'aria-pressed': 'false' })
  const jsonBox = h('div', { class: 'mcpi-share-row', hidden: true })
  const row = h('div', { class: 'mcpi-conn-row' }, button, jsonToggle)
  const outcome = h('div')
  const form = timeoutsForm({ ui, onSave, onDefaults })
  const limits = fold(() => ui.limits)
  limits.body.append(form.el)
  const whole = fold('', { cls: 'mcpi-conn' })
  /* Its name is the line with "Connection details" before it. Chrome would read the line once more as what describes it. */
  whole.summary.setAttribute('aria-description', '')
  whole.body.className = 'mcpi-conn-body'
  whole.body.append(facts, row, outcome, jsonBox, limits.el)

  let shown = { server: null, connection: null, info: null }
  /* What the facts say, of a connection that stands or the last one that did. */
  let told = null
  button.addEventListener('click', () => (shown.connection.state === 'connected' ? onDisconnect() : onReconnect()))
  jsonToggle.addEventListener('click', () => {
    jsonToggle.setAttribute('aria-pressed', String(jsonBox.hidden))
    jsonBox.hidden = !jsonBox.hidden
    showJson()
  })

  /* On a narrow box, what the tabs under it say too is left out (mcpi-info-more). */
  const more = (words) => h('span', { class: 'mcpi-info-more' }, words)
  function infoWords(info, changed) {
    const { name, version } = info.serverInfo
    const { level, words, note: meaning } = revisionOf(info.protocolVersion)
    const protocol = h(
      'span',
      { class: 'mcpi-proto' + (level ? ' is-' + level : ''), 'data-level': level, 'data-era': info.era || '', title: meaning || null },
      more('protocol '),
      words,
    )
    const line = []
    const add = (part, wrap = (parts) => parts) => part && line.push(...[wrap(line.length ? [' | ', part] : [part])].flat())
    add([name, version].filter(Boolean).map(clipped).join(' '))
    add(info.protocolVersion && protocol)
    add(listOf(Object.keys(info.capabilities || {})), more)
    add(changed && h('span', { class: 'mcpi-info-changed', text: () => fillWords(ui.limitsChanged, { v: changed }) }))
    return line
  }

  function sessionValue(id) {
    const value = h('code', { text: DOTS })
    const eye = h(
      'button',
      { type: 'button', class: 'mcpi-hold-eye', title: () => ui.holdToSee, 'aria-label': () => ui.factSession + '. ' + ui.holdToSee },
      lineIcon('eye', 16),
    )
    holdToShow(eye, { show: () => (value.textContent = id), hide: () => (value.textContent = DOTS) })
    /* First, so the value does not push it from under the pointer, and a finger on it covers nothing. */
    return [eye, value]
  }
  const streamWords = ({ asked, opened, last, ended }) =>
    ended
      ? fillWords(ui.streamEnded, { t: time(ended) })
      : opened
        ? last
          ? fillWords(ui.streamHeard, { t: time(opened), v: time(last) })
          : fillWords(ui.streamOpened, { t: time(opened) })
        : asked
          ? ui.streamAsked
          : ui.streamOff

  /* Each fact: its name (a key of ui), what it says, and how it is drawn when that is more than the words. */
  function factsOf({ connection, info }) {
    const { serverInfo, protocolVersion, supportedVersions, capabilities, clientCapabilities, connectedAt, connectMs } = info
    const { level, words, note: meaning } = revisionOf(protocolVersion)
    return [
      ['factServer', [serverInfo.name, serverInfo.version].filter(Boolean).map(clipped).join(' ')],
      ['factProtocol', words, () => [words, level === 'info' ? h('p', { class: 'mcpi-proto-note is-info', text: meaning }) : null]],
      ['factOffers', supportedVersions ? listOf(supportedVersions) || ui.none : ''],
      ['factSession', connection.sessionId, () => sessionValue(connection.sessionId)],
      ['factConnected', connectedAt ? fillWords(ui.factConnectedV, { t: time(connectedAt), ms: connectMs }) : ''],
      ['factServerCan', listOf(abilities(capabilities)) || ui.none],
      ['factPageCan', listOf(abilities(clientCapabilities)) || ui.none],
      ['factStream', streamWords(connection.stream)],
    ].filter(([, text]) => text)
  }
  /* A row is drawn again only when it says something else: an eye that is held, or words that are selected, stay where they are. */
  const rows = new Map()
  function showFacts(list) {
    const next = list.map(([key, text, draw]) => {
      const had = rows.get(key)
      if (had && had.text === text) return had.el
      const el = h('div', null, h('dt', { text: () => ui[key] }), h('dd', null, draw ? draw() : text))
      if (had) had.el.replaceWith(el)
      rows.set(key, { text, el })
      return el
    })
    if (next.length !== facts.children.length || next.some((el, i) => el !== facts.children[i])) facts.replaceChildren(...next)
  }

  let jsonShown = ''
  function showJson() {
    if (jsonBox.hidden || !shown.info) return
    const { serverInfo, capabilities, supportedVersions, clientCapabilities } = shown.info
    const { scrub } = shown.connection.trace
    /* The text once more: a server can have what it was sent in a name too. */
    const text = scrub(JSON.stringify(scrub({ serverInfo, capabilities, supportedVersions, clientCapabilities }), null, 2))
    if (text === jsonShown) return
    jsonShown = text
    jsonBox.replaceChildren(
      h('pre', { text, tabindex: '0' }),
      copyButton(text, { label: () => lineIcon('copy'), copied: () => lineIcon('check'), cls: 'mcpi-btn mcpi-copy mcpi-icon-btn', title: () => ui.copy }),
    )
  }

  function showButton(state) {
    button.setAttribute('aria-busy', String(state === 'connecting'))
    const isConnected = state === 'connected'
    setLabel(button, isConnected ? ui.btnDisconnect : ui.btnReconnect, isConnected ? 'stop' : 'refresh')
  }
  function showOutcome(isDisconnected) {
    if (isDisconnected === Boolean(outcome.firstChild)) return
    outcome.replaceChildren(...(isDisconnected ? [said(() => ui.disconnected)] : []))
  }

  function openAt(name) {
    whole.el.hidden = false
    whole.open(true)
    limits.open(true)
    form.focus(name)
  }

  return {
    el: whole.el,
    note,
    render({ server, connection, info, usual }) {
      const isOther = server !== shown.server
      const wasKnown = Boolean(shown.info) && !isOther
      shown = { server, connection, info }
      const isKnown = Boolean(info)
      const isConnecting = connection.state === 'connecting'
      if (isOther) whole.open(false, { anew: true })
      /* With nothing else to show, the time limits are what the line folds. Connected, they stay open for whoever is in them. */
      if (isOther || isKnown !== wasKnown) limits.open(!isKnown || whole.el.open, { anew: true })
      limits.summary.hidden = !isKnown
      for (const part of [facts, row, outcome]) part.hidden = !isKnown
      if (isOther || !isKnown) jsonBox.hidden = true
      jsonToggle.setAttribute('aria-pressed', String(!jsonBox.hidden))

      const changed = changedLimits(server.timeouts, usual).length
      const changedWords = changed ? fillWords(ui.foldChanged, { v: changed }) : ''
      limits.setState(changedWords, { changed: true })
      whole.setWords(isKnown ? infoWords(info, changed) : ui.limits)
      whole.setState(isKnown ? '' : changedWords, { changed: true })
      whole.summary.classList.toggle('mcpi-info', isKnown)
      if (isKnown) whole.summary.setAttribute('aria-label', ui.connDetails + ': ' + whole.summary.textContent)
      else whole.summary.removeAttribute('aria-label')
      /*
       * Nothing is said of a server on its way to being connected for the first time, unless a person has it open or has set a limit for
       * it: a long one is theirs to take back while it runs.
       */
      whole.el.hidden = isConnecting && !isKnown && !changed && !whole.el.open

      const { level, note: meaning } = revisionOf(info && info.protocolVersion)
      note.hidden = level !== 'warn'
      note.textContent = level === 'warn' ? meaning : ''
      if (isKnown) {
        /* While it connects, the last connection's facts stay: what follows replaces them once. */
        if (!isConnecting || isOther) told = { info, connection: { sessionId: connection.sessionId, stream: { ...connection.stream } } }
        showFacts(factsOf(told))
        showButton(connection.state)
        showOutcome(connection.disconnected)
        showJson()
      }
      form.show({ server, usual, isConnecting })
    },
    openAt,
    read() {
      const { timeouts, wrong } = form.read()
      if (wrong) openAt(wrong)
      return wrong ? null : { timeouts }
    },
  }
}

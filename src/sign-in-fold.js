/*
 * The sign-in of the open server as one fold, where the sign-in box was (app.js): a row that says how it stands while it works, and
 * open while the server wants something. Opened, it has what this tab holds of an OAuth sign-in, then the parts the box had.
 *   signInFold({ ui, lang, signedIn, note, signIn, parts, onSignOut }) → { el, render(now), open(), destroy() }
 *     lang()             the language now
 *     signedIn(server)   what is held of a sign-in to it, or null (oauth.js)
 *     note, signIn       the sentence over the OAuth part and its button, which signs in again once signed in
 *     parts              what follows them: the client settings and the header tokens
 *     onSignOut()        signs out of the open server, and resolves to what became of its tokens at the authorization server
 *                        (clearSignIn of oauth-revoke.js). By then nothing of the sign-in is held, and the page is drawn again
 *     render({ server, state, needed, toType, names })
 *                        state: of the connection. needed: the server asks for a sign-in. toType: something has to be typed before
 *                        it can connect. names: of the headers it is sent
 *     open()             unfolds it, for what leads to one of its fields
 *     destroy()          lets go of its timer and listeners
 *   signInWords(ui, { held, needed, names, now, clock }) → { text, changed, endsAt }   what the row says. held: what signedIn() gave.
 *                        clock(at): a time in words. endsAt: when the token ends, if that is still to come
 *   lookAgainIn(endsAt, now, isSeen) → how long until the row is to be looked at again, in milliseconds, or 0 for not at all
 * A token is in the page only while its eye is held, read from the store at that moment, and what is said of it is what its answer
 * said: nothing is read out of a token. When a token ends is a clock time. The row is looked at again once that has passed, a minute
 * later at the earliest, and only while the fold is open and the page is in front.
 */
import { copyButton, focusedAt, fold, h, iconButton, said, setLabel } from './dom.js'
import { DOTS, holdToShow } from './hold.js'
import { lineIcon } from './icons.js'
import { fillWords } from './lib.js'

/* An authorization server can say as much as it likes of a client, a scope or itself, and a link can name any header. */
const LONGEST = 200
const LONGEST_TOKEN = 600
const LONGEST_NAMES = 80
const clipped = (text, most = LONGEST) => (text.length > most ? text.slice(0, most - 1) + '…' : text)
const MINUTE = 60000
/* A timer of the browser cannot wait longer than 24.8 days. */
const LONGEST_WAIT = 24 * 60 * MINUTE

export function signInWords(ui, { held, needed, names, now, clock }) {
  const ends = (held && held.endsAt) || 0
  const hasEnded = ends <= now
  const signed = !held ? '' : !ends ? ui.signedIn : fillWords(hasEnded ? ui.signedEnded : ui.signedUntil, { v: clock(ends) })
  const text = needed ? ui.signNeeded : [signed, clipped(names.join(', '), LONGEST_NAMES)].filter(Boolean).join(' | ')
  return { text, changed: needed, endsAt: hasEnded ? 0 : ends }
}

export const lookAgainIn = (endsAt, now, isSeen) => (endsAt && isSeen ? Math.min(Math.max(endsAt - now, MINUTE), LONGEST_WAIT) : 0)

export function signInFold({ ui, lang, signedIn, note, signIn, parts, onSignOut }) {
  const whole = fold(() => ui.signIn, { cls: 'mcpi-auth' })
  whole.el.hidden = true
  whole.body.className = 'mcpi-auth-body'
  const facts = h('dl', { class: 'mcpi-facts', hidden: true })
  const signOut = iconButton('ban', () => ui.btnSignOut, { class: 'mcpi-btn', hidden: true })
  const row = h('div', { class: 'mcpi-auth-row' }, signIn, signOut)
  const outcome = h('div', { class: 'mcpi-auth-said' })
  whole.body.append(note, h('p', { class: 'mcpi-label', text: 'OAuth' }), facts, row, outcome, ...parts)

  let shown = { server: null, state: '', needed: false, names: [] }
  const listeners = new AbortController()

  /* What signing out came to, and whether it is a warning: nobody knows whether a request with no answer was taken. */
  const SIGNED_OUT = { revoked: ['signedOutRevoked', false], sent: ['signedOutSent', true], unsupported: ['signedOutNone', true] }
  /* The servers whose tokens are being taken back: the button stays, busy, until the authorization server has answered. */
  const leaving = new Set()
  function showSignOut(held) {
    const isLeaving = leaving.has(shown.server)
    const hadFocus = focusedAt(signOut) === signOut
    signOut.hidden = !held && !isLeaving
    if (isLeaving) signOut.setAttribute('aria-busy', 'true')
    else signOut.removeAttribute('aria-busy')
    /* The button that was pressed is gone: the one beside it has the focus, not the top of the page. */
    if (hadFocus && signOut.hidden) signIn.focus({ preventScroll: true })
  }
  signOut.addEventListener('click', async () => {
    const { server } = shown
    if (leaving.has(server) || !signedIn(server)) return
    leaving.add(server)
    outcome.replaceChildren()
    const how = await Promise.resolve()
      .then(onSignOut)
      .catch(() => null)
    leaving.delete(server)
    if (shown.server !== server || listeners.signal.aborted) return
    showSignOut(signedIn(server))
    const [key, warn] = SIGNED_OUT[how] || []
    if (key) outcome.replaceChildren(said(() => ui[key], { warn }))
  })

  const clock = (at) => {
    const date = new Date(at)
    const time = { hour: 'numeric', minute: '2-digit' }
    const isToday = date.toDateString() === new Date().toDateString()
    return isToday ? date.toLocaleTimeString(lang(), time) : date.toLocaleString(lang(), { month: 'short', day: 'numeric', ...time })
  }

  /* The eye is first, so the value does not push it from under the pointer. read(): the token as the store has it at that moment. */
  function hiddenValue(key, read) {
    const value = h('code', { text: DOTS })
    const eye = h(
      'button',
      { type: 'button', class: 'mcpi-hold-eye', title: () => ui.holdToSee, 'aria-label': () => ui[key] + '. ' + ui.holdToSee },
      lineIcon('eye', 16),
    )
    holdToShow(eye, { show: () => (value.textContent = clipped(read() || DOTS, LONGEST_TOKEN)), hide: () => (value.textContent = DOTS) })
    return [eye, value]
  }
  const copied = (text) => [
    h('code', { text: clipped(text) }),
    copyButton(text, { label: () => lineIcon('copy'), copied: () => lineIcon('check'), cls: 'mcpi-btn mcpi-copy mcpi-icon-btn', title: () => ui.copy }),
  ]
  const tokenOf = (server, which) => () => (signedIn(server) || {})[which]
  /* Each fact: its name (a key of ui), what it says, and how it is drawn when that is more than the words. One with nothing to say is not drawn. */
  function factsOf(server, held) {
    const kind = { registered: ui.clientAuto, document: ui.clientDoc, given: ui.clientGiven }[held.clientKind] || ''
    return [
      ['factClient', kind],
      ['clientId', held.clientId, () => copied(held.clientId)],
      ['clientScope', clipped(held.scope)],
      ['factIssuer', clipped(held.issuer)],
      ['accessToken', held.accessToken && DOTS, () => hiddenValue('accessToken', tokenOf(server, 'accessToken'))],
      ['refreshToken', held.refreshToken && DOTS, () => hiddenValue('refreshToken', tokenOf(server, 'refreshToken'))],
      ['idToken', held.idToken && DOTS, () => hiddenValue('idToken', tokenOf(server, 'idToken'))],
    ].filter(([, text]) => text)
  }
  /* A row is drawn again only when it says something else: an eye that is held, or words that are selected, stay where they are. */
  let rows = new Map()
  function showFacts(list, isOther) {
    if (isOther) rows = new Map()
    const next = list.map(([key, text, draw]) => {
      const had = rows.get(key)
      if (had && had.text === text) return had.el
      const el = h('div', null, h('dt', { text: () => ui[key] }), h('dd', null, draw ? draw() : text))
      rows.set(key, { text, el })
      return el
    })
    if (next.length !== facts.children.length || next.some((el, at) => el !== facts.children[at])) facts.replaceChildren(...next)
    facts.hidden = !next.length
  }

  /* The one wait: until the token has ended. It runs only while someone can see the row it changes. */
  let timer = 0
  let endsAt = 0
  const isSeen = () => whole.el.open && !whole.el.hidden && document.visibilityState === 'visible'
  function arm() {
    clearTimeout(timer)
    const wait = lookAgainIn(endsAt, Date.now(), isSeen())
    timer = wait ? setTimeout(showState, wait) : 0
  }

  function showState() {
    const { server, needed, names } = shown
    const held = server && signedIn(server)
    const words = signInWords(ui, { held, needed, names, now: Date.now(), clock })
    whole.setState(words.text, words)
    endsAt = words.endsAt
    arm()
    return held
  }

  const whenSeen = () => (isSeen() ? showState() : arm())
  whole.el.addEventListener('toggle', whenSeen, { signal: listeners.signal })
  document.addEventListener('visibilitychange', whenSeen, { signal: listeners.signal })

  return {
    el: whole.el,
    render({ server, state, needed, toType, names }) {
      const isOther = server !== shown.server
      const hasTurned = isOther || state !== shown.state || needed !== shown.needed
      shown = { server, state, needed, names }
      const wants = state === 'failed' || needed
      /* Opened when the server comes to want something, and closed once when it is connected: in between it is as the person left it. */
      if (isOther) whole.open(wants || (state !== 'connected' && toType), { anew: true })
      else if (hasTurned && wants) whole.open(true)
      else if (hasTurned && state === 'connected') whole.open(false)
      const held = showState()
      const words = held ? ui.signAgain : ui.oauthBtn
      if (signIn.textContent !== words) setLabel(signIn, words)
      showFacts(held ? factsOf(server, held) : [], isOther)
      showSignOut(held)
      /* What was said of signing out is over once the server is signed in to again, and it was never about another server. */
      if (isOther || (held && !leaving.has(server))) outcome.replaceChildren()
    },
    open: () => whole.open(true),
    destroy() {
      listeners.abort()
      clearTimeout(timer)
    },
  }
}

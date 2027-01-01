/* Small DOM helpers shared by the UI modules. */
import { blankOf, withoutExample, withoutRepeat } from './header-value.js'
import { lineIcon } from './icons.js'
import { hasShareSheet, passOn } from './add-to-ai-clients.js'
import { liveText, say, wordsOf } from './words.js'

/** Makes an element. attrs: class, text, on<event> handlers, anything else as an attribute (true is an empty attribute, null and false are left out). Words as a function follow the language (words.js), in attrs and as a child. */
export function h(tag, attrs, ...children) {
  const element = document.createElement(tag)
  for (const [name, value] of Object.entries(attrs || {})) {
    if (value == null || value === false) continue
    if (name === 'class') element.className = value
    else if (name === 'text') say(element, value)
    /* Set as an attribute, a style is stopped by a Content-Security-Policy with no 'unsafe-inline' for styles. */
    else if (name === 'style') element.style.cssText = value
    else if (name.startsWith('on')) element.addEventListener(name.slice(2), value)
    else say(element, value === true ? '' : value, name)
  }
  for (const child of children.flat()) if (child != null && child !== false) element.append(typeof child === 'function' ? liveText(child) : child)
  return element
}

/** What has the keyboard where el is. In a shadow tree, the document names only the element that holds the tree. */
export const focusedAt = (el) => el.getRootNode().activeElement

/**
 * Calls act(from) when a frame takes the keyboard from this page, from being the element that had it right then (null: nothing had). It
 * comes a moment later, since what is focused while the keyboard is on its way to a frame is named as the one that has it, and gets no
 * keys. Not an element that was left before: Enter or Space would press what the person had long gone from. soon() is called at once.
 * Returns a stop().
 */
export function onKeyboardTaken(act, soon) {
  let from = null
  const left = (event) => {
    from = event.composedPath()[0]
    setTimeout(() => (from = null))
  }
  const taken = () => {
    const had = from
    if (soon) soon()
    setTimeout(() => act(had))
  }
  document.addEventListener('focusout', left)
  window.addEventListener('blur', taken)
  return () => {
    document.removeEventListener('focusout', left)
    window.removeEventListener('blur', taken)
  }
}

/* A finger's click comes after its pointerup. A press let go elsewhere has none. */
const CLICK_WAIT = 500

/**
 * Keeps the field one leaves by a press as high as it was until that press is over. Its hint shows only while one is in it, so it goes
 * away as the press begins, and Run under it would move from under the pointer, and not be pressed.
 * Returns a stop().
 */
export function holdFieldOnPress(root) {
  let held = null
  let timer
  const letGo = () => {
    clearTimeout(timer)
    if (held) held.style.minHeight = ''
    held = null
  }
  const letGoSoon = (wait) => {
    clearTimeout(timer)
    timer = setTimeout(letGo, wait)
  }
  const pressed = (event) => {
    letGo()
    const focused = focusedAt(root)
    const field = focused && root.contains(focused) && focused.closest('.mcpi-field')
    if (!field || field.contains(event.composedPath()[0])) return
    held = field
    field.style.minHeight = field.getBoundingClientRect().height + 'px'
  }
  const lifted = () => letGoSoon(CLICK_WAIT)
  const clicked = () => letGoSoon(0)
  root.addEventListener('pointerdown', pressed, true)
  window.addEventListener('pointerup', lifted, true)
  window.addEventListener('pointercancel', letGo, true)
  window.addEventListener('click', clicked, true)
  return () => {
    letGo()
    root.removeEventListener('pointerdown', pressed, true)
    window.removeEventListener('pointerup', lifted, true)
    window.removeEventListener('pointercancel', letGo, true)
    window.removeEventListener('click', clicked, true)
  }
}

/*
 * An address in a server's words that would not go where it reads: a name before its host (https://github.com@other.example), or a host
 * with letters from outside a to z, which can look like another site's name. Such a one stays text.
 */
const readsAsElsewhere = (url) => /^https?:\/\/[^/?#]*@/i.test(url) || /^https?:\/\/[^/?#]*[^ -~]/i.test(url) || /^https?:\/\/([^/?#]*\.)?xn--/i.test(url)

/** Appends text to pre, with every http(s) address as a link. */
export function linkify(pre, text) {
  let last = 0
  for (const match of text.matchAll(/https?:\/\/[^\s<>"')\]]+/g)) {
    /* The marks that end a sentence are left out, taken off one by one (a pattern for them is slow on a long run of dots). */
    let end = match[0].length
    while (end && '.,;:'.includes(match[0][end - 1])) end--
    const url = match[0].slice(0, end)
    if (readsAsElsewhere(url)) continue
    pre.append(text.slice(last, match.index), h('a', { href: url, rel: 'noopener', target: '_blank', text: url }))
    last = match.index + url.length
  }
  pre.append(text.slice(last))
}

/** A time of day, with its date when that is not today. at: milliseconds, as Date.now() has them. */
export function timeText(at, lang) {
  const date = new Date(at)
  return date.toDateString() === new Date().toDateString() ? date.toLocaleTimeString(lang) : date.toLocaleString(lang)
}

/**
 * A button that says what it does with an icon and a word, the one style for every action button.
 * setLabel changes the word (and the icon, if given) without losing the other.
 */
export function iconButton(icon, text, attrs = {}, { compact = false } = {}) {
  /*
   * compact: where space is short (a phone), only the icon shows, for a button its icon says plainly (Ping, Reconnect, JSON, Cancel,
   * Subscribe). The word stays for screen readers and in the tooltip.
   */
  return h(
    'button',
    Object.assign({ type: 'button' }, attrs, compact ? { class: ((attrs.class || '') + ' is-compact').trim(), title: text } : {}),
    lineIcon(icon, 15),
    h('span', { text }),
  )
}
/* A button that only closes or removes: the cross, its word in the tooltip and for screen readers. It looks the same wherever it is. */
export const removeButton = (label, attrs = {}) =>
  h(
    'button',
    Object.assign({ type: 'button', title: label, 'aria-label': label }, attrs, { class: ('mcpi-remove ' + (attrs.class || '')).trim() }),
    lineIcon('close', 14),
  )

/** keep: show the word even on a compact button, for a word that is news (Ping's time). */
export function setLabel(button, text, icon, { keep = false } = {}) {
  say(button.querySelector('span'), text)
  if (button.classList.contains('is-compact')) {
    say(button, text, 'title')
    button.classList.toggle('is-said', keep)
  }
  if (icon) button.querySelector('svg').replaceWith(lineIcon(icon, 15))
}

/**
 * Copies text when pressed and says so on the button for a moment (label, then copied, or ✕ when the browser refuses).
 * The text is also kept in data-copy, so it can be read where the clipboard is not available.
 * share: the text is a link to pass on. On a phone with a share sheet, pressing opens the share sheet instead,
 * and the button is drawn with share.label (when given) and named share.title.
 */
export function copyButton(text, { label, copied, cls = 'mcpi-btn mcpi-copy', title, share } = {}) {
  const sheet = !!share && hasShareSheet()
  const name = sheet ? share.title : title
  const button = h('button', { type: 'button', class: cls, 'data-copy': text, 'data-share': sheet, title: name, 'aria-label': name })
  /* label and copied: text, or a function that draws an icon (the words then go in the tooltip). */
  const show = (labelOrDraw) => {
    const content = typeof labelOrDraw === 'function' ? labelOrDraw() : labelOrDraw
    if (typeof content === 'string') button.textContent = content
    else button.replaceChildren(content)
  }
  const idle = () => (sheet && share.label) || label
  show(idle())
  button.addEventListener('click', async (event) => {
    event.stopPropagation()
    let outcome
    try {
      outcome = share ? await passOn(text, sheet) : (await navigator.clipboard.writeText(text), 'copied')
    } catch (err) {
      outcome = 'failed'
    }
    if (outcome === 'shared' || outcome === 'cancelled') return
    if (outcome === 'copied') {
      show(copied)
      button.classList.add('is-done')
    } else show('✕')
    setTimeout(() => {
      show(idle())
      button.classList.remove('is-done')
    }, 1500)
  })
  return button
}

/*
 * The last item on the same grid row as `item` (items laid out in a CSS grid, some maybe hidden), so that something
 * placed after it opens right under that row, across the whole width. Counted by the grid's columns, known once it is shown, and not by
 * where the items stand: `skip`, placed there before, pushes the rest of its row down.
 * Where nothing shows there are no rows: the item itself.
 */
export function rowEnd(item, skip) {
  const columns = getComputedStyle(item.parentElement).gridTemplateColumns.split(' ').length
  const items = [...item.parentElement.children].filter((sibling) => sibling !== skip && sibling.getClientRects().length)
  const row = Math.floor(items.indexOf(item) / columns)
  return items[Math.min((row + 1) * columns, items.length) - 1] || item
}

/*
 * The Secret check beside a value, on from the start: whether the value goes with the tab or stays in this browser (kept-values.js).
 * name is the field it belongs to, for whoever does not see it stand there.
 */
export function secretCheck(ui, name, isSecret = true) {
  const input = h('input', { type: 'checkbox', checked: isSecret, 'aria-label': () => wordsOf(name) + ': ' + ui.secret })
  return { input, el: h('label', { class: 'mcpi-secret-check', title: () => ui.secretHint }, input, h('span', { text: () => ui.secret })) }
}

/*
 * A field for a secret (a header token): dots until the eye is pressed, and again when the field is left.
 * Entered empty, it is given its example (the placeholder) with the blank in it selected, so only the token is left to write.
 * The example is no secret and shows as it is; the first character written hides it. Left as it was, it goes away again.
 * Returns the wrapper to put on the page; the input itself is still the one read (with withoutExample) and written.
 */
export function secretField(input, icon, { show, hide, check = null }) {
  /* With its Secret check off, the value is plain text. */
  const isPlain = () => !!check && !check.checked
  input.type = isPlain() ? 'text' : 'password'
  /* Not a sign-in form: password managers should leave it alone. */
  for (const [attribute, value] of [
    ['autocomplete', 'off'],
    ['data-1p-ignore', ''],
    ['data-lpignore', 'true'],
    ['data-bwignore', ''],
  ])
    input.setAttribute(attribute, value)
  const eye = h('button', { type: 'button', class: 'mcpi-eye', title: show, 'aria-label': show, 'aria-pressed': 'false' }, icon('eye', 16))
  let isShown = false
  const setShown = (shown) => {
    isShown = shown
    input.type = shown || isPlain() ? 'text' : 'password'
    eye.hidden = isPlain()
    eye.replaceChildren(icon(shown ? 'eyeOff' : 'eye', 16))
    for (const name of ['title', 'aria-label']) say(eye, shown ? hide : show, name)
    eye.setAttribute('aria-pressed', String(shown))
  }
  eye.addEventListener('click', () => setShown(!isShown))
  eye.hidden = isPlain()
  if (check) check.addEventListener('change', () => setShown(false))
  const selectBlank = () => {
    const blank = blankOf(input.placeholder)
    if (blank && input.value === input.placeholder) input.setSelectionRange(blank.start, blank.end)
  }
  input.addEventListener('focus', () => {
    if (input.value || !blankOf(input.placeholder)) return
    input.type = 'text'
    input.value = input.placeholder
    selectBlank()
  })
  /* A press puts the cursor where it landed, after the focus it gave. Safari tells of no click then: the field became another kind while it was pressed. */
  for (const eventName of ['mouseup', 'click']) input.addEventListener(eventName, selectBlank)
  input.addEventListener('input', () => {
    const value = withoutRepeat(input.value, input.placeholder)
    const isRepeated = value !== input.value
    if (isRepeated) input.value = value
    const at = isRepeated ? value.length : input.selectionStart
    if (!isShown && !isPlain() && input.type !== 'password') {
      input.type = 'password'
      input.setSelectionRange(at, at)
    } else if (isRepeated) input.setSelectionRange(at, at)
  })
  input.addEventListener('blur', (event) => {
    if (!withoutExample(input.value, input.placeholder)) input.value = ''
    setShown(event.relatedTarget === eye && isShown)
  })
  return h('span', { class: 'mcpi-secret' }, input, eye)
}

/*
 * A small i after a label: what it says shows as a tooltip, and pressing it puts the same words on the page (a tooltip
 * does not show on a phone). Returns [button, note]; the note goes wherever the words should appear.
 */
export function infoNote(text, icon) {
  const note = h('p', { class: 'mcpi-hint is-shown mcpi-info-note', hidden: true, text })
  const button = h('button', { type: 'button', class: 'mcpi-i', title: text, 'aria-label': text, 'aria-expanded': 'false' }, icon('info', 14))
  button.addEventListener('click', () => {
    note.hidden = !note.hidden
    button.setAttribute('aria-expanded', String(!note.hidden))
  })
  return [button, note]
}

/**
 * A folded section, the one look for all of them: words, a short state beside them, and an arrow.
 *   fold(words, { state, open, cls }) → { el, summary, body, setWords(words), setState(text, { changed }), open(isOpen, { anew }) }
 *     words     text, a function that gives it (words.js), or a list of those and elements
 *     summary   the row that is pressed, to give a class or a name of its own. With display: block it is running text, and the arrow
 *               stands after the last word
 *     body      what the words fold goes in here
 *     cls       more class names for el. is-warn draws the words as a warning, with its icon
 *     changed   the state is not the usual one, so it is in ink
 *     open()    for the code. It closes neither what the person opened nor what holds the focus. anew: it is about something else
 *               from now on (another server), so it stands as told whatever was done before
 */
export function fold(words, { state = '', open = false, cls = '' } = {}) {
  const wordsEl = h('span', { class: 'mcpi-fold-words' }, words)
  const stateEl = h('span', { class: 'mcpi-fold-state' })
  const summary = h('summary', null, cls.split(' ').includes('is-warn') ? lineIcon('warn', 14) : null, wordsEl, stateEl)
  const body = h('div')
  const el = h('details', { class: ('mcpi-fold ' + cls).trim(), open }, summary, body)
  /* How it stood before the person last pressed it, else as the code left it: open now and closed here, the person opened it. */
  let given = open
  summary.addEventListener('click', () => {
    given = el.open
  })
  const setState = (text, { changed = false } = {}) => {
    say(stateEl, text)
    stateEl.classList.toggle('is-changed', changed)
  }
  setState(state)
  return {
    el,
    summary,
    body,
    setWords(next) {
      wordsEl.replaceChildren(...h('span', null, next).childNodes)
    },
    setState,
    open(isOpen, { anew = false } = {}) {
      const isTheirs = el.open && (!given || el.matches(':focus-within'))
      if (!anew && (el.open === isOpen || isTheirs)) return
      el.open = given = isOpen
    },
  }
}

/**
 * One line that says what just happened, with at most one button to act on it. Whoever draws it takes it away once it is dealt with.
 *   said(text, { warn, button: { icon, words, press } }) → the element
 */
export const said = (text, { warn = false, button } = {}) =>
  h(
    'div',
    { class: 'mcpi-said', role: 'status' },
    h('p', { class: 'mcpi-hint is-shown' + (warn ? ' is-warn' : ''), text }),
    button ? iconButton(button.icon, button.words, { class: 'mcpi-btn', onclick: button.press }) : null,
  )

let reasons = 0

/**
 * Marks a field whose value is wrong, or takes the mark off again.
 *   reason   the element whose words say why, read out with the field. Left out when there are none
 * The mark is "true" and not empty, which a screen reader takes for false.
 */
export function markWrong(input, isWrong, reason) {
  if (reason && !reason.id) reason.id = 'mcpi-reason-' + ++reasons
  for (const [name, value] of [
    ['aria-invalid', isWrong && 'true'],
    ['aria-describedby', isWrong && reason && reason.id],
  ])
    if (value) input.setAttribute(name, value)
    else input.removeAttribute(name)
}

/* Labels sit above inputs. A placeholder alone disappears as soon as you type. */
export const labeled = (label, input) => h('label', { class: 'mcpi-lab' }, h('span', null, label), input)

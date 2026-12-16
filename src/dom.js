/* Small DOM helpers shared by the UI modules. */
import { blankOf, withoutExample, withoutRepeat } from './header-value.js'
import { lineIcon } from './icons.js'
import { hasShareSheet, passOn } from './add-to-ai-clients.js'

/** Makes an element. attrs: class, text, on<event> handlers, anything else as an attribute (true is an empty attribute, null and false are left out). */
export function h(tag, attrs, ...children) {
  const element = document.createElement(tag)
  for (const [name, value] of Object.entries(attrs || {})) {
    if (value == null || value === false) continue
    if (name === 'class') element.className = value
    else if (name === 'text') element.textContent = value
    else if (name.startsWith('on')) element.addEventListener(name.slice(2), value)
    else element.setAttribute(name, value === true ? '' : value)
  }
  for (const child of children.flat()) if (child != null && child !== false) element.append(child)
  return element
}

/** Appends text to pre, with every http(s) address as a link. */
export function linkify(pre, text) {
  let last = 0
  for (const match of text.matchAll(/https?:\/\/[^\s<>"')\]]+/g)) {
    /* The marks that end a sentence are left out, taken off one by one (a pattern for them is slow on a long run of dots). */
    let end = match[0].length
    while (end && '.,;:'.includes(match[0][end - 1])) end--
    const url = match[0].slice(0, end)
    pre.append(text.slice(last, match.index), h('a', { href: url, rel: 'noopener', target: '_blank', text: url }))
    last = match.index + url.length
  }
  pre.append(text.slice(last))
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
  button.querySelector('span').textContent = text
  if (button.classList.contains('is-compact')) {
    button.title = text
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
 * placed after it opens right under that row, across the whole width. Rows are known only once the grid is shown.
 */
export function rowEnd(item, skip) {
  let last = item
  for (const sibling of item.parentElement.children) if (sibling !== skip && !sibling.hidden && sibling.offsetTop === item.offsetTop) last = sibling
  return last
}

/*
 * A field for a secret (a header token): dots until the eye is pressed, and again when the field is left.
 * Entered empty, it is given its example (the placeholder) with the blank in it selected, so only the token is left to write.
 * The example is no secret and shows as it is; the first character written hides it. Left as it was, it goes away again.
 * Returns the wrapper to put on the page; the input itself is still the one read (with withoutExample) and written.
 */
export function secretField(input, icon, { show, hide }) {
  input.type = 'password'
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
    input.type = shown ? 'text' : 'password'
    eye.replaceChildren(icon(shown ? 'eyeOff' : 'eye', 16))
    eye.title = shown ? hide : show
    eye.setAttribute('aria-label', eye.title)
    eye.setAttribute('aria-pressed', String(shown))
  }
  eye.addEventListener('click', () => setShown(!isShown))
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
  /* A press puts the cursor where it landed, after the focus it gave. */
  input.addEventListener('click', selectBlank)
  input.addEventListener('input', () => {
    const value = withoutRepeat(input.value, input.placeholder)
    const isRepeated = value !== input.value
    if (isRepeated) input.value = value
    const at = isRepeated ? value.length : input.selectionStart
    if (!isShown && input.type !== 'password') {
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

/* Labels sit above inputs. A placeholder alone disappears as soon as you type. */
export const labeled = (label, input) =>
  h('label', { class: 'mcpi-lab' }, typeof label === 'string' ? h('span', { text: label }) : h('span', null, label), input)

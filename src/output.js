/*
 * The answer box under Run. It shows the content parts (text, images, audio, resource links, and structured content under them),
 * or the raw JSON with the JSON toggle. An error is a panel: what kind it is, its code, the server's words, what it means, its data.
 *   output(ui) → { el, show({ result | error, failure, button, ms, note, reveal, check, screen }), busy(), progress(update) }
 *     error  the sentence for an answer that did not come, and failure what is known of it (failure.js): without it, only the sentence shows
 *     instead  what is said in place of an answer that is not there any more, as a function
 *     button an element from iconButton() to act on that error, put at its end
 *     note   said before the time (a function: it follows the language, as error may be), for an answer that did not just arrive (one from history)
 *     check  what is said over the answer, in either view of it: an element (output-check.js)
 *     screen the tool's screen under the answer: { open() → { el, close() } } (app-screen.js), or { off: uri } where this page opens none
 *   webAddress(uri)        the address a resource link can open as a link: http(s) only, else ''
 *   structuredShown(value) structured content as text, with its line count and whether it starts folded
 *   progressText(update, ui) the line over the box while a request runs: how far it is, and what the server says it is doing
 */
import { h, linkify, iconButton } from './dom.js'
import { lineIcon } from './icons.js'
import { partsOf, cleanUrl, fillWords, addressToOpen } from './lib.js'
import { svgIsTooMuch } from './svg-cost.js'
import { failureWords } from './failure.js'
import { say, wordsOf } from './words.js'

/* Structured content longer than this starts folded, under its heading. */
const STRUCTURED_LINES_OPEN = 20

export const webAddress = (uri) => {
  const href = cleanUrl(uri) || ''
  const { named, punycode } = addressToOpen(href)
  return named || punycode ? '' : href
}

export function structuredShown(value) {
  const text = JSON.stringify(value, null, 2)
  const lines = text.split('\n').length
  return { text, lines, folded: lines > STRUCTURED_LINES_OPEN }
}

/*
 * When a server of 2026-07-28 asks for something before it answers, the SDK reports each round of that as progress, with a sentence of
 * its own in English. No server sent it, so it is said in the page's language; a server's own message is shown as it came.
 */
const SDK_ROUND = /^Fulfilling input required by '[^']*' \(round (\d+)\)$/
export function progressText(update, ui) {
  const { progress, total, message } = update
  const round = SDK_ROUND.exec(message || '')
  if (round && Number(round[1]) === progress) return ui.asking + ' ' + fillWords(ui.askingMore, { v: progress })
  return ui.asking + ' ' + (total ? progress + ' / ' + total : progress) + (message ? ', ' + message : '')
}

/*
 * JSON text in an object or array is shown indented. Anything else is shown as it came: plain text, a bare number or string,
 * and JSON whose numbers would change on the way (a big integer losing its last digits, 1.50 becoming 1.5).
 */
export function pretty(text) {
  try {
    const value = JSON.parse(text)
    if (!value || typeof value !== 'object') return text
    const numbers =
      String(text)
        .replace(/"(?:[^"\\]|\\.)*"/g, '""')
        .match(/-?\d+(\.\d+)?([eE][+-]?\d+)?/g) || []
    if (numbers.some((number) => String(Number(number)) !== number)) return text
    return JSON.stringify(value, null, 2)
  } catch (_) {
    /* No JSON, or more of it than can be gone through: megabytes in one string, thousands of lists in lists. */
    return text
  }
}

function audioPart(part, ui) {
  const mimeType = part.mimeType || 'audio/wav'
  const player = h('audio', { controls: true, preload: 'metadata', src: 'data:' + mimeType + ';base64,' + part.data })
  const playable = player.canPlayType(mimeType) !== ''
  return h(
    'div',
    { class: 'mcpi-audio' },
    playable ? player : null,
    h('span', { class: 'mcpi-part-tag', text: mimeType }),
    playable ? null : h('p', { class: 'mcpi-hint is-shown is-warn', text: () => fillWords(ui.audioCannot, { v: mimeType }) }),
  )
}

/*
 * A picture. Its kind goes into the address the browser reads it from, so only a plain one is taken: with a comma in it, what follows
 * would be the picture. Any other is read as PNG, and the browser still draws a JPEG or a GIF by its first bytes.
 * An SVG that would draw its shapes too many times over (svg-cost.js) is not drawn.
 */
function imagePart(part, ui) {
  const mimeType = /^image\/[\w.+-]+$/.test(part.mimeType || '') ? part.mimeType.toLowerCase() : 'image/png'
  if (mimeType === 'image/svg+xml' && svgIsTooMuch(part.data)) return h('p', { class: 'mcpi-hint is-shown is-warn', text: () => ui.pictureTooMuch })
  return h('img', { src: 'data:' + mimeType + ';base64,' + part.data, alt: '' })
}

/* What a server points at instead of sending it. Only an http(s) address becomes a link; any other is a name, shown as text. */
function resourceLinkPart(part) {
  const href = webAddress(part.uri)
  const address = href
    ? h('a', { class: 'mcpi-res-link-uri', href, target: '_blank', rel: 'noopener noreferrer' }, h('span', { text: part.uri }), lineIcon('external', 13))
    : h('code', { class: 'mcpi-res-link-uri', text: String(part.uri || '') })
  return h(
    'div',
    { class: 'mcpi-res-link' },
    h(
      'p',
      { class: 'mcpi-res-link-name' },
      lineIcon('page', 14),
      h('b', { text: part.title || part.name || String(part.uri || '') }),
      part.mimeType ? h('span', { class: 'mcpi-part-tag', text: part.mimeType }) : null,
    ),
    part.description ? h('p', { class: 'mcpi-res-link-desc', text: part.description }) : null,
    address,
  )
}

function structuredPart(value, ui) {
  const shown = structuredShown(value)
  const heading = () => (shown.folded ? ui.structured + ' (' + fillWords(ui.structuredLines, { n: shown.lines }) + ')' : ui.structured)
  return h('details', { class: 'mcpi-structured', open: !shown.folded }, h('summary', { text: heading }), h('pre', { text: shown.text }))
}

function renderParts(box, result, ui) {
  box.replaceChildren()
  const parts = partsOf(result)
  if (!parts) {
    box.append(h('pre', { text: JSON.stringify(result, null, 2) }))
    return
  }
  for (const part of parts) {
    const text = part.text != null ? part.text : part.resource && part.resource.text != null ? part.resource.text : null
    if (part.role) box.append(h('p', { class: 'mcpi-role', text: part.role }))
    if (part.type === 'image' && part.data) box.append(imagePart(part, ui))
    else if (part.type === 'audio' && part.data) box.append(audioPart(part, ui))
    else if (part.type === 'resource_link' && part.uri) box.append(resourceLinkPart(part))
    else if (text != null) {
      const pre = h('pre')
      const shown = pretty(text)
      linkify(pre, shown)
      box.append(pre)
    } else box.append(h('pre', { text: JSON.stringify(part, null, 2) }))
  }
  if (result && result.structuredContent) {
    if (parts.length) box.append(structuredPart(result.structuredContent, ui))
    else box.append(h('pre', { text: JSON.stringify(result.structuredContent, null, 2) }))
  }
}

/* What went wrong in a few words, after the one mark in the error color. */
const errorHead = (title, tags = []) =>
  h(
    'p',
    { class: 'mcpi-err-head' },
    lineIcon('cross', 15),
    h('b', { text: title }),
    tags.map((tag) => h('span', { class: 'mcpi-part-tag', text: tag })),
  )
const errorNote = (text) => (wordsOf(text) ? h('p', { class: 'mcpi-hint is-shown', text }) : null)

/* An address the server wants opened. Only an https one with nothing before its host is a link, as when a server asks for one (asks.js). */
function errorAddress({ address, said }) {
  const uri =
    address.openable && !address.named
      ? h(
          'a',
          { class: 'mcpi-res-link-uri', href: address.href, target: '_blank', rel: 'noopener noreferrer' },
          h('span', { text: address.href }),
          lineIcon('external', 13),
        )
      : h('code', { class: 'mcpi-res-link-uri', text: address.href })
  return h('div', { class: 'mcpi-res-link' }, said ? h('p', { text: said }) : null, uri)
}

function errorPanel({ error, failure }, ui) {
  if (!failure) return [h('p', { class: 'mcpi-err-head' }, lineIcon('cross', 15), h('span', { text: error }))]
  const words = () => failureWords(failure, ui)
  const { tags, needs, addresses, signIn } = words()
  const { data } = failure
  const head = errorHead(
    () => words().title,
    tags.map((_, at) => () => words().tags[at]),
  )
  /* A sign-in that ended or is not enough is told at once: the focus stays on the button that was pressed. */
  if (signIn) head.setAttribute('role', 'alert')
  return [
    head,
    failure.message ? h('pre', { text: failure.message }) : null,
    addresses.map(errorAddress),
    needs ? h('p', { class: 'mcpi-err-needs', text: () => words().needs }) : null,
    errorNote(() => words().means || (failure.kind === 'way' && !signIn ? wordsOf(error) : '')),
    data != null
      ? h(
          'details',
          { class: 'mcpi-structured' },
          h('summary', { text: () => ui.errData }),
          h('pre', { text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }),
        )
      : null,
  ]
    .flat()
    .filter(Boolean)
}

/* The error as the server sent it, for the JSON view. */
const errorJson = ({ error, failure }) => {
  if (!failure) return wordsOf(error)
  const { code, message, data, status } = failure
  return JSON.stringify({ code, message: message == null ? wordsOf(error) : message, data, status }, null, 2)
}

export function output(ui) {
  const body = h('div', { class: 'mcpi-res', tabindex: '0' })
  const note = h('span')
  const toggle = iconButton('braces', 'JSON', { class: 'mcpi-json', 'aria-pressed': 'false' }, { compact: true })
  /* A tool's screen (MCP Apps) goes under the parts, outside the scrolling box, and stays in either view of the answer. */
  const screenSlot = h('div', { class: 'mcpi-app-slot' })
  const checkSlot = h('div', { class: 'mcpi-check-slot' })
  const el = h('div', { class: 'mcpi-out', hidden: true }, h('div', { class: 'mcpi-out-bar' }, note, toggle), checkSlot, body, screenSlot)
  let current = null
  let screen = null
  const putScreen = (answer) => {
    if (screen) screen.close()
    screen = null
    screenSlot.replaceChildren()
    const given = answer.screen
    if (!given) return
    if (given.open) {
      screen = given.open()
      screenSlot.append(screen.el)
    } else if (given.off)
      screenSlot.append(
        h('p', { class: 'mcpi-hint is-shown mcpi-app-off' }, lineIcon('screen', 14), h('span', { text: () => fillWords(ui.appOff, { v: given.off }) })),
      )
  }
  const paint = () => {
    const json = toggle.getAttribute('aria-pressed') === 'true'
    const toolFailed = !!(current.result && current.result.isError)
    if (current.instead) body.replaceChildren(h('pre', { text: current.instead }))
    else if (json) body.replaceChildren(h('pre', { text: current.error != null ? () => errorJson(current) : JSON.stringify(current.result, null, 2) }))
    else if (current.error != null) body.replaceChildren(...errorPanel(current, ui), ...(current.button ? [current.button] : []))
    else {
      renderParts(body, current.result, ui)
      if (toolFailed) {
        body.prepend(errorHead(() => ui.errTool))
        body.append(errorNote(() => ui.errToolMeans))
      }
    }
    body.classList.toggle('is-err', current.error != null || toolFailed)
  }
  toggle.addEventListener('click', () => {
    toggle.setAttribute('aria-pressed', toggle.getAttribute('aria-pressed') === 'true' ? 'false' : 'true')
    if (current) paint()
  })
  return {
    el,
    show(answer) {
      current = answer
      el.hidden = false
      note.classList.remove('mcpi-busy')
      say(note, () => [wordsOf(answer.note), answer.ms != null ? answer.ms + ' ms' : ''].filter(Boolean).join(', '))
      paint()
      checkSlot.replaceChildren(...(answer.check ? [answer.check] : []))
      putScreen(answer)
      body.scrollTop = 0
      if (answer.reveal) el.scrollIntoView({ block: 'nearest' })
    },
    busy() {
      el.hidden = false
      note.classList.add('mcpi-busy')
      say(note, () => ui.asking)
    },
    progress(update) {
      say(note, () => progressText(update, ui))
    },
  }
}

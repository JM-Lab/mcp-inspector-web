/*
 * The answer box under Run. It shows the content parts (text, images, audio, resource links, and structured content under them),
 * or the raw JSON with the JSON toggle.
 *   output(ui) → { el, show({ result | error, ms, note, reveal, screen }), busy(), progress(update) }
 *     note   said before the time, for an answer that did not just arrive (one from history)
 *     screen the tool's screen under the answer: { open() → { el, close() } } (app-screen.js), or { off: uri } where this page opens none
 *   webAddress(uri)        the address a resource link can open as a link: http(s) only, else ''
 *   structuredShown(value) structured content as text, with its line count and whether it starts folded
 */
import { h, linkify, iconButton } from './dom.js'
import { lineIcon } from './icons.js'
import { partsOf, cleanUrl, fillWords } from './lib.js'

/* Structured content longer than this starts folded, under its heading. */
const STRUCTURED_LINES_OPEN = 20

export const webAddress = (uri) => cleanUrl(uri) || ''

export function structuredShown(value) {
  const text = JSON.stringify(value, null, 2)
  const lines = text.split('\n').length
  return { text, lines, folded: lines > STRUCTURED_LINES_OPEN }
}

/*
 * JSON text in an object or array is shown indented. Anything else is shown as it came: plain text, a bare number or string,
 * and JSON whose numbers would change on the way (a big integer losing its last digits, 1.50 becoming 1.5).
 */
export function pretty(text) {
  let value
  try {
    value = JSON.parse(text)
  } catch (_) {
    return text
  }
  if (!value || typeof value !== 'object') return text
  const numbers =
    String(text)
      .replace(/"(?:[^"\\]|\\.)*"/g, '""')
      .match(/-?\d+(\.\d+)?([eE][+-]?\d+)?/g) || []
  if (numbers.some((number) => String(Number(number)) !== number)) return text
  return JSON.stringify(value, null, 2)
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
    playable ? null : h('p', { class: 'mcpi-hint is-shown is-warn', text: fillWords(ui.audioCannot, { v: mimeType }) }),
  )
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
  const heading = shown.folded ? ui.structured + ' (' + fillWords(ui.structuredLines, { n: shown.lines }) + ')' : ui.structured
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
    if (part.type === 'image' && part.data) box.append(h('img', { src: 'data:' + (part.mimeType || 'image/png') + ';base64,' + part.data, alt: '' }))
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

export function output(ui) {
  const body = h('div', { class: 'mcpi-res', tabindex: '0' })
  const note = h('span')
  const toggle = iconButton('braces', 'JSON', { class: 'mcpi-json', 'aria-pressed': 'false' }, { compact: true })
  /* A tool's screen (MCP Apps) goes under the parts, outside the scrolling box, and stays in either view of the answer. */
  const screenSlot = h('div', { class: 'mcpi-app-slot' })
  const el = h('div', { class: 'mcpi-out', hidden: true }, h('div', { class: 'mcpi-out-bar' }, note, toggle), body, screenSlot)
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
        h('p', { class: 'mcpi-hint is-shown mcpi-app-off' }, lineIcon('screen', 14), h('span', { text: fillWords(ui.appOff, { v: given.off }) })),
      )
  }
  const paint = () => {
    const json = toggle.getAttribute('aria-pressed') === 'true'
    if (current.error) body.replaceChildren(h('pre', { text: json && current.rpc ? JSON.stringify(current.rpc, null, 2) : current.error }))
    else if (json) body.replaceChildren(h('pre', { text: JSON.stringify(current.result, null, 2) }))
    else renderParts(body, current.result, ui)
    body.classList.toggle('is-err', !!(current.error || (current.result && current.result.isError)))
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
      note.textContent = [answer.note, answer.ms != null ? answer.ms + ' ms' : ''].filter(Boolean).join(', ')
      paint()
      putScreen(answer)
      body.scrollTop = 0
      if (answer.reveal) el.scrollIntoView({ block: 'nearest' })
    },
    busy() {
      el.hidden = false
      note.classList.add('mcpi-busy')
      note.textContent = ui.asking
    },
    progress(update) {
      note.textContent =
        ui.asking + ' ' + (update.total ? update.progress + ' / ' + update.total : update.progress) + (update.message ? ', ' + update.message : '')
    },
  }
}

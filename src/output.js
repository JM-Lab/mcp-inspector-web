/*
 * The answer box under Run. It shows the content parts (text, images, links), or the raw JSON with the JSON toggle.
 *   output(ui) → { el, show({ result | error, ms, note, reveal }), busy(), progress(update) }
 *     note   said before the time, for an answer that did not just arrive (one from history)
 */
import { h, linkify, iconButton } from './dom.js'
import { partsOf } from './lib.js'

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

function renderParts(box, result) {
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
    else if (text != null) {
      const pre = h('pre')
      const shown = pretty(text)
      linkify(pre, shown)
      box.append(pre)
    } else box.append(h('pre', { text: JSON.stringify(part, null, 2) }))
  }
  if (result && result.structuredContent && !parts.length) box.append(h('pre', { text: JSON.stringify(result.structuredContent, null, 2) }))
}

export function output(ui) {
  const body = h('div', { class: 'mcpi-res', tabindex: '0' })
  const note = h('span')
  const toggle = iconButton('braces', 'JSON', { class: 'mcpi-json', 'aria-pressed': 'false' }, { compact: true })
  const el = h('div', { class: 'mcpi-out', hidden: true }, h('div', { class: 'mcpi-out-bar' }, note, toggle), body)
  let current = null
  const paint = () => {
    const json = toggle.getAttribute('aria-pressed') === 'true'
    if (current.error) body.replaceChildren(h('pre', { text: json && current.rpc ? JSON.stringify(current.rpc, null, 2) : current.error }))
    else if (json) body.replaceChildren(h('pre', { text: JSON.stringify(current.result, null, 2) }))
    else renderParts(body, current.result)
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

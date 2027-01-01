/*
 * A quiet line where words that came from a server hold characters nobody sees: how many, and in which field. Pressed, it shows those
 * words with each one marked. What counts is decided in invisible.js.
 *   invisibleNote(ui) → { el, show(fields) }
 *     fields: [[the field's name, its text], …]. Nothing to say hides el, and the same fields again leave it as it is, open or not.
 *     With their names in another language it is written anew, and stays open or not.
 *   itemFields(ui, item) → the fields of a tool, a prompt, a resource or a resource template
 */
import { fold, h } from './dom.js'
import { fillWords } from './lib.js'
import { invisibleIn, markedText, schemaTexts } from './invisible.js'

/* A server can put them in every field of a schema with thousands. The fields that hide words come first, so the others do not push them out. */
const MAX_NAMED = 3
const MAX_SHOWN = 20
const lettersHidden = ({ parts }) => parts.reduce((sum, { hidden, times }) => sum + (hidden ? times : 0), 0)

export function itemFields(ui, item) {
  const labels = new Map()
  const labelOf = (name) => labels.get(name) || labels.set(name, name ? fillWords(ui.unseenArgument, { v: markedText(name) }) : ui.unseenSchema).get(name)
  const argument = (name, text) => [labelOf(name), text]
  return [
    [ui.unseenName, item.name],
    ['URI', item.uri || item.uriTemplate],
    [ui.unseenTitle, item.title],
    [ui.unseenTitle, item.annotations && item.annotations.title],
    [ui.unseenDescription, item.description],
    ...schemaTexts(item.inputSchema).map(([name, text]) => argument(name, text)),
    /* What a tool says its answer is like is read by a model as its arguments are. */
    ...schemaTexts(item.outputSchema).map(([, text]) => [ui.unseenOutput, text]),
    ...(Array.isArray(item.arguments) ? item.arguments : []).flatMap(({ name, title, description }) =>
      [name, title, description].map((text) => argument(name, text)),
    ),
  ]
}

export function invisibleNote(ui) {
  const { el, body, setWords, open } = fold('', { cls: 'mcpi-unseen is-warn' })
  el.hidden = true
  body.className = 'mcpi-unseen-body'
  let shown = []

  const mark = (part) =>
    h('mark', {
      text:
        '[' +
        (part.hidden === undefined ? part.code : fillWords(ui.unseenWords, { v: part.hidden })) +
        (part.times > 1 && part.code ? ' x' + part.times : '') +
        ']',
    })
  const field = ([name, { parts, more }]) =>
    h(
      'div',
      null,
      h('b', { text: name }),
      h(
        'pre',
        null,
        parts.map((part) => (typeof part === 'string' ? part : mark(part))),
        more ? ' ' + fillWords(ui.unseenMore, { n: more }) : null,
      ),
    )

  function show(fields) {
    if (fields.length === shown.length && fields.every(([name, text], index) => name === shown[index][0] && text === shown[index][1])) return
    const isSameText = fields.length === shown.length && fields.every(([, text], index) => text === shown[index][1])
    shown = fields
    /* By name and text: a title often comes twice, and counts once. */
    const byText = new Map()
    for (const [name, text] of fields) {
      const invisible = invisibleIn(text)
      if (invisible) byText.set(JSON.stringify([name, text]), [name, invisible])
    }
    const found = [...byText.values()].sort(([, one], [, other]) => lettersHidden(other) - lettersHidden(one))
    el.hidden = !found.length
    if (!isSameText) open(false, { anew: true })
    if (!found.length) return body.replaceChildren()
    const names = [...new Set(found.map(([name]) => name))]
    const first = names.slice(0, MAX_NAMED).join(', ')
    const list = names.length > MAX_NAMED ? fillWords(ui.unseenList, { list: first, n: names.length - MAX_NAMED }) : first
    setWords(fillWords(ui.unseen, { n: found.reduce((sum, [, { count }]) => sum + count, 0), list }))
    const left = found.slice(MAX_SHOWN).reduce((sum, [, { count }]) => sum + count, 0)
    body.replaceChildren(
      h('p', { class: 'mcpi-hint is-shown', text: ui.unseenNote }),
      ...found.slice(0, MAX_SHOWN).map(field),
      ...(left ? [h('p', { class: 'mcpi-hint is-shown', text: fillWords(ui.unseenMore, { n: left }) })] : []),
    )
  }

  return { el, show }
}

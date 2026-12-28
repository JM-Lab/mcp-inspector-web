/*
 * The address a person writes by hand for a resource template that has other parts than plain ones: notes://{api_key}/{+path}{?limit}
 *   typedParts(template, address) → { api_key: ['sk%2F1', 'sk/1'], path: [...] }
 *     what can be the text in the place of each part, as it was typed and with its %2F read. What is in a query ({?limit}) stands beside its
 *     name in the address and is left out, and so is a part that was left as the template has it.
 * Read by the text between the parts, with no pattern made of what the server sent. An address that does not start as the template does has
 * no places to tell apart: all of it counts for each part.
 */
import { decoded } from './trace.js'

/* Of a template with more parts than anybody writes, the first ones are read. */
const MOST_PARTS = 50

export function typedParts(template, address) {
  /* Parts with nothing between them ({user}{api_key}) are one place. */
  const [start, ...pieces] = template.replace(/\}\{(?![#./;?&])/g, ',').split(/\{([^{}]*)\}/, 1 + 2 * MOST_PARTS)
  const places = []
  for (let index = 0; index < pieces.length; index += 2) {
    const [names, after, next = ''] = pieces.slice(index, index + 3)
    /* With no text after it, a part ends where the next one starts: with its own sign ({?limit}). */
    places.push({ names, after, mark: after || next.charAt(0), isPlain: !/(^|,)[+#/?&]/.test(names) })
  }
  const readings = address.startsWith(start) ? readPlaces(places, address, start.length) : places.map(() => [address])

  /* A part can have any name, constructor and __proto__ too, which an object would take for its own. */
  const parts = new Map()
  for (const [index, { names }] of places.entries()) {
    if (/^[?&]/.test(names)) continue
    /* Left as the template has it from the { on, and without the sign some parts begin with (/sk-1, ;api_key=sk-1). */
    const texts = readings[index].map((reading) => reading.split('{')[0].replace(/^(;[^=]*=|[#./;])/, '')).filter(Boolean)
    const typed = texts.flatMap((text) => [text, decoded(text)])
    if (!typed.length) continue
    for (const part of names.split(',').slice(0, MOST_PARTS)) {
      const name = part.replace(/^[+#./;]/, '').replace(/(\*|:\d+)$/, '')
      parts.set(name, [...new Set([...(parts.get(name) || []), ...typed])])
    }
  }
  return Object.fromEntries(parts)
}

/*
 * The text between the parts can be in a part too, a / most of all. So the places are read twice: each part to the first place where it can
 * end, and from the last place where it can begin. A plain part ({api_key}, not {+api_key}) has no / in it, which mostly leaves one of the
 * two. When it does not, nobody can say where a part ends, and it is read both ways and from its first begin to its last end.
 */
function readPlaces(places, address, start) {
  const first = []
  let from = start
  for (const { after, mark } of places) {
    const found = mark ? address.indexOf(mark, from) : -1
    const end = found < 0 ? address.length : found
    first.push([from, end])
    from = Math.min(address.length, end + after.length)
  }
  const last = []
  const { mark: ending = '' } = places.at(-1) || {}
  let end = address.endsWith(ending) ? address.length - ending.length : address.length
  for (let index = places.length - 1; index >= 0; index--) {
    const before = places[index - 1]
    const found = before && before.mark ? address.lastIndexOf(before.mark, end - before.mark.length) : -1
    const isFound = !!before && found >= first[index - 1][0]
    last[index] = [isFound ? found + before.after.length : first[index][0], Math.max(end, first[index][1])]
    if (isFound) end = found
  }
  const textAt = ([begin, stop]) => address.slice(begin, stop)
  const fits = (spans) => places.every(({ isPlain }, index) => !isPlain || !textAt(spans[index]).includes('/'))
  const [isFirst, isLast] = [fits(first), fits(last)]
  return places.map((_place, index) => {
    if (isFirst !== isLast) return [textAt((isFirst ? first : last)[index])]
    return [first[index], [first[index][0], last[index][1]], last[index]].map(textAt)
  })
}

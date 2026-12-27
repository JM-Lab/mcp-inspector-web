/*
 * How much an SVG picture draws, counted before it is drawn. A few lines can ask for their own shapes again and again (a <use> of a
 * group of <use>, a mask inside a mask, a marker at every corner of a long line): a picture of two kilobytes that draws a billion
 * shapes and holds up the page for as long as it is open.
 *   svgShapes(svg, most)       the shapes the picture draws, counted up to one past most (svg: its root element)
 *   svgIsTooMuch(base64)       whether a picture a server sent is one not to draw (in a browser: it reads the picture with DOMParser)
 * Counted on the safe side: what stands in a <defs> counts as drawn, and so does every reference, whether it is drawn or not.
 */
export const MOST_SHAPES = 50000

const REFERENCE = /url\(\s*['"]?#([^'")\s]+)/g
const MARKER_REFERENCE = /marker[a-z-]*\s*:\s*url\(\s*['"]?#([^'")\s]+)/g
const idsIn = (text, pattern) => [...String(text).matchAll(pattern)].map((match) => match[1])
/* The corners of a line, where a marker is drawn: half the numbers of its path or its points. */
const cornersOf = (element) => ((element.getAttribute('d') || element.getAttribute('points') || '').match(/[-+]?(\d+\.?\d*|\.\d+)/g) || []).length >> 1

export function svgShapes(svg, most = MOST_SHAPES) {
  const byId = new Map()
  for (const element of svg.querySelectorAll('[id]')) if (!byId.has(element.id)) byId.set(element.id, element)
  const sheets = [...svg.querySelectorAll('style')].map((style) => style.textContent).join('\n')
  /* What a style sheet names, any element may be drawn with. */
  const sheetMarkers = new Set(idsIn(sheets, MARKER_REFERENCE))
  const sheetOthers = idsIn(sheets, REFERENCE).filter((id) => !sheetMarkers.has(id))
  const counted = new Map()
  const open = new Set()
  const sum = (total, more) => Math.min(most + 1, total + more)
  const count = (element) => {
    if (counted.has(element)) return counted.get(element)
    /* A shape that asks for itself draws nothing. */
    if (open.has(element)) return 0
    open.add(element)
    let total = 1
    for (const child of element.children) total = sum(total, count(child))
    const corners = 1 + cornersOf(element)
    const drawn = (id, times) => {
      const target = byId.get(id)
      if (target) total = sum(total, times * count(target))
    }
    for (const { name, value } of element.attributes) {
      if (/^(xlink:)?href$/.test(name) && value.trim()[0] === '#') drawn(value.trim().slice(1), 1)
      const asMarker = /^marker/.test(name) ? idsIn(value, REFERENCE) : idsIn(value, MARKER_REFERENCE)
      for (const id of asMarker) drawn(id, corners)
      for (const id of idsIn(value, REFERENCE)) if (!asMarker.includes(id)) drawn(id, 1)
    }
    for (const id of sheetMarkers) drawn(id, corners)
    for (const id of sheetOthers) drawn(id, 1)
    open.delete(element)
    counted.set(element, total)
    return total
  }
  return count(svg)
}

/* A picture inside the picture is one more to count, and a name for a longer text (an entity) makes a short file a long one: neither is drawn. */
const holdsAnother = (svg) =>
  [...svg.querySelectorAll('image, feImage')].some((element) =>
    /^\s*data:[^,]*svg/i.test(element.getAttribute('href') || element.getAttribute('xlink:href') || ''),
  )

export function svgIsTooMuch(base64, most = MOST_SHAPES) {
  let text
  try {
    text = new TextDecoder().decode(Uint8Array.from(atob(String(base64).replace(/\s+/g, '')), (char) => char.charCodeAt(0)))
  } catch (error) {
    /* Not base64: the browser draws nothing of it either. */
    return false
  }
  if (/<!ENTITY/i.test(text)) return true
  try {
    const svg = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement
    if (!svg || svg.querySelector('parsererror')) return false
    return holdsAnother(svg) || svgShapes(svg, most) > most
  } catch (error) {
    /* Nested too deep to count. */
    return true
  }
}

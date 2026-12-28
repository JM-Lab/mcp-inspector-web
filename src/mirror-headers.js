/*
 * Headers that say again what a tool is given (Mcp-Param-City: Seoul). A server of revision 2026-07-28 asks for one with x-mcp-header in the
 * tool's schema, and refuses a call where the header is missing or says something else. The SDK sends them, but not from a browser.
 *   headersFor(schema, args) → { 'Mcp-Param-City': 'Seoul' }   the headers of one call. A value that is left out, null or a list has none
 *   headerText(text)                                           a text as a header can hold it: in base64 when it is not plain
 *   textOfHeader(value)                                        what such a header says: the text again, also of one the SDK wrote
 *   isMirrored(name)                                           whether a header is one of these
 *   listed(names)                                              their names in a line, the first few
 * A tool whose x-mcp-header is wrong, or stands where it may not (in the items of a list, say), is not in the list the SDK gives.
 */
const PREFIX = 'Mcp-Param-'
/* What the name of a header can be made of. */
const TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/
const TYPES = ['string', 'integer', 'boolean']
/* A schema can ask for any number of them, of any length. */
const MOST_LISTED = 8
const LONGEST_NAME = 100

const isObject = (value) => !!value && typeof value === 'object'

export const isMirrored = (name) => name.toLowerCase().startsWith(PREFIX.toLowerCase())

export const listed = (names) =>
  names
    .slice(0, MOST_LISTED)
    .map((name) => name.slice(0, LONGEST_NAME))
    .join(', ') + (names.length > MOST_LISTED ? ', …' : '')

export function headerText(text) {
  /* A space at either end would be cut off on the way, and a text that looks like the base64 form would be read as one. */
  if (/^[\t\x20-\x7e]+$/.test(text) && text === text.trim() && !(text.startsWith('=?base64?') && text.endsWith('?='))) return text
  let bytes = ''
  for (const byte of new TextEncoder().encode(text)) bytes += String.fromCharCode(byte)
  return '=?base64?' + btoa(bytes) + '?='
}
export function textOfHeader(value) {
  const [, base64] = /^=\?base64\?(.*)\?=$/.exec(value) || []
  if (!base64) return value
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(base64), (byte) => byte.charCodeAt(0)))
  } catch (_) {
    return value
  }
}

const nameFor = (property) => {
  const name = isObject(property) && property['x-mcp-header']
  return typeof name === 'string' && TOKEN.test(name) && TYPES.includes(property.type) ? PREFIX + name : ''
}
/* A whole number beyond what JavaScript holds exactly would not be the one the message has. */
const isPlain = (value) =>
  typeof value === 'string' || typeof value === 'boolean' || (Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value)))

export function headersFor(schema, args) {
  const headers = {}
  const inside = [[schema, args]]
  for (const [one, given] of inside) {
    if (!isObject(given) || !isObject(one) || !isObject(one.properties)) continue
    for (const [name, value] of Object.entries(given)) {
      if (!Object.hasOwn(one.properties, name)) continue
      const property = one.properties[name]
      const header = nameFor(property)
      if (header && isPlain(value)) headers[header] = headerText(String(value))
      inside.push([property, value])
    }
  }
  return headers
}

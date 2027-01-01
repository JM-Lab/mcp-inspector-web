/*
 * Whether a tool's structured content fits the output schema the tool gives. conn.js calls a tool without the SDK looking at that schema, which
 * would throw the answer away with the mismatch: so the answer is on the page, and one line over it says what is wrong.
 *   checkOutput(tool, result, { limit }) → null when it fits, or when there is nothing to check (no schema, an answer that is an error), or
 *     { at, why }             the first thing that does not fit: where, as a JSON pointer, and the checker's reason in English
 *     { missing: true }       no structured content came
 *     { unchecked: reason }   the schema cannot be read or followed. '' for one that takes too long
 *   outputCheck(tool, result, ui) → the line, or null
 * The schema and the answer are the server's, so the work has a limit: a time for the whole (limit, in ms), and what no clock could stop in
 * the middle (a pattern, comparing each item of a list with each) is tried only where it is quick. Where it is not, the answer goes unchecked.
 */
import './no-eval-probe.js'
import { CfWorkerJsonSchemaValidator } from '@modelcontextprotocol/client/validators/cf-worker'
import { said } from './dom.js'
import { fillWords } from './lib.js'

const TIME_LIMIT = 500
const MOST_TEXT = 200
/* The first mismatch stands at the start of what the checker says. */
const MOST_READ = 20000
/* In these a schema has values, not schemas. */
const DATA = ['const', 'enum', 'default', 'examples']
/* And in these a schema under each of its own names. */
const MAPS = ['properties', 'patternProperties', 'dependentSchemas', 'dependencies', '$defs', 'definitions']

class TooSlow extends Error {}

const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value)

/* How much of an answer is tried with a pattern or uniqueItems, and what that may take: about a tenth of a second. */
const LONGEST = 200
const MOST_STEPS = 1e7
/* Items that are lists or objects are compared by all that is in them, so that much in the whole answer. */
const LARGEST_COMPARED = 300000
/* The checker looks at these itself, so a pattern beside one says little more (zod writes both for an email address). */
const KNOWN_FORMATS = /^(email|uri|hostname|uuid|date|time|date-time|duration|ipv4|ipv6)$/

/* A group that repeats, or a part that refers back to one, can take for ever on a short text. All else multiplies: a repeat, a choice, the start. */
function isQuick(pattern, most = MOST_STEPS) {
  if (/\)[*+{]|\\[1-9k]/.test(pattern)) return false
  const signs = pattern.replace(/\\[^]|\(\?|\{\d+\}/g, '')
  const count = (sign) => signs.split(sign).length - 1
  const starts = /^\^[^|]*$/.test(signs) ? 0 : 1
  return LONGEST ** (count(/[*+{]/) + starts) * 2 ** count(/[?|]/) <= most
}

/* A schema that ends the check where it is read. */
const tooSlow = () =>
  Object.defineProperty({}, '$recursiveAnchor', {
    get() {
      throw new TooSlow()
    },
  })

/* What has to hold before the checker comes to a part of this schema that could take long. */
function guardsOf({ pattern, uniqueItems, patternProperties }, isLarge) {
  const guards = []
  if (typeof pattern === 'string') guards.push({ maxLength: isQuick(pattern) ? LONGEST : 0 })
  if (uniqueItems === true) guards.push({ maxItems: isLarge ? 1 : LONGEST })
  if (isObject(patternProperties)) {
    /* Each name is tried with each pattern. How many there are comes first: looking at the length of each takes long itself. */
    const patterns = Object.keys(patternProperties)
    const most = MOST_STEPS / LONGEST / patterns.length
    guards.push({ maxProperties: patterns.every((one) => isQuick(one, most)) ? LONGEST : 0 }, { propertyNames: { maxLength: LONGEST } })
  }
  return guards.map((guard) => ({ if: guard, else: tooSlow() }))
}

/* A copy of the schema to check with: the tool's own stays as it is. Every schema in it calls tick() as the checker reads it. */
function checkable(schema, tick, isLarge) {
  const copied = (value) => {
    if (Array.isArray(value)) return value.map(copied)
    if (!isObject(value)) return value
    tick()
    const given = { ...value }
    if (KNOWN_FORMATS.test(given.format)) delete given.pattern
    /* No format of JSON Schema, and the checker's own pattern for it can take for ever. */
    if (given.format === 'url') delete given.format
    const copy = Object.fromEntries(
      Object.entries(given).map(([key, inner]) => {
        if (DATA.includes(key)) return [key, inner]
        if (MAPS.includes(key) && isObject(inner)) return [key, Object.fromEntries(Object.entries(inner).map(([name, one]) => [name, copied(one)]))]
        return [key, copied(inner)]
      }),
    )
    const guards = guardsOf(given, isLarge)
    if (guards.length) copy.allOf = [...guards, ...(Array.isArray(copy.allOf) ? copy.allOf : [])]
    return Object.defineProperty(copy, '$recursiveAnchor', {
      get: () => {
        tick()
        return value.$recursiveAnchor
      },
    })
  }
  return copied(schema)
}

/* false in the place of a schema, for a name or an item the schema has no room for. */
const NO_ROOM = 'False boolean schema.'
/* Only says that something inside does not fit, which the next one says better. */
const isAround = (why) =>
  /^(?:A subschema |Items |Property |Instance has |Instance does not match (?:every |"then" |"else" ))/.test(why) && /(?:schema|errors)\.$/.test(why)

const readable = (path) => {
  try {
    return decodeURI(path)
  } catch (_) {
    return path
  }
}
const clipped = (text) => (text.length > MOST_TEXT ? text.slice(0, MOST_TEXT) + '…' : text)

/* The first of "#: reason; #/a/b: reason" that says what is wrong. */
function firstOf(words) {
  const all = words
    .slice(0, MOST_READ)
    .split(/; (?=#)/)
    .map((line) => {
      const end = line.indexOf(': ')
      return { at: clipped(readable(line.slice(1, end)) || '/'), why: clipped(line.slice(end + 2)) }
    })
  const found = all.findIndex(({ why }) => !isAround(why))
  if (found > 0 && all[found].why === NO_ROOM) return all[found - 1]
  return all[Math.max(found, 0)]
}

/* The first sentence: the rest is for who calls the checker. */
const reasonOf = (error) => clipped(String((error && error.message) || error).split(/\.\s/)[0])

export function checkOutput(tool, result, { limit = TIME_LIMIT } = {}) {
  if (!tool.outputSchema || !result || result.isError) return null
  const { structuredContent } = result
  if (structuredContent === undefined) return { missing: true }
  const end = performance.now() + limit
  const tick = () => {
    if (performance.now() > end) throw new TooSlow()
  }
  try {
    const isLarge = JSON.stringify(structuredContent).length > LARGEST_COMPARED
    const schema = checkable(tool.outputSchema, tick, isLarge)
    const { valid, errorMessage } = new CfWorkerJsonSchemaValidator({ shortcircuit: true }).getValidator(schema)(structuredContent)
    return valid ? null : firstOf(errorMessage)
  } catch (error) {
    return { unchecked: error instanceof TooSlow ? '' : reasonOf(error) }
  }
}

export function outputCheck(tool, result, ui) {
  const found = checkOutput(tool, result)
  if (!found) return null
  const { at, why, missing, unchecked } = found
  if (missing) return said(() => ui.outMissing, { warn: true })
  if (unchecked !== undefined) return said(() => [ui.outUnchecked, unchecked].filter(Boolean).join(' '))
  return said(() => fillWords(ui.outBad, { at, v: why }), { warn: true })
}

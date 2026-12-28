/*
 * What a server lists that is not as the MCP specification has it. The SDK refuses a whole list for one such item, and the connection with it,
 * so the item is taken out before the SDK reads the list. Debug keeps the answer as it came.
 *   sift(conn, request, answer)       the answer to a request for a list, without those items, which conn.leftOut remembers, and without a
 *                                     nextCursor of null, which some servers end a list with
 *   leftOutLogger(conn)               the logger for the SDK, which drops a tool with a wrong x-mcp-header itself (2026-07-28) and says so there
 *   leftOutOf(conn)                   { tools, prompts, resources }: null, or { count, first: { name, at, why } }. why is '' for what is missing
 */
import './no-eval-probe.js'
import { specTypeSchemas } from '@modelcontextprotocol/client'

const LISTS = {
  'tools/list': ['tools', 'Tool'],
  'prompts/list': ['prompts', 'Prompt'],
  'resources/list': ['resources', 'Resource'],
  'resources/templates/list': ['resourceTemplates', 'ResourceTemplate'],
}
const LONGEST = 80
const LONGEST_WHY = 200

const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value)
const clip = (text, most) => (text.length > most ? text.slice(0, most) + '…' : text)

/* The first thing that is wrong: { path, message, isMissing }, or null. */
function faultOf(type, item) {
  const { issues } = specTypeSchemas[type]['~standard'].validate(item)
  if (!issues) return null
  const { path = [], message } = issues[0]
  let value = item
  for (const key of path) value = isObject(value) || Array.isArray(value) ? value[key] : undefined
  return { path, message, isMissing: value === undefined }
}

/*
 * The SDK's schemas for a tool differ by revision, and only one of the two is given out. 2026-07-28 leaves a tool's schemas open beyond
 * their type; before it, an output schema has to have the form of an input schema.
 */
function toolFault(tool, era) {
  if (!isObject(tool)) return faultOf('Tool', tool)
  const { inputSchema, outputSchema } = tool
  if (era === 'modern') {
    const open = (schema, type) => (isObject(schema) ? { type } : schema)
    const isNamed = (schema) => !isObject(schema) || schema.$schema === undefined || typeof schema.$schema === 'string'
    const wrong = isNamed(inputSchema) ? (isNamed(outputSchema) ? '' : 'outputSchema') : 'inputSchema'
    if (wrong) return { path: [wrong, '$schema'], message: 'expected string', isMissing: false }
    return faultOf('Tool', {
      ...tool,
      execution: undefined,
      inputSchema: open(inputSchema, inputSchema && inputSchema.type),
      outputSchema: open(outputSchema, 'object'),
    })
  }
  const fault = faultOf('Tool', { ...tool, outputSchema: undefined })
  if (fault || outputSchema === undefined) return fault
  const inOutput = faultOf('Tool', { name: 'x', inputSchema: outputSchema })
  return inOutput && { ...inOutput, path: ['outputSchema', ...inOutput.path.slice(1)] }
}

const said = (item, { path, message, isMissing }) => {
  const name = isObject(item) && [item.name, item.uri, item.uriTemplate].find((text) => typeof text === 'string' && text)
  return {
    name: clip(name || '', LONGEST),
    at: clip(path.join('.'), LONGEST),
    why: isMissing ? '' : clip(message.replace(/^Invalid input: /, ''), LONGEST_WHY),
  }
}

/* By page, so that a list read twice at once is not counted twice. */
const pagesOf = (conn, key) => conn.leftOut.get(key) || conn.leftOut.set(key, new Map()).get(key)

function withoutNullCursor(answer) {
  const { nextCursor, ...result } = answer.result
  return nextCursor === null ? { ...answer, result } : answer
}

export function sift(conn, { method, params }, given) {
  const [key, type] = LISTS[method] || []
  const items = key && isObject(given.result) && given.result[key]
  if (!Array.isArray(items)) return given
  const answer = withoutNullCursor(given)
  const cursor = params && params.cursor
  if (cursor === undefined) conn.leftOut.delete(key)
  let first = null
  const good = items.filter((item) => {
    const fault = type === 'Tool' ? toolFault(item, conn.era) : faultOf(type, item)
    if (fault && !first) first = said(item, fault)
    return !fault
  })
  if (!first) return answer
  pagesOf(conn, key).set('page ' + cursor, { count: items.length - good.length, first })
  return { ...answer, result: { ...answer.result, [key]: good } }
}

export const leftOutLogger = (conn) => ({
  debug: (...args) => console.debug(...args),
  warn(text, ...more) {
    const [, name, why] = /^\[mcp-sdk\] excluding tool '([^]*)' from tools\/list: invalid x-mcp-header declaration . ([^]*)$/.exec(text) || []
    if (why) pagesOf(conn, 'tools').set('header ' + name, { count: 1, first: { name: clip(name, LONGEST), at: 'x-mcp-header', why: clip(why, LONGEST_WHY) } })
    else console.warn(text, ...more)
  },
})

export function leftOutOf(conn) {
  const sum = (...keys) => {
    const pages = keys.flatMap((key) => [...(conn.leftOut.get(key) || new Map()).values()])
    return pages.length ? { count: pages.reduce((total, { count }) => total + count, 0), first: pages[0].first } : null
  }
  return { tools: sum('tools'), prompts: sum('prompts'), resources: sum('resources', 'resourceTemplates') }
}

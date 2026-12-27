/*
 * A server written by hand that lists whatever a test puts in lists, as a route for startMcpServer (the official server SDK lists only what is
 * as the specification has it):
 *   listingServer() → { route, lists, instead }
 *     lists     { tools, prompts, resources, resourceTemplates }: each an array of anything, or of pages when it is an array of arrays
 *     instead   what answers in place of that, by the method of the message or GET: { 'prompts/list': (res, id, req, params) => ... }.
 *               refuse(code, message) is one that answers with an error. With one for completion/complete the server says it has completions
 *   /listing          2025-11-25
 *   /listing-modern   2026-07-28
 * A tool that is called answers with its name.
 */
import type http from 'node:http'
import type { Route } from './mcp-server.ts'

type Answer = (res: http.ServerResponse, id: number, req: http.IncomingMessage, params: Record<string, unknown>) => void
export const refuse =
  (code: number, message: string): Answer =>
  (res, id) =>
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }))

const KEYS: Record<string, string> = {
  'tools/list': 'tools',
  'prompts/list': 'prompts',
  'resources/list': 'resources',
  'resources/templates/list': 'resourceTemplates',
}

export function listingServer() {
  const lists: Record<string, unknown[]> = { tools: [], prompts: [], resources: [], resourceTemplates: [] }
  const instead: Record<string, Answer | undefined> = {}
  const route: Route = async (req, res, { pathname }) => {
    if (pathname !== '/listing' && pathname !== '/listing-modern') return false
    const isModern = pathname === '/listing-modern'
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const send = (status: number, body = '') => {
      res.writeHead(status, body ? { 'content-type': 'application/json' } : {})
      res.end(body)
      return true
    }
    const { id, method, params } = req.method === 'POST' ? JSON.parse(Buffer.concat(chunks).toString()) : { id: 0, method: req.method }
    const answerInstead = instead[method]
    if (answerInstead) {
      answerInstead(res, id, req, params)
      return true
    }
    if (req.method !== 'POST') return send(405)
    if (id == null) return send(202)
    const capabilities = { tools: {}, prompts: {}, resources: { subscribe: true }, ...(instead['completion/complete'] ? { completions: {} } : {}) }
    const server = { capabilities, serverInfo: { name: 'listing', version: '1' } }
    const listed = lists[KEYS[method]]
    const isPaged = listed?.length && listed.every(Array.isArray)
    const at = Number(params?.cursor || 0)
    const results: Record<string, object | undefined> = {
      initialize: isModern ? undefined : { ...server, protocolVersion: '2025-11-25' },
      'server/discover': isModern ? { ...server, supportedVersions: ['2026-07-28'] } : undefined,
      [Object.hasOwn(KEYS, method) ? method : '']: {
        [KEYS[method]]: isPaged ? listed[at] : listed,
        ...(isPaged && at + 1 < listed.length ? { nextCursor: String(at + 1) } : {}),
      },
      'tools/call': { content: [{ type: 'text', text: 'it is ' + params?.name }] },
    }
    const result = results[method]
    const complete = isModern ? { resultType: 'complete', ttlMs: 0, cacheScope: 'private' } : {}
    const answer = result ? { result: { ...complete, ...result } } : { error: { code: -32601, message: 'Method not found' } }
    return send(200, JSON.stringify({ jsonrpc: '2.0', id, ...answer }))
  }
  return { route, lists, instead }
}

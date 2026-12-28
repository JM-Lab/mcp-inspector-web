/*
 * Servers for the tests of a connection (conn.test.ts, browser-conn.test.ts), as fixtures and a route for startMcpServer:
 * some answer in a way they should not, some say back what they were sent.
 *   oddServers() → { fixtures, route, seen, reads }
 *   seen    every request that reached the server: its path, method and headers
 *   reads   how many times test://reading was read, on /reading-mcp
 *
 *   /probe-403-mcp, /probe-500-mcp, /probe-html-mcp, /probe-empty-mcp, /probe-broken-mcp, /probe-json-mcp
 *                    the 2025 way, but server/discover gets that answer (a status, a web page, nothing, JSON cut short, JSON that is no reply)
 *   /all-403-mcp, /all-500-mcp   that status for everything
 *   /init-403-mcp    404 to server/discover and 403 to initialize
 *   /no-cors-mcp     500, with none of the CORS headers a browser needs
 *   /silent-mcp      never answers
 *   /listless-mcp    the 2025 way, but tools/list is never answered
 *   /paged-mcp       the 2025 way, with three tools in three pages, each answered 300 ms late
 *   /mute-mcp        the 2025 way, but notifications/initialized is never answered
 *   /told-mcp, /told-modern-mcp   what_came answers with what the client declared it can do (the 2025 way with a session, 2026-07-28)
 *   /reading-mcp     2026-07-28, with a resource that says how many times it was read and may be kept for a minute (ttlMs)
 */
import http from 'node:http'
import type { McpServer } from '@modelcontextprotocol/server'
import type { McpFixture, Route } from './mcp-server.ts'

export type SeenRequest = { path: string; method: string; headers: http.IncomingHttpHeaders }

const PROBE_ANSWERS: Record<string, [status: number, type: string | null, body: string]> = {
  403: [403, 'text/plain', 'Forbidden'],
  500: [500, 'text/plain', 'Internal Server Error'],
  html: [200, 'text/html', '<!doctype html><title>Welcome</title>'],
  empty: [200, null, ''],
  broken: [200, 'application/json', '{"jsonrpc":"2.0","id":'],
  json: [200, 'application/json', '{"status":"ok"}'],
}

export function oddServers() {
  const seen: SeenRequest[] = []
  const reads = { count: 0 }
  const answer = (res: http.ServerResponse, [status, type, body]: [number, string | null, string]) => {
    res.writeHead(status, type ? { 'content-type': type } : {})
    res.end(body)
    return true
  }
  const tellWhatCame = (mcpServer: McpServer) =>
    void mcpServer.registerTool('what_came', { description: 'what the client said it can do' }, async () => ({
      content: [{ type: 'text', text: JSON.stringify({ can: mcpServer.server.getClientCapabilities() }) }],
    }))
  const fixtures: Record<string, McpFixture> = {
    '/told-mcp': { add: tellWhatCame },
    '/told-modern-mcp': { way: 'modern', add: tellWhatCame },
    '/reading-mcp': {
      way: 'modern',
      add: (mcpServer: McpServer) =>
        void mcpServer.registerResource('reading', 'test://reading', { description: 'counts its reads' }, async (uri) => ({
          contents: [{ uri: uri.href, text: 'read ' + ++reads.count }],
          ttlMs: 60000,
          cacheScope: 'private',
        })),
    },
    '/listless-mcp': { add: ({ server }) => server.setRequestHandler('tools/list', () => new Promise<never>(() => {})) },
    '/paged-mcp': {
      add: ({ server }) =>
        server.setRequestHandler('tools/list', async ({ params }) => {
          const page = Number(params?.cursor || 1)
          await new Promise((resolve) => setTimeout(resolve, 300))
          return { tools: [{ name: 'tool_' + page, inputSchema: { type: 'object' } }], ...(page < 3 ? { nextCursor: String(page + 1) } : {}) }
        }),
    },
  }
  const route: Route = async (req, res, url) => {
    const path = url.pathname
    seen.push({ path, method: req.method!, headers: req.headers })
    const probe = /^\/probe-(\w+)-mcp$/.exec(path)
    if (probe) return req.headers['mcp-method'] === 'server/discover' && answer(res, PROBE_ANSWERS[probe[1]])
    const always = /^\/all-(\w+)-mcp$/.exec(path)
    if (always) return answer(res, PROBE_ANSWERS[always[1]])
    if (path === '/init-403-mcp') return answer(res, req.headers['mcp-method'] ? [404, 'text/plain', 'Not Found'] : PROBE_ANSWERS[403])
    if (path === '/no-cors-mcp') {
      for (const header of res.getHeaderNames()) res.removeHeader(header)
      return answer(res, PROBE_ANSWERS[500])
    }
    if (path === '/silent-mcp') return true
    if (path === '/mute-mcp') {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(chunk as Buffer)
      const message = JSON.parse(Buffer.concat(chunks).toString() || '{}')
      if (message.method === 'notifications/initialized') return true
      if (message.method !== 'initialize') return answer(res, [404, 'text/plain', 'Not Found'])
      const result = { protocolVersion: message.params.protocolVersion, capabilities: {}, serverInfo: { name: 'mute', version: '1' } }
      return answer(res, [200, 'application/json', JSON.stringify({ jsonrpc: '2.0', id: message.id, result })])
    }
    return false
  }
  return { fixtures, route, seen, reads }
}

/*
 * Servers with a tool that wants values in headers too (x-mcp-header), as fixtures and a route for startMcpServer:
 *   mirrorServer() → { fixtures, route, calls, earlier, methods }
 *     calls     the headers of every tools/call that reached a server of 2026-07-28
 *     earlier   the headers of every request to /mirror-2025-mcp, where none says its method
 *     methods   the HTTP method of every request to /narrow-mcp, preflights too
 *   /mirror-mcp         2026-07-28. forecast { city, days, place: { region }, api_key } wants each in a header, plain { city } wants none
 *   /mirror-2025-mcp    the same tools, the 2025 way
 *   /narrow-mcp         as /mirror-mcp, but its CORS headers name no Mcp-Param- header. It needs a server started without cors
 * The server refuses a call whose header is not there or says something else than the message (-32020), as the specification has it.
 */
import type http from 'node:http'
import { fromJsonSchema, type McpServer } from '@modelcontextprotocol/server'
import type { McpFixture, Route } from './mcp-server.ts'

const takesAnything = { getValidator: () => (input: unknown) => ({ valid: true as const, data: input, errorMessage: undefined }) }
const wanted = (type: string, header: string) => ({ type, 'x-mcp-header': header })

const FORECAST = {
  type: 'object',
  properties: {
    city: wanted('string', 'City'),
    days: wanted('integer', 'Days'),
    place: { type: 'object', properties: { region: wanted('string', 'Region') } },
    api_key: wanted('string', 'Key'),
  },
  required: ['city'],
}
const PLAIN = { type: 'object', properties: { city: { type: 'string' } } }

export function mirrorServer() {
  const calls: http.IncomingHttpHeaders[] = []
  const earlier: http.IncomingHttpHeaders[] = []
  const methods: string[] = []
  const add = (mcpServer: McpServer) => {
    for (const [name, schema] of Object.entries({ forecast: FORECAST, plain: PLAIN }))
      mcpServer.registerTool(name, { description: 'says what it got', inputSchema: fromJsonSchema(schema, takesAnything as never) }, async (args: unknown) => ({
        content: [{ type: 'text', text: JSON.stringify(args) }],
      }))
  }
  const fixtures: Record<string, McpFixture> = {
    '/mirror-mcp': { way: 'modern', add },
    '/mirror-2025-mcp': { add },
    '/narrow-mcp': { way: 'modern', add },
  }
  const route: Route = (req, res, { pathname: path }) => {
    if (!Object.hasOwn(fixtures, path)) return false
    if (req.headers['mcp-method'] === 'tools/call') calls.push(req.headers)
    if (path === '/mirror-2025-mcp') earlier.push(req.headers)
    if (path !== '/narrow-mcp') return false
    methods.push(String(req.method) + (req.headers['mcp-method'] ? ' ' + String(req.headers['mcp-method']) : ''))
    res.setHeader('access-control-allow-origin', '*')
    res.setHeader('access-control-allow-methods', 'GET, POST, DELETE, OPTIONS')
    res.setHeader('access-control-allow-headers', 'content-type, mcp-protocol-version, mcp-method, mcp-name')
    if (req.method !== 'OPTIONS') return false
    res.writeHead(204)
    res.end()
    return true
  }
  return { fixtures, route, calls, earlier, methods }
}

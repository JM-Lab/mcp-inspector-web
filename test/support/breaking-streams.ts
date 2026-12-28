/*
 * Streams that a test breaks off, as fixtures and a route for startMcpServer:
 *   breakingStreams() → { fixtures, route, streams, state, breakOff }
 *     streams       the open ones: the GET of a 2025 connection, and each subscriptions/listen of 2026-07-28
 *     breakOff()    breaks them all off
 *     state.isDown  true: a new one is answered with 503, as everything else still works
 *   /watch-mcp      2026-07-28, with subscriptions to resources. /rich-mcp of the MCP server is its like for 2025
 * URI is a resource both have.
 */
import type http from 'node:http'
import type { McpFixture, Route } from './mcp-server.ts'

export const URI = 'test://clock'

export function breakingStreams() {
  const streams = new Set<http.ServerResponse>()
  const state = { isDown: false }
  const fixtures: Record<string, McpFixture> = {
    '/watch-mcp': { way: 'modern', add: (mcpServer) => mcpServer.server.registerCapabilities({ resources: { subscribe: true, listChanged: true } }) },
  }
  const route: Route = (req, res) => {
    if (req.headers['mcp-method'] !== 'subscriptions/listen' && !(req.method === 'GET' && /event-stream/.test(req.headers.accept || ''))) return false
    if (state.isDown) {
      res.writeHead(503).end()
      return true
    }
    streams.add(res)
    res.on('close', () => {
      streams.delete(res)
      /* The MCP server lets go of a stream when its request closes, and that of a GET did long ago. It would refuse a second one (409). */
      req.emit('close')
    })
    /* Node keeps the headers back until something is written, and a stream may say nothing for long. */
    const writeHead = res.writeHead.bind(res) as (...args: unknown[]) => http.ServerResponse
    res.writeHead = ((...args: unknown[]) => {
      writeHead(...args).flushHeaders()
      return res
    }) as typeof res.writeHead
    return false
  }
  const breakOff = () => {
    for (const res of streams) res.destroy()
    streams.clear()
  }
  return { fixtures, route, streams, state, breakOff }
}

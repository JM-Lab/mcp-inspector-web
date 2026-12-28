/*
 * What a test file adds to the local MCP server for itself (fixtures and route in test/support/mcp-server.ts), so that a file
 * that leans on them has them checked here first: its tools, prompt and resource on a path of its own, the 2025 way and the
 * 2026-07-28 way, a capability, a change told to whoever listens, and an HTTP path.
 */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod/v4'
import { Conn } from '../src/conn.js'
import { startMcpServer } from './support/mcp-server.ts'
import type { McpFixture } from './support/mcp-server.ts'

const addNotes: McpFixture['add'] = (mcpServer, notify) => {
  mcpServer.server.registerCapabilities({ experimental: { notes: {} } })
  mcpServer.registerTool('note', { description: 'a tool of the test file', inputSchema: z.object({}) }, async () => {
    if (notify) notify.toolsChanged()
    return { content: [{ type: 'text', text: notify ? 'a server for this request' : 'a server for the session' }] }
  })
  mcpServer.registerPrompt('note_prompt', { description: 'a prompt of the test file' }, () => ({
    messages: [{ role: 'user', content: { type: 'text', text: 'write a note' } }],
  }))
  mcpServer.registerResource('note', 'test://note', { description: 'a resource of the test file' }, async (uri) => ({
    contents: [{ uri: uri.href, text: 'a note' }],
  }))
}

let base = ''
let stop = () => {}
before(async () => {
  const server = await startMcpServer({
    fixtures: { '/notes-mcp': { add: addNotes }, '/notes-modern-mcp': { add: addNotes, way: 'modern' }, '/notes-both-mcp': { add: addNotes, way: 'both' } },
    route: (req, res, url) => {
      if (url.pathname !== '/notes.txt') return false
      res.writeHead(200, { 'content-type': 'text/plain' })
      res.end('a note over HTTP, asked by ' + req.method)
      return true
    },
  })
  base = server.base
  stop = server.close
})
after(() => stop())

for (const [path, era, said] of [
  ['/notes-mcp', 'legacy', 'a server for the session'],
  ['/notes-modern-mcp', 'modern', 'a server for this request'],
  ['/notes-both-mcp', 'modern', 'a server for this request'],
]) {
  test('test server: a fixture serves its tool, prompt and resource on its own path, ahead of the ones every path has (' + path + ')', async () => {
    let changed = 0
    const conn = new Conn(
      { key: 'k', name: 'local', url: base + path },
      {
        onListsChanged: () => {
          changed++
        },
      },
    )
    const live = await conn.connect()
    assert.equal(conn.era, era)
    assert.deepEqual(
      live.tools.map((tool: { name: string }) => tool.name),
      ['note', 'echo', 'wipe', 'ask_name', 'slow', 'add_tool'],
    )
    assert.deepEqual(
      live.prompts.map((prompt: { name: string }) => prompt.name),
      ['note_prompt', 'greet'],
    )
    assert.deepEqual(
      live.resources.map((resource: { uri: string }) => resource.uri),
      ['test://note', 'test://clock'],
    )
    assert.deepEqual(live.info.capabilities.experimental, { notes: {} }, 'the capability it registered is announced')
    assert.equal((await conn.send('tools/call', { name: 'note', arguments: {} })).content[0].text, said)
    assert.equal((await conn.send('resources/read', { uri: 'test://note' })).contents[0].text, 'a note')
    assert.equal((await conn.send('prompts/get', { name: 'note_prompt', arguments: {} })).messages[0].content.text, 'write a note')
    /* Where a server is made for each request, the fixture is handed what tells the listeners of a change. */
    for (let attempt = 0; attempt < 40 && era === 'modern' && !changed; attempt++) await new Promise((resolve) => setTimeout(resolve, 25))
    assert.equal(changed, era === 'modern' ? 1 : 0)
    conn.close()
  })
}

test('test server: a path with no fixture has none of it', async () => {
  const conn = new Conn({ key: 'k', name: 'local', url: base + '/mcp' })
  const live = await conn.connect()
  assert.deepEqual(
    live.tools.map((tool: { name: string }) => tool.name),
    ['echo', 'wipe', 'ask_name', 'slow', 'add_tool'],
  )
  assert.equal(live.info.capabilities.experimental, undefined)
  conn.close()
})

test('test server: a route answers its own path, and leaves every other path to the server', async () => {
  const answer = await fetch(base + '/notes.txt')
  assert.equal(answer.status, 200)
  assert.equal(await answer.text(), 'a note over HTTP, asked by GET')
  const conn = new Conn({ key: 'k', name: 'local', url: base + '/mcp' })
  await conn.connect()
  assert.equal((await conn.send('tools/call', { name: 'echo', arguments: { text: 'still here' } })).content[0].text, 'still here')
  conn.close()
})

/*
 * Scenario: one public MCP server that opens with no auth, in the order a person uses it.
 * The target is Microsoft Learn MCP (com.microsoft/microsoft-learn-mcp in the official MCP Registry), which allows CORS with no auth.
 * Order: find it in the registry, make a card, connect, list tools, run a tool, ping, read the message log (Debug), disconnect.
 * Needs the network. When the registry or the server cannot be reached at all the test is skipped (someone else's outage
 * should not block a release). When it is reached and a step breaks, it fails. `MCPI_SCENARIO=0` turns it off.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registryCards, featuredFor, isNetError } from '../src/lib.js'
import { Conn } from '../src/conn.js'
import { readFileSync } from 'node:fs'

const TARGET = 'com.microsoft/microsoft-learn-mcp'
const REGISTRY = 'https://registry.modelcontextprotocol.io/v0.1/servers'
const off = process.env.MCPI_SCENARIO === '0'

test(
  'scenario: find a public server in the registry, connect, run a tool and read History',
  { skip: off && 'MCPI_SCENARIO=0', timeout: 60000 },
  async (context) => {
    let found
    try {
      found = await (await fetch(`${REGISTRY}?version=latest&limit=20&search=${encodeURIComponent(TARGET)}`, { signal: AbortSignal.timeout(15000) })).json()
    } catch (error) {
      context.skip('registry not reachable: ' + (error as Error).message)
      return
    }
    const card = registryCards(found.servers).find((candidate) => candidate.id === TARGET)
    assert.ok(card, 'target not in the registry: ' + TARGET)
    assert.match(card.url, /^https:\/\/learn\.microsoft\.com\//)

    /* The prepared 'No auth needed' list must have it under the same address. */
    const featured = JSON.parse(readFileSync(new URL('../demo/featured.json', import.meta.url), 'utf8'))
    assert.ok(
      featuredFor('open', featured).some((server: { url: string }) => server.url === card.url),
      'featured.json address differs from the registry',
    )

    const conn = new Conn({ key: card.url, name: card.name, url: card.url })
    let live
    try {
      live = await conn.connect()
    } catch (error) {
      if (isNetError(error)) {
        context.skip('target not reachable: ' + (error as Error).message)
        return
      }
      throw error
    }
    context.after(() => conn.close())
    assert.equal(conn.state, 'connected')
    assert.equal(conn.needAuth, false)
    assert.ok(live.info.serverInfo.name, 'server name')
    assert.ok(live.info.protocolVersion, 'protocol version')
    assert.ok(live.tools.length > 0, 'at least one tool')

    const tool = live.tools.find((candidate: { name: string }) => /search/.test(candidate.name)) || live.tools[0]
    const props = (tool.inputSchema && tool.inputSchema.properties) || {}
    const arg = 'query' in props ? 'query' : Object.keys(props)[0]
    const result = await conn.send('tools/call', { name: tool.name, arguments: arg ? { [arg]: 'Model Context Protocol' } : {} })
    assert.ok(!result.isError, 'the tool answers without error')
    assert.ok(Array.isArray(result.content) && result.content.length > 0, 'the answer has content')
    assert.equal(typeof conn.lastMs, 'number')

    await conn.send('ping')

    /* The Debug tab draws this message log: every request has its response.
       A modern server (2026-07-28) has neither initialize nor ping: server/discover opens the connection and answers the ping. */
    const methods = conn.log.filter((entry: { dir: string }) => entry.dir === 'out').map((entry: { method: string }) => entry.method)
    assert.ok(['modern', 'legacy'].includes(conn.era), 'protocol era: ' + conn.era)
    const expected = conn.era === 'modern' ? ['server/discover', 'tools/list', 'tools/call'] : ['initialize', 'tools/list', 'tools/call', 'ping']
    for (const method of expected) assert.ok(methods.includes(method), 'missing from the log: ' + method)
    if (conn.era === 'modern') assert.ok(methods.filter((method: string) => method === 'server/discover').length >= 2, 'ping is sent as server/discover')
    const call = conn.log.find((entry: { method: string }) => entry.method === 'tools/call')
    assert.ok(call.response && call.ms != null, 'tools/call keeps its response and timing')

    conn.close()
    assert.equal(conn.state, 'idle')
  },
)

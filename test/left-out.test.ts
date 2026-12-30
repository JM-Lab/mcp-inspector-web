/*
 * Items of a list that are not as the specification has them (src/left-out.js), against a server that lists anything
 * (test/support/listing-server.ts). What the page says about them is in browser-left-out.test.ts.
 */
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { Conn } from '../src/conn.js'
import { listingServer, refuse } from './support/listing-server.ts'
import { startMcpServer } from './support/mcp-server.ts'

const { route, lists, instead } = listingServer()
const input = { type: 'object' }
const PATHS = { legacy: '/listing', modern: '/listing-modern' }
let server: Awaited<ReturnType<typeof startMcpServer>>

before(async () => {
  server = await startMcpServer({ route })
})
after(() => server.close())
beforeEach(() => {
  Object.assign(lists, { tools: [], prompts: [], resources: [], resourceTemplates: [] })
  for (const method of Object.keys(instead)) delete instead[method]
})

type Lists = Awaited<ReturnType<Conn['lists']>>
const listed = async (era: 'legacy' | 'modern', more = {}) => {
  const conn = new Conn({ key: 'k', url: server.base + PATHS[era], ...more })
  try {
    return (await conn.connect()) as Lists
  } finally {
    conn.close()
  }
}
const names = (items: unknown[]) => items.map((item) => (item as { name: string }).name)

test('one bad item of three leaves the other two, in every list and in both revisions', async () => {
  lists.tools = [{ name: 'a', inputSchema: input }, { name: 'bad' }, { name: 'b', inputSchema: input }]
  lists.prompts = [{ name: 'p' }, { title: 'no name' }]
  lists.resources = [{ name: 'gone' }, { uri: 'test://r', name: 'r' }]
  lists.resourceTemplates = [
    { uriTemplate: 'test://{a}', name: 't' },
    { uriTemplate: 5, name: 'odd' },
  ]
  for (const era of ['legacy', 'modern'] as const) {
    const { tools, prompts, resources, templates, leftOut } = await listed(era)
    assert.deepEqual([names(tools), names(prompts), names(resources), names(templates)], [['a', 'b'], ['p'], ['r'], ['t']], era)
    assert.deepEqual(leftOut, {
      tools: { count: 1, first: { name: 'bad', at: 'inputSchema', why: '' } },
      prompts: { count: 1, first: { name: '', at: 'name', why: '' } },
      resources: { count: 2, first: { name: 'gone', at: 'uri', why: '' } },
    })
  }
})

test('nothing is left out of lists that are as they should be, and all of a list can be', async () => {
  lists.tools = [{ name: 'a', inputSchema: input }]
  assert.deepEqual((await listed('modern')).leftOut, { tools: null, prompts: null, resources: null })
  lists.tools = [null, 5, 'x', [], {}]
  for (const era of ['legacy', 'modern'] as const) {
    const { tools, leftOut } = await listed(era)
    assert.deepEqual([tools, leftOut.tools?.count, leftOut.tools?.first.name], [[], 5, ''], era)
  }
})

test('exactly those are left out that the SDK would refuse the list for', async () => {
  const tool = (more: object) => ({ name: 'x', inputSchema: input, ...more })
  const shapes: unknown[] = [
    tool({}),
    tool({ name: 5 }),
    tool({ inputSchema: null }),
    tool({ inputSchema: {} }),
    tool({ inputSchema: { type: 'string' } }),
    tool({ inputSchema: { type: 'object', required: 'a' } }),
    tool({ inputSchema: { type: 'object', properties: [] } }),
    tool({ inputSchema: { type: 'object', properties: { a: true } } }),
    tool({ inputSchema: { type: 'object', $schema: 5 } }),
    tool({ inputSchema: { type: 'object', description: 5 } }),
    tool({ outputSchema: null }),
    tool({ outputSchema: 'x' }),
    tool({ outputSchema: [] }),
    tool({ outputSchema: {} }),
    tool({ outputSchema: { type: 'array' } }),
    tool({ outputSchema: { type: 'object', required: 'a' } }),
    tool({ outputSchema: { type: 'object', properties: [] } }),
    tool({ outputSchema: { type: 'object', $schema: 5 } }),
    tool({ annotations: { readOnlyHint: 'yes' } }),
    tool({ title: 5 }),
    tool({ description: null }),
    tool({ icons: [{}] }),
    tool({ _meta: 'x' }),
    tool({ execution: { taskSupport: 'never' } }),
    tool({ made_up: 5 }),
  ]
  for (const era of ['legacy', 'modern'] as const) {
    lists.tools = []
    const client = new Client({ name: 't', version: '1' }, { versionNegotiation: { mode: era === 'modern' ? { pin: '2026-07-28' } : 'legacy' } })
    await client.connect(new StreamableHTTPClientTransport(new URL(server.base + PATHS[era])))
    const conn = new Conn({ key: 'k', url: server.base + PATHS[era] })
    await conn.connect()
    for (const shape of shapes) {
      lists.tools = [shape]
      const takes = await client.listTools(undefined, { cacheMode: 'refresh' }).then(
        () => true,
        () => false,
      )
      assert.equal((await conn.lists()).tools.length, takes ? 1 : 0, era + ': ' + JSON.stringify(shape))
    }
    await client.close()
    conn.close()
  }
})

test('a tool the SDK drops for its x-mcp-header (2026-07-28) is counted too, with its reason', async () => {
  const asks = (header: string) => ({ type: 'object', properties: { city: { type: 'string', 'x-mcp-header': header } } })
  lists.tools = [
    { name: 'spaced', inputSchema: asks('My City') },
    { name: 'fine', inputSchema: asks('City') },
  ]
  const { tools, leftOut } = await listed('modern')
  assert.deepEqual(names(tools), ['fine'])
  assert.equal(leftOut.tools?.count, 1)
  assert.equal(leftOut.tools?.first.name, 'spaced')
  assert.match(leftOut.tools?.first.why || '', /^city: x-mcp-header 'My City' is not a valid/)
  assert.deepEqual(names((await listed('legacy')).tools), ['spaced', 'fine'])
})

test('pages are counted together, a list read again is counted anew, and Debug has the answer as it came', async () => {
  const bad = { name: 'bad' }
  lists.tools = [[bad, { name: 'a', inputSchema: input }], [bad, bad], [{ name: 'b', inputSchema: input }]]
  const conn = new Conn({ key: 'k', url: server.base + '/listing' })
  try {
    const { tools, leftOut } = (await conn.connect()) as Lists
    assert.deepEqual([names(tools), leftOut.tools?.count], [['a', 'b'], 3])
    const [again, twice] = await Promise.all([conn.lists(), conn.lists()])
    assert.deepEqual([again.leftOut.tools?.count, twice.leftOut.tools?.count], [3, 3])
    assert.match(JSON.stringify(conn.trace.events), /"tools":\[\{"name":"bad"\}/)
    lists.tools = [{ name: 'a', inputSchema: input }]
    assert.equal((await conn.lists()).leftOut.tools, null)
  } finally {
    conn.close()
  }
})

test('a name or a reason of any length is cut short', async () => {
  lists.tools = [{ name: 'n'.repeat(10000) }]
  lists.resources = [{ uri: 'test://' + 'u'.repeat(10000), name: 5 }]
  const { leftOut } = await listed('modern')
  assert.equal(leftOut.tools?.first.name.length, 81)
  assert.equal(leftOut.resources?.first.name.length, 81)
  lists.tools = [{ name: 'x', inputSchema: { type: 'object', properties: { ['p'.repeat(10000)]: { type: 'string', 'x-mcp-header': ' '.repeat(10000) } } } }]
  assert.ok(((await listed('modern')).leftOut.tools?.first.why.length || 0) <= 201)
})

/* What a server says that has no such method, or one that broke on it. */
const BROKEN = refuse(-32603, 'the database is away')
const asJson = (body: string) => (res: import('node:http').ServerResponse) => res.writeHead(200, { 'content-type': 'application/json' }).end(body)

test('prompts or resources that cannot be listed leave the rest as it is, and unread says why', async () => {
  lists.tools = [{ name: 'a', inputSchema: input }]
  lists.prompts = [{ name: 'p' }]
  lists.resources = [{ uri: 'test://r', name: 'r' }]
  for (const era of ['legacy', 'modern'] as const) {
    instead['prompts/list'] = BROKEN
    const one = await listed(era)
    assert.deepEqual([names(one.tools), one.prompts, names(one.resources)], [['a'], [], ['r']], era)
    assert.deepEqual(Object.keys(one.unread), ['prompts'])
    assert.match(one.unread.prompts!, /the database is away/)
    /* An answer that is no list, one that is no answer, and a page of an error. */
    instead['prompts/list'] = undefined
    for (const answer of [
      (res: import('node:http').ServerResponse, id: number) => asJson(JSON.stringify({ jsonrpc: '2.0', id, result: { resources: 'none' } }))(res),
      (res: import('node:http').ServerResponse) => res.writeHead(500, { 'content-type': 'text/html' }).end('<h1>' + 'x'.repeat(5000)),
      (res: import('node:http').ServerResponse) => res.writeHead(200, { 'content-type': 'text/event-stream' }).end(),
    ]) {
      instead['resources/list'] = answer
      const { tools, prompts, resources, unread } = await listed(era)
      assert.deepEqual([names(tools), names(prompts), resources], [['a'], ['p'], []], era)
      assert.ok(unread.resources && unread.resources.length <= 200 && !unread.prompts, era)
    }
    instead['resources/list'] = undefined
    assert.deepEqual((await listed(era)).unread, {})
  }
})

test('the reason says the status of an HTTP error, with the words that came with it, and no secret of the page that a server repeats', async () => {
  lists.tools = [{ name: 'a', inputSchema: input }]
  const token = 'sk-live-9f8e7d6c5b4a39281706'
  const says =
    (status: number, body = '', type = 'text/plain') =>
    (res: import('node:http').ServerResponse) =>
      void res.writeHead(status, { 'content-type': type }).end(body)
  for (const [answer, reason] of [
    [says(500), 'HTTP 500'],
    [says(503, 'Come back after 6 pm'), 'HTTP 503: Come back after 6 pm'],
    [says(502, '\n<html><h1>502 Bad Gateway</h1></html>', 'text/html'), 'HTTP 502'],
    [says(404, '{"error":"not_found"}', 'application/json'), 'HTTP 404'],
    /* The words of a server that was reached, though they sound as if it was not. */
    [says(504, 'fetch failed'), 'HTTP 504: fetch failed'],
    [refuse(-32603, 'TypeError: fetch failed'), 'TypeError: fetch failed'],
    [refuse(-32001, 'Unauthorized'), 'Unauthorized'],
    [says(500, 'Got the header Authorization: Bearer ' + token), 'HTTP 500: Got the header Authorization: [REDACTED]'],
    [refuse(-32600, 'The token ' + token + ' may not list prompts'), 'The token [REDACTED] may not list prompts'],
    /* Hidden before it is cut, where half of it would not be known any more. */
    [refuse(-32600, 'x'.repeat(189) + ' ' + token), 'x'.repeat(189) + ' [REDACTED]'],
  ] as const)
    for (const era of ['legacy', 'modern'] as const) {
      instead['prompts/list'] = answer
      const { tools, prompts, unread } = await listed(era, { headers: { Authorization: 'Bearer ' + token } })
      assert.deepEqual([names(tools), prompts, unread], [['a'], [], { prompts: reason }], era + ' ' + reason)
    }
})

test('closed or opened again while the lists are read: that reading fails, and what was read before is as it was', async () => {
  lists.tools = [{ name: 'a', inputSchema: input }]
  lists.prompts = [{ name: 'p' }]
  lists.resources = [{ uri: 'test://r', name: 'r' }]
  for (const era of ['legacy', 'modern'] as const)
    for (const method of ['tools/list', 'prompts/list', 'resources/list', 'resources/templates/list'])
      for (const end of ['close', 'disconnect', 'connect'] as const) {
        const conn = new Conn({ key: 'k', url: server.base + PATHS[era] })
        await conn.connect()
        /* The one that is held never gets an answer; the ones after it do. */
        const held = new Promise<void>((asked) => {
          instead[method] = () => {
            instead[method] = undefined
            asked()
          }
        })
        const reading = assert.rejects(conn.lists(), { code: 'CONNECTION_CLOSED' }, [era, method, end].join(' '))
        await held
        const ended = conn[end]()
        await reading
        const again = ((await ended) || (await conn.connect())) as Lists
        assert.deepEqual([names(again.tools), names(again.prompts), names(again.resources), again.unread], [['a'], ['p'], ['r'], {}])
        conn.close()
      }
})

test('a server without templates says so with an error, and that is no list that is missing', async () => {
  lists.resources = [{ uri: 'test://r', name: 'r' }]
  instead['resources/templates/list'] = refuse(-32601, 'Method not found')
  const { resources, templates, unread } = await listed('legacy')
  assert.deepEqual([names(resources), templates, unread], [['r'], [], {}])
})

test('a list that never comes, or whose answer a page may not read, takes no other one away either', async () => {
  lists.tools = [{ name: 'a', inputSchema: input }]
  lists.resources = [{ uri: 'test://r', name: 'r' }]
  for (const [answer, reason] of [
    [() => {}, /timed out/i],
    /* A browser gives no answer that lacks the headers for it, and one that breaks off reads the same. */
    [(res: import('node:http').ServerResponse) => res.destroy(), /./],
    [(res: import('node:http').ServerResponse) => res.writeHead(500).end('Unauthorized upstream'), /^HTTP 500: Unauthorized upstream$/],
  ] as const)
    for (const era of ['legacy', 'modern'] as const) {
      instead['prompts/list'] = answer
      const { tools, prompts, resources, unread } = await listed(era, { timeouts: { request: 800 } })
      assert.deepEqual([names(tools), prompts, names(resources), Object.keys(unread)], [['a'], [], ['r'], ['prompts']], era)
      assert.match(unread.prompts!, reason)
    }
})

test('a sign-in or a scope that is wanted for a list still ends the connection, and so do tools that cannot be listed', async () => {
  lists.tools = [{ name: 'a', inputSchema: input }]
  const failing: Record<string, [string, (res: import('node:http').ServerResponse, id: number) => void]> = {
    'a sign-in is wanted': ['prompts/list', (res) => res.writeHead(401, { 'www-authenticate': 'Bearer' }).end()],
    'a sign-in is wanted, with an error of its own': [
      'prompts/list',
      (res, id) => res.writeHead(401).end(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32001, message: 'Who are you?' } })),
    ],
    'a scope is missing': ['resources/list', (res) => res.writeHead(403, { 'www-authenticate': 'Bearer error="insufficient_scope", scope="read"' }).end()],
    'no tools': ['tools/list', BROKEN],
  }
  for (const [what, [method, answer]] of Object.entries(failing)) {
    instead[method] = answer
    const conn = new Conn({ key: 'k', url: server.base + PATHS.legacy })
    await assert.rejects(conn.connect(), what)
    assert.equal(conn.state, 'failed', what)
    conn.close()
    instead[method] = undefined
  }
})

test('read again, a list that cannot be read stays as it was, and is right again once it can', async () => {
  lists.prompts = [{ name: 'p' }]
  lists.resources = [{ uri: 'test://r', name: 'r' }]
  lists.resourceTemplates = [{ uriTemplate: 'test://{a}', name: 't' }]
  const conn = new Conn({ key: 'k', url: server.base + PATHS.legacy })
  try {
    await conn.connect()
    for (const method of ['prompts/list', 'resources/list', 'resources/templates/list']) instead[method] = BROKEN
    const kept = await conn.lists()
    assert.deepEqual([names(kept.prompts), names(kept.resources), names(kept.templates)], [['p'], ['r'], ['t']])
    assert.deepEqual(Object.keys(kept.unread), ['prompts', 'resources'])
    for (const method of Object.keys(instead)) delete instead[method]
    lists.prompts = []
    const { prompts, resources, unread } = await conn.lists()
    assert.deepEqual([prompts, names(resources), unread], [[], ['r'], {}])
    /* Another connection starts with nothing kept. */
    instead['resources/list'] = BROKEN
    await conn.connect()
    assert.deepEqual((await conn.lists()).resources, [])
  } finally {
    conn.close()
  }
})

test('a list that ends with nextCursor: null is whole, on its first page and on a later one', async () => {
  const page = (id: number, result: object) => JSON.stringify({ jsonrpc: '2.0', id, result })
  const complete = { resultType: 'complete', ttlMs: 0, cacheScope: 'private' }
  for (const era of ['legacy', 'modern'] as const) {
    instead['tools/list'] = (res, id) => asJson(page(id, { ...complete, tools: [{ name: 'a', inputSchema: input }], nextCursor: null }))(res)
    let pages = 0
    instead['prompts/list'] = (res, id) => asJson(page(id, { ...complete, prompts: [{ name: 'p' + ++pages }], nextCursor: pages === 1 ? 'more' : null }))(res)
    const { tools, prompts, unread } = await listed(era)
    assert.deepEqual([names(tools), names(prompts), unread], [['a'], ['p1', 'p2'], {}], era)
  }
})

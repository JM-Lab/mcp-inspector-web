/*
 * What a connection does when a stream it waits on ends by itself: a subscription to a resource says so and can be made again, and the stream of
 * list changes is opened again a few times (src/conn.js). What the page shows is in browser-stream-ended.test.ts.
 */
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { Conn, listenForChanges } from '../src/conn.js'
import { breakingStreams, URI } from './support/breaking-streams.ts'
import { listingServer, refuse } from './support/listing-server.ts'
import { startMcpServer } from './support/mcp-server.ts'

const { fixtures, route, streams, state, breakOff } = breakingStreams()
const { route: listing, lists, instead } = listingServer()
let server: Awaited<ReturnType<typeof startMcpServer>>

before(async () => {
  lists.tools = [{ name: 'a', inputSchema: { type: 'object' } }]
  server = await startMcpServer({ fixtures, route: async (req, res, url) => (await listing(req, res, url)) || route(req, res, url) })
})
after(() => server.close())
beforeEach(() => {
  streams.clear()
  state.isDown = false
  for (const method of Object.keys(instead)) delete instead[method]
})
const until = async (what: string, isTrue: () => unknown, most = 8000) => {
  for (let waited = 0; !isTrue(); waited += 20) {
    assert.ok(waited < most, 'waited for: ' + what)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

test('2026-07-28: a subscription whose stream broke off no longer counts as on, and can be made again', async () => {
  let told = 0
  const conn = new Conn({ key: 'k', url: server.base + '/watch-mcp' }, { onStream: () => told++ })
  try {
    await conn.connect()
    await conn.send('resources/subscribe', { uri: URI })
    assert.deepEqual([[...conn.subs], [...conn.endedSubs]], [[URI], []])
    const before = told
    breakOff()
    await until('the end', () => conn.endedSubs.has(URI))
    assert.deepEqual([[...conn.subs], conn.listens.has(URI)], [[], false])
    assert.ok(told > before, 'the page is told')
    await conn.send('resources/subscribe', { uri: URI })
    assert.deepEqual([[...conn.subs], [...conn.endedSubs]], [[URI], []])
    /* One a person ends has not ended by itself. */
    await conn.send('resources/unsubscribe', { uri: URI })
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.equal(conn.endedSubs.size, 0)
  } finally {
    conn.close()
  }
  assert.equal(conn.endedSubs.size, 0)
})

test('2025: it is on while the stream is being opened again, has ended once the SDK gives up, and subscribing opens the stream', async (context) => {
  const conn = new Conn({ key: 'k', url: server.base + '/rich-mcp' })
  try {
    await conn.connect()
    await until('the stream', () => conn.stream.opened)
    const { opened } = conn.stream
    await conn.send('resources/subscribe', { uri: URI })
    breakOff()
    await until('its end', () => conn.stream.ended)
    await until('the stream again', () => conn.stream.ended === null && streams.size, 5000)
    assert.ok(conn.stream.opened! > opened!)
    assert.deepEqual([[...conn.subs], [...conn.endedSubs]], [[URI], []])
    state.isDown = true
    breakOff()
    await until('the SDK to give up', () => conn.endedSubs.has(URI), 15000)
    assert.equal(conn.subs.size, 0)
    const isToldAsEnded = () => conn.stream.opened && conn.stream.ended && !conn.stream.asked
    assert.ok(isToldAsEnded(), 'when it ended stays')
    await assert.rejects(conn.send('resources/subscribe', { uri: URI }), 'the server is still down')
    assert.ok(conn.endedSubs.has(URI))
    /* The same with no answer at all. */
    const real = globalThis.fetch
    const { mock } = context.mock.method(globalThis, 'fetch', (input: string | URL, init: RequestInit = {}) =>
      init.method === 'GET' ? Promise.reject(new TypeError('Failed to fetch')) : real(input, init),
    )
    await assert.rejects(conn.send('resources/subscribe', { uri: URI }), /Failed to fetch/)
    assert.ok(isToldAsEnded())
    mock.restore()
    state.isDown = false
    await conn.send('resources/subscribe', { uri: URI })
    assert.deepEqual([[...conn.subs], [...conn.endedSubs], conn.stream.ended, streams.size], [[URI], [], null, 1])
  } finally {
    conn.close()
  }
})

test('2026-07-28: the stream of list changes is opened again, and the lists are read for what was missed', async () => {
  let changes = 0
  const conn = new Conn({ key: 'k', url: server.base + '/watch-mcp' }, { onListsChanged: () => changes++ })
  try {
    await conn.connect()
    await until('the stream', () => conn.listens.has(''))
    assert.equal(changes, 0)
    breakOff()
    await until('its end', () => conn.stream.ended)
    await until('the stream again', () => conn.listens.has('') && conn.stream.ended === null)
    assert.equal(changes, 1)
    await conn.send('tools/call', { name: 'add_tool', arguments: {} })
    await until('a notice on it', () => changes > 1)
    /* Closed while it waits: nothing more is asked. */
    breakOff()
    await until('its end', () => conn.stream.ended)
  } finally {
    conn.close()
  }
  await new Promise((resolve) => setTimeout(resolve, 1300))
  assert.equal(streams.size, 0)
})

test('it is opened again four times with growing waits and then no more, and from the start after one that held', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const settled = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve()
  }
  let end = () => {}
  let refuses: Error | null = null
  let asked = 0
  const client = {
    listen: async () => {
      asked++
      if (refuses) throw refuses
      return { close: async () => {}, closed: new Promise<void>((resolve) => (end = resolve)) }
    },
  }
  const conn = new Conn({ key: 'k', url: 'https://a.example/mcp' })
  conn.client = client
  listenForChanges(conn, client, {})
  await settled()
  const waits = async () => {
    const found = []
    for (let waited = 0; waited < 200000; waited += 1000) {
      context.mock.timers.tick(1000)
      await settled()
      if (asked > 1 + found.length) found.push(waited + 1000 - found.reduce((sum, wait) => sum + wait, 0))
    }
    return found
  }
  refuses = new Error('Failed to fetch')
  end()
  await settled()
  assert.deepEqual(await waits(), [1000, 5000, 20000, 60000])

  /* A stream that ends as soon as it opens uses them up too. One that held for a minute does not. */
  refuses = null
  asked = 0
  listenForChanges(conn, client, {})
  await settled()
  for (const wait of [1000, 5000, 20000, 60000]) {
    end()
    await settled()
    context.mock.timers.tick(wait)
    await settled()
  }
  assert.equal(asked, 5)
  context.mock.timers.tick(60000)
  end()
  await settled()
  context.mock.timers.tick(1000)
  await settled()
  assert.equal(asked, 6)

  /* Not where a sign-in is wanted: that is for a person to start. */
  refuses = Object.assign(new Error('Unauthorized'), { name: 'UnauthorizedError' })
  end()
  await settled()
  context.mock.timers.tick(5000)
  await settled()
  assert.equal(asked, 7)
  context.mock.timers.tick(200000)
  await settled()
  assert.equal(asked, 7)
})

test('2025: a server that ends its stream at once and wants it opened with no wait is not asked without a pause', async () => {
  const askedAt: number[] = []
  const hasty = await startMcpServer({
    route: (req, res) => {
      if (req.method !== 'GET') return false
      askedAt.push(performance.now())
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end('retry: ' + (askedAt.length === 1 ? '0' : '99999999999') + '\n\n')
      return true
    },
  })
  const conn = new Conn({ key: 'k', url: hasty.base + '/rich-mcp' })
  try {
    await conn.connect()
    await until('the stream again', () => askedAt.length === 2, 4000)
    assert.ok(askedAt[1] - askedAt[0] > 900, 'asked again after ' + (askedAt[1] - askedAt[0]) + ' ms')
    /* More than a timer can count is no wait at all to it. */
    await new Promise((resolve) => setTimeout(resolve, 1300))
    assert.equal(askedAt.length, 2)
  } finally {
    conn.close()
    await hasty.close()
  }
})

/* The stream of an answer, with what is given, and then no more of it. */
const EVENTS = { 'content-type': 'text/event-stream' }
type Message = Record<string, unknown>
const event = (message: Message, id = '') => (id && 'id: ' + id + '\n') + 'data: ' + JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n\n'
const PATHS = { legacy: '/listing', modern: '/listing-modern' }
/* A limit a test can wait for: without an end of its own, a request would wait until it passes. */
const connected = async (path: string) => {
  const conn = new Conn({ key: 'k', url: server.base + path, timeouts: { request: 3000 } })
  await conn.connect()
  return conn
}
const callOf = (conn: Conn) => conn.send('tools/call', { name: 'a', arguments: {} })
const DONE = { content: [{ type: 'text', text: 'done' }], resultType: 'complete' }

for (const era of ['legacy', 'modern'] as const) {
  test(era + ': a request whose stream ends with no answer in it fails then, not when a time limit passes', async () => {
    const conn = await connected(PATHS[era])
    const ends: Record<string, (res: import('node:http').ServerResponse) => void> = {
      'the server ended it': (res) => res.end(),
      'it broke off': (res) => res.destroy(),
      'after a word that is no answer': (res) => res.end(event({ method: 'notifications/message', params: { level: 'info', data: 'so far' } })),
      'after the answer to another request': (res) => res.end(event({ id: 999, result: DONE })),
    }
    try {
      for (const [how, end] of Object.entries(ends)) {
        instead['tools/call'] = (res) => {
          res.writeHead(200, EVENTS).write(': here it comes\n\n')
          setTimeout(() => end(res), 50)
        }
        await assert.rejects(callOf(conn), { code: 'STREAM_ENDED', message: 'The stream ended with no answer in it' }, how)
      }
      /* It is no message of the server's, so neither Debug nor the log has one. */
      assert.ok(!JSON.stringify([conn.trace.events, conn.log]).includes('no answer in it'))

      /* One with an answer in it is as it was, and so is an error that the server sent in the same words. */
      instead['tools/call'] = (res, id) => res.writeHead(200, EVENTS).end(event({ id, result: DONE }))
      assert.deepEqual(((await callOf(conn)) as Message).content, DONE.content)
      const words = 'The stream ended with no answer in it'
      instead['tools/call'] = refuse(-32000, words)
      await assert.rejects(callOf(conn), ({ code, message }: { code: unknown; message: string }) => code !== 'STREAM_ENDED' && message.includes(words))
      assert.equal(conn.state, 'connected')
    } finally {
      conn.close()
    }
  })
}

test('an answer whose stream broke off is waited for while it can be taken up again (event ids), and no longer', async () => {
  const conn = await connected(PATHS.legacy)
  let asked = 0
  instead['tools/call'] = (res, id) => {
    asked = id
    res.writeHead(200, EVENTS).end('retry: 100\n' + event({ method: 'notifications/message', params: { level: 'info', data: 'so far' } }, 'e1'))
  }
  try {
    instead.GET = (res, _, req) => {
      if (req.headers['last-event-id'] !== 'e1') return res.writeHead(405).end()
      res.writeHead(200, EVENTS).end(event({ id: asked, result: DONE }, 'e2'))
    }
    assert.deepEqual(((await callOf(conn)) as Message).content, DONE.content)
    /* A server that keeps nothing to go on from. */
    instead.GET = (res) => res.writeHead(405).end()
    await assert.rejects(callOf(conn), { code: 'STREAM_ENDED' })
  } finally {
    conn.close()
  }
})

test('connecting fails when the stream of the handshake or of the tools ends so, and says what it was', async () => {
  const cut = (res: import('node:http').ServerResponse) => res.writeHead(200, EVENTS).end()
  const failing = [
    ['/listing', 'initialize'],
    ['/listing', 'tools/list'],
    ['/listing-modern', 'tools/list'],
  ]
  for (const [path, method] of failing) {
    instead[method] = cut
    const conn = new Conn({ key: 'k', url: server.base + path, timeouts: { connect: 3000, request: 3000 } })
    await assert.rejects(conn.connect(), { code: 'STREAM_ENDED' }, path + ' ' + method)
    assert.deepEqual([conn.state, conn.failure!.code, conn.error], ['failed', 'STREAM_ENDED', 'The stream ended with no answer in it'])
    conn.close()
    delete instead[method]
  }
  /* server/discover is only a question whether it is known: the 2025 way is tried then. */
  instead['server/discover'] = cut
  const conn = await connected(PATHS.legacy)
  assert.equal(conn.era, 'legacy')
  conn.close()
})

test('2025: a GET answered with something that is no stream is not asked for again every second', async () => {
  const JSON_TYPE = { 'content-type': 'application/json' }
  const answers: Record<string, [number, Record<string, string>, string]> = {
    'JSON of its own': [200, JSON_TYPE, '{"status":"ok"}'],
    'a page': [200, { 'content-type': 'text/html' }, '<h1>MCP server</h1>'],
    nothing: [200, {}, ''],
  }
  const asked: Record<string, number> = {}
  instead.GET = (res, _, req) => {
    const what = String(req.headers['x-answer'])
    const [status, headers, body] = answers[what]
    asked[what] = (asked[what] || 0) + 1
    res.writeHead(status, headers).end(body)
  }
  const isAskedOnce = async (what: string) => {
    const conn = new Conn({ key: 'k', url: server.base + PATHS.legacy, headers: { 'x-answer': what } })
    try {
      await conn.connect()
      await until('the question: ' + what, () => asked[what])
      await new Promise((resolve) => setTimeout(resolve, 1500))
      assert.deepEqual([asked[what], conn.stream.asked, conn.stream.opened], [1, null, null], what)
      /* Debug has it as it came, not as the SDK is told of it. */
      const row = conn.trace.events.find((one) => (one as { method?: string }).method === 'GET') as { status: number }
      assert.equal(row.status, 200, what)
      assert.deepEqual(((await callOf(conn)) as Message).content, [{ type: 'text', text: 'it is a' }])
    } finally {
      conn.close()
    }
  }
  await Promise.all(Object.keys(answers).map(isAskedOnce))
})

test('2025: a server whose stream ends and that then gives no stream any more: what was subscribed to has ended', async () => {
  let asked = 0
  instead.GET = (res) => (asked++ ? res.writeHead(200, { 'content-type': 'application/json' }).end('{}') : res.writeHead(200, EVENTS).end('retry: 100\n\n'))
  instead['resources/subscribe'] = (res, id) =>
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result: {} }))
  const conn = await connected(PATHS.legacy)
  try {
    await conn.send('resources/subscribe', { uri: 'test://r' })
    await until('the end of it', () => conn.endedSubs.has('test://r'))
    assert.equal(conn.subs.size, 0)
    const before = asked
    await new Promise((resolve) => setTimeout(resolve, 1300))
    assert.equal(asked, before)
  } finally {
    conn.close()
  }
})

test('2026-07-28: a resource that the server leaves out of the subscription is not subscribed to, and it says so', async () => {
  const conn = await connected(PATHS.modern)
  let isTaken = false
  let isClosed = false
  instead['subscriptions/listen'] = (res, id) => {
    const _meta = { 'io.modelcontextprotocol/subscriptionId': id }
    const notifications = isTaken ? { resourceSubscriptions: ['test://r'] } : {}
    res.on('close', () => (isClosed = true))
    res.writeHead(200, EVENTS).write(event({ method: 'notifications/subscriptions/acknowledged', params: { _meta, notifications } }))
  }
  try {
    const subscribe = () => conn.send('resources/subscribe', { uri: 'test://r' })
    await assert.rejects(subscribe(), { code: 'NOT_SUBSCRIBED' })
    assert.deepEqual([conn.subs.size, conn.listens.size], [0, 0])
    await until('the stream to be let go', () => isClosed)
    isTaken = true
    await subscribe()
    assert.deepEqual([[...conn.subs], conn.listens.size], [['test://r'], 1])
  } finally {
    conn.close()
  }
})

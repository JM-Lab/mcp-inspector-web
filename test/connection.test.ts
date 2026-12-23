/*
 * What a connection tells of itself and how a person ends it (src/conn.js), without a page. On the page: browser-connection.test.ts.
 */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { Conn } from '../src/conn.js'
import { judge } from '../src/trace.js'
import { startMcpServer } from './support/mcp-server.ts'
import { oddServers } from './support/odd-servers.ts'

/* ---- what a connection says of itself ---- */

const odd = oddServers()
let base = ''
let stop = () => {}
before(async () => {
  const server = await startMcpServer({ fixtures: odd.fixtures, route: odd.route })
  base = server.base
  stop = server.close
})
after(() => stop())

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const until = async (isTrue: () => unknown, what: string) => {
  for (let i = 0; i < 100 && !isTrue(); i++) await pause(50)
  assert.ok(isTrue(), what)
}
const make = (path: string, hooks: object = {}, more: object = {}) => new Conn({ key: 'k', url: base + path, ...more }, hooks)
const requestsTo = (path: string, from: number) => odd.seen.slice(from).filter((request) => request.path === path)

test('Conn: what the server named as its versions is told as it came, and only when it named some', async () => {
  for (const [path, versions, era] of [
    ['/mcp', undefined, 'legacy'],
    ['/modern-mcp', ['2026-07-28'], 'modern'],
    ['/both-mcp', ['2026-07-28'], 'modern'],
  ] as const) {
    const conn = make(path)
    const { info } = await conn.connect()
    assert.deepEqual([info.supportedVersions, 'supportedVersions' in info, info.era], [versions, versions !== undefined, era], path)
    assert.ok(Math.abs(Date.now() - (info.connectedAt as number)) < 10000 && (info.connectMs as number) >= 0)
    conn.close()
  }
})

for (const path of ['/told-mcp', '/told-modern-mcp'])
  test('Conn: what this page said it can do is told as the server got it (' + path + ')', async () => {
    const conn = make(path, { apps: true, onSample: async () => ({}) })
    const { info } = await conn.connect()
    const { content } = await conn.send('tools/call', { name: 'what_came', arguments: {} })
    assert.deepEqual(info.clientCapabilities, JSON.parse(content[0].text).can)
    assert.deepEqual(Object.keys((info.clientCapabilities as { extensions: object }).extensions), ['io.modelcontextprotocol/ui'])
    conn.close()
  })

test('Conn: a session ID is told for a 2025 connection alone, apart from the rest of what is told', async () => {
  const conn = make('/told-mcp')
  assert.equal(conn.sessionId, '')
  const from = odd.seen.length
  const { info } = await conn.connect()
  const sent = requestsTo('/told-mcp', from).map(({ headers }) => headers['mcp-session-id'])
  assert.match(conn.sessionId, /^[0-9a-f-]{36}$/)
  assert.equal(sent.at(-1), conn.sessionId)
  assert.ok(!JSON.stringify(info).includes(conn.sessionId))
  conn.close()
  const modern = make('/told-modern-mcp')
  await modern.connect()
  assert.equal(modern.sessionId, '')
  modern.close()
})

for (const path of ['/mcp', '/modern-mcp'])
  test('Conn: the stream for list changes is told as it is asked for, opens, brings a notice and ends (' + path + ')', async () => {
    let told = 0
    const conn = make(path, { onStream: () => told++ })
    assert.deepEqual(conn.stream, { asked: null, opened: null, last: null, ended: null })
    await conn.connect()
    assert.ok(conn.stream.asked)
    await conn.send('tools/call', { name: 'add_tool', arguments: {} })
    await until(() => conn.stream.last, 'a notice')
    assert.ok(conn.stream.opened! <= conn.stream.last!)
    assert.equal(conn.stream.ended, null)
    const before = told
    conn.close()
    await until(() => conn.stream.ended, 'the end')
    assert.ok(told > before, 'the end is told')
    const old = conn.stream
    await conn.connect()
    assert.notEqual(conn.stream, old, 'the next connection has a stream of its own')
    assert.equal(conn.stream.ended, null)
    conn.close()
  })

test('Conn: a stream the server ends is told so, and as open again once the SDK has it again', async (context) => {
  const real = globalThis.fetch
  let ends: (() => void)[] = []
  let refuse = false
  context.mock.method(globalThis, 'fetch', (input: string | URL, init: RequestInit = {}) => {
    if (init.method !== 'GET') return real(input, init)
    if (refuse) return Promise.reject(new TypeError('Failed to fetch'))
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('retry: 60\n\n'))
        ends.push(() => controller.close())
      },
    })
    return Promise.resolve(new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }))
  })
  const conn = make('/told-mcp')
  await conn.connect()
  await until(() => conn.stream.opened, 'open')
  const opened = conn.stream.opened
  await pause(20)
  ends[0]()
  await until(() => conn.stream.ended, 'ended')
  await until(() => ends.length === 2 && !conn.stream.ended, 'open again')
  assert.ok(conn.stream.opened! > opened!)
  /* Ended for good: asked for again and refused, it is not told as open, and when it ended stays. */
  refuse = true
  ends[1]()
  await until(() => conn.stream.ended && !conn.stream.asked, 'refused')
  assert.ok(conn.stream.opened && conn.stream.ended)
  conn.close()
  ends = []
})

test('Conn: a server that has no stream is told to have none', async (context) => {
  const real = globalThis.fetch
  context.mock.method(globalThis, 'fetch', (input: string | URL, init: RequestInit = {}) =>
    init.method === 'GET' ? Promise.resolve(new Response('', { status: 405 })) : real(input, init),
  )
  const none = make('/told-mcp')
  await none.connect()
  await pause(50)
  assert.deepEqual(none.stream, { asked: null, opened: null, last: null, ended: null })
  none.close()
})

/* ---- ending it ---- */

test('Conn: disconnect() gives a 2025 session back with the headers of the server, and a tool run after it is on a new one', async () => {
  const conn = make('/told-mcp', {}, { headers: { 'X-Team': 'ops' } })
  await conn.connect()
  const session = conn.sessionId
  const from = odd.seen.length
  conn.disconnect()
  assert.deepEqual([conn.state, conn.disconnected, conn.client], ['idle', true, null], 'at once, whatever the server says')
  await until(() => requestsTo('/told-mcp', from).length, 'the DELETE')
  const [ending, ...more] = requestsTo('/told-mcp', from)
  assert.deepEqual([ending.method, ending.headers['mcp-session-id'], ending.headers['x-team']], ['DELETE', session, 'ops'])
  assert.equal(more.length, 0)
  await until(() => conn.trace.events.some((event) => event.method === 'DELETE' && event.status === 200), 'its answer')
  assert.equal(conn.sessionId, session, 'what is known of the connection stays')
  await conn.connect()
  assert.equal(conn.disconnected, false)
  assert.notEqual(conn.sessionId, session)
  conn.close()
  await pause(100)
  assert.equal(requestsTo('/told-mcp', from).filter(({ method }) => method === 'DELETE').length, 1, 'close() alone sends none')
})

test('Conn: disconnect() of a 2026-07-28 connection sends no DELETE, and one that is not connected takes it too', async () => {
  const from = odd.seen.length
  const conn = make('/told-modern-mcp')
  await conn.connect()
  conn.disconnect()
  await pause(100)
  assert.ok(requestsTo('/told-modern-mcp', from).every(({ method }) => method === 'POST'))
  const idle = make('/told-mcp')
  idle.disconnect()
  assert.deepEqual([idle.state, idle.disconnected], ['idle', true])
})

test('Conn: a request on a connection that was ended is told so in words, connects nothing, and is no fault of the server', async () => {
  const conn = make('/told-mcp')
  await conn.connect()
  conn.disconnect()
  await pause(100)
  const from = odd.seen.length
  for (const method of ['tools/call', 'resources/read', 'resources/subscribe', 'ping'])
    await assert.rejects(conn.send(method, { name: 'what_came', uri: 'test://clock' }), (error: Error & { code?: string }) => {
      assert.deepEqual([error.message, error.code], ['Not connected', 'NOT_CONNECTED'], method)
      return true
    })
  assert.deepEqual([requestsTo('/told-mcp', from).length, conn.state, judge(conn.trace.events).failure], [0, 'idle', null])
})

test('Conn: disconnect() while connecting ends that, and gives back a session that was already there', async () => {
  const from = odd.seen.length
  const conn = make('/listless-mcp')
  const connecting = conn.connect()
  await until(() => conn.sessionId, 'the session')
  conn.disconnect()
  await assert.rejects(connecting, (error: Error & { superseded?: boolean }) => Boolean(error.superseded))
  await until(() => requestsTo('/listless-mcp', from).some(({ method }) => method === 'DELETE'), 'the DELETE')
  assert.deepEqual([conn.state, conn.disconnected], ['idle', true])
})

test('Conn: a server that will not take the session back is no failure, and is not asked once more to find out why', async (context) => {
  const real = globalThis.fetch
  const sent: string[] = []
  context.mock.method(globalThis, 'fetch', (input: string | URL, init: RequestInit = {}) => {
    sent.push(String(init.method) + ' ' + String(init.mode || ''))
    return init.method === 'DELETE' ? Promise.reject(new TypeError('Failed to fetch')) : real(input, init)
  })
  const conn = make('/told-mcp')
  await conn.connect()
  conn.disconnect()
  await until(() => conn.trace.events.some((event) => event.method === 'DELETE' && event.status === 0), 'refused')
  await pause(50)
  assert.ok(!sent.some((request) => request.includes('no-cors')), sent.join(', '))
  assert.equal(judge(conn.trace.events).failure, null)
  assert.equal(conn.state, 'idle')
})

test('Conn: closing ends the subscriptions, so nothing says it is subscribed any more', async () => {
  for (const [path, end] of [
    ['/rich-mcp', 'disconnect'],
    ['/subscribe-modern-mcp', 'close'],
  ] as const) {
    const conn = make(path)
    await conn.connect()
    await conn.send('resources/subscribe', { uri: 'test://clock' })
    /* A moment later: a stream the server ended at once would have taken the subscription with it by now. */
    await pause(100)
    assert.deepEqual([...conn.subs], ['test://clock'], path)
    conn[end]()
    assert.deepEqual([...conn.subs], [], path)
  }
})

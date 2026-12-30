/*
 * Conn against a local MCP server (test/support/mcp-server.ts): no outside network.
 * The scenario against a public server is scenario.test.ts.
 */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { openKept } from '../src/kept.js'
import { Conn, CLIENT_INFO, secretMarksOf, withScope, APP_EXTENSION, APP_MIME } from '../src/conn.js'
import { explainError } from '../src/lib.js'
import { oauthStore } from '../src/oauth.js'
import { judge, protocolOf, toLog } from '../src/trace.js'
import { failureText } from '../src/debug.js'
import { STRINGS } from '../src/strings.js'
import { probeRefused } from '../src/negotiate.js'
import { startMcpServer, SAMPLE_REQUEST } from './support/mcp-server.ts'
import { oddServers } from './support/odd-servers.ts'

const odd = oddServers()
let base = ''
let oauth = { challenge: '', redirect: '', registered: 0, tokenCalls: 0, moved: false, movedAsked: [] as string[] }
let stop = () => {}

/** An OAuth provider standing in for browser storage. Instead of navigating to the authorization URL it records it. */
function memoryProvider(redirectUrl: string) {
  const mem: Record<string, unknown> = {}
  return {
    went: '',
    get redirectUrl() {
      return redirectUrl
    },
    get clientMetadata() {
      return {
        client_name: 'test',
        redirect_uris: [redirectUrl],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      }
    },
    clientInformation: () => mem.client,
    saveClientInformation: (value: unknown) => {
      mem.client = value
    },
    tokens: () => mem.tokens,
    saveTokens: (value: unknown) => {
      mem.tokens = value
    },
    saveCodeVerifier: (value: unknown) => {
      mem.verifier = value
    },
    codeVerifier: () => (mem.verifier as string) || '',
    saveDiscoveryState: (value: unknown) => {
      mem.discovery = value
    },
    discoveryState: () => mem.discovery,
    redirectToAuthorization(url: URL) {
      this.went = String(url)
    },
    mem,
  }
}

/* A server at https://a.example with its own authorization server, for a fetch that stands in for it: its OAuth documents, else null. */
const oauthDocument = (pathname: string) => {
  if (pathname.startsWith('/.well-known/oauth-protected-resource'))
    return Response.json({ resource: 'https://a.example/mcp', authorization_servers: ['https://a.example'] })
  if (!pathname.startsWith('/.well-known/')) return null
  return Response.json({
    issuer: 'https://a.example',
    authorization_endpoint: 'https://a.example/authorize',
    token_endpoint: 'https://a.example/token',
    response_types_supported: ['code'],
    code_challenge_methods_supported: ['S256'],
  })
}

before(async () => {
  const server = await startMcpServer({ fixtures: odd.fixtures, route: odd.route })
  base = server.base
  oauth = server.oauth
  stop = server.close
})
after(() => stop())

test('Conn: connecting gets instructions and lists, and every message lands in History', async () => {
  let logs = 0
  const conn = new Conn(
    { key: 'k', name: 'local', url: base + '/mcp' },
    {
      onLog: () => {
        logs++
      },
    },
  )
  assert.equal(conn.state, 'idle')
  const live = await conn.connect()
  assert.equal(conn.state, 'connected')
  assert.equal(live.info.serverInfo.name, 'mcpi-test')
  assert.equal(live.info.instructions, 'test instructions')
  assert.ok(live.info.protocolVersion)
  assert.deepEqual(live.tools.map((tool: { name: string }) => tool.name).sort(), ['add_tool', 'ask_name', 'echo', 'slow', 'wipe'])
  assert.deepEqual(
    live.prompts.map((prompt: { name: string }) => prompt.name),
    ['greet'],
  )
  assert.deepEqual(
    live.resources.map((resource: { uri: string }) => resource.uri),
    ['test://clock'],
  )
  const init = conn.log.find((entry: { method: string }) => entry.method === 'initialize')
  assert.ok(init && init.response && init.ms != null, 'initialize request and response share one entry')
  assert.ok(conn.log.some((entry: { method: string }) => entry.method === 'tools/list'))
  assert.ok(logs > 0)
  conn.close()
  assert.equal(conn.state, 'idle')
})

test('Conn: sends tools, prompts, resources, completion, ping and log level', async () => {
  const conn = new Conn({ key: 'k', name: 'local', url: base + '/mcp' })
  await conn.connect()
  assert.equal((await conn.send('tools/call', { name: 'echo', arguments: { text: 'hello' } })).content[0].text, 'hello')
  assert.equal(typeof conn.lastMs, 'number')
  assert.match((await conn.send('prompts/get', { name: 'greet', arguments: { lang: 'korean' } })).messages[0].content.text, /korean/)
  assert.equal((await conn.send('resources/read', { uri: 'test://clock' })).contents[0].text, 'tick')
  const done = await conn.send('completion/complete', { ref: { type: 'ref/prompt', name: 'greet' }, argument: { name: 'lang', value: 'ko' } })
  assert.deepEqual(done.completion.values, ['korean'])
  await conn.send('ping')
  await conn.send('logging/setLevel', { level: 'info' })
  conn.close()
})

test('Conn: a request the server does not answer in time is stopped, and the sentence says how long it waited, in both languages', async () => {
  const conn = new Conn({ key: 'k', name: 'local', url: base + '/mcp' })
  await conn.connect()
  await assert.rejects(conn.send('tools/call', { name: 'slow', arguments: { steps: 3 } }, { timeout: 10 }), (error: Error) => {
    assert.equal(explainError(error, false, STRINGS.en), 'Nothing came from the server for 0.01 seconds, so the request was stopped.')
    assert.equal(explainError(error, false, STRINGS.ko), '0.01초 동안 서버에서 응답이 없어 요청을 멈췄어요.')
    return true
  })
  conn.close()
})

test('Conn: a resource read again is asked of the server again, though it may be kept (ttlMs)', async () => {
  const conn = new Conn({ key: 'k', name: 'local', url: base + '/reading-mcp' })
  await conn.connect()
  const read = async (opts?: object) => (await conn.send('resources/read', { uri: 'test://reading' }, opts)).contents[0].text
  assert.equal(await read(), 'read 1')
  assert.equal(await read(), 'read 2')
  assert.equal(await read({ timeout: 5000 }), 'read 3', 'with options of the caller too')
  assert.equal(odd.reads.count, 3)
  conn.close()
})

/* ---- time limits (server.timeouts) ---- */

const limited = async (path: string, timeouts: object, hooks: object = {}) => {
  const conn = new Conn({ key: 'k', name: 'local', url: base + path, timeouts }, hooks)
  await conn.connect()
  return conn
}
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const passed = (limit: string, timeout: number, english: string, korean: string) => (error: { code: string; data: object }) => {
  assert.deepEqual([error.code, error.data], ['REQUEST_TIMEOUT', { limit, timeout }])
  assert.equal(explainError(error, false, STRINGS.en), english)
  assert.equal(explainError(error, false, STRINGS.ko), korean)
  return true
}

test('Conn: the request limit of a server holds without one from the caller, progress starts it over only when asked to, and 0 is none', async () => {
  const conn = await limited('/mcp', { request: 1200 })
  const slow = (steps: number, opts?: object) => conn.send('tools/call', { name: 'slow', arguments: { steps } }, opts)
  const late = passed(
    'request',
    1200,
    'Nothing came from the server for 1.2 seconds, so the request was stopped.',
    '1.2초 동안 서버에서 응답이 없어 요청을 멈췄어요.',
  )
  const done = async (opts: object) => assert.equal((await slow(60, opts)).content[0].text, 'done')
  /* Side by side: each call has limits of its own. */
  await Promise.all([
    assert.rejects(slow(60), late),
    assert.rejects(slow(60, { onprogress: () => {} }), late),
    done({ onprogress: () => {}, resetTimeoutOnProgress: true }),
    done({ timeout: 0 }),
    done({ timeout: 5000 }),
  ])
  const cancelled = conn.log.filter((entry: { method: string }) => entry.method === 'notifications/cancelled')
  assert.equal(cancelled.length, 2)
  for (const { request } of cancelled) assert.match(request.params.reason, /Request timed out/, 'the server is told')
  conn.close()
  const none = await limited('/mcp', { request: 0 })
  assert.equal((await none.send('tools/call', { name: 'slow', arguments: { steps: 5 } })).content[0].text, 'done')
  none.close()
})

test('Conn: the total limit stops a request that keeps making progress', async () => {
  const conn = await limited('/mcp', { request: 5000, total: 1200 })
  const seen: number[] = []
  await assert.rejects(
    conn.send(
      'tools/call',
      { name: 'slow', arguments: { steps: 100 } },
      { onprogress: (update: { progress: number }) => seen.push(update.progress), resetTimeoutOnProgress: true },
    ),
    passed('total', 1200, 'The request took longer than 1.2 seconds in all, so it was stopped.', '요청에 걸린 전체 시간이 1.2초를 넘어서 멈췄어요.'),
  )
  assert.ok(seen.length >= 1 && seen.length < 100, String(seen.length))
  assert.equal(conn.state, 'connected', 'the connection stands')
  assert.equal((await conn.send('tools/call', { name: 'echo', arguments: { text: 'still here' } })).content[0].text, 'still here')
  conn.close()
})

for (const [path, tool] of [
  ['/mcp', 'ask_name'],
  ['/sample-modern-mcp', 'ask_model'],
]) {
  test('Conn: the time a person takes to answer the server counts toward no limit (' + path + ', ' + tool + ')', async () => {
    const reply = { role: 'assistant', content: { type: 'text', text: 'Fine.' }, model: 'by hand' }
    const slowly = (answer: object) => async () => {
      await pause(1000)
      return answer
    }
    const conn = await limited(
      path,
      { request: 600, total: 800 },
      { onElicit: slowly({ action: 'accept', content: { name: 'Ada' } }), onSample: slowly(reply) },
    )
    const result = await conn.send('tools/call', { name: tool, arguments: {} })
    assert.match(result.content[0].text, /Ada|Fine\./)
    /* The limits are back once the question is answered. */
    await assert.rejects(
      conn.send('tools/call', { name: 'slow', arguments: { steps: 30 } }),
      (error: { data: { limit: string } }) => error.data.limit === 'request',
    )
    conn.close()
  })
}

for (const [path, sent] of [
  ['/silent-mcp', ['server/discover']],
  ['/mute-mcp', ['server/discover', 'initialize', 'notifications/initialized']],
] as [string, string[]][]) {
  test('Conn: connecting ends at its limit, also when only the last step is not answered (' + path + ')', async () => {
    const conn = new Conn(
      { key: 'k', name: 'odd', url: base + path, timeouts: { connect: 600 } },
      { explain: (error: Error) => explainError(error, false, STRINGS.en) },
    )
    const start = performance.now()
    await assert.rejects(
      conn.connect(),
      passed('connect', 600, 'The connection was not ready within 0.6 seconds, so connecting was stopped.', '0.6초 안에 연결되지 않아서 멈췄어요.'),
    )
    assert.ok(performance.now() - start < 3000)
    assert.deepEqual([conn.state, conn.needAuth, conn.pending], ['failed', false, null])
    assert.equal(conn.error, 'The connection was not ready within 0.6 seconds, so connecting was stopped.')
    assert.deepEqual(sentMethods(conn), sent, 'and it is not tried again')
    /* What waited is closed: its request is let go, and nothing more is sent. */
    await pause(50)
    const open = conn.trace.events.filter((event: { type: string; status: number | null }) => event.type === 'http' && event.status === null)
    assert.deepEqual(open, [])
    assert.deepEqual(sentMethods(conn), sent)
    assert.equal(judge(conn.trace.events).failure, null, 'no request failed, so the sentence is the one shown')
  })
}

test('Conn: closed while the first request waits for an answer, connecting ends at once and the request is let go', async () => {
  const conn = new Conn({ key: 'k', name: 'odd', url: base + '/silent-mcp' })
  const connecting = conn.connect()
  await pause(100)
  const start = performance.now()
  conn.close()
  await assert.rejects(connecting, (error: { superseded?: boolean }) => error.superseded === true)
  assert.ok(performance.now() - start < 2000)
  assert.equal(conn.state, 'idle')
  await pause(50)
  assert.equal(conn.trace.events.find((event: { type: string }) => event.type === 'http').aborted, true)
})

test('Conn: a newer connect ends the request an earlier one waits for, and a question left open holds up no limit of the new connection', async () => {
  const conn = new Conn({ key: 'k', name: 'odd', url: base + '/silent-mcp' }, { onElicit: () => new Promise(() => {}) })
  const first = conn.connect()
  await pause(100)
  conn.server.url = base + '/mcp'
  conn.server.timeouts = { request: 300 }
  const second = conn.connect()
  await assert.rejects(first, (error: { superseded?: boolean }) => error.superseded === true)
  await second
  conn.send('tools/call', { name: 'ask_name', arguments: {} }).catch(() => {})
  await pause(100)
  await conn.connect()
  await assert.rejects(
    conn.send('tools/call', { name: 'slow', arguments: { steps: 30 } }),
    (error: { data: { limit: string } }) => error.data.limit === 'request',
  )
  conn.close()
})

test('Conn: a list not sent in time is stopped by the smaller of the two limits and says which, and each connect reads the limits again', async () => {
  const conn = await limited('/mcp', {})
  assert.equal(conn.timeouts.total, 0)
  conn.server.url = base + '/slow-mcp'
  conn.server.timeouts = { request: 5000, total: 100 }
  await assert.rejects(
    conn.connect(),
    passed('total', 100, 'The request took longer than 0.1 seconds in all, so it was stopped.', '요청에 걸린 전체 시간이 0.1초를 넘어서 멈췄어요.'),
  )
  assert.equal(conn.timeouts.total, 100)
  assert.equal(sentMethods(conn).pop(), 'notifications/cancelled', 'connecting took longer than total and went on to the lists')
  conn.close()
})

test('Conn: the connect limit is for the handshake: a list never answered after it has the limits of a request', async () => {
  const conn = new Conn(
    { key: 'k', name: 'odd', url: base + '/listless-mcp', timeouts: { connect: 900, request: 1500, total: 5000 } },
    { explain: (error: Error) => explainError(error, false, STRINGS.en) },
  )
  const connecting = conn.connect()
  connecting.catch(() => {})
  await pause(1200)
  assert.equal(conn.state, 'connecting')
  const sentence = 'Nothing came from the server for 1.5 seconds, so the request was stopped.'
  await assert.rejects(connecting, passed('request', 1500, sentence, '1.5초 동안 서버에서 응답이 없어 요청을 멈췄어요.'))
  assert.deepEqual([conn.state, conn.error], ['failed', sentence])
  conn.close()
})

test('Conn: each page of a list has the limits to itself, so a long list is not cut off', async () => {
  for (const timeouts of [{ request: 800 }, { total: 800 }]) {
    const conn = new Conn({ key: 'k', name: 'odd', url: base + '/paged-mcp', timeouts })
    const start = performance.now()
    const live = await conn.connect()
    assert.deepEqual(
      live.tools.map((tool: { name: string }) => tool.name),
      ['tool_1', 'tool_2', 'tool_3'],
    )
    assert.ok(performance.now() - start > 850, 'all of them took longer than the limit')
    conn.close()
  }
})

for (const [how, timeouts, end, ended] of [
  ['past the connect limit', { connect: 400 }, () => {}, (error: { data?: { limit?: string } }) => error.data?.limit === 'connect'],
  ['closed', {}, (conn: Conn) => conn.close(), (error: { superseded?: boolean }) => error.superseded === true],
] as [string, object, (conn: Conn) => void, (error: object) => boolean][]) {
  test('Conn: ' + how + ' while the code of a sign-in is exchanged, nothing is sent to the server any more', async (context) => {
    const asked: string[] = []
    let exchange = () => {}
    context.mock.method(globalThis, 'fetch', async (input: string | URL) => {
      const { pathname } = new URL(String(input))
      asked.push(pathname)
      if (pathname !== '/token') return oauthDocument(pathname) || new Response('', { status: 404 })
      await new Promise<void>((resolve) => (exchange = resolve))
      return Response.json({ access_token: 'just-in-time', token_type: 'Bearer' })
    })
    const provider = memoryProvider('https://inspector.example/')
    Object.assign(provider.mem, { client: { client_id: 'client-1' }, verifier: 'the-verifier', discovery: { authorizationServerUrl: 'https://a.example' } })
    const conn = new Conn({ key: 'k', name: 'a', url: 'https://a.example/mcp', timeouts }, { authProvider: () => provider })
    const connecting = conn.connect({ oauth: true, callback: new URLSearchParams('code=abc') }).catch((error: object) => error)
    for (let i = 0; i < 40 && !asked.includes('/token'); i++) await pause(5)
    end(conn)
    /* Past the limit it ends with the code still on its way; closed, once that is back. */
    if (how !== 'closed') assert.ok(ended((await connecting) as object))
    exchange()
    assert.ok(ended((await connecting) as object))
    await pause(50)
    assert.ok((provider.mem.tokens as { access_token: string }).access_token, 'the code was exchanged')
    assert.deepEqual(
      asked.filter((pathname) => pathname === '/mcp'),
      [],
    )
    conn.close()
  })
}

test('Conn: receives progress and can cancel a request', async () => {
  const conn = new Conn({ key: 'k', name: 'local', url: base + '/mcp' })
  await conn.connect()
  const seen: number[] = []
  const result = await conn.send(
    'tools/call',
    { name: 'slow', arguments: { steps: 3 } },
    { onprogress: (progressUpdate: { progress: number }) => seen.push(progressUpdate.progress) },
  )
  assert.equal(result.content[0].text, 'done')
  assert.deepEqual(seen, [1, 2, 3])
  const abortController = new AbortController()
  const pending = conn.send('tools/call', { name: 'slow', arguments: { steps: 50 } }, { signal: abortController.signal })
  setTimeout(() => abortController.abort(), 60)
  await assert.rejects(pending)
  assert.ok(
    conn.log.some((entry: { method: string }) => entry.method === 'notifications/cancelled'),
    'the cancel notification goes to the server',
  )
  conn.close()
})

for (const path of ['/mcp', '/modern-mcp']) {
  test(`Conn: send() tells onSent of each request it sends, by the seq of its event in the trace (${path})`, async () => {
    const conn = new Conn({ key: 'k', name: 'local', url: base + path }, { onElicit: async () => ({ action: 'accept', content: { name: 'Ada' } }) })
    await conn.connect()
    const eventOf = (seq: number) => conn.trace.events.find((event: { seq: number }) => event.seq === seq)
    /* Two alike at once: each is told of its own, which its own answer is tied to. */
    const alike = { name: 'echo', arguments: { text: 'alike' } }
    const told: number[][] = [[], []]
    await Promise.all(told.map((seqs) => conn.send('tools/call', alike, { onSent: (seq: number) => seqs.push(seq) })))
    assert.deepEqual(
      told.map((seqs) => seqs.length),
      [1, 1],
    )
    assert.notEqual(told[0][0], told[1][0])
    for (const [seq] of told) {
      const sent = eventOf(seq)
      assert.deepEqual([sent.type, sent.dir, sent.method, sent.message.params.name], ['rpc', 'out', 'tools/call', 'echo'])
      assert.deepEqual([eventOf(sent.reply).to, eventOf(sent.reply).id, eventOf(sent.http).type], [seq, sent.id, 'http'])
    }
    assert.notEqual(eventOf(told[0][0]).id, eventOf(told[1][0]).id)
    /* The other requests the same way, each by the method it goes out as. */
    const sentAs = async (method: string, params?: Record<string, unknown>) => {
      const seqs: number[] = []
      await conn.send(method, params, { onSent: (seq: number) => seqs.push(seq) })
      return seqs.map((seq) => eventOf(seq).method)
    }
    assert.deepEqual(await sentAs('prompts/get', { name: 'greet', arguments: { lang: 'korean' } }), ['prompts/get'])
    assert.deepEqual(await sentAs('resources/read', { uri: 'test://clock' }), ['resources/read'])
    assert.deepEqual(await sentAs('completion/complete', { ref: { type: 'ref/prompt', name: 'greet' }, argument: { name: 'lang', value: 'ko' } }), [
      'completion/complete',
    ])
    assert.deepEqual(await sentAs('ping'), [path === '/mcp' ? 'ping' : 'server/discover'])
    /* A call the server asks a question in: every request the call takes, and not the page's answer to the question. */
    const rounds = await sentAs('tools/call', { name: 'ask_name', arguments: {} })
    assert.ok(rounds.length >= 1 && rounds.every((method) => method === 'tools/call'), String(rounds))
    /* One that is cancelled: the request, and not the notice that cancels it, which goes out with it. */
    const seqs: number[] = []
    const abortController = new AbortController()
    const pending = conn.send(
      'tools/call',
      { name: 'slow', arguments: { steps: 50 } },
      { signal: abortController.signal, onSent: (seq: number) => seqs.push(seq) },
    )
    setTimeout(() => abortController.abort(), 60)
    await assert.rejects(pending)
    assert.deepEqual(
      seqs.map((seq) => eventOf(seq).method),
      ['tools/call'],
    )
    conn.close()
  })
}

test('Conn: when the server asks for input, the hooks.onElicit answer goes back', async () => {
  let asked: { message?: string } = {}
  let askSignal: unknown = null
  const conn = new Conn(
    { key: 'k', name: 'local', url: base + '/mcp' },
    {
      onElicit: async (_conn: unknown, params: { message?: string }, signal?: AbortSignal) => {
        asked = params
        askSignal = signal
        return { action: 'accept', content: { name: 'Ada' } }
      },
    },
  )
  await conn.connect()
  const result = await conn.send('tools/call', { name: 'ask_name', arguments: {} })
  assert.equal(asked.message, 'What is your name?')
  assert.ok(askSignal instanceof AbortSignal, 'the question comes with the signal that ends it when the server takes it back')
  assert.deepEqual(JSON.parse(result.content[0].text), { action: 'accept', content: { name: 'Ada' } })
  conn.close()
})

test('Conn: a list_changed notification calls hooks.onListsChanged and the new list is fetched', async () => {
  let changed = 0
  const conn = new Conn(
    { key: 'k', name: 'local', url: base + '/mcp' },
    {
      onListsChanged: () => {
        changed++
      },
    },
  )
  await conn.connect()
  await conn.send('tools/call', { name: 'add_tool', arguments: {} })
  for (let attempt = 0; attempt < 40 && !changed; attempt++) await new Promise((resolve) => setTimeout(resolve, 25))
  assert.ok(changed > 0)
  assert.ok((await conn.lists()).tools.some((tool: { name: string }) => tool.name === 'added'))
  conn.close()
})

test('Conn: a server that needs auth sets needAuth, and connects with a header token', async () => {
  const locked = new Conn({ key: 'k', name: 'locked', url: base + '/locked' }, { explain: () => 'This server needs authentication.' })
  await assert.rejects(locked.connect())
  assert.equal(locked.state, 'failed')
  assert.equal(locked.needAuth, true)
  assert.equal(locked.error, 'This server needs authentication.')

  const noKey = new Conn({ key: 'k', name: 'token', url: base + '/token' })
  await assert.rejects(noKey.connect())
  assert.equal(noKey.needAuth, true)
  const withKey = new Conn({ key: 'k', name: 'token', url: base + '/token', headers: { 'X-Test-Key': 'secret' } })
  const live = await withKey.connect()
  assert.equal(live.info.serverInfo.name, 'mcpi-test')
  withKey.close()
})

test('Conn: an unreachable address fails and is not read as needing auth', async () => {
  const conn = new Conn({ key: 'k', name: 'dead', url: 'http://127.0.0.1:9/mcp' })
  await assert.rejects(conn.connect())
  assert.equal(conn.state, 'failed')
  assert.equal(conn.needAuth, false)
})

test('Conn: OAuth with PKCE end to end: 401, authorization redirect, code for token, connect', async () => {
  const provider = memoryProvider('https://inspector.example/')
  const server = { key: 'k', name: 'oauth', url: base + '/oauth-mcp' }
  const hooks = { authProvider: () => provider, hasTokens: () => !!provider.mem.tokens }

  /* 1. Without a token the server asks for authentication. */
  const first = new Conn(server, { hasTokens: () => false })
  await assert.rejects(first.connect())
  assert.equal(first.needAuth, true)

  /* 2. The OAuth button: discover metadata, register a client, redirect with a PKCE challenge. */
  const second = new Conn(server, hooks)
  await assert.rejects(second.connect({ oauth: true }))
  const went = new URL(provider.went)
  assert.equal(went.origin + went.pathname, base + '/oauth-as/authorize')
  assert.equal(went.searchParams.get('code_challenge_method'), 'S256')
  assert.ok(went.searchParams.get('code_challenge'))
  assert.equal(went.searchParams.get('redirect_uri'), 'https://inspector.example/')
  assert.equal(went.searchParams.get('client_id'), 'client-1')
  assert.equal(oauth.registered, 1)
  assert.ok(provider.mem.verifier, 'the verifier is saved')

  /* 3. The person approves and the authorization server sends a code back to the page. */
  const back = await fetch(provider.went, { redirect: 'manual' })
  const callback = new URL(back.headers.get('location')!).searchParams
  assert.equal(callback.get('code'), 'code-1')

  /* 4. Back on the page: exchange the code for a token and connect. */
  const third = new Conn(server, hooks)
  const live = await third.connect({ oauth: true, callback })
  assert.equal(third.state, 'connected')
  assert.equal(live.info.serverInfo.name, 'mcpi-test')
  assert.equal((provider.mem.tokens as { access_token: string }).access_token, 'good-token')
  assert.equal(oauth.tokenCalls, 1)
  third.close()

  /* 5. With a token, Reconnect does not go through OAuth again. */
  const fourth = new Conn(server, hooks)
  await fourth.connect()
  assert.equal(fourth.state, 'connected')
  assert.equal(oauth.tokenCalls, 1)
  fourth.close()

  /* 6. Once the token is no longer taken, the refresh token gets another: no second trip to the authorization server. */
  oauth.expired = true
  try {
    const wentBefore = provider.went
    const fifth = new Conn(server, hooks)
    await fifth.connect()
    assert.equal(fifth.state, 'connected')
    assert.equal(oauth.refreshed, 1)
    assert.equal((provider.mem.tokens as { access_token: string }).access_token, 'good-token-2')
    assert.equal(provider.went, wentBefore, 'nobody was sent to sign in again')
    fifth.close()
  } finally {
    oauth.expired = false
  }
})

test('Conn: a server with no dynamic client registration says so in the error', async () => {
  const provider = memoryProvider('https://inspector.example/')
  const conn = new Conn({ key: 'k', name: 'nodcr', url: base + '/nodcr-mcp' }, { authProvider: () => provider, explain: (error: Error) => error.message })
  await assert.rejects(conn.connect({ oauth: true }))
  assert.match(conn.error, /dynamic client registration/i)
  assert.equal(provider.went, '', 'no authorization redirect')
})

test('Conn: a client made beforehand is not sent to another authorization server that the server names later', async () => {
  const items = new Map<string, string>()
  const storage = {
    getItem: (key: string) => (items.has(key) ? items.get(key)! : null),
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  }
  const went: string[] = []
  const auth = oauthStore({
    kept: openKept({ prefix: 'p', local: storage, session: storage }).kept,
    oauth: {},
    page: { origin: 'https://inspector.example', pathname: '/', assign: (url: string) => went.push(url) },
  })
  const server = { key: 'k', name: 'nodcr', url: base + '/nodcr-mcp', oauthClient: { id: 'given-1', scope: '', secret: true }, clientSecret: 's3cret' }
  const signIn = async (lang: 'en' | 'ko') => {
    const conn = new Conn(server, {
      authProvider: (asked: typeof server) => auth.provider(asked),
      explain: (error: Error) => explainError(error, true, STRINGS[lang]),
    })
    /* As the page does when the sign-in button is pressed: the authorization server is looked up again. */
    auth.startSignIn(server)
    await assert.rejects(conn.connect({ oauth: true }))
    conn.close()
    return conn
  }
  /* The first sign-in leaves for the server's own authorization server, with the client. */
  await signIn('en')
  assert.equal(went.length, 1)
  assert.match(went[0], new RegExp('^' + base + '/nodcr-as/authorize\\?.*client_id=given-1'))
  oauth.moved = true
  try {
    const english = `This OAuth client was first used with ${base}/nodcr-as, and the server now names ${base}/moved-as as its authorization server, so the client was not sent there. To use it with ${base}/moved-as, clear the client ID and type it again.`
    const korean = `이 OAuth 클라이언트는 ${base}/nodcr-as에서 처음 사용했는데, 서버가 지금은 ${base}/moved-as를 인가 서버로 알리고 있어 클라이언트를 보내지 않았어요. ${base}/moved-as에서 쓰려면 Client ID를 지웠다가 다시 입력해 주세요.`
    const stopped = await signIn('en')
    assert.equal(stopped.error, english)
    assert.equal((await signIn('ko')).error, korean)
    /* Debug says the same, at the step where the client is chosen, and not that the authorization server registers no clients. */
    const failure = judge(stopped.trace.events).failure!
    assert.deepEqual([failure.step, failure.hint], ['register', { code: 'clientMoved', was: base + '/nodcr-as', now: base + '/moved-as' }])
    assert.deepEqual(failureText(failure, { lang: 'en' }), { title: 'OAuth stopped at step 4, Client registration.', detail: english })
    assert.equal(failureText(failure, { lang: 'ko' })!.detail, korean)
    assert.ok(toLog(stopped.trace.events).includes(`✕ client made beforehand not sent: first used with ${base}/nodcr-as, asked for by ${base}/moved-as`))
    assert.equal(went.length, 1, 'the page did not leave for the other authorization server')
    assert.deepEqual(oauth.movedAsked, [], 'which was asked for nothing but its metadata')
    /* The client ID cleared and typed again: the sign-in goes to the server named now. */
    auth.unbindClient(server)
    await signIn('en')
    assert.equal(went.length, 2)
    assert.match(went[1], new RegExp('^' + base + '/moved-as/authorize\\?.*client_id=given-1'))
  } finally {
    oauth.moved = false
    oauth.movedAsked.length = 0
  }
})

test('Conn: initialize carries clientInfo from the hooks, or the default', async () => {
  const mine = new Conn({ key: 'k', name: 'local', url: base + '/mcp' }, { clientInfo: { name: 'my-site', version: '9.9.9' } })
  await mine.connect()
  assert.deepEqual(mine.log.find((entry: { method: string }) => entry.method === 'initialize').request.params.clientInfo, { name: 'my-site', version: '9.9.9' })
  mine.close()
  const plain = new Conn({ key: 'k', name: 'local', url: base + '/mcp' })
  await plain.connect()
  assert.equal(plain.log.find((entry: { method: string }) => entry.method === 'initialize').request.params.clientInfo.name, CLIENT_INFO.name)
  plain.close()
})

test('Conn: a page that opens screens says so in initialize (MCP Apps), and a page that does not leaves it out', async () => {
  const withScreens = new Conn({ key: 'k', name: 'local', url: base + '/mcp' }, { apps: true })
  await withScreens.connect()
  const capabilities = (conn: Conn) => conn.log.find((entry: { method: string }) => entry.method === 'initialize').request.params.capabilities
  assert.deepEqual(capabilities(withScreens).extensions, { [APP_EXTENSION]: { mimeTypes: [APP_MIME] } })
  assert.deepEqual(capabilities(withScreens).elicitation, { form: {}, url: {} })
  withScreens.close()
  const plain = new Conn({ key: 'k', name: 'local', url: base + '/mcp' })
  await plain.connect()
  assert.equal(capabilities(plain).extensions, undefined)
  plain.close()
})

/* What the person writes in the sampling box goes back as the model's reply: the way a 2025 server asks, and the 2026-07-28 way. */
for (const path of ['/sample-mcp', '/sample-modern-mcp']) {
  test('Conn: a server that asks for a model reply gets the hooks.onSample answer (' + path + ')', async () => {
    let asked: Record<string, unknown> = {}
    let askSignal: unknown = null
    const reply = { role: 'assistant', content: { type: 'text', text: 'Blank dashboard on Safari 18.' }, model: 'mcp-inspector-web', stopReason: 'endTurn' }
    const conn = new Conn(
      { key: 'k', name: 'local', url: base + path },
      {
        onSample: async (_conn: unknown, params: Record<string, unknown>, signal?: AbortSignal) => {
          asked = params
          askSignal = signal
          return reply
        },
      },
    )
    await conn.connect()
    const result = await conn.send('tools/call', { name: 'ask_model', arguments: {} })
    assert.deepEqual(asked.messages, SAMPLE_REQUEST.messages)
    assert.equal(asked.systemPrompt, SAMPLE_REQUEST.systemPrompt)
    assert.equal(asked.maxTokens, 200)
    assert.deepEqual(asked.modelPreferences, SAMPLE_REQUEST.modelPreferences)
    assert.ok(askSignal instanceof AbortSignal, 'the request comes with the signal that ends it when the server takes it back')
    assert.deepEqual(JSON.parse(result.content[0].text), reply)
    conn.close()
  })
}

test('Conn: a refused sampling request reaches the server as an error', async () => {
  const conn = new Conn(
    { key: 'k', name: 'local', url: base + '/sample-mcp' },
    {
      onSample: async () => {
        throw new Error('The person declined to answer.')
      },
    },
  )
  await conn.connect()
  const failed = await conn.send('tools/call', { name: 'ask_model', arguments: {} }).then(
    (result: { isError?: boolean; content: { text: string }[] }) => (result.isError ? result.content[0].text : 'answered ' + JSON.stringify(result)),
    (error: Error) => error.message,
  )
  assert.match(failed, /declined/)
  conn.close()
})

test('Conn: a sampling request the server takes back ends its signal', async () => {
  let ended: Promise<void> = Promise.resolve()
  const conn = new Conn(
    { key: 'k', name: 'local', url: base + '/sample-mcp' },
    {
      onSample: (_conn: unknown, _params: unknown, signal: AbortSignal) =>
        new Promise((_resolve, reject) => {
          ended = new Promise((done) => signal.addEventListener('abort', () => done(), { once: true }))
          signal.addEventListener('abort', () => reject(new Error('taken back')), { once: true })
        }),
    },
  )
  await conn.connect()
  const result = await conn.send('tools/call', { name: 'ask_model_withdrawn', arguments: { later: 100 } })
  await ended
  assert.equal(result.content[0].text, 'withdrawn')
  conn.close()
})

test('Conn: sampling is declared only with hooks.onSample', async () => {
  const capabilities = (conn: Conn) => conn.log.find((entry: { method: string }) => entry.method === 'initialize').request.params.capabilities
  const sampling = new Conn({ key: 'k', name: 'local', url: base + '/mcp' }, { onSample: async () => ({}) })
  await sampling.connect()
  assert.deepEqual(capabilities(sampling).sampling, {})
  sampling.close()
  const plain = new Conn({ key: 'k', name: 'local', url: base + '/mcp' })
  await plain.connect()
  assert.equal(capabilities(plain).sampling, undefined)
  plain.close()
})

test('an unknown method is refused, not sent as a ping', async () => {
  const conn = new Conn({ key: 'k', name: 'local', url: 'http://localhost:1/mcp' }, {})
  conn.client = {} as never
  await assert.rejects(conn.send('tools/lsit', {}), /Unknown method: tools\/lsit/)
})

test('Conn: a header token goes to the MCP server only, never with the OAuth requests', async () => {
  const provider = memoryProvider('http://app.example/')
  const conn = new Conn({ key: 'k', url: base + '/oauth-mcp', headers: { 'X-Test-Key': 'header-secret' } }, { authProvider: () => provider })
  await conn.connect({ oauth: true }).catch(() => {})
  conn.close()
  const sent = conn.trace.events
    .filter((event: { type: string }) => event.type === 'http')
    .map((event: { kind: string; reqHeaders: Record<string, string> }) => [event.kind, 'x-test-key' in event.reqHeaders])
  assert.deepEqual(
    sent.filter(([kind]: [string]) => kind === 'mcp').map(([, has]: [string, boolean]) => has),
    [true],
    'the MCP server gets it',
  )
  for (const [kind, has] of sent) if (kind !== 'mcp') assert.equal(has, false, kind + ' request has no header token')
  assert.ok(
    sent.some(([kind]: [string]) => kind === 'register'),
    'the OAuth requests did run',
  )
})

/* ---- the two ways of speaking the protocol: 2026-07-28 (server/discover) and the 2025 way (initialize) ---- */

const everything = async (path: string) => {
  let changed = 0
  let asked: { message?: string } | null = null
  const conn = new Conn(
    { key: 'k', name: 'local', url: base + path },
    {
      onListsChanged: () => {
        changed++
      },
      onElicit: async (_conn: unknown, params: { message?: string }) => {
        asked = params
        return { action: 'accept', content: { name: 'Ada' } }
      },
    },
  )
  const live = await conn.connect()
  const out: Record<string, unknown> = {
    era: conn.era,
    version: live.info.protocolVersion,
    infoEra: live.info.era,
    server: live.info.serverInfo.name,
    instructions: live.info.instructions,
    tools: live.tools.length,
  }
  out.echo = (await conn.send('tools/call', { name: 'echo', arguments: { text: 'hi' } })).content[0].text
  out.asked = JSON.parse((await conn.send('tools/call', { name: 'ask_name', arguments: {} })).content[0].text)
  out.question = asked && (asked as { message?: string }).message
  const seen: number[] = []
  await conn.send(
    'tools/call',
    { name: 'slow', arguments: { steps: 2 } },
    { onprogress: (progressUpdate: { progress: number }) => seen.push(progressUpdate.progress) },
  )
  out.progress = seen
  await conn.send('ping')
  out.ping = typeof conn.lastMs
  out.complete = (
    await conn.send('completion/complete', { ref: { type: 'ref/prompt', name: 'greet' }, argument: { name: 'lang', value: 'ko' } })
  ).completion.values
  const abortController = new AbortController()
  const pending = conn.send('tools/call', { name: 'slow', arguments: { steps: 50 } }, { signal: abortController.signal })
  setTimeout(() => abortController.abort(), 60)
  out.cancelled = await pending.then(
    () => false,
    () => true,
  )
  await new Promise((resolve) => setTimeout(resolve, 100))
  await conn.send('tools/call', { name: 'add_tool', arguments: {} })
  for (let attempt = 0; attempt < 40 && !changed; attempt++) await new Promise((resolve) => setTimeout(resolve, 25))
  out.changed = changed
  out.toolsAfter = (await conn.lists()).tools.length
  return { conn, out }
}
const SAME = {
  server: 'mcpi-test',
  instructions: 'test instructions',
  tools: 5,
  echo: 'hi',
  asked: { action: 'accept', content: { name: 'Ada' } },
  question: 'What is your name?',
  progress: [1, 2],
  ping: 'number',
  complete: ['korean'],
  cancelled: true,
  changed: 1,
  toolsAfter: 6,
}

test('Conn: a 2026-07-28 server is spoken to the modern way, and everything the inspector does works on it', async () => {
  const { conn, out } = await everything('/modern-mcp')
  assert.deepEqual(out, { era: 'modern', version: '2026-07-28', infoEra: 'modern', ...SAME })
  const sent = conn.trace.events
    .filter((event: { type: string; dir: string }) => event.type === 'rpc' && event.dir === 'out')
    .map((event: { method: string }) => event.method)
  assert.equal(sent[0], 'server/discover')
  assert.ok(!sent.includes('initialize') && !sent.includes('ping'), 'no initialize, and server/discover in place of ping')
  assert.ok(sent.includes('subscriptions/listen'), 'list changes come on a stream the client opens')
  assert.ok(
    !conn.trace.events.some(
      (event: { type: string; resHeaders?: Record<string, string> }) => event.type === 'http' && event.resHeaders && 'mcp-session-id' in event.resHeaders,
    ),
    'no session',
  )
  /* Subscribing to a resource is a listen stream of its own, which stays open on a server that takes subscriptions, closed on unsubscribe. */
  const subscriber = new Conn({ key: 'k', name: 'local', url: base + '/subscribe-modern-mcp' }, {})
  await subscriber.connect()
  await subscriber.send('resources/subscribe', { uri: 'test://clock' })
  await pause(100)
  assert.ok(subscriber.subs.has('test://clock') && subscriber.listens.has('test://clock'), 'still on a moment later')
  assert.equal(subscriber.endedSubs.has('test://clock'), false)
  await subscriber.send('resources/unsubscribe', { uri: 'test://clock' })
  assert.ok(!subscriber.subs.has('test://clock') && !subscriber.listens.has('test://clock'))
  assert.equal(subscriber.endedSubs.has('test://clock'), false, 'ended by the person, not by itself')
  subscriber.close()
  /* This server takes no subscriptions, and says so by leaving the resource out: it is neither on nor ended. */
  await assert.rejects(conn.send('resources/subscribe', { uri: 'test://clock' }), { code: 'NOT_SUBSCRIBED' })
  assert.deepEqual([conn.subs.size, conn.listens.has('test://clock'), conn.endedSubs.size], [0, false, 0])
  /* The 2025 request for a logging level does not exist on this revision. */
  await assert.rejects(conn.send('logging/setLevel', { level: 'info' }), /not supported/)
  conn.close()
  assert.equal(conn.listens.size, 0)
})

test('Conn: a server that speaks both ways is spoken to the modern way', async () => {
  const { conn, out } = await everything('/both-mcp')
  assert.deepEqual(out, { era: 'modern', version: '2026-07-28', infoEra: 'modern', ...SAME })
  conn.close()
})

for (const [path, version] of [
  ['/mcp', '2025-11-25'],
  ['/rev-2025-06-18-mcp', '2025-06-18'],
  ['/rev-2025-03-26-mcp', '2025-03-26'],
]) {
  test('Conn: a server at ' + version + ' is found by a probe it does not answer, then spoken to the 2025 way', async () => {
    const { conn, out } = await everything(path)
    assert.deepEqual(out, { era: 'legacy', version, infoEra: 'legacy', ...SAME })
    const sent = conn.trace.events
      .filter((event: { type: string; dir: string }) => event.type === 'rpc' && event.dir === 'out')
      .map((event: { method: string }) => event.method)
    assert.deepEqual(sent.slice(0, 3), ['server/discover', 'initialize', 'notifications/initialized'])
    assert.ok(sent.includes('ping') && !sent.includes('subscriptions/listen'))
    await conn.send('logging/setLevel', { level: 'info' })
    conn.close()
  })
}

test('Conn: with negotiation turned off, no probe is sent', async () => {
  const conn = new Conn({ key: 'k', name: 'local', url: base + '/mcp' }, { negotiation: 'legacy' })
  await conn.connect()
  assert.equal(
    conn.trace.events.some((event: { method?: string }) => event.method === 'server/discover'),
    false,
  )
  assert.equal(conn.era, 'legacy')
  conn.close()
  /* A server that speaks only the modern way cannot be reached then, and says which revisions it has. */
  const modernOnly = new Conn({ key: 'k', name: 'local', url: base + '/modern-mcp' }, { negotiation: 'legacy' })
  await assert.rejects(modernOnly.connect())
  assert.equal(modernOnly.state, 'failed')
  modernOnly.close()
})

test('Conn: close() while connecting stops that connect, which leaves the state alone and opens nothing', async () => {
  const conn = new Conn({ key: 'k', name: 'local', url: base + '/mcp' })
  const run = conn.connect()
  conn.close()
  await assert.rejects(run, (error: { superseded?: boolean }) => error.superseded === true)
  assert.equal(conn.state, 'idle')
  assert.equal(conn.client, null)
  assert.equal(conn.pending, null)
})

test('Conn: a second connect() overtakes the first: the first gives way, the second is the one in use', async () => {
  const conn = new Conn({ key: 'k', name: 'local', url: base + '/mcp' })
  const first = conn.connect()
  const second = conn.connect()
  await assert.rejects(first, (error: { superseded?: boolean }) => error.superseded === true)
  const live = await second
  assert.equal(live.tools.length, 5)
  assert.equal(conn.state, 'connected')
  const result = (await conn.send('tools/call', { name: 'echo', arguments: { text: 'still here' } })) as { content: { text: string }[] }
  assert.equal(result.content[0].text, 'still here')
  conn.close()
})

test('Conn: a failed connect overtaken by close() does not mark the connection failed', async () => {
  const conn = new Conn({ key: 'k', name: 'dead', url: 'http://127.0.0.1:9/mcp' })
  const run = conn.connect()
  conn.close()
  await assert.rejects(run, (error: { superseded?: boolean }) => error.superseded === true)
  assert.equal(conn.state, 'idle')
  assert.equal(conn.error, '')
  assert.equal(conn.failure, null)
})

test('Conn: listAll follows nextCursor page by page, and stops at 20 pages', async () => {
  const conn = new Conn({ key: 'k', name: 'x', url: 'https://x.example/mcp' })
  const asked: (string | undefined)[] = []
  const pages = async (params?: { cursor?: string }) => {
    asked.push(params && params.cursor)
    const page = Number((params && params.cursor) || 0)
    return { tools: [{ name: 't' + page }], nextCursor: page < 2 ? String(page + 1) : undefined }
  }
  assert.deepEqual(
    (await conn.listAll(pages, 'tools')).map((tool: { name: string }) => tool.name),
    ['t0', 't1', 't2'],
  )
  assert.deepEqual(asked, [undefined, '1', '2'])
  let calls = 0
  const endless = async () => {
    calls++
    return { tools: [], nextCursor: 'more' }
  }
  await conn.listAll(endless, 'tools')
  assert.equal(calls, 20, 'a server that never ends its list is not followed forever')
})

test("tap: an answer to the server's request with the same id as a request of the page's own leaves that request waiting for its own reply", async () => {
  const { tap } = await import('../src/conn.js')
  const conn = new Conn({ key: 'k', name: 'x', url: 'https://x.example/mcp' })
  const transport: { send: (message: unknown) => Promise<void>; onmessage?: (message: unknown) => void } = { send: async () => {} }
  tap(transport, conn)
  transport.onmessage = () => {}
  await transport.send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {} })
  transport.onmessage!({ jsonrpc: '2.0', id: 1, method: 'elicitation/create', params: {} })
  await transport.send({ jsonrpc: '2.0', id: 1, result: { action: 'decline' } })
  transport.onmessage!({ jsonrpc: '2.0', id: 1, result: { content: [] } })
  const call = conn.log.find((entry: { method: string }) => entry.method === 'tools/call')
  const answer = conn.log.find((entry: { method: string; dir: string }) => entry.method === 'response' && entry.dir === 'out')
  assert.deepEqual(call.response, { jsonrpc: '2.0', id: 1, result: { content: [] } })
  assert.equal(answer.response, null)
})

/* A tool that asks to open an address: what the hooks are told, and what the server gets back. */
async function visit(path: string, action: string, args: Record<string, unknown> = {}) {
  const asked: Record<string, unknown>[] = []
  const finished: string[] = []
  const conn = new Conn(
    { key: 'k', name: 'local', url: base + path },
    {
      onElicit: async (_: unknown, params: Record<string, unknown>) => {
        asked.push(params)
        return { action }
      },
      onElicitComplete: (_: unknown, elicitationId: string) => finished.push(elicitationId),
    },
  )
  await conn.connect()
  const result = await conn.send('tools/call', { name: 'visit', arguments: args })
  conn.close()
  return { asked, finished, answered: JSON.parse(result.content[0].text) }
}

test('Conn: asked to open an address, each answer reaches the server, and the server saying it is done reaches the page', async () => {
  for (const action of ['accept', 'decline', 'cancel']) {
    const { asked, answered } = await visit('/visit-mcp', action)
    assert.equal(asked[0].mode, 'url', action)
    assert.equal(asked[0].url, 'https://pay.example.com/connect?session=1', action)
    assert.equal(answered.action, action, action)
  }
  const done = await visit('/visit-mcp', 'accept', { finish: 20 })
  assert.deepEqual(done.finished, [done.asked[0].elicitationId])
})

test('Conn: the 2026-07-28 way asks for an address too, with no id to finish it by', async () => {
  const { asked, answered } = await visit('/visit-modern-mcp', 'accept')
  assert.equal(asked[0].mode, 'url')
  assert.equal(asked[0].elicitationId, undefined)
  assert.equal(answered.action, 'accept')
})

test('withScope: the 401 of the MCP server names the scope given with a client made beforehand, and nothing else changes', async () => {
  const mcpUrl = 'https://a.example/mcp'
  const answering = (status, challenge) => async () => new Response('', { status, headers: challenge === null ? {} : { 'www-authenticate': challenge } })
  const challengeOf = async (fetchFn, url = mcpUrl, scope = 'read write') =>
    (await withScope(fetchFn, mcpUrl, () => scope)(url)).headers.get('www-authenticate')
  assert.equal(
    await challengeOf(answering(401, 'Bearer resource_metadata="https://a.example/m", scope="all"')),
    'Bearer resource_metadata="https://a.example/m", scope="read write"',
    'a scope the server named is replaced',
  )
  assert.equal(
    await challengeOf(answering(401, 'Bearer resource_metadata="https://a.example/m"')),
    'Bearer resource_metadata="https://a.example/m", scope="read write"',
    'added after the other parameters',
  )
  assert.equal(
    await challengeOf(answering(401, 'Bearer scope=read, resource_metadata="https://a.example/m"')),
    'Bearer scope="read write", resource_metadata="https://a.example/m"',
    'one with no quotes is replaced too: the SDK goes by the first it finds',
  )
  assert.equal(await challengeOf(answering(401, 'Bearer')), 'Bearer scope="read write"', 'a bare Bearer takes it with a space')
  assert.equal(await challengeOf(answering(401, null)), 'Bearer scope="read write"', 'no header at all starts as Bearer')
  assert.equal(await challengeOf(answering(401, 'Bearer'), mcpUrl, 'a"b\\c'), 'Bearer scope="abc"', 'quotes and backslashes are taken out')
  assert.equal(await challengeOf(answering(401, 'Bearer scope="all"'), mcpUrl, ''), 'Bearer scope="all"', 'no scope given: left as it came')
  assert.equal(await challengeOf(answering(403, 'Bearer scope="all"')), 'Bearer scope="all"', 'only a 401')
  assert.equal(
    await challengeOf(answering(401, 'Bearer scope="all"'), 'https://auth.example/token'),
    'Bearer scope="all"',
    'only the MCP server, not another address',
  )
})

/* ---- a server that answers the probe (server/discover) with something that is no answer ---- */

const sentMethods = (conn: Conn) =>
  [...conn.log]
    .reverse()
    .filter((entry: { dir: string }) => entry.dir === 'out')
    .map((entry: { method: string }) => entry.method)
const postsTo = (path: string) => odd.seen.filter((request) => request.path === path && request.method === 'POST').length

for (const way of ['403', '500', 'html', 'empty', 'broken', 'json']) {
  test('Conn: a 2025 server that answers the probe with ' + way + ' is asked once more with initialize, in the same run of Debug', async () => {
    const conn = new Conn({ key: 'k', name: 'odd', url: base + '/probe-' + way + '-mcp' })
    const live = await conn.connect()
    assert.equal(conn.state, 'connected')
    assert.equal(conn.era, 'legacy')
    assert.equal(live.info.protocolVersion, '2025-11-25')
    assert.deepEqual(sentMethods(conn).slice(0, 3), ['server/discover', 'initialize', 'notifications/initialized'])
    assert.equal((await conn.send('tools/call', { name: 'echo', arguments: { text: 'hello' } })).content[0].text, 'hello')
    /* Both tries are rows, the probe as what it was and not as a failure. */
    const events = conn.trace.events
    const asked = events.filter((event: { type: string; method: string }) => event.type === 'http' && event.method === 'POST').slice(0, 2)
    assert.deepEqual(
      asked.map((event: { rpc: { method: string }[]; status: number }) => [event.rpc[0].method, event.status]),
      [
        ['server/discover', /^\d+$/.test(way) ? Number(way) : 200],
        ['initialize', 200],
      ],
    )
    const protocol = protocolOf(events)
    assert.deepEqual([protocol.era, protocol.version, protocol.fellBack], ['legacy', '2025-11-25', true])
    const judged = judge(events)
    assert.equal(judged.failure, null)
    assert.equal(judged.level(asked[0]), 'info')
    conn.close()
  })
}

for (const status of [403, 500]) {
  test('Conn: a server that answers everything with ' + status + ' is tried twice, never more, and the failure is the last one', async () => {
    const path = '/all-' + status + '-mcp'
    const before = postsTo(path)
    const conn = new Conn({ key: 'k', name: 'odd', url: base + path })
    await assert.rejects(conn.connect(), (error: { data?: { status?: number } }) => error.data?.status === status)
    assert.equal(conn.state, 'failed')
    assert.equal(conn.needAuth, false)
    assert.deepEqual(sentMethods(conn), ['server/discover', 'initialize'])
    assert.equal(postsTo(path) - before, 2)
    assert.deepEqual(judge(conn.trace.events).failure!.hint.status, status)
  })
}

test('Conn: no second try when nothing answered, when sign-in is needed, or when the page asked for the 2025 way itself', async () => {
  const dead = new Conn({ key: 'k', name: 'dead', url: 'http://127.0.0.1:9/mcp' })
  await assert.rejects(dead.connect())
  assert.deepEqual(sentMethods(dead), ['server/discover'])
  const locked = new Conn({ key: 'k', name: 'locked', url: base + '/locked' })
  await assert.rejects(locked.connect())
  assert.deepEqual(sentMethods(locked), ['server/discover'])
  /* The probe was answered as an earlier server does, and initialize was then refused: that was the 2025 way already. */
  const refused = new Conn({ key: 'k', name: 'odd', url: base + '/init-403-mcp' })
  await assert.rejects(refused.connect(), (error: { data?: { status?: number } }) => error.data?.status === 403)
  assert.deepEqual(sentMethods(refused), ['server/discover', 'initialize'])
  const legacy = new Conn({ key: 'k', name: 'odd', url: base + '/all-500-mcp' }, { negotiation: 'legacy' })
  await assert.rejects(legacy.connect())
  assert.deepEqual(sentMethods(legacy), ['initialize'])
})

test('Conn: an initialize refused for its scope is not gone through a second time, and no token is renewed for it by itself', async (context) => {
  const asked: string[] = []
  context.mock.method(globalThis, 'fetch', async (input: string | URL, init: RequestInit = {}) => {
    const { pathname } = new URL(String(input))
    const body = oauthDocument(pathname)
    if (body) return body
    asked.push(pathname === '/token' ? 'token' : JSON.parse(String(init.body)).method)
    if (pathname === '/token') return Response.json({ access_token: 'renewed', refresh_token: 'refresh-2', token_type: 'Bearer', scope: 'write' })
    if (asked.at(-1) === 'server/discover') return new Response('', { status: 404 })
    return new Response('', { status: 403, headers: { 'www-authenticate': 'Bearer error="insufficient_scope", scope="write"' } })
  })
  const provider = memoryProvider('https://inspector.example/')
  Object.assign(provider.mem, {
    client: { client_id: 'client-1' },
    tokens: { access_token: 'first', refresh_token: 'refresh-1', token_type: 'Bearer', scope: 'write' },
  })
  const conn = new Conn({ key: 'k', name: 'a', url: 'https://a.example/mcp' }, { authProvider: () => provider, hasTokens: () => true })
  /* The sign-in for that scope is the person's to start: the SDK does not go for one, and the server waits for it. */
  await assert.rejects(conn.connect(), (error: { requiredScope: string }) => error.requiredScope === 'write')
  assert.deepEqual(asked, ['server/discover', 'initialize'])
  assert.equal(conn.needAuth, true)
})

test('probeRefused: only an answer that says nothing of the protocol, never a network or CORS failure, a timeout or a sign-in', () => {
  const failed = (more: object) => ({ code: 'ERA_NEGOTIATION_FAILED', ...more })
  assert.equal(probeRefused({ code: 'CLIENT_HTTP_FORBIDDEN', data: { status: 403 } }), true)
  assert.equal(probeRefused(failed({ data: { status: 503 } })), true)
  assert.equal(probeRefused(failed({ cause: { code: 'CLIENT_HTTP_UNEXPECTED_CONTENT' } })), true)
  assert.equal(probeRefused(failed({ cause: new SyntaxError('Unexpected end of JSON input') })), true)
  assert.equal(probeRefused(failed({ cause: new TypeError('Failed to fetch') })), false)
  assert.equal(probeRefused(failed({ cause: new Error('Connection closed during the version negotiation probe') })), false)
  assert.equal(probeRefused(failed({})), false)
  assert.equal(probeRefused({ code: 'REQUEST_TIMEOUT', data: { timeout: 60000 } }), false)
  assert.equal(probeRefused({ code: 'CLIENT_HTTP_AUTHENTICATION', data: { status: 401 } }), false)
  for (const nothing of [null, undefined, 'text', new TypeError('Failed to fetch')]) assert.equal(probeRefused(nothing), false)
})

/* As they leave the page, below everything that records or adds to them. */
test('Conn: header tokens stay out of the OAuth requests, and no request asks for cookies', async (context) => {
  const real = globalThis.fetch
  const sent: { url: string; headers: Headers; credentials?: string }[] = []
  context.mock.method(globalThis, 'fetch', (input: string | URL, init: RequestInit = {}) => {
    sent.push({ url: String(input), headers: new Headers(init.headers), credentials: init.credentials })
    return real(input, init)
  })
  const provider = memoryProvider('http://127.0.0.1:9/callback')
  const conn = new Conn({ key: 'k', name: 'local', url: base + '/oauth-mcp', headers: { 'X-Team': 'ops' } }, { authProvider: () => provider })
  await assert.rejects(conn.connect({ oauth: true }))
  const own = sent.filter(({ url }) => url === base + '/oauth-mcp')
  const others = sent.filter(({ url }) => url !== base + '/oauth-mcp')
  assert.ok(own.length >= 1)
  assert.ok(others.some(({ url }) => url.includes('/.well-known/')) && others.some(({ url }) => /register/.test(url)), others.map(({ url }) => url).join(' '))
  for (const { headers } of own) assert.equal(headers.get('x-team'), 'ops')
  for (const { url, headers } of others) assert.equal(headers.get('x-team'), null, url)
  for (const { url, credentials } of sent) assert.equal(credentials, undefined, url)
})

test('Conn: failure is the error that ended connecting, and is gone once it connects', async () => {
  const conn = new Conn({ key: 'k', name: 'odd', url: base + '/all-500-mcp' })
  assert.equal(conn.failure, null)
  const error = await conn.connect().catch((failure: unknown) => failure)
  assert.equal(conn.failure, error)
  conn.server.url = base + '/mcp'
  await conn.connect()
  assert.deepEqual([conn.state, conn.error, conn.failure], ['connected', '', null])
  conn.close()
})

test('secretMarksOf: what a person marked, the header values not marked, and those of a site, which nobody was asked about', () => {
  const headers = { 'x-pin': '4815', 'x-region': 'en' }
  assert.deepEqual(secretMarksOf({ custom: true, headers, plainHeaders: ['x-region'], clientSecret: 'c1' }), {
    marked: ['4815', 'c1'],
    plain: ['en'],
    given: [],
  })
  assert.deepEqual(secretMarksOf({ custom: true, headers }), { marked: ['4815', 'en'], plain: [], given: [] })
  assert.deepEqual(secretMarksOf({ headers, clientSecret: 'c1' }), { marked: ['c1'], plain: [], given: ['4815', 'en'] }, 'the headers of a site have no check')
  assert.deepEqual(secretMarksOf({ custom: true, headers: null }), { marked: [], plain: [], given: [] })
})

test('secretMarksOf: a header of a site that Debug shows as it is (Accept) is no secret', () => {
  const headers = { Accept: 'application/json', 'X-Key': 'site-key-77' }
  assert.deepEqual(secretMarksOf({ headers }).given, ['site-key-77'])
})

test('a header the site gave is hidden also where a sign-in took its place, and it was never sent', () => {
  const server = { key: 'k', url: 'https://s.example/mcp', headers: { Authorization: 'Bearer site-key-9f8a' } }
  const conn = new Conn(server, { authProvider: () => ({}), hasTokens: () => true, onChange() {}, onLog() {}, explain: String })
  conn.markSecrets()
  assert.equal(conn.trace.scrub('expected site-key-9f8a'), 'expected [REDACTED]')
})

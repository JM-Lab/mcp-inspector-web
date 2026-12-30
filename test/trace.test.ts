/*
 * The connection trace (src/trace.js): what each request is, that no secret is kept, how the OAuth flow is judged,
 * a request with no answer, and keeping a sign-in across the redirect. The flow tests run Conn against the local server.
 */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
  createTrace,
  judge,
  rowsOf,
  secretHider,
  requestTrace,
  protocolOf,
  revisionLevel,
  toLog,
  toCurl,
  hiddenEvent,
  hiddenIn,
  hintCodeOfReach,
  noAnswerHint,
  masked,
  maskedMessage,
  maskedUrl,
  kindOf,
  tripStore,
  wordOf,
  HIDE,
  secretsInUrl,
} from '../src/trace.js'
import { failureText, STRINGS } from '../src/debug.js'
import { Conn } from '../src/conn.js'
import { historyEntry } from '../src/history.js'
import { headerText } from '../src/mirror-headers.js'
import { startMcpServer } from './support/mcp-server.ts'
import { cpuTime } from './support/cpu-time.ts'

let base = ''
let stop = () => {}
before(async () => {
  const server = await startMcpServer()
  base = server.base
  stop = server.close
})
after(() => stop())

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })

test('maskedUrl and masked: secrets replaced by name, the rest kept as it was', () => {
  assert.equal(
    maskedUrl('https://a.example/cb?code=abc123&state=xyz&iss=https%3A%2F%2Fas'),
    'https://a.example/cb?code=' + HIDE + '&state=' + HIDE + '&iss=https%3A%2F%2Fas',
  )
  assert.equal(
    maskedUrl('https://a.example/authorize?client_id=c1&code_challenge=XYZ'),
    'https://a.example/authorize?client_id=c1&code_challenge=XYZ',
    'a PKCE challenge is public',
  )
  assert.deepEqual(masked({ access_token: 'at', nested: { refresh_token: 'rt', ok: 1 }, list: [{ client_secret: 's' }], code_verifier: 'v', empty: '' }), {
    access_token: HIDE,
    nested: { refresh_token: HIDE, ok: 1 },
    list: [{ client_secret: HIDE }],
    code_verifier: HIDE,
    empty: '',
  })
})

test('kindOf: the MCP server, metadata, registration, token', () => {
  const mcp = 'https://s.example/mcp'
  assert.equal(kindOf('POST', mcp, '{"jsonrpc":"2.0"}', mcp), 'mcp')
  assert.equal(kindOf('GET', 'https://s.example/.well-known/oauth-protected-resource/mcp', undefined, mcp), 'resource')
  assert.equal(kindOf('GET', 'https://as.example/.well-known/oauth-authorization-server', undefined, mcp), 'server')
  assert.equal(kindOf('GET', 'https://as.example/.well-known/openid-configuration', undefined, mcp), 'server')
  assert.equal(kindOf('POST', 'https://as.example/register', '{"redirect_uris":["x"]}', mcp), 'register')
  assert.equal(kindOf('POST', 'https://as.example/token', 'grant_type=authorization_code&code=x', mcp), 'token')
  assert.equal(kindOf('GET', 'https://other.example/', undefined, mcp), 'other')
})

test('the traced fetch records a request and its answer, hands the response back untouched, and keeps no secret', async () => {
  const fake = async () =>
    json(200, { access_token: 'example-access-1', refresh_token: 'example-refresh-2', token_type: 'Bearer', note: 'echo example-access-1' })
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: fake })
  const res = await trace.fetch('https://as.example/token', {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'authorization_code', code: 'code-SECRET-3', code_verifier: 'ver-SECRET-4', client_id: 'c1' }),
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-api-key': 'key-SECRET-5' },
  })
  assert.equal((await res.json()).access_token, 'example-access-1', 'the caller still gets the real answer')
  const [event] = trace.events
  assert.equal(event.kind, 'token')
  assert.equal(event.status, 200)
  assert.equal(typeof event.ms, 'number')
  assert.equal(event.request.client_id, 'c1')
  assert.equal(event.reqHeaders['content-type'], 'application/x-www-form-urlencoded')
  assert.equal(event.reqHeaders['x-api-key'], HIDE, 'a header value that is not known to be harmless is hidden')
  assert.equal(event.response.token_type, 'Bearer')
  assert.equal(event.response.note, 'echo ' + HIDE, 'a secret is scrubbed wherever else it turns up')
  /* A later request carrying the token (a header, say) does not show it either. */
  await trace.fetch('https://s.example/mcp', {
    method: 'POST',
    body: '{"jsonrpc":"2.0","id":0,"method":"initialize"}',
    headers: { authorization: 'Bearer example-access-1' },
  })
  const all = JSON.stringify(trace.events) + toLog(trace.events, { messages: true })
  for (const secret of ['example-access-1', 'example-refresh-2', 'code-SECRET-3', 'ver-SECRET-4', 'key-SECRET-5'])
    assert.ok(!all.includes(secret), secret + ' is not kept')
})

test('the MCP event stream is never read: only a JSON answer that is not a stream is', async () => {
  let cloned = 0
  const stream = {
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'text/event-stream', 'mcp-session-id': 'sess-SECRET' }),
    clone() {
      cloned++
      throw new Error('read')
    },
  }
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => stream as unknown as Response })
  const res = await trace.fetch('https://s.example/mcp', { method: 'POST', body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' })
  assert.equal(res, stream)
  assert.equal(cloned, 0)
  const [event] = trace.events
  assert.deepEqual(event.rpc, [{ method: 'tools/list', id: 1 }], 'which message it carried, not its content')
  assert.equal(event.request, undefined)
  assert.equal(event.resHeaders['mcp-session-id'], HIDE)
})

test('a request with no answer is a failure with its reason, and the probe tells CORS from an address that does not answer', async () => {
  for (const [probeOk, reach] of [
    [true, 'cors'],
    [false, 'unreachable'],
  ] as const) {
    const fake = async (_u: unknown, init?: RequestInit) => {
      if (init && init.mode === 'no-cors') {
        if (probeOk) return new Response(null)
        throw new TypeError('x')
      }
      throw new TypeError('Failed to fetch')
    }
    const trace = createTrace({ url: 'https://s.example/mcp', fetch: fake, probe: true })
    await assert.rejects(
      trace.fetch('https://as.example/token', { method: 'POST', body: 'grant_type=authorization_code&code=c' }),
      TypeError,
      'the error still reaches the caller',
    )
    const [event] = trace.events
    assert.equal(event.status, 0)
    assert.equal(event.ok, false)
    assert.equal(event.error, 'Failed to fetch')
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(event.reach, reach)
    assert.equal(judge(trace.events).failure!.hint.code, reach)
  }
})

test('no answer from this computer or a private network, to a page on the internet, says the browser may have blocked it', async () => {
  const refused = async () => {
    throw new TypeError('Failed to fetch')
  }
  const reachFrom = async (page: string | null, server: string) => {
    const had = Object.getOwnPropertyDescriptor(globalThis, 'location')
    if (page) Object.defineProperty(globalThis, 'location', { configurable: true, value: new URL(page) })
    try {
      const trace = createTrace({ url: server, fetch: refused, probe: true })
      await assert.rejects(trace.fetch(server, { method: 'POST', body: '{"jsonrpc":"2.0","id":0,"method":"initialize","params":{}}' }))
      await new Promise((resolve) => setTimeout(resolve, 0))
      return [trace.events[0].reach, judge(trace.events).failure!.hint.code]
    } finally {
      if (had) Object.defineProperty(globalThis, 'location', had)
      else delete (globalThis as { location?: unknown }).location
    }
  }
  assert.deepEqual(await reachFrom('https://inspector.example/miw', 'http://localhost:3000/mcp'), ['local', 'local'])
  assert.deepEqual(await reachFrom('https://inspector.example/miw', 'http://[::1]:3000/mcp'), ['local', 'local'])
  assert.deepEqual(await reachFrom('http://inspector.example/', 'http://192.168.0.5/mcp'), ['local', 'local'], 'a private network too')
  assert.deepEqual(
    await reachFrom('http://localhost:8787/', 'http://localhost:3000/mcp'),
    ['unreachable', 'unreachable'],
    'a page on this computer asks for no permission',
  )
  assert.deepEqual(await reachFrom('https://inspector.example/miw', 'https://mcp.example/mcp'), ['unreachable', 'unreachable'], 'a server on the internet')
  assert.deepEqual(await reachFrom(null, 'http://localhost:3000/mcp'), ['unreachable', 'unreachable'], 'outside a browser there is no page')
  assert.deepEqual(await reachFrom('https://inspector.example/miw', 'http://192.168.0.5/mcp'), ['mixed', 'mixed'], 'http from an https page is said as such')
  for (const lang of ['en', 'ko'] as const) {
    const said = failureText({ seq: 1, hint: { code: 'local', host: 'localhost:3000' } }, { lang })!
    assert.match(said.detail, /^localhost:3000 /)
    assert.match(said.detail, lang === 'en' ? /allow local network access for this site/ : /로컬 네트워크 접근을 허용/)
    assert.match(said.detail, /npx mcp-inspector-web/)
  }
})

test('JSON-RPC messages are tied to the HTTP request that carried them, and their answers to them', async () => {
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => new Response(null, { status: 202 }) })
  trace.begin()
  trace.sent({ jsonrpc: '2.0', id: 0, method: 'initialize', params: {} })
  await trace.fetch('https://s.example/mcp', { method: 'POST', body: '{"jsonrpc":"2.0","id":0,"method":"initialize","params":{}}' })
  trace.received({ jsonrpc: '2.0', id: 0, result: { ok: true } })
  trace.received({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' })
  const [out, http, reply, note] = trace.events
  assert.equal(out.http, http.seq)
  assert.equal(out.reply, reply.seq)
  assert.equal(reply.to, out.seq)
  assert.equal(note.to, undefined, 'a notification from the server stands on its own')
  /* A new connection starts its ids again: a reply is tied only within its own run. */
  trace.begin()
  trace.received({ jsonrpc: '2.0', id: 0, result: {} })
  assert.equal(trace.events[trace.events.length - 1].to, undefined)
  assert.doesNotMatch(toLog(trace.events), /"ok"/, 'the log leaves message content out unless asked')
  assert.match(toLog(trace.events, { messages: true }), /"ok":true/)
})

test('judge: a CORS block on the SDK header that worked on retry is a warning, missing resource metadata too', () => {
  const httpEvent = (fields: object, seq: number) =>
    Object.assign({ type: 'http', seq, run: 1, at: 0, ms: 1, method: 'GET', reqHeaders: {}, resHeaders: {} }, fields)
  const events = [
    { type: 'note', kind: 'start', seq: 1, run: 1, at: 0 },
    httpEvent({ kind: 'mcp', method: 'POST', url: 'https://s.example/mcp', status: 401, ok: false, resHeaders: { 'www-authenticate': 'Bearer' } }, 2),
    httpEvent({ kind: 'resource', url: 'https://s.example/.well-known/oauth-protected-resource/mcp', status: 404, ok: false }, 3),
    httpEvent({ kind: 'resource', url: 'https://s.example/.well-known/oauth-protected-resource', status: 404, ok: false }, 4),
    httpEvent({ kind: 'server', url: 'https://s.example/.well-known/oauth-authorization-server', status: 0, ok: false, error: 'Failed to fetch' }, 5),
    httpEvent(
      { kind: 'server', url: 'https://s.example/.well-known/oauth-authorization-server', status: 200, ok: true, response: { registration_endpoint: 'x' } },
      6,
    ),
  ]
  const { flow, failure, level } = judge(events)
  const stepsByKey = Object.fromEntries(flow!.steps.map((step) => [step.key, step]))
  assert.equal(stepsByKey.unauth.status, 'ok')
  assert.equal(stepsByKey.resource.status, 'warn')
  assert.equal(stepsByKey.resource.hint!.code, 'noPrm')
  assert.equal(stepsByKey.server.status, 'warn')
  assert.equal(stepsByKey.server.hint!.code, 'corsHeader')
  assert.equal(stepsByKey.register.status, 'none')
  assert.equal(failure, null)
  assert.equal(level(events[1]), 'info', 'the 401 that starts sign-in is expected')
  assert.equal(level(events[4]), 'info', 'a try that a later one made good is not marked failed')
})

test('judge: a refusal right after an initialize that showed no session id says the header may be hidden', () => {
  type Answer = [call: string, status: number, resHeaders?: Record<string, string>]
  const answers = (list: Answer[], run = 1, from = 1) =>
    list.map(([call, status, resHeaders = {}], index) => ({
      type: 'http',
      kind: 'mcp',
      method: 'POST',
      url: 'https://s.example/mcp',
      seq: from + index,
      run,
      at: 0,
      ms: 1,
      status,
      ok: status < 300,
      reqHeaders: {},
      resHeaders,
      rpc: [{ method: call, id: call.startsWith('notifications/') ? undefined : index }],
    }))
  const codeOf = (list: Answer[]) => judge(answers(list)).failure?.hint.code

  const hidden = answers([
    ['initialize', 200],
    ['notifications/initialized', 400],
  ])
  const { failure, hintFor, level } = judge(hidden)
  assert.deepEqual(failure, { hint: { code: 'sessionHidden', status: 400, host: 's.example' }, seq: 2 })
  assert.equal(hintFor(hidden[0]), null)
  assert.equal(level(hidden[1]), 'fail')
  assert.match(failureText(failure, { lang: 'en' })!.detail, /s\.example answered 400\. .*could not read Mcp-Session-Id.*Access-Control-Expose-Headers/)
  assert.match(failureText(failure, { lang: 'ko' })!.detail, /s\.example 서버가 400.*읽지 못했을 수 있어요.*Access-Control-Expose-Headers/)

  assert.equal(
    codeOf([
      ['initialize', 200],
      ['notifications/initialized', 202],
      ['tools/list', 404],
    ]),
    'sessionHidden',
    'an accepted notification does not show that the server works without a session',
  )
  assert.equal(
    codeOf([
      ['initialize', 200, { 'mcp-session-id': HIDE }],
      ['notifications/initialized', 400],
    ]),
    'status',
    'the session id was readable',
  )
  assert.equal(
    codeOf([
      ['initialize', 200],
      ['notifications/initialized', 202],
      ['tools/list', 200],
      ['tools/call', 400],
    ]),
    'status',
    'a request worked without a session id',
  )
  assert.equal(
    codeOf([
      ['initialize', 200],
      ['notifications/initialized', 500],
    ]),
    'status',
  )
  assert.equal(
    codeOf([
      ['initialize', 400],
      ['tools/list', 400],
    ]),
    'status',
    'initialize itself was refused',
  )
  assert.equal(codeOf([['server/discover', 400]]), 'status', '2026-07-28 has no initialize and no session')
  const lenient = answers([
    ['initialize', 200],
    ['notifications/initialized', 400],
    ['tools/list', 200],
  ])
  const judged = judge(lenient)
  assert.equal(judged.failure, null, 'the last request went through')
  assert.equal(judged.hintFor(lenient[1])!.code, 'sessionHidden', 'the row still says why')
  assert.equal(rowsOf(lenient).level(lenient[1]), 'fail')

  const between = answers([
    ['initialize', 200],
    ['response', 202],
    ['events', 405],
    ['waiting', 200],
    ['tools/list', 400],
  ])
  between[2] = { ...between[2], method: 'GET' }
  between[3] = { ...between[3], status: null as unknown as number, ok: false }
  assert.equal(judge(between).failure!.hint.code, 'sessionHidden', 'an answer to the server, a GET and a request still waiting decide nothing')

  const reconnected = answers([['initialize', 200]]).concat(answers([['tools/list', 400]], 2, 2))
  assert.equal(judge(reconnected).failure!.hint.code, 'status', 'an initialize of an earlier connection says nothing')

  const afterSignIn = answers(
    [
      ['initialize', 200],
      ['notifications/initialized', 400],
    ],
    1,
    4,
  )
  const signedIn = [
    { type: 'note', kind: 'start', seq: 1, run: 1, at: 0 },
    ...answers([['initialize', 401, { 'www-authenticate': 'Bearer' }]], 1, 2),
    { ...answers([['token', 200]], 1, 3)[0], kind: 'token', url: 'https://as.example/token', rpc: undefined },
    ...afterSignIn,
  ].map((event) => ({ ...event, flow: 1 }))
  assert.equal(judge(signedIn).failure!.hint.code, 'sessionHidden', 'after a sign-in too')
})

test('judge: an event stream (GET) that does not open is a warning, not the failure', () => {
  const httpEvent = (fields: object, seq: number) =>
    Object.assign({ type: 'http', seq, run: 1, at: 0, ms: 1, kind: 'mcp', url: 'https://s.example/mcp', reqHeaders: {}, resHeaders: {} }, fields)
  const events = [httpEvent({ method: 'POST', status: 200, ok: true }, 1), httpEvent({ method: 'GET', status: 0, ok: false, error: 'Failed to fetch' }, 2)]
  const { failure, level } = judge(events)
  assert.equal(level(events[1]), 'warn')
  assert.equal(failure, null)
})

test('the answer of a token address: a token under a name of its own is hidden, and all of an answer that is no JSON', async () => {
  const logOf = async (body: string, status = 200, type = 'application/json') => {
    const answer = async () => new Response(body, { status, headers: { 'content-type': type } })
    const trace = createTrace({ url: 'https://s.example/mcp', probe: false, fetch: answer })
    trace.begin({ signIn: true })
    const form = new URLSearchParams({ grant_type: 'authorization_code', code: 'the-code', code_verifier: 'the-verifier' })
    await trace.fetch('https://as.example/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form })
    await new Promise((done) => setTimeout(done))
    return toLog(trace.events)
  }
  const named = await logOf(
    JSON.stringify({
      access_token: 'at-SECRET',
      provider_token: 'gho-SECRET',
      provider_refresh_token: 'ghr-SECRET',
      accessToken: 'camel-SECRET',
      scope: 'read',
      expires_in: 60,
    }),
  )
  assert.doesNotMatch(named, /SECRET/)
  assert.match(named, /"scope":"read"/)
  assert.match(named, /"expires_in":60/)
  for (const cut of [
    '{"access_token":"at-SECRET',
    '<b>Notice</b>\n{"access_token":"at-SECRET"}',
    "{'access_token': 'at-SECRET'}",
    '"{\\"access_token\\":\\"at-SECRET\\"}"',
    '"at-SECRET"',
    '["at-SECRET"]',
    /* A bare token that ends as base64 does, or a name nobody knows, has the look of a form. */
    'at-SECRET=',
    'at-SECRET==\n',
    'accesstoken=at-SECRET',
    /* And one with a name in it that is known, somewhere after the start, is no form. */
    'token is &access_token=at-SECRET',
    '\n&access_token=at-SECRET',
    ' x &error=1 access=at-SECRET',
  ])
    for (const type of ['application/json', 'text/plain']) assert.doesNotMatch(await logOf(cut, 200, type), /SECRET/, cut)
  const form = await logOf('access_token=at-SECRET&scope=read', 200, 'text/plain')
  assert.doesNotMatch(form, /SECRET/)
  assert.match(form, /"scope":"read"/)
  assert.match(await logOf('error=bad_verification_code&error_description=used+before', 200, 'text/plain'), /used before/)
  /* What went wrong is still to be read, also when it is no JSON. */
  assert.match(await logOf('the database is away', 500, 'text/plain'), /the database is away/)
  assert.match(await logOf(JSON.stringify({ error: 'invalid_grant', error_description: 'used before' }), 400), /invalid_grant.*used before/)
})

test('the answer of a token address: what looks like a token is hidden under any name, and nothing else is hidden for it later', async () => {
  const token = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiI0OCJ9.c2lnbmF0dXJl'
  const account = '7b0c2f0e-3c39-4a7e-9d5b-2f1f6f0c4815'
  const given = {
    refreshJwt: token + 'a',
    access: token + 'b',
    pats: [token + 'c'],
    more: { deep: 'gho_' + '48151623'.repeat(4) + '+/==' },
    account,
    scope: 'https://api.example/read.all.the.notes1',
    token_type: 'Bearer',
    expires_in: 3600,
    issued: '2026-12-24T10:00:00.000Z',
    resource: 'https://s.example/mcp',
    company: 'acme-incorporated-holdings',
  }
  const trace = createTrace({ url: 'https://s.example/mcp', probe: false, fetch: async () => Response.json(given) })
  trace.begin({ signIn: true })
  await trace.fetch('https://as.example/token', { method: 'POST', body: 'grant_type=refresh_token&refresh_token=rt-SECRET' })
  assert.deepEqual(trace.events.at(-1)!.response, {
    ...given,
    refreshJwt: HIDE,
    access: HIDE,
    pats: HIDE,
    more: { deep: HIDE },
    account: HIDE,
  })
  /* The person's own number, which a tool shows. */
  trace.received({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'Account ' + account }] } })
  assert.match(JSON.stringify(trace.events.at(-1)), new RegExp('Account ' + account))
  /* The same answer from any other address is shown. */
  await trace.fetch('https://as.example/other')
  assert.deepEqual(trace.events.at(-1)!.response, given)
})

test('the answer of a registration address: the ID of the client is shown, as in the requests after it, and its secrets are not', async () => {
  const client = { client_id: '6f9619ff-8b86-4011-b42d-00c04fc964ff', software_id: '4NRB1-0XZABZI9E6-5SM3R', client_name: 'mcp-inspector-web' }
  const secret = { client_secret: 'cs-48151623-SECRET', registration_access_token: 'rat-48151623-SECRET', software_statement: 'eyJhbGciOiJub25lIn0.48151623.' }
  const trace = createTrace({ url: 'https://s.example/mcp', probe: false, fetch: async () => Response.json({ ...client, ...secret }, { status: 201 }) })
  trace.begin({ signIn: true })
  await trace.fetch('https://as.example/register', { method: 'POST', body: JSON.stringify({ redirect_uris: ['https://app.example/'] }) })
  assert.deepEqual(trace.events.at(-1)!.response, { ...client, client_secret: HIDE, registration_access_token: HIDE, software_statement: HIDE })
})

test('a header in base64 is shown as it was sent, and as what it says when there is a secret in it', async () => {
  const trace = createTrace({ url: 'https://s.example/mcp', probe: false, fetch: async () => new Response('{}') })
  trace.learn('sk-live-48151623')
  const read = async (uri: string) => {
    await trace.fetch('https://s.example/mcp', { method: 'POST', headers: { 'mcp-name': headerText(uri) }, body: '{}' })
    return (trace.events.at(-1)!.reqHeaders as Record<string, string>)['mcp-name']
  }
  assert.equal(await read('notes://메모/today'), headerText('notes://메모/today'))
  assert.equal(await read('notes://메모/sk-live-48151623/today'), 'notes://메모/[REDACTED]/today')
  assert.equal(await read('notes://memo/sk-live-48151623/today'), 'notes://memo/[REDACTED]/today')
})

test('a completion for a secret hides what is typed so far, and in the answer too when it is no word: any word can be typed there', async () => {
  const trace = createTrace({ url: 'https://s.example/listing', probe: false, fetch: async () => new Response('{}') })
  const ref = { type: 'ref/resource', uri: 'notes://memo/{api_key}' }
  const asked = (name: unknown, value: unknown) => {
    trace.sent({ jsonrpc: '2.0', id: 1, method: 'completion/complete', params: { ref, argument: { name, value } } })
    return (trace.events.at(-1)!.message as { params: { argument: { value: unknown } } }).params.argument.value
  }
  for (const typed of ['l', 'listing', 'listing-48151623']) assert.equal(asked('api_key', typed), HIDE)
  for (const [name, value] of [
    ['api_key', ''],
    ['city', 'listing'],
    [{ name: 'api_key' }, 'listing'],
  ])
    assert.equal(asked(name, value), value)
  for (const odd of [{}, { argument: null }, { argument: 'api_key' }, null])
    trace.sent({ jsonrpc: '2.0', id: 2, method: 'completion/complete', params: odd } as never)
  await trace.fetch('https://s.example/listing', { method: 'POST', body: '{}' })
  assert.equal(trace.events.at(-1)!.url, 'https://s.example/listing')
  asked('api_key', 'sk-live-4815')
  trace.received({ jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'nothing in the listing starts as sk-live-4815' } })
  assert.equal((trace.events.at(-1)!.message as { error: { message: string } }).error.message, 'nothing in the listing starts as ' + HIDE)
})

test('a credential in the address of a resource, in its query or typed for a part of it, is hidden in the request, the log and the command', () => {
  for (const [uri, shown] of [
    ['notes://list?limit=5&api_key=sk-live-48151623&page_token=abcdefgh', 'notes://list?limit=5&api_key=[REDACTED]&page_token=abcdefgh'],
    ['notes://sk%2Flive%2F48151623/today', 'notes://[REDACTED]/today'],
  ]) {
    const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => new Response('{}') })
    trace.learn('sk/live/48151623')
    trace.sent({ jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri } })
    trace.received({ jsonrpc: '2.0', id: 1, result: { contents: [{ uri, text: 'read from ' + uri }] } })
    const [asked, answered] = trace.events
    assert.equal((asked.message as { params: { uri: string } }).params.uri, shown)
    assert.deepEqual((answered.message as { result: { contents: unknown[] } }).result.contents, [{ uri: shown, text: 'read from ' + shown }])
    assert.doesNotMatch(toLog(trace.events, { messages: true }), /48151623/)
    assert.doesNotMatch(toCurl(asked, [asked], { messages: true }).command, /48151623/)
  }
})

test('the metadata of an authorization server is shown whole: none of its names is taken for a credential', async () => {
  const metadata = {
    issuer: 'https://as.example',
    token_endpoint: 'https://as.example/token',
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
    code_challenge_methods_supported: ['S256'],
    client_id_metadata_document_supported: true,
    id_token_signing_alg_values_supported: ['RS256'],
    tls_client_certificate_bound_access_tokens: true,
    jwks_uri: 'https://as.example/jwks',
  }
  const trace = createTrace({ url: 'https://s.example/mcp', probe: false, fetch: async () => Response.json(metadata) })
  trace.begin({ signIn: true })
  await trace.fetch('https://as.example/.well-known/oauth-authorization-server')
  await new Promise((done) => setTimeout(done))
  assert.deepEqual(trace.events.at(-1)?.response, metadata)
})

test('what is kept over a sign-in has nothing a tool, or its screen, sent', () => {
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => new Response('{}') })
  trace.begin({ signIn: true })
  trace.sent({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'note', arguments: { text: 'typed in the form' } } })
  const asked = trace.app({
    dir: 'in',
    id: 2,
    method: 'tools/call',
    message: { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { arguments: { text: 'typed in the screen' } } },
  })
  trace.appReply(asked, { jsonrpc: '2.0', id: 2, result: { content: [{ type: 'text', text: 'what the server said' }] } }, false)
  trace.redirect(new URL('https://as.example/authorize?client_id=c&state=the-state'))
  const kept = trace.export()
  assert.ok(kept.some((event) => event.type === 'note' && event.kind === 'redirect'))
  assert.doesNotMatch(JSON.stringify(kept), /typed in|the server said|tools\/call/)
})

test('tripStore: kept per server until the page comes back, read once, gone when dropped', () => {
  const mem = new Map<string, string>()
  const storage = {
    getItem: (key: string) => mem.get(key) ?? null,
    setItem: (key: string, value: string) => {
      mem.set(key, value)
    },
    removeItem: (key: string) => {
      mem.delete(key)
    },
  }
  const trip = tripStore(storage, 'p')
  trip.save('https://a/mcp', [{ type: 'note', kind: 'start' }])
  assert.equal(trip.take('https://b/mcp').length, 0, 'another server has none')
  assert.equal(trip.take('https://a/mcp').length, 1)
  assert.equal(trip.take('https://a/mcp').length, 0, 'read once')
  trip.save('https://a/mcp', [{ type: 'note', kind: 'start' }])
  trip.drop('https://a/mcp')
  assert.equal(mem.size, 0)
  trip.save('https://a/mcp', [{ type: 'note' }])
  assert.equal(trip.take('https://a/mcp', -1).length, 0, 'too old')
})

/* An OAuth provider standing in for browser storage, as in conn.test.ts. Instead of navigating it records the address. */
function memoryProvider() {
  const mem: Record<string, unknown> = {}
  return {
    mem,
    went: '',
    get redirectUrl() {
      return 'http://app.example/'
    },
    get clientMetadata() {
      return {
        client_name: 'test',
        redirect_uris: ['http://app.example/'],
        grant_types: ['authorization_code'],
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
  }
}

/* Sign in the way the page does: start, leave (exported), come back (restored into a new trace), finish. */
async function signIn(path: string, onTrip?: (provider: ReturnType<typeof memoryProvider>) => void) {
  const provider = memoryProvider()
  const server = { key: 'k', url: base + path }
  const first = new Conn(server, { authProvider: () => provider, hasTokens: () => !!provider.mem.tokens })
  await first.connect({ oauth: true }).catch(() => {})
  if (!provider.went) return { trace: first.trace, provider }
  first.trace.redirect(provider.went)
  const kept = JSON.parse(JSON.stringify(first.trace.export()))
  first.close()
  if (onTrip) onTrip(provider)
  const back = new URL((await fetch(provider.went, { redirect: 'manual' })).headers.get('location')!).searchParams
  const second = new Conn(server, { authProvider: () => provider, hasTokens: () => !!provider.mem.tokens })
  second.trace.restore(kept)
  second.trace.returned(back)
  await second.connect({ oauth: true, callback: back }).catch(() => {})
  const state = second.state
  const error = second.error
  second.close()
  return { trace: second.trace, provider, kept, code: back.get('code'), state, error }
}
const statuses = (trace: ReturnType<typeof createTrace>) => judge(trace.events).flow!.steps.map((step) => step.key + ':' + step.status)

test('a full PKCE round trip: eight steps done, across the redirect, with no secret in the trace or what is kept', async () => {
  const { trace, provider, kept, code } = await signIn('/oauth-mcp')
  assert.deepEqual(statuses(trace), ['unauth:ok', 'resource:ok', 'server:ok', 'register:ok', 'redirect:ok', 'return:ok', 'token:ok', 'ready:ok'])
  assert.equal(judge(trace.events).failure, null)
  assert.ok(
    kept!.every((event: { type: string }) => event.type !== 'rpc'),
    'no JSON-RPC content is kept for the trip',
  )
  const all = JSON.stringify(trace.events) + JSON.stringify(kept) + toLog(trace.events, { messages: true })
  for (const secret of ['good-token', code!, provider.mem.verifier as string]) assert.ok(!all.includes(secret), 'not kept: ' + secret)
  assert.match(toLog(trace.events), /↗ authorization page .*code_challenge_method=S256/)
})

test('no dynamic registration: the flow stops at step 4 and says why', async () => {
  const { trace } = await signIn('/nodcr-mcp')
  assert.deepEqual(statuses(trace).slice(0, 5), ['unauth:ok', 'resource:ok', 'server:ok', 'register:fail', 'redirect:none'])
  const failure = judge(trace.events).failure!
  assert.equal(failure.step, 'register')
  assert.equal(failure.hint.code, 'noDcr')
})

test('a code the token endpoint refuses: the flow stops at the token exchange with the server’s own error', async () => {
  const { trace } = await signIn('/badtoken-mcp')
  assert.deepEqual(statuses(trace).slice(4), ['redirect:ok', 'return:ok', 'token:fail', 'ready:none'])
  const failure = judge(trace.events).failure!
  assert.equal(failure.step, 'token')
  assert.equal(failure.hint.code, 'oauthError')
  assert.equal(failure.hint.error, 'invalid_grant')
})

test('a sign-in sent back with an error: the return step fails with it', () => {
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => new Response(null) })
  trace.begin({ signIn: true })
  trace.redirect('https://as.example/authorize?client_id=c1&code_challenge=X&code_challenge_method=S256&state=st-SECRET')
  trace.returned(new URLSearchParams({ error: 'access_denied', error_description: 'The user said no', state: 'st-SECRET' }))
  const failure = judge(trace.events).failure!
  assert.equal(failure.step, 'return')
  assert.equal(failure.hint.code, 'returnError')
  assert.equal(failure.hint.error, 'access_denied')
  assert.ok(!JSON.stringify(trace.events).includes('st-SECRET'))
  assert.equal(
    judge(trace.events).flow!.steps.find((step) => step.key === 'register')!.how,
    'saved',
    'no registration request: the client was registered before',
  )
})

test('on return, the code goes only to the authorization server found before leaving (SEP-2352)', async () => {
  /* Kept across the trip, so on return metadata is not looked up again. */
  const { trace } = await signIn('/oauth-mcp')
  const back = trace.events.findIndex((event) => event.type === 'note' && event.kind === 'return')
  assert.ok(
    !trace.events.slice(back).some((event) => event.type === 'http' && (event.kind === 'resource' || event.kind === 'server')),
    'no second metadata lookup',
  )
  /* Another authorization server recorded than the one the client was registered with: refused before any token request. */
  const tampered = await signIn('/oauth-mcp', (provider) => {
    ;(provider.mem.discovery as { authorizationServerMetadata: { issuer: string } }).authorizationServerMetadata.issuer = 'https://other.example'
  })
  assert.equal(tampered.state, 'failed')
  assert.ok(!tampered.trace.events.some((event) => event.type === 'http' && event.kind === 'token'), 'the code was not sent')
})

const http = (fields: object) =>
  Object.assign(
    { type: 'http', kind: 'mcp', method: 'POST', url: 'https://s.example/mcp', status: 200, ok: true, ms: 1, at: 0, reqHeaders: {}, resHeaders: {} },
    fields,
  )
const numbered = (list: object[]) => list.map((event, index) => Object.assign({ seq: index + 1, run: 1, at: 0 }, event)) as any[]

test('masked: under a secret name everything is hidden whole, but a JSON-RPC error code stays a number', () => {
  assert.deepEqual(
    masked({
      error: { code: -32602, message: 'Invalid params' },
      code: 'abc',
      token: null,
      secret: '',
      password: 12345678,
      cookie: ['sid=abcdefgh'],
      key: { value: 'abcdefgh' },
    }),
    { error: { code: -32602, message: 'Invalid params' }, code: HIDE, token: null, secret: '', password: HIDE, cookie: HIDE, key: HIDE },
  )
})

test('an address: a password before the host, loosely named query keys and a stray % are all handled', async () => {
  assert.equal(maskedUrl('https://user:hunter2pass@s.example/mcp?x=1'), 'https://' + HIDE + '@s.example/mcp?x=1')
  assert.equal(
    maskedUrl('https://s.example/mcp?sessionId=abc123&X-Auth-Token=t&sig=zz&jwt=j&page=2&code_challenge=C&token_type=Bearer'),
    'https://s.example/mcp?sessionId=' + HIDE + '&X-Auth-Token=' + HIDE + '&sig=' + HIDE + '&jwt=' + HIDE + '&page=2&code_challenge=C&token_type=Bearer',
  )
  assert.equal(maskedUrl('https://s.example/mcp?a%=1&token=50%off'), 'https://s.example/mcp?a%=1&token=' + HIDE)
  /* A malformed % must not stop the request, and the name and password are scrubbed from an error that quotes the address. */
  let calls = 0
  const trace = createTrace({
    url: 'https://s.example/mcp',
    fetch: async (url: unknown) => {
      calls++
      throw new TypeError('Failed to fetch ' + url)
    },
    probe: false,
  })
  await assert.rejects(trace.fetch('https://user:hunter2pass@s.example/mcp?a%=1&token=50%off', { method: 'POST', body: '{}' }), /Failed to fetch/)
  assert.equal(calls, 1)
  assert.ok(!JSON.stringify(trace.events).includes('hunter2pass'))
  assert.ok(!JSON.stringify(trace.events).includes('50%off'))
})

test('recording never stops a request: with a body it cannot read, the answer still comes back', async () => {
  const res = json(200, { ok: 1 })
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => res })
  const bad = {
    get headers(): never {
      throw new Error('boom')
    },
  }
  assert.equal(await trace.fetch('https://s.example/x', bad as never), res)
  /* Half a character (a lone surrogate) has no way to be written in an address, where a hidden value is looked for too. */
  const half = 'half \ud83d a smile'
  trace.sent({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { arguments: { password: half, text: half }, _meta: { 'com.example/note': half } } })
  assert.equal(trace.events.at(-1).method, 'tools/call')
  assert.ok(!JSON.stringify(trace.events).includes('a smile'))
})

test('kindOf and the MCP address: compared as the browser requests it, and never taken for a token request', async () => {
  assert.equal(kindOf('POST', 'https://example.com/mcp', '{}', 'https://Example.com:443/mcp/'), 'mcp')
  assert.equal(kindOf('POST', 'https://s.example/mcp?x=1', 'a&grant_type=b', 'https://s.example/mcp'), 'mcp')
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => json(200, { result: 'the-result-1' }) })
  await trace.fetch('https://s.example/mcp', { method: 'POST', body: 'note=a&grant_type=b' })
  const [event] = trace.events
  assert.equal(event.kind, 'mcp')
  assert.equal(event.request, undefined, 'what is sent to the MCP server is not kept on the request')
  assert.equal(event.response, undefined)
})

test('received headers: one named like a credential is hidden and learned, and an address in Location is masked', async () => {
  const fake = async () =>
    new Response('{"again":"tok_abcdefghijkl"}', {
      status: 400,
      headers: {
        'content-type': 'application/json',
        'x-auth-token': 'tok_abcdefghijkl',
        'x-session-id': 'sess_12345678',
        location: 'https://app.example/cb?code=AUTHCODE123&ok=1',
        'www-authenticate': 'Bearer realm="x"',
      },
    })
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: fake })
  await trace.fetch('https://as.example/x')
  const [event] = trace.events
  assert.equal(event.resHeaders['x-auth-token'], HIDE)
  assert.equal(event.resHeaders['x-session-id'], HIDE)
  assert.equal(event.resHeaders.location, 'https://app.example/cb?code=' + HIDE + '&ok=1')
  assert.equal(event.resHeaders['www-authenticate'], 'Bearer realm="x"')
  assert.equal(event.response.again, HIDE)
})

test('a Location that repeats a known secret hides the ones only their names give away as well', async () => {
  const location = 'https://s.example/next?api_key=sk-live-48151623&session_id=sess-98765&code=code-1234'
  const trace = createTrace({ url: 'https://s.example/mcp', probe: false, fetch: async () => new Response(null, { status: 201, headers: { location } }) })
  await trace.fetch('https://s.example/other', { headers: { 'x-api-key': 'sk-live-48151623' } })
  const shown = `https://s.example/next?api_key=${HIDE}&session_id=${HIDE}&code=${HIDE}`
  assert.equal((trace.events[0].resHeaders as Record<string, string>).location, shown)
})

test('secretHider: hides only what it was taught, in a text, a list or an object, and leaves what it was given as it was', () => {
  const secrets = secretHider()
  assert.equal(secrets.scrub('Bearer abcdef-123456'), 'Bearer abcdef-123456', 'nothing taught, nothing hidden')
  secrets.learn('Bearer abcdef-123456')
  secrets.learn('short')
  secrets.learn(undefined)
  assert.equal(secrets.scrub('Bearer abcdef-123456'), HIDE)
  assert.equal(secrets.scrub('token abcdef-123456, short'), 'token ' + HIDE + ', short', 'too short to be a secret')
  const answer = { content: [{ type: 'text', text: 'key=abcdef-123456' }], structuredContent: { key: 'abcdef-123456', count: 3, on: true, none: null } }
  assert.deepEqual(secrets.scrub(answer), {
    content: [{ type: 'text', text: 'key=' + HIDE }],
    structuredContent: { key: HIDE, count: 3, on: true, none: null },
  })
  assert.equal(answer.structuredContent.key, 'abcdef-123456', 'a copy: the answer itself is not changed')
  assert.equal(secretHider().scrub('abcdef-123456'), 'abcdef-123456', 'one hider knows nothing of another')
})

test('secretHider: a value of under six characters is left where it is said again, marked Secret or not: it is in many a word', () => {
  const secrets = secretHider()
  secrets.mark(['4815', 'en', '1', ' '])
  secrets.learn('ops')
  const text = 'pin 4815 of ops, 1 of 10 in en-US'
  assert.equal(secrets.scrub(text), text)
  assert.deepEqual(hiddenIn({ page: 1, lang: 'en', en: 4815 }, secrets.scrub), { page: 1, lang: 'en', en: 4815 })
})

test('secretHider: the password of a Basic header is known by itself, and so is a key sent with a word of its own before it', () => {
  const basic = (pair: string) => 'Basic ' + Buffer.from(pair).toString('base64')
  const hides = (value: string, text: string) => {
    const secrets = secretHider()
    secrets.learn(value)
    return secrets.scrub(text)
  }
  assert.equal(hides(basic('kim:open:sesame'), 'kim, open:sesame, kim:open:sesame'), `kim, ${HIDE}, ${HIDE}`)
  assert.equal(hides(basic('kim:비밀번호예요'), 'said 비밀번호예요'), `said ${HIDE}`)
  assert.equal(hides(basic('key-alone-77:'), 'key-alone-77'), HIDE)
  assert.equal(hides(basic('kim:4815'), 'pin 4815'), 'pin 4815', 'too short')
  for (const value of ['Basic !!!', 'Basic bm9jb2xvbg==', 'Basic ']) assert.equal(hides(value, 'nocolon'), 'nocolon', value)
  for (const word of ['Token', 'Key', 'ApiKey', 'Api-Key']) assert.equal(hides(word + ' abcdef-1', 'abcdef-1'), HIDE)
})

test('secretHider: of two secrets that begin alike the longer is hidden whole, and two that touch are hidden as two', () => {
  const secrets = secretHider()
  const long = 'z'.repeat(30000)
  for (const value of ['abc-def-1', 'abc-def-1-ghi', 'one-two-three', long]) secrets.learn(value)
  assert.equal(secrets.scrub('x abc-def-1-ghi y abc-def-1 z'), `x ${HIDE} y ${HIDE} z`)
  assert.equal(secrets.scrub('abc-def-1one-two-three'), HIDE + HIDE)
  assert.equal(secrets.scrub(`${long}, ${HIDE}abc-def-1`), `${HIDE}, ${HIDE}${HIDE}`)
})

test('secretHider: a text that takes too long to be looked through is hidden whole', () => {
  const secrets = secretHider()
  for (let at = 0; at < 100; at++) secrets.learn('a'.repeat(1000 + at) + 'b' + 'a'.repeat(2000 - at))
  assert.equal(secrets.scrub('a'.repeat(50000)), HIDE)
  assert.equal(secrets.scrub('all is well'), 'all is well')
})

test('mark: a value is hidden in what was recorded before too, until its check is taken off', () => {
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => json(200, {}) })
  let told = 0
  trace.subscribe(() => told++)
  trace.begin()
  trace.received({ jsonrpc: '2.0', id: 5, result: { protocolVersion: '2025-11-25', pin: 20251125, 20251125: 'team-blue' } })
  const { learned } = trace
  trace.mark(['20251125', 'team-blue', ''])
  assert.ok(trace.learned > learned && told > 1, 'what is on the page is drawn anew')
  const shown = hiddenEvent(trace.events[0], trace.scrub)
  assert.deepEqual(shown.message.result, { protocolVersion: '2025-11-25', pin: HIDE, [HIDE]: HIDE })
  const [asOf, tellings] = [trace.learned, told]
  trace.mark(['20251125', 'team-blue'])
  assert.deepEqual([trace.learned, told], [asOf, tellings], 'the same again changes nothing')
  trace.mark(['team-blue'], ['20251125'])
  assert.deepEqual([trace.scrub('20251125 team-blue'), trace.learned > asOf], ['20251125 ' + HIDE, true])
})

test('mark: a header value that is not marked is shown, whatever the name of the header, and one marked again is hidden from then on', async () => {
  const says = { content: [{ type: 'text', text: 'team-blue-77 has key-0123456789' }] }
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => json(200, {}, { 'x-says': 'team-blue-77' }) })
  const ask = async (headers: Record<string, string>) => {
    trace.begin()
    await trace.fetch('https://s.example/mcp', { method: 'POST', headers, body: '{}' })
    trace.received({ jsonrpc: '2.0', id: 1, result: says })
    const shown = trace.events.slice(-2).map((event) => hiddenEvent(event, trace.scrub))
    return [shown[0].reqHeaders, shown[0].resHeaders['x-says'], shown[1].message.result.content[0].text]
  }
  const headers = { 'x-api-key': 'key-0123456789', 'x-auth-team': 'team-blue-77' }
  const hiddenKey = [{ 'x-api-key': HIDE, 'x-auth-team': 'team-blue-77' }, 'team-blue-77', 'team-blue-77 has ' + HIDE]
  const hiddenBoth = [{ 'x-api-key': HIDE, 'x-auth-team': HIDE }, HIDE, `${HIDE} has ${HIDE}`]
  trace.mark(['key-0123456789'], ['team-blue-77'])
  assert.deepEqual(await ask(headers), hiddenKey)
  assert.match(toCurl(trace.events[0]).command, /x-auth-team: team-blue-77/)
  /* Marked: what was recorded before is hidden too. Not marked again: what comes from then on is shown. */
  trace.mark(['key-0123456789', 'team-blue-77'])
  assert.equal(JSON.stringify(trace.events.map((event) => hiddenEvent(event, trace.scrub))).includes('team-blue'), false)
  assert.deepEqual(await ask(headers), hiddenBoth)
  assert.equal(JSON.stringify(trace.events.slice(-2)).includes('team-blue'), false, 'nothing of it is recorded')
  trace.mark(['key-0123456789'], ['team-blue-77'])
  assert.deepEqual(await ask(headers), hiddenKey)
  /* Under two headers and marked at one of them, it is a secret. */
  trace.mark(['team-blue-77'], ['team-blue-77'])
  assert.deepEqual(await ask(headers), hiddenBoth)
})

test('mark: a short header value marked again leaves the headers recorded before, and those of the protocol stay', async () => {
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => json(200, {}) })
  trace.mark([], ['4815', 'application/json'])
  await trace.fetch('https://s.example/mcp', {
    method: 'POST',
    headers: { 'x-pin': '4815', 'x-kind': 'application/json', 'content-type': 'application/json' },
    body: '{}',
  })
  const headers = () => hiddenEvent(trace.events[0], trace.scrub).reqHeaders
  assert.deepEqual([headers()['x-pin'], headers()['x-kind']], ['4815', 'application/json'])
  trace.mark(['4815', 'application/json'])
  assert.deepEqual([headers()['x-pin'], headers()['x-kind']], [HIDE, HIDE])
  assert.doesNotMatch(JSON.stringify(trace.events), /4815/)
  trace.mark([], ['4815', 'application/json'])
  assert.equal(headers()['content-type'], 'application/json')
})

test('mark: a header value that is not marked is shown under a credential name too, where the server says it again', async () => {
  const basic = 'Basic ' + btoa('kim:open-door-9')
  const repeats = { 'x-auth-token': 'team-blue-77' }
  const trace = createTrace({
    url: 'https://s.example/mcp',
    probe: false,
    fetch: async () => json(400, { token: 'team-blue-77', secret: 'other-99-red' }, repeats),
  })
  const plain = ['Bearer team-blue-77', basic]
  const said = {
    token: 'team-blue-77',
    password: 'open-door-9',
    authorization: basic,
    secret: 'other-1',
    api_key: 'other-99-red',
    text: '{"token":"team-blue-77"}',
  }
  const ask = async () => {
    trace.begin()
    await trace.fetch('https://s.example/mcp', { method: 'POST', headers: { 'x-auth-team': 'Bearer team-blue-77' }, body: '{}' })
    trace.received({ jsonrpc: '2.0', id: 1, result: said })
    const [http, rpc] = trace.events.slice(-2).map((event) => hiddenEvent(event, trace.scrub))
    return [http.response, http.resHeaders['x-auth-token'], rpc.message.result]
  }
  trace.mark([], plain)
  const shown = { ...said, secret: HIDE, api_key: HIDE }
  assert.deepEqual(await ask(), [{ token: 'team-blue-77', secret: HIDE }, 'team-blue-77', shown])
  assert.deepEqual(['team-blue-77', 'open-door-9', 'other-99-red'].map(trace.isPlain), [true, true, false])
  /* Its check decides again each time it changes, whatever the server said meanwhile. */
  trace.mark(plain)
  const hidden = { token: HIDE, password: HIDE, authorization: HIDE, secret: HIDE, api_key: HIDE, text: `{"token":"${HIDE}"}` }
  assert.deepEqual(await ask(), [{ token: HIDE, secret: HIDE }, HIDE, hidden])
  trace.mark([], plain)
  assert.deepEqual(await ask(), [{ token: 'team-blue-77', secret: HIDE }, 'team-blue-77', shown])
})

test('secretHider: a secret with signs in it is found as the JSON of PHP, Go, Gson and .NET writes it, in an address and in a form', () => {
  const secret = 'ab/cd+e=f&g<h>'
  const { learn, scrub } = secretHider()
  learn(secret)
  const written = {
    PHP: 'ab\\/cd+e=f&g<h>',
    Go: 'ab/cd+e=f\\u0026g\\u003ch\\u003e',
    Gson: 'ab/cd+e\\u003df\\u0026g\\u003ch\\u003e',
    '.NET': 'ab/cd\\u002Be=f\\u0026g\\u003Ch\\u003E',
    'an address': encodeURIComponent(secret),
  }
  for (const [where, text] of Object.entries(written)) {
    assert.equal(where === 'an address' ? decodeURIComponent(text) : JSON.parse(`"${text}"`), secret, where)
    assert.equal(scrub(`{"key":"${text}"}`), `{"key":"${HIDE}"}`, where)
  }
})

test('secretHider: a secret in another alphabet is found as Python and .NET write it in JSON, and one with a sign in it as a form does', () => {
  const { learn, scrub } = secretHider()
  learn('비밀번호1234')
  learn('Passw0rd! x')
  for (const text of ['\\ube44\\ubc00\\ubc88\\ud6381234', '\\uBE44\\uBC00\\uBC88\\uD6381234', 'Passw0rd%21+x', 'Passw0rd!%20x'])
    assert.equal(scrub(`<${text}>`), `<${HIDE}>`)
})

test('a token that has a known secret in it, and a field named after one, are hidden whole all the same', async () => {
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => json(200, { access: 'acme-corp.9f8a7b6c5d4e3f2a1b0c', token_type: 'bearer' }) })
  trace.mark(['acme-corp', 'github'])
  await trace.fetch('https://as.example/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code: 'abcd1234' }) })
  assert.deepEqual(hiddenEvent(trace.events[0], trace.scrub).response, { access: HIDE, token_type: 'bearer' })
  trace.received({ jsonrpc: '2.0', id: 1, result: { githubToken: 'ab12', content: [{ type: 'text', text: '{"githubToken":"correct-horse-battery"}' }] } })
  const { result } = hiddenEvent(trace.events[1], trace.scrub).message
  assert.deepEqual(result, { [HIDE + 'Token']: HIDE, content: [{ type: 'text', text: `{"${HIDE}Token":"${HIDE}"}` }] })
})

test('a credential in the address of a resource is hidden in the header that repeats the address and in the answer', async () => {
  const uri = 'notes://list?api_key=correct-horse-battery'
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => json(200, {}) })
  const message = { jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri } }
  trace.sent(message)
  await trace.fetch('https://s.example/mcp', { method: 'POST', headers: { 'mcp-name': uri }, body: JSON.stringify(message) })
  trace.received({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'bad key correct-horse-battery' } })
  assert.doesNotMatch(JSON.stringify(trace.events.map((event) => hiddenEvent(event, trace.scrub))), /horse/)
})

test('mark: a short value marked in one header is hidden there, also when another has it unmarked after Bearer', async () => {
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => json(200, {}) })
  trace.mark(['abc'], ['Bearer abc'])
  await trace.fetch('https://s.example/mcp', { method: 'POST', headers: { 'x-api-key': 'abc', authorization: 'Bearer abc' }, body: '{}' })
  assert.deepEqual(hiddenEvent(trace.events[0], trace.scrub).reqHeaders, { 'x-api-key': HIDE, authorization: 'Bearer abc' })
})

test('the words of a failed request hide a key in an address that has no https:// before it', async () => {
  const trace = createTrace({
    url: 'https://s.example/mcp',
    fetch: async () => {
      throw new Error('connect failed: s.example/mcp?api_key=ab12')
    },
  })
  await assert.rejects(trace.fetch('https://s.example/mcp', { method: 'POST', body: '{}' }))
  assert.equal(trace.events[0].error, 'connect failed: s.example/mcp?api_key=' + HIDE)
})

test('secretHider: a longer secret learned later is hidden whole, and one that is unmarked by then is shown', () => {
  const { learn, mark, scrub } = secretHider()
  learn('team-blue')
  assert.equal(scrub('team-blue-77'), HIDE + '-77')
  learn('team-blue-77')
  assert.equal(scrub('team-blue-77, team-blue'), `${HIDE}, ${HIDE}`)
  mark([], ['team-green'])
  scrub('')
  learn('team-green')
  assert.equal(scrub('team-green, team-blue-77'), `team-green, ${HIDE}`)
  mark(['team-green'])
  assert.equal(scrub('team-green, team-blue-77'), `${HIDE}, ${HIDE}`)
})

test('a password in an address is hidden however long it is, and the mails of a list after an address stay', () => {
  const token = 'eyJhbGciOi.'.repeat(60) + '7'
  assert.equal(maskedMessage(`index https://aws:${token}@pypi.example/simple/`), `index https://aws:${HIDE}@pypi.example/simple/`)
  assert.equal(
    maskedMessage('postgres://kim:pa55word-1@db.example,owner@a.example,b@a.example'),
    `postgres://kim:${HIDE}@db.example,owner@a.example,b@a.example`,
  )
})

test('the words of a failed request hide a marked value whole, also one with a credential in it, and show an unmarked one', async () => {
  const value = '{"user":"kim","pin":"hunter22x","token":"ab12cd34"}'
  const said = { of: `"${value}" is an invalid header value` }
  const trace = createTrace({
    url: 'https://s.example/mcp',
    fetch: async () => {
      throw new Error(said.of)
    },
  })
  const failed = async () => {
    await assert.rejects(trace.fetch('https://s.example/mcp', { method: 'POST', body: '{}' }))
    return trace.events.at(-1).error
  }
  trace.mark([value], ['team-blue-77'])
  assert.equal(await failed(), `"${HIDE}" is an invalid header value`)
  said.of = 'refused s.example/mcp?api_key=team-blue-77'
  assert.equal(await failed(), said.of)
})

test('a password with an @ in it is hidden up to the last one before the host, and a token after # as one after ?', () => {
  assert.equal(maskedMessage('postgres://user:p@ss1word@db.example.com/x'), `postgres://user:${HIDE}@db.example.com/x`)
  assert.equal(maskedUrl('https://user:p@ss1word@h.example/mcp'), `https://${HIDE}@h.example/mcp`)
  assert.ok(secretsInUrl('https://user:p@ss1word@h.example/mcp').includes('p@ss1word'))
  assert.equal(maskedMessage('see https://a.example/cb#access_token=abc123def456&state=1'), `see https://a.example/cb#access_token=${HIDE}&state=1`)
})

test('a schema under the name of a credential is hidden there, and its words are read elsewhere', () => {
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => json(200, {}) })
  const properties = { name: { type: 'string' }, password: { type: ['string', 'null'], example: 'correct-horse-battery' } }
  trace.received({ jsonrpc: '2.0', id: 1, result: { structuredContent: { properties } } })
  trace.received({ jsonrpc: '2.0', id: 2, result: { type: 'string', text: 'not correct-horse-battery' } })
  const [first, second] = trace.events.map((event) => hiddenEvent(event, trace.scrub).message.result)
  assert.deepEqual(first, { structuredContent: { properties: { name: { type: 'string' }, password: HIDE } } })
  assert.deepEqual(second, { type: 'string', text: 'not ' + HIDE })
})

test('mark: a header value that is not marked is shown however the server writes it, and the rest of what stands there with it is not', () => {
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => json(200, {}) })
  trace.begin()
  const basic = (pair: string) => 'Basic ' + btoa(pair)
  const said = (result: object) => {
    trace.received({ jsonrpc: '2.0', id: 1, result })
    return hiddenEvent(trace.events.at(-1), trace.scrub).message.result
  }
  const own = {
    authorization: 'Bearer team-green-55',
    access_token: 12345678,
    text: 'postgres://kim:team-green-55@db.example/x and https://a.example/x?token=team-green-55',
  }
  const plain = ['team-green-55', '12345678', 'acme-prod', 'admin']
  trace.mark(plain)
  assert.deepEqual(said(own), { authorization: HIDE, access_token: HIDE, text: `postgres://kim:${HIDE}@db.example/x and https://a.example/x?token=${HIDE}` })
  trace.mark([], plain)
  assert.deepEqual(said(own), own)
  /* Somebody else's name and password, with that value in them. */
  const others = { authorization: basic('sk_live_9f8a7b6c5d4e:acme-prod'), secret: basic('root:admin') }
  assert.deepEqual(said({ ...others, curl: 'curl -u sk_live_9f8a7b6c5d4e:acme-prod' }), {
    authorization: HIDE,
    secret: HIDE,
    curl: `curl -u ${HIDE}`,
  })
  /* A marked value in one: the whole is a secret wherever it is said, and the value itself is still for its check. */
  trace.mark(['hunter2'])
  const both = { authorization: basic('kim:hunter2'), key: 'a', password: 'sk_live_1122334455:x', text: `${basic('kim:hunter2')} or sk_live_1122334455:x` }
  assert.equal(said(both).text, `${HIDE} or ${HIDE}`)
  trace.mark([], ['hunter2'])
  assert.deepEqual(said({ password: 'hunter2', text: `hunter2, ${basic('kim:hunter2')}` }), { password: 'hunter2', text: `hunter2, ${HIDE}` })
})

test('mark: what a header that is not marked says is shown as a whole, in a list, in an address, and with its scheme written twice', () => {
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => json(200, {}) })
  trace.begin()
  const said = (result: object) => {
    trace.received({ jsonrpc: '2.0', id: 1, result })
    return hiddenEvent(trace.events.at(-1), trace.scrub).message.result
  }
  const twice = 'Bearer Bearer team-blue-77'
  trace.mark([], ['Bearer test', twice, 'p@ss/word-1', 'Bearer sk_live_9f8a7b6c5d4e3f2a'])
  const own = {
    authorization: 'Bearer test',
    headers: { Authorization: ['Bearer test'], 'x-api-key': ['p@ss/word-1', twice] },
    text: 'postgres://kim:p%40ss%2Fword-1@db.example/x and https://sk_live_9f8a7b6c5d4e3f2a@git.example/x',
    token: twice,
  }
  assert.deepEqual(said(own), own)
  assert.deepEqual(said({ text: 'you sent ' + twice }), { text: 'you sent ' + twice }, 'nothing of it was learned')
  /* A list with anything else in it is somebody else's. */
  assert.deepEqual(said({ tokens: [], token: ['Bearer test', 'other-99-red'], api_key: 'Bearer nope' }), {
    tokens: [],
    token: HIDE,
    api_key: HIDE,
  })
})

test('a header value nobody was asked about is hidden: one of the site, and the token of a sign-in', async () => {
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => json(200, {}) })
  await trace.fetch('https://s.example/mcp', { method: 'POST', headers: { 'x-team': 'team/blue+77', authorization: 'Bearer to/ken+0123' }, body: '{}' })
  assert.deepEqual([trace.events[0].reqHeaders['x-team'], trace.events[0].reqHeaders.authorization], [HIDE, HIDE])
  assert.equal(trace.scrub('{"team":"team\\/blue+77","token":"to/ken\\u002B0123"}'), `{"team":"${HIDE}","token":"${HIDE}"}`)
})

test('requestTrace: what one request left in a trace, as copies to read, with what is hidden by now', async () => {
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => json(200, {}) })
  const call = async (id: number, text: string) => {
    const message = { jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'echo', arguments: { text } } }
    const made = trace.sent(message)
    await trace.fetch('https://s.example/mcp', { method: 'POST', headers: { 'x-api-key': 'key-0123456789' }, body: JSON.stringify(message) })
    return made[0]
  }
  /* sent() returns what it made, one event for each message. */
  assert.deepEqual(
    trace
      .sent([
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        { jsonrpc: '2.0', id: 9, result: {} },
      ])
      .map((event) => [event.method, event.answer]),
    [
      ['notifications/initialized', undefined],
      ['response', true],
    ],
  )
  const other = await call(1, 'alike')
  const own = await call(2, 'alike')
  trace.received({ jsonrpc: '2.0', id: 2, result: { content: [{ type: 'text', text: 'you sent key-0123456789 and late-secret-xyz' }] } })
  trace.received({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'the other answer' }] } })
  trace.learn('late-secret-xyz')
  const part = requestTrace(trace, [own.seq])
  assert.deepEqual(
    part.events.map((event: { type: string; dir?: string; id?: number }) => [event.type, event.dir, event.id]),
    [
      ['rpc', 'out', 2],
      ['http', undefined, undefined],
      ['rpc', 'in', 2],
    ],
  )
  const [sent, carried, reply] = part.events
  assert.deepEqual([sent.http, sent.reply, reply.to, carried.rpc], [carried.seq, reply.seq, sent.seq, [{ method: 'tools/call', id: 2 }]])
  assert.equal(reply.message.result.content[0].text, 'you sent ' + HIDE + ' and ' + HIDE)
  assert.doesNotMatch(JSON.stringify(part.events), /key-0123456789|late-secret-xyz|the other answer/)
  /* A trace to read: nothing of the one it was made from is in reach of it, and the debugger's reading takes it. */
  assert.deepEqual(
    [Object.keys(part).sort(), part.learned, part.scrub('key-0123456789'), typeof part.subscribe(() => {})],
    [['events', 'learned', 'scrub', 'subscribe'], 0, 'key-0123456789', 'function'],
  )
  assert.equal(rowsOf(part.events).list.length > 0 && judge(part.events).failure, null)
  sent.message.params.name = 'changed'
  part.events.length = 0
  assert.deepEqual([own.message.params.name, trace.events.includes(own), other.reply != null], ['echo', true, true])
  /* It does not change: a request not answered yet stays so in it, and holds no answer. Seqs of nothing are nothing. */
  const waiting = await call(3, 'no answer yet')
  const early = requestTrace(trace, [waiting.seq])
  trace.received({ jsonrpc: '2.0', id: 3, result: { content: [] } })
  assert.deepEqual(
    early.events.map((event: { type: string; reply?: number }) => [event.type, event.reply]),
    [
      ['rpc', undefined],
      ['http', undefined],
    ],
  )
  assert.equal(requestTrace(trace, [waiting.seq]).events.length, 3)
  assert.deepEqual([requestTrace(trace, []).events, requestTrace(trace, [9999]).events], [[], []])
  /* Several requests of one call are all in it, in the order they happened. */
  assert.deepEqual(
    requestTrace(trace, [own.seq, other.seq]).events.map((event: { seq: number }) => event.seq),
    [other.seq, other.http, own.seq, own.http, own.reply, other.reply],
  )
})

test('scrubbing: a secret inside another goes whole, and so does one written as it is in an address', async () => {
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => json(200, {}) })
  await trace.fetch('https://as.example/token', {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'x', code: 'abcdef', refresh_token: 'XXabcdefYY', client_secret: 'ab/cd+ef==' }),
  })
  assert.equal(trace.scrub('see XXabcdefYY and abcdef'), 'see ' + HIDE + ' and ' + HIDE)
  assert.equal(trace.scrub('https://x.example/?c=ab%2Fcd%2Bef%3D%3D'), 'https://x.example/?c=' + HIDE)
})

test('a redirect the SDK does not follow is said to be one, not "no answer"', async () => {
  const opaque = { ok: false, status: 0, type: 'opaqueredirect', headers: new Headers() }
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => opaque as unknown as Response })
  await trace.fetch('https://s.example/mcp', { method: 'POST', body: '{}' })
  assert.equal(judge(trace.events).failure!.hint.code, 'redirected')
  assert.match(toLog(trace.events), /← redirect \(not followed\)/)
})

test('a sign-in the SDK asks for by itself is held: the flow stops at the authorization page, and says to press', async () => {
  const trace = createTrace({
    url: 'https://s.example/mcp',
    fetch: async (url: unknown) =>
      String(url).includes('well-known') ? json(200, { issuer: 'https://s.example' }) : json(401, {}, { 'www-authenticate': 'Bearer' }),
  })
  trace.begin()
  await trace.fetch('https://s.example/mcp', { method: 'POST', body: '{}' })
  await trace.fetch('https://s.example/.well-known/oauth-authorization-server')
  trace.redirect('https://s.example/authorize?client_id=https%3A%2F%2Fapp.example%2Fc.json&code_challenge=X&code_challenge_method=S256', { held: true })
  const verdict = judge(trace.events)
  assert.deepEqual(verdict.flow!.steps.map((step) => step.key + ':' + step.status).slice(3, 6), ['register:ok', 'redirect:fail', 'return:none'])
  assert.deepEqual([verdict.failure!.step, verdict.failure!.hint.code], ['redirect', 'held'], 'not taken for a server with no registration')
  assert.match(toLog(trace.events), /authorization page not opened/)
})

test('judge: no registration endpoint is not the failure when a token could be refreshed', async () => {
  const answers = [
    json(401, {}, { 'www-authenticate': 'Bearer' }),
    json(200, { issuer: 'https://s.example' }),
    json(200, { access_token: 'tok-mnopqr' }),
    json(200, {}),
  ]
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => answers.shift()! })
  trace.begin()
  await trace.fetch('https://s.example/mcp', { method: 'POST', body: '{}' })
  await trace.fetch('https://s.example/.well-known/oauth-authorization-server')
  await trace.fetch('https://s.example/token', { method: 'POST', body: 'grant_type=refresh_token&refresh_token=old-refresh-2' })
  await trace.fetch('https://s.example/mcp', { method: 'POST', body: '{}' })
  const verdict = judge(trace.events)
  assert.equal(verdict.failure, null)
  assert.equal(verdict.flow!.failed, null)
})

test('judge: metadata that cannot be read is a warning where the sign-in went on without it, and the stop where it did not', () => {
  const refused = http({ status: 401, ok: false, resHeaders: { 'www-authenticate': 'Bearer' } })
  const lookup = (kind: string) => http({ kind, method: 'GET', url: 'https://s.example/.well-known/' + kind, status: 404, ok: false })
  const note = (kind: string, fields = {}) => ({ type: 'note', kind, ok: true, params: {}, ...fields })
  const token = http({ kind: 'token', url: 'https://as.example/token' })
  const read = (...list: object[]) => {
    const { flow, failure } = judge(numbered([refused, ...list]))
    const steps = flow!.steps.slice(1).filter((step) => !['none', 'skip'].includes(step.status))
    return [
      steps.map((step) => step.key + ' ' + (step.hint ? step.hint.code : step.status)).join(', '),
      failure && failure.step,
      flow!.failed && flow!.failed.key,
    ]
  }
  /* The resource alone has none: signed in, a token refreshed, and one that waits for a press. */
  assert.deepEqual(read(lookup('resource'), note('register', { how: 'given' }), note('redirect'), note('return'), token, http({})), [
    'resource status, register ok, redirect ok, return ok, token ok, ready ok',
    null,
    null,
  ])
  assert.deepEqual(read(lookup('resource'), token, http({})), ['resource status, token ok, ready ok', null, null])
  assert.deepEqual(read(lookup('resource'), note('register', { how: 'given' }), note('redirect', { ok: false, held: true })), [
    'resource status, register ok, redirect held',
    'redirect',
    'redirect',
  ])
  /* An older server with neither of the two, and its OAuth at the usual paths. */
  const register = http({ kind: 'register', url: 'https://s.example/register', status: 201 })
  assert.deepEqual(read(lookup('resource'), lookup('server'), register, note('redirect'), note('return'), token, http({})), [
    'resource noPrm, server status, register ok, redirect ok, return ok, token ok, ready ok',
    null,
    null,
  ])
  /* None at those paths either. */
  const none = http({ kind: 'register', url: 'https://s.example/register', status: 404, ok: false })
  assert.deepEqual(read(lookup('resource'), lookup('server'), none).slice(1), ['resource', 'resource'])
})

test('judge: metadata read in the name of another issuer is where the sign-in stopped, also where the resource has none', () => {
  const refused = http({ status: 401, ok: false, resHeaders: { 'www-authenticate': 'Bearer' } })
  const lookup = (kind: string, fields = {}) => http({ kind, method: 'GET', url: 'https://s.example/.well-known/' + kind, ...fields })
  const metadata = lookup('server', { response: { issuer: 'https://b.example' } })
  const stopped = { type: 'note', kind: 'server', how: 'otherIssuer', ok: false, params: { expected: 'https://a.example', received: 'https://b.example' } }
  for (const resource of [lookup('resource'), lookup('resource', { status: 404, ok: false })]) {
    const { flow, failure, level } = judge(numbered([refused, resource, metadata, stopped]))
    assert.deepEqual(failure, { step: 'server', hint: { code: 'issuerMetadata', expected: 'https://a.example', received: 'https://b.example' }, seq: 4 })
    assert.deepEqual(
      flow!.steps.map((step) => step.status),
      ['ok', resource.ok ? 'ok' : 'warn', 'fail', 'none', 'none', 'none', 'none', 'none'],
    )
    assert.deepEqual([level(numbered([refused, resource, metadata, stopped])[3]), flow!.steps[2].events], ['fail', [3, 4]])
  }
  /* Also where a token was asked for before, with the metadata as it was then. */
  const token = http({ kind: 'token', method: 'POST', url: 'https://a.example/token' })
  assert.equal(judge(numbered([refused, lookup('resource'), metadata, token, refused, metadata, stopped])).failure!.step, 'server')
})

test('returned: an answer that is not in the name of the authorization server the page left for fails the step, and its words are not kept', () => {
  const issuer = 'https://as.example'
  const comeBack = (query: Record<string, string>, expected?: Parameters<ReturnType<typeof createTrace>['returned']>[1]) => {
    const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => new Response(null) })
    trace.begin({ signIn: true })
    trace.redirect('https://as.example/authorize?client_id=c1&code_challenge=X&code_challenge_method=S256&state=st-SECRET')
    trace.returned(new URLSearchParams({ state: 'st-SECRET', ...query }), expected)
    const { params } = trace.events.at(-1)!
    const { hint } = judge(trace.events).flow!.steps.find((step) => step.key === 'return')!
    return { params, code: hint && hint.code, log: toLog(trace.events).split('\n').at(-1)!.slice(13) }
  }
  const words = { error: 'access_denied', error_description: 'Call +1 555 0100', error_uri: 'https://evil.example' }
  const refused = { params: { expected: issuer }, code: 'issuerAnswer', log: '✕ answer not used: not in the name of ' + issuer }
  assert.deepEqual(comeBack({ ...words, iss: 'https://evil.example' }, { issuer }), refused)
  assert.deepEqual(comeBack({ code: 'the-code-1', iss: issuer + '/' }, { issuer }), refused, 'a last slash is another name')
  assert.deepEqual(comeBack({ ...words }, { issuer, always: true }), refused, 'no name, from one that always gives it')
  /* Its own name, none where none was promised, and a page that does not say whom it left for. */
  for (const [query, expected] of [
    [
      { ...words, iss: issuer },
      { issuer, always: true },
    ],
    [words, { issuer }],
    [{ ...words, iss: 'https://other.example' }, undefined],
    [{ ...words, iss: 'https://other.example' }, {}],
  ] as const) {
    const { params, code } = comeBack(query, expected)
    assert.deepEqual([params, code], [{ state: '[REDACTED]', ...query }, 'returnError'])
  }
  assert.equal(comeBack({ code: 'the-code-1', iss: issuer }, { issuer }).code, undefined)
})

test('judge: signing out changes nothing about the connection before it, failed or not', () => {
  const lookup = http({ kind: 'revoke', method: 'GET', url: 'https://as.example/.well-known/oauth-authorization-server' })
  const refused = http({ kind: 'revoke', url: 'https://as.example/revoke', status: 500, ok: false })
  const failureOf = (...list: object[]) => judge(numbered(list)).failure
  const broken = http({ status: 503, ok: false })
  assert.ok(failureOf(broken))
  assert.deepEqual(failureOf(broken, lookup, refused), failureOf(broken))
  assert.equal(failureOf(http({}), lookup, refused), null)
})

test('headers: sent ones show their names and only harmless values, received ones everything but secrets', async () => {
  const fake = async () =>
    new Response('{}', {
      status: 200,
      headers: {
        'content-type': 'application/json',
        pragma: 'no-cache',
        'cache-control': 'no-cache, no-store',
        'mcp-session-id': 'sess-SECRET-1',
        'x-request-id': 'req-123456',
      },
    })
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: fake })
  await trace.fetch('https://as.example/x', { headers: { Accept: 'application/json', 'X-Custom': 'custom-SECRET-2', Authorization: 'Basic dXNlcjpwYXNz' } })
  const [event] = trace.events
  assert.deepEqual(event.reqHeaders, { accept: 'application/json', 'x-custom': HIDE, authorization: HIDE })
  assert.equal(event.resHeaders['mcp-session-id'], HIDE)
  assert.equal(event.resHeaders.pragma, 'no-cache')
  assert.equal(event.resHeaders['cache-control'], 'no-cache, no-store', 'a harmless received value is not taken for a secret')
  assert.equal(event.resHeaders['x-request-id'], 'req-123456')
  assert.ok(!JSON.stringify(trace.events).includes('dXNlcjpwYXNz'))
})

test('a secret in the address is hidden, in the query and wherever it is repeated', async () => {
  const trace = createTrace({
    url: 'https://s.example/mcp',
    fetch: async () => new Response('{"echo":"key-SECRET-9"}', { status: 400, headers: { 'content-type': 'application/json' } }),
  })
  await trace.fetch('https://s.example/other?api_key=key-SECRET-9&page=2')
  const [event] = trace.events
  assert.equal(event.url, 'https://s.example/other?api_key=' + HIDE + '&page=2')
  assert.equal(event.response.echo, HIDE)
})

test('the trace keeps its newest events, tells its listeners, and clears', async () => {
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => new Response(null, { status: 204 }), max: 5 })
  let calls = 0
  const off = trace.subscribe(() => {
    calls++
  })
  for (let number = 0; number < 8; number++) trace.sent({ jsonrpc: '2.0', method: 'notifications/n' + number })
  assert.equal(trace.events.length, 5)
  assert.equal(trace.events[0].method, 'notifications/n3')
  assert.ok(calls >= 8)
  trace.clear()
  assert.equal(trace.events.length, 0)
  off()
  const before = calls
  trace.sent({ jsonrpc: '2.0', method: 'x' })
  assert.equal(calls, before, 'no call after unsubscribing')
})

test('an aborted request is not a failure, and the side event stream is not probed', async () => {
  let probes = 0
  const fake = async (_u: unknown, init?: RequestInit) => {
    if (init && init.mode === 'no-cors') {
      probes++
      return new Response(null)
    }
    const error = new Error('The operation was aborted')
    error.name = init && init.method === 'GET' ? 'TypeError' : 'AbortError'
    throw error
  }
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: fake, probe: true })
  await assert.rejects(trace.fetch('https://s.example/mcp', { method: 'POST', body: '{}' }))
  await assert.rejects(trace.fetch('https://s.example/mcp', { method: 'GET' }))
  await new Promise((resolve) => setTimeout(resolve, 0))
  const verdict = judge(trace.events)
  assert.equal(verdict.level(trace.events[0]), 'info')
  assert.equal(verdict.level(trace.events[1]), 'warn')
  assert.equal(verdict.failure, null)
  assert.equal(probes, 0)
})

test('a request this page ended itself is said to be ended here in the sign-in steps, never CORS, and is not what a later one is compared with', async () => {
  const token = () => json(200, { access_token: 'tok-ended-1' })
  const waiting = (_u: unknown, init?: RequestInit) =>
    new Promise<Response>((_, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason), { once: true }))
  /* What a time limit gives up with is an error of its own (timeouts.js), a disconnect an AbortError. */
  for (const reason of [Object.assign(new Error('Connecting timed out'), { code: 'REQUEST_TIMEOUT' }), undefined]) {
    const answers: ((url: unknown, init?: RequestInit) => Response | Promise<Response>)[] = [
      () => json(401, {}, { 'www-authenticate': 'Bearer' }),
      token,
      waiting,
      () => assert.fail('no probe for a request that was ended here'),
    ]
    const trace = createTrace({ url: 'https://s.example/mcp', fetch: async (url: unknown, init?: RequestInit) => answers.shift()!(url, init), probe: true })
    trace.begin()
    await trace.fetch('https://s.example/mcp', { method: 'POST', body: '{}' })
    await trace.fetch('https://as.example/token', { method: 'POST', body: 'grant_type=refresh_token&refresh_token=old-refresh-9' })
    const page = new AbortController()
    const first = trace.fetch('https://s.example/mcp', { method: 'POST', body: '{}', signal: page.signal })
    page.abort(reason)
    await assert.rejects(first)
    const { flow, failure, level } = judge(trace.events)
    assert.equal(trace.events[2].aborted, true)
    assert.deepEqual(flow!.steps[7].hint, { code: 'ended', host: 's.example' })
    assert.deepEqual([failure!.step, level(trace.events[2])], ['ready', 'info'])
    for (const lang of ['en', 'ko'] as const) {
      const { detail } = failureText(failure, { lang })!
      assert.match(detail, lang === 'en' ? /^This page ended the request before s\.example answered/ : /이 페이지에서 요청을 끝냈어요/)
      assert.doesNotMatch(detail, /CORS/)
    }
  }
  /* Metadata asked for again after the first try was ended here: nothing is wrong with the server's CORS rules. */
  const at = { kind: 'server', method: 'GET', url: 'https://as.example/.well-known/oauth-authorization-server' }
  const steps = (first: object) =>
    judge(numbered([http({ status: 401, ok: false }), http({ ...at, status: 0, ok: false, ...first }), http({ ...at, response: {} })])).flow!.steps
  assert.equal(steps({ aborted: true })[2].status, 'ok')
  assert.equal(steps({})[2].hint!.code, 'corsHeader')
})

test('an http address from an https page is named as the reason, with no probe', async () => {
  const globalWithLocation = globalThis as { location?: unknown }
  const had = Object.getOwnPropertyDescriptor(globalThis, 'location')
  Object.defineProperty(globalThis, 'location', { value: { protocol: 'https:' }, configurable: true })
  try {
    const trace = createTrace({
      url: 'http://s.example/mcp',
      fetch: async () => {
        throw new TypeError('Failed to fetch')
      },
      probe: true,
    })
    await assert.rejects(trace.fetch('http://s.example/mcp', { method: 'POST', body: '{}' }))
    assert.equal(trace.events[0].reach, 'mixed')
    assert.equal(judge(trace.events).failure!.hint.code, 'mixed')
    const local = createTrace({
      url: 'http://localhost:3000/mcp',
      fetch: async () => {
        throw new TypeError('Failed to fetch')
      },
      probe: false,
    })
    await assert.rejects(local.fetch('http://localhost:3000/mcp', { method: 'POST', body: '{}' }))
    assert.equal(local.events[0].reach, undefined, 'localhost over http is allowed from https')
  } finally {
    if (had) Object.defineProperty(globalThis, 'location', had)
    else delete globalWithLocation.location
  }
})

test('judge: outside a sign-in, the last request says what failed: refused, a status, or nothing', () => {
  assert.equal(judge(numbered([http({ status: 401, ok: false })])).failure!.hint.code, 'denied')
  assert.equal(judge(numbered([http({ status: 403, ok: false })])).failure!.hint.code, 'forbidden', 'a 403 may be about rights, not only sign-in')
  const failure = judge(numbered([http({ status: 500, ok: false })])).failure!
  assert.deepEqual([failure.hint.code, failure.hint.status, failure.hint.host, failure.seq], ['status', 500, 's.example', 1])
  assert.equal(judge(numbered([http({ status: 500, ok: false }), http({})])).failure, null, 'a later success clears it')
  assert.equal(
    judge(numbered([http({}), http({ method: 'GET', status: 405, ok: false }), http({ method: 'DELETE', status: 500, ok: false })])).failure,
    null,
    'no event stream and a failed goodbye are not failures',
  )
  assert.equal(judge([]).failure, null)
  assert.equal(judge([]).flow, null)
})

test('judge: a failed sign-in is the failure only until something else happens', async () => {
  const trace = createTrace({
    url: 'https://s.example/mcp',
    fetch: async (url: unknown) => (String(url).includes('token') ? json(400, { error: 'invalid_grant' }) : json(500, {})),
  })
  trace.begin({ signIn: true })
  trace.redirect('https://as.example/authorize?client_id=c1&code_challenge=X&code_challenge_method=S256')
  trace.begin({ resume: true })
  trace.returned(new URLSearchParams({ code: 'the-code-1' }))
  await trace.fetch('https://as.example/token', { method: 'POST', body: 'grant_type=authorization_code&code=the-code-1' })
  let verdict = judge(trace.events)
  assert.equal(verdict.failure!.step, 'token')
  assert.equal(verdict.flow!.current, true)
  /* A plain reconnect that fails its own way: the notice is about that, and the sign-in is still there to look at. */
  trace.begin()
  await trace.fetch('https://s.example/mcp', { method: 'POST', body: '{"jsonrpc":"2.0","id":0,"method":"initialize"}' })
  verdict = judge(trace.events)
  assert.equal(verdict.failure!.step, undefined)
  assert.equal(verdict.failure!.hint.code, 'status')
  assert.equal(verdict.flow!.current, false)
  assert.equal(verdict.flow!.failed!.key, 'token')
  assert.equal(verdict.flow!.steps[7].status, 'none', 'the later request is not counted as the sign-in’s first MCP request')
})

test('judge: a token the SDK refreshes by itself is a flow of its own: refused, token, then through', async () => {
  const answers = [json(401, {}, { 'www-authenticate': 'Bearer' }), json(200, { access_token: 'new-token-1' }), json(200, {})]
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => answers.shift()! })
  trace.begin()
  await trace.fetch('https://s.example/mcp', { method: 'POST', body: '{}' })
  await trace.fetch('https://as.example/token', { method: 'POST', body: 'grant_type=refresh_token&refresh_token=old-refresh-1' })
  await trace.fetch('https://s.example/mcp', { method: 'POST', body: '{}' })
  const verdict = judge(trace.events)
  assert.deepEqual(
    verdict.flow!.steps.map((step) => step.status),
    ['ok', 'skip', 'skip', 'skip', 'skip', 'skip', 'ok', 'ok'],
  )
  assert.equal(verdict.failure, null)
  assert.equal(verdict.level(trace.events[0]), 'info')
  assert.ok(!JSON.stringify(trace.events).includes('old-refresh-1') && !JSON.stringify(trace.events).includes('new-token-1'))
})

test('judge: the new token still refused, a 401 the browser cannot read the header of, and a metadata document as the client', async () => {
  const answers = [json(401, {}), json(200, { access_token: 'tok-abcdef' }), json(401, {})]
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => answers.shift()! })
  trace.begin({ signIn: true })
  await trace.fetch('https://s.example/mcp', { method: 'POST', body: '{}' })
  trace.redirect('https://as.example/authorize?client_id=https%3A%2F%2Fapp.example%2Fclient.json&code_challenge=X&code_challenge_method=S256')
  trace.begin({ resume: true })
  trace.returned(new URLSearchParams({ code: 'the-code-2' }))
  await trace.fetch('https://as.example/token', { method: 'POST', body: 'grant_type=authorization_code&code=the-code-2' })
  await trace.fetch('https://s.example/mcp', { method: 'POST', body: '{}' })
  const stepsByKey = Object.fromEntries(judge(trace.events).flow!.steps.map((step) => [step.key, step]))
  assert.deepEqual([stepsByKey.unauth.status, stepsByKey.unauth.hint!.code], ['warn', 'noWww'])
  assert.deepEqual([stepsByKey.register.status, stepsByKey.register.how], ['ok', 'metadata'])
  assert.deepEqual([stepsByKey.ready.status, stepsByKey.ready.hint!.code], ['fail', 'stillDenied'])
  assert.equal(judge(trace.events).failure!.step, 'ready')
})

test('restore: the next run finishes the sign-in that was kept, also for a client that only taps', async () => {
  const first = createTrace({ url: 'https://s.example/mcp', fetch: async () => json(401, {}, { 'www-authenticate': 'Bearer' }) })
  first.begin({ signIn: true })
  await first.fetch('https://s.example/mcp', { method: 'POST', body: '{}' })
  first.redirect('https://as.example/authorize?client_id=c1&code_challenge=X&code_challenge_method=S256')
  const answers = [json(200, { access_token: 'tok-ghijkl' }), json(200, {})]
  const second = createTrace({ url: 'https://s.example/mcp', fetch: async () => answers.shift()! })
  second.restore(JSON.parse(JSON.stringify(first.export())))
  second.returned(new URLSearchParams({ code: 'the-code-3' }))
  second.tap({ send: async () => {} })
  await second.fetch('https://as.example/token', { method: 'POST', body: 'grant_type=authorization_code&code=the-code-3' })
  await second.fetch('https://s.example/mcp', { method: 'POST', body: '{}' })
  assert.deepEqual(
    judge(second.events).flow!.steps.map((step) => step.status),
    ['ok', 'skip', 'skip', 'ok', 'ok', 'ok', 'ok', 'ok'],
  )
  second.restore([])
  second.restore(null as never)
  second.restore([{ type: 'rpc', message: 'x' }, 'junk'] as never)
  assert.ok(!second.events.some((event) => event.type === 'rpc' && event.restored), 'only requests and notes come back from storage')
})

test('rowsOf: a request holds the messages it carried, a JSON-RPC error fails its row, and the filters pick rows', async () => {
  const trace = createTrace({
    url: 'https://s.example/mcp',
    fetch: async (url: unknown) => (String(url).includes('well-known') ? json(404, {}) : new Response(null, { status: 200 })),
  })
  trace.begin()
  trace.sent({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'x' } })
  await trace.fetch('https://s.example/mcp', { method: 'POST', body: '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"x"}}' })
  trace.received({ jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'Invalid params' } })
  trace.received({ jsonrpc: '2.0', method: 'notifications/message', params: {} })
  await trace.fetch('https://s.example/.well-known/x')
  const rows = rowsOf(trace.events)
  assert.deepEqual(
    rows.list.map((event) => event.type + ':' + (event.method || '')),
    ['http:POST', 'rpc:notifications/message', 'http:GET'],
  )
  const [post, note, other] = rows.list
  assert.deepEqual(
    rows.carried.get(post.seq)!.map((event) => event.dir),
    ['out', 'in'],
  )
  assert.equal(rows.level(post), 'fail', 'HTTP 200, but the message was answered with an error')
  assert.equal(rows.level(note), 'ok')
  assert.deepEqual(
    ['all', 'rpc', 'http', 'errors'].map((rowFilter) => rows.list.filter((event) => rows.keep(event, rowFilter as 'all')).length),
    [3, 2, 2, 2],
  )
  assert.equal(rows.keep(other, 'rpc'), false)
  assert.equal(rowsOf([]).list.length, 0)
})

test('toLog: a line for the request and one for its answer, each kind of event in its own form', async () => {
  const trace = createTrace({
    url: 'https://s.example/mcp',
    fetch: async (url: unknown) => {
      if (String(url).includes('down')) throw new TypeError('Failed to fetch')
      return json(401, { error: 'invalid_token' }, { 'www-authenticate': 'Bearer realm="x"' })
    },
    probe: false,
  })
  trace.begin({ signIn: true })
  trace.sent({ jsonrpc: '2.0', id: 0, method: 'initialize' })
  await trace.fetch('https://s.example/mcp', { method: 'POST', body: '{"jsonrpc":"2.0","id":0,"method":"initialize"}' })
  await assert.rejects(trace.fetch('https://down.example/token', { method: 'POST', body: 'grant_type=authorization_code&code=the-code-4' }))
  trace.redirect('https://as.example/authorize?client_id=c1&code_challenge=X&code_challenge_method=S256')
  trace.returned(new URLSearchParams({ error: 'access_denied' }))
  trace.issuerDiffers('https://as.example', 'https://b.example')
  trace.received({ jsonrpc: '2.0', id: 9, error: { code: -1, message: 'boom' } })
  const lines = toLog(trace.events).split('\n')
  const body = (line: string) => line.replace(/^\d\d:\d\d:\d\d\.\d{3} /, '')
  assert.ok(
    lines.every((line) => /^\d\d:\d\d:\d\d\.\d{3} /.test(line)),
    'every line starts with the time',
  )
  assert.deepEqual(lines.map(body), [
    '● sign-in started',
    '⇢ initialize #0',
    '→ POST   https://s.example/mcp  initialize #0',
    '← 401    ' + trace.events[2].ms + 'ms  www-authenticate: Bearer realm="x"  {"error":"invalid_token"}',
    '→ POST   https://down.example/token  {"grant_type":"authorization_code","code":"[REDACTED]"}',
    '✕ no answer  ' + trace.events[3].ms + 'ms  Failed to fetch',
    '● client: saved registration c1',
    '↗ authorization page  https://as.example/authorize?client_id=c1&code_challenge=X&code_challenge_method=S256',
    '↙ returned  {"error":"access_denied"}',
    '✕ authorization server metadata not used: looked up at https://as.example, says its issuer is https://b.example',
    '⇠ error #9  error -1 boom',
  ])
  assert.equal(toLog([]), '')
})

test('failureText and the strings: a sentence for every hint, in both languages, with the same keys', () => {
  const keys = (object: Record<string, unknown>, at = ''): string[] =>
    Object.entries(object).flatMap(([key, value]) => (value && typeof value === 'object' ? keys(value as Record<string, unknown>, at + key + '.') : [at + key]))
  assert.deepEqual(keys(STRINGS.ko).sort(), keys(STRINGS.en).sort())
  assert.deepEqual(failureText({ step: 'token', seq: 1, hint: { code: 'oauthError', status: 400, error: 'invalid_grant', description: '' } }, { lang: 'en' }), {
    title: 'OAuth stopped at step 7, Token exchange.',
    detail: 'The server answered 400: invalid_grant.',
  })
  assert.deepEqual(failureText({ seq: 1, hint: { code: 'cors', host: 'a.example' } }, { lang: 'ko' }), {
    title: '연결하지 못했어요.',
    detail: 'a.example 서버는 응답하지만 이 페이지의 요청을 허용하지 않아요 (CORS). Access-Control-Allow-Origin과 Allow-Headers를 확인하세요.',
  })
  assert.equal(
    failureText({ seq: 1, hint: { code: 'cors', host: 'a.example' } }, { ui: { failed: 'Nope', hints: { cors: 'blocked: {host}' } } })!.detail,
    'blocked: a.example',
    'any string can be replaced',
  )
  assert.equal(failureText(null), null)
  /* Every hint code the judge can give has a sentence. */
  for (const code of [
    'cors',
    'unreachable',
    'unreachableHttps',
    'local',
    'mixed',
    'noAnswer',
    'ended',
    'oauthError',
    'status',
    'returnError',
    'noWww',
    'noPrm',
    'corsHeader',
    'noDcr',
    'clientMoved',
    'issuerMetadata',
    'issuerAnswer',
    'stillDenied',
    'denied',
    'forbidden',
    'rpcError',
    'notMcpAddress',
    'notMcpAnswer',
    'modernBlocked',
    'probe',
    'probeBlocked',
    'noStream',
    'held',
    'redirected',
    'sessionHidden',
  ]) {
    for (const lang of ['en', 'ko'] as const) assert.ok((STRINGS[lang].hints as Record<string, string>)[code], lang + ' has ' + code)
  }
})

test('JSON-RPC messages: a credential in a tool argument or a result is hidden by name and scrubbed elsewhere, a plain "code" or "key" is not', () => {
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => new Response(null) })
  trace.begin()
  trace.sent({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'login', arguments: { user: 'kim', password: 'hunter2hunter2', code: 'print(1)', key: 'row-7', nested: { api_key: 'sk-ARG-123456' } } },
  })
  trace.received({
    jsonrpc: '2.0',
    id: 1,
    result: { content: [{ type: 'text', text: 'your key is sk-ARG-123456' }], structuredContent: { access_token: 'tok-RESULT-9876', expires_in: 60 } },
  })
  trace.received({ jsonrpc: '2.0', id: 2, error: { code: -32000, message: 'tok-RESULT-9876 expired' } })
  const [out, back, err] = trace.events
  const args = out.message.params.arguments
  assert.deepEqual(args, { user: 'kim', password: HIDE, code: 'print(1)', key: 'row-7', nested: { api_key: HIDE } })
  assert.equal(back.message.result.content[0].text, 'your key is ' + HIDE)
  assert.deepEqual(back.message.result.structuredContent, { access_token: HIDE, expires_in: 60 })
  assert.deepEqual(err.message.error, { code: -32000, message: HIDE + ' expired' })
  const all = JSON.stringify(trace.events) + toLog(trace.events, { messages: true })
  for (const secret of ['hunter2hunter2', 'sk-ARG-123456', 'tok-RESULT-9876']) assert.ok(!all.includes(secret), secret)
})

test('maskedMessage: a credential written in a text is hidden by its name, and the rest of the text is as it was', () => {
  for (const [text, shown] of [
    ['{"user": "kim", "password": "hunter2"}', `{"user": "kim", "password": "${HIDE}"}`],
    ['{\n  "accessToken" : "a\\"b\\\\",\n  "id": 12345678901234567890\n}', `{\n  "accessToken" : "${HIDE}",\n  "id": 12345678901234567890\n}`],
    ['{"a":{"list":[{"api_key":"x"},{"api_key":77}]}}', `{"a":{"list":[{"api_key":"${HIDE}"},{"api_key":"${HIDE}"}]}}`],
    ['Signed in: {"token":"t"} (ok)', `Signed in: {"token":"${HIDE}"} (ok)`],
    ["{'user': 'kim', 'password': 'it\\'s'}", `{'user': 'kim', 'password': '${HIDE}'}`],
    ['{"access_token":"cut off he', `{"access_token":"${HIDE}`],
    ['{"access_token":"cut off\\', `{"access_token":"${HIDE}`],
    ['postgres://app:s3cret@db.example/x and redis://:pw@cache', `postgres://app:${HIDE}@db.example/x and redis://:${HIDE}@cache`],
    ['git clone https://ghp_9f8a7b6c5d4e3f2a1b0c@github.example/a', `git clone https://${HIDE}@github.example/a`],
    ['see (https://s.example/a?page=2&api_key=abc) now', `see (https://s.example/a?page=2&api_key=${HIDE}) now`],
  ]) {
    assert.equal(maskedMessage(text), shown)
    assert.deepEqual(maskedMessage({ content: [{ type: 'text', text }] }), { content: [{ type: 'text', text: shown }] })
    assert.equal(maskedMessage(shown), shown, 'the same again changes nothing')
  }
})

test('maskedMessage: a credential in JSON inside a JSON text is hidden by its name, up to three levels in, and each level can still be read', () => {
  const inner = { user: 'kim', password: 'a"b\\c/d', api_key: 123456, token: '', next_page_token: 'abc', note: 'x "y"\nz' }
  const hiddenIn = (value: object) => ({ ...value, password: HIDE, api_key: HIDE })
  type Write = (value: unknown) => string
  const writers: Record<string, Write> = {
    JavaScript: (value) => JSON.stringify(value),
    'JavaScript, on lines of their own': (value) => JSON.stringify(value, null, 2),
    PHP: (value) => JSON.stringify(value).replaceAll('/', '\\/'),
  }
  for (const [name, write] of Object.entries(writers)) {
    const levels = [
      (value: object) => write(value),
      (value: object) => write({ status: 200, body: write(value) }),
      (value: object) => write([{ text: write({ body: write(value) }) }]),
      (value: object) => write({ a: write({ b: write({ c: write(value) }) }) }),
    ]
    for (const [level, whole] of levels.entries()) {
      const shown = maskedMessage(whole(inner))
      assert.equal(shown, whole(hiddenIn(inner)), `${name}, ${level}`)
      assert.equal(maskedMessage(shown), shown, 'the same again changes nothing')
      assert.equal(maskedMessage(whole({ user: 'kim', tokens: 5 })), whole({ user: 'kim', tokens: 5 }))
    }
  }
  for (const [text, shown] of [
    [String.raw`log {"body":"{\"access_token\":\"cut off he`, String.raw`log {"body":"{\"access_token\":\"${HIDE}`],
    [String.raw`log {"body":"{\"access_token\":\"cut off\\`, String.raw`log {"body":"{\"access_token\":\"${HIDE}`],
    [String.raw`{"code":"const a = {\"token\": \"abc\"}"}`, String.raw`{"code":"const a = {\"token\": \"${HIDE}\"}"}`],
    [String.raw`{"body":"{\"token\":\"[REDACTED]\",\"secret\":\"{secret}\"}"}`, String.raw`{"body":"{\"token\":\"[REDACTED]\",\"secret\":\"{secret}\"}"}`],
    /* Cut off inside: what is hidden ends where the string around it does. */
    [String.raw`{"body":"{\"token\":\"cut","user":"kim"}`, String.raw`{"body":"{\"token\":\"${HIDE}","user":"kim"}`],
    [String.raw`{"body":"{\"token\":","user":"kim"}`, String.raw`{"body":"{\"token\":","user":"kim"}`],
    /* As str() of Python writes it. */
    [String.raw`{'a': '{"b":"{\\"token\\":\\"x y\\",\\"n\\":1}"}'}`, String.raw`{'a': '{"b":"{\\"token\\":\\"${HIDE}\\",\\"n\\":1}"}'}`],
    [String.raw`{'a': '{"b":"{\\"api_key\\":12345}"}'}`, String.raw`{'a': '{"b":"{\\"api_key\\":\\"${HIDE}\\"}"}'}`],
    /* A \ before a quote is a sign of the value here. Undone, the quote would not end it. */
    [String.raw`{"password":"a\\","user":"kim","note":"x"}`, `{"password":"${HIDE}","user":"kim","note":"x"}`],
    [String.raw`C:\new\token: "x", \d+ and \"a\"`, String.raw`C:\new\token: "x", \d+ and \"a\"`],
  ])
    assert.equal(maskedMessage(text), shown)
})

test('maskedMessage: a credential in an address is hidden whole however JSON writes the signs in it', () => {
  for (const [text, shown] of [
    /* Go, Gson, PHP and .NET. */
    [String.raw`{"u":"https://h.example/cb?a=1\u0026api_key=abc123\u0026b=2"}`, String.raw`{"u":"https://h.example/cb?a=1\u0026api_key=${HIDE}\u0026b=2"}`],
    [String.raw`{"u":"https:\/\/h.example\/cb?api_key=ab\/cd\/ef&b=2"}`, String.raw`{"u":"https:\/\/h.example\/cb?api_key=${HIDE}&b=2"}`],
    [String.raw`{"u":"https://h.example/cb?api_key=ab\u002Bcd"}`, `{"u":"https://h.example/cb?api_key=${HIDE}"}`],
    [String.raw`{"db":"postgres:\/\/app:pw@db.example\/x"}`, String.raw`{"db":"postgres:\/\/app:${HIDE}@db.example\/x"}`],
    [String.raw`{"db":"https:\/\/ghp_9f8a7b6c5d4e3f2a1b0c@github.example"}`, String.raw`{"db":"https:\/\/${HIDE}@github.example"}`],
    [String.raw`{"b":"{\"db\":\"postgres:\\/\\/app:pw@db.example\"}"}`, String.raw`{"b":"{\"db\":\"postgres:\\/\\/app:${HIDE}@db.example\"}"}`],
    [String.raw`{"u":"https://h.example/?page=1\u0026author=kim"}`, String.raw`{"u":"https://h.example/?page=1\u0026author=kim"}`],
    /* An address and a mail after it: what is between them is no password. */
    ...['\\"', '\\u0022', '\\u0027', '\\u003E, \\u003C'].map((end) => {
      const text = `{"b":"${end}u${end}:${end}https://h.example${end},${end}m${end}:${end}kim@h.example${end}"}`
      return [text, text]
    }),
  ])
    assert.equal(maskedMessage(text), shown)
})

test('maskedMessage: a text with no credential in it stays as it is, and so does a place for one', () => {
  for (const text of [
    '{"token":"","password":null,"secret":true,"next_page_token":"abc","key":"row-7","code":"print(1)"}',
    '{"password":{"type":"string"}}',
    'postgres://user:{password}@host, https://user:<token>@host, https://user:${DB_PASS}@host, https://user@host',
    'https://s.example/?api_key={api_key}&token=<token>',
    '{"token":"${TOKEN}"}',
    'mail kim@s.example at 10:30, the password: ask Kim',
    'https://github.example/a/commit/9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a?plain=1',
    '',
  ])
    assert.equal(maskedMessage(text), text)
  const schema = { inputSchema: { properties: { url: { description: 'such as postgres://user:password@host or {"password":"x"}' } } } }
  assert.deepEqual(maskedMessage(schema), schema)
})

test('JSON-RPC messages: a credential in an answer that is JSON as text is hidden there and wherever it is said again, and a word is not', () => {
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => new Response(null) })
  trace.begin()
  trace.received({
    jsonrpc: '2.0',
    id: 1,
    result: { content: [{ type: 'text', text: '{"session_token":"tok-TEXT-9876","password":"example","tokens":3,"token":100000}' }] },
  })
  trace.sent({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'use', arguments: { with: 'tok-TEXT-9876', count: 100000, words: 'an example' } } })
  const [answer, next] = trace.events
  assert.equal(answer.message.result.content[0].text, `{"session_token":"${HIDE}","password":"${HIDE}","tokens":3,"token":"${HIDE}"}`)
  assert.deepEqual(next.message.params.arguments, { with: HIDE, count: 100000, words: 'an example' })
  assert.ok(!toLog(trace.events, { messages: true }).includes('tok-TEXT-9876'))
})

test('JSON-RPC messages: a credential in JSON inside a JSON text is hidden wherever it is said again too', () => {
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => new Response(null) })
  trace.begin()
  const body = JSON.stringify({ refresh_token: 'tok-INNER-9876', password: 'example' })
  const url = String.raw`"https://h.example/?a=1\u0026api_key=key-INNER-5432"`
  trace.received({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: `{"body":${JSON.stringify(body)},"url":${url}}` }] } })
  trace.sent({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'use', arguments: { with: 'tok-INNER-9876, key-INNER-5432, an example' } } })
  assert.equal(trace.events[1].message.params.arguments.with, `${HIDE}, ${HIDE}, an example`)
  assert.doesNotMatch(toLog(trace.events, { messages: true }), /INNER/)
})

test('JSON-RPC messages: a field called password in a schema is no secret, and its words are shown everywhere', () => {
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => new Response(null) })
  const schema = {
    type: 'object',
    properties: { password: { type: 'string', description: 'The word to sign in with' }, api_key: { type: 'string', title: 'Key' } },
    required: ['password'],
  }
  const tools = { tools: [{ name: 'login', inputSchema: schema, outputSchema: schema }] }
  const question = { message: 'Sign in with a string', requestedSchema: schema }
  trace.received({ jsonrpc: '2.0', id: 1, result: tools })
  trace.received({ jsonrpc: '2.0', id: 2, method: 'elicitation/create', params: question })
  trace.sent({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'echo', arguments: { text: 'replace a string' } } })
  trace.sent({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'login', arguments: { password: 'hunter2hunter2' } } })
  const [listed, asked, call, login] = trace.events.map(({ message }) => message)
  assert.deepEqual([listed.result, asked.params], [tools, question])
  assert.equal(call.params.arguments.text, 'replace a string')
  assert.equal(login.params.arguments.password, HIDE)
})

test('an answer with thousands of values under the name of a secret takes no time, nor does what comes after it, and each of them is hidden', () => {
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => new Response(null) })
  const answer = (rows: object[]) => trace.received({ jsonrpc: '2.0', id: 1, result: { structuredContent: { rows } } })
  const numbers = Array.from({ length: 40000 }, (_, row) => row)
  const took = cpuTime(() => {
    answer(numbers.map((row) => ({ token: 'tok-48151623-' + row, says: 'row number ' + row })))
    answer(numbers.map((row) => ({ says: 'an ordinary line of text, number ' + row })))
  })
  assert.ok(took < 15000, `it took ${Math.round(took)} ms`)
  const shown = trace.events[0].message.result.structuredContent.rows
  assert.deepEqual([shown.length, shown[39999]], [40000, { token: HIDE, says: 'row number 39999' }])
})

test('JSON-RPC messages: the same credential names in camelCase are hidden too, and ordinary camelCase names are not', () => {
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => new Response(null) })
  trace.begin()
  trace.sent({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: {
      name: 'call',
      arguments: {
        accessToken: 'at-CAMEL-111111',
        refreshToken: 'rt-CAMEL-222222',
        clientSecret: 'cs-CAMEL-333333',
        apiKey: 'ak-CAMEL-444444',
        privateKey: 'pk-CAMEL-555555',
        XApiKey: 'xk-CAMEL-666666',
        tokenCount: 12,
        keyName: 'row-7',
        userId: 'kim',
      },
    },
  })
  const args = trace.events[0].message.params.arguments
  for (const key of ['accessToken', 'refreshToken', 'clientSecret', 'apiKey', 'privateKey', 'XApiKey']) assert.equal(args[key], HIDE, key)
  assert.deepEqual([args.tokenCount, args.keyName, args.userId], [12, 'row-7', 'kim'])
  const all = JSON.stringify(trace.events) + toLog(trace.events, { messages: true })
  for (const secret of ['at-CAMEL', 'rt-CAMEL', 'cs-CAMEL', 'ak-CAMEL', 'pk-CAMEL', 'xk-CAMEL']) assert.ok(!all.includes(secret), secret)
})

test('an address: a token as a piece of the path is hidden, ordinary path words are not', async () => {
  assert.equal(maskedUrl('https://s.example/api/mcp/s/sk_live_9f8a7b6c5d4e3f2a1b0c/mcp?x=1'), 'https://s.example/api/mcp/s/' + HIDE + '/mcp?x=1')
  for (const url of [
    'https://s.example/.well-known/oauth-protected-resource/mcp',
    'https://s.example/.well-known/oauth-authorization-server',
    'https://s.example/v1/servers/microsoft-learn-mcp-server-2025/mcp',
    'https://learn.microsoft.com/api/mcp',
  ])
    assert.equal(maskedUrl(url), url)
  const trace = createTrace({
    url: 'https://s.example/s/sk_live_9f8a7b6c5d4e3f2a1b0c/mcp',
    fetch: async () => {
      throw new TypeError('Failed to fetch https://s.example/s/sk_live_9f8a7b6c5d4e3f2a1b0c/mcp')
    },
    probe: false,
  })
  await assert.rejects(trace.fetch('https://s.example/s/sk_live_9f8a7b6c5d4e3f2a1b0c/mcp', { method: 'POST', body: '{}' }))
  assert.equal(trace.events[0].kind, 'mcp')
  assert.equal(trace.events[0].url, 'https://s.example/s/' + HIDE + '/mcp')
  assert.ok(!(JSON.stringify(trace.events) + toLog(trace.events)).includes('sk_live_9f8a7b6c5d4e3f2a1b0c'))
})

test('an address: a token in base64 with its = at the end, one after a name and a :, and a short name for a password are hidden too', async () => {
  const [padded, bot] = ['NDhhYzQ3ZjQtYjQ2Mi00YmE2LTk3ZDctMWE4==', 'AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw']
  for (const [url, shown, secret] of [
    [`https://s.example/s/${padded}/mcp`, `https://s.example/s/${HIDE}/mcp`, padded],
    [`https://s.example/s/${encodeURIComponent(padded)}/mcp`, `https://s.example/s/${HIDE}/mcp`, padded],
    [`https://s.example/bot123456789:${bot}/mcp`, `https://s.example/${HIDE}/mcp`, bot],
    ['https://s.example/mcp?pwd=opensesame&compass=north', `https://s.example/mcp?pwd=${HIDE}&compass=north`, 'opensesame'],
    ['https://s.example/mcp?db_pass=opensesame&bypass=1', `https://s.example/mcp?db_pass=${HIDE}&bypass=1`, 'opensesame'],
  ]) {
    assert.equal(maskedUrl(url), shown)
    const trace = createTrace({
      url,
      fetch: async () => {
        throw new TypeError('no way to ' + secret)
      },
      probe: false,
    })
    await assert.rejects(trace.fetch(url, { method: 'POST', body: '{}' }))
    assert.ok(!(JSON.stringify(trace.events) + toLog(trace.events)).includes(secret), url)
  }
  for (const url of ['https://s.example/v1/models/gemini-pro:generateContent', 'https://s.example/urn:example:server/mcp', 'https://s.example/a=b/mcp'])
    assert.equal(maskedUrl(url), url)
})

test('an address: a personal access token by its short name, and what looks like a token under a name of one letter, are hidden', async () => {
  const key = '9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c'
  for (const [query, shown, secret] of [
    ['?pat=opensesame', `?pat=${HIDE}`, 'opensesame'],
    ['?github_pat=opensesame&x=1', `?github_pat=${HIDE}&x=1`, 'opensesame'],
    [`?k=${key}`, `?k=${HIDE}`, key],
    [`?page=2&t=${key}`, `?page=2&t=${HIDE}`, key],
  ]) {
    const url = 'https://s.example/mcp' + query
    assert.equal(maskedUrl(url), 'https://s.example/mcp' + shown)
    const trace = createTrace({
      url,
      fetch: async () => {
        throw new TypeError('no way to ' + secret)
      },
      probe: false,
    })
    await assert.rejects(trace.fetch(url, { method: 'POST', body: '{}' }))
    assert.ok(!(JSON.stringify(trace.events) + toLog(trace.events)).includes(secret), url)
  }
  for (const query of ['?k=5&t=dark', '?t=2026-12-29', '?path=opensesame&pattern=a', '?q=my-server-v2-2024-production', `?id=${key}`])
    assert.equal(maskedUrl('https://s.example/mcp' + query), 'https://s.example/mcp' + query)
})

test('an address: a key after ; , @ or =, one that is the whole query, and one after a word and a - are hidden too', async () => {
  const key = '9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c'
  for (const [url, shown] of [
    [`https://s.example/mcp;key=${key}`, `https://s.example/${HIDE}`],
    [`https://s.example/a,${key}/mcp`, `https://s.example/${HIDE}/mcp`],
    [`https://s.example/user@${key}/mcp`, `https://s.example/${HIDE}/mcp`],
    [`https://s.example/k=${key}/mcp`, `https://s.example/${HIDE}/mcp`],
    [`https://s.example/key-${key}/mcp`, `https://s.example/${HIDE}/mcp`],
    [`https://s.example/mcp?${key}`, `https://s.example/mcp?${HIDE}`],
    [`https://s.example/mcp?x=1&${key}#top`, `https://s.example/mcp?x=1&${HIDE}#top`],
  ]) {
    assert.equal(maskedUrl(url), shown)
    const trace = createTrace({
      url,
      fetch: async () => {
        throw new TypeError('Failed to fetch ' + url)
      },
      probe: false,
    })
    await assert.rejects(trace.fetch(url, { method: 'POST', body: '{}' }))
    assert.ok(!(JSON.stringify(trace.events) + toLog(trace.events)).includes(key), url)
  }
  for (const url of [
    'https://s.example/my-server-v2-2024-production/mcp',
    'https://s.example/docs/model-context-protocol-reference-2025/mcp',
    'https://s.example/mcp?flag&x=1',
    'https://s.example/mcp;v=2/tools,prompts',
  ])
    assert.equal(maskedUrl(url), url)
})

/* ---- which way the protocol is spoken ---- */

test('revisionLevel: current from 2026-07-28, info for 2025-11-25, warn for anything older, nothing for no revision', () => {
  assert.deepEqual(['2026-07-28', '2027-01-15', '2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'].map(revisionLevel), [
    'current',
    'current',
    'info',
    'warn',
    'warn',
    'warn',
  ])
  assert.deepEqual(
    [undefined, null, '', 'draft', '2025'].map((value) => revisionLevel(value as string)),
    [null, null, null, null, null],
  )
})

const connected = async (path: string, hooks = {}) => {
  const conn = new Conn({ key: 'k', url: base + path }, hooks)
  await conn.connect()
  conn.close()
  return conn.trace.events
}

test('protocolOf: a modern server answered the probe, and nothing in the trace is marked as failed', async () => {
  const events = await connected('/modern-mcp')
  const protocol = protocolOf(events)
  assert.deepEqual(
    [protocol.era, protocol.version, protocol.level, protocol.fellBack, protocol.probe!.ok, protocol.probe!.asked],
    ['modern', '2026-07-28', 'current', false, true, '2026-07-28'],
  )
  const rows = rowsOf(events)
  assert.deepEqual(
    rows.list.filter((event) => rows.keep(event, 'errors')).map((event) => event.method + ' ' + event.status),
    [],
  )
  assert.equal(judge(events).failure, null)
})

test('protocolOf: a 2025 server did not answer the probe, initialize was used, and the probe is a note, not an error', async () => {
  const events = await connected('/mcp')
  const protocol = protocolOf(events)
  assert.deepEqual(
    [protocol.era, protocol.version, protocol.level, protocol.fellBack, protocol.probe!.ok, protocol.probe!.status],
    ['legacy', '2025-11-25', 'info', true, false, 400],
  )
  assert.match(protocol.probe!.error!, /not initialized/i, 'what the server said to the probe')
  const rows = rowsOf(events)
  const probeRow = rows.list.find((event) => event.seq === protocol.probe!.seq)!
  assert.equal(probeRow.type, 'http')
  assert.equal(rows.level(probeRow), 'info')
  assert.deepEqual(
    rows.list.filter((event) => rows.keep(event, 'errors') && rows.level(event) === 'fail'),
    [],
    'nothing failed',
  )
  assert.equal(judge(events).failure, null)
})

test('a probe that was not answered is no error either once the sign-in is back from the authorization page', async () => {
  const answers = [json(400, { error: 'no session' }), json(200, {}), json(401, {})]
  const trace = createTrace({ url: 'https://s.example/mcp', probe: false, fetch: async () => answers.shift()! })
  trace.begin({ signIn: true })
  for (const [id, method] of ['server/discover', 'initialize', 'tools/list'].entries()) {
    const message = { jsonrpc: '2.0', id, method }
    trace.sent(message)
    await trace.fetch('https://s.example/mcp', { method: 'POST', body: JSON.stringify(message) })
  }
  const back = createTrace({ url: 'https://s.example/mcp', probe: false, fetch: async () => json(200, {}) })
  back.restore(JSON.parse(JSON.stringify(trace.export())))
  for (const { events } of [trace, back]) {
    const { list, level } = rowsOf(events)
    assert.deepEqual(list.filter((event) => event.type === 'http').map(level), ['info', 'ok', 'fail'])
  }
})

test('protocolOf: older revisions are a warning level, and with negotiation off there is no probe', async () => {
  for (const [path, version] of [
    ['/rev-2025-06-18-mcp', '2025-06-18'],
    ['/rev-2025-03-26-mcp', '2025-03-26'],
  ]) {
    const protocol = protocolOf(await connected(path))
    assert.deepEqual([protocol.era, protocol.version, protocol.level, protocol.fellBack], ['legacy', version, 'warn', true])
  }
  const off = protocolOf(await connected('/mcp', { negotiation: 'legacy' }))
  assert.deepEqual([off.era, off.version, off.probe, off.fellBack], ['legacy', '2025-11-25', null, false])
  assert.deepEqual(protocolOf([]), { era: null, version: null, level: null, probe: null, fellBack: false })
})

test('protocolOf: a server that answers the probe with a JSON-RPC error (method not found) is a fallback too', () => {
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => new Response(null) })
  trace.begin()
  trace.sent({ jsonrpc: '2.0', id: 'p1', method: 'server/discover', params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } } })
  trace.received({ jsonrpc: '2.0', id: 'p1', error: { code: -32601, message: 'Method not found' } })
  trace.sent({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-11-25' } })
  trace.received({ jsonrpc: '2.0', id: 0, result: { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'x', version: '1' } } })
  const protocol = protocolOf(trace.events)
  assert.deepEqual(
    [protocol.era, protocol.version, protocol.level, protocol.fellBack, protocol.probe!.error],
    ['legacy', '2025-06-18', 'warn', true, 'Method not found'],
  )
  const verdict = judge(trace.events)
  assert.deepEqual(
    trace.events.slice(0, 2).map((event) => verdict.level(event)),
    ['info', 'info'],
    'the unanswered probe and its error are not failures',
  )
  /* While still connecting (probe sent, nothing back yet) there is no verdict. */
  const early = createTrace({ url: 'https://s.example/mcp', fetch: async () => new Response(null) })
  early.begin()
  early.sent({ jsonrpc: '2.0', id: 'p1', method: 'server/discover', params: {} })
  assert.deepEqual([protocolOf(early.events).era, protocolOf(early.events).fellBack], [null, false])
})

/*
 * What a browser sees of a server whose CORS rules were written for an earlier revision: server/discover never gets out (Mcp-Method is
 * not allowed), the no-cors look finds the server there, and initialize goes through and is answered with `initialize`.
 */
async function narrowCors(initialize: () => Response) {
  const trace = createTrace({
    url: 'https://s.example/mcp',
    probe: true,
    fetch: (async (_url: unknown, init?: RequestInit) => {
      if (init && init.mode === 'no-cors') return new Response(null)
      if (String(init && init.body).includes('server/discover')) throw new TypeError('Failed to fetch')
      return initialize()
    }) as typeof fetch,
  })
  const post = async (message: { id: string | number; method: string; params: object }) => {
    const request = { jsonrpc: '2.0', ...message }
    trace.sent(request)
    const response = await trace.fetch('https://s.example/mcp', { method: 'POST', body: JSON.stringify(request) }).catch(() => null)
    if (response && response.ok) trace.received(await response.json())
  }
  trace.begin()
  await post({ id: 'p1', method: 'server/discover', params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } } })
  await post({ id: 0, method: 'initialize', params: { protocolVersion: '2025-11-25' } })
  await new Promise((resolve) => setTimeout(resolve, 5))
  return trace.events
}
const unsupported = (supported: unknown) => ({
  jsonrpc: '2.0',
  id: 0,
  error: { code: -32022, message: 'Unsupported protocol version: 2025-11-25', data: { supported, requested: '2025-11-25' } },
})

test('judge: a 2026-only server whose CORS rules block the first request says so, not what it answered to initialize', async () => {
  for (const [name, answer] of [
    ['refused with 400', () => json(400, unsupported(['2026-07-28']))],
    ['refused with 200', () => json(200, unsupported(['2026-07-28']))],
    ['does not know initialize', () => json(404, { jsonrpc: '2.0', id: 0, error: { code: -32601, message: 'Method not found: initialize' } })],
    ['looks for the header first', () => json(400, { jsonrpc: '2.0', id: 0, error: { code: -32020, message: 'the Mcp-Method header is absent' } })],
  ] as [string, () => Response][]) {
    const events = await narrowCors(answer)
    const failure = judge(events).failure!
    assert.deepEqual(failure.hint, { code: 'modernBlocked', host: 's.example', asked: '2026-07-28' }, name)
    const initialize = events.find((event) => event.type === 'http' && event.rpc![0].method === 'initialize')!
    assert.equal(failure.seq, initialize.seq, name + ': the row the notice opens')
    assert.equal(judge(events).level(initialize), 'fail', name)
    assert.match(failureText(failure, { lang: 'en' })!.detail, /speaks only the 2026-07-28 way.*Mcp-Method and Mcp-Name to Access-Control-Allow-Headers/)
    assert.match(failureText(failure, { lang: 'ko' })!.detail, /2026-07-28 방식만.*Mcp-Method, Mcp-Name/)
  }
})

test('judge: a refused initialize is not laid on CORS when nothing says the server speaks 2026-07-28, or when the first request got through', async () => {
  const older = judge(await narrowCors(() => json(400, unsupported(['2025-06-18'])))).failure!
  assert.equal(older.hint.code, 'rpcError')
  for (const odd of [undefined, 'none', [null, {}]]) assert.equal(judge(await narrowCors(() => json(400, unsupported(odd)))).failure!.hint.code, 'rpcError')
  assert.equal(judge(await narrowCors(() => json(500, {}))).failure!.hint.code, 'status')
  assert.equal(judge(await narrowCors(() => json(401, {}))).failure!.hint.code, 'denied')
  /* The same refusal, after a server/discover that was answered. */
  const events = await narrowCors(() => json(400, unsupported(['2026-07-28'])))
  Object.assign(events[1], { status: 400, reach: undefined })
  assert.equal(judge(events).failure!.hint.code, 'rpcError')
})

test('protocolOf: a first request the browser blocked is told from one the server answered', async () => {
  const events = await narrowCors(() => json(200, { jsonrpc: '2.0', id: 0, result: { protocolVersion: '2025-11-25', capabilities: {} } }))
  const { era, fellBack, probe } = protocolOf(events)
  assert.deepEqual([era, fellBack, probe!.ok, probe!.status, probe!.reach], ['legacy', true, false, 0, 'cors'])
  assert.equal(judge(events).failure, null, 'it connected')
})

test('judge: an answer to connecting that no MCP server gives says to check the address', () => {
  const connect = { rpc: [{ method: 'server/discover', id: 'p1' }] }
  const codeOf = (fields: object) => judge(numbered([http({ ...connect, ...fields })])).failure?.hint.code
  const withType = (type: string) => ({ resHeaders: { 'content-type': type } })
  assert.equal(codeOf({ status: 404, ok: false }), 'notMcpAddress')
  assert.equal(codeOf({ status: 405, ok: false }), 'notMcpAddress')
  assert.equal(codeOf({ status: 404, ok: false, rpc: [{ method: 'tools/call', id: 1 }] }), 'status', 'only while connecting')
  assert.equal(codeOf({ status: 404, ok: false, response: { jsonrpc: '2.0', id: 'p1', error: { code: -32601, message: 'no' } } }), 'rpcError', 'an MCP answer')
  assert.equal(codeOf(withType('text/html; charset=utf-8')), 'notMcpAnswer')
  assert.equal(codeOf(withType('text/plain')), 'notMcpAnswer')
  for (const type of ['application/json', 'Application/JSON; charset=utf-8', 'application/problem+json', 'text/event-stream'])
    assert.equal(codeOf(withType(type)), undefined, type)
  assert.equal(codeOf({}), undefined, 'no type to read, and nothing known of a reply')
  /* No type and no reply to the message it carried: an empty answer. */
  const asked = { type: 'rpc', dir: 'out', method: 'server/discover', id: 'p1', message: {}, http: 2 }
  assert.equal(judge(numbered([asked, http(connect)])).failure!.hint.code, 'notMcpAnswer')
  assert.equal(judge(numbered([{ ...asked, reply: 3 }, http(connect), { type: 'rpc', dir: 'in', message: { result: {} }, to: 1 }])).failure, null)
  assert.match(failureText({ seq: 1, hint: { code: 'notMcpAddress', host: 's.example', status: 404 } }, { lang: 'en' })!.detail, /answered 404.*Check the path/)
})

test('judge: a first request answered with a web page, or with nothing, is no failure of a server that then works the earlier way', () => {
  const page = { resHeaders: { 'content-type': 'text/html' } }
  const connectingWith = (probed: object, initialized: object) =>
    numbered([
      { type: 'rpc', dir: 'out', method: 'server/discover', id: 'p1', message: {}, http: 2 },
      http({ rpc: [{ method: 'server/discover', id: 'p1' }], ...probed }),
      { type: 'rpc', dir: 'out', method: 'initialize', id: 0, message: {}, http: 4, ...initialized },
      http({ rpc: [{ method: 'initialize', id: 0 }], ...('reply' in initialized ? {} : page) }),
      ...('reply' in initialized ? [{ type: 'rpc', dir: 'in', message: { result: { protocolVersion: '2025-11-25' } }, to: 3 }] : []),
    ])
  for (const probed of [page, {}]) {
    const works = connectingWith(probed, { reply: 5 })
    const judged = judge(works)
    assert.deepEqual([judged.failure, judged.level(works[1]), judged.hintFor(works[1])], [null, 'info', null])
  }
  const neither = connectingWith(page, {})
  assert.deepEqual([judge(neither).failure!.hint.code, judge(neither).failure!.seq], ['notMcpAnswer', 4], 'a web page to both is the wrong address')
})

test('judge: a 403 says what the server says of it, and is about rights or sign-in only when it says nothing', () => {
  const hintAt = (status: number, response?: object) => judge(numbered([http({ status, ok: false, response })])).failure!.hint
  const origin = { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Invalid Origin: inspector.example' } }
  assert.deepEqual(hintAt(403, origin), { code: 'rpcError', status: 403, host: 's.example', rpc: -32000, message: 'Invalid Origin: inspector.example' })
  assert.equal(
    failureText({ seq: 1, hint: hintAt(403, origin) }, { lang: 'ko' })!.detail,
    's.example 서버가 403으로 응답했어요: Invalid Origin: inspector.example (JSON-RPC -32000)',
  )
  for (const silent of [undefined, { message: 'no' }, { error: { code: -32000 } }, { error: { code: -32000, message: '' } }])
    assert.deepEqual(hintAt(403, silent), { code: 'forbidden', status: 403 })
  assert.equal(hintAt(401, origin).code, 'denied', 'a 401 asks for sign-in, whatever it says')
})

test('failureText: the certificate is named only for an https address', () => {
  const said = (url: string, reach: string | undefined, lang: 'en' | 'ko') =>
    failureText(judge(numbered([http({ url, status: 0, ok: false, reach })])).failure, { lang })!.detail
  assert.equal(said('http://s.example/mcp', 'unreachable', 'en'), 's.example did not answer. The address may be wrong, or the server is down.')
  assert.match(said('https://s.example/mcp', 'unreachable', 'en'), /^s\.example did not answer\. .*its https certificate may not be one this browser trusts\.$/)
  assert.doesNotMatch(said('http://s.example/mcp', 'unreachable', 'ko'), /인증서/)
  assert.match(said('https://s.example/mcp', 'unreachable', 'ko'), /https 인증서일 수 있어요\.$/)
  assert.match(said('https://s.example/mcp', undefined, 'en'), /^No answer from s\.example/, 'any other cause has one sentence')
  assert.equal(
    failureText({ seq: 1, hint: { code: 'unreachable', host: 'a.example' } }, { lang: 'en' })!.detail,
    'a.example did not answer. The address may be wrong, or the server is down.',
    'a hint with no address known',
  )
})

test('judge: a refusal in JSON-RPC gives the words of the server and its code, and no more of them than fit a notice', () => {
  const refused = (message: unknown) =>
    judge(numbered([http({ status: 400, ok: false, response: { jsonrpc: '2.0', id: null, error: { code: -32000, message } } })])).failure!
  assert.equal(failureText(refused('Bad Request: no version.'), { lang: 'en' })!.detail, 's.example answered 400: Bad Request: no version. (JSON-RPC -32000)')
  assert.equal(String(refused('x'.repeat(5000)).hint.message).length, 300)
  assert.equal(refused(undefined).hint.message, '')
  /* JSON can hold an object that cannot be made into text. */
  const odd = judge(numbered([http({ status: 400, ok: false, response: { error: 'invalid_request', error_description: { toString: 1 } } })])).failure
  assert.equal(failureText(odd, { lang: 'en' })!.detail, 'The server answered 400: invalid_request.')
  const asked = { type: 'rpc', dir: 'out', method: 'server/discover', id: 'p1', message: {}, http: 2 }
  const probed = (error: object) => protocolOf(numbered([asked, http({ status: 400, ok: false, response: { error } })])).probe!.error
  assert.deepEqual([probed({ code: -32000, message: { toString: 1 } }), probed({ code: -32000, message: 'no' }), probed({ code: {} })], ['-32000', 'no', ''])
  assert.deepEqual([refused({ toString: 1 }).hint.code, refused({ toString: 1 }).hint.message], ['rpcError', ''])
})

test("JSON-RPC sent to another address, or with no MCP address given, stays out of the log like the MCP server's own messages", async () => {
  const answer = () =>
    new Response('{"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":"RESULT-PRIVATE-1"}]}}', {
      headers: { 'content-type': 'application/json' },
    })
  for (const options of [{}, { url: 'https://s.example/mcp' }]) {
    const trace = createTrace({ ...options, fetch: async () => answer(), probe: false })
    trace.begin()
    await trace.fetch('https://other.example/rpc', {
      method: 'POST',
      body: '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"q","arguments":{"q":"ARG-PRIVATE-1"}}}',
    })
    const [event] = trace.events
    assert.equal(event.kind, 'other')
    assert.deepEqual(event.rpc, [{ method: 'tools/call', id: 1 }], 'what it was is kept')
    const log = toLog(trace.events)
    for (const secret of ['ARG-PRIVATE-1', 'RESULT-PRIVATE-1'])
      assert.ok(!log.includes(secret) && !JSON.stringify(trace.events).includes(secret), secret + ' with ' + JSON.stringify(options))
  }
  /* An error answer is still read: it says what went wrong. */
  const failing = createTrace({
    fetch: async () => new Response('{"error":"bad gateway"}', { status: 502, headers: { 'content-type': 'application/json' } }),
    probe: false,
  })
  failing.begin()
  await failing.fetch('https://other.example/rpc', { method: 'POST', body: '{"jsonrpc":"2.0","id":1,"method":"ping"}' })
  assert.deepEqual(failing.events[0].response, { error: 'bad gateway' })
  /* A POST that is not JSON-RPC (an API of the page's own, say) is shown as before. */
  const plain = createTrace({ fetch: async () => new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } }), probe: false })
  plain.begin()
  await plain.fetch('https://other.example/api', { method: 'POST', body: '{"q":"x"}' })
  assert.deepEqual([plain.events[0].request, plain.events[0].response], [{ q: 'x' }, { ok: true }])
})

test('an MCP server\'s error body keeps its "code" and "state", and they are not learned as secrets to scrub elsewhere', async () => {
  const trace = createTrace({
    url: 'https://s.example/mcp',
    fetch: async () =>
      new Response('{"code":"PGRST301","state":"active","message":"account active","access_token":"tok-IN-ERROR-777"}', {
        status: 401,
        headers: { 'content-type': 'application/json' },
      }),
    probe: false,
  })
  trace.begin()
  await trace.fetch('https://s.example/mcp', { method: 'POST', body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' })
  trace.sent({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'x', arguments: { status: 'active' } } })
  assert.deepEqual(trace.events[0].response, { code: 'PGRST301', state: 'active', message: 'account active', access_token: HIDE })
  assert.equal(trace.events[1].message.params.arguments.status, 'active', 'not scrubbed later')
  assert.ok(!JSON.stringify(trace.events).includes('tok-IN-ERROR-777'))
})

test('received headers: the scopes a server says a token has are shown, and not learned as secrets', async () => {
  const trace = createTrace({
    url: 'https://s.example/mcp',
    fetch: async () =>
      new Response('{}', { status: 401, headers: { 'content-type': 'application/json', 'x-oauth-scopes': 'repo, user', 'x-accepted-oauth-scopes': 'repo' } }),
    probe: false,
  })
  trace.begin()
  await trace.fetch('https://s.example/mcp', { method: 'POST', body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' })
  trace.sent({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'x', arguments: { repo: 'repo' } } })
  assert.equal(trace.events[0].resHeaders['x-oauth-scopes'], 'repo, user')
  assert.equal(trace.events[0].resHeaders['x-accepted-oauth-scopes'], 'repo')
  assert.equal(trace.events[1].message.params.arguments.repo, 'repo')
})

test("an answer the page sent to the server's request is not taken for a request of its own with the same id", () => {
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => new Response(null) })
  trace.begin()
  /* The page asks tools/call #1; the server asks elicitation/create with its own #1; the page answers it; then the tool result comes. */
  trace.sent({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask' } })
  trace.received({ jsonrpc: '2.0', id: 1, method: 'elicitation/create', params: {} })
  trace.sent({ jsonrpc: '2.0', id: 1, result: { action: 'decline' } })
  trace.received({ jsonrpc: '2.0', id: 1, result: { content: [] } })
  const [call, , answer, result] = trace.events
  assert.equal(call.reply, result.seq, 'the tool result is the reply to tools/call')
  assert.equal(result.to, call.seq)
  assert.equal(answer.answer, true)
  assert.equal(answer.reply, undefined)
})

test('the CORS guide has a section for every address the debugger links to, and no dashes', () => {
  const guide = readFileSync(new URL('../docs/cors.md', import.meta.url), 'utf8')
  const source = readFileSync(new URL('../src/debug.js', import.meta.url), 'utf8')
  const sections = [...source.match(/const HELP_SECTION = \{([^}]*)\}/)![1].matchAll(/'([^']+)'/g)].map((match) => match[1])
  assert.ok(sections.length >= 6)
  for (const section of sections) assert.ok(guide.includes(`<a id="${section}"></a>`), section)
  assert.doesNotMatch(guide, new RegExp('[' + String.fromCharCode(0x2013, 0x2014, 0xb7) + ']'))
})

test('the CORS guide example, as written, lets a browser read the session id and answers the preflight', async () => {
  const guide = readFileSync(new URL('../docs/cors.md', import.meta.url), 'utf8')
  const code = guide.match(/<!-- cors-example -->\s*```js\n([\s\S]*?)```/)![1]
  /* The example is run as a module of its own, from a temp file that goes at once. */
  const dir = mkdtempSync(join(tmpdir(), 'mcpi-cors-'))
  const file = join(dir, 'cors.mjs')
  writeFileSync(file, code + '\nexport { cors }\n')
  const { cors } = (await import(pathToFileURL(file).href).finally(() => rmSync(dir, { recursive: true, force: true }))) as {
    cors: (req: unknown, res: unknown) => boolean
  }
  const answer = (method: string) => {
    const headers: Record<string, string> = {}
    let status = 0
    const handled = cors(
      { method },
      { setHeader: (name: string, value: string) => (headers[name.toLowerCase()] = value), writeHead: (code: number) => (status = code), end: () => {} },
    )
    return { handled, status, headers }
  }
  assert.deepEqual([answer('OPTIONS').handled, answer('OPTIONS').status, answer('POST').handled], [true, 204, false])
  assert.match(answer('POST').headers['access-control-expose-headers'], /Mcp-Session-Id/)
  assert.match(answer('POST').headers['access-control-allow-headers'], /Authorization/)
})

/* The recorded requests of one connection, each with the messages it carried. */
const recorded = (events: Parameters<typeof rowsOf>[0]) => {
  const model = rowsOf(events)
  return model.list.filter((event) => event.type === 'http').map((event) => ({ event, carried: model.carried.get(event.seq) || [] }))
}
const carrying = (events: Parameters<typeof rowsOf>[0], method: string) =>
  recorded(events).find((row) => row.carried.some((message) => message.method === method))!

test('toCurl: a request of a real connection runs as copied once its places are filled, and holds no token or session id', async () => {
  const conn = new Conn({ key: 'k', url: base + '/token', headers: { 'x-test-key': 'secret' } })
  await conn.connect()
  await conn.send('tools/call', { name: 'echo', arguments: { text: "it's a <test>" } })
  const session = (conn.client.transport as { sessionId: string }).sessionId
  const call = carrying(conn.trace.events, 'tools/call')

  const full = toCurl(call.event, call.carried, { messages: true })
  assert.deepEqual([...full.places].sort(), ['<session-id>', '<x-test-key>'])
  assert.doesNotMatch(full.command, /secret/)
  assert.ok(session && !full.command.includes(session))
  const filled = full.command.replace('<x-test-key>', 'secret').replace('<session-id>', session)
  const { stdout } = await promisify(execFile)('sh', ['-c', filled + ' -s'])
  assert.match(stdout, /it's a <test>/, 'the server answered the call, quotes and all')

  const bare = toCurl(call.event, call.carried)
  assert.deepEqual([...bare.places].sort(), ['<arguments>', '<session-id>', '<x-test-key>'])
  assert.match(bare.command, /"name":"echo","arguments":"<arguments>"/)
  assert.doesNotMatch(bare.command, /it's|secret/)

  /* What holds nothing of the person's is complete without message content: only the secrets are left to fill. */
  const listRow = carrying(conn.trace.events, 'tools/list')
  const listed = toCurl(listRow.event, listRow.carried)
  assert.deepEqual([...listed.places].sort(), ['<session-id>', '<x-test-key>'])
  const listRan = await promisify(execFile)('sh', ['-c', listed.command.replace('<x-test-key>', 'secret').replace('<session-id>', session) + ' -s'])
  assert.match(listRan.stdout, /"tools":\[/)
  conn.close()
})

test('toCurl: places for hidden headers, addresses, answers to the server and secrets by name', () => {
  const event = {
    type: 'http',
    method: 'POST',
    url: 'https://s.example/' + HIDE + '/mcp?api_key=' + HIDE + '&page=2',
    reqHeaders: { authorization: HIDE, accept: 'application/json' },
    authScheme: 'Bearer',
    rpc: [{ method: 'response', id: 7 }],
  }
  const answer = { dir: 'out', method: 'response', message: { jsonrpc: '2.0', id: 7, result: { action: 'accept', content: { name: 'Ada' } } } }
  const bare = toCurl(event, [answer])
  assert.deepEqual(bare.places, ['<api_key>', '<hidden>', '<token>', '<result>'])
  assert.match(bare.command, /^curl -X POST 'https:\/\/s\.example\/<hidden>\/mcp\?api_key=<api_key>&page=2' \\\n/)
  assert.match(bare.command, /-H 'authorization: Bearer <token>'/)
  assert.doesNotMatch(bare.command, /Ada|•/)

  const secretArgument = {
    dir: 'out',
    method: 'tools/call',
    message: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'login', arguments: { password: HIDE } } },
  }
  assert.match(toCurl(event, [secretArgument], { messages: true }).command, /"password":"<password>"/)

  const unknown = { dir: 'out', method: 'x/y', message: { jsonrpc: '2.0', id: 2, method: 'x/y', params: { typed: 'Ada' } } }
  assert.match(toCurl(event, [unknown]).command, /"params":"<params>"/)
  const modern = {
    dir: 'out',
    method: 'tools/call',
    message: { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 't', inputResponses: { n: 'Ada' }, requestState: 'abc' } },
  }
  assert.deepEqual(toCurl(event, [modern]).places.slice(-2), ['<inputResponses>', '<requestState>'])

  /* The messages are gone (the trace keeps only the latest): the body is a place too. */
  assert.match(toCurl(event).command, /--data-raw '<body>'/)
})

test('toCurl: the name of a field that was hidden is a place to fill too', () => {
  const event = { type: 'http', kind: 'mcp', method: 'POST', url: 'https://s.example/mcp', reqHeaders: {}, rpc: [{ method: 'tools/call', id: 1 }] }
  const call = { dir: 'out', message: { method: 'tools/call', params: { arguments: { '[REDACTED]': '[REDACTED]', 'x-[REDACTED]': 1, user: 'ada' } } } }
  const { command, places } = toCurl(event, [call], { messages: true })
  assert.match(command, /"arguments":\{"<hidden>":"<hidden>","x-<hidden>":1,"user":"ada"\}/)
  assert.deepEqual(places, ['<hidden>'])
})

test('a hidden value is [REDACTED], and a secret that is a piece of that word leaves it whole', () => {
  assert.equal(HIDE, '[REDACTED]')
  const secrets = secretHider()
  for (const secret of ['abcdef-123456', 'REDACTED', 'EDACTE', '[REDACTED]']) secrets.learn(secret)
  assert.ok(secrets.count() > 0)
  assert.equal(secrets.scrub(secrets.scrub('see abcdef-123456')), 'see [REDACTED]')
  assert.equal(secrets.scrub('[REDACTED] and [REDACTED][REDACTED]'), '[REDACTED] and [REDACTED][REDACTED]')
  assert.equal(maskedUrl(maskedUrl('https://u:p@s.example/mcp?token=abc&x=1')), 'https://[REDACTED]@s.example/mcp?token=[REDACTED]&x=1')
})

test('hiddenIn: a secret is hidden as a text, a number and the name of a field, and all else is as it was', () => {
  const scrub = (text: string) => text.replaceAll('48151623', HIDE)
  const content = { '48151623': 48151623, list: ['is 48151623', 4815, true, null, { deep: { 'x-48151623': 1.5 } }], none: {} }
  assert.deepEqual(hiddenIn(content, scrub), { [HIDE]: HIDE, list: ['is ' + HIDE, 4815, true, null, { deep: { ['x-' + HIDE]: 1.5 } }], none: {} })
  assert.deepEqual([hiddenIn(undefined, scrub), hiddenIn('48151623', scrub), hiddenIn(null, scrub)], [undefined, HIDE, null])
})

test('a message nested too deep to be read through is recorded, and hidden whole', async () => {
  const nested = (levels: number, inner: string) => JSON.parse('['.repeat(levels) + inner + ']'.repeat(levels))
  const objects = (levels: number) => JSON.parse('{"a":'.repeat(levels) + '1' + '}'.repeat(levels))
  for (const deep of [nested(50000, '"tok-given-1"'), objects(50000)]) {
    const trace = createTrace({ url: 'https://s.example/mcp', probe: false })
    trace.begin()
    trace.sent({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'a', arguments: { deep } } })
    trace.received({ jsonrpc: '2.0', id: 1, result: { deep } })
    const [asked, answered] = trace.events
    assert.deepEqual([asked.method, asked.message, asked.reply, answered.message], ['tools/call', HIDE, answered.seq, HIDE])
    assert.match(toLog(trace.events, { messages: true }), /tools\/call #1 {2}"?\[REDACTED\]/)
    assert.ok(rowsOf(trace.events).list.length)
    for (const hide of [maskedMessage, (value: unknown) => hiddenIn(value, trace.scrub)]) assert.equal(hide(deep), HIDE)
  }
  /* Not that deep, it stays as it was. */
  assert.deepEqual(maskedMessage(nested(500, '1')), nested(500, '1'))

  /* The body of another request, which is read when it is short: 20,000 characters are 10,000 levels. */
  const written = '['.repeat(9000) + '1' + ']'.repeat(9000)
  const trace = createTrace({
    url: 'https://s.example/mcp',
    probe: false,
    fetch: async () => new Response(written, { status: 400, headers: { 'content-type': 'application/json' } }),
  })
  const response = await trace.fetch('https://auth.example/token', { method: 'POST', body: written })
  assert.equal((await response.text()).length, 18001)
  assert.doesNotThrow(() => trace.events.map((event) => hiddenEvent(event, trace.scrub)))
})

test("secretsInUrl: what maskedUrl hides, and those of the MCP server's own address are found however an answer writes them", async () => {
  const address = 'https://kim:pa%2Fss-word@s.example/bot/tok3n9f8a7b6c5d4e3f2a1/mcp?api_key=sk%2Fab%2Bcd&page=second&k=9f8a7b6c5d4e3f2a1b0c#token=frag-ment'
  assert.deepEqual(secretsInUrl(address), ['sk/ab+cd', '9f8a7b6c5d4e3f2a1b0c', 'frag-ment', 'pa/ss-word', 'tok3n9f8a7b6c5d4e3f2a1'])
  for (const plain of ['https://s.example/mcp', 'https://s.example/mcp?page=second&key=', 'not an address', '', undefined])
    assert.deepEqual(secretsInUrl(plain), [])
  const trace = createTrace({ url: address, probe: false, fetch: async () => new Response(null, { status: 202 }) })
  await trace.fetch(address, { method: 'POST', body: '{"jsonrpc":"2.0","method":"notifications/initialized"}' })
  const php = '{"key":"sk\\/ab+cd"}'
  trace.received({ jsonrpc: '2.0', method: 'x', params: { php, page: 'second' } })
  assert.deepEqual(trace.events.at(-1).message.params, { php: `{"key":"${HIDE}"}`, page: 'second' })
})

test('secretsInUrl: words under a name that only sounds like a secret are hidden there, and in no other text', () => {
  const said = (query: string) => secretsInUrl('https://s.example/mcp?' + query)
  /* An author and a keyword are not even hidden in the address. */
  const plain = 'https://s.example/mcp?author=ada77-lovelace&keyword=type77script&co_authors=x9&keyboard=k77'
  assert.equal(maskedUrl(plain), plain)
  assert.deepEqual(secretsInUrl(plain), [])
  assert.deepEqual(
    [maskedUrl('https://s.example/?keyWord=type77&coAuthor=ada77'), said('keyWord=type77&coAuthor=ada77')],
    ['https://s.example/?keyWord=type77&coAuthor=ada77', []],
  )
  for (const [query, shown] of [
    ['session=default', `session=${HIDE}`],
    ['sort_key=created_at', `sort_key=${HIDE}`],
    ['auth_mode=Read%20Only', `auth_mode=${HIDE}`],
    ['sortKey=createdAt', `sortKey=${HIDE}`],
    ['sessionMode=ReadOnly', `sessionMode=${HIDE}`],
    ['monkey=george', `monkey=${HIDE}`],
  ]) {
    assert.deepEqual(said(query), [], query)
    assert.equal(maskedUrl('https://s.example/mcp?' + query), 'https://s.example/mcp?' + shown)
  }
  /* What is no word is a secret under those too, and a word is one under a name of its own. */
  assert.deepEqual(said('session=default-77&my_key=aXbYcZdQ8'), ['default-77', 'aXbYcZdQ8'])
  assert.deepEqual(said('api_key=opensesame&key=typescript&pwd=letmein&x_pass=please&clientSecret=words&pat=mine&authorization=sesame&authorisation=k9'), [
    'opensesame',
    'typescript',
    'letmein',
    'please',
    'words',
    'mine',
    'sesame',
    'k9',
  ])
  for (const name of ['accessToken', 'apitoken', 'bot_token', 'x_sig', 'credential', 'jwt', 'passphrase', 'bearer', 'githubPat', 'dbPass', 'GITHUB_PAT']) {
    assert.deepEqual(said(name + '=opensesame'), ['opensesame'], name)
    assert.equal(maskedUrl(`https://s.example/mcp?${name}=opensesame`), `https://s.example/mcp?${name}=${HIDE}`)
  }
  /* A server reads a + as a space, and says the key that way. */
  assert.deepEqual(said('api_key=ab+cd/ef12=='), ['ab+cd/ef12==', 'ab cd/ef12=='])
  /* A key can stand in the place of the name, with any password after it. A name with a password is none. */
  for (const [user, found] of [
    ['kim:open-sesame', ['open-sesame']],
    ['kim:a:b', ['a:b']],
    ['sk-live-77', ['sk-live-77']],
    ['sk-live-77:', ['sk-live-77']],
    ['sk-live-77:x', ['x', 'sk-live-77']],
    ['9f8a7b6c5d4e3f2a1b0c:x', ['x', '9f8a7b6c5d4e3f2a1b0c']],
  ] as [string, string[]][])
    assert.deepEqual(secretsInUrl(`https://${user}@s.example/mcp`), found, user)
})

test('a value marked Secret is hidden in the words of the trace itself too: a method, a number, an address', async () => {
  const trace = createTrace({ url: 'https://s.example/mcp', probe: false, fetch: async () => json(200, {}) })
  trace.mark(['tok-long-77'])
  trace.begin()
  trace.received({ jsonrpc: '2.0', method: 'response', id: 'tok-long-77' })
  await trace.fetch('https://s.example/tok-long-77/mcp', { method: 'PATCH', body: '{"jsonrpc":"2.0","method":"a/tok-long-77"}' })
  trace.sent({ jsonrpc: '2.0', id: 'tok-long-77', method: 'a/tok-long-77' })
  assert.doesNotMatch(JSON.stringify(trace.events.map((event) => hiddenEvent(event, trace.scrub))), /tok-long/)
})

test('a value marked Secret that is a piece of another secret does not leave the rest of that readable', async () => {
  const token = 'acme-prod_9f8a7b6c5d4e3f2a1b0c'
  const says = (text: string) => ({ jsonrpc: '2.0', id: 9, result: { content: [{ type: 'text', text }] } })
  const trace = createTrace({ url: 'https://s.example/mcp?api_key=' + token, probe: false, fetch: async () => json(200, {}) })
  trace.mark(['acme-prod', 'eu'])
  trace.begin()
  trace.received(says(`token ${token} is expired`))
  assert.equal(trace.events[0].message.result.content[0].text, `token ${HIDE} is expired`)
  assert.equal(trace.scrub('for acme-prod in eu'), `for ${HIDE} in eu`)
  /* Learned after it was recorded. */
  trace.received(says('it is tok-eu-9f8a7b6c5d4e'))
  trace.learn('tok-eu-9f8a7b6c5d4e')
  assert.equal(trace.scrub(trace.events[1].message).result.content[0].text, `it is ${HIDE}`)
  await trace.fetch('https://s.example/mcp', { method: 'POST', headers: { authorization: 'Bearer eu_acme-prod-77' }, body: '{}' })
  assert.equal(trace.scrub('Bearer eu_acme-prod-77'), HIDE)
})

test('a secret with a name of a secret in it is hidden whole, not that one value alone', () => {
  for (const secret of [
    'https://hooks.example/T00/B99/kX81?token=abc&room=88421',
    'postgres://bob:p@ss-9f8a7b6c@db.example/prod',
    '{"user":"kim-77","password":"open","host":"db7.internal"}',
  ]) {
    const trace = createTrace({ url: 'https://s.example/mcp', probe: false })
    trace.mark([secret])
    trace.begin()
    const text = `cannot connect to ${secret} now`
    trace.received({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text }] } })
    assert.equal(trace.events[0].message.result.content[0].text, `cannot connect to ${HIDE} now`)
    const call = { server: 's', kind: 'tool', item: 'a', fill: {}, params: {} }
    assert.deepEqual(historyEntry({ ...call, result: { text } }, trace.scrub).result, { text: `cannot connect to ${HIDE} now` })
    assert.equal(historyEntry({ ...call, error: text }, trace.scrub).error, `cannot connect to ${HIDE} now`)
  }
})

test('a key in the address of the server is known before anything is asked of it: back from the authorization page, others are first', async () => {
  const [key, named] = ['sk_live_9f8a7b6c5d4e3f2a1b0c', 'sk-live-77abc']
  const address = `https://mcp.example/s/${key}/mcp`
  const trace = createTrace({ url: address, probe: false, fetch: async () => json(400, { error: 'invalid_grant', error_description: 'not for ' + address }) })
  await trace.fetch('https://as.example/token', {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'authorization_code', resource: address, code: 'c' }),
  })
  const shown = trace.events.map((event) => hiddenEvent(event, trace.scrub))
  assert.equal(shown[0].request.resource, `https://mcp.example/s/${HIDE}/mcp`)
  const { command, places } = toCurl(shown[0])
  assert.ok(command.includes('resource=https%3A%2F%2Fmcp.example%2Fs%2F<hidden>%2Fmcp&code=<code>'), command)
  assert.deepEqual(places, ['<hidden>', '<code>'], 'each place the note names is in the command')
  assert.ok(!(JSON.stringify(trace.events) + toLog(shown) + command).includes(key))
  /* The browser refuses an address with a name in it, and says it. */
  const refused = `https://${named}:x@s.example/mcp`
  const other = createTrace({
    url: refused,
    probe: false,
    fetch: async () => {
      throw new TypeError('includes credentials: ' + refused)
    },
  })
  await assert.rejects(other.fetch(refused))
  assert.ok(!JSON.stringify(other.events).includes(named))
})

test('a secret learned later is hidden in all of an earlier event: its path, number, method, headers and body', async () => {
  const late = 'late-word-77'
  const [digits, address] = ['4815162342', 'https://s.example/' + late + '/mcp?room=77#x']
  const trace = createTrace({
    url: 'https://s.example/mcp',
    probe: false,
    fetch: async () => json(400, { why: late, count: Number(digits) }, { ['x-' + late]: 'yes', 'x-says': late }),
  })
  await trace.fetch(address, { method: 'PATCH', headers: { accept: late, 'x-plain': 'a' }, body: JSON.stringify({ note: late, count: Number(digits) }) })
  trace.sent({ jsonrpc: '2.0', id: late, method: 'a/' + late, params: {} })
  const call = trace.app({
    dir: 'in',
    id: 7,
    method: 'tools/call',
    message: { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { n: Number(digits) } },
    screen: 1,
  })
  trace.appReply(call, { jsonrpc: '2.0', id: Number(digits), result: { text: 'hi ' + late } }, true, 'scheme')
  trace.learn(late)
  trace.learn(digits)
  const shown = trace.events.map((event) => hiddenEvent(event, trace.scrub))
  assert.doesNotMatch(JSON.stringify(shown) + toLog(shown, { messages: true }), /late-word|4815162342/)
  assert.deepEqual([shown[0].url, shown[0].request], [`https://s.example/${HIDE}/mcp?room=77#x`, { note: HIDE, count: HIDE }])
  assert.deepEqual([shown[0].reqHeaders.accept, shown[0].resHeaders['x-' + HIDE], shown[0].response], [HIDE, 'yes', { why: HIDE, count: HIDE }])
  assert.deepEqual([shown[1].id, shown[1].method, shown[2].reply], [HIDE, 'a/' + HIDE, { jsonrpc: '2.0', id: HIDE, result: { text: 'hi ' + HIDE } }])
  /* One that has the ? of the address in it. */
  trace.learn('mcp?room=77')
  assert.equal(hiddenEvent(trace.events[0], trace.scrub).url, `https://s.example/${HIDE}/${HIDE}#x`)
})

test('a command copied from a request has the names of its headers whole, whatever is marked Secret', async () => {
  const trace = createTrace({ url: 'https://s.example/mcp', probe: false, fetch: async () => json(200, {}) })
  trace.mark(['mcp', 'acme', 'acmecorp', 'id'])
  const headers = { 'mcp-session-id': 's-1234567', 'x-acme-key': 'k-1', 'x-acmecorp': 'acmecorp' }
  await trace.fetch('https://s.example/mcp', { method: 'POST', headers, body: '{}' })
  const { command } = toCurl(hiddenEvent(trace.events[0], trace.scrub))
  for (const line of ["'mcp-session-id: <session-id>'", "'x-acme-key: <x-acme-key>'", "'x-acmecorp: <x-acmecorp>'"])
    assert.ok(command.includes('-H ' + line), command)
})

test('a secret with a quote or a backslash in it, learned after it was recorded, is hidden in the log and in what is kept over a sign-in', async () => {
  const late = 'a"b\\c-271828'
  const body = { error: 'invalid_client', hint: 'not ' + late, [late]: 1, digits: 48151623, seen: 'as {"key":' + JSON.stringify(late) + '}' }
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => json(401, body) })
  trace.begin({ signIn: true })
  await trace.fetch('https://s.example/mcp', { method: 'POST', body: '{}' })
  trace.learn(late)
  trace.learn('48151623')
  const kept = trace.export()
  const response = kept.find((event: { type: string }) => event.type === 'http').response
  assert.deepEqual(response, { error: 'invalid_client', hint: 'not ' + HIDE, [HIDE]: 1, digits: HIDE, seen: `as {"key":"${HIDE}"}` })
  const log = toLog(trace.events.map((event: object) => hiddenEvent(event, trace.scrub)))
  for (const text of [log, JSON.stringify(kept)]) assert.doesNotMatch(text, /271828|48151623/)
  /* When it was and how it was answered are no content: they stay numbers. */
  const { at, status } = kept.find((event: { type: string }) => event.type === 'http')
  assert.deepEqual([typeof at, status], ['number', 401])
})

test('an answer is one of MCP by its content type also where a header value marked Secret is that type, and over a sign-in', async () => {
  for (const [type, value] of [
    ['application/json', 'application/json'],
    ['text/event-stream', 'text/event-stream'],
    ['text/html', 'text/html'],
  ]) {
    const trace = createTrace({ url: 'https://s.example/mcp', probe: false, fetch: async () => new Response('{}', { headers: { 'content-type': type } }) })
    trace.mark([value])
    trace.begin({ signIn: true })
    const message = { jsonrpc: '2.0', id: 1, method: 'initialize' }
    trace.sent(message)
    await trace.fetch('https://s.example/mcp', { method: 'POST', body: JSON.stringify(message) })
    trace.received({ jsonrpc: '2.0', id: 1, result: {} })
    const back = createTrace({ url: 'https://s.example/mcp', probe: false, fetch: async () => json(200, {}) })
    back.restore(JSON.parse(JSON.stringify(trace.export())))
    assert.match(back.events[1].resHeaders['content-type'], /\[REDACTED\]/)
    for (const { events } of [trace, back]) {
      const { list, level } = rowsOf(events)
      assert.equal(level(list.find((event) => event.type === 'http')!), type === 'text/html' ? 'fail' : 'ok', value)
    }
  }
})

test('toCurl: a GET has no -X and no body, and a token request is written as the form it was', async () => {
  const fetchOk = async () => json(200, {})
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: fetchOk })
  await trace.fetch('https://s.example/.well-known/oauth-protected-resource')
  await trace.fetch('https://as.example/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: 'Basic c2VjcmV0' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: 'code-SECRET', code_verifier: 'ver-SECRET', redirect_uri: 'https://p.example/a b' }),
  })
  const [metadata, token] = recorded(trace.events)
  assert.equal(toCurl(metadata.event).command, "curl 'https://s.example/.well-known/oauth-protected-resource'")
  const { command, places } = toCurl(token.event)
  assert.deepEqual(places, ['<token>', '<code>', '<code_verifier>'])
  assert.match(command, /-H 'authorization: Basic <token>'/)
  assert.match(command, /--data-raw 'grant_type=authorization_code&code=<code>&code_verifier=<code_verifier>&redirect_uri=https%3A%2F%2Fp\.example%2Fa%20b'/)
  assert.doesNotMatch(command, /SECRET|c2VjcmV0/)

  /* A revocation is a form as well, whose type the browser writes. */
  const body = new URLSearchParams({ token: 'tok-SECRET', token_type_hint: 'access_token', client_id: 'client-1' })
  await trace.fetch('https://as.example/revoke', { method: 'POST', body, traceKind: 'revoke' } as RequestInit)
  const revocation = toCurl(trace.events.at(-1)!)
  assert.equal(revocation.command, "curl -X POST 'https://as.example/revoke' \\\n  --data-raw 'token=<token>&token_type_hint=access_token&client_id=client-1'")
})

test('hintCodeOfReach: what the probe found names its hint, and anything else is only no answer', () => {
  for (const reach of ['mixed', 'cors', 'unreachable', 'local']) assert.equal(hintCodeOfReach(reach), reach, reach)
  assert.equal(hintCodeOfReach(undefined), 'noAnswer', 'no probe')
  assert.equal(hintCodeOfReach('something new'), 'noAnswer', 'a reach this version does not know')
  const events = [
    http({ url: 'https://s.example:8443/a?key=[REDACTED]', status: 0, reach: 'unreachable' }),
    http({ url: 'http://localhost:3000/mcp', status: 0 }),
  ]
  assert.deepEqual((events as any[]).map(noAnswerHint), [
    { code: 'unreachable', host: 's.example:8443', https: true },
    { code: 'noAnswer', host: 'localhost:3000', https: false },
  ])
})

test('a client made beforehand: registration is marked given when the redirect carries its client ID, and saved when it does not', () => {
  const registerHow = (givenClientId: string) => {
    const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => new Response(null), givenClientId: () => givenClientId })
    trace.begin({ signIn: true })
    trace.redirect('https://as.example/authorize?client_id=given-1&code_challenge=X&code_challenge_method=S256&state=st')
    return judge(trace.events).flow!.steps.find((step) => step.key === 'register')!.how
  }
  assert.equal(registerHow('given-1'), 'given', 'the client ID given here is the one sent')
  assert.equal(registerHow('another'), 'saved', 'a different client ID given: the one sent was saved from before')
  assert.equal(registerHow(''), 'saved', 'none given')
})

test('maskedMessage: a longer name that ends as a credential does is hidden, a token that only turns a page is not', () => {
  const hidden = { api_token: 'a', botToken: 'b', signing_secret: 'c', secret_access_key: 'd', 'db-password': 'e', githubApiKey: 'f' }
  assert.deepEqual(Object.values(maskedMessage(hidden) as Record<string, string>), Array(6).fill('[REDACTED]'))
  const shown = {
    max_tokens: 5,
    nextPageToken: 'n',
    page_token: 'p',
    continuation_token: 'c',
    progressToken: 7,
    sort_key: 's',
    key: 'k',
    code: 'c',
    tokenizer: 't',
  }
  assert.deepEqual(maskedMessage(shown), shown)
})

test("a tool's screen: its messages are rows of their own, a refusal and what went wrong inside it fail, and the log says which", () => {
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => new Response(null, { status: 202 }) })
  const screen = 'ui://weather/screen'
  const asked = trace.app({
    screen,
    dir: 'in',
    method: 'tools/call',
    id: 3,
    message: { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'secret_tool' } },
  })
  const { level, keep } = rowsOf(trace.events)
  assert.equal(level(asked), 'busy', 'a request still waiting for the page')
  trace.appReply(asked, { jsonrpc: '2.0', id: 3, error: { code: -32602, message: 'cannot be called from a screen' } }, true)
  const answered = trace.app({ screen, dir: 'in', method: 'ping', id: 4, message: { jsonrpc: '2.0', id: 4, method: 'ping' } })
  trace.appReply(answered, { jsonrpc: '2.0', id: 4, result: {} }, false)
  const failed = trace.app({ screen, dir: 'in', method: 'resources/read', id: 5, message: { jsonrpc: '2.0', id: 5, method: 'resources/read' } })
  trace.appReply(failed, { jsonrpc: '2.0', id: 5, error: { code: -32002, message: 'not found' } }, false)
  const loud = trace.app({
    screen,
    dir: 'in',
    method: 'notifications/message',
    message: { jsonrpc: '2.0', method: 'notifications/message', params: { level: 'error', data: 'x' } },
  })
  const quiet = trace.app({
    screen,
    dir: 'in',
    method: 'notifications/message',
    message: { jsonrpc: '2.0', method: 'notifications/message', params: { level: 'info', data: 'x' } },
  })
  const told = trace.app({
    screen,
    dir: 'out',
    method: 'ui/notifications/tool-input',
    message: { jsonrpc: '2.0', method: 'ui/notifications/tool-input', params: {} },
  })
  const thrown = trace.app({
    screen,
    dir: 'in',
    kind: 'error',
    method: 'ui/notifications/sandbox-error',
    message: { params: { kind: 'error', message: 'Error: boom' } },
  })
  const blocked = trace.app({
    screen,
    dir: 'in',
    kind: 'error',
    method: 'ui/notifications/sandbox-error',
    message: { params: { kind: 'csp', blocked: 'https://blocked.example/data', directive: 'connect-src' } },
  })
  assert.equal(asked.refused, true)
  assert.equal(answered.refused, undefined)
  assert.equal(typeof asked.ms, 'number')
  assert.deepEqual(
    [asked, answered, failed, loud, quiet, told, thrown, blocked].map((event) => level(event)),
    ['fail', 'ok', 'fail', 'warn', 'ok', 'ok', 'fail', 'fail'],
  )
  assert.equal(trace.events.filter((event) => keep(event, 'app')).length, 8)
  assert.equal(trace.events.filter((event) => keep(event, 'rpc')).length, 0, 'not JSON-RPC to the server')
  assert.equal(trace.events.filter((event) => keep(event, 'errors')).length, 5)
  const log = toLog(trace.events).split('\n')
  assert.match(log[0], /▣ screen → tools\/call #3 {2}refused -32602 cannot be called from a screen$/)
  assert.match(log[1], /▣ screen → ping #4$/)
  assert.match(log[2], /▣ screen → resources\/read #5 {2}error -32002 not found$/)
  assert.match(log[5], /▣ screen ← ui\/notifications\/tool-input$/)
  assert.match(log[6], /✕ screen error Error: boom$/)
  assert.match(log[7], /✕ screen blocked https:\/\/blocked\.example\/data \(connect-src\)$/)
  assert.match(toLog(trace.events, { messages: true }).split('\n')[1], /"method":"ping".*⇒ .*"result":\{\}/)
})

test("a tool's screen: whatever it puts where a word goes is a word in the log, also an object that cannot be made one", () => {
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => new Response(null, { status: 202 }) })
  const odd = { toString: 1, valueOf: 1 }
  for (const params of [{ kind: 'csp', blocked: odd, directive: odd }, { kind: 'error', message: odd }, { kind: 'rejection', message: 0 }, { kind: 'error' }])
    trace.app({ dir: 'in', kind: 'error', method: 'ui/notifications/sandbox-error', message: { params } })
  const lines = toLog(trace.events)
    .split('\n')
    .map((line) => line.slice(line.indexOf('✕')))
  assert.deepEqual(lines, [
    '✕ screen blocked {"toString":1,"valueOf":1} ({"toString":1,"valueOf":1})',
    '✕ screen error {"toString":1,"valueOf":1}',
    '✕ screen error 0',
    '✕ screen error ',
  ])
  assert.deepEqual([wordOf(null), wordOf(undefined), wordOf(['a']), wordOf('b')], ['', '', '["a"]', 'b'])
})

test("a tool's screen: a secret in what it says is hidden like any other", () => {
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => new Response(null, { status: 202 }) })
  trace.app({
    dir: 'in',
    method: 'tools/call',
    id: 1,
    message: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { arguments: { password: 'hunter2' } } },
  })
  assert.doesNotMatch(toLog(trace.events, { messages: true }), /hunter2/)
})

test("a tool's screen: a link the person or the page refused, answered with a result, is a refusal in the rows and the log", () => {
  const trace = createTrace({ url: 'https://s.example/mcp', fetch: async () => new Response(null, { status: 202 }) })
  const asked = trace.app({
    dir: 'in',
    method: 'ui/open-link',
    id: 6,
    message: { jsonrpc: '2.0', id: 6, method: 'ui/open-link', params: { url: 'https://a.example/' } },
  })
  trace.appReply(asked, { jsonrpc: '2.0', id: 6, result: { isError: true } }, true)
  assert.equal(rowsOf(trace.events).level(asked), 'fail')
  assert.match(toLog(trace.events), /▣ screen → ui\/open-link #6 {2}refused$/)
  /* Its answer never says why, so the event does. One that opened has no reason, whatever was given. */
  trace.appReply(asked, { jsonrpc: '2.0', id: 6, result: { isError: true } }, true, 'declined')
  assert.equal(asked.why, 'declined')
  assert.match(toLog(trace.events), /▣ screen → ui\/open-link #6 {2}refused \(declined\)$/)
  assert.match(toLog(trace.events, { messages: true }), /refused \(declined\) {2}\{.*"url":"https:\/\/a\.example\/".* {2}⇒ .*"isError":true/)
  const opened = trace.app({ dir: 'in', method: 'ui/open-link', id: 7, message: { jsonrpc: '2.0', id: 7, method: 'ui/open-link', params: {} } })
  trace.appReply(opened, { jsonrpc: '2.0', id: 7, result: {} }, false, 'declined')
  assert.equal('why' in opened, false)
  assert.match(toLog(trace.events).split('\n')[1], /▣ screen → ui\/open-link #7$/)
})

const said = (text: string, id = 9) => ({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }] } })
const newTrace = (options = {}) => {
  const trace = createTrace({ url: 'https://s.example/mcp', probe: false, fetch: async () => json(200, {}), ...options })
  trace.begin()
  return trace
}
/* What Debug shows of a text a server says now. */
const shownText = (trace: ReturnType<typeof newTrace>, text: string) => {
  trace.received(said(text))
  return hiddenEvent(trace.events.at(-1), trace.scrub).message.result.content[0].text
}

test('a known secret that is a word of the name of a credential does not leave what stands under that name readable', () => {
  const login = { user: 'kim', password: 'open-sesame' }
  for (const [secret, text, shown] of [
    ['Basic ' + btoa('admin:password'), JSON.stringify(login), `{"user":"kim","password":"${HIDE}"}`],
    ['Basic ' + btoa('admin:password'), '{"user":"kim","password":48151623}', `{"user":"kim","password":"${HIDE}"}`],
    ['Bearer secret', 'see https://as.example/cb?client_secret=opensesame.', `see https://as.example/cb?client_secret=${HIDE}`],
    ['postgres', 'replica: postgres://admin:open-sesame@db.example/x', `replica: ${HIDE}://admin:${HIDE}@db.example/x`],
  ]) {
    const trace = newTrace()
    trace.mark([secret])
    assert.equal(shownText(trace, text), shown)
    const call = { server: 's', kind: 'tool', item: 'a', fill: {}, params: {}, result: { text } }
    assert.deepEqual(historyEntry(call, trace.scrub).result, { text: shown })
  }
  /* A short one that was typed is no piece of the name. */
  const call = { server: 's', kind: 'tool', item: 'a', fill: { password: 'pass' }, params: {}, result: { text: JSON.stringify(login) } }
  assert.deepEqual(historyEntry(call).result, { text: `{"user":"kim","password":"${HIDE}"}` })
})

test('a credential with a [REDACTED] in it already, as a server writes that hides a part of its own, is hidden whole', async () => {
  const token = '9f8a7b6c5d4e3f2a1b0cZZ'
  for (const [text, shown] of [
    ['{"cookie":"sid=[REDACTED]; refresh=9f8a7b6c"}', `{"cookie":"${HIDE}"}`],
    ['{"authorization":"Bearer [REDACTED]"}', `{"authorization":"${HIDE}"}`],
    ['{"[REDACTED]_token":"opensesame"}', `{"[REDACTED]_token":"${HIDE}"}`],
    ['see https://h.example/cb?token=[REDACTED].9f8a7b6c&x=1', `see https://h.example/cb?token=${HIDE}&x=1`],
    ['postgres://kim:[REDACTED]9f8a7b6c@db.example/x', `postgres://kim:${HIDE}@db.example/x`],
    ['[REDACTED][REDACTED] and [REDACTED]', '[REDACTED][REDACTED] and [REDACTED]'],
  ]) {
    const trace = newTrace()
    trace.mark(['another-one', 'E'])
    assert.equal(shownText(trace, text), shown)
    const call = { server: 's', kind: 'tool', item: 'a', fill: { password: 'typed-one' }, params: {}, result: { text } }
    assert.deepEqual(historyEntry(call, trace.scrub).result, { text: shown })
  }
  const location = `https://s.example/[REDACTED]/files/${token}`
  const trace = newTrace({ fetch: async () => new Response(null, { status: 201, headers: { location } }) })
  await trace.fetch('https://s.example/mcp', { method: 'POST', body: '{}' })
  assert.equal(trace.events[0].resHeaders.location, `https://s.example/${HIDE}/files/${HIDE}`)
})

test('a known secret that is a piece of an address does not keep a token or a credential in it from being found', async () => {
  const token = '9f8a7b6c5d4e3f2a1b0cZZ'
  for (const [secret, address, shown] of [
    ['acme-prod', `https://s.example/files/acme-prod_${token}`, `https://s.example/files/${HIDE}`],
    ['Bearer secret', 'https://s.example/files?client_secret=opensesame', `https://s.example/files?client_secret=${HIDE}`],
    ['https://api.example', `https://api.example/dl/${token}`, `${HIDE}/dl/${HIDE}`],
  ]) {
    for (const name of ['location', 'content-location']) {
      const trace = newTrace({ fetch: async () => new Response(null, { status: 201, headers: { [name]: address } }) })
      trace.mark([secret])
      await trace.fetch('https://s.example/mcp', { method: 'POST', body: '{}' })
      assert.equal(trace.events[0].resHeaders[name], shown)
    }
    const trace = newTrace({ fetch: async () => Promise.reject(new TypeError('Failed to fetch ' + address)) })
    trace.mark([secret])
    trace.redirect(address)
    assert.equal(trace.events.at(-1).url, shown)
    await assert.rejects(trace.fetch('https://s.example/mcp', { method: 'POST', body: '{}' }))
    assert.equal(trace.events.at(-1).error, 'Failed to fetch ' + shown)
  }
})

test('the name of a key in an address: capitals with small letters after them, and which names make a word a secret', () => {
  const learned = (name: string) => secretsInUrl(`https://s.example/mcp?${name}=opensesame`).includes('opensesame')
  const inAddress = (name: string) => maskedUrl(`https://s.example/mcp?${name}=opensesame`)
  const sure =
    'TOKEN SECRETdev api_key apiKey accessKey refreshtoken idtoken bot_token privateKey async_token passw passphrase dbpassword pwd x_sig githubPat bearer credentials jwt'
  for (const name of sure.split(' ')) assert.deepEqual([name, learned(name), inAddress(name)], [name, true, `https://s.example/mcp?${name}=${HIDE}`])
  const unsure = 'project_key spaceKey region_key table_key sort_key session sessionMode auth_type'
  for (const name of unsure.split(' ')) assert.deepEqual([name, learned(name), inAddress(name)], [name, false, `https://s.example/mcp?${name}=${HIDE}`])
  /* What is no word is a secret under those as well. */
  for (const name of [...unsure.split(' '), 'TOKENv2', 'KEYid', 'APIKEYs', 'JSESSIONid', 'X-Amz-Signature', 'K'])
    assert.ok(secretsInUrl(`https://s.example/mcp?${name}=ghp_9f8a7b6c5d4e3f2a1b0c`).length, name)
  for (const word of ['PRODUCTION', 'europe', 'createdAt']) assert.deepEqual(secretsInUrl('https://s.example/mcp?session=' + word), [])
  for (const name of ['author', 'authorId', 'keyword', 'country_code', 'path']) assert.equal(inAddress(name), `https://s.example/mcp?${name}=opensesame`)
})

test('maskedMessage: each name of a credential, and each token that is none', () => {
  const names =
    'access_token refresh_token id_token client_secret registration_access_token client_assertion password passwd passphrase authorization cookie set-cookie ' +
    'api_key apikey api-key x-api-key access_key secret_key private_key secret token auth_token bearer jwt session_token code_verifier db_passwd'
  for (const name of names.split(' ')) assert.deepEqual(maskedMessage({ [name]: 'opensesame' }), { [name]: HIDE })
  for (const name of 'page next prev previous continuation cursor sync resume progress'.split(' '))
    assert.deepEqual(maskedMessage({ [name + '_token']: 'opensesame' }), { [name + '_token']: 'opensesame' })
  for (const name of ['nextpage_token', 'prevpageToken', 'resync_token', 'nextSyncToken'])
    assert.deepEqual(maskedMessage({ [name]: 'opensesame' }), { [name]: 'opensesame' })
  assert.deepEqual(maskedMessage({ async_token: 'opensesame' }), { async_token: HIDE })
})

test('what a text of the server gives away is hidden where it is said again', () => {
  for (const [first, second, shown] of [
    ['clone https://ghp_9f8a7b6c5d4e3f2a1b0c@github.example/a', 'as ghp_9f8a7b6c5d4e3f2a1b0c', `as ${HIDE}`],
    ['postgres://kim:p%4055w0rd%21@db.example/x', 'the password is p@55w0rd!', `the password is ${HIDE}`],
    ['https://s.example/?access_token=tok-9f8a7b', 'with tok-9f8a7b', `with ${HIDE}`],
    ['https://s.example/?api%5Fkey=opensesame-77', 'with opensesame-77', `with ${HIDE}`],
  ]) {
    const trace = newTrace()
    assert.ok(!shownText(trace, first).includes(HIDE + HIDE))
    assert.equal(shownText(trace, second), shown)
  }
  const trace = newTrace()
  trace.sent({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'a', arguments: { password: 48213377 } } })
  assert.equal(shownText(trace, 'the password 48213377 is wrong'), `the password ${HIDE} is wrong`)
})

test('a header value is found however it was put in, and an old one still after it was changed', async () => {
  for (const [value, text, shown] of [
    ['bearer opensesame', 'the token opensesame is wrong', `the token ${HIDE} is wrong`],
    ['DPoP opensesame', 'the token opensesame is wrong', `the token ${HIDE} is wrong`],
    ['basic ' + btoa('kim:opensesame'), 'the password opensesame is wrong', `the password ${HIDE} is wrong`],
  ]) {
    const trace = newTrace()
    trace.mark([value])
    assert.equal(shownText(trace, text), shown)
  }
  const trace = newTrace()
  trace.mark(['old-value-77'])
  await trace.fetch('https://s.example/mcp', { method: 'POST', headers: { 'x-key': 'old-value-77' }, body: '{}' })
  trace.mark(['new-value-88'])
  assert.equal(shownText(trace, 'old-value-77 or new-value-88'), `${HIDE} or ${HIDE}`)
})

test('the value of a mirrored header is learned only under the name of a secret', async () => {
  const trace = newTrace()
  const headers = { 'Mcp-Param-City': 'Barcelona', 'Mcp-Param-Token': 'opensesame' }
  await trace.fetch('https://s.example/mcp', { method: 'POST', headers, body: '{}' })
  assert.equal(shownText(trace, 'Barcelona, opensesame'), `Barcelona, ${HIDE}`)
})

test('what a sign-in came back with, and the words around a message, have no secret in them', () => {
  const trace = newTrace()
  trace.mark(['acme-corp'])
  trace.redirect('https://as.example/authorize?client_id=x&state=af0ifjsldkj')
  trace.returned(new URLSearchParams({ code: 'SplxlOBeZQQYbYS6WxSbIA', state: 'af0ifjsldkj' }))
  assert.equal(shownText(trace, 'code SplxlOBeZQQYbYS6WxSbIA, state af0ifjsldkj'), `code ${HIDE}, state ${HIDE}`)
  assert.equal(hiddenEvent({ type: 'http', error: 'no answer for acme-corp' }, trace.scrub).error, `no answer for ${HIDE}`)
  const call = { server: 's', kind: 'tool', item: 'a', fill: {}, params: {}, error: 'acme-corp is not known' }
  assert.equal(historyEntry(call, trace.scrub).error, `${HIDE} is not known`)
})

test('a credential with a sign of the address in it is hidden whole and learned', () => {
  for (const [address, shown, secret] of [['https://s.example/?password=what?is=it&page=2', `https://s.example/?password=${HIDE}&page=2`, 'what?is=it']]) {
    assert.equal(maskedUrl(address), shown)
    assert.equal(maskedMessage(`see ${address} now`), `see ${shown} now`)
    assert.deepEqual(secretsInUrl(address), [secret])
  }
})

test('maskedMessage: a value far from its name, and a number with a point or an exponent, are hidden whole', () => {
  for (const [text, shown] of [
    ['{"password":   "opensesame"}', `{"password":   "${HIDE}"}`],
    ['{"password"\t:\n  "opensesame"}', `{"password"\t:\n  "${HIDE}"}`],
    ['{"password": 1.5e7, "a": 1}', `{"password": "${HIDE}", "a": 1}`],
    ['{"password": -4815.1623}', `{"password": "${HIDE}"}`],
  ])
    assert.equal(maskedMessage(text), shown)
})

test('toCurl: what is hidden in a name is a place that is listed, in the address, a header and a form', () => {
  const event = (more: object) => ({ type: 'http', method: 'POST', url: 'https://s.example/mcp', reqHeaders: {}, ...more })
  const query = toCurl(event({ url: `https://s.example/mcp?${HIDE}_token=${HIDE}&token=${HIDE}` }))
  assert.match(query.command, /\?<hidden>_token=<hidden>&token=<token>/)
  assert.deepEqual(query.places.slice(0, 2).sort(), ['<hidden>', '<token>'])
  const header = toCurl(event({ reqHeaders: { ['mcp-param-' + HIDE]: HIDE, accept: `application/${HIDE}` } }))
  assert.match(header.command, /-H 'mcp-param-<hidden>: <hidden>'/)
  assert.match(header.command, /-H 'accept: application\/<hidden>'/)
  assert.ok(header.places.includes('<hidden>'))
  for (const { command, places } of [query, header]) assert.doesNotMatch(command + places.join(), /REDACTED/)
})

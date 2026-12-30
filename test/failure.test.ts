/*
 * failure.js: what is known of an answer that is an error, and the words for it. The errors are the SDK's own, made as it makes
 * them, or thrown by a real connection to the local server. How the panel looks is in browser-diagnose.test.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ProtocolError, SdkError, SdkErrorCode, SdkHttpError } from '@modelcontextprotocol/client'
import { ERROR_NAMES, failureOf, failureWords } from '../src/failure.js'
import { explainError, serverErrorOf } from '../src/lib.js'
import { STRINGS } from '../src/strings.js'
import { Conn } from '../src/conn.js'
import { startMcpServer } from './support/mcp-server.ts'

/* A refusal as the SDK throws it for an HTTP error: the answer's whole body inside a message of its own. */
const wrapped = (status: number, text: string) =>
  new SdkHttpError(SdkErrorCode.ClientHttpNotImplemented, 'Error POSTing to endpoint: ' + text, { status, statusText: '', text })
const refusal = (error: object) => JSON.stringify({ jsonrpc: '2.0', id: 1, error })
const wordsOf = (error: unknown, lang: 'en' | 'ko' = 'en') => failureWords(failureOf(error), STRINGS[lang])

test('serverErrorOf: the error the server sent, as it is or out of the HTTP error the SDK wraps it in', () => {
  assert.deepEqual(serverErrorOf(ProtocolError.fromError(-32603, 'boom', { detail: 1 })), { code: -32603, message: 'boom', data: { detail: 1 } })
  assert.deepEqual(serverErrorOf(wrapped(400, refusal({ code: -32602, message: 'no', data: [1] }))), { code: -32602, message: 'no', data: [1], status: 400 })
  for (const text of ['', '<h1>Bad gateway</h1>', 'null', '[]', '"x"', '{"error":"invalid_token"}', '{"error":{"code":"x"}}', '{"error":null}'])
    assert.equal(serverErrorOf(wrapped(502, text)), null, text)
  for (const other of [null, undefined, 'text', new Error('x'), new TypeError('Failed to fetch'), new DOMException('gone', 'AbortError'), { code: 'X' }])
    assert.equal(serverErrorOf(other), null)
})

test('explainError: a wrapped refusal is said in the words of the server, and those words are not taken for a failure to reach it', () => {
  const ui = STRINGS.en
  assert.equal(explainError(wrapped(400, refusal({ code: -32602, message: 'days must be 1 to 7' })), false, ui), 'days must be 1 to 7')
  assert.equal(explainError(ProtocolError.fromError(-32603, 'upstream fetch failed'), false, ui), 'upstream fetch failed')
  assert.equal(explainError(ProtocolError.fromError(-32603, 'upstream fetch failed'), true, ui), 'upstream fetch failed')
  assert.equal(explainError(wrapped(401, refusal({ code: -32001, message: 'no token' })) as Error & { status: number }, false, ui), ui.failAuth)
  assert.match(explainError(wrapped(502, 'Bad gateway'), false, ui), /Bad gateway/)
  assert.match(explainError(wrapped(502, '<p>upstream said 401</p>'), false, ui), /upstream said 401/, 'only a number')
  assert.equal(explainError(ProtocolError.fromError(-32000, 'Room 401 is taken'), false, ui), 'Room 401 is taken')
  assert.equal(explainError(ProtocolError.fromError(-32000, ''), false, ui), 'ProtocolError', 'never empty')
})

test('failureOf: what kind it is, with the code, the words and the data of the server', () => {
  assert.deepEqual(failureOf(ProtocolError.fromError(-32603, 'boom', { detail: 1 })), { kind: 'server', code: -32603, message: 'boom', data: { detail: 1 } })
  assert.deepEqual(failureOf(wrapped(400, refusal({ code: -32000, message: 'no session' }))), {
    kind: 'server',
    code: -32000,
    message: 'no session',
    status: 400,
  })
  assert.deepEqual(failureOf(wrapped(502, '<h1>Bad gateway</h1>')), { kind: 'way', status: 502, data: '<h1>Bad gateway</h1>' })
  assert.deepEqual(failureOf(new TypeError('Failed to fetch')), { kind: 'way' })
  assert.deepEqual(failureOf(new SdkError(SdkErrorCode.RequestTimeout, 'Request timed out', { timeout: 60000 })), { kind: 'way' })
  assert.deepEqual(failureOf(new SdkError(SdkErrorCode.InvalidResult, 'Invalid result')), { kind: 'answer', message: 'Invalid result' })
  assert.deepEqual(failureOf(Object.assign(new Error('The stream ended with no answer in it'), { code: 'STREAM_ENDED' })), { kind: 'way' })
  for (const odd of [null, undefined, 'text', {}]) assert.deepEqual(failureOf(odd), { kind: 'way' })
})

test('failureOf: a resource the server left out of a subscription is a refusal of the server', () => {
  const error = Object.assign(new Error('left out'), { code: 'NOT_SUBSCRIBED' })
  assert.deepEqual(failureOf(error), { kind: 'server', why: 'subscription' })
  for (const lang of ['en', 'ko'] as const) {
    const { title, means, tags } = wordsOf(error, lang)
    assert.deepEqual([title, means, tags], [STRINGS[lang].errServer, STRINGS[lang].errSubscription, []])
  }
})

test('failureOf: an answer the SDK does not take did not fail on the way, and each cause has its own sentence', () => {
  const rounds = { rounds: 10, lastResult: { inputRequests: { n: { method: 'elicitation/create' } } } }
  const asked = { key: 'r', method: 'roots/list' }
  for (const [error, why, means, needs, data] of [
    [new SdkError(SdkErrorCode.InputRequiredRoundsExceeded, 'after 10 rounds', rounds), 'rounds', 'errRounds', '', rounds],
    [new SdkError(SdkErrorCode.CapabilityNotSupported, 'no handler', asked), 'capability', 'errCapability', 'It needs: roots/list', asked],
    [new SdkError(SdkErrorCode.ClientHttpUnexpectedContent, 'Unexpected content type: text/html', { contentType: 'text/html' }), 'content', 'errContent', ''],
    [new SyntaxError('Unexpected token'), 'content', 'errContent', ''],
    [new SdkError(SdkErrorCode.UnsupportedResultType, "Unsupported result type 'odd'", { resultType: 'odd' }), undefined, 'errAnswerMeans', ''],
  ] as [Error, string | undefined, keyof typeof STRINGS.en, string, object?][]) {
    const failure = failureOf(error)
    assert.deepEqual([failure.kind, failure.why, failure.message, failure.data], ['answer', why, error.message, data])
    const words = wordsOf(error)
    assert.deepEqual([words.title, words.means, words.needs], [STRINGS.en.errAnswer, STRINGS.en[means], needs])
    assert.equal(wordsOf(error, 'ko').means, STRINGS.ko[means])
  }
  /* The SDK's checker lists every message an answer could have been, as JSON: that is no sentence to show. */
  const checked = Object.assign(new Error('[{"code":"invalid_union"}]'), { name: 'ZodError' })
  assert.deepEqual(failureOf(checked), { kind: 'answer', why: 'content' })
  /* Kept in History with no data, or odd data. */
  for (const data of [undefined, null, 'x', { method: { toString: 1 } }])
    assert.equal(failureWords({ kind: 'answer', message: 'x', why: 'capability', data }, STRINGS.en).needs, '')
})

test('failureOf: the cause that says more than the code: sign-in, Tasks, a resource that is not there', () => {
  assert.equal(failureOf(wrapped(401, refusal({ code: -32001, message: 'no token' }))).why, 'auth')
  assert.equal(failureOf(wrapped(401, '')).why, 'auth')
  assert.equal(failureOf(wrapped(502, '<p>upstream said 401</p>')).why, undefined, 'the status says what it is, not a number in the page')
  assert.equal(failureOf(wrapped(400, refusal({ code: -32000, message: 'Unauthorized room' }))).why, undefined)
  assert.equal(failureOf(ProtocolError.fromError(-32000, 'Room 401 is taken')).why, undefined)
  assert.equal(failureOf(ProtocolError.fromError(-32001, 'Unauthorized')).why, 'auth')
  assert.equal(failureOf(ProtocolError.fromError(-32602, 'field 401 is not a number')).why, undefined, 'a code of the specification says what it is')
  const tasks = { requiredCapabilities: { extensions: { 'io.modelcontextprotocol/tasks': {} } } }
  assert.equal(failureOf(ProtocolError.fromError(-32021, 'x', tasks)).why, 'task')
  assert.equal(failureOf(ProtocolError.fromError(-32021, 'x', { requiredCapabilities: { sampling: {} } })).why, undefined)
  assert.equal(failureOf(ProtocolError.fromError(-32602, 'x', { uri: 'a://b' })).why, 'resource')
  assert.equal(failureOf(ProtocolError.fromError(-32602, 'x', { uri: 'a://b', field: 'uri' })).why, undefined, 'about a value, not a resource')
})

test('failureOf: the code is the one the server sent, where the SDK puts another in its place', () => {
  const error = ProtocolError.fromError(-32002, 'Resource not found', { uri: 'a://b' })
  assert.equal(error.code, -32602, 'as the SDK has it')
  const received = (code: number, message: string) => ({ type: 'rpc', dir: 'in', message: { error: { code, message } } })
  assert.equal(failureOf(error, [received(-32002, 'Resource not found'), { type: 'http' }] as any).code, -32002)
  assert.equal(failureOf(error, [received(-32002, 'Resource not found'), received(-32000, 'another')] as any).code, -32602, 'the last error is another one')
  assert.equal(failureOf(error).code, -32602)
  /* The trace hides what is secret in the words. */
  assert.equal(failureOf(error, [received(-32002, 'Resource not found: acct://[REDACTED]')] as any).code, -32002)
})

test("a tool is called, and its answer handed over, whatever its output schema is; the SDK's words about one from a server are the server's", async () => {
  const called: string[] = []
  const server = await startMcpServer({
    route: async (req, res, url) => {
      if (url.pathname !== '/schema') return false
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(chunk as Buffer)
      const message = JSON.parse(Buffer.concat(chunks).toString() || '{}')
      if (message.method === 'tools/call') called.push(message.params.name)
      const outputSchema = { type: 'object', properties: { total: { type: 'number' } }, required: ['total'] }
      const unknownDialect = { $schema: 'https://schema.example/my-dialect', type: 'object' }
      const tool = (name: string, schema: object) => ({ name, inputSchema: { type: 'object' }, outputSchema: schema })
      const results: Record<string, object> = {
        initialize: { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 's', version: '1' } },
        'tools/list': {
          tools: [
            tool('wrong', outputSchema),
            tool('missing', outputSchema),
            tool('broken', { type: 'object', properties: { a: { $ref: '#/$defs/no' } } }),
            tool('dialect', unknownDialect),
            tool('says_so', { type: 'object' }),
          ],
        },
        'tools/call': { content: [], ...(message.params?.name === 'missing' ? {} : { structuredContent: { total: 'many', a: 1 } }) },
      }
      /* What a server that calls another one through the SDK would pass on. */
      const passedOn = { code: -32602, message: "Tool 'inner' has an invalid outputSchema: no" }
      const result = message.params?.name === 'says_so' ? null : results[message.method]
      res.writeHead(message.id == null ? 202 : 200, { 'content-type': 'application/json' })
      res.end(
        message.id == null
          ? ''
          : JSON.stringify({
              jsonrpc: '2.0',
              id: message.id,
              ...(result ? { result } : { error: message.method === 'tools/call' ? passedOn : { code: -32601, message: 'no' } }),
            }),
      )
      return true
    },
  })
  const conn = new Conn({ key: 'k', url: server.base + '/schema' })
  try {
    await conn.connect()
    for (const name of ['wrong', 'missing', 'broken', 'dialect', 'not_listed']) {
      const { structuredContent } = (await conn.send('tools/call', { name, arguments: {} })) as { structuredContent?: unknown }
      assert.deepEqual(structuredContent, name === 'missing' ? undefined : { total: 'many', a: 1 }, name)
      assert.equal(called.at(-1), name)
    }
    await assert.rejects(conn.send('tools/call', { name: 'says_so', arguments: {} }), (error: Error) => {
      const { kind, code } = failureOf(error, conn.trace.events)
      assert.deepEqual([kind, code], ['server', -32602])
      return true
    })
  } finally {
    conn.close()
    server.close()
  }
})

test('failureWords: the code with its name, and one sentence for every code of the specification, in both languages', () => {
  for (const [code, name] of Object.entries(ERROR_NAMES)) {
    for (const lang of ['en', 'ko'] as const) {
      const { title, tags, means } = failureWords({ kind: 'server', code: Number(code), message: 'x' }, STRINGS[lang])
      assert.equal(title, STRINGS[lang].errServer)
      const isEarlier = ['-32002', '-32042'].includes(code)
      assert.deepEqual(tags, [code + ' ' + name, ...(isEarlier ? [STRINGS[lang].errEarlier] : [])], 'a code 2026-07-28 dropped is marked')
      assert.ok(means && means !== STRINGS[lang].errOwn, lang + ' says what ' + code + ' means')
    }
  }
  assert.deepEqual(wordsOf(wrapped(400, refusal({ code: -32000, message: 'x' }))).tags, ['-32000', 'HTTP 400'])
  assert.equal(wordsOf(ProtocolError.fromError(-32000, 'x')).means, STRINGS.en.errOwn)
  assert.equal(wordsOf(ProtocolError.fromError(7, 'x')).means, STRINGS.en.errOwn)
  assert.equal(wordsOf(wrapped(404, refusal({ code: -32001, message: 'Session not found' }))).means, STRINGS.en.errHttpLost)
})

test('failureWords: an HTTP error with no message, and one that got no answer at all', () => {
  const meansAt = (status: number) => wordsOf(wrapped(status, '')).means
  assert.equal(meansAt(502), STRINGS.en.errHttpLater)
  assert.equal(meansAt(429), STRINGS.en.errHttpLater)
  assert.equal(meansAt(404), STRINGS.en.errHttpLost)
  assert.equal(meansAt(403), STRINGS.en.errHttpDenied)
  assert.equal(meansAt(401), STRINGS.en.failAuth)
  assert.equal(meansAt(400), STRINGS.en.errHttp)
  assert.deepEqual(wordsOf(new TypeError('Failed to fetch')), { title: STRINGS.en.errWay, tags: [], means: '', needs: '', addresses: [] })
  assert.equal(wordsOf(new TypeError('Failed to fetch'), 'ko').title, '요청이 도중에 실패했어요')
})

test('failureWords: what the server needs, speaks or wants opened, read out of its data, however odd that is', () => {
  const needs = (code: number, data: unknown) => failureWords({ kind: 'server', code, message: 'x', data }, STRINGS.en).needs
  assert.equal(
    needs(-32021, { requiredCapabilities: { sampling: { tools: {} }, roots: {}, extensions: { 'a.example/x': {} } } }),
    'It needs: sampling.tools, roots, a.example/x',
  )
  assert.equal(needs(-32022, { supported: ['2025-11-25', '2025-06-18'] }), 'It speaks: 2025-11-25, 2025-06-18')
  assert.match(needs(-32022, { supported: Array.from({ length: 5000 }, (_, at) => 'v' + at) }), /^It speaks: v0, .*v7, …$/)
  /* JSON can hold an object that cannot be made into text. */
  const noText = { toString: 1, valueOf: 1 }
  assert.equal(needs(-32022, { supported: [noText, '2025-11-25', null] }), 'It speaks: 2025-11-25')
  assert.equal(serverErrorOf(wrapped(400, refusal({ code: -32603, message: noText })))!.message, '')
  for (const odd of [undefined, null, 'text', 5, {}, { supported: 'x', requiredCapabilities: 'y', elicitations: 'z' }, { requiredCapabilities: null }])
    for (const code of [-32021, -32022, -32042]) {
      const words = failureWords({ kind: 'server', code, message: 'x', data: odd }, STRINGS.en)
      assert.deepEqual([words.needs, words.addresses], ['', []])
    }
  const { addresses } = failureWords(
    {
      kind: 'server',
      code: -32042,
      message: 'x',
      data: { elicitations: [{ url: 'https://pay.example/a', message: 'Pay first' }, { url: 'javascript:alert(1)', message: noText }, null, { url: 5 }] },
    },
    STRINGS.en,
  )
  assert.deepEqual(
    addresses.map(({ address, said }) => [address.href, address.openable, said]),
    [
      ['https://pay.example/a', true, 'Pay first'],
      ['javascript:alert(1)', false, ''],
    ],
  )
})

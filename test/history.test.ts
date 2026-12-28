/*
 * history.js: what a kept call holds, and the in-memory store used where IndexedDB is missing or refused.
 * The IndexedDB store itself is tested in a real browser (browser-history.test.ts).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { historyEntry, historyStore, valuesToRestore, MAX_ANSWER } from '../src/history.js'
import { HIDE } from '../src/trace.js'

const call = (fields) => ({ server: 'https://a.example/mcp', kind: 'tools/call', item: 'echo', at: 1000, ms: 12, ...fields })

test('historyEntry: secrets under credential names are hidden in the values, the request and the answer', () => {
  const record = historyEntry(
    call({
      fill: { text: 'hi', password: 'example-password', apiKey: 'example-key-1' },
      params: { name: 'echo', arguments: { text: 'hi', password: 'example-password', apiKey: 'example-key-1' } },
      result: { content: [{ type: 'text', text: 'ok' }], structuredContent: { access_token: 'tok-abcdef' } },
    }),
  )
  assert.deepEqual(record.fill, { text: 'hi', password: HIDE, apiKey: HIDE })
  assert.deepEqual(record.params.arguments, { text: 'hi', password: HIDE, apiKey: HIDE })
  assert.equal(record.result.structuredContent.access_token, HIDE)
  assert.equal(record.result.content[0].text, 'ok')
  assert.deepEqual([record.server, record.kind, record.item, record.ms, record.at], ['https://a.example/mcp', 'tools/call', 'echo', 12, 1000])
})

test('historyEntry: a secret typed under a credential name is hidden where it travels with no name: a template address, and the answer that echoes it', () => {
  const record = historyEntry(
    call({
      kind: 'resources/read',
      item: 'acct://{api_key}/profile',
      fill: { api_key: 'sk live/SECRET', note: 'mine' },
      params: { uri: 'acct://sk%20live%2FSECRET/profile' },
      result: { contents: [{ uri: 'acct://sk%20live%2FSECRET/profile', text: 'owner of sk live/SECRET, note mine' }] },
    }),
  )
  assert.deepEqual(record.fill, { api_key: HIDE, note: 'mine' })
  assert.equal(record.params.uri, `acct://${HIDE}/profile`)
  assert.deepEqual(record.result.contents[0], { uri: `acct://${HIDE}/profile`, text: `owner of ${HIDE}, note mine` })
  assert.ok(!JSON.stringify(record).includes('SECRET'))
  /* The error text too, and a call with no secret typed is kept as it was. */
  assert.equal(historyEntry(call({ fill: { token: 'abc-123' }, params: {}, error: 'bad token abc-123' })).error, `bad token ${HIDE}`)
  assert.equal(historyEntry(call({ fill: { text: 'hi' }, params: { uri: 'a://hi' }, result: { ok: 'hi' } })).params.uri, 'a://hi')
})

test('historyEntry: a secret is hidden as a number and as the name of a field too, and a short one does not hide every number', () => {
  const scrub = (value) => JSON.parse(JSON.stringify(value).split('48151623').join(HIDE))
  const result = { 48151623: 'mine', count: 48151623, total: 101, list: [{ 'pin-271828': 271828 }] }
  const record = historyEntry(call({ fill: { token: 271828, password: '1' }, params: {}, result }), (value) =>
    typeof value === 'string' ? scrub(value) : value,
  )
  assert.deepEqual(record.result, { [HIDE]: 'mine', count: HIDE, total: 101, list: [{ ['pin-' + HIDE]: HIDE }] })
  assert.deepEqual([record.at, record.ms], [1000, 12])
})

test('valuesToRestore: a hidden value is left out, so its field is empty to type again and the mask is never sent', () => {
  assert.deepEqual(valuesToRestore({ text: 'hi', password: HIDE, nested: { token: HIDE }, uri: `acct://${HIDE}/x`, count: 2 }), { text: 'hi', count: 2 })
  assert.equal(valuesToRestore(null), null)
  assert.deepEqual(valuesToRestore({}), {})
})

test('historyEntry: a secret the connection learned (a header token) is scrubbed wherever it appears, the error too', () => {
  const scrub = (value) => JSON.parse(JSON.stringify(value).split('sk_live_secret').join(HIDE))
  const record = historyEntry(
    call({ fill: { note: 'sk_live_secret' }, params: { arguments: { note: 'sk_live_secret' } }, result: { echoed: 'sk_live_secret' } }),
    scrub,
  )
  assert.equal(record.fill.note, HIDE)
  assert.equal(record.result.echoed, HIDE)
  const failed = historyEntry(call({ error: 'Rejected sk_live_secret' }), (value) =>
    typeof value === 'string' ? value.split('sk_live_secret').join(HIDE) : value,
  )
  assert.equal(failed.error, 'Rejected ' + HIDE)
  assert.equal('result' in failed, false)
})

test('historyEntry: what is known of an error is kept with it, its secrets hidden, and its data left out when it is too long', () => {
  const failure = { kind: 'server', code: -32603, message: 'bad token abc-123', data: { access_token: 'tok-abcdef', seen: 'abc-123', detail: 1 } }
  const record = historyEntry(call({ fill: { token: 'abc-123' }, params: {}, error: 'bad token abc-123', failure }))
  assert.deepEqual(record.failure, { kind: 'server', code: -32603, message: `bad token ${HIDE}`, data: { access_token: HIDE, seen: HIDE, detail: 1 } })
  assert.equal(failure.data.access_token, 'tok-abcdef', 'what the page shows now is not changed')
  const long = historyEntry(call({ params: {}, error: 'boom', failure: { kind: 'server', code: -32603, message: 'boom', data: 'x'.repeat(MAX_ANSWER) } }))
  assert.deepEqual([long.error, long.failure], ['boom', { kind: 'server', code: -32603, message: 'boom' }])
  assert.equal('failure' in historyEntry(call({ params: {}, error: 'Cancelled' })), false, 'an error with nothing more to say')
})

test('historyEntry: an answer too big to keep is left out and marked, the rest is kept', () => {
  const record = historyEntry(call({ params: {}, result: { content: [{ type: 'image', data: 'x'.repeat(MAX_ANSWER) }] } }))
  assert.equal(record.tooBig, true)
  assert.equal('result' in record, false)
  assert.equal(record.ms, 12)
})

test('historyEntry: no values to put back is kept as null, and the time defaults to now', () => {
  const before = Date.now()
  const record = historyEntry({ server: 's', kind: 'resources/read', item: 'file:///a', params: { uri: 'file:///a' }, result: {} })
  assert.equal(record.fill, null)
  assert.equal(record.ms, null)
  assert.ok(record.at >= before)
})

test('historyStore without IndexedDB keeps calls in memory: newest first, per item, and says it is not persistent', async () => {
  const store = historyStore('t', { indexedDb: null })
  assert.equal(await store.persistent(), false)
  await store.add(historyEntry(call({ fill: { text: 'one' }, params: {}, result: {} })))
  await store.add(historyEntry(call({ fill: { text: 'two' }, params: {}, result: {} })))
  await store.add(historyEntry(call({ item: 'other', params: {}, result: {} })))
  await store.add(historyEntry(call({ server: 'https://b.example/mcp', params: {}, result: {} })))
  const echo = await store.list('https://a.example/mcp', 'tools/call', 'echo')
  assert.deepEqual(
    echo.map((record) => record.fill.text),
    ['two', 'one'],
  )
  assert.equal((await store.list('https://a.example/mcp', 'prompts/get', 'echo')).length, 0, 'a prompt of the same name is apart')
  await store.clear('https://a.example/mcp', 'tools/call', 'echo')
  assert.equal((await store.list('https://a.example/mcp', 'tools/call', 'echo')).length, 0)
  assert.equal((await store.list('https://a.example/mcp', 'tools/call', 'other')).length, 1, 'clear drops one item only')
  await store.forget('https://a.example/mcp')
  assert.equal((await store.list('https://a.example/mcp', 'tools/call', 'other')).length, 0)
  assert.equal((await store.list('https://b.example/mcp', 'tools/call', 'echo')).length, 1, 'forget drops one server only')
})

test('historyStore keeps at most perItem calls of one item and inAll calls in all, dropping the oldest', async () => {
  const store = historyStore('t', { indexedDb: null, perItem: 3, inAll: 5 })
  for (let number = 1; number <= 5; number++) await store.add(historyEntry(call({ fill: { n: number }, params: {}, result: {} })))
  assert.deepEqual(
    (await store.list('https://a.example/mcp', 'tools/call', 'echo')).map((record) => record.fill.n),
    [5, 4, 3],
  )
  for (const item of ['b', 'c', 'd']) await store.add(historyEntry(call({ item, params: {}, result: {} })))
  assert.deepEqual(
    (await store.list('https://a.example/mcp', 'tools/call', 'echo')).map((record) => record.fill.n),
    [5, 4],
    'past five in all, the oldest call goes',
  )
})

test('historyStore falls back to memory when opening the database fails, and a failing store never throws', async () => {
  const refusing = {
    open() {
      throw new Error('SecurityError')
    },
  }
  const store = historyStore('t', { indexedDb: refusing })
  assert.equal(await store.persistent(), false)
  await store.add(historyEntry(call({ params: {}, result: {} })))
  assert.equal((await store.list('https://a.example/mcp', 'tools/call', 'echo')).length, 1)

  /* A database that opens, then fails every transaction: calls still run, with nothing kept and nothing thrown. */
  const failingDb = {
    open() {
      const request: Record<string, unknown> = {}
      setTimeout(() => {
        request.result = {
          transaction() {
            throw new Error('InvalidStateError')
          },
          close() {},
        }
        ;(request.onsuccess as () => void)()
      })
      return request
    },
  }
  const broken = historyStore('t', { indexedDb: failingDb })
  assert.equal(await broken.persistent(), true)
  assert.equal(await broken.add({ server: 's', kind: 'k', item: 'i' }), null)
  assert.deepEqual(await broken.list('s', 'k', 'i'), [])
  await broken.clear('s', 'k', 'i')
  await broken.forget('s')
  broken.close()
  store.close()
  assert.equal((await store.list('https://a.example/mcp', 'tools/call', 'echo')).length, 0, 'after close nothing is read from the old store')
})

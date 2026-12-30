/*
 * history.js: what a kept call holds, and the in-memory store used where IndexedDB is missing or refused.
 * The same with a stand-in for IndexedDB, which can fail at will. The real one is in browser-history.test.ts and browser-tabs.test.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { historyEntry, historyStore, valuesToRestore, MAX_ANSWER } from '../src/history.js'
import { HIDE, secretHider } from '../src/trace.js'
import { databases, KeyRange } from './support/indexed-db.ts'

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
  const secrets = secretHider()
  secrets.learn('48151623')
  const result = { 48151623: 'mine', count: 48151623, total: 101, list: [{ 'pin-271828': 271828 }] }
  const record = historyEntry(call({ fill: { token: 271828, password: '1' }, params: {}, result }), secrets.scrub)
  assert.deepEqual(record.result, { [HIDE]: 'mine', count: HIDE, total: 101, list: [{ ['pin-' + HIDE]: HIDE }] })
  assert.deepEqual([record.at, record.ms], [1000, 12])
})

test('historyEntry: a short secret is hidden where it stands by itself, and in no other word or number', () => {
  const kept = (password: string, text: string) => {
    const record = historyEntry(call({ fill: { password }, params: { arguments: { password, q: text } }, result: { content: [{ type: 'text', text }] } }))
    assert.deepEqual([record.fill, record.params.arguments.password], [{ password: HIDE }, HIDE])
    assert.equal(record.params.arguments.q, record.result.content[0].text, 'the same in what was sent')
    const failed = historyEntry(call({ fill: { password }, params: {}, error: text, failure: { message: text } }))
    assert.deepEqual([failed.error, failed.failure.message], [record.result.content[0].text, record.result.content[0].text], 'the same in an error')
    return record.result.content[0].text
  }
  for (const [password, text, shown] of [
    ['cat', 'The category of a cat, concat and cat.', `The category of a ${HIDE}, concat and ${HIDE}.`],
    ['a', 'a cat has a tail', `${HIDE} cat has ${HIDE} tail`],
    ['1', '1 of 10 and v1', `${HIDE} of 10 and v1`],
    ['1234', '{"pin":"1234","total":12345}', `{"pin":"${HIDE}","total":12345}`],
    ['12345', 'pin_12345, a12345 and 비밀 12345예요', `pin_${HIDE}, a12345 and 비밀 ${HIDE}예요`],
    ['a.b', 'a.b and axb', `${HIDE} and axb`],
    ['비밀', '비밀 정보', `${HIDE} 정보`],
    [' ', 'one two', 'one two'],
  ])
    assert.equal(kept(password, text), shown, password)
  /* In the address a template makes of it. */
  const read = historyEntry(call({ fill: { pin: '1234', token: 'cat' }, params: { uri: 'acct://cat/category/1234?key=cat' }, result: {} }))
  assert.equal(read.params.uri, `acct://${HIDE}/category/1234?key=${HIDE}`)
})

test('historyEntry: a header value that is not marked is shown under a credential name in an answer, not where it was typed as one', () => {
  const said = { token: 'team-blue-77', secret: 'other-99-red', text: '{"token":"team-blue-77"}' }
  const { scrub } = secretHider()
  const isPlain = (text: string) => text === 'team-blue-77'
  const { fill, params, result } = historyEntry(call({ fill: { password: 'other' }, params: { arguments: { token: 'team-blue-77' } }, result: said }), scrub, {
    isPlain,
  })
  assert.deepEqual([fill, params.arguments, result], [{ password: HIDE }, { token: HIDE }, { ...said, secret: HIDE }])
  const { error, failure } = historyEntry(call({ params: {}, error: said.text, failure: { data: said } }), scrub, { isPlain })
  assert.deepEqual([error, failure.data], [said.text, { ...said, secret: HIDE }])
})

test('historyEntry: a credential in an answer that is JSON as text is hidden, and in the words of an error', () => {
  const text = '{"user":"kim","api_key":"example-key-1","db":"postgres://app:example-pw@db.example/x"}'
  const { result } = historyEntry(call({ params: {}, result: { content: [{ type: 'text', text }] } }))
  assert.equal(result.content[0].text, `{"user":"kim","api_key":"${HIDE}","db":"postgres://app:${HIDE}@db.example/x"}`)
  const { error, failure } = historyEntry(call({ params: {}, error: 'no way to ' + text, failure: { message: text } }))
  assert.doesNotMatch(error + JSON.stringify(failure), /example-(key|pw)/)
  assert.match(error, /^no way to \{"user":"kim"/)
  /* As a tool answers that hands on what another service said. */
  const handedOn = (body: string) => JSON.stringify({ status: 200, body })
  const again = historyEntry(call({ params: {}, result: { content: [{ type: 'text', text: handedOn(text) }] } }))
  assert.equal(again.result.content[0].text, handedOn(result.content[0].text))
})

test('historyEntry: a secret typed under a credential name is hidden however the answer writes it', () => {
  const text = '{"php":"sk\\/ab+cd==","net":"sk/ab\\u002Bcd==","form":"sk%2Fab%2Bcd%3D%3D","other":"sk/ab-cd"}'
  const { result } = historyEntry(call({ fill: { api_key: 'sk/ab+cd==' }, params: {}, result: { content: [{ type: 'text', text }] } }))
  assert.equal(result.content[0].text, `{"php":"${HIDE}","net":"${HIDE}","form":"${HIDE}","other":"sk/ab-cd"}`)
  const long = '비'.repeat(300)
  assert.equal(historyEntry(call({ fill: { api_key: long }, params: {}, result: long + ' ' + encodeURIComponent(long) })).result, `${HIDE} ${HIDE}`)
})

test('historyEntry: secrets that are pieces of the word [REDACTED] do not break it', () => {
  const record = historyEntry(call({ fill: { password: 'E', token: 'REDACTED', api_key: 'D' }, params: {}, result: { says: 'E, REDACTED, D, x' } }))
  assert.deepEqual(record.fill, { password: HIDE, token: HIDE, api_key: HIDE })
  assert.match(record.result.says, /REDACTED/)
  assert.doesNotMatch(JSON.stringify(record), /\[\[|\]\]/)
})

test('valuesToRestore: a hidden value is left out, so its field is empty to type again and the mask is never sent', () => {
  assert.deepEqual(valuesToRestore({ text: 'hi', password: HIDE, nested: { token: HIDE }, uri: `acct://${HIDE}/x`, count: 2 }), { text: 'hi', count: 2 })
  /* As 0.1.5 and before kept it. */
  assert.deepEqual(valuesToRestore({ text: 'hi', password: '•••', nested: { token: '•••' }, uri: 'acct://•••/x' }), { text: 'hi' })
  assert.equal(valuesToRestore(null), null)
  assert.deepEqual(valuesToRestore({}), {})
})

test('historyEntry: a secret the connection learned (a header token) is scrubbed wherever it appears, the error too', () => {
  const { learn, scrub } = secretHider()
  learn('sk_live_secret')
  const record = historyEntry(
    call({ fill: { note: 'sk_live_secret' }, params: { arguments: { note: 'sk_live_secret' } }, result: { echoed: 'sk_live_secret' } }),
    scrub,
  )
  assert.equal(record.fill.note, HIDE)
  assert.equal(record.result.echoed, HIDE)
  const failed = historyEntry(call({ error: 'Rejected sk_live_secret' }), scrub)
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

/* ---- in a database (test/support/indexed-db.ts), and what goes with the tab ---- */

const slot = (kept: unknown = null) => {
  const one = {
    kept: kept as any,
    get: () => one.kept,
    set: (value: unknown) => ((one.kept = value ?? null), true),
    remove: () => ((one.kept = null), true),
    change: (next: (value: any) => unknown) => one.set(next(one.kept)),
  }
  return one
}
const withDatabase = (options: Record<string, unknown> = {}) => {
  Object.assign(globalThis, { IDBKeyRange: KeyRange })
  const indexedDb = databases()
  const forTab = slot()
  const store = historyStore('p', { indexedDb: indexedDb as unknown as IDBFactory, forTab, ...options })
  const texts = async (item = 'echo', server = 'https://a.example/mcp') => (await store.list(server, 'tools/call', item)).map((record) => record.fill.text)
  return { indexedDb, forTab, store, texts }
}
const typed = (text: string, fields: Record<string, unknown> = {}) => historyEntry(call({ fill: { text }, result: {}, at: Date.now(), ...fields }))

test('in a database: opened once at the first use, newest first, cleared by item and forgotten by server', async () => {
  const { indexedDb, store, texts } = withDatabase()
  assert.equal(indexedDb.opened, 0)
  assert.equal(await store.persistent(), true)
  const first = await store.add(typed('one'))
  assert.deepEqual([first.id, first.fill], [1, { text: 'one' }])
  await store.add(typed('two'))
  await store.add(typed('elsewhere', { item: 'other' }))
  await store.add(typed('b', { server: 'https://b.example/mcp' }))
  assert.deepEqual(await texts(), ['two', 'one'])
  await store.clear('https://a.example/mcp', 'tools/call', 'echo')
  assert.deepEqual([await texts(), await texts('other')], [[], ['elsewhere']])
  await store.forget('https://a.example/mcp')
  assert.deepEqual([await texts('other'), await texts('echo', 'https://b.example/mcp')], [[], ['b']])
  assert.deepEqual([indexedDb.opened, indexedDb.names], [1, ['p-history 1']])
})

test('in a database: past the limits the oldest go, of one item and in all', async () => {
  const { indexedDb, store, texts } = withDatabase({ perItem: 2, inAll: 3 })
  for (const text of ['1', '2', '3']) await store.add(typed(text))
  assert.deepEqual(await texts(), ['3', '2'])
  await store.add(typed('4', { item: 'other' }))
  await store.add(typed('5', { item: 'other' }))
  assert.deepEqual([await texts(), await texts('other'), indexedDb.records().length], [['3'], ['5', '4'], 3])
})

test('in a database that was closed, for another tab or by the browser: opened again, and the call is kept', async () => {
  for (const close of ['askToClose', 'closeAll'] as const) {
    const { indexedDb, store, texts } = withDatabase()
    await store.add(typed('before'))
    indexedDb[close]()
    const [second, third] = await Promise.all([store.add(typed('after')), store.add(typed('and'))])
    assert.deepEqual([second.fill.text, third.fill.text], ['after', 'and'], close)
    assert.deepEqual([(await texts()).sort(), indexedDb.opened], [['after', 'and', 'before'], 2], close)
  }
})

test('in a database that fails: each asks twice at most and gives what it gives with none, and the next works again', async () => {
  for (const fails of ['read', 'write', 'abort'] as const) {
    const { indexedDb, store, texts } = withDatabase()
    await store.add(typed('kept'))
    indexedDb.fails = fails
    const before = indexedDb.opened
    assert.deepEqual(await texts(), fails === 'read' ? [] : ['kept'], fails)
    assert.deepEqual([indexedDb.opened - before, indexedDb.held() <= 1], [fails === 'read' ? 1 : 0, true], fails + ': the closed ones are let go of')
    if (fails !== 'read') assert.equal(await store.add(typed('lost')), null, fails)
    for (const work of [store.clear('https://a.example/mcp', 'tools/call', 'none'), store.forget('https://none.example')])
      assert.equal(await work, undefined, fails)
    indexedDb.fails = ''
    assert.deepEqual(await texts(), ['kept'], fails)
  }
})

test("a database that cannot be opened: the calls are in memory, and those that go with the tab are still the tab's", async () => {
  for (const fails of ['open', 'blocked'] as const) {
    const { indexedDb, forTab, store, texts } = withDatabase()
    indexedDb.fails = fails
    assert.equal(await store.persistent(), false, fails)
    await store.add(typed('plain'))
    await store.add(typed('secret', { isForTab: true }))
    assert.deepEqual([(await texts()).sort(), forTab.kept.length, indexedDb.records().length], [['plain', 'secret'], 1, 0], fails)
  }
})

test('a call that goes with the tab is not in the database, is listed with the others by its time, and is cleared and forgotten with them', async () => {
  const { indexedDb, forTab, store, texts } = withDatabase({ perItem: 3 })
  await store.add(typed('1', { at: 1 }))
  await store.add(typed('2', { at: 2, isForTab: true }))
  await store.add(typed('3', { at: 3 }))
  assert.deepEqual(
    [await texts(), indexedDb.records().map((record: any) => record.fill.text)],
    [
      ['3', '2', '1'],
      ['1', '3'],
    ],
  )
  for (const at of [4, 5, 6]) await store.add(typed(String(at), { at, isForTab: true }))
  assert.deepEqual(
    [await texts(), forTab.kept.map((record: any) => record.at)],
    [
      ['6', '5', '4'],
      [4, 5, 6],
    ],
    'no more than the limit of an item',
  )
  await store.add(typed('x', { item: 'other', isForTab: true }))
  await store.clear('https://a.example/mcp', 'tools/call', 'echo')
  assert.deepEqual([await texts(), await texts('other')], [[], ['x']])
  await store.forget('https://b.example/mcp')
  assert.equal(forTab.kept.length, 1, 'of another server')
  await store.forget('https://a.example/mcp')
  assert.equal(forTab.kept, null)
})

test('the calls that go with the tab: past their room the oldest go, and what cannot be read counts as none', async () => {
  const { forTab, store } = withDatabase()
  const long = 'x'.repeat(MAX_ANSWER - 100)
  for (let at = 1; at <= 12; at++) await store.add(typed(String(at), { at, item: 'item ' + at, result: long, isForTab: true }))
  assert.deepEqual([forTab.kept[0].at, forTab.kept.at(-1).at, JSON.stringify(forTab.kept).length < 2010000], [4, 12, true])
  forTab.kept = { broken: true }
  await store.add(typed('new', { isForTab: true }))
  assert.equal(forTab.kept.length, 1)
})

test('a value marked Secret after all: the calls with it move to the tab, and no other', async () => {
  const { indexedDb, forTab, store, texts } = withDatabase()
  await store.add(typed('a', { at: 1 }))
  await store.add(historyEntry(call({ fill: { city: 'Seoul' }, result: {}, at: 2 })))
  await store.add(historyEntry(call({ fill: null, result: {}, at: 3 })))
  await store.add(typed('b', { at: 4 }))
  await store.moveToTab('https://a.example/mcp', 'tools/call', 'echo', 'text')
  assert.deepEqual(
    forTab.kept.map((record: any) => [record.fill.text, record.isForTab]),
    [
      ['a', true],
      ['b', true],
    ],
  )
  assert.equal(indexedDb.records().length, 2)
  await store.moveToTab('https://a.example/mcp', 'tools/call', 'echo', 'text')
  assert.equal(forTab.kept.length, 2, 'nothing left to move')
  const noTab = historyStore('q', { indexedDb: databases() as unknown as IDBFactory })
  await noTab.add(typed('a'))
  await noTab.moveToTab('https://a.example/mcp', 'tools/call', 'echo', 'text')
  await noTab.add(typed('b', { isForTab: true }))
  assert.equal((await noTab.list('https://a.example/mcp', 'tools/call', 'echo')).length, 2, 'with no place for the tab they stay')
  assert.deepEqual(await texts('none'), [])
})

test('the calls in memory move to the tab too', async () => {
  const forTab = slot()
  const store = historyStore('p', { indexedDb: null, forTab })
  await store.add(typed('a'))
  await store.add(historyEntry(call({ fill: { city: 'Seoul' }, result: {} })))
  await store.moveToTab('https://a.example/mcp', 'tools/call', 'echo', 'text')
  assert.deepEqual(
    [forTab.kept.length, (await store.list('https://a.example/mcp', 'tools/call', 'echo')).map((record) => record.fill)],
    [1, [{ text: 'a' }, { city: 'Seoul' }]],
  )
})

test('closed, the store keeps to itself, and its database is let go of', async () => {
  const { indexedDb, store, texts } = withDatabase()
  await store.add(typed('kept'))
  store.close()
  assert.equal(await store.persistent(), false)
  await store.add(typed('late'))
  assert.deepEqual([await texts(), indexedDb.records().length, indexedDb.held()], [['late'], 1, 0])
  historyStore('never', { indexedDb: indexedDb as unknown as IDBFactory }).close()
})

test("with no factory given it is the browser's own, and one that throws as it is asked for is none", async () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB')
  try {
    const own = databases()
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, get: () => own })
    assert.deepEqual([await historyStore('own').persistent(), own.opened], [true, 1])
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      get() {
        throw new Error('SecurityError')
      },
    })
    assert.equal(await historyStore('own').persistent(), false)
  } finally {
    if (before) Object.defineProperty(globalThis, 'indexedDB', before)
    else delete (globalThis as { indexedDB?: unknown }).indexedDB
  }
})

test('historyEntry: a secret typed inside an object is hidden where the answer echoes it, however deep', () => {
  const fill = { login: { user: 'kim', password: 'pw1' } }
  const record = historyEntry(call({ fill, params: { arguments: fill }, result: { content: [{ type: 'text', text: 'pw1 of kim' }], deep: { er: ['pw1'] } } }))
  assert.deepEqual([record.result.content[0].text, record.result.deep], [HIDE + ' of kim', { er: [HIDE] }])
})

test('historyEntry: values and an answer nested too deep to be read through are kept as hidden', () => {
  const nested = (levels: number) => JSON.parse('['.repeat(levels) + '"example-password"' + ']'.repeat(levels))
  const fill = { password: 'example-password', list: nested(50000) }
  const record = historyEntry(call({ fill, params: { arguments: fill }, result: { content: [], deep: nested(50000) } }))
  assert.deepEqual([record.fill, record.params, record.result, record.tooBig], [HIDE, HIDE, HIDE, undefined])
  assert.deepEqual(historyEntry(call({ fill: {}, result: nested(400) })).result, nested(400))
  assert.equal(historyEntry(call({ error: 'no', failure: { data: nested(50000) } })).failure, HIDE)
})

test('historyEntry: an answer and what is known of an error that just fit are kept', () => {
  const fits = (more: number) => 'x'.repeat(MAX_ANSWER - 2 + more)
  assert.deepEqual([historyEntry(call({ result: fits(0) })).tooBig, historyEntry(call({ result: fits(1) })).tooBig], [undefined, true])
  const around = JSON.stringify({ data: '' }).length
  const failed = (length: number) => historyEntry(call({ error: 'no', failure: { data: 'x'.repeat(length) } })).failure.data
  assert.deepEqual([typeof failed(MAX_ANSWER - around), failed(MAX_ANSWER - around + 1)], ['string', undefined])
})

test('historyEntry: a secret inside an object, an answer that is nothing, and a value that is not there', () => {
  const record = historyEntry(call({ fill: { login: { user: 'kim', password: 'example-password' } }, result: undefined }))
  assert.deepEqual([record.fill, record.result, record.tooBig], [{ login: { user: 'kim', password: HIDE } }, undefined, undefined])
  assert.deepEqual(Object.keys(valuesToRestore({ text: undefined, key: HIDE })!), ['text'])
})

test('historyEntry: a short typed key with a sign in it is hidden in the address of its own call', () => {
  const uri = 'notes://p%40s1/list'
  const call = { server: 's', kind: 'resources/read', item: 'notes://{api_key}/list', fill: { api_key: 'p@s1' }, params: { uri } }
  const record = historyEntry({ ...call, result: { contents: [{ uri, text: 'p@s1 it is' }] } })
  const hidden = 'notes://[REDACTED]/list'
  assert.deepEqual([record.params, record.result], [{ uri: hidden }, { contents: [{ uri: hidden, text: '[REDACTED] it is' }] }])
})

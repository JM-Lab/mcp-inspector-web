/*
 * The module all of the page's keeping goes through (src/storage.js), with stand-ins for the browser's two storages: a new tab is the
 * same localStorage with an empty sessionStorage. The inspector's own table (src/kept.js) is held against docs/storage.md.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { KEPT, openKept } from '../src/kept.js'
import { KEPT_BY_POPUPS } from '../src/popup-choices.js'
import { openStorage, storageOr } from '../src/storage.js'

const memory = (items: Record<string, string> = {}) => {
  const written: string[] = []
  return {
    items,
    written,
    get length() {
      return Object.keys(items).length
    },
    key: (index: number) => Object.keys(items)[index] ?? null,
    getItem: (key: string) => (Object.hasOwn(items, key) ? items[key] : null),
    setItem(key: string, value: string) {
      written.push(key)
      items[key] = String(value)
    },
    removeItem(key: string) {
      written.push(key)
      delete items[key]
    },
  }
}
const TABLE = {
  theme: { life: 'browser', text: true },
  draft: { life: 'tab' },
  place: { life: 'both' },
  tokens: { life: 'tab', each: true },
  client: { key: 'the-client', life: 'browser', each: true },
  fields: { life: 'check', most: 2 },
} as const
const open = (local = memory(), session = memory()) => ({ local, session, ...openStorage({ prefix: 'p', table: TABLE, local, session }) })
const secret = (name: string, text: string) => ({ name, text, isSecret: true })
const plain = (name: string, text: string) => ({ name, text, isSecret: false })

test('storage: each thing is where its life says, and only what outlives a tab is there in the next', () => {
  const { kept, local, session } = open()
  kept.theme.set('dark')
  kept.draft.set({ words: 'hi' })
  kept.place.set({ tab: 'tools' })
  assert.deepEqual(local.items, { 'p:theme': 'dark', 'p:place': '{"tab":"tools"}' })
  assert.deepEqual(session.items, { 'p:draft': '{"words":"hi"}', 'p:place': '{"tab":"tools"}' })
  const next = open(local).kept
  assert.deepEqual([next.theme.get(), next.draft.get(), next.place.get()], ['dark', null, { tab: 'tools' }])
})

test('storage: a tab goes by its own place, and change looks at each', () => {
  const first = open()
  first.kept.place.set({ tab: 'tools' })
  const second = open(first.local)
  second.kept.place.set({ tab: 'prompts' })
  assert.deepEqual(first.kept.place.get(), { tab: 'tools' })
  first.kept.place.change((place) => (place && place.tab === 'prompts' ? null : place))
  assert.deepEqual([first.local.items, first.kept.place.get()], [{}, { tab: 'tools' }])
})

test('storage: nothing is written that is there already, and null removes', () => {
  const { kept, local } = open()
  kept.theme.set('dark')
  kept.theme.set('dark')
  assert.deepEqual(local.written, ['p:theme'])
  kept.theme.set(null)
  kept.theme.remove()
  assert.deepEqual([local.items, local.written], [{}, ['p:theme', 'p:theme']])
})

test('storage: a value goes where its Secret check says, and is in one place at a time', () => {
  const { kept, local, session } = open()
  const at = () => [local.items['p:fields'] || '', session.items['p:fields'] || ''].map((text) => ['one', 'two'].filter((value) => text.includes(value)))
  kept.fields.keep('a', 'form', [secret('key', 'one'), plain('region', 'two')])
  assert.deepEqual(at(), [['two'], ['one']])
  assert.deepEqual(kept.fields.read('a', 'form'), { texts: { region: 'two', key: 'one' }, plain: ['region'] })
  assert.deepEqual(open(local).kept.fields.read('a', 'form'), { texts: { region: 'two' }, plain: ['region'] }, 'the next tab')
  kept.fields.keep('a', 'form', [plain('key', 'one'), secret('region', 'two')])
  assert.deepEqual(at(), [['one'], ['two']], 'both checks changed: both moved')
  kept.fields.keep('a', 'form', [secret('key', 'one'), secret('region', 'two')])
  assert.equal(local.items['p:fields'], undefined, 'nothing is left behind')
  kept.fields.keep('a', 'form', [])
  assert.equal(session.items['p:fields'], undefined)
})

test('storage: an empty value that is not marked is known not to be marked', () => {
  const { kept } = open()
  kept.fields.keep('a', 'form', [plain('region', '')])
  assert.deepEqual(kept.fields.read('a', 'form'), { texts: { region: '' }, plain: ['region'] })
})

test('storage: typing is written once it pauses, on a flush, or before it is read', async ({ mock }) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  const { kept, session, flush } = open()
  for (const text of ['h', 'he', 'hey']) kept.fields.keepSoon('a', 'form', [secret('q', text)])
  assert.deepEqual(session.written, [])
  mock.timers.tick(300)
  assert.deepEqual([session.written.length, kept.fields.read('a', 'form').texts], [1, { q: 'hey' }])
  kept.fields.keepSoon('a', 'form', [secret('q', 'left')])
  flush()
  assert.match(session.items['p:fields'], /left/)
  kept.fields.keepSoon('a', 'form', [secret('q', 'read')])
  assert.deepEqual(kept.fields.read('a', 'form').texts, { q: 'read' })
})

test('storage: of one owner the places written to last are kept', () => {
  const { kept } = open()
  for (const place of ['one', 'two', 'one', 'three']) kept.fields.keep('a', place, [secret('q', place + Math.random())])
  assert.deepEqual(
    ['one', 'two', 'three'].map((place) => Object.keys(kept.fields.read('a', place).texts).length),
    [1, 0, 1],
  )
})

test('storage: forgetting an owner takes all of it, what still waits and the stores joined too, and nothing of another', () => {
  const { kept, local, session, forget, join, flush } = open()
  const told: string[] = []
  join({ forget: (owner: string) => told.push(owner) })
  for (const owner of ['a', 'b']) {
    kept.tokens.set(owner, { access: owner })
    kept.client.set(owner, { id: owner })
    kept.fields.keep(owner, 'form', [secret('key', 'k'), plain('region', 'r')])
  }
  kept.theme.set('dark')
  kept.fields.keepSoon('a', 'form', [plain('region', 'late')])
  forget('a')
  flush()
  assert.deepEqual(told, ['a'])
  assert.deepEqual(Object.keys(local.items).sort(), ['p:fields', 'p:the-client:b', 'p:theme'])
  assert.deepEqual(Object.keys(session.items).sort(), ['p:fields', 'p:tokens:b'])
  assert.deepEqual([kept.fields.read('a', 'form').texts, kept.fields.read('b', 'form').texts], [{}, { region: 'r', key: 'k' }])
  kept.fields.only(['c'])
  assert.deepEqual([local.items['p:fields'], session.items['p:fields']], [undefined, undefined])
})

test('storage: owners() says whoever a thing is kept for, and nobody where the browser refuses', () => {
  const { kept, local } = open()
  assert.deepEqual(kept.client.owners(), [])
  for (const owner of ['https://a.example/mcp', 'b']) kept.client.set(owner, { id: owner })
  kept.tokens.set('c', { access: 'c' })
  kept.theme.set('dark')
  local.setItem('other:the-client:d', '{}')
  assert.deepEqual([kept.client.owners(), kept.tokens.owners()], [['https://a.example/mcp', 'b'], ['c']])
  kept.client.remove('b')
  assert.deepEqual(kept.client.owners(), ['https://a.example/mcp'])
  const refusing = {
    ...memory(),
    get length(): number {
      throw new Error('SecurityError')
    },
  }
  assert.deepEqual(openStorage({ prefix: 'p', table: TABLE, local: refusing, session: refusing }).kept.client.owners(), [])
  const { getItem, setItem, removeItem } = memory({ 'p:the-client:a': '{}' })
  const plainest = { getItem, setItem, removeItem }
  assert.deepEqual(openStorage({ prefix: 'p', table: TABLE, local: plainest, session: plainest }).kept.client.owners(), [], 'a stand-in with no list')
})

test('storage: a name that an object has of its own is a name like any other', () => {
  const { kept } = open()
  for (const name of ['constructor', '__proto__', 'toString']) {
    assert.deepEqual(kept.fields.read(name, name), { texts: {}, plain: [] })
    kept.fields.keep(name, name, [plain('constructor', 'x')])
    assert.deepEqual(kept.fields.read(name, name).texts, { constructor: 'x' }, name)
  }
})

test('storage: writing the same again says it is kept, and a value stays in the one place', () => {
  const { kept, local, session } = open()
  assert.deepEqual([kept.theme.set('dark'), kept.theme.set('dark')], [true, true])
  for (let turn = 0; turn < 2; turn++) kept.fields.keep('a', 'form', [plain('region', 'r')])
  assert.deepEqual([local.written, session.written], [['p:theme', 'p:fields'], []])
})

test('storage: what waits is not written over a newer value, and waits on while the typing goes on', ({ mock }) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  const { kept, local } = open()
  kept.fields.keepSoon('a', 'form', [plain('region', 'old')])
  kept.fields.keep('a', 'form', [plain('region', 'new')])
  mock.timers.tick(1000)
  assert.equal(kept.fields.read('a', 'form').texts.region, 'new')
  for (const text of ['s', 'se', 'seo']) {
    kept.fields.keepSoon('a', 'form', [plain('region', text)])
    mock.timers.tick(200)
  }
  assert.match(local.items['p:fields'], /"new"/)
  mock.timers.tick(200)
  assert.match(local.items['p:fields'], /"seo"/)
})

test('storage: a value another tab took the mark off is the one it is there, not the one that is Secret here', () => {
  const first = open()
  const second = open(first.local)
  second.kept.fields.keep('a', 'form', [secret('key', 'mine')])
  first.kept.fields.keep('a', 'form', [plain('key', 'ours')])
  assert.deepEqual(second.kept.fields.read('a', 'form'), { texts: { key: 'ours' }, plain: ['key'] })
})

test('storage: with no room for a new value, the one it takes the place of does not come back', () => {
  const local = memory()
  const { kept, session } = open({
    ...local,
    setItem(key: string, value: string) {
      if (value.length > 40) throw new Error('QuotaExceededError')
      local.setItem(key, value)
    },
  })
  const long = 'l'.repeat(40)
  kept.fields.keep('a', 'form', [plain('city', 'old')])
  kept.fields.keep('a', 'form', [plain('city', long)])
  assert.deepEqual([kept.fields.read('a', 'form').texts, local.items, Object.keys(session.items)], [{ city: long }, {}, ['p:fields']])
})

test('storage: broken or odd content reads as nothing', () => {
  for (const text of ['{broken', '[]', '1', 'null', '{"a":1}', '{"a":{"form":[1]}}', '{"a":{"form":{"q":5}}}']) {
    const { kept } = open(memory({ 'p:fields': text, 'p:the-client:a': '{broken' }), memory({ 'p:fields': text }))
    assert.deepEqual([kept.fields.read('a', 'form'), kept.client.get('a')], [{ texts: {}, plain: [] }, null], text)
    kept.fields.keep('a', 'form', [plain('q', 'x')])
    assert.deepEqual(kept.fields.read('a', 'form').texts, { q: 'x' }, text)
  }
})

test('storage: a browser that refuses is no error, and set says that nothing is kept', () => {
  const refuses = () => {
    throw new Error('blocked')
  }
  const blocked = { getItem: refuses, setItem: refuses, removeItem: refuses }
  const { kept, forget } = openStorage({ prefix: 'p', table: TABLE, local: blocked, session: blocked })
  assert.deepEqual([kept.theme.set('dark'), kept.theme.get(), kept.tokens.get('a')], [false, null, null])
  kept.fields.keep('a', 'form', [plain('q', 'x')])
  forget('a')
  assert.deepEqual(kept.fields.read('a', 'form').texts, {})
  const inMemory = storageOr(refuses)
  inMemory.setItem('one', '1')
  assert.deepEqual([inMemory.getItem('one'), inMemory.length, inMemory.key(0), inMemory.key(1)], ['1', 1, 'one', null])
  inMemory.setItem('two', '2')
  inMemory.removeItem('one')
  assert.deepEqual([inMemory.getItem('one'), inMemory.length], [null, 1])
  inMemory.clear()
  assert.equal(inMemory.length, 0)
})

test("storage: with none given they are the browser's own, or memory where there are none", () => {
  const before = ['localStorage', 'sessionStorage'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const)
  const [local, session] = [storageOr(() => null), storageOr(() => null)]
  try {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: local })
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: session })
    const { kept } = openStorage({ prefix: 'p', table: TABLE })
    kept.theme.set('dark')
    kept.draft.set(1)
    assert.deepEqual([local.getItem('p:theme'), session.getItem('p:draft')], ['dark', '1'])
  } finally {
    for (const [name, descriptor] of before) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else delete (globalThis as Record<string, unknown>)[name]
    }
  }
})

test('storage: one of an owner is changed, and removed, by itself', () => {
  const { kept, session } = open()
  kept.tokens.change('a', (value) => ({ access: 'x', had: value }))
  kept.tokens.change('b', () => ({ access: 'y' }))
  assert.deepEqual(kept.tokens.get('a'), { access: 'x', had: null })
  kept.tokens.remove('a')
  assert.deepEqual(Object.keys(session.items), ['p:tokens:b'])
})

test('storage: what another tab changed is told by its name, and only what outlives a tab', () => {
  const page = new EventTarget()
  const before = [globalThis.addEventListener, globalThis.removeEventListener]
  Object.assign(globalThis, { addEventListener: page.addEventListener.bind(page), removeEventListener: page.removeEventListener.bind(page) })
  try {
    const { local, session, watch } = open()
    const told: string[] = []
    const changed = (key: string | null, storageArea: unknown = local) => page.dispatchEvent(Object.assign(new Event('storage'), { key, storageArea }))
    const stop = watch((name) => told.push(name))
    for (const key of ['p:theme', 'p:the-client:a', 'p:the-client', 'p:fields', 'p:draft', 'p:tokens:a', 'p:themes', 'q:theme']) changed(key)
    assert.deepEqual(told.splice(0), ['theme', 'client', 'client', 'fields'])
    changed('p:theme', session)
    assert.deepEqual(told, [], 'of another storage')
    changed(null)
    assert.deepEqual(told.splice(0), ['theme', 'place', 'client', 'fields'], 'all of it was cleared')
    stop()
    changed('p:theme')
    assert.deepEqual(told, [])
  } finally {
    Object.assign(globalThis, { addEventListener: before[0], removeEventListener: before[1] })
  }
})

test('storage: a life the table misspells is said at once', () => {
  assert.throws(() => openStorage({ prefix: 'p', table: { one: { life: 'forever' as 'tab' } }, local: memory(), session: memory() }), /No life forever for one/)
})

test('storage: the module stands alone, and a value there is no room for stays at least until the tab closes', () => {
  assert.doesNotMatch(readFileSync(new URL('../src/storage.js', import.meta.url), 'utf8'), /^\s*(import|export .* from)\b/m)
  const full = Object.assign(memory(), {
    setItem() {
      throw new Error('QuotaExceededError')
    },
  })
  const { kept, session } = open(full)
  kept.fields.keep('a', 'form', [plain('region', 'r'), secret('key', 'k')])
  assert.deepEqual([kept.fields.read('a', 'form').texts, Object.keys(session.items)], [{ region: 'r', key: 'k' }, ['p:fields']])
})

test('the inspector keeps nothing past this module, and its document names every key where it is', () => {
  const src = new URL('../src/', import.meta.url)
  const direct = readdirSync(src)
    .filter((file) => file.endsWith('.js') && file !== 'storage.js')
    .filter((file) =>
      /\b(getItem|setItem|removeItem)\(|\b(local|session)Storage\b(?!`)/.test(readFileSync(new URL(file, src), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')),
    )
  assert.deepEqual(direct, [])

  const rows = readFileSync(new URL('../docs/storage.md', import.meta.url), 'utf8')
    .split('## Keys')[1]
    .split('\n')
    .filter((line) => line.startsWith('| `'))
  const told = new Map<string, string>()
  for (const row of rows) {
    const [, names, place] = row.split('|')
    for (const [, name] of names.matchAll(/`mcpi:([\w:-]+?)(?::<address>)?`/g)) told.set(name, place.trim())
  }
  const PLACE = { browser: 'localStorage', tab: 'sessionStorage', both: 'both', check: 'both' }
  const table = [...Object.entries(KEPT), ...Object.entries(KEPT_BY_POPUPS)] as [string, { key?: string; life: keyof typeof PLACE }][]
  assert.deepEqual([...told].sort(), table.map(([name, { key = name, life }]) => [key, PLACE[life]]).sort())
})

test('removing a server takes everything the table keeps for one', () => {
  const [local, session] = [memory(), memory()]
  const { kept, forget } = openKept({ prefix: 'p', local, session })
  const address = 'https://a.example/mcp'
  for (const [name, entry] of Object.entries(KEPT) as [keyof typeof KEPT, { life: string; each?: boolean }][])
    if (entry.each) (kept[name] as unknown as { set(owner: string, value: object): void }).set(address, { some: 'thing' })
  kept.headers.keep(address, '', [secret('X-Key', 'k'), plain('X-Region', 'r')])
  kept.inputs.keep(address, 'find', [secret('q', 'k'), plain('city', 'r')])
  assert.ok(Object.keys(local.items).length > 5)
  forget(address)
  assert.deepEqual([local.items, session.items], [{}, {}])
})

/* What an earlier version wrote is found under these names: a changed one would lose it without a word. */
test('the names in the browser are the ones they have always been', () => {
  const [local, session] = [memory(), memory()]
  const { kept } = openKept({ prefix: 'p', local, session })
  for (const [name, { each, text }] of Object.entries(KEPT) as [keyof typeof KEPT, { each?: boolean; text?: boolean }][]) {
    const slot = kept[name] as unknown as { set(...args: unknown[]): void; keep(...args: unknown[]): void }
    if (slot.keep) slot.keep('a', '', [plain('X', 'x')])
    else if (each) slot.set('a', 1)
    else slot.set(text ? 'on' : 1)
  }
  const both = { 'p:last': '1' }
  const checked = '{"a":{"":{"X":"x"}}}'
  const perServer = ['client', 'other-clients', 'client-issuer', 'verifier', 'discovery', 'state', 'trip'].map((key) => ['p:' + key + ':a', '1'])
  const choices = ['connect-on-select', 'badge-size', 'badge-code'].map((key) => ['p:' + key, 'on'])
  assert.deepEqual(local.items, {
    ...both,
    ...Object.fromEntries([...perServer, ...choices]),
    'p:v1': '1',
    'p:v2': '1',
    'p:timeouts': '1',
    'p:oauth': '1',
    'p:headers': checked,
    'p:inputs': checked,
  })
  const ofTab = ['opened', 'header-tokens', 'client-secrets', 'calls', 'handoff', 'tool', 'tokens:a', 'registered-secrets:a'].map((key) => ['p:' + key, '1'])
  assert.deepEqual(session.items, { ...both, ...Object.fromEntries(ofTab) })
})

/*
 * The lists of servers as they are kept (src/server-lists.js): what two tabs make of them together, and the odd ends of reading and
 * writing them. What a page's loadStore and saveStore do is in lib.test.ts, and the real tabs are in browser-tabs.test.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openKept } from '../src/kept.js'
import { caughtUp, fromList, loadStore, readLists, saveStore, writeLists } from '../src/server-lists.js'
import { storageOr } from '../src/storage.js'

type Server = Record<string, any>
const memory = () => storageOr(() => null)
const at = (name: string) => 'https://' + name + '.example/mcp'
const server = (name: string, fields: Server = {}): Server => ({ url: at(name), name, ...fields })
/* A tab: its own servers, and the browser's storage they are kept in. */
const tab = (local: Storage, session = memory()) => {
  const { kept } = openKept({ prefix: 'p', local, session })
  const page = {
    session,
    servers: [] as Server[],
    read() {
      const { mine, recent } = readLists(kept) as { mine: Server[]; recent: Server[] }
      page.servers = [...mine.map(fromList('mine')), ...recent.map(fromList('recent'))]
    },
    save: () => writeLists(kept, Object.fromEntries(['mine', 'recent', 'opened'].map((kind) => [kind, page.servers.filter((one) => one.kind === kind)]))),
    catchUp(openOne: Server | null = null) {
      const { gone, servers } = caughtUp(page.servers, readLists(kept), openOne) as { gone: Server[]; servers: Server[] }
      page.servers = servers
      return gone.map(({ name }) => name)
    },
    names: () => page.servers.map(({ name, kind }) => name + ' ' + kind),
    find: (name: string) => page.servers.find((one) => one.name === name)!,
  }
  page.read()
  return page
}
const twoTabs = (servers: Server[]) => {
  const local = memory()
  const first = tab(local)
  first.servers = servers
  first.save()
  return { local, first, second: tab(local) }
}

test('one removed there goes here, one added there comes in, and neither save undoes the other', () => {
  const { local, first, second } = twoTabs([fromList('mine')(server('a')), fromList('recent')(server('b'))])
  first.servers = [fromList('recent')(server('c')), first.servers[1]]
  first.save()
  assert.deepEqual([second.catchUp(), second.names()], [['a'], ['c recent', 'b recent']])
  second.save()
  assert.deepEqual(tab(local).names(), ['c recent', 'b recent'])
})

test('the open one that was removed there stays for this tab only, and comes back into the list when it is added there again', () => {
  const { local, first, second } = twoTabs([fromList('recent')(server('a'))])
  first.servers = []
  first.save()
  assert.deepEqual([second.catchUp(second.find('a')), second.names()], [[], ['a opened']])
  second.save()
  assert.deepEqual(tab(local).names(), [])
  assert.deepEqual([second.catchUp(), second.names()], [[], ['a opened']], 'one that has not connected is in no list to be missing from')
  first.servers = [fromList('mine')(server('a'))]
  first.save()
  second.catchUp()
  assert.deepEqual(second.names(), ['a mine'])
})

test('one held here that connected there is listed here too, and waits for no press any more', () => {
  const { local, first, second } = twoTabs([])
  second.servers = [Object.assign(fromList('opened')(server('a')), { held: true })]
  first.servers = [fromList('recent')(server('a'))]
  first.save()
  assert.deepEqual([second.catchUp(), second.names(), second.find('a').held], [[], ['a recent'], undefined])
  second.save()
  assert.equal(JSON.stringify(local.getItem('p:v2')).includes('held'), false)
  /* One that waits for its press there waits here as well. */
  first.servers = [Object.assign(fromList('recent')(server('a')), { held: true })]
  first.save()
  second.catchUp()
  assert.equal(second.find('a').held, true)
})

test('a server the site lists is let be, and the object the page holds of a server is still the one', () => {
  const { second } = twoTabs([fromList('recent')(server('a'))])
  const pinned = { key: 'site', url: at('site'), name: 'site', custom: false }
  second.servers.unshift(pinned)
  const held = second.find('a')
  assert.deepEqual(second.catchUp(), [])
  assert.deepEqual([second.servers[0] === pinned, second.find('a') === held], [true, true])
})

test('which headers there are and which are Secret is as the other tab set it, and a secret value stays with its tab', () => {
  const headers = { 'X-Key': 'secret', 'X-Region': 'seoul', 'X-Old': 'old' }
  const { local, first, second } = twoTabs([fromList('recent')(server('a', { headers, plainHeaders: ['X-Key', 'X-Region', 'X-Old'] }))])
  assert.deepEqual(second.find('a').headers, headers)
  /* There: the key is marked Secret, one header is taken away and one is new. */
  Object.assign(first.find('a'), {
    headers: { 'X-Key': 'secret', 'X-Region': 'seoul', 'X-New': 'new' },
    authHeaders: ['X-Key', 'X-Region', 'X-New'],
    plainHeaders: ['X-Region', 'X-New'],
  })
  first.save()
  second.catchUp()
  assert.deepEqual(
    [second.find('a').headers, second.find('a').plainHeaders],
    [{ 'X-Key': 'secret', 'X-Region': 'seoul', 'X-New': 'new' }, ['X-Region', 'X-New']],
  )
  second.save()
  assert.doesNotMatch(local.getItem('p:headers')!, /secret/)
  assert.match(second.session.getItem('p:headers')!, /secret/)
  /* All of them gone, and one that has a value there that is only that tab's. */
  Object.assign(first.find('a'), { headers: { 'X-Own': 'own' }, authHeaders: ['X-Own'], plainHeaders: [] })
  first.save()
  second.catchUp()
  assert.deepEqual([second.find('a').headers, second.find('a').authHeaders], [null, ['X-Own']])
})

test('a server that had no headers here gets those that were given it there, and one that has none there loses them', () => {
  const { first, second } = twoTabs([
    fromList('recent')(server('a')),
    fromList('recent')(server('b', { headers: { 'X-Region': 'seoul' }, plainHeaders: ['X-Region'] })),
  ])
  Object.assign(first.find('a'), { headers: { 'X-Region': 'busan' }, authHeaders: ['X-Region'], plainHeaders: ['X-Region'] })
  Object.assign(first.find('b'), { headers: null, authHeaders: [], authHeader: '', plainHeaders: [] })
  first.save()
  second.find('a').headers = null
  second.catchUp()
  assert.deepEqual([second.find('a').headers, second.find('b').headers], [{ 'X-Region': 'busan' }, null])
  /* No value on either side: the name alone. */
  Object.assign(first.find('a'), { headers: null, plainHeaders: [] })
  first.save()
  second.find('a').headers = null
  second.catchUp()
  assert.deepEqual([second.find('a').headers, second.find('a').authHeaders], [null, ['X-Region']])
})

test('a value that is Secret here is not written to localStorage because the other tab took the mark off its own', () => {
  const local = memory()
  const [first, second] = [tab(local), tab(local)]
  const own = (headers: object) => fromList('recent')(server('a', { headers, authHeaders: ['X-Key'], plainHeaders: [] }))
  second.servers = [own({ 'X-Key': 'secret here' })]
  second.save()
  for (const text of ['shared', '']) {
    first.servers = [{ ...own({ 'X-Key': text }), plainHeaders: ['X-Key'] }]
    first.save()
    second.catchUp()
    assert.equal((second.find('a').headers || {})['X-Key'] || '', text)
    second.save()
    assert.doesNotMatch(JSON.stringify([local.getItem('p:headers'), local.getItem('p:v2')]), /secret here/, JSON.stringify(text))
  }
})

test('what else was set there is not undone here: another value, the time limits and the client made beforehand', () => {
  const { local, first, second } = twoTabs([
    fromList('recent')(
      server('a', { headers: { 'X-Region': 'seoul' }, plainHeaders: ['X-Region'], timeouts: { total: 5000 }, oauthClient: { id: 'one', secret: true } }),
    ),
  ])
  second.find('a').clientSecret = 'secret of one'
  first.find('a').headers = { 'X-Region': 'busan' }
  first.save()
  second.catchUp()
  assert.deepEqual([second.find('a').headers, second.find('a').clientSecret], [{ 'X-Region': 'busan' }, 'secret of one'])
  Object.assign(first.find('a'), { timeouts: { total: 9000 }, oauthClient: { id: 'two', secret: true } })
  first.save()
  second.catchUp()
  assert.deepEqual([second.find('a').timeouts, second.find('a').oauthClient.id, second.find('a').clientSecret], [{ total: 9000 }, 'two', ''])
  second.save()
  const next = tab(local).find('a')
  assert.deepEqual([next.headers, next.timeouts, next.oauthClient.id], [{ 'X-Region': 'busan' }, { total: 9000 }, 'two'])
  first.find('a').timeouts = null
  first.save()
  second.catchUp()
  assert.equal(second.find('a').timeouts, undefined)
})

test('what is kept of a server is read back as it was, and what is no name, no secret or past the ten is not', () => {
  const [local, session] = [memory(), memory()]
  const { kept } = openKept({ prefix: 'p', local, session })
  const needs = [{ name: 'X-Key', example: 'Bearer {key}', note: 'from the site', required: true }]
  writeLists(kept, { mine: [server('a', { needs, authHeader: 'X-Old' })], recent: [server('b', { clientSecret: 'no client' })], opened: [] })
  const [first] = (readLists(kept) as { mine: Server[] }).mine
  assert.deepEqual([first.needs, first.authHeader, session.getItem('p:client-secrets')], [needs, 'X-Old', null])
  kept.servers.set({
    mine: [server('a', { authHeaders: [5, 'X Key', 'X-Key'], oauthClient: { id: 'one' } }), server('b')],
    recent: Array.from({ length: 12 }, (_, turn) => server('r' + turn)),
  })
  for (const [secrets, secret] of [
    [{ [at('a')]: 5, [at('b')]: 'k' }, undefined],
    [{ [at('a')]: 'k' }, 'k'],
  ]) {
    kept.clientSecrets.set(secrets)
    const { mine, recent } = readLists(kept) as { mine: Server[]; recent: Server[] }
    assert.deepEqual([mine[0].authHeaders, mine[0].clientSecret, mine[1].clientSecret, recent.length], [['X-Key'], secret, undefined, 10])
  }
})

test('a need the registry gave with no example, note or name, and lists that are not there', () => {
  const [local, session] = [memory(), memory()]
  saveStore(local, { mine: [server('a', { needs: [{ name: 'X-Key' }, {}, null], headers: { 'X-Key': 'k' }, plainHeaders: null })] } as never, 'p', session)
  const [kept] = loadStore(local, 'p', session).mine as Server[]
  assert.deepEqual([kept.needs, kept.headers], [[{ name: 'X-Key', example: '', note: '', required: false }], { 'X-Key': 'k' }])
  saveStore(local, { recent: [server('b')], opened: [server('c')] } as never, 'p', session)
  const lists = loadStore(local, 'p', session) as Record<string, Server[]>
  assert.deepEqual([lists.mine, lists.recent[0].url, lists.opened[0].url, session.getItem('p:headers')], [[], at('b'), at('c'), null])
  saveStore(local, {} as never, 'p', session)
  assert.deepEqual(loadStore(local, 'p', session), { mine: [], recent: [] })
})

test('header values where 0.1.4 kept them are taken over by the tab as Secret, and the old place is emptied', () => {
  const [local, session] = [memory(), memory()]
  const { kept } = openKept({ prefix: 'p', local, session })
  const lists = { mine: [server('a', { authHeaders: ['X-Key'] }), server('b')], recent: [] }
  local.setItem('p:v1', JSON.stringify([server('older')]))
  local.setItem('p:v2', JSON.stringify(lists))
  session.setItem('p:header-tokens', JSON.stringify({ [at('a')]: { 'X-Key': 'k', odd: 5 }, [at('b')]: null, [at('gone')]: { 'X-Key': 'left' } }))
  const read = readLists(kept) as { mine: Server[]; recent: Server[]; moved?: boolean }
  assert.deepEqual([read.mine.map(({ headers }) => headers), read.moved], [[{ 'X-Key': 'k' }, null], true])
  writeLists(kept, read as never)
  assert.deepEqual([session.getItem('p:header-tokens'), local.getItem('p:v1'), local.getItem('p:headers')], [null, null, null])
  const next = readLists(kept) as { mine: Server[]; moved?: boolean }
  assert.deepEqual([next.mine[0].headers, next.mine[0].plainHeaders, next.moved], [{ 'X-Key': 'k' }, undefined, undefined])
})

test('with no room for the lists the old ones stay', () => {
  const local = memory()
  const full = {
    ...local,
    getItem: (key: string) => local.getItem(key),
    removeItem: (key: string) => local.removeItem(key),
    setItem() {
      throw new Error('QuotaExceededError')
    },
  }
  local.setItem('p:v1', JSON.stringify([server('older')]))
  const { kept } = openKept({ prefix: 'p', local: full as unknown as Storage, session: memory() })
  writeLists(kept, readLists(kept) as never)
  assert.deepEqual(
    (readLists(kept) as { mine: Server[] }).mine.map(({ name }) => name),
    ['older'],
  )
})

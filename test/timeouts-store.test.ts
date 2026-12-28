/*
 * Where the time limits a person changed are kept: for a server a site lists in src/timeouts-store.js, for one of the person's own with
 * the server (src/lib.js). On the page: browser-connection.test.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openKept } from '../src/kept.js'
import { loadStore, pinnedServers, saveStore, storeKeys } from '../src/lib.js'
import { linkOf } from '../src/share.js'
import { pinnedTimeouts } from '../src/timeouts-store.js'

const memory = (items: Record<string, string> = {}) => ({
  items,
  getItem: (key: string) => (Object.hasOwn(items, key) ? items[key] : null),
  setItem: (key: string, value: string) => void (items[key] = String(value)),
  removeItem: (key: string) => void delete items[key],
})
type Server = { key: string; url: string; timeouts?: object | null }
const page = (local = memory()) => ({ local, store: pinnedTimeouts(openKept({ prefix: 'p', local, session: memory() }).kept.timeouts) })
const pinned = (key: string, timeouts?: object): Server => ({ key, url: 'https://' + key + '.example/mcp', ...(timeouts ? { timeouts } : {}) })
/* As a server is named in the browser. */
const DOCS = 'docs https://docs.example/mcp'

test('pinned time limits: what was changed is put on the server again, and on no other one', () => {
  const { local, store } = page()
  const server = store.put(pinned('docs')) as Server
  assert.equal(server.timeouts, undefined, 'nothing kept, nothing changed')
  server.timeouts = { total: 5000 }
  store.keep(server)
  assert.deepEqual(local.items, { 'p:timeouts': JSON.stringify([[DOCS, { total: 5000 }]]) })
  assert.deepEqual((page(local).store.put(pinned('docs')) as Server).timeouts, { total: 5000 })
  assert.equal((page(local).store.put(pinned('other')) as Server).timeouts, undefined)
})

test('pinned time limits: another server under the same key has its own', () => {
  const { local, store } = page()
  const server = store.put({ key: 'main', url: 'https://one.example/mcp' }) as Server
  server.timeouts = { total: 5000 }
  store.keep(server)
  const put = (url: string) => (page(local).store.put({ key: 'main', url }) as Server).timeouts
  assert.equal(put('https://two.example/mcp'), undefined)
  assert.equal(put('https://one.example/other'), undefined)
  assert.deepEqual(put('https://ONE.example:443/mcp'), { total: 5000 }, 'the same address, written another way')
  const other = page(local).store
  const second = other.put({ key: 'main', url: 'https://two.example/mcp' }) as Server
  second.timeouts = { connect: 7000 }
  other.keep(second)
  assert.deepEqual([put('https://one.example/mcp'), put('https://two.example/mcp')], [{ total: 5000 }, { connect: 7000 }])
})

test('pinned time limits: they stand in place of the ones the site gave, which are what the defaults go back to', () => {
  const site = { request: 180000 }
  const { local, store } = page()
  const server = store.put(pinned('docs', site)) as Server
  assert.deepEqual([server.timeouts, store.usual(server)], [site, site])
  /* The usual ones in place of the site's are a change too, and hold after a reload. */
  server.timeouts = null
  store.keep(server)
  const second = page(local).store
  const emptied = second.put(pinned('docs', site)) as Server
  assert.equal(emptied.timeouts, null)
  assert.deepEqual(second.usual(emptied), site)
  emptied.timeouts = second.usual(emptied)
  second.keep(emptied)
  assert.deepEqual(local.items, {}, 'as the site has it, nothing is kept')
  assert.equal(second.usual(pinned('mine', site)), null, 'a server of the person has none')
})

test('pinned time limits: 40 servers at most, the oldest goes first, and one changed again is the newest', () => {
  const { local, store } = page()
  const keep = (key: string) => store.keep(pinned(key, { total: 5000 }))
  for (let i = 0; i < 40; i++) keep('server' + i)
  keep('server0')
  keep('one-more')
  const names = JSON.parse(local.items['p:timeouts']).map(([id]: [string]) => id.split(' ')[0])
  assert.equal(names.length, 40)
  assert.deepEqual([names.includes('server0'), names.includes('server1'), names.includes('server2'), names.at(-1)], [true, false, true, 'one-more'])
})

test('pinned time limits: broken records count as none, and blocked storage changes nothing but what is kept', () => {
  for (const broken of ['{broken', '7', 'null', `{"${DOCS}":{}}`, `["${DOCS}"]`, `[["${DOCS}"]]`, `[["${DOCS}","long"]]`])
    assert.deepEqual((page(memory({ 'p:timeouts': broken })).store.put(pinned('docs', { total: 5000 })) as Server).timeouts, { total: 5000 }, broken)
  const partly = memory({ 'p:timeouts': `[["${DOCS}",{"connect":0,"request":"x","total":7000,"protocol":"legacy"}]]` })
  assert.deepEqual((page(partly).store.put(pinned('docs')) as Server).timeouts, { total: 7000 })
  const refuses = () => {
    throw new Error('blocked')
  }
  const store = pinnedTimeouts(openKept({ prefix: 'p', local: { getItem: refuses, setItem: refuses, removeItem: refuses }, session: memory() }).kept.timeouts)
  const server = store.put(pinned('docs')) as Server
  server.timeouts = { total: 5000 }
  store.keep(server)
  assert.deepEqual(server.timeouts, { total: 5000 })
})

type Stored = { url: string; timeouts?: object }

test('time limits of a server of the person are kept with it, those that can be used', () => {
  const local = memory()
  const mine = [{ url: 'https://a.example/mcp', name: 'A', timeouts: { connect: 60000, total: 5000, other: 1 } }]
  const recent = [
    { url: 'https://b.example/mcp', name: 'B', timeouts: { request: 'x' } },
    { url: 'https://c.example/mcp', name: 'C' },
  ]
  saveStore(local, { mine, recent }, 'p', memory())
  const back = loadStore(local, 'p', memory()) as { mine: Stored[]; recent: Stored[]; moved?: boolean }
  assert.deepEqual(back.mine[0].timeouts, { total: 5000 })
  for (const server of back.recent) assert.equal('timeouts' in server, false, server.url)
  assert.equal(back.moved, undefined)
  const load = (timeouts: unknown) => {
    const stored = memory({ [storeKeys('p').v2]: JSON.stringify({ mine: [{ url: 'https://a.example/mcp', name: 'A', timeouts }], recent: [] }) })
    return (loadStore(stored, 'p', memory()).mine as Stored[])[0].timeouts
  }
  for (const broken of ['x', 7, [], [1], { connect: 0 }, null]) assert.equal(load(broken), undefined, JSON.stringify(broken))
  assert.deepEqual(load({ connect: 'x', total: 5 }), { total: 5 })
})

test('time limits are in no link, and a file of the site may have them', () => {
  const server = { key: 'https://a.example/mcp', custom: true, kind: 'mine', url: 'https://a.example/mcp', name: 'A', headers: { 'X-Key': 'v' } }
  assert.equal(linkOf({ ...server, timeouts: { total: 5000 } }), linkOf(server))
  assert.match(linkOf(server), /a\.example/)
  assert.deepEqual(pinnedServers([{ url: server.url, timeouts: { request: 180000 } }])[0].timeouts, { request: 180000 })
})

test('pinned time limits: a server whose address is no address is told apart by it all the same', () => {
  const { local, store } = page()
  const server = store.put({ key: 'odd', url: 'not an address' }) as Server
  server.timeouts = { total: 5000 }
  store.keep(server)
  assert.deepEqual(local.items, { 'p:timeouts': JSON.stringify([['odd not an address', { total: 5000 }]]) })
})

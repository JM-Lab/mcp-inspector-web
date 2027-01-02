/*
 * Logic with no UI (src/lib.js), and the storage rules of OAuth sign-in (src/oauth.js).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { openKept } from '../src/kept.js'
import * as lib from '../src/lib.js'
import BUILT_IN_FEATURED from '../src/featured-list.js'
import { oauthStore, PENDING_MAX_MS } from '../src/oauth.js'
import { CLIENT_INFO } from '../src/conn.js'
import { STRINGS } from '../src/strings.js'
import { isPrivateFromPublic } from '../src/address.js'
import { blankOf, headerExample, withBlanks, withoutExample, withoutRepeat } from '../src/header-value.js'
import { pretty, progressText, webAddress, structuredShown } from '../src/output.js'
import { STRINGS as ADD_TO_AI_STRINGS } from '../src/add-to-ai-strings.js'
import { STRINGS as DEBUG_STRINGS } from '../src/debug-strings.js'
import { CARD_STRINGS } from '../src/qr-card.js'

test('cleanUrl: accepts and normalizes http(s) only', () => {
  assert.equal(lib.cleanUrl('  https://example.com/mcp '), 'https://example.com/mcp')
  assert.equal(lib.cleanUrl('http://localhost:4396/mcp'), 'http://localhost:4396/mcp')
  assert.equal(lib.cleanUrl('example.com/mcp'), null)
  assert.equal(lib.cleanUrl('javascript:alert(1)'), null)
  assert.equal(lib.cleanUrl(''), null)
})

test('pickRemote: streamable-http, https and no template variables only', () => {
  const server = {
    remotes: [
      { type: 'sse', url: 'https://a.example/sse' },
      { type: 'streamable-http', url: 'http://a.example/mcp' },
      { type: 'streamable-http', url: 'https://{tenant}.example/mcp' },
      { type: 'streamable-http', url: 'https://a.example/mcp' },
    ],
  }
  assert.equal(lib.pickRemote(server).url, 'https://a.example/mcp')
  assert.equal(lib.pickRemote({ remotes: [{ type: 'sse', url: 'https://a.example/sse' }] }), null)
  assert.equal(lib.pickRemote({}), null)
  assert.equal(lib.pickRemote(null), null)
})

test('registryCard: of several addresses the one the page lists is taken, with no key when it is open, and only one the registry names', () => {
  const login = 'https://two.example/mcp?login'
  const plain = 'https://two.example/mcp'
  const entry = {
    name: 'io.test/two',
    remotes: [
      { type: 'streamable-http', url: login },
      { type: 'streamable-http', url: plain, headers: [{ name: 'Authorization', isSecret: true }] },
    ],
  }
  const card = (listed?: { url: string; open?: boolean } | null) => lib.registryCard(entry, { listed })
  assert.equal(card().url, login)
  assert.equal(card(null).url, login)
  assert.deepEqual([card({ url: plain }).url, card({ url: plain }).hint], [plain, 'Authorization'])
  assert.deepEqual([card({ url: plain, open: true }).url, card({ url: plain, open: true }).needs], [plain, []])
  assert.equal(card({ url: 'https://elsewhere.example/mcp', open: true }).url, login, 'an address the registry does not name is not taken')
})

test('registryCard: carries name, description, required header, icon, needs and repo, and drops an http repository', () => {
  const card = lib.registryCard({
    name: 'com.example/mcp',
    title: 'Example',
    description: 'desc',
    websiteUrl: 'https://example.com',
    icons: [{ src: 'http://insecure/x.png' }, { src: 'https://example.com/icon.png' }],
    remotes: [
      {
        type: 'streamable-http',
        url: 'https://mcp.example.com/mcp',
        headers: [{ name: 'X-Opt' }, { name: 'X-Key', isSecret: true, value: 'Bearer ${API_KEY}', description: 'Get a key at https://example.com/keys' }],
      },
    ],
    repository: { url: 'https://github.com/example/mcp', source: 'github' },
  })
  assert.deepEqual(card, {
    id: 'com.example/mcp',
    name: 'Example',
    desc: 'desc',
    url: 'https://mcp.example.com/mcp',
    hint: 'X-Key',
    hintValue: 'Bearer <API_KEY>',
    needs: [{ name: 'X-Key', example: 'Bearer <API_KEY>', note: 'Get a key at https://example.com/keys', required: false }],
    icon: 'https://example.com/icon.png',
    web: 'https://example.com',
    repo: 'https://github.com/example/mcp',
  })
  const required = lib.registryCard({
    name: 'r',
    remotes: [{ type: 'streamable-http', url: 'https://r.example/mcp', headers: [{ name: 'X-Key', isRequired: true }] }],
  })
  assert.deepEqual([required.hint, required.needs, required.repo], ['X-Key', [{ name: 'X-Key', example: '', note: '', required: true }], ''])
  const httpRepo = lib.registryCard({
    name: 'h',
    repository: { url: 'http://git.example/h' },
    remotes: [{ type: 'streamable-http', url: 'https://h.example/mcp' }],
  })
  assert.equal(httpRepo.repo, '', 'an http repository is not kept')
  assert.equal(lib.registryCard({ name: 'x', remotes: [] }), null)
  assert.equal(lib.registryCard({ name: 'n', remotes: [{ type: 'streamable-http', url: 'https://a.example/mcp' }] }).name, 'n')
  const local = { name: 'l', remotes: [{ type: 'streamable-http', url: 'http://localhost:3000/mcp' }] }
  assert.equal(lib.registryCard(local), null, 'http only when asked (a page on http)')
  assert.equal(lib.registryCard(local, { http: true }).url, 'http://localhost:3000/mcp')
})

test('isActive: deprecated and deleted registry entries are left out of every list', () => {
  const meta = (status) => ({ _meta: { 'io.modelcontextprotocol.registry/official': { status } } })
  assert.equal(lib.isActive(meta('active')), true)
  assert.equal(lib.isActive(meta('deprecated')), false)
  assert.equal(lib.isActive(meta('deleted')), false)
  assert.equal(lib.isActive({ server: {} }), true, 'no status is taken as active')
  const entry = (name, status) => ({ server: { name, remotes: [{ type: 'streamable-http', url: 'https://' + name + '.example/mcp' }] }, ...meta(status) })
  assert.deepEqual(
    lib.registryCards([entry('a', 'active'), entry('b', 'deprecated'), entry('c', 'deleted'), entry('d', 'active')]).map((card) => card.id),
    ['a', 'd'],
  )
})

test('registryCard: every header it needs, in order and once, with what the registry says of each', () => {
  const card = lib.registryCard({
    name: 'io.x/two',
    remotes: [
      {
        type: 'streamable-http',
        url: 'https://two.example/mcp',
        headers: [
          { name: 'Authorization', isRequired: true, isSecret: true, value: 'Bearer ${KEY}', description: 'Get one at https://two.example/keys' },
          { name: 'X-Plain' },
          { name: 'X-Team', isRequired: true, description: 'Your team' },
          { name: 'x-team', isSecret: true },
          { name: 'bad name', isRequired: true },
        ],
      },
    ],
  })
  assert.deepEqual(card.needs, [
    { name: 'Authorization', example: 'Bearer <KEY>', note: 'Get one at https://two.example/keys', required: true },
    { name: 'X-Team', example: '', note: 'Your team', required: true },
  ])
  assert.deepEqual([card.hint, card.hintValue], ['Authorization', 'Bearer <KEY>'], 'hint and hintValue are the first')
})

test('headerNamesOf and needOf: every header a server sends, once each, and what the registry says of one', () => {
  const server = {
    headers: { 'X-Key': 'k' },
    authHeaders: ['x-key', 'X-Team'],
    authHeader: 'X-Old',
    needs: [{ name: 'X-Reg', example: '', note: 'n', required: true }],
    hint: 'X-Reg',
  }
  assert.deepEqual(lib.headerNamesOf(server), ['X-Key', 'X-Team', 'X-Old', 'X-Reg'])
  assert.deepEqual(lib.headerNamesOf({ authHeaders: ['bad name', 7] }), [])
  assert.deepEqual(lib.headerNamesOf(null), [])
  assert.equal(lib.needOf(server, 'x-reg').note, 'n')
  assert.deepEqual(
    lib.needOf({ hint: 'X-Old', hintValue: '<k>' }, 'X-Old'),
    { name: 'X-Old', example: '<k>', note: '', required: false },
    'a server saved with hint alone',
  )
  assert.equal(lib.needOf(server, 'X-Key'), null)
})

test('storage: several headers keep their names in the list and their values for the tab only', () => {
  const store = memory()
  const session = memory()
  lib.saveStore(store, { mine: [{ url: 'https://t.example/mcp', name: 'T', headers: { 'X-Key': 'secret', 'X-Team': 'ops' } }], recent: [] }, undefined, session)
  assert.doesNotMatch(JSON.stringify(store.dump()), /secret|"ops"/, 'no value in localStorage')
  const back = lib.loadStore(store, undefined, session).mine[0]
  assert.deepEqual([back.authHeaders, back.headers], [['X-Key', 'X-Team'], { 'X-Key': 'secret', 'X-Team': 'ops' }])
  const newTab = lib.loadStore(store, undefined, memory()).mine[0]
  assert.deepEqual([newTab.authHeaders, newTab.headers], [['X-Key', 'X-Team'], null], 'a new tab has the names and not the values')
})

test('of two headers only one is marked Secret: a new tab has the names of both, in their order, also after it saved the lists again', () => {
  const local = memory()
  const server = {
    ...lib.pinnedServers([{ url: 'https://a.example/mcp' }])[0],
    headers: { 'X-Key': 'secret', 'X-Region': 'seoul' },
    plainHeaders: ['X-Region'],
  }
  lib.saveStore(local, { mine: [server], recent: [] }, 'names', memory())
  for (const visit of ['first', 'second']) {
    const session = memory()
    const { mine, recent } = lib.loadStore(local, 'names', session)
    assert.deepEqual([mine[0].authHeaders, mine[0].headers], [['X-Key', 'X-Region'], { 'X-Region': 'seoul' }], visit)
    assert.deepEqual(lib.headerNamesOf(mine[0]), ['X-Key', 'X-Region'], visit)
    lib.saveStore(local, { mine, recent }, 'names', session)
  }
})

test('serverLinks: https only, a repository at the website address left out, and a website on a code host shown as the repository', () => {
  assert.deepEqual(lib.serverLinks({ web: 'https://a.example', repo: 'https://github.com/a/b' }), { web: 'https://a.example', repo: 'https://github.com/a/b' })
  assert.deepEqual(lib.serverLinks({ web: 'https://A.example/', repo: 'https://a.example' }), { web: 'https://A.example/', repo: '' })
  assert.deepEqual(lib.serverLinks({ web: 'http://a.example', repo: 'javascript:alert(1)' }), { web: '', repo: '' })
  assert.deepEqual(lib.serverLinks({ web: 'http://a.example', repo: 'https://a.example' }), { web: '', repo: 'https://a.example' })
  assert.deepEqual(
    lib.serverLinks({ web: 'https://github.com/a/b', repo: 'https://github.com/a/b/' }),
    { web: '', repo: 'https://github.com/a/b' },
    'a website on a code host is the repository',
  )
  assert.deepEqual(
    lib.serverLinks({ web: 'https://github.com/a/b', repo: 'https://github.com/a/b/tree/HEAD/src/x' }),
    { web: '', repo: 'https://github.com/a/b/tree/HEAD/src/x' },
    'a website on a code host gives way to the repository, which may be the folder of the server',
  )
  assert.deepEqual(lib.serverLinks({ web: 'https://gitlab.com/a/b', repo: 'https://github.com/a/c' }), { web: '', repo: 'https://github.com/a/c' })
  /* What stands before an @ is a name, not the host: with signs that look like slashes it reads as another site's address. */
  for (const fake of ['https://github.com\u2044a\u2044b@evil.example/', 'https://github.com:x@evil.example/', 'https://:x@evil.example/', 'https://[x'])
    assert.deepEqual(lib.serverLinks({ web: fake, repo: fake }), { web: '', repo: '' }, fake)
  assert.deepEqual(lib.serverLinks({}), { web: '', repo: '' })
  assert.deepEqual(lib.serverLinks(null), { web: '', repo: '' })
  /* Safari 16 has no URL.canParse. */
  const { canParse } = URL
  try {
    Reflect.deleteProperty(URL, 'canParse')
    assert.deepEqual(lib.serverLinks({ web: 'https://a.example/docs', repo: 'https://exa mple' }), { web: 'https://a.example/docs', repo: '' })
    assert.deepEqual(lib.serverLinks({ web: 'https://a.example:port', repo: 'https://github.com/a/b' }), { web: '', repo: 'https://github.com/a/b' })
  } finally {
    URL.canParse = canParse
  }
})

test('repositoryOf: a registry repository, https only, linked to the folder the server is kept in where the host shows folders', () => {
  assert.equal(lib.repositoryOf({ url: 'https://github.com/a/b', source: 'github' }), 'https://github.com/a/b')
  assert.equal(lib.repositoryOf({ url: 'https://github.com/a/b.git', subfolder: 'src/my server' }), 'https://github.com/a/b/tree/HEAD/src/my%20server')
  assert.equal(lib.repositoryOf({ url: 'https://github.com/a/b/', subfolder: './src/x/' }), 'https://github.com/a/b/tree/HEAD/src/x')
  assert.equal(lib.repositoryOf({ url: 'https://GitHub.com/a/b.git/', subfolder: 'src' }), 'https://GitHub.com/a/b/tree/HEAD/src')
  assert.equal(lib.repositoryOf({ url: 'https://github.com/a/b?tab=readme', subfolder: 'src' }), 'https://github.com/a/b?tab=readme', 'no folder after a query')
  assert.equal(lib.repositoryOf({ url: 'https://github.com/a/b#readme', subfolder: 'src' }), 'https://github.com/a/b#readme')
  assert.equal(lib.repositoryOf({ url: 'https://gitlab.com/g/p', subfolder: 'mcp' }), 'https://gitlab.com/g/p/-/tree/HEAD/mcp')
  assert.equal(lib.repositoryOf({ url: 'https://codeberg.org/a/b', subfolder: 'mcp' }), 'https://codeberg.org/a/b/src/branch/HEAD/mcp')
  assert.equal(
    lib.repositoryOf({ url: 'https://git.example/a/b', subfolder: 'mcp' }),
    'https://git.example/a/b',
    'a host whose folder address is unknown: the repository',
  )
  assert.equal(lib.repositoryOf({ url: 'https://github.com/a/b', subfolder: '../other' }), 'https://github.com/a/b', 'never out of the repository')
  assert.equal(lib.repositoryOf({ url: 'https://github.com/a/b/tree/main/x', subfolder: 'y' }), 'https://github.com/a/b/tree/main/x', 'already a folder')
  assert.equal(lib.repositoryOf({ url: 'http://github.com/a/b', subfolder: 'y' }), '')
  assert.equal(lib.repositoryOf({ url: 'https://github.com/a/b', subfolder: 7 as unknown as string }), 'https://github.com/a/b/tree/HEAD/7')
  assert.equal(lib.repositoryOf(null), '')
  assert.equal(
    lib.registryCard({
      name: 'io.x/y',
      remotes: [{ type: 'streamable-http', url: 'https://x.example/mcp' }],
      repository: { url: 'https://github.com/x/y', subfolder: 'mcp' },
    })?.repo,
    'https://github.com/x/y/tree/HEAD/mcp',
  )
})

test('repositoryIcon: the mark of GitHub or GitLab, else the code sign', () => {
  assert.deepEqual(
    ['https://github.com/a/b', 'https://GitLab.com/a/b', 'https://codeberg.org/a/b', 'https://gist.github.com/a', '', 'not a url'].map(lib.repositoryIcon),
    ['github', 'gitlab', 'code', 'code', 'code', 'code'],
  )
})

test('registryCards: drops entries with no remote and repeated addresses, up to max', () => {
  const entry = (name, url) => ({ server: { name, remotes: url ? [{ type: 'streamable-http', url }] : [] } })
  const cards = lib.registryCards(
    [
      entry('a', 'https://a.example/mcp'),
      entry('b'),
      entry('a2', 'https://a.example/mcp'),
      entry('c', 'https://c.example/mcp'),
      entry('d', 'https://d.example/mcp'),
    ],
    2,
  )
  assert.deepEqual(
    cards.map((card) => card.id),
    ['a', 'c'],
  )
  assert.deepEqual(lib.registryCards(undefined), [])
})

test('iconCandidates: registry icon, website, server host, parent domain, no repeats', () => {
  assert.deepEqual(lib.iconCandidates({ icon: 'https://cdn.example/i.png', web: 'https://example.com/docs', url: 'https://mcp.example.com/mcp' }), [
    'https://cdn.example/i.png',
    'https://example.com/favicon.ico',
    'https://mcp.example.com/favicon.ico',
  ])
  assert.deepEqual(lib.iconCandidates({ url: 'https://example.com/mcp' }), ['https://example.com/favicon.ico'])
  assert.deepEqual(
    lib.iconCandidates({ web: 'https://github.com/MicrosoftDocs/mcp', url: 'https://learn.microsoft.com/api/mcp' }),
    ['https://learn.microsoft.com/favicon.ico', 'https://microsoft.com/favicon.ico'],
    'a code host favicon is not used',
  )
  assert.deepEqual(lib.iconCandidates({ url: 'http://localhost:4396/mcp' }), [])
  assert.deepEqual(lib.iconCandidates({ url: 'https://10.0.0.1/mcp' }), ['https://10.0.0.1/favicon.ico'])
  /* A registry entry is anyone's words: for a page on the internet, an icon or a website on a private network is not asked for. */
  const entry = { icon: 'https://192.168.1.1/cgi-bin/reboot?now=1', web: 'https://printer.lan/setup', url: 'https://mcp.example.com/mcp' }
  assert.deepEqual(lib.iconCandidates(entry, 'https://inspector.example/'), ['https://mcp.example.com/favicon.ico', 'https://example.com/favicon.ico'])
  assert.deepEqual(
    lib.iconCandidates({ icon: 'https://169.254.169.254/latest/meta-data/', url: 'https://mcp.example.com/mcp' }, 'https://inspector.example/').length,
    2,
  )
  assert.equal(lib.iconCandidates(entry, 'http://localhost:8787/')[0], entry.icon, 'a page on this computer or network may ask its own network')
})

test('serverUrl: what follows # is never sent, so it is left off; the rest of the address stays', () => {
  assert.equal(lib.serverUrl(' https://example.com/mcp#part '), 'https://example.com/mcp')
  assert.equal(lib.serverUrl('https://example.com/mcp/?a=1#'), 'https://example.com/mcp/?a=1')
  assert.equal(lib.serverUrl('https://example.com/a%23b'), 'https://example.com/a%23b')
  assert.equal(lib.serverUrl('javascript:alert(1)#x'), null)
})

test('hostLines: the host alone, the path where cards share it, the scheme only when that is not enough, secrets hidden', () => {
  assert.deepEqual(lib.hostLines(['https://one.example/mcp', 'https://two.example/mcp']), ['one.example', 'two.example'])
  assert.deepEqual(lib.hostLines(['http://localhost:3000/mcp', 'http://localhost:3000/other?x=1', 'http://localhost:4000/mcp']), [
    'localhost:3000/mcp',
    'localhost:3000/other?x=1',
    'localhost:4000',
  ])
  assert.deepEqual(lib.hostLines(['http://one.example/mcp', 'https://one.example/mcp']), ['http://one.example/mcp', 'https://one.example/mcp'])
  const hidden = lib.hostLines(['https://one.example/mcp?api_key=sk-12345', 'https://one.example/mcp'])
  assert.doesNotMatch(hidden.join(' '), /sk-12345/)
  assert.match(hidden[0], /api_key=/)
  assert.deepEqual(lib.hostLines([]), [])
})

test('pushFront: puts first, keeps an address once, drops the oldest past ten', () => {
  let list: { url: string }[] = []
  for (let number = 1; number <= 12; number++) list = lib.pushFront(list, { url: 'https://s' + number + '.example/mcp' })
  assert.equal(list.length, lib.CAP)
  assert.equal(lib.CAP, 10)
  assert.equal(list[0].url, 'https://s12.example/mcp')
  assert.equal(list[9].url, 'https://s3.example/mcp')
  const again = lib.pushFront(list, { url: 'https://s5.example/mcp' })
  assert.equal(again.length, 10)
  assert.equal(again[0].url, 'https://s5.example/mcp')
  assert.equal(again.filter((server) => server.url === 'https://s5.example/mcp').length, 1)
})

test('filled: empty values never overwrite real ones', () => {
  assert.deepEqual(lib.filled({ a: 1, b: null, c: '', d: undefined, e: 0, f: false }), { a: 1, e: 0, f: false })
  assert.deepEqual(Object.assign({ headers: { A: 'b' } }, lib.filled({ headers: null })), { headers: { A: 'b' } })
})

function memory(init: Record<string, string> = {}) {
  const items = new Map(Object.entries(init))
  return {
    getItem: (key: string) => (items.has(key) ? items.get(key)! : null),
    setItem: (key: string, value: string) => {
      items.set(key, value)
    },
    removeItem: (key: string) => void items.delete(key),
    dump: () => Object.fromEntries(items),
  }
}

test('storage: added and recent servers are kept apart and read back', () => {
  const store = memory()
  const mine = [{ url: 'https://a.example/mcp', name: 'A', headers: { Authorization: 'Bearer x' }, key: 'k', custom: true, kind: 'mine' }]
  const recent = [{ url: 'https://b.example/mcp', name: 'B', desc: 'd', icon: 'https://b.example/i.png' }]
  const session = memory()
  lib.saveStore(store, { mine, recent }, undefined, session)
  const back = lib.loadStore(store, undefined, session)
  assert.deepEqual(back.mine, [
    {
      url: 'https://a.example/mcp',
      id: '',
      authHeader: 'Authorization',
      name: 'A',
      desc: '',
      icon: '',
      web: '',
      hint: '',
      hintValue: '',
      needs: [],
      oauthClient: null,
      authHeaders: ['Authorization'],
      repo: '',
      headers: { Authorization: 'Bearer x' },
    },
  ])
  assert.equal(back.recent[0].name, 'B')
  assert.equal(back.recent[0].icon, 'https://b.example/i.png')
  lib.saveStore(
    store,
    {
      mine: [],
      recent: [{ url: 'https://c.example/mcp', repo: 'https://github.com/c/c', hint: 'X-Key', needs: [{ name: 'X-Key', note: 'Get one', required: true }] }],
    },
    undefined,
    session,
  )
  const kept = lib.loadStore(store, undefined, session).recent[0]
  assert.deepEqual(
    [kept.repo, kept.needs],
    ['https://github.com/c/c', [{ name: 'X-Key', example: '', note: 'Get one', required: true }]],
    'what the registry said is kept with a recently connected server',
  )
  assert.ok(!('key' in back.mine[0]), 'UI-only fields are not saved')
})

test('storage: a header token value is kept for the tab only, the list keeps just the header name, and clearing takes the client secrets too', () => {
  const local = memory()
  const session = memory()
  const mine = [{ url: 'https://a.example/mcp', name: 'A', headers: { 'X-Api-Key': 'key-SECRET-1' } }]
  const recent = [
    { url: 'https://b.example/mcp', name: 'B', headers: { Authorization: 'Bearer tok-SECRET-2' } },
    { url: 'https://c.example/mcp', name: 'C' },
  ]
  lib.saveStore(local, { mine, recent }, 'p', session)
  const inLocal = local.dump()['p:v2']
  assert.ok(!inLocal.includes('key-SECRET-1') && !inLocal.includes('tok-SECRET-2'), 'no token value in localStorage')
  assert.match(inLocal, /"authHeader":"X-Api-Key"/, 'the header name is remembered')
  assert.deepEqual(Object.keys(session.dump()), ['p:headers'])
  /* The same tab: the token is there. */
  const same = lib.loadStore(local, 'p', session)
  assert.deepEqual(same.mine[0].headers, { 'X-Api-Key': 'key-SECRET-1' })
  assert.deepEqual(
    same.recent.map((server) => server.headers),
    [{ Authorization: 'Bearer tok-SECRET-2' }, null],
  )
  assert.equal(same.moved, undefined)
  /* A new tab (an empty sessionStorage): the server and the header name are there, the value is not. */
  const fresh = lib.loadStore(local, 'p', memory())
  assert.deepEqual([fresh.mine[0].headers, fresh.mine[0].authHeader], [null, 'X-Api-Key'])
  assert.deepEqual([fresh.recent[0].headers, fresh.recent[0].authHeader], [null, 'Authorization'])
  /* With no session storage at all, a token is not kept anywhere. */
  const only = memory()
  lib.saveStore(only, { mine, recent: [] }, 'p')
  assert.ok(!JSON.stringify(only.dump()).includes('key-SECRET-1'))
  /* Taking the token off a server takes it out of the session too. */
  lib.saveStore(local, { mine: [{ url: 'https://a.example/mcp', name: 'A' }], recent: [] }, 'p', session)
  assert.deepEqual(Object.keys(session.dump()), [])
})

test('storage: a server that has not connected yet is kept for the tab only, with what was set for it', () => {
  const local = memory()
  const session = memory()
  const opened = [{ url: 'https://o.example/mcp', name: 'O', repo: 'https://github.com/o/o', headers: { 'X-Key': 'key-SECRET-3' }, held: true }]
  lib.saveStore(local, { mine: [], recent: [], opened }, 'p', session)
  assert.ok(!JSON.stringify(local.dump()).includes('o.example'), 'nothing of it in localStorage')
  assert.ok(!session.dump()['p:opened'].includes('key-SECRET-3'), 'its token is with the other tokens')
  const [back] = lib.loadStore(local, 'p', session).opened as Record<string, unknown>[]
  assert.deepEqual([back.name, back.repo, back.headers, back.held], ['O', 'https://github.com/o/o', { 'X-Key': 'key-SECRET-3' }, true])
  assert.deepEqual(lib.loadStore(local, 'p', memory()), { mine: [], recent: [] }, 'gone with the tab')
  /* With no session storage it is not kept at all. */
  const only = memory()
  lib.saveStore(only, { mine: [], recent: [], opened }, 'p')
  assert.deepEqual(lib.loadStore(only, 'p'), { mine: [], recent: [] })
})

test('storage: a token an earlier version left in localStorage is used once, reported, and gone after the next save', () => {
  const old = { mine: [{ url: 'https://a.example/mcp', name: 'A', headers: { Authorization: 'Bearer old-SECRET-3' } }], recent: [] }
  const local = memory({ 'p:v2': JSON.stringify(old) })
  const session = memory()
  const back = lib.loadStore(local, 'p', session)
  assert.equal(back.moved, true)
  assert.deepEqual(back.mine[0].headers, { Authorization: 'Bearer old-SECRET-3' }, 'still works in this tab')
  assert.equal(back.mine[0].authHeader, 'Authorization')
  lib.saveStore(local, back, 'p', session)
  assert.ok(!JSON.stringify(local.dump()).includes('old-SECRET-3'), 'taken out of localStorage')
  assert.match(JSON.stringify(session.dump()), /old-SECRET-3/)
  assert.equal(lib.loadStore(local, 'p', session).moved, undefined)
})

test('storage: keeps ten of each', () => {
  const store = memory()
  const many = Array.from({ length: 15 }, (_, number) => ({ url: 'https://s' + number + '.example/mcp' }))
  lib.saveStore(store, { mine: many, recent: many })
  const back = lib.loadStore(store)
  assert.equal(back.mine.length, 10)
  assert.equal(back.recent.length, 10)
})

test('storage: v1 (an array) reads as added servers, broken values as empty lists', () => {
  const v1 = lib.loadStore(memory({ [lib.storeKeys().v1]: JSON.stringify([{ url: 'https://old.example/mcp', name: 'Old' }, { url: 'nope' }, null]) }))
  assert.deepEqual(
    v1.mine.map((server) => server.url),
    ['https://old.example/mcp'],
  )
  assert.deepEqual(v1.recent, [])
  assert.deepEqual(lib.loadStore(memory({ [lib.storeKeys().v2]: '{broken' })), { mine: [], recent: [] })
  assert.deepEqual(lib.loadStore(memory({ [lib.storeKeys().v2]: JSON.stringify({ mine: 'x', recent: [{ url: 'ftp://x' }] }) })), { mine: [], recent: [] })
  assert.doesNotThrow(() =>
    lib.saveStore(
      {
        getItem: () => null,
        setItem: () => {
          throw new Error('quota')
        },
      },
      { mine: [], recent: [] },
    ),
  )
})

test('kindOf: which input a schema property becomes', () => {
  assert.equal(lib.kindOf({ enum: ['a'] }), 'enum')
  /* A union of literals, as zod writes it, is a choice too; a union of types is not. */
  assert.equal(
    lib.kindOf({
      anyOf: [
        { type: 'number', const: 1 },
        { type: 'number', const: 2 },
      ],
    }),
    'enum',
  )
  assert.deepEqual(lib.choicesOf({ oneOf: [{ const: 'a' }, { const: 'b' }] }), ['a', 'b'])
  assert.equal(lib.choicesOf({ anyOf: [{ type: 'string' }, { type: 'number' }] }), null)
  assert.deepEqual(lib.parseValue('enum', '2', { anyOf: [{ const: 1 }, { const: 2 }] }), { value: 2 }, 'sent as the number it is')
  assert.equal(lib.kindOf({ type: 'boolean' }), 'bool')
  assert.equal(lib.kindOf({ type: 'integer' }), 'num')
  assert.equal(lib.kindOf({ type: ['number', 'null'] }), 'num')
  assert.equal(lib.kindOf({ anyOf: [{ type: 'string' }, { type: 'number' }] }), 'num')
  assert.equal(lib.kindOf({ type: 'array', items: { type: 'string' } }), 'list')
  assert.equal(lib.kindOf({ type: 'array', items: { type: 'object' } }), 'json')
  assert.equal(lib.kindOf({ type: 'object' }), 'json')
  assert.equal(lib.kindOf({ type: 'string' }), 'text')
  assert.equal(lib.kindOf(undefined), 'text')
  /* A schema is whatever a server sends: what is no list of variants, or has none in it, still gets an input. */
  for (const odd of [{ anyOf: 5 }, { oneOf: 'x' }, { oneOf: ['x', null, 3, true] }, { anyOf: {} }, { type: 5 }, { oneOf: [] }]) {
    assert.equal(lib.choicesOf(odd), null, JSON.stringify(odd))
    assert.equal(lib.kindOf(odd), 'text', JSON.stringify(odd))
  }
  assert.equal(lib.kindOf({ anyOf: { type: 'number' } }), 'num')
})

test('parseValue: empty is not sent, bad numbers and JSON are stopped before sending', () => {
  assert.deepEqual(lib.parseValue('text', '  '), { value: undefined })
  assert.deepEqual(lib.parseValue('text', ' Seoul '), { value: 'Seoul' })
  assert.deepEqual(lib.parseValue('num', '12'), { value: 12 })
  assert.deepEqual(lib.parseValue('num', '-1.5'), { value: -1.5 })
  assert.deepEqual(lib.parseValue('num', 'ten'), { error: 'num' })
  assert.deepEqual(lib.parseValue('bool', 'false'), { value: false })
  assert.deepEqual(lib.parseValue('enum', '3', { enum: [1, 3] }), { value: 3 })
  assert.deepEqual(lib.parseValue('list', 'a, b,,c '), { value: ['a', 'b', 'c'] })
  assert.deepEqual(lib.parseValue('json', '{"a":1}'), { value: { a: 1 } })
  /* Numbers as people type them, and only those. */
  for (const [typed, number] of [
    ['.5', 0.5],
    ['5.', 5],
    ['1e3', 1000],
    ['-2.5E-2', -0.025],
  ] as const)
    assert.deepEqual(lib.parseValue('num', typed), { value: number }, typed)
  for (const typed of ['1,5', '0x10', '1e', '--1', 'Infinity', '.']) assert.deepEqual(lib.parseValue('num', typed), { error: 'num' }, typed)
  /* A list of numbers or booleans is sent as numbers and booleans, and anything else in it is stopped. */
  assert.deepEqual(lib.parseValue('list', '1, 2.5, -3', { type: 'array', items: { type: 'integer' } }), { value: [1, 2.5, -3] })
  assert.deepEqual(lib.parseValue('list', '1, two', { type: 'array', items: { type: 'number' } }), { error: 'num' })
  assert.deepEqual(lib.parseValue('list', 'true,false', { type: 'array', items: { type: 'boolean' } }), { value: [true, false] })
  assert.deepEqual(lib.parseValue('list', 'true, yes', { type: 'array', items: { type: 'boolean' } }), { error: 'bool' })
  assert.deepEqual(lib.parseValue('list', '1, 2', { type: 'array', items: { type: 'string' } }), { value: ['1', '2'] })
  assert.deepEqual(lib.parseValue('json', '{a:1}'), { error: 'json' })
})

test('missingRequired: returns only the empty required fields', () => {
  const schema = { required: ['query', 'ids'], properties: {} }
  assert.deepEqual(lib.missingRequired(schema, {}), ['query', 'ids'])
  assert.deepEqual(lib.missingRequired(schema, { query: 'medicine', ids: [] }), ['ids'])
  assert.deepEqual(lib.missingRequired(schema, { query: 'medicine', ids: ['a'] }), [])
  for (const required of [true, 5, 'query', { 0: 'query' }, null])
    assert.deepEqual(lib.missingRequired({ required }, {}), [], 'no list, so nothing is required')
  assert.deepEqual(lib.missingRequired({}, {}), [])
  assert.deepEqual(lib.missingRequired({ required: ['flag'] }, { flag: false }), [], 'false is a value')
})
test('countsText: zero counts are left out', () => {
  assert.equal(lib.countsText({ tools: 7, prompts: 3, resources: 3 }), '7 tools, 3 prompts, 3 resources')
  assert.equal(lib.countsText({ tools: 4, prompts: 0, resources: 2 }), '4 tools, 2 resources')
  assert.equal(lib.countsText(undefined), '')
})

test('featuredFor: open filters to servers with no auth', () => {
  const featured = {
    servers: [
      { id: 'a', url: 'https://a.example', open: true },
      { id: 'b', url: 'https://b.example', open: false },
      { id: 'c', url: 'https://c.example' },
    ],
  }
  assert.deepEqual(
    lib.featuredFor('known', featured).map((server) => server.id),
    ['a', 'b', 'c'],
  )
  assert.deepEqual(
    lib.featuredFor('open', featured).map((server) => server.id),
    ['a'],
  )
  assert.deepEqual(lib.featuredFor('open', null), [])
})

test('featuredFor: a chip of its own picks by tag or by registry name; a list can be the array alone', () => {
  const servers = [
    { id: 'a', url: 'https://a.example/mcp', tags: ['docs'] },
    { id: 'b', url: 'https://b.example/mcp', tags: ['dev', 'docs'] },
    { id: 'c', url: 'https://c.example/mcp' },
  ]
  const ids = (list: { id?: string }[]) => list.map((server) => server.id)
  assert.deepEqual(ids(lib.featuredFor({ key: 'docs', tag: 'docs' }, { servers })), ['a', 'b'])
  assert.deepEqual(ids(lib.featuredFor({ key: 'mine', ids: ['c', 'none', 'a'] }, servers)), ['c', 'a'], 'in the order of ids, unknown ones left out')
  assert.deepEqual(ids(lib.featuredFor({ key: 'known' }, servers)), ['a', 'b', 'c'])
  assert.deepEqual(lib.featuredFor(null, null), [])
})

test('featuredServers: keeps servers with an http(s) address as written, names the ones with no name', () => {
  const list = lib.featuredServers({
    asOf: '2026-12-13',
    servers: [
      { url: 'https://mcp.deepwiki.com/mcp' },
      { id: 'io.x/y', url: 'https://x.example' },
      { name: 'Named', url: 'https://n.example/mcp' },
      { name: 'No address' },
      { url: 'javascript:alert(1)' },
      { url: 42 },
      null,
      'text',
    ],
  })
  assert.deepEqual(
    list.map((server) => [server.name, server.url]),
    [
      ['mcp.deepwiki.com', 'https://mcp.deepwiki.com/mcp'],
      ['io.x/y', 'https://x.example'],
      ['Named', 'https://n.example/mcp'],
    ],
  )
  assert.deepEqual([list[0].desc, list[0].needs, list[0].icon], ['', [], ''], 'what a card reads is there')
  assert.deepEqual(lib.featuredServers('not a list'), [])
  assert.deepEqual(lib.featuredServers({ servers: 'no' }), [])
})

test('filtersOf: the chips asked for, in order; unknown, empty or repeated ones left out; recent alone with no featured list', () => {
  const keys = (chips: { key: string }[]) => chips.map((chip) => chip.key)
  assert.deepEqual(keys(lib.filtersOf(undefined)), ['known', 'open', 'recent'])
  assert.deepEqual(keys(lib.filtersOf(null)), ['known', 'open', 'recent'])
  assert.deepEqual(keys(lib.filtersOf([])), [])
  assert.deepEqual(keys(lib.filtersOf('recent known')), ['recent', 'known'])
  assert.deepEqual(keys(lib.filtersOf('open, nope,,open')), ['open'])
  assert.deepEqual(keys(lib.filtersOf('')), [])
  const own = { key: 'docs', label: { en: 'Docs', ko: '문서' }, tag: 'docs' }
  assert.deepEqual(lib.filtersOf(['known', own, { key: 'picked', ids: ['a'] }]), [
    { key: 'known', label: undefined },
    { ...own, ids: undefined },
    { key: 'picked', label: undefined, tag: undefined, ids: ['a'] },
  ])
  assert.deepEqual(
    keys(lib.filtersOf([{ key: 'nothing' }, { key: '' }, { tag: 'x' }, null, 3, { key: 'recent', label: 'New' }])),
    ['recent'],
    'a chip of its own needs a tag or ids',
  )
  assert.deepEqual(lib.filtersOf([{ key: 'open', label: 'Free', tag: 'ignored' }]), [{ key: 'open', label: 'Free' }], 'a built-in one only takes a label')
  assert.deepEqual(keys(lib.filtersOf(undefined, { featured: false })), ['recent'])
  assert.deepEqual(keys(lib.filtersOf([own, 'known'], { featured: false })), [])
})

test('chipLabel: its own text, the text for the language, English, any text, else the fallback', () => {
  assert.equal(lib.chipLabel('Docs', 'ko', 'x'), 'Docs')
  assert.equal(lib.chipLabel({ en: 'Docs', ko: '문서' }, 'ko', 'x'), '문서')
  assert.equal(lib.chipLabel({ en: 'Docs', ko: '문서' }, 'fr', 'x'), 'Docs')
  assert.equal(lib.chipLabel({ ja: 'ドキュメント' }, 'ko', 'x'), 'ドキュメント')
  assert.equal(lib.chipLabel({}, 'ko', 'x'), 'x')
  assert.equal(lib.chipLabel('', 'ko', 'x'), 'x')
  assert.equal(lib.chipLabel(undefined, 'ko', 'x'), 'x')
})

test('the built-in featured list: dated, registry names, https repositories only, and a server that opens with no auth names no key', () => {
  const featured = BUILT_IN_FEATURED
  assert.match(featured.asOf, /^\d{4}-\d{2}-\d{2}$/)
  assert.ok(featured.servers.length >= 30, 'a full list')
  assert.ok(featured.servers.filter((server: { open?: boolean }) => server.open).length >= 4, 'some open with no auth')
  assert.equal(lib.featuredServers(featured).length, featured.servers.length, 'every one has an address')
  for (const server of featured.servers) {
    assert.match(server.id, /^[A-Za-z0-9.-]+\/[A-Za-z0-9._-]+$/, server.id)
    assert.ok(!/[\u2013\u2014\u00b7]/.test(server.desc), server.id + ' has no dash or middle dot')
    assert.ok(!server.repo || /^https:\/\//.test(server.repo), server.id + ' repository')
    if (server.open) assert.deepEqual([server.hint, server.needs], ['', []], server.id + ' opens with no auth')
  }
  assert.ok(
    featured.servers.some((server) => server.repo),
    'the list carries repositories',
  )
})

test('the built-in featured list: the first opens with no auth, and Well known does not start as No auth needed does', () => {
  const known = lib.featuredFor('known', BUILT_IN_FEATURED)
  const open = lib.featuredFor('open', BUILT_IN_FEATURED)
  assert.equal(known[0].open, true, 'the server opened at the start connects with no sign-in')
  const firstShown = known.slice(0, lib.REG_FIRST)
  assert.notDeepEqual(firstShown, open.slice(0, lib.REG_FIRST))
  assert.ok(firstShown.filter((server: { open?: boolean }) => !server.open).length >= lib.REG_FIRST / 2, 'mostly servers that sign in')
})

test('errors: tells needing auth from not reaching', () => {
  assert.ok(lib.isAuthError(Object.assign(new Error('x'), { name: 'UnauthorizedError' })))
  assert.ok(lib.isAuthError({ status: 401 }))
  assert.ok(lib.isAuthError(new Error('HTTP 401 Unauthorized')))
  assert.ok(!lib.isAuthError(new Error('HTTP 500')))
  /* Where a status or a JSON-RPC code says what happened, a 401 in the words is only a number. */
  assert.ok(!lib.isAuthError(Object.assign(new Error('Error POSTing to endpoint: upstream said 401'), { data: { status: 502, text: 'upstream said 401' } })))
  assert.ok(!lib.isAuthError({ code: -32000, message: 'Room 401 is taken' }))
  assert.ok(lib.isAuthError({ code: -32001, message: 'Unauthorized' }))
  /* An authorization server that refused: the sign-in failed, and none is asked for. */
  assert.ok(!lib.isAuthError(Object.assign(new Error('Unauthorized: this client may not ask for a code'), { name: 'OAuthError', code: 'unauthorized_client' })))
  assert.ok(lib.isAuthError(Object.assign(new Error('Error POSTing to endpoint: Unauthorized'), { data: { status: 403, text: 'Unauthorized' } })))
  assert.ok(lib.isNetError(new TypeError('Failed to fetch')))
  assert.ok(lib.isNetError(new Error('fetch failed')))
  assert.ok(!lib.isNetError(new Error('Method not found')))
  /* The same words in an answer are the server's, or those of a proxy in front of it: it was reached. */
  assert.ok(!lib.isNetError({ code: -32603, message: 'upstream fetch failed' }))
  assert.ok(!lib.isNetError(Object.assign(new Error('Error POSTing to endpoint: Failed to fetch'), { data: { status: 504, text: 'Failed to fetch' } })))
  /* An error with no status in it: nothing came. */
  assert.ok(lib.isNetError(Object.assign(new Error('Load failed'), { data: { status: undefined } })))
})
test('storage: the prefix keeps two inspectors on one origin apart', () => {
  const items = new Map<string, string>()
  const store = {
    getItem: (key: string) => (items.has(key) ? items.get(key)! : null),
    setItem: (key: string, value: string) => {
      items.set(key, value)
    },
  }
  lib.saveStore(store, { mine: [{ url: 'https://a.example/mcp' }], recent: [] }, 'site')
  assert.deepEqual([...items.keys()], ['site:v2'])
  assert.equal(lib.loadStore(store, 'site').mine.length, 1)
  assert.equal(lib.loadStore(store).mine.length, 0)
})

test('clientMetadataFor: a URL, or a map of page origin to URL', () => {
  assert.equal(lib.clientMetadataFor(null, 'https://a.example'), undefined)
  assert.equal(lib.clientMetadataFor('https://a.example/client.json', 'https://b.example'), 'https://a.example/client.json')
  const map = { 'https://a.example': 'https://a.example/client.json' }
  assert.equal(lib.clientMetadataFor(map, 'https://a.example'), 'https://a.example/client.json')
  assert.equal(lib.clientMetadataFor(map, 'http://localhost:8787'), undefined)
})

test('OAuth round trip values live in localStorage, so another tab can finish it', async () => {
  const store = () => {
    const items = new Map()
    return {
      items,
      getItem: (key: string) => (items.has(key) ? items.get(key) : null),
      setItem: (key: string, value: string) => items.set(key, value),
      removeItem: (key: string) => items.delete(key),
    }
  }
  const local = store()
  const session = store()
  let went = ''
  const page = {
    origin: 'https://a.example',
    pathname: '/inspector',
    assign: (url: string) => {
      went = url
    },
  }
  const auth = oauthStore({ kept: openKept({ prefix: 'p', local, session }).kept, oauth: {}, page })
  const server = { key: 'k', name: 'S', url: 'https://s.example/mcp' }
  /*
   * As the SDK does it: the state it is given and the challenge of its verifier go into the address. A provider is good for one sign-in,
   * and each connect has its own.
   */
  const leave = async (provider = auth.provider(server), verifier = 'v1') => {
    const state = provider.state()
    await provider.saveCodeVerifier(verifier)
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    provider.redirectToAuthorization(`https://s.example/authorize?state=${state}&code_challenge=${challenge}`)
    return state
  }
  const provider = auth.provider(server)
  assert.equal(provider.redirectUrl, 'https://a.example/inspector')
  provider.saveTokens({ access_token: 't' })
  const sent = await leave(provider)
  assert.equal(new URL(went).searchParams.get('state'), sent)
  assert.equal(local.items.get('p:verifier:' + server.url), '"v1"', 'PKCE verifier')
  assert.ok(local.items.has('p:oauth'), 'which server')
  assert.ok(session.items.has('p:tokens:' + server.url) && !local.items.has('p:tokens:' + server.url), 'tokens go when the tab closes')
  assert.ok(auth.hasTokens(server))
  went = ''
  await leave(provider)
  assert.equal(went, '', 'the page left already: nothing more goes out in the name of that sign-in')
  assert.equal(auth.takePending(Date.now(), sent).url, server.url)
  assert.equal(auth.takePending(Date.now(), sent), null, 'used once')
  const old = await leave()
  assert.equal(auth.takePending(Date.now() + PENDING_MAX_MS + 1, old), null, 'too old')
  /* A state is made for each sign-in and must come back with the code: a code from a sign-in this page did not start is not taken. */
  assert.match(sent, /^[0-9a-f]{32}$/)
  assert.notEqual(old, sent, 'a new one each time')
  await leave()
  assert.ok(!local.items.has('p:state:' + server.url), 'kept only with the pending sign-in')
  assert.equal(auth.takePending(Date.now(), 'someone-elses'), null, 'another state: not this sign-in')
  await leave()
  assert.equal(auth.takePending(Date.now(), null), null, 'no state back: not taken')
  assert.equal(auth.takePending(Date.now(), await leave()).url, server.url, 'the state it sent: taken')
  /* The authorization server found before leaving is there on return (another tab too), and goes with the verifier. */
  auth.provider(server).saveDiscoveryState({ authorizationServerUrl: 'https://as.example' })
  assert.equal(auth.provider(server).discoveryState().authorizationServerUrl, 'https://as.example')
  auth.startSignIn(server)
  const next = auth.provider(server)
  assert.equal(next.discoveryState(), undefined, 'a new sign-in looks it up again')
  const found = { authorizationServerUrl: 'https://as.example' }
  next.saveDiscoveryState(found)
  auth.takePending(Date.now(), await leave(next, 'v2'))
  const back = auth.provider(server)
  assert.deepEqual([back.codeVerifier(), back.discoveryState()], ['v2', found])
  auth.clearVerifier(server)
  assert.deepEqual([back.codeVerifier(), back.discoveryState()], ['', undefined])
  back.saveTokens({ access_token: 'refreshed later' })
  assert.equal(back.tokens().access_token, 'refreshed later', 'the connection it opened goes on')
  /* The button pressed while the code that came back is still being exchanged: what that press found is not cleared with it. */
  auth.takePending(Date.now(), await leave())
  auth.startSignIn(server)
  const again = auth.provider(server)
  again.saveDiscoveryState(found)
  auth.clearVerifier(server)
  assert.equal(again.discoveryState(), found)
})

test('oauthClientOf: a client ID, a scope and whether it needs a secret, cleaned', () => {
  assert.deepEqual(lib.oauthClientOf({ id: ' given-1 ', scope: ' read   write ', secret: 1 }), { id: 'given-1', scope: 'read write', secret: true })
  assert.deepEqual(lib.oauthClientOf({ id: 'given-1' }), { id: 'given-1', scope: '', secret: false })
  assert.equal(lib.oauthClientOf({ id: '', scope: 'read' }), null, 'no client ID, no client')
  assert.equal(lib.oauthClientOf({ id: 'two words' }), null)
  /* A scope from a link goes into a request header: only what a scope may hold is kept, so the request can always be made. */
  const odd = lib.oauthClientOf({ id: 'a', scope: ' read  \uD55C\uAE00 wri"te\\x \u0000 mcp:tools\r\nX-Evil: 1 ' })
  assert.equal(odd.scope, 'read wri te x mcp:tools X-Evil: 1')
  assert.doesNotThrow(() => new Headers().set('www-authenticate', 'Bearer scope="' + odd.scope + '"'))
  assert.equal(lib.oauthClientOf(null), null)
})

test('storage: a client made beforehand is kept, and its secret only for the tab', () => {
  const local = memory()
  const session = memory()
  const server = { url: 'https://g.example/mcp', name: 'G', oauthClient: { id: 'given-1', scope: 'read', secret: true }, clientSecret: 's3cret' }
  lib.saveStore(local, { mine: [server], recent: [] }, 'p', session)
  assert.doesNotMatch(JSON.stringify(local.dump()), /s3cret/, 'no secret in localStorage')
  assert.match(JSON.stringify(local.dump()), /given-1/)
  const back = lib.loadStore(local, 'p', session).mine[0]
  assert.deepEqual([back.oauthClient, back.clientSecret], [{ id: 'given-1', scope: 'read', secret: true }, 's3cret'])
  const newTab = lib.loadStore(local, 'p', memory()).mine[0]
  assert.deepEqual([newTab.oauthClient.id, newTab.clientSecret], ['given-1', undefined], 'a new tab has the client and not its secret')
})

test('OAuth: a client made beforehand is used as it is, with its secret and scope, and nothing is registered or saved for it', () => {
  const local = memory()
  const auth = oauthStore({
    kept: openKept({ prefix: 'p', local, session: memory() }).kept,
    oauth: { clientMetadataUrl: 'https://a.example/client.json' },
    page: { origin: 'https://a.example', pathname: '/', assign: () => {} },
  })
  const server = { key: 'g', url: 'https://g.example/mcp', oauthClient: { id: 'given-1', scope: 'read write', secret: true }, clientSecret: 's3cret' }
  const provider = auth.provider(server)
  assert.deepEqual(provider.clientInformation(), { client_id: 'given-1', client_secret: 's3cret' })
  assert.equal(provider.clientMetadataUrl, undefined, 'no metadata document in place of the given client')
  assert.equal(provider.clientMetadata.scope, 'read write')
  provider.saveClientInformation({ client_id: 'other' })
  assert.equal(local.getItem('p:client:https://g.example/mcp'), null, 'nothing saved over it')
  /* Without the secret typed in, the client ID alone. */
  assert.deepEqual(auth.provider(Object.assign({}, server, { clientSecret: '' })).clientInformation(), { client_id: 'given-1' })
  /* No client given: as before. */
  const plain = auth.provider({ key: 'p', url: 'https://p.example/mcp' })
  assert.equal(plain.clientMetadataUrl, 'https://a.example/client.json')
  assert.equal(plain.clientMetadata.scope, undefined)
})

test('OAuth: a client made beforehand is kept to the authorization server it was first used with, and is not sent to another', () => {
  const items = new Map<string, string>()
  const local = {
    getItem: (key: string) => (items.has(key) ? items.get(key)! : null),
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  }
  const auth = oauthStore({
    kept: openKept({ prefix: 'p', local, session: memory() }).kept,
    oauth: {},
    page: { origin: 'https://a.example', pathname: '/', assign: () => {} },
  })
  const server = { key: 'g', url: 'https://g.example/mcp', oauthClient: { id: 'given-1', scope: '', secret: true }, clientSecret: 's3cret' }
  const kept = () => JSON.parse(local.getItem('p:client-issuer:https://g.example/mcp') || 'null')
  const movedFrom = (was: string, now: string) => (error: Error & { code?: string; was?: string; now?: string }) =>
    error.code === lib.CLIENT_MOVED && error.was === was && error.now === now && !/s3cret/.test(error.message)
  const provider = auth.provider(server)
  /* As the SDK asks for it: what it found of the authorization server is told first. */
  const clientAt = (asked: typeof provider, issuer: string) => {
    asked.saveDiscoveryState({ authorizationServerUrl: issuer, authorizationServerMetadata: { issuer } })
    return asked.clientInformation({ issuer })
  }
  /* No metadata yet, a server still being set up: the SDK falls back to the MCP server's own address, and that ties the client to nothing. */
  provider.saveDiscoveryState({ authorizationServerUrl: 'https://g.example/' })
  assert.equal(provider.clientInformation({ issuer: 'https://g.example/' }).client_id, 'given-1')
  assert.equal(kept(), null)
  /* The first sign-in: the client carries that server's issuer, as the SDK stamps one it registers, and it is kept with the client ID only. */
  assert.deepEqual(clientAt(provider, 'https://login.example'), {
    client_id: 'given-1',
    client_secret: 's3cret',
    issuer: 'https://login.example',
  })
  assert.deepEqual(kept(), { id: 'given-1', issuer: 'https://login.example' })
  /* The same server again, with or without a closing slash, and where the SDK knows no issuer yet. */
  assert.equal(clientAt(provider, 'https://login.example/').issuer, 'https://login.example')
  assert.equal(provider.clientInformation().issuer, 'https://login.example')
  /* Another authorization server gets nothing: not in this tab, and not in a new one where the secret is typed again. */
  assert.throws(() => clientAt(provider, 'https://evil.example'), movedFrom('https://login.example', 'https://evil.example'))
  const newTab = auth.provider(Object.assign({}, server, { clientSecret: 'typed-again' }))
  assert.throws(() => clientAt(newTab, 'https://evil.example'), movedFrom('https://login.example', 'https://evil.example'))
  /* What the SDK drops when an authorization server refuses a client does not undo it. */
  provider.invalidateCredentials('client')
  provider.invalidateCredentials('all')
  assert.throws(() => clientAt(provider, 'https://evil.example'), movedFrom('https://login.example', 'https://evil.example'))
  /* The client ID cleared and typed again (unbindClient): its next sign-in decides. */
  auth.unbindClient(server)
  assert.equal(kept(), null)
  assert.equal(clientAt(provider, 'https://new.example').issuer, 'https://new.example')
  assert.throws(() => clientAt(provider, 'https://login.example'), movedFrom('https://new.example', 'https://login.example'))
  /* Another client ID is another client. */
  const otherClient = auth.provider(Object.assign({}, server, { oauthClient: { id: 'given-9' } }))
  assert.deepEqual(clientAt(otherClient, 'https://other.example'), { client_id: 'given-9', issuer: 'https://other.example' })
  assert.deepEqual(kept(), { id: 'given-9', issuer: 'https://other.example' })
  /* Removing the server takes it away too. */
  auth.forget(server)
  assert.equal(kept(), null)
  /* A registered client is read back as it was saved: the SDK compares its stamp. */
  const registered = auth.provider({ key: 'r', url: 'https://r.example/mcp' })
  registered.saveClientInformation({ client_id: 'registered-1', issuer: 'https://login.example' })
  assert.deepEqual(registered.clientInformation({ issuer: 'https://evil.example' }), { client_id: 'registered-1', issuer: 'https://login.example' })
  assert.equal(local.getItem('p:client-issuer:https://r.example/mcp'), null)
})

test('OAuth: what the SDK says is no longer valid is dropped by scope, and removing a server takes all of its sign-in with it', () => {
  const store = () => {
    const items = new Map()
    return {
      items,
      getItem: (key: string) => (items.has(key) ? items.get(key) : null),
      setItem: (key: string, value: string) => items.set(key, value),
      removeItem: (key: string) => items.delete(key),
    }
  }
  const local = store()
  const session = store()
  const auth = oauthStore({
    kept: openKept({ prefix: 'p', local, session }).kept,
    oauth: {},
    page: { origin: 'https://a.example', pathname: '/', assign: () => {} },
  })
  const server = { key: 'k', name: 'S', url: 'https://s.example/mcp' }
  const other = { key: 'o', name: 'O', url: 'https://o.example/mcp' }
  const fill = (target: typeof server) => {
    const provider = auth.provider(target)
    provider.saveClientInformation({ client_id: 'c' })
    provider.saveTokens({ access_token: 't' })
    provider.saveCodeVerifier('v')
    provider.saveDiscoveryState({ authorizationServerUrl: 'https://as.example' })
    return provider
  }
  const provider = fill(server)
  fill(other)
  provider.invalidateCredentials('client')
  assert.equal(provider.clientInformation(), undefined, 'a forgotten registration is not sent again')
  assert.ok(provider.tokens(), 'the rest stays')
  provider.invalidateCredentials('tokens')
  assert.equal(provider.tokens(), undefined)
  provider.invalidateCredentials('verifier')
  assert.equal(provider.codeVerifier(), '')
  provider.invalidateCredentials('discovery')
  assert.equal(provider.discoveryState(), undefined)
  fill(server)
  provider.invalidateCredentials('all')
  assert.deepEqual([provider.clientInformation(), provider.tokens(), provider.codeVerifier(), provider.discoveryState()], [undefined, undefined, '', undefined])
  fill(server)
  auth.forget(server)
  const anew = auth.provider(server)
  assert.deepEqual([anew.clientInformation(), anew.tokens(), anew.codeVerifier(), anew.discoveryState()], [undefined, undefined, '', undefined])
  /* A connection that was open then gets no further with a sign-in, and what is still on its way for it is not kept. */
  assert.equal(provider.tokens(), undefined)
  for (const late of [
    () => provider.clientInformation({ issuer: 'https://as.example' }),
    () => provider.saveClientInformation({ client_id: 'late' }),
    () => provider.saveTokens({ access_token: 'late' }),
    () => provider.saveDiscoveryState({ authorizationServerUrl: 'https://as.example' }),
  ])
    assert.throws(late, { name: 'UnauthorizedError' })
  assert.deepEqual([anew.clientInformation(), anew.tokens(), anew.discoveryState()], [undefined, undefined, undefined])
  const otherProvider = auth.provider(other)
  assert.ok(otherProvider.clientInformation() && otherProvider.tokens(), 'another server keeps its own')
})

test('storageOr: the storage when the browser gives it, and one in memory when reading it throws', () => {
  const real = { length: 0, getItem: () => 'x', setItem() {}, removeItem() {}, key: () => null, clear() {} }
  assert.equal(
    lib.storageOr(() => real),
    real,
  )
  const inMemory = lib.storageOr(() => {
    throw new DOMException('The operation is insecure.', 'SecurityError')
  })
  inMemory.setItem('a', 1)
  assert.equal(inMemory.getItem('a'), '1')
  assert.equal(inMemory.length, 1)
  assert.equal(inMemory.key(0), 'a')
  inMemory.removeItem('a')
  assert.equal(inMemory.getItem('a'), null)
  assert.equal(lib.storageOr(() => null).getItem('x'), null)
})

test('OAuth leaves the page only when the page allows it (a button press), and says where it goes first', () => {
  const store = () => {
    const items = new Map()
    return {
      items,
      getItem: (key: string) => (items.has(key) ? items.get(key) : null),
      setItem: (key: string, value: string) => items.set(key, value),
      removeItem: (key: string) => items.delete(key),
    }
  }
  const local = store()
  let went = ''
  let allowed = false
  const told: string[] = []
  const page = {
    origin: 'https://a.example',
    pathname: '/',
    assign: (url: string) => {
      went = url
    },
  }
  const auth = oauthStore({
    kept: openKept({ prefix: 'p', local, session: store() }).kept,
    oauth: {},
    page,
    allowRedirect: () => allowed,
    onRedirect: (_server: unknown, url: string, leaving: boolean) => {
      told.push(leaving + ' ' + url)
    },
  })
  const server = { key: 'k', name: 'S', url: 'https://s.example/mcp' }
  const provider = auth.provider(server)
  /* The SDK asking by itself (a refused code, an expired token): nothing happens. */
  provider.state()
  provider.redirectToAuthorization('https://s.example/authorize')
  assert.equal(went, '')
  assert.equal(local.items.has('p:oauth'), false)
  assert.deepEqual(
    [...local.items.keys()].filter((key) => key.includes('state')),
    [],
    'the state made for a sign-in that was held is not kept',
  )
  assert.deepEqual(told, ['false https://s.example/authorize'], 'told that it was held')
  allowed = true
  provider.redirectToAuthorization('https://s.example/authorize')
  assert.equal(went, 'https://s.example/authorize')
  assert.deepEqual(told, ['false https://s.example/authorize', 'true https://s.example/authorize'])
  /* Only a web address is opened, whatever an authorization server's metadata names. */
  went = ''
  assert.throws(() => auth.provider(server).redirectToAuthorization('javascript:alert(1)'), {
    code: lib.SIGN_IN_ADDRESS,
    why: 'scheme',
    address: 'javascript:alert(1)',
  })
  assert.equal(went, '')
})

test('partsOf: tool content, resource contents, prompt messages', () => {
  assert.deepEqual(lib.partsOf({ content: [{ type: 'text', text: 'a' }] }), [{ type: 'text', text: 'a' }])
  assert.deepEqual(lib.partsOf({ contents: [{ uri: 'x', text: 'b' }] }), [{ uri: 'x', text: 'b' }])
  assert.deepEqual(lib.partsOf({ messages: [{ role: 'user', content: { type: 'text', text: 'c' } }] }), [{ role: 'user', type: 'text', text: 'c' }])
  assert.equal(lib.partsOf({}), null)
})

test('explainError: an authorization address the page did not leave for, said with its reason in English and Korean', () => {
  const stopped = (why: string, address: string) => Object.assign(new Error('x'), { code: lib.SIGN_IN_ADDRESS, why, address })
  const said = (why: string, address: string, lang: 'en' | 'ko') => lib.explainError(stopped(why, address), true, STRINGS[lang])
  assert.equal(
    said('http', 'http://192.168.0.1/authorize', 'en'),
    'The authorization server says to sign in at http://192.168.0.1/authorize, which is not an https address, so signing in stopped.',
  )
  assert.equal(
    said('private', 'https://router.local/apply', 'en'),
    'The authorization server says to sign in at https://router.local/apply, an address on a private network, and the server itself is not on one, so signing in stopped.',
  )
  assert.equal(
    said('named', 'https://a.example@b.example/', 'en'),
    'The authorization server says to sign in at https://a.example@b.example/. The part before @ is not the site it goes to, so signing in stopped.',
  )
  assert.equal(said('scheme', 'file:///a', 'en'), 'The authorization server says to sign in at file:///a, which is not a web address, so signing in stopped.')
  assert.equal(
    said('http', 'http://192.168.0.1/authorize', 'ko'),
    '인가 서버가 인증할 곳으로 알려 준 주소(http://192.168.0.1/authorize)가 https 주소가 아니어서 인증을 멈췄어요.',
  )
  assert.equal(
    said('private', 'https://router.local/apply', 'ko'),
    '인가 서버가 인증할 곳으로 알려 준 주소(https://router.local/apply)는 내부망 주소인데, 서버는 내부망에 있지 않아서 인증을 멈췄어요.',
  )
  assert.equal(
    said('named', 'https://a.example@b.example/', 'ko'),
    '인가 서버가 인증할 곳으로 알려 준 주소(https://a.example@b.example/)는 @ 앞부분이 실제로 가는 사이트가 아니어서 인증을 멈췄어요.',
  )
  assert.equal(said('scheme', 'file:///a', 'ko'), '인가 서버가 인증할 곳으로 알려 준 주소(file:///a)가 웹 주소가 아니어서 인증을 멈췄어요.')
  /* An address as long as a server likes is cut. */
  assert.ok(said('http', 'http://a.example/' + 'a'.repeat(5000), 'en').length < 500)
})

test('explainError: the sentence a person sees', () => {
  const ui = { failOauth: 'oauth', failDcr: 'dcr', failCors: 'cors', failAuth: 'auth', failTimeout: 'stopped after {v}', failClientMoved: 'was {a}, now {b}' }
  assert.equal(lib.explainError(Object.assign(new Error('x'), { name: 'AbortError' }), false, ui), 'Cancelled')
  assert.equal(lib.explainError(new TypeError('Failed to fetch'), true, ui), 'oauth')
  assert.equal(lib.explainError(new TypeError('Failed to fetch'), false, ui), 'cors')
  assert.equal(lib.explainError(new Error('does not support dynamic client registration'), true, ui), 'dcr')
  assert.equal(lib.explainError({ status: 401, message: 'no' }, false, ui), 'auth')
  assert.equal(lib.explainError(new Error('other'), false, ui), 'other')
  const timedOut = Object.assign(new Error('Request timed out'), { code: 'REQUEST_TIMEOUT', data: { timeout: 60000 } })
  assert.equal(lib.explainError(timedOut, false, ui), 'stopped after 60')
  assert.equal(lib.explainError(timedOut, true, ui), 'stopped after 60')
  assert.equal(lib.explainError(Object.assign(new Error('Request timed out'), { code: 'REQUEST_TIMEOUT' }), false, ui), 'Request timed out')
  const ended = Object.assign(new Error('The stream ended with no answer in it'), { code: 'STREAM_ENDED' })
  for (const oauth of [true, false]) assert.equal(lib.explainError(ended, oauth, { ...ui, failStreamEnded: 'ended' }), 'ended')
  /* A client made beforehand that a server asks to be sent to another authorization server: both are named, whatever else the error looks like. */
  const moved = Object.assign(new TypeError('Failed to fetch'), { code: 'CLIENT_MOVED', was: 'https://a.example', now: 'https://b.example' })
  assert.equal(lib.explainError(moved, true, ui), 'was https://a.example, now https://b.example')
})

test('the version sent in initialize is the package version', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(CLIENT_INFO.version, pkg.version)
})

test('the page carries nothing site specific', () => {
  for (const fileName of readdirSync(new URL('../src/', import.meta.url))) {
    const src = readFileSync(new URL('../src/' + fileName, import.meta.url), 'utf8')
    assert.ok(!/aljal|jmlabdev/i.test(src), fileName + ' mentions a site')
  }
})

test('isPrivateAddress: this computer and private networks, which a link must not make the page call by itself', () => {
  for (const url of [
    'http://localhost:3000/mcp',
    'http://app.localhost/mcp',
    'http://127.0.0.1:8080/mcp',
    'https://10.1.2.3/mcp',
    'http://172.16.0.1/mcp',
    'http://172.31.255.1/mcp',
    'http://192.168.0.10/mcp',
    'http://169.254.1.1/mcp',
    'http://printer.local/mcp',
    'http://[::1]:9000/mcp',
    'http://[fd00::1]/mcp',
    'http://0.0.0.0/mcp',
    'http://localhost./mcp',
    'http://127.0.0.1./mcp',
    'http://[::ffff:127.0.0.1]/mcp',
    'http://[::ffff:192.168.1.5]/mcp',
    'http://[fe80::1]/mcp',
    'http://[febf::1]/mcp',
    'http://[::]/mcp',
    'http://0.1.2.3/mcp',
    'http://2130706433/mcp',
    'https://intranet/mcp',
    'https://nas.lan/mcp',
    'https://router.home.arpa/mcp',
    'https://100.64.0.1/mcp',
    'https://100.127.255.1/mcp',
    'https://[::127.0.0.1]/mcp',
    'https://router.home/mcp',
    'https://wiki.corp/mcp',
    'https://db.intranet/mcp',
    'https://printer.private/mcp',
    'https://192.0.0.8/mcp',
    'https://198.18.0.1/mcp',
    'https://198.19.255.1/mcp',
    'https://[64:ff9b::a00:5]/mcp',
    'https://[::ffff:0:a00:5]/mcp',
  ])
    assert.equal(lib.isPrivateAddress(url), true, url)
  for (const url of [
    'https://example.com/mcp',
    'https://172.32.0.1/mcp',
    'https://11.0.0.1/mcp',
    'https://100.63.0.1/mcp',
    'https://100.128.0.1/mcp',
    'https://lan.example.com/mcp',
    'https://localhost.example.com/mcp',
    'https://example.com./mcp',
    'http://[::ffff:8.8.8.8]/mcp',
    'https://[64:ff9b::808:808]/mcp',
    'https://198.17.0.1/mcp',
    'https://198.20.0.1/mcp',
    'https://192.0.2.1/mcp',
    'https://my.homes/mcp',
    'https://home.example.com/mcp',
    'http://[fec0::1]/mcp',
    'http://[2001:db8::1]/mcp',
    'not a url',
  ])
    assert.equal(lib.isPrivateAddress(url), false, url)
})

test('isPrivateFromPublic: a private address asked for from a page on the internet, and from no page at all', () => {
  const publicPage = 'https://aljal.kr/miw'
  assert.equal(isPrivateFromPublic('http://localhost:3000/mcp', publicPage), true, 'this computer, from a public page')
  assert.equal(isPrivateFromPublic('http://192.168.0.10/mcp', publicPage), true, 'a private network, from a public page')
  assert.equal(isPrivateFromPublic('https://example.com/mcp', publicPage), false, 'an internet address')
  assert.equal(isPrivateFromPublic('http://localhost:3000/mcp', 'http://localhost:8787/'), false, 'a page on this computer itself')
  assert.equal(isPrivateFromPublic('http://10.0.0.5/mcp', 'http://192.168.0.2/inspector'), false, 'a page on a private network')
  assert.equal(isPrivateFromPublic('http://localhost:3000/mcp', null), false, 'no page, as in Node')
  assert.equal(isPrivateFromPublic('http://localhost:3000/mcp'), false, 'Node has no location, so the default is no page')
})

test('isLoopbackAddress: this computer alone, which whoever else opens it reaches on their own computer', () => {
  for (const url of [
    'http://localhost:3000/mcp',
    'http://app.localhost/mcp',
    'http://localhost./mcp',
    'http://127.0.0.1:8080/mcp',
    'http://127.1.2.3/mcp',
    'http://0.0.0.0/mcp',
    'http://[::1]:9000/mcp',
    'http://[::]/mcp',
    'http://[::ffff:127.0.0.1]/mcp',
    'http://2130706433/mcp',
  ])
    assert.equal(lib.isLoopbackAddress(url), true, url)
  for (const url of [
    'https://10.1.2.3/mcp',
    'http://192.168.0.10/mcp',
    'http://172.16.0.1/mcp',
    'http://printer.local/mcp',
    'http://office.internal/mcp',
    'http://[fd00::1]/mcp',
    'https://example.com/mcp',
    'https://localhost.example.com/mcp',
    'not a url',
  ]) {
    assert.equal(lib.isLoopbackAddress(url), false, url)
  }
  assert.equal(lib.isPrivateAddress('http://office.internal/mcp'), true, 'a private network is private, though not this computer')
})

test('revisionNote: what to say about a revision, and what this inspector uses that an older one lacks', () => {
  assert.deepEqual(lib.revisionNote('2026-07-28'), { level: 'current', missing: [] })
  assert.deepEqual(lib.revisionNote('2025-11-25'), { level: 'info', missing: [] })
  assert.deepEqual(lib.revisionNote('2025-06-18'), { level: 'warn', missing: [] }, 'older, but with everything used here')
  assert.deepEqual(lib.revisionNote('2025-03-26'), { level: 'warn', missing: ['elicitation', 'titles'] })
  assert.deepEqual(lib.revisionNote('2024-11-05'), { level: 'warn', missing: ['elicitation', 'titles', 'annotations', 'completions'] })
  assert.deepEqual(lib.revisionNote(undefined), { level: null, missing: [] })
  /* Each thing named has its words in both languages. */
  for (const lang of ['en', 'ko'] as const)
    for (const key of [
      'featElicitation',
      'featTitles',
      'featAnnotations',
      'featCompletions',
      'protoCurrent',
      'protoEarlier',
      'protoOld',
      'protoInfo',
      'protoWarn',
      'protoWarnNone',
      'pingModern',
    ])
      assert.ok(STRINGS[lang][key], lang + ' ' + key)
  assert.match(STRINGS.ko.featAnnotations, /되돌릴 수 없는/)
  assert.doesNotMatch(STRINGS.ko.featAnnotations, /파괴/)
})

test('buttons and the status are in the page language, and names from the MCP specification stay in English', () => {
  const words = ['tabDebug', 'btnRun', 'btnGet', 'btnRead', 'btnCancel', 'btnShare', 'btnSubscribe', 'btnUnsubscribe', 'btnReconnect', 'btnSaveReconnect']
  words.push('btnAccept', 'btnDecline', 'btnOpen', 'btnSend', 'statusConnected', 'statusFailed', 'statusIdle', 'cancelled', 'pingFailed')
  for (const key of words) {
    assert.equal(typeof STRINGS.en[key], 'string', 'en ' + key)
    assert.match(STRINGS.ko[key], /[가-힣]/, 'ko ' + key)
  }
  assert.deepEqual(
    ['tabDebug', 'btnRun', 'btnSend', 'btnDecline', 'statusConnected'].map((key) => STRINGS.ko[key]),
    ['디버그', '실행', '보내기', '거절', '연결됨'],
  )
  /* Primitives, features, fields shown as headings and values from the protocol: the same words in Korean. */
  const spec = [
    'tabTools',
    'tabPrompts',
    'tabResources',
    'btnPing',
    'askTitle',
    'sampleTitle',
    'logLevel',
    'pingMs',
    'instructions',
    'structured',
    'sampleSystem',
  ]
  for (const key of spec) assert.equal(STRINGS.ko[key], STRINGS.en[key], key)
  assert.deepEqual(
    spec.map((key) => lib.fillWords(STRINGS.en[key], { v: 'x' })),
    ['Tools', 'Prompts', 'Resources', 'Ping', 'Elicitation: x', 'Sampling: x', 'log: x', 'Ping x ms', 'Instructions', 'Structured content', 'System prompt'],
  )
  /* English keeps the words it always had. */
  assert.deepEqual(
    ['tabDebug', 'btnRun', 'btnSaveReconnect', 'statusIdle', 'cancelled'].map((key) => STRINGS.en[key]),
    ['Debug', 'Run', 'Save & reconnect', 'Not connected', 'Cancelled'],
  )
  /* A Korean sentence names the button by the word it has in Korean. */
  for (const key of ['shareToolNote', 'arriveTool', 'arriveToolFilled', 'askUrl']) assert.doesNotMatch(STRINGS.ko[key], /\b(Run|Open)\b/, key)
  assert.equal(DEBUG_STRINGS.ko.showDebug, '디버그에서 보기')
  assert.equal(lib.explainError(Object.assign(new Error('x'), { name: 'AbortError' }), false, STRINGS.ko), '취소했어요.')
})

test('the line above a form explains * in both languages, and a required field is called required', () => {
  /* The form shows "* " then this text. */
  assert.equal('* ' + STRINGS.en.requiredNote, '* indicates a required field.')
  assert.equal('* ' + STRINGS.ko.requiredNote, '* 표시는 필수 입력 항목이에요.')
  assert.equal(STRINGS.en.required, 'required')
  assert.equal(STRINGS.ko.required, '필수')
})

test("progressText: the SDK's own sentence in the page's language, a server's message as it came", () => {
  const sdk = (round: number) => ({ progress: round, message: `Fulfilling input required by 'tools/call' (round ${round})` })
  assert.equal(progressText(sdk(1), STRINGS.en), 'Asking… The server asked for more before it answers (1)')
  assert.equal(progressText(sdk(2), STRINGS.ko), STRINGS.ko.asking + ' 서버가 답하기 전에 더 물어봤어요 (2번째)')
  assert.equal(progressText({ progress: 2, total: 5, message: 'step 2 of 5' }, STRINGS.ko), STRINGS.ko.asking + ' 2 / 5, step 2 of 5')
  assert.equal(progressText({ progress: 3 }, STRINGS.en), 'Asking… 3')
  /* Only the sentence of the SDK, whole and with its own round. */
  for (const message of ["Fulfilling input required by 'tools/call' (round 9)", "Fulfilling input required by 'tools/call' (round 1), then more", 'Fulfilling'])
    assert.equal(progressText({ progress: 1, message }, STRINGS.en), 'Asking… 1, ' + message)
})

test('pretty: JSON objects and arrays indented, and anything indenting would change left as it came', () => {
  assert.equal(pretty('{"a":1,"b":[2,"x"]}'), '{\n  "a": 1,\n  "b": [\n    2,\n    "x"\n  ]\n}')
  for (const text of ['{"id":12345678901234567890}', '{"price":1.50}', '{"n":1e3}', '"abc"', '1.50', '42', 'true', 'null', 'plain text', '{broken'])
    assert.equal(pretty(text), text, text)
  /* A number inside a string does not count: the string stays as it is. */
  assert.equal(pretty('{"s":"1.50","n":2}'), '{\n  "s": "1.50",\n  "n": 2\n}')
  assert.equal(pretty('{"s":"say \\"1.50\\"","n":2}'), '{\n  "s": "say \\"1.50\\"",\n  "n": 2\n}')
  /* More than can be gone through: lists in lists, and megabytes in one string. */
  const deep = '['.repeat(60000) + ']'.repeat(60000)
  const long = JSON.stringify({ log: 'line \\ "\n'.repeat(1200000) })
  for (const text of [deep, long]) assert.ok(pretty(text) === text, 'left as it came')
})

test('the form messages for a bad value have their words in both languages', () => {
  for (const lang of ['en', 'ko'] as const) for (const key of ['badNum', 'badBool', 'badJson', 'missing']) assert.ok(STRINGS[lang][key], lang + ' ' + key)
})

test('a share button turned off says why in both languages', () => {
  assert.equal(STRINGS.en.shareWhen, 'Sharing turns on once this server connects here')
  assert.equal(STRINGS.ko.shareWhen, '이 서버가 여기서 연결되면 공유할 수 있어요')
})

test('no text on screen speaks of a README: where a badge is put is for the project README to show', () => {
  for (const table of [STRINGS, ADD_TO_AI_STRINGS, DEBUG_STRINGS]) assert.doesNotMatch(JSON.stringify(table), /readme|리드미/i)
})

test('every text in English has its Korean, and the other way round, in the inspector, the debugger and the Add to AI popup', () => {
  const keyPaths = (value: unknown, prefix = ''): string[] =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.entries(value).flatMap(([key, inner]) => keyPaths(inner, prefix + key + '.'))
      : [prefix.slice(0, -1)]
  for (const [part, table] of Object.entries({ inspector: STRINGS, debugger: DEBUG_STRINGS, addToAi: ADD_TO_AI_STRINGS })) {
    const english = keyPaths(table.en).sort()
    assert.ok(english.length > 50, part)
    assert.deepEqual(keyPaths(table.ko).sort(), english, part)
  }
  assert.ok(ADD_TO_AI_STRINGS.ko.retry && ADD_TO_AI_STRINGS.en.retry)
})

test('Korean text says 인증 for signing in to a server, never 로그인, in the inspector, the debugger and the Add to AI popup', () => {
  /* The site's wording: 인증. Every Korean string of the three parts is checked, nested ones too. */
  const all = (value: unknown): string[] => (typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(all) : [])
  for (const fileName of ['strings.js', 'debug-strings.js', 'add-to-ai-strings.js']) {
    const src = readFileSync(new URL('../src/' + fileName, import.meta.url), 'utf8')
    assert.doesNotMatch(src, /로그인/, fileName)
  }
  assert.equal(STRINGS.ko.needSignIn, '인증 필요')
  assert.ok(all(STRINGS.ko).length > 50)
})

test('no em dash, en dash or middle dot in any file of the project (the project writes without them)', () => {
  const binary = /\.(png|jpe?g|gif|ico|woff2?)$/i
  const files = execFileSync('git', ['ls-files'], { cwd: new URL('..', import.meta.url), encoding: 'utf8' })
    .split('\n')
    .filter((filePath) => filePath && !binary.test(filePath))
  assert.ok(files.includes('README.md') && files.includes('src/app.js') && files.includes('test/lib.test.ts'))
  for (const filePath of files) {
    const text = readFileSync(new URL('../' + filePath, import.meta.url), 'utf8')
    const hit = /[\u2014\u2013\u00b7]/.exec(text)
    assert.equal(hit, null, filePath + ': ' + (hit ? JSON.stringify(text.slice(Math.max(0, hit.index - 30), hit.index + 30)) : ''))
  }
})

test('the README fits whole in what the npm registry keeps of it', () => {
  /* The registry keeps about the first 65,536 characters of a README in what it answers for a package, which `npm view` and other sites read. What is for a page of your own is in docs/. */
  assert.ok(readFileSync(new URL('../README.md', import.meta.url)).length < 64000)
})

test('a link in the README or a doc goes to a file that is there, and to a part that the file has', () => {
  const root = new URL('..', import.meta.url)
  const docs = readdirSync(new URL('docs', root)).filter((name) => name.endsWith('.md'))
  const pages = ['README.md', 'CONTRIBUTING.md', 'SECURITY.md', 'AGENTS.md', ...docs.map((name) => 'docs/' + name)]
  assert.ok(pages.includes('docs/embed.md') && pages.includes('docs/components.md') && pages.includes('docs/links.md'))
  const read = (page: string) => readFileSync(new URL(page, root), 'utf8')
  const prose = (page: string) => read(page).replace(/```[\s\S]*?```/g, '')
  /* The part a heading gets on GitHub: lower case, its signs dropped, a hyphen for each space. An <a id> names one too. */
  const partOf = (heading: string) =>
    heading
      .replace(/<[^>]+>|`/g, '')
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N} _-]/gu, '')
      .replace(/ /g, '-')
  const partsOf = (page: string) => [
    ...[...prose(page).matchAll(/^#+\s+(.+)$/gm)].map((found) => partOf(found[1])),
    ...[...read(page).matchAll(/id="([^"]+)"/g)].map((found) => found[1]),
  ]
  const parts = new Map(pages.map((page) => [page, new Set(partsOf(page))]))
  let checked = 0
  for (const page of pages) {
    const links = [...prose(page).matchAll(/\]\(([^)\s]+)\)|(?:href|src)="([^"]+)"/g)].map((found) => found[1] ?? found[2])
    for (const link of links.filter((each) => !/^(https?|mailto):/.test(each))) {
      const [path, part] = link.split('#')
      const target = path ? new URL(path, new URL(page, root)) : new URL(page, root)
      assert.ok(existsSync(target), page + ': no file for ' + link)
      const known = parts.get(target.href.slice(root.href.length))
      if (part && known) assert.ok(known.has(part), page + ': no part for ' + link)
      checked += 1
    }
  }
  assert.ok(checked > 100, String(checked))
})

test('a header value is written into its example: which part, what counts as written, and nothing twice', () => {
  assert.equal(headerExample('Authorization', ''), 'Bearer <token>')
  assert.equal(headerExample(' authorization ', ''), 'Bearer <token>')
  assert.equal(headerExample('x-api-key', ''), '<token>')
  assert.equal(headerExample('x-api-key', 'Key <API_KEY>'), 'Key <API_KEY>')

  assert.deepEqual(blankOf('Bearer <token>'), { start: 7, end: 14 })
  assert.deepEqual(blankOf('token=<KEY>;v=1'), { start: 6, end: 11 })
  for (const example of ['<token>', 'application/json', '', '<>']) assert.equal(blankOf(example), null, 'nothing to fill in: ' + example)

  for (const value of ['Bearer <token>', ' Bearer <token> ', 'Bearer ', 'Bearer', '', '  ']) assert.equal(withoutExample(value, 'Bearer <token>'), '', value)
  assert.equal(withoutExample(' Bearer abc ', 'Bearer <token>'), 'Bearer abc')
  assert.equal(withoutExample('abc', 'Bearer <token>'), 'abc', 'a value of another shape is kept')
  assert.equal(withoutExample('<token>', '<token>'), '')
  assert.equal(withoutExample('abc', '<token>'), 'abc')

  assert.equal(withoutRepeat('Bearer Bearer abc', 'Bearer <token>'), 'Bearer abc')
  assert.equal(withoutRepeat('Bearer bearer abc', 'Bearer <token>'), 'Bearer abc')
  assert.equal(withoutRepeat('Bearer abc', 'Bearer <token>'), 'Bearer abc')
  assert.equal(withoutRepeat('Bearer Bearerabc', 'Bearer <token>'), 'Bearer Bearerabc', 'a token that only starts alike')
  assert.equal(withoutRepeat('aa', '<token>'), 'aa')
})

test('a header value the registry gives as a template keeps its words around the blank, in braces with or without a $', () => {
  assert.equal(withBlanks('Bearer {agent_key}'), 'Bearer <agent_key>')
  assert.equal(withBlanks('Bearer ${AGENT_KEY}'), 'Bearer <AGENT_KEY>')
  assert.equal(withBlanks('{key}.eu'), '<key>.eu')
  assert.equal(withBlanks('Basic {user}:{pass}'), 'Basic <user>:<pass>')
  for (const plain of ['', 'application/json', '{}', '{', 'a}{b']) assert.equal(withBlanks(plain), plain, 'no variable in it: ' + plain)
  assert.equal(withBlanks(undefined), '')

  const cardOf = (value?: string) =>
    lib.registryCard({
      name: 'io.x/agent',
      remotes: [{ type: 'streamable-http', url: 'https://agent.example/mcp', headers: [{ name: 'Authorization', value, isRequired: true, isSecret: true }] }],
    })!
  assert.equal(cardOf('Bearer {agent_key}').needs[0].example, 'Bearer <agent_key>')
  assert.equal(cardOf('Bearer {agent_key}').hintValue, 'Bearer <agent_key>')
  assert.equal(cardOf('Bearer ${AGENT_KEY}').needs[0].example, 'Bearer <AGENT_KEY>')
  assert.equal(cardOf().needs[0].example, '')
  /* A server saved before, or one a site lists itself, still has the template as it was written. */
  assert.equal(headerExample('Authorization', 'Bearer {agent_key}'), 'Bearer <agent_key>')
  assert.deepEqual(blankOf(headerExample('X-Key', 'Key {key};v=1')), { start: 4, end: 9 })
})

test('addressToOpen: https opens, http only on this computer, and the host is split out as the browser would go there', () => {
  assert.deepEqual(lib.addressToOpen('https://billing.example.com/connect?session=9f2c'), {
    href: 'https://billing.example.com/connect?session=9f2c',
    openable: true,
    before: 'https://',
    host: 'billing.example.com',
    after: '/connect?session=9f2c',
    named: false,
    punycode: false,
  })
  assert.equal(lib.addressToOpen('https://bank.example@evil.example/x').host, 'evil.example', 'a name before @ is not the host')
  assert.equal(lib.addressToOpen('https://bank.example@evil.example/x').before, 'https://bank.example@')
  assert.equal(lib.addressToOpen('https://bank.example@evil.example/x').named, true)
  assert.equal(lib.addressToOpen('https://user:pw@evil.example/x').named, true)
  assert.equal(lib.addressToOpen('https://аpple.example/').host, 'xn--pple-43d.example', 'a look-alike letter shows as what it is')
  for (const url of ['http://billing.example.com/', 'javascript:alert(1)', 'data:text/html,x', 'file:///etc/hosts', 'ftp://a.example/', 'not an address'])
    assert.equal(lib.addressToOpen(url).openable, false, url)
  for (const url of ['javascript:alert(1)', 'not an address']) {
    const shown = lib.addressToOpen(url)
    assert.equal(shown.before + shown.host + shown.after, url)
  }
  for (const url of [
    'http://localhost:3000/a',
    'http://LOCALHOST/',
    'http://app.localhost/',
    'http://127.0.0.1:8080/',
    'http://127.255.0.9/',
    'http://127.1/',
    'http://[::1]:9/',
  ])
    assert.equal(lib.addressToOpen(url).openable, true, url)
  for (const url of [
    'http://0.0.0.0/',
    'http://[::]/',
    'http://[::ffff:127.0.0.1]/',
    'http://192.168.0.1/',
    'http://10.0.0.1/',
    'http://intranet/',
    'http://localhost.evil.example/',
    'http://notlocalhost/',
    'http://127.0.0.1.evil.example/',
    'http://localhost@evil.example/',
    'http://127.0.0.1:80@evil.example/',
    'ws://localhost/',
    'ftp://localhost/',
  ])
    assert.equal(lib.addressToOpen(url).openable, false, url)
})

test('addressToOpen: a host with letters from outside a to z is marked, wherever in the name they are', () => {
  for (const url of ['https://аpple.example/', 'https://xn--pple-43d.example/', 'https://shop.XN--PPLE-43D.example/', 'https://예시.한국/'])
    assert.equal(lib.addressToOpen(url).punycode, true, url)
  for (const url of ['https://apple.example/', 'https://a.example/xn--pple-43d', 'https://my-xn--pple.example/', 'javascript:"xn--"', 'not an address', ''])
    assert.equal(lib.addressToOpen(url).punycode, false, url)
})

test('looksLikeCredential: passwords and tokens by name, not a count of tokens', () => {
  for (const name of ['password', 'Passwd', 'token', 'api_key', 'apiKey', 'API-Key', 'github_token', 'clientSecret', 'privateKey', 'credential'])
    assert.equal(lib.looksLikeCredential(name), true, name)
  for (const name of ['name', 'city', 'max_tokens', 'maxTokens', 'key', 'code']) assert.equal(lib.looksLikeCredential(name), false, name)
})

test('webAddress: a resource link opens as a link only at an http(s) address', () => {
  assert.equal(webAddress('https://docs.example.com/functions'), 'https://docs.example.com/functions')
  assert.equal(webAddress('http://localhost:3000/a'), 'http://localhost:3000/a')
  for (const uri of ['file:///data/report.csv', 'javascript:alert(1)', 'data:text/html,x', 'test://clock', 'not an address', '', undefined])
    assert.equal(webAddress(uri as string), '', String(uri))
  /* Nor at one that would not go where it reads: a name before its host, or a host with letters from outside a to z. */
  for (const uri of [
    'https://docs.example.com@other.example/functions',
    'https://user:word@other.example/',
    'https://d\u043Ecs.example.com/functions',
    'https://xn--dcs-8cd.example.com/',
  ])
    assert.equal(webAddress(uri), '', uri)
})

test('structuredShown: indented, its lines counted, and folded past twenty lines', () => {
  assert.deepEqual(structuredShown({ total: 42 }), { text: '{\n  "total": 42\n}', lines: 3, folded: false })
  const listOf = (length: number) => structuredShown({ list: Array.from({ length }, (_, index) => index) })
  assert.deepEqual([listOf(16).lines, listOf(16).folded], [20, false], 'twenty lines stay open')
  assert.deepEqual([listOf(17).lines, listOf(17).folded], [21, true])
})

test('fillWords: places are filled as given, a $ in a value is not a pattern, and a place with no value stays', () => {
  assert.equal(lib.fillWords('{n} left: {list}', { n: 2, list: 'a, b' }), '2 left: a, b')
  assert.equal(lib.fillWords('at {v}.', { v: "http://localhost/x?a=$&b=$'" }), "at http://localhost/x?a=$&b=$'.")
  assert.equal(lib.fillWords('{v} and {other}', { v: 0 }), '0 and {other}')
})

test('every Korean string has the places of its English one, and the ones a person reads are in Korean', () => {
  const places = (text: string) => [...new Set(text.match(/\{\w+\}/g) || [])].sort().join()
  for (const [name, set] of Object.entries({ inspector: STRINGS, addToAi: ADD_TO_AI_STRINGS, debug: DEBUG_STRINGS })) {
    const en = set.en as Record<string, unknown>
    const ko = set.ko as Record<string, unknown>
    assert.deepEqual(Object.keys(ko).sort(), Object.keys(en).sort(), name + ': the same keys')
    for (const key of Object.keys(en)) {
      if (typeof en[key] !== 'string') continue
      assert.equal(places(ko[key] as string), places(en[key] as string), name + '.' + key + ': the same places to fill')
    }
  }
  /* The words added in 0.1.2 that no browser test reads in Korean. */
  const hangul = /[가-힣]/
  for (const key of [
    'askUrlNotHttps',
    'askUrlWaiting',
    'askUrlOpened',
    'shareNoValues',
    'shareLeftOut',
    'shareMarked',
    'arriveTool',
    'arriveToolMissing',
    'arriveWait',
    'arriveToFields',
    'keyNeeded',
    'headerHelp',
    'oneHeader',
    'failRestarted',
    'labelItems',
    'labelLogLevel',
    'labelServerUrl',
    'labelAuth',
    'labelAsk',
  ])
    assert.match(String({ ...ADD_TO_AI_STRINGS.ko, ...DEBUG_STRINGS.ko, ...STRINGS.ko }[key]), hangul, key)
})

test('holdPage: the page stays still behind popups, kept for the last one open, and its scroll bar room kept', async () => {
  const { holdPage } = await import('../src/page-hold.js')
  const { ICON_PATHS } = await import('../src/icons.js')
  for (const name of ['github', 'gitlab', 'code']) assert.ok(ICON_PATHS[name as keyof typeof ICON_PATHS], name + ' is drawn')
  const pageOf = (barWidth: number) => {
    const root = { clientWidth: 1000 - barWidth, style: { overflow: 'auto', scrollbarGutter: '' } }
    return { documentElement: root, defaultView: { innerWidth: 1000 } } as unknown as Document
  }
  const page = pageOf(15)
  const first = holdPage(page)
  assert.deepEqual([page.documentElement.style.overflow, page.documentElement.style.scrollbarGutter], ['hidden', 'stable'])
  const second = holdPage(page)
  first()
  first()
  assert.equal(page.documentElement.style.overflow, 'hidden', 'held while one is still open, and a release counts once')
  second()
  assert.deepEqual([page.documentElement.style.overflow, page.documentElement.style.scrollbarGutter], ['auto', ''])
  const overlay = pageOf(0)
  holdPage(overlay)()
  const release = holdPage(overlay)
  assert.equal(overlay.documentElement.style.scrollbarGutter, '', 'no room is kept for a scroll bar that takes none')
  release()
  assert.doesNotThrow(() => holdPage(null as unknown as Document)())
})

test('layoutOf: the blocks to show, in order, from an array or the attribute text', () => {
  assert.deepEqual(lib.layoutOf(undefined), ['servers', 'add', 'mine', 'recent', 'registry'])
  assert.deepEqual(lib.layoutOf(null), lib.LAYOUT)
  assert.deepEqual(lib.layoutOf(['registry', 'servers']), ['registry', 'servers'])
  assert.deepEqual(lib.layoutOf(' servers, add  registry '), ['servers', 'add', 'registry'], 'spaces or commas')
  assert.deepEqual(lib.layoutOf(['add', 'nope', 'add', 'mine']), ['add', 'mine'], 'unknown names and repeats are dropped')
  assert.deepEqual(lib.layoutOf([]), [], 'nothing shows but the inspector')
  assert.deepEqual(lib.layoutOf(undefined, { registry: false }), ['servers', 'add', 'mine', 'recent'], 'registry: false leaves it out')
  assert.deepEqual(lib.layoutOf('registry add', { registry: false }), ['add'])
})

test('pinnedServers: a list or { servers }, each with an http(s) address, a key and a name', () => {
  const list = [
    { name: 'Docs', url: 'https://docs.example/mcp' },
    { key: 'k', url: 'https://k.example/mcp', desc: 'kept' },
    { name: 'No address' },
    { url: 'javascript:alert(1)' },
    null,
    'https://text.example/mcp',
  ]
  const want = [
    { name: 'Docs', url: 'https://docs.example/mcp', key: 'https://docs.example/mcp' },
    { key: 'k', url: 'https://k.example/mcp', desc: 'kept', name: 'k.example' },
  ]
  assert.deepEqual(lib.pinnedServers(list), want)
  assert.deepEqual(lib.pinnedServers({ servers: list }), want)
  for (const nothing of [null, undefined, {}, 'text', 3, { servers: 'x' }]) assert.deepEqual(lib.pinnedServers(nothing), [])
})

test('the Korean words of the page end in one polite form, and no text has a long dash or a middle dot', () => {
  const textsIn = (value: unknown): string[] =>
    typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(textsIn) : []
  for (const strings of [STRINGS, ADD_TO_AI_STRINGS, DEBUG_STRINGS, CARD_STRINGS]) {
    assert.deepEqual(
      textsIn(strings.ko).filter((text) => /니다/.test(text)),
      [],
    )
    assert.deepEqual(
      textsIn(strings).filter((text) => /[\u2014\u2013\u00b7]/.test(text)),
      [],
    )
  }
})

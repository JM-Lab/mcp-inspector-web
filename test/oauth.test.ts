/*
 * Signing in from start to end with the inspector's own store (src/oauth.js), connection and SDK, against an authorization server as
 * strict as a real one (test/support/oauth-lab.ts). Browser storage and the page are stand-ins: a tab here is a store with the
 * localStorage of the browser and a sessionStorage of its own.
 */
import { createHash } from 'node:crypto'
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { openKept } from '../src/kept.js'
import { Conn } from '../src/conn.js'
import { failureText } from '../src/debug.js'
import { explainError } from '../src/lib.js'
import { clearSignIn } from '../src/oauth-revoke.js'
import { oauthStore, PENDING_MAX_MS, whyNotLeaveFor } from '../src/oauth.js'
import { STRINGS } from '../src/strings.js'
import { createTrace, judge, toLog } from '../src/trace.js'
import { oauthLab } from './support/oauth-lab.ts'
import { startMcpServer } from './support/mcp-server.ts'

const lab = oauthLab()
let base = ''
let stop = () => {}
before(async () => {
  const started = await startMcpServer({ route: lab.route })
  base = started.base
  stop = started.close
})
after(() => stop())
beforeEach(() => lab.reset())

const SITE = 'https://inspector.example'
type Server = { key: string; name: string; url: string; [setting: string]: unknown }
const labServer = (more: Record<string, unknown> = {}): Server => ({ key: 'lab', name: 'Lab', url: base + '/lab-mcp', ...more })

const storage = () => {
  const items = new Map<string, string>()
  return {
    items,
    get length() {
      return items.size
    },
    key: (index: number) => [...items.keys()][index] ?? null,
    getItem: (key: string) => (items.has(key) ? items.get(key)! : null),
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  }
}
type Storage = ReturnType<typeof storage>
const keptTokens = (session: Storage, server: Server) => JSON.parse(session.getItem('p:tokens:' + server.url) || 'null')

/* One tab of the browser that keeps `local`: a page at `pathname`, which leaves only while a press is under way. */
function openTab(local: Storage, { pathname = '/', session = storage(), oauth = {} as Record<string, unknown> } = {}) {
  /* Every address the page left for since the last press. */
  const went: string[] = []
  let pressed = false
  const auth = oauthStore({
    kept: openKept({ prefix: 'p', local, session }).kept,
    oauth,
    page: { origin: SITE, pathname, assign: (url: string) => void went.push(url) },
    allowRedirect: () => pressed,
  })
  const tab = {
    auth,
    session,
    went,
    /** The sign-in button: the address the page left for, or '' when it stayed (signed in with no need to leave, or stopped). */
    async press(server: Server, { anew = false } = {}) {
      went.length = 0
      pressed = true
      auth.startSignIn(server, { anew })
      const conn = newConnOf(auth, server)
      await conn.connect({ oauth: true, anew }).catch(() => {})
      pressed = false
      conn.close()
      return { address: went[0] || '', error: conn.error, conn }
    },
    /** Connecting by itself, as a tab does when it opens a server it has tokens for. */
    async connect(server: Server) {
      const conn = newConnOf(auth, server)
      await conn.connect().catch(() => {})
      return conn
    },
    /** The page the authorization server sends back to, in this tab: a store of its own, as after a reload. */
    async comeBack(server: Server, query: URLSearchParams) {
      const returned = openTab(local, { pathname, session, oauth })
      const pending = returned.auth.takePending(Date.now(), query.get('state'))
      const conn = newConnOf(returned.auth, server)
      if (pending) conn.trace.returned(query, pending.expected)
      if (pending) await conn.connect({ oauth: true, callback: query }).catch(() => {})
      returned.auth.clearVerifier(server)
      return { pending, conn, tab: returned }
    },
    /** All of it: pressed, allowed, back and connected. */
    async signIn(server: Server) {
      const { address, error } = await tab.press(server)
      assert.ok(address, 'left for the authorization page: ' + error)
      const back = await lab.follow(address)
      const result = await tab.comeBack(server, back.query)
      assert.equal(result.conn.state, 'connected', result.conn.error)
      result.conn.close()
      return result.tab
    },
  }
  return tab
}
const newConnOf = (auth: ReturnType<typeof oauthStore>, server: Server) =>
  new Conn(server, {
    authProvider: (asked: Server) => auth.provider(asked),
    hasTokens: (asked: Server) => auth.hasTokens(asked),
    explain: (error: Error, inOauth: boolean) => explainError(error, inOauth, STRINGS.en),
  })

test('signing in, from the press to the first answer, registers once and leaves nothing of the round trip behind', async () => {
  const local = storage()
  const server = labServer()
  const tab = openTab(local)
  const signedIn = await tab.signIn(server)
  assert.equal(lab.askedFor('/register').length, 1)
  assert.ok(signedIn.auth.hasTokens(server))
  assert.deepEqual([...local.items.keys()], ['p:client:' + server.url], 'only the registered client stays')
})

test('secretsOf: the tokens of a sign-in, to hide them by, and nothing where nobody signed in', async () => {
  const server = labServer()
  const tab = openTab(storage())
  assert.deepEqual(tab.auth.secretsOf(server), [])
  const signedIn = await tab.signIn(server)
  const { accessToken, refreshToken } = signedIn.auth.signedIn(server)!
  const secrets = signedIn.auth.secretsOf(server)
  assert.ok(accessToken && secrets.includes(accessToken))
  if (refreshToken) assert.ok(secrets.includes(refreshToken))
  assert.ok(secrets.every((secret: unknown) => typeof secret === 'string' && secret))
  assert.deepEqual(signedIn.auth.secretsOf(labServer({ key: 'other', url: base + '/other-mcp' })), [], 'another server has none of them')
})

test('a 401 in another tab leaves the sign-in under way in the first one as it was', async () => {
  const local = storage()
  const server = labServer()
  /* The other tab signed in before, and its tokens are no longer good. */
  const other = await openTab(local).signIn(server)
  lab.expire()
  lab.refreshTokens.clear()

  const first = openTab(local)
  const { address } = await first.press(server)
  assert.ok(address)
  const waiting = new Map(local.items)
  /* The SDK asks for a sign-in by itself in the other tab, which does not leave: nothing was pressed there. */
  const stale = await other.connect(server)
  assert.equal(stale.state, 'failed')
  assert.equal(stale.needAuth, true)
  assert.deepEqual(new Map(local.items), waiting, 'what the first tab waits with is as it was')

  const back = await lab.follow(address)
  const result = await first.comeBack(server, back.query)
  assert.equal(result.conn.state, 'connected', result.conn.error)
  result.conn.close()
})

test('a client the authorization server forgets in another tab does not take the one of the sign-in under way', async () => {
  const local = storage()
  const server = labServer()
  const other = await openTab(local).signIn(server)
  const first = openTab(local)
  const { address } = await first.press(server)
  /* In the other tab the authorization server refuses the client, and the SDK drops it. */
  other.auth.provider(server).invalidateCredentials('all')
  assert.equal(local.getItem('p:client:' + server.url), null)
  const back = await lab.follow(address)
  const result = await first.comeBack(server, back.query)
  assert.equal(result.conn.state, 'connected', result.conn.error)
  result.conn.close()
})

test('a code that comes back with another state is not taken, and the sign-in it does not belong to goes on', async () => {
  const local = storage()
  const server = labServer()
  const tab = openTab(local)
  const { address } = await tab.press(server)
  assert.equal((await tab.comeBack(server, new URLSearchParams({ code: 'x', state: 'not-ours' }))).pending, null)
  const back = await lab.follow(address)
  const result = await tab.comeBack(server, back.query)
  assert.equal(result.conn.state, 'connected', result.conn.error)
  result.conn.close()
  assert.equal((await tab.comeBack(server, back.query)).pending, null, 'and it is used once')
})

test('removing a server drops its sign-in under way, and another server keeps its own', async () => {
  const local = storage()
  const server = labServer()
  const tab = openTab(local)
  const { address } = await tab.press(server)
  assert.ok(local.getItem('p:oauth'))
  tab.auth.forget({ key: 'o', name: 'Other', url: base + '/other-mcp' })
  assert.ok(local.getItem('p:oauth'), 'another server removed: still under way')
  tab.auth.forget(server)
  assert.deepEqual([...local.items.keys()], [])
  const back = await lab.follow(address)
  assert.equal((await tab.comeBack(server, back.query)).pending, null, 'a code that comes back after it is not taken')

  /* A server pushed off the end of the list: its sign-in goes, and the client it registered stays for the next time. */
  await tab.press(server)
  tab.auth.dropSignIn(server)
  assert.deepEqual([...local.items.keys()], ['p:client:' + server.url])
})

test('two requests refused at once in one press: the page leaves once, and that sign-in is finished', async () => {
  lab.opensFirst = true
  const server = labServer()
  for (let times = 0; times < 5; times++) {
    const local = storage()
    const tab = openTab(local)
    const { address, error } = await tab.press(server)
    assert.ok(address, error)
    /* The run that did not leave goes on for a moment: what it brings does not touch what waits for the way back. */
    const waiting = new Map(local.items)
    await new Promise((done) => setTimeout(done, 50))
    assert.deepEqual([tab.went.length, new Map(local.items)], [1, waiting])
    const asked = new URL(address).searchParams
    const pending = JSON.parse(local.getItem('p:oauth')!)
    assert.deepEqual([pending.state, pending.client.client_id], [asked.get('state'), asked.get('client_id')])
    const back = await lab.follow(address)
    const result = await tab.comeBack(server, back.query)
    assert.equal(result.conn.state, 'connected', result.conn.error)
    result.conn.close()
    /* The client it signed in with is the one kept, whichever of two was registered last. */
    assert.equal(JSON.parse(local.getItem('p:client:' + server.url)!).client_id, asked.get('client_id'))
  }
})

test('two requests refused at once, their PKCE values made at the same moment as Safari makes them: the verifier that waits is the one of the address', async (context) => {
  /* Safari answers two digests asked for at once in one go, where Chrome and Node answer them one after the other. */
  const digest = crypto.subtle.digest.bind(crypto.subtle)
  const waiting: (() => void)[] = []
  let pairs = 0
  context.mock.method(crypto.subtle, 'digest', async (...asked: Parameters<typeof digest>) => {
    const made = await digest(...asked)
    const second = new Promise<void>((done) => waiting.push(done))
    if (waiting.length === 2) {
      pairs++
      for (const letGo of waiting.splice(0)) letGo()
    }
    await second
    return made
  })
  lab.opensFirst = true
  const server = labServer()
  const local = storage()
  const tab = openTab(local)
  const { address, error } = await tab.press(server)
  assert.ok(address, error)
  assert.ok(pairs, 'both runs made one, together')
  const verifier = JSON.parse(local.getItem('p:verifier:' + server.url)!)
  assert.equal(createHash('sha256').update(verifier).digest('base64url'), new URL(address).searchParams.get('code_challenge'))
  const back = await lab.follow(address)
  const result = await tab.comeBack(server, back.query)
  assert.equal(result.conn.state, 'connected', result.conn.error)
  result.conn.close()
})

test('a sign-in kept without a state is not finished by any code', async () => {
  const local = storage()
  const server = labServer()
  local.setItem('p:oauth', JSON.stringify({ url: server.url, name: server.name, key: server.key, at: Date.now() }))
  const { auth } = openTab(local)
  assert.equal(auth.takePending(Date.now(), null), null)
  assert.equal(auth.takePending(Date.now(), 'whatever-a-link-says'), null)
})

test('an answer that comes after the server was removed is not kept, and the page does not leave for it', async () => {
  const server = labServer()
  const local = storage()
  /* Removed while the client is being registered, after a press. */
  const tab = openTab(local)
  const registering = lab.hold('/register')
  const pressing = tab.press(server)
  await registering.reached
  tab.auth.forget(server)
  registering.letGo()
  await pressing
  assert.deepEqual([tab.went, [...local.items.keys()]], [[], []])

  /* While the code is exchanged. */
  const { address } = await tab.press(server)
  const back = await lab.follow(address)
  const returned = openTab(local)
  assert.ok(returned.auth.takePending(Date.now(), back.query.get('state')))
  const exchanging = lab.hold('/token')
  const conn = newConnOf(returned.auth, server)
  const connecting = conn.connect({ oauth: true, callback: back.query }).catch(() => {})
  await exchanging.reached
  conn.close()
  returned.auth.forget(server)
  exchanging.letGo()
  await connecting
  assert.deepEqual([[...returned.session.items.keys()], [...local.items.keys()]], [[], []])

  /* While a token is refreshed. */
  const signedIn = await openTab(local).signIn(server)
  lab.expire()
  const refreshing = lab.hold('/token')
  const open = newConnOf(signedIn.auth, server)
  const reconnecting = open.connect().catch(() => {})
  await refreshing.reached
  open.close()
  signedIn.auth.forget(server)
  refreshing.letGo()
  await reconnecting
  assert.deepEqual([[...signedIn.session.items.keys()], [...local.items.keys()]], [[], []])
})

test('a connection closed while its token is refreshed keeps the new token, since the old one is used up', async () => {
  const server = labServer()
  const tab = await openTab(storage()).signIn(server)
  lab.expire()
  const refreshing = lab.hold('/token')
  const first = newConnOf(tab.auth, server)
  const connecting = first.connect().catch(() => {})
  await refreshing.reached
  const before = keptTokens(tab.session, server).access_token
  first.close()
  refreshing.letGo()
  await connecting
  /* Closing ends the wait of connect() at once, so the answer is still on its way here: it is kept when it comes. */
  for (let tries = 0; tries < 400 && keptTokens(tab.session, server).access_token === before; tries++) await new Promise((done) => setTimeout(done, 5))
  assert.notEqual(keptTokens(tab.session, server).access_token, before)
  const again = await tab.connect(server)
  assert.equal(again.state, 'connected', again.error)
  again.close()
  assert.deepEqual(
    lab.askedFor('/token').map((request) => request.body.grant_type),
    ['authorization_code', 'refresh_token'],
  )
})

const refreshesAsked = () => lab.askedFor('/token').filter((request) => request.body.grant_type === 'refresh_token')

test('two requests refused at once after the token ended: the refresh token is used once, and both go on with the new token', async () => {
  const server = labServer()
  /* Several times: which of the two asks first is a matter of timing. */
  for (let times = 0; times < 5; times++) {
    lab.reset()
    const tab = await openTab(storage()).signIn(server)
    lab.expire()
    lab.opensFirst = true
    const conn = await tab.connect(server)
    assert.equal(conn.state, 'connected', conn.error)
    conn.close()
    assert.equal(refreshesAsked().length, 1, 'one refresh for the two of them')
    const kept = keptTokens(tab.session, server)
    assert.ok(lab.accessTokens.has(kept.access_token) && lab.refreshTokens.has(kept.refresh_token), 'what is kept is what the refresh gave')
  }
})

test('a connection opened again while the one before it still refreshes waits for that answer and does not ask again', async () => {
  const server = labServer()
  const tab = await openTab(storage()).signIn(server)
  lab.expire()
  /* How often the SDK took the tokens to refresh them: after that it asks for nothing else before the refresh itself. */
  let taken = 0
  const auth = {
    ...tab.auth,
    provider: (asked: Server) => {
      const provider = tab.auth.provider(asked)
      const tokens = provider.tokens
      provider.tokens = (context?: unknown) => {
        if (context) taken++
        return tokens(context)
      }
      return provider
    },
  } as typeof tab.auth
  const refreshing = lab.hold('/token')
  const first = newConnOf(auth, server)
  const connecting = first.connect().catch(() => {})
  await refreshing.reached
  /* Reconnect, as the button does it: the same connection, connected anew. And another connection of the page to the same server. */
  const again = first.connect().catch(() => {})
  const other = newConnOf(auth, server)
  const beside = other.connect().catch(() => {})
  /* Both were refused and have asked for the token by now, which is the one still on its way: however busy the computer is. */
  for (let tries = 0; tries < 4000 && taken < 3; tries++) await new Promise((done) => setTimeout(done, 5))
  assert.equal(taken, 3, 'each of the three was about to refresh')
  await new Promise((done) => setTimeout(done, 50))
  refreshing.letGo()
  await Promise.all([connecting, again, beside])
  assert.deepEqual([first.state, other.state, first.error, other.error], ['connected', 'connected', '', ''])
  first.close()
  other.close()
  assert.equal(refreshesAsked().length, 1)
  assert.ok(lab.accessTokens.has(keptTokens(tab.session, server).access_token))
})

test('pressing again while the first press is under way: only the second one leaves', async () => {
  const local = storage()
  const server = labServer()
  const tab = openTab(local)
  const first = lab.hold('/register')
  const pressing = tab.press(server)
  await first.reached
  const { address } = await tab.press(server)
  assert.ok(address)
  const waiting = new Map(local.items)
  first.letGo()
  await pressing
  await new Promise((done) => setTimeout(done, 50))
  assert.deepEqual([tab.went, new Map(local.items)], [[address], waiting])
  const back = await lab.follow(address)
  const result = await tab.comeBack(server, back.query)
  assert.equal(result.conn.state, 'connected', result.conn.error)
  result.conn.close()
})

test('each address of the page signs in with a client registered for it, and going between them registers nothing more', async () => {
  const local = storage()
  const server = labServer()
  await openTab(local, { pathname: '/' }).signIn(server)
  await openTab(local, { pathname: '/ko/' }).signIn(server)
  assert.deepEqual(
    lab.askedFor('/register').map((request) => request.body.redirect_uris),
    [[SITE + '/'], [SITE + '/ko/']],
  )
  await openTab(local, { pathname: '/' }).signIn(server)
  await openTab(local, { pathname: '/ko/' }).signIn(server)
  assert.equal(lab.askedFor('/register').length, 2)
  /* Removing the server takes both. */
  openTab(local).auth.forget(server)
  assert.deepEqual([...local.items.keys()], [])
})

test('a client an earlier version registered is used at its own address only', async () => {
  const local = storage()
  const server = labServer()
  /* As 0.1.4 kept it: what the authorization server answered, with its issuer. */
  lab.addClient('before', [SITE + '/'])
  local.setItem('p:client:' + server.url, JSON.stringify({ client_id: 'before', redirect_uris: [SITE + '/'], issuer: base + '/lab-as' }))
  await openTab(local, { pathname: '/ko/' }).signIn(server)
  assert.equal(lab.askedFor('/register').length, 1)
  await openTab(local, { pathname: '/' }).signIn(server)
  assert.equal(lab.askedFor('/register').length, 1)
  assert.equal(lab.askedFor('/authorize').at(-1)!.query.client_id, 'before')
})

test('a token is refreshed with the client it was given to, at another address of the page too', async () => {
  const local = storage()
  const server = labServer()
  const tab = await openTab(local, { pathname: '/' }).signIn(server)
  lab.expire()
  const elsewhere = openTab(local, { pathname: '/ko/', session: tab.session })
  const conn = await elsewhere.connect(server)
  assert.equal(conn.state, 'connected', conn.error)
  conn.close()
  assert.equal(lab.askedFor('/register').length, 1)
  assert.equal(lab.askedFor('/token').at(-1)!.body.client_id, 'client-1')
  /* Refused, and the button pressed there: the authorization page is asked with a client for that address. */
  lab.expire()
  lab.refreshTokens.clear()
  assert.equal((await elsewhere.connect(server)).needAuth, true)
  await elsewhere.signIn(server)
  assert.equal(lab.askedFor('/register').length, 2)
  /* Pressed with the refresh token still good, at the first address: the client there is another, and the token is not sent as that one. */
  lab.expire()
  const tokenRequests = lab.askedFor('/token').length
  const pressed = await openTab(local, { pathname: '/', session: elsewhere.session }).press(server)
  assert.equal(new URL(pressed.address).searchParams.get('client_id'), 'client-1')
  assert.equal(new URL(pressed.address).searchParams.get('redirect_uri'), SITE + '/')
  assert.equal(lab.askedFor('/token').length, tokenRequests)
  /* Pressed at its own address, it does without the authorization page. */
  assert.equal((await openTab(local, { pathname: '/ko/', session: elsewhere.session }).press(server)).address, '')
  assert.equal(lab.askedFor('/token').at(-1)!.body.client_id, 'client-2')
})

test('a token is refreshed with the client it was given to after another tab signed out, which took that client away', async () => {
  const local = storage()
  const server = labServer()
  const tab = await openTab(local).signIn(server)
  const other = await openTab(local).signIn(server)
  assert.equal(await clearSignIn(other.auth, server), 'revoked')
  assert.equal(local.getItem('p:client:' + server.url), null)
  lab.expire()
  const conn = await tab.connect(server)
  assert.equal(conn.state, 'connected', conn.error)
  conn.close()
  assert.deepEqual([lab.askedFor('/token').at(-1)!.body.client_id, lab.askedFor('/register').length], ['client-1', 1])
})

test('tokens kept by an earlier version, which do not say whose they are, are refreshed as the one client there was', async () => {
  const server = labServer()
  for (const [pathname, oauth] of [
    ['/', {}],
    ['/ko/', {}],
    ['/', { clientMetadataUrl: SITE + '/client.json' }],
  ] as const) {
    lab.reset()
    const local = storage()
    const { session } = await openTab(local).signIn(server)
    session.setItem('p:tokens:' + server.url, JSON.stringify({ ...keptTokens(session, server), client_id: undefined }))
    lab.expire()
    lab.documents = { [SITE + '/client.json']: [SITE + '/'] }
    const conn = await openTab(local, { pathname, session, oauth }).connect(server)
    assert.equal(conn.state, 'connected', conn.error)
    conn.close()
    assert.deepEqual([lab.askedFor('/token').at(-1)!.body.client_id, lab.askedFor('/register').length], ['client-1', 1], pathname)
  }
})

test('a client the authorization server has forgotten is registered again by the press after the one its page refused, signed in or not', async () => {
  const server = labServer()
  for (const anew of [false, true]) {
    lab.reset()
    const local = storage()
    const signedIn = await openTab(local).signIn(server)
    const tab = anew ? signedIn : openTab(local)
    /* It keeps its clients in memory, say, and was started again. */
    lab.clients.clear()
    lab.addClient('of-somebody-else', [])
    const refused = await tab.press(server, { anew })
    await assert.rejects(lab.follow(refused.address), /unknown client client-1/)
    /* The person goes back and presses again. */
    const { address } = await tab.press(server, { anew })
    const back = await lab.follow(address)
    const { conn } = await tab.comeBack(server, back.query)
    assert.equal(conn.state, 'connected', conn.error)
    conn.close()
    assert.equal(lab.askedFor('/register').length, 2)
  }
})

test('signing in again, given up twice, leaves the sign-in there was: it is refreshed and revoked as its own client, with the secret that has', async () => {
  const server = labServer()
  for (const givesSecret of [false, true]) {
    lab.reset()
    lab.givesSecret = givesSecret
    const local = storage()
    const tab = await openTab(local).signIn(server)
    const other = await openTab(local).signIn(server)
    /* A secret is its tab's own, so there each tab registers a client. */
    for (const client of givesSecret ? ['client-3', 'client-4'] : ['client-1', 'client-2']) {
      const { address } = await tab.press(server, { anew: true })
      assert.equal(new URL(address).searchParams.get('client_id'), client)
    }
    lab.expire()
    const ownOf = (tabHere: typeof tab) => {
      if (!givesSecret) return ['client-1', undefined]
      return tabHere === tab ? ['client-1', 'secret-of-client-1'] : ['client-2', 'secret-of-client-2']
    }
    for (const tabHere of [tab, other]) {
      const { connect } = tabHere
      const conn = await connect(server)
      assert.equal(conn.state, 'connected', conn.error)
      conn.close()
      const { client_id: id, client_secret: secret } = lab.askedFor('/token').at(-1)!.body
      assert.deepEqual([id, secret], ownOf(tabHere))
    }
    assert.equal(await clearSignIn(tab.auth, server), 'revoked')
    for (const { body } of lab.askedFor('/revoke')) assert.deepEqual([body.client_id, body.client_secret], ownOf(tab))
    assert.equal(lab.askedFor('/revoke').length, 2)
  }
})

test('the secret of a registered client goes with the tab: not in localStorage at any time, and the next tab registers a client of its own', async () => {
  lab.reset()
  lab.givesSecret = true
  const local = storage()
  const server = labServer()
  const inBrowser = () => JSON.stringify([...local.items])
  const tab = openTab(local)
  const { address } = await tab.press(server)
  assert.doesNotMatch(inBrowser(), /secret-of-client/, 'while the person is at the authorization page')
  const { tab: signedIn } = await tab.comeBack(server, (await lab.follow(address)).query)
  assert.ok(signedIn.auth.hasTokens(server))
  assert.doesNotMatch(inBrowser(), /secret-of-client/)
  assert.deepEqual(
    signedIn.auth.secretsOf(server).filter((secret: string) => secret.startsWith('secret-of')),
    ['secret-of-client-1'],
  )
  await signedIn.press(server)
  assert.equal(lab.askedFor('/register').length, 1, 'the same tab uses it again')
  await openTab(local).signIn(server)
  assert.equal(lab.askedFor('/register').length, 2, 'a new tab does not have the secret')
})

test('a client 0.1.4 kept in localStorage with its secret: it still works, and the secret moves to the tab', async () => {
  lab.reset()
  lab.givesSecret = true
  const server = labServer()
  const tab = await openTab(storage()).signIn(server)
  const secret = 'secret-of-client-1'
  const earlier = storage()
  const { kept } = openKept({ prefix: 'p', local: earlier, session: tab.session })
  const record = { client_id: 'client-1', client_secret: secret, redirect_uris: [SITE + '/'] }
  kept.client.set(server.url, record)
  const session = storage()
  const later = openTab(earlier, { session })
  assert.deepEqual(later.auth.secretsOf(server), [secret])
  assert.doesNotMatch(JSON.stringify([...earlier.items]), /secret-of-client/)
  assert.match(JSON.stringify([...session.items]), /secret-of-client-1/)
  await later.signIn(server)
  assert.equal(lab.askedFor('/register').length, 1, 'no client is registered for it again')
})

test('the secret of a client made beforehand is written nowhere: not with the tokens it got either', async () => {
  lab.addClient('given-1', [SITE + '/'], 's3cret')
  const local = storage()
  const { session, connect } = await openTab(local).signIn(givenServer())
  lab.expire()
  const conn = await connect(givenServer())
  assert.equal(conn.state, 'connected', conn.error)
  conn.close()
  assert.equal(lab.askedFor('/token').length, 2)
  assert.equal(keptTokens(session, givenServer()).client_id, 'given-1')
  assert.doesNotMatch(JSON.stringify([...local.items, ...session.items]), /s3cret/)
})

test('a refused code of signing in again leaves the sign-in there was, and without one the tokens a sign-in brought can still be dropped', async () => {
  const server = labServer()
  for (const refusal of ['invalid_grant', 'invalid_client']) {
    lab.reset()
    const tab = await openTab(storage()).signIn(server)
    const before = keptTokens(tab.session, server)
    const { address } = await tab.press(server, { anew: true })
    const back = await lab.follow(address)
    if (refusal === 'invalid_grant') back.query.set('code', 'used-up')
    else lab.clients.clear()
    const { conn } = await tab.comeBack(server, back.query)
    assert.equal(conn.state, 'failed', refusal)
    assert.deepEqual(keptTokens(tab.session, server), before, refusal)
    assert.equal((await tab.connect(server)).state, 'connected', 'what was kept is still good')
  }
  /* Back with a code that is taken, at a server that ends the sign-in with the first request: those tokens are of no more use. */
  lab.reset()
  lab.endsWith = 'initialize'
  const local = storage()
  const tab = openTab(local)
  const { address } = await tab.press(server)
  const { conn } = await tab.comeBack(server, (await lab.follow(address)).query)
  assert.equal(conn.state, 'failed')
  assert.equal(keptTokens(tab.session, server), null)
})

test('a client made beforehand is not tied to an address nobody named: once there is metadata, the next press signs in', async () => {
  const server = labServer({ oauthClient: { id: 'given-1' } })
  const local = storage()
  lab.addClient('given-1', [SITE + '/'])
  lab.metadata = false
  const lost = await openTab(local).press(server)
  assert.equal(new URL(lost.address).pathname, '/authorize', 'the address the SDK falls back to')
  assert.equal(local.getItem('p:client-issuer:' + server.url), null)
  lab.metadata = true
  await openTab(local).signIn(server)
  assert.deepEqual(JSON.parse(local.getItem('p:client-issuer:' + server.url)!), { id: 'given-1', issuer: base + '/lab-as' })
})

test('the page leaves only for an authorization address a person could be asked to open, and says why it stayed', async () => {
  const server = labServer()
  for (const [address, words] of [
    [
      'http://192.168.0.1/authorize?next=1',
      'The authorization server says to sign in at http://192.168.0.1/authorize, which is not an https address, so signing in stopped.',
    ],
    ['file:///authorize', 'The authorization server says to sign in at file:///authorize, which is not a web address, so signing in stopped.'],
    [
      'https://accounts.example.com@other.example/authorize',
      'The authorization server says to sign in at https://accounts.example.com@other.example/authorize. The part before @ is not the site it goes to, so signing in stopped.',
    ],
  ] as const) {
    lab.saysMore = { authorization_endpoint: address }
    const stopped = await openTab(storage()).press(server)
    assert.deepEqual([stopped.address, stopped.error], ['', words], address)
  }
  /* An https one, and an http one on this computer (the lab itself, a server on this computer too), are gone to. */
  lab.saysMore = { authorization_endpoint: 'https://accounts.example.com/authorize' }
  assert.equal(new URL((await openTab(storage()).press(server)).address).origin, 'https://accounts.example.com')
  lab.saysMore = {}
  assert.equal(new URL((await openTab(storage()).press(server)).address).origin, base)
})

test('whyNotLeaveFor: http only on this computer or the server’s own host, a private address only from a private server', () => {
  const PUBLIC = 'https://mcp.example.com/mcp'
  const gone = [
    ['https://accounts.example.com/authorize', PUBLIC],
    ['http://localhost:8080/authorize', 'http://127.0.0.1:3000/mcp'],
    ['http://127.0.0.1:9000/authorize', 'http://192.168.0.7:3000/mcp'],
    /* A server tried on a network of one's own, with its authorization server beside it or elsewhere on that network. */
    ['http://192.168.0.7:9000/authorize', 'http://192.168.0.7:3000/mcp'],
    ['http://keycloak.lan/authorize', 'http://keycloak.lan/mcp'],
    ['https://192.168.0.9/authorize', 'http://192.168.0.7:3000/mcp'],
    ['https://sso.corp/authorize', 'https://mcp.corp/mcp'],
  ]
  for (const [address, serverUrl] of gone) assert.equal(whyNotLeaveFor(address, serverUrl), '', address)
  const stopped = [
    ['http://accounts.example.com/authorize', PUBLIC, 'http'],
    ['http://192.168.0.1/authorize', PUBLIC, 'http'],
    ['http://192.168.0.9/authorize', 'http://192.168.0.7:3000/mcp', 'http'],
    ['https://192.168.0.1/authorize', PUBLIC, 'private'],
    ['https://router.local/apply?reboot=1', PUBLIC, 'private'],
    ['https://[::ffff:10.0.0.5]/authorize', PUBLIC, 'private'],
    /* This computer is as private as any: a server out on the web has no authorization server on it. */
    ['http://localhost:8080/authorize', PUBLIC, 'private'],
    ['https://127.0.0.1:631/admin', PUBLIC, 'private'],
    ['https://accounts.example.com@other.example/authorize', PUBLIC, 'named'],
    ['https://:word@other.example/authorize', PUBLIC, 'named'],
    ['javascript:alert(1)', PUBLIC, 'scheme'],
    ['blob:https://mcp.example.com/1', PUBLIC, 'scheme'],
    ['not an address', PUBLIC, 'scheme'],
    ['', PUBLIC, 'scheme'],
  ]
  for (const [address, serverUrl, why] of stopped) assert.equal(whyNotLeaveFor(address, serverUrl), why, address)
})

test('an authorization server that writes the address another way in its answer is registered with once', async () => {
  const local = storage()
  const server = labServer()
  lab.writesRedirect = (address) => address.replace(/\/$/, '')
  await openTab(local).signIn(server)
  await openTab(local).signIn(server)
  assert.equal(lab.askedFor('/register').length, 1)
})

test('of the clients registered for a server, the newest five are kept', async () => {
  const local = storage()
  const server = labServer()
  for (let at = 0; at < 7; at++)
    openTab(local, { pathname: '/' + at })
      .auth.provider(server)
      .saveClientInformation({ client_id: 'c' + at, redirect_uris: [SITE + '/' + at] })
  const clientAt = (at: number) =>
    openTab(local, { pathname: '/' + at })
      .auth.provider(server)
      .clientInformation() as { client_id: string } | undefined
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6].map((at) => clientAt(at)?.client_id),
    [undefined, undefined, 'c2', 'c3', 'c4', 'c5', 'c6'],
  )
  /* One the authorization server no longer knows goes alone. */
  const provider = openTab(local, { pathname: '/4' }).auth.provider(server)
  provider.clientInformation()
  provider.invalidateCredentials('client')
  assert.deepEqual(
    [3, 4, 5].map((at) => clientAt(at)?.client_id),
    ['c3', undefined, 'c5'],
  )
})

const DOCUMENT = 'https://me.example/client.json'
const givenServer = () => labServer({ oauthClient: { id: 'given-1', scope: '', secret: true }, clientSecret: 's3cret' })

test('a client metadata document of the site is offered once it is set, and a client kept from before gives way to it', async () => {
  const local = storage()
  const other = 'https://me.example/other.json'
  const clientsAsked = () => lab.askedFor('/authorize').map((request) => request.query.client_id)
  const signIn = (clientMetadataUrl: unknown) => openTab(local, { oauth: { clientMetadataUrl } }).signIn(labServer())
  /* The authorization server takes none yet: a client is registered. */
  await signIn(DOCUMENT)
  assert.deepEqual(clientsAsked(), ['client-1'])
  /* It takes them now: the document is used, not the client registered before, and so is another one, by address or by the origin of the page. */
  lab.documents = { [DOCUMENT]: [SITE + '/'], [other]: [SITE + '/'] }
  await signIn(DOCUMENT)
  await signIn({ [SITE]: other })
  assert.deepEqual(clientsAsked().slice(1), [DOCUMENT, other])
  assert.equal(lab.askedFor('/register').length, 1)
  /* The same document again, which is what is kept by now, and its token is refreshed with it. */
  const tab = await signIn(other)
  lab.expire()
  const conn = await tab.connect(labServer())
  assert.equal(conn.state, 'connected', conn.error)
  conn.close()
  assert.equal(lab.askedFor('/token').at(-1)!.body.client_id, other)
  /* Taken away: a client is registered again. */
  await openTab(local).signIn(labServer())
  assert.match(clientsAsked().at(-1)!, /^client-/)
})

test('a client set after signing in is for the next sign-in: until then the token is refreshed with the one it was given to', async () => {
  lab.documents = { [DOCUMENT]: [SITE + '/'] }
  lab.addClient('given-1', [SITE + '/'], 's3cret')
  for (const [what, server, oauth, next] of [
    ['a document of the site', labServer(), { clientMetadataUrl: DOCUMENT }, DOCUMENT],
    ['a client made beforehand', givenServer(), {}, 'given-1'],
  ] as const) {
    const local = storage()
    const { session } = await openTab(local).signIn(labServer())
    const { client_id: first } = keptTokens(session, server)
    const registered = lab.askedFor('/register').length
    lab.expire()
    const tab = openTab(local, { session, oauth })
    const conn = await tab.connect(server)
    assert.equal(conn.state, 'connected', what + ': ' + conn.error)
    conn.close()
    assert.equal(lab.askedFor('/token').at(-1)!.body.client_id, first, what)
    /* The next sign-in is with the new one, from the press to the code. The token from before is still kept then, and is not refreshed. */
    lab.expire()
    lab.asked.length = 0
    const signedIn = await tab.signIn(server)
    assert.deepEqual([lab.askedFor('/authorize')[0].query.client_id, lab.askedFor('/token').length], [next, 1], what)
    assert.equal(keptTokens(signedIn.session, server).client_id, next, what)
    assert.ok(registered && !lab.askedFor('/register').length)
  }
  /* Where the MCP server names another authorization server meanwhile, the token is of no use, and no client is registered in place of the given one. */
  const local = storage()
  const { session } = await openTab(local).signIn(labServer())
  lab.expire()
  lab.names = 'other-as'
  lab.asked.length = 0
  assert.equal((await openTab(local, { session }).connect(givenServer())).needAuth, true)
  assert.deepEqual([lab.askedFor('/register'), lab.askedFor('/token')], [[], []])
})

test('a client metadata document does nothing where the authorization server takes none, or where a client was made beforehand', async () => {
  const local = storage()
  const oauth = { clientMetadataUrl: DOCUMENT }
  await openTab(local, { oauth }).signIn(labServer())
  await openTab(local, { oauth }).signIn(labServer())
  assert.equal(lab.askedFor('/register').length, 1, 'registered once, and used again')
  lab.documents = { [DOCUMENT]: [SITE + '/'] }
  lab.addClient('given-1', [SITE + '/'])
  await openTab(storage(), { oauth }).signIn(labServer({ oauthClient: { id: 'given-1' } }))
  assert.equal(lab.askedFor('/authorize').at(-1)!.query.client_id, 'given-1')
})

test('the scope of a token is what the answer says, else what was asked for, else unknown', async () => {
  const server = labServer()
  const scopeKept = async () => keptTokens((await openTab(storage()).signIn(server)).session, server).scope
  assert.equal(await scopeKept(), undefined, 'none asked for')
  lab.scopes = ['read']
  assert.equal(await scopeKept(), 'read')
  lab.saysScope = false
  assert.equal(await scopeKept(), 'read')
  const { auth, session } = openTab(storage())
  auth.provider(server).saveTokens({ access_token: 'a', token_type: 'Bearer', scope: 'one two' })
  auth.provider(server).saveTokens({ access_token: 'b', token_type: 'Bearer', scope: 'one' })
  assert.equal(keptTokens(session, server).scope, 'one')
})

test('what a tab holds of a sign-in is what the token answer said: the client and its kind, the scope, the issuer and when the token ends', async () => {
  const server = labServer()
  const local = storage()
  assert.equal(openTab(local).auth.signedIn(server), null, 'before any sign-in')
  lab.expiresIn = 3600
  lab.scopes = ['notes.read', 'notes.write']
  const started = Date.now()
  const tab = await openTab(local).signIn(server)
  const held = tab.auth.signedIn(server)!
  const kept = keptTokens(tab.session, server)
  assert.deepEqual(
    { ...held, gotAt: 0, endsAt: 0 },
    {
      clientId: 'client-1',
      clientKind: 'registered',
      scope: 'notes.read notes.write',
      issuer: base + '/lab-as',
      gotAt: 0,
      endsAt: 0,
      accessToken: kept.access_token,
      refreshToken: kept.refresh_token,
      idToken: '',
    },
  )
  assert.ok(held.gotAt! >= started && held.gotAt! <= Date.now(), 'got just now')
  assert.equal(held.endsAt, held.gotAt! + 3600 * 1000)
  assert.equal(tab.auth.signedIn(labServer({ url: base + '/other-mcp' })), null, 'another server has none')
  assert.equal(openTab(local).auth.signedIn(server), null, 'nor has another tab')
  /* Once the registration is gone from this browser, nobody can say where the client came from. */
  assert.equal(openTab(storage(), { session: tab.session }).auth.signedIn(server)!.clientKind, '')
})

test('the kind of client a sign-in was made with: registered by the page, a document, or made beforehand', async () => {
  lab.documents = { [DOCUMENT]: [SITE + '/'] }
  lab.addClient('given-1', [SITE + '/'], 's3cret')
  for (const [server, kind, id, oauth] of [
    [labServer(), 'document', DOCUMENT, { clientMetadataUrl: DOCUMENT }],
    [givenServer(), 'given', 'given-1', {}],
  ] as const) {
    const tab = await openTab(storage(), { oauth }).signIn(server)
    const { clientKind, clientId } = tab.auth.signedIn(server)!
    assert.deepEqual([clientKind, clientId], [kind, id])
  }
})

test('when a token was got is kept beside it: a save of the same token leaves it, and a new token has its own', async () => {
  const server = labServer()
  const { auth, session } = openTab(storage())
  const provider = auth.provider(server)
  const wait = () => new Promise((done) => setTimeout(done, 5))
  provider.saveTokens({ access_token: 'one', token_type: 'Bearer', expires_in: 60 })
  const first = keptTokens(session, server).obtained_at
  assert.equal(typeof first, 'number')
  await wait()
  /* As the SDK does it, to write the issuer on what is kept. */
  provider.saveTokens({ ...keptTokens(session, server), issuer: 'https://as.example' })
  assert.equal(keptTokens(session, server).obtained_at, first)
  assert.equal(auth.signedIn(server)!.endsAt, first + 60000)
  await wait()
  provider.saveTokens({ access_token: 'two', token_type: 'Bearer', expires_in: 120 })
  const second = keptTokens(session, server).obtained_at
  assert.ok(second > first)
  assert.equal(auth.signedIn(server)!.endsAt, second + 120000)
  /* A refresh of the real thing. */
  lab.expiresIn = 600
  const tab = await openTab(storage()).signIn(server)
  const before = tab.auth.signedIn(server)!
  await wait()
  lab.expire()
  const conn = await tab.connect(server)
  assert.equal(conn.state, 'connected', conn.error)
  conn.close()
  const after = tab.auth.signedIn(server)!
  assert.notEqual(after.accessToken, before.accessToken)
  assert.ok(after.gotAt! > before.gotAt! && after.endsAt === after.gotAt! + 600000)
})

test('a token that does not say how long it lasts, or one kept by an earlier version, has no end, and what is not text is left out', () => {
  const server = labServer()
  const { auth, session } = openTab(storage())
  const endOf = (tokens: Record<string, unknown>) => {
    session.setItem('p:tokens:' + server.url, JSON.stringify({ access_token: 'a', token_type: 'Bearer', ...tokens }))
    return auth.signedIn(server)!.endsAt
  }
  assert.equal(endOf({ obtained_at: 1000, expires_in: 60 }), 61000)
  for (const lasts of [undefined, null, 0, -5, 'soon', '60', {}]) assert.equal(endOf({ obtained_at: 1000, expires_in: lasts }), null, JSON.stringify(lasts))
  for (const got of [undefined, null, 'now', {}]) assert.equal(endOf({ obtained_at: got, expires_in: 60 }), null, JSON.stringify(got))
  session.setItem('p:tokens:' + server.url, JSON.stringify({ access_token: 7, refresh_token: {}, id_token: 'id', scope: ['all'], issuer: 5, client_id: null }))
  assert.deepEqual(auth.signedIn(server), {
    clientId: '',
    clientKind: '',
    scope: '',
    issuer: '',
    gotAt: null,
    endsAt: null,
    accessToken: '',
    refreshToken: '',
    idToken: 'id',
  })
  for (const kept of ['"text"', '7', 'not json']) {
    session.setItem('p:tokens:' + server.url, kept)
    assert.equal(auth.signedIn(server), null, kept)
  }
})

test('a registered client with a secret, and the refresh token given to it, stay with their authorization server when the MCP server names another', async () => {
  const local = storage()
  lab.givesSecret = true
  const tab = await openTab(local).signIn(labServer())
  assert.equal(lab.askedFor('/token')[0].body.client_secret, 'secret-of-client-1')
  const { refresh_token: refresh } = keptTokens(tab.session, labServer())
  lab.expire()
  lab.names = 'other-as'
  lab.asked.length = 0
  await tab.connect(labServer())
  const { address } = await tab.press(labServer())
  assert.ok(new URL(address).pathname.startsWith('/other-as/'))
  await lab.follow(address)
  const sent = JSON.stringify(lab.asked.filter((request) => request.path.startsWith('/other-as/')).map(({ headers, body, query }) => [headers, body, query]))
  assert.match(sent, /client-2/)
  for (const secret of ['secret-of-client-1', refresh]) assert.ok(!sent.includes(secret), secret)
})

test('the header tokens of a server never go with its sign-in, on its own origin either', async () => {
  const server = labServer({ headers: { 'X-Api-Key': 'gate-SECRET', Authorization: 'Bearer static-SECRET' } })
  const tab = await openTab(storage()).signIn(server)
  lab.expire()
  const conn = await tab.connect(server)
  assert.equal(conn.state, 'connected', conn.error)
  await clearSignIn(tab.auth, server, { conn })
  const isMcp = ({ path }: { path: string }) => path === '/lab-mcp'
  const others = lab.asked.filter((request) => !isMcp(request))
  for (const end of ['oauth-protected-resource', 'oauth-authorization-server', '/register', '/token', '/revoke'])
    assert.ok(
      others.some(({ path }) => path.includes(end)),
      end,
    )
  assert.doesNotMatch(JSON.stringify(others.map(({ headers, body, query }) => [headers, body, query])), /SECRET/)
  for (const { headers } of lab.asked.filter(isMcp)) assert.equal(headers['x-api-key'], 'gate-SECRET')
  assert.match(lab.asked.filter(isMcp).at(-1)!.headers.authorization!, /^Bearer access-/, 'a token from the sign-in goes in place of a header token')
  assert.ok(!JSON.stringify(conn.trace.events).includes('SECRET'))
})

test('an authorization server whose metadata names another issuer: the sentence gives both', async () => {
  lab.saysIssuer = 'https://wrong.example/as'
  const { address, error, conn } = await openTab(storage()).press(labServer())
  assert.equal(address, '')
  assert.equal(
    error,
    `The authorization server was looked up at ${base}/lab-as, but its metadata says its issuer is https://wrong.example/as. The two have to be the same, so signing in stopped. Whoever runs the server has to correct one of them.`,
  )
  /* Every request was answered, and Debug says all the same which step it stopped at, in the same words. */
  const { failure } = judge(conn.trace.events)
  assert.equal(failure!.step, 'server')
  assert.equal(failureText(failure)!.detail, error)
  const thrown = Object.assign(new Error('x'), { kind: 'metadata', expected: 'https://a.example', received: 'https://b.example' })
  assert.match(explainError(thrown, true, STRINGS.ko), /^인가 서버를 https:\/\/a\.example에서 찾았는데.*https:\/\/b\.example로 적혀 있어요/)
})

test('an address as long as a server likes to make it is cut, in the sentence and in Debug', () => {
  const [long, other] = ['https://a.example/' + 'a'.repeat(1e6), 'https://b.example/' + 'b'.repeat(1e6)]
  const sentenceOf = (fields: object) => explainError(Object.assign(new Error('x'), fields), true, STRINGS.en)
  for (const fields of [
    { kind: 'metadata', expected: long, received: other },
    { kind: 'authorization_response', expected: long, received: other },
    { code: 'CLIENT_MOVED', was: long, now: other },
  ]) {
    const sentence = sentenceOf(fields)
    assert.ok(sentence.includes('https://a.example/aaa') && sentence.length < 1300, JSON.stringify(Object.keys(fields)) + ' ' + sentence.length)
  }
  const trace = createTrace({ url: 'https://s.example/mcp' })
  trace.clientHeld(long, other)
  trace.issuerDiffers(long, other)
  trace.returned(new URLSearchParams({ code: 'the-code-1', iss: other }), { issuer: long })
  assert.equal(trace.events.length, 3)
  for (const event of trace.events) assert.ok(JSON.stringify(event).length < 900, event.kind)
  /* What was sent to a server may come back in the address it names: not into Debug, and not a part of it where the address is cut. */
  trace.learn('tok-SECRET-1')
  trace.issuerDiffers('https://a.example', 'https://b.example/tok-SECRET-1')
  trace.clientHeld('https://a.example', 'https://b.example/'.padEnd(294, 'b') + 'tok-SECRET-1')
  assert.doesNotMatch(JSON.stringify(trace.events) + toLog(trace.events), /tok-/)
})

test('a code that comes back in the name of another authorization server is not used, and the sentence does not repeat that name', async () => {
  const server = labServer()
  const comeBackAs = async (iss: string) => {
    lab.answersAs = iss
    const tab = openTab(storage())
    const back = await lab.follow((await tab.press(server)).address)
    return (await tab.comeBack(server, back.query)).conn
  }
  const refused = await comeBackAs('https://evil.example/call-this-number')
  const sentence = `Signing in went to ${base}/lab-as, but the answer that came back names another authorization server or none, so it was not used.`
  assert.equal(refused.error, sentence)
  assert.equal(lab.askedFor('/token').length, 0)
  assert.deepEqual(failureText(judge(refused.trace.events).failure), { title: 'OAuth stopped at step 6, Back from authorization.', detail: sentence })
  /* An error is no more to be believed than a code: its words are kept nowhere. */
  lab.refusesWith = { error: 'access_denied', error_description: 'Your account is locked, call +1 555 0100', error_uri: 'https://evil.example/help' }
  const lured = await comeBackAs('https://evil.example')
  assert.equal(lured.error, sentence)
  assert.equal(failureText(judge(lured.trace.events).failure)!.detail, sentence)
  assert.doesNotMatch(JSON.stringify(lured.trace.events) + toLog(lured.trace.events), /account is locked|evil|access_denied/)
  /* In its own name they are shown. */
  const said = 'The authorization page sent back an error: access_denied. Your account is locked, call +1 555 0100'
  for (const iss of [base + '/lab-as', '']) assert.equal(failureText(judge((await comeBackAs(iss)).trace.events).failure)!.detail, said)
  /* None at all, from one that says it always gives its name. */
  lab.saysMore = { authorization_response_iss_parameter_supported: true }
  const nameless = await comeBackAs('')
  assert.deepEqual([nameless.error, failureText(judge(nameless.trace.events).failure)!.detail], [sentence, sentence])
  lab.saysMore = {}
  lab.refusesWith = null
  const thrown = Object.assign(new Error('x'), { kind: 'authorization_response', expected: 'https://a.example', received: 'https://evil.example' })
  assert.equal(
    explainError(thrown, true, STRINGS.ko),
    'https://a.example로 인증하러 갔는데, 돌아온 답에 적힌 인가 서버가 다르거나 빠져 있어서 그 답을 쓰지 않았어요.',
  )
  const right = await comeBackAs(base + '/lab-as')
  assert.equal(right.state, 'connected', right.error)
  right.close()
})

/* Sent side by side, so in the order of their names here. */
const revokeAsks = () =>
  lab
    .askedFor('/revoke')
    .map((request) => request.body)
    .sort((one, two) => (String(one.token_type_hint) < String(two.token_type_hint) ? -1 : 1))

test('signing out closes the connection, clears what is kept and revokes both tokens', async () => {
  const local = storage()
  const server = labServer()
  const tab = await openTab(local).signIn(server)
  const other = await openTab(local).signIn({ ...server, key: 'other', url: server.url + '?other' })
  const { access_token: access, refresh_token: refresh } = keptTokens(tab.session, server)
  const conn = await tab.connect(server)
  assert.equal(conn.state, 'connected')
  const answer = clearSignIn(tab.auth, server, { conn })
  assert.equal(conn.state, 'idle')
  assert.deepEqual([...tab.session.items.keys()], [], 'cleared before anything is asked')
  assert.deepEqual([...local.items.keys()], ['p:client:' + server.url + '?other'], 'and only for this server')
  assert.equal(await answer, 'revoked')
  assert.deepEqual(revokeAsks(), [
    { token: access, token_type_hint: 'access_token', client_id: 'client-1' },
    { token: refresh, token_type_hint: 'refresh_token', client_id: 'client-1' },
  ])
  assert.ok(!lab.accessTokens.has(access) && !lab.refreshTokens.has(refresh))
  assert.ok(other.auth.hasTokens({ ...server, url: server.url + '?other' }))
  const trace = JSON.stringify(conn.trace.events) + JSON.stringify(judge(conn.trace.events))
  for (const secret of [access, refresh]) assert.ok(!trace.includes(secret), 'Debug does not show the tokens')
  /* Nothing left to revoke, and nothing asked. */
  assert.equal(await clearSignIn(tab.auth, server), null)
  assert.equal(lab.askedFor('/revoke').length, 2)
})

test('to Debug signing out is no sign-in: what it says of the last one stays, and a revocation that failed is a warning', async () => {
  const given = { oauthClient: { id: 'given-1', scope: '', secret: false } }
  const both = (level: string) => ['GET revoke ok', 'POST revoke ' + level, 'POST revoke ' + level]
  for (const [name, more, offers, rows] of [
    ['a registered client', {}, {}, both('ok')],
    ['a client made beforehand, where none can be registered', given, { registration: false }, both('ok')],
    ['a revocation that fails', {}, { revocation: 'fails' }, both('warn')],
    ['no address for it', {}, { revocation: 'none' }, ['GET revoke ok']],
    ['no metadata to be read any more', {}, { goesAway: true }, ['GET revoke info', 'GET revoke info', 'GET revoke info']],
  ] as const)
    /* On the connection the sign-in came back to, and on one opened with the tokens kept, as after a reload. */
    for (const isReloaded of [false, true]) {
      lab.reset()
      lab.addClient('given-1', [SITE + '/'])
      Object.assign(lab, offers)
      const server = labServer(more)
      const tab = openTab(storage())
      const back = await lab.follow((await tab.press(server)).address)
      const returned = await tab.comeBack(server, back.query)
      if (isReloaded) returned.conn.close()
      const conn = isReloaded ? await returned.tab.connect(server) : returned.conn
      assert.equal(conn.state, 'connected', conn.error)
      const said = () => {
        const { flow, failure } = judge(conn.trace.events)
        return { steps: flow && flow.steps.map((step) => step.key + ' ' + step.status), failure }
      }
      const before = said()
      const { seq: last } = conn.trace.events.at(-1)!
      if ('goesAway' in offers) lab.metadata = false
      await clearSignIn(returned.tab.auth, server, { conn })
      assert.deepEqual(said(), before, name)
      const { level } = judge(conn.trace.events)
      const added = conn.trace.events.filter((event) => event.seq > last && event.type === 'http')
      assert.deepEqual(
        added.map((event) => [event.method, event.kind, level(event)].join(' ')),
        rows,
        name,
      )
    }
})

test('signing out says when the answer is not a yes, and when the authorization server offers no revocation', async () => {
  const server = labServer()
  const signOutAt = async (revocation: typeof lab.revocation) => {
    lab.revocation = revocation
    const tab = await openTab(storage()).signIn(server)
    const answer = await clearSignIn(tab.auth, server)
    assert.equal(tab.auth.hasTokens(server), false, revocation)
    return answer
  }
  assert.equal(await signOutAt('fails'), 'sent')
  assert.equal(await signOutAt('half'), 'sent', 'one of the two is still good')
  /* Sent on to another address, which was never named: the tokens do not go there. */
  assert.equal(await signOutAt('moves'), 'sent')
  assert.deepEqual(lab.askedFor('/other-as/revoke'), [])
  const asked = lab.askedFor('/revoke').length
  assert.equal(await signOutAt('none'), 'unsupported')
  assert.equal(lab.askedFor('/revoke').length, asked)

  lab.revocation = 'on'
  const answerWith = async (fetchFn: (url: string, init: RequestInit) => Promise<Response>, timeoutMs = 10000) => {
    const tab = await openTab(storage()).signIn(server)
    const answer = await clearSignIn(tab.auth, server, { fetch: (url, init) => fetchFn(String(url), init!), timeoutMs })
    assert.equal(tab.auth.hasTokens(server), false)
    return answer
  }
  /* A form a page may send anywhere: no header of its own, no cookies, no redirect followed, and still sent when the page is left. */
  const sentWith: object[] = []
  const seen = (url: string, init: RequestInit) => {
    const { method, headers, keepalive, credentials, redirect } = init
    if (url.endsWith('/revoke')) sentWith.push({ method, headers, keepalive, credentials, redirect })
    return fetch(url, init)
  }
  assert.equal(await answerWith(seen), 'revoked')
  const form = { method: 'POST', headers: {}, keepalive: true, credentials: 'omit', redirect: 'error' }
  assert.deepEqual(sentWith, [form, form])

  const never = (_url: string, init: RequestInit) =>
    new Promise<Response>((_, fail) => init.signal!.addEventListener('abort', () => fail(new DOMException('aborted', 'AbortError'))))
  assert.equal(await answerWith(never, 50), 'unsupported', 'no metadata in time')
  /* The metadata at hand, so that only the revocation is waited for, however busy the computer is. */
  const metadata = await (await fetch(base + '/.well-known/oauth-authorization-server/lab-as')).json()
  const neverRevoked = (url: string, init: RequestInit) => (url.endsWith('/revoke') ? never(url, init) : Promise.resolve(Response.json(metadata)))
  assert.equal(await answerWith(neverRevoked, 50), 'sent', 'no answer in time')
  const blocked = () => Promise.reject(new TypeError('Failed to fetch'))
  assert.equal(await answerWith((url, init) => (url.endsWith('/revoke') ? blocked() : fetch(url, init))), 'sent', 'an answer the page may not read')
  /* An address no token goes to: plain http to another computer. */
  const plain = async (url: string, init: RequestInit) => {
    const response = await fetch(url, init)
    return url.includes('.well-known') ? Response.json({ ...(await response.json()), revocation_endpoint: 'http://as.example/revoke' }) : response
  }
  assert.equal(await answerWith(plain), 'unsupported')
})

test('signing out as a client with a secret: in a header, or in the form where the header is refused or the server takes it', async () => {
  lab.addClient('given-1', [SITE + '/'], 's3cret')
  const server = givenServer()
  const local = storage()
  const signOut = async (options = {}) => {
    lab.asked.length = 0
    const tab = await openTab(local).signIn(server)
    const answer = await clearSignIn(tab.auth, server, options)
    return [
      answer,
      ...new Set(lab.askedFor('/revoke').map((request) => (request.headers.authorization ? 'header' : 'form') + ' ' + (request.body.client_secret || ''))),
    ]
  }
  assert.deepEqual(await signOut(), ['revoked', 'form s3cret'])
  lab.authMethods = ['client_secret_basic']
  assert.deepEqual(await signOut(), ['revoked', 'header '])
  /* As in a browser, for a server that allows it no Authorization header. */
  const noHeader = async (url: string, init: RequestInit) => {
    if (new Headers(init.headers).has('authorization')) throw new TypeError('Failed to fetch')
    return fetch(url, init)
  }
  assert.deepEqual(await signOut({ fetch: noHeader }), ['revoked', 'form s3cret'])
  /* The client is still kept to its authorization server after that. */
  assert.deepEqual(JSON.parse(local.getItem('p:client-issuer:' + server.url)!), { id: 'given-1', issuer: base + '/lab-as' })
})

test('signing out after the client ID was changed: the tokens are revoked as the client they were given to, and no other secret goes along', async () => {
  /* In the form, where a secret would be seen. */
  lab.authMethods = ['client_secret_post']
  const revokedAs = async (secret: string, change: (server: Server, local: Storage) => Promise<Server> | Server) => {
    lab.addClient('given-1', [SITE + '/'], secret)
    const server = labServer({ oauthClient: { id: 'given-1', scope: '', secret: !!secret }, ...(secret ? { clientSecret: secret } : {}) })
    const local = storage()
    const tab = await openTab(local).signIn(server)
    const changed = await change(server, local)
    lab.asked.length = 0
    const answer = await clearSignIn(tab.auth, changed)
    return [answer, ...new Set(revokeAsks().map((body) => [body.client_id, body.client_secret].join(' ').trim()))]
  }
  const given2 = { oauthClient: { id: 'given-2', scope: '', secret: true }, clientSecret: 'other-s3cret' }
  assert.deepEqual(await revokedAs('', (server) => ({ ...server, oauthClient: null })), ['revoked', 'given-1'], 'cleared')
  assert.deepEqual(await revokedAs('', (server) => ({ ...server, ...given2 })), ['revoked', 'given-1'], 'another one typed')
  assert.deepEqual(await revokedAs('s3cret', (server) => ({ ...server, ...given2 })), ['sent', 'given-1'], 'its own secret is not known any more')
  /* Another one typed and pressed with, and that sign-in given up: it is kept to this authorization server too. */
  const pressedWith = async (server: Server, local: Storage) => {
    lab.addClient('given-2', [SITE + '/'], 'other-s3cret')
    const changed = { ...server, ...given2 }
    assert.ok((await openTab(local).press(changed)).address)
    return changed
  }
  assert.deepEqual(await revokedAs('', pressedWith), ['revoked', 'given-1'])
  /* The same ID, typed anew and used with another authorization server by now: the secret is that one's. */
  const usedElsewhere = async (server: Server, local: Storage) => {
    const other = openTab(local)
    other.auth.unbindClient(server)
    lab.names = 'other-as'
    await other.signIn(server)
    lab.names = 'lab-as'
    return server
  }
  assert.deepEqual(await revokedAs('s3cret', usedElsewhere), ['sent', 'given-1'])
})

test('signing out while a token is on its way: the one that arrives after it is not kept, and revoked too', async () => {
  const server = labServer()
  const local = storage()
  const arrived = async () => {
    for (let waits = 0; lab.askedFor('/revoke').length < 4 && waits < 100; waits++) await new Promise((done) => setTimeout(done, 20))
    return [lab.accessTokens.size, lab.refreshTokens.size]
  }
  /* While one is refreshed: the tokens kept are revoked, and then the new ones. */
  const tab = await openTab(local).signIn(server)
  lab.expire()
  const refreshing = lab.hold('/token')
  const conn = newConnOf(tab.auth, server)
  const reconnecting = conn.connect().catch(() => {})
  await refreshing.reached
  assert.equal(await clearSignIn(tab.auth, server, { conn }), 'revoked')
  assert.deepEqual([lab.accessTokens.size, lab.refreshTokens.size], [1, 1], 'the new ones, which the page has not got yet')
  refreshing.letGo()
  await reconnecting
  assert.deepEqual(await arrived(), [0, 0])
  assert.deepEqual([[...tab.session.items.keys()], [...local.items.keys()]], [[], []])
  assert.ok(
    conn.trace.events.filter((event) => event.kind === 'revoke' && event.method === 'POST').length === 4,
    'Debug shows them on the connection they came to',
  )

  /* While the code is exchanged: nothing is kept yet, so there is nothing to say of it. */
  lab.asked.length = 0
  const back = await lab.follow((await tab.press(server)).address)
  const returned = openTab(local)
  assert.ok(returned.auth.takePending(Date.now(), back.query.get('state')))
  const exchanging = lab.hold('/token')
  const second = newConnOf(returned.auth, server)
  const connecting = second.connect({ oauth: true, callback: back.query }).catch(() => {})
  await exchanging.reached
  assert.equal(await clearSignIn(returned.auth, server, { conn: second }), null)
  exchanging.letGo()
  await connecting
  /* Both revocations: the first of the two already leaves the lab with no token. */
  for (let waits = 0; (lab.refreshTokens.size || lab.askedFor('/revoke').length < 2) && waits < 100; waits++) await new Promise((done) => setTimeout(done, 20))
  assert.deepEqual([lab.accessTokens.size, lab.refreshTokens.size, lab.askedFor('/revoke').length], [0, 0, 2])
  assert.deepEqual([[...returned.session.items.keys()], [...local.items.keys()]], [[], []])
})

test('signing in again while the token is refreshed keeps what that refresh brings: the server may take nothing else of the sign-in', async () => {
  const server = labServer()
  for (const [next, kept] of [
    ['again', 'refresh-2'],
    ['out', undefined],
  ]) {
    const session = storage()
    const { auth } = openTab(storage(), { session })
    session.setItem('p:tokens:' + server.url, JSON.stringify({ access_token: 'access-1', refresh_token: 'refresh-1', token_type: 'Bearer' }))
    const provider = auth.provider(server)
    provider.tokens({ issuer: base + '/lab-as' })
    if (next === 'again') auth.startSignIn(server, { anew: true })
    else auth.takeSignIn(server)
    assert.throws(() => provider.saveTokens({ access_token: 'access-2', refresh_token: 'refresh-2', token_type: 'Bearer' }), { name: 'UnauthorizedError' })
    assert.equal((keptTokens(session, server) || {}).refresh_token, kept, next)
  }
})

test('what is kept of a sign-in, at its odd ends: tokens that cannot be refreshed, a run that is over, a sign-in kept with no time', () => {
  const [local, session] = [storage(), storage()]
  const server = labServer()
  const { auth } = openTab(local, { session })
  const keep = (tokens: object) => session.setItem('p:tokens:' + server.url, JSON.stringify(tokens))
  const plain = { access_token: 'made-up-token', token_type: 'Bearer' }
  keep(plain)
  const provider = auth.provider(server) as any
  assert.deepEqual(provider.tokens({ issuer: base }), plain, 'with no refresh token they are used as they are')

  /* Given up for another press: what its run hears of the old tokens takes nothing away. */
  auth.startSignIn(server, {})
  provider.invalidateCredentials('all')
  assert.deepEqual(keptTokens(session, server), plain)

  local.setItem('p:oauth', JSON.stringify({ url: server.url, state: 'made-up-state' }))
  assert.equal(auth.takePending(Date.now(), 'made-up-state'), null, 'one that does not say when it began is too old')
  assert.equal(local.getItem('p:oauth'), null)
})

test('sign-ins that never came back: their values go once they are not waited for, and nothing else does', () => {
  const [local, session] = [storage(), storage()]
  const server = labServer()
  const [other, now] = ['https://other.example/mcp', 1_000_000_000]
  const lost = ['verifier', 'discovery', 'state', 'trip']
  const leave = (at?: number) => {
    local.setItem('p:oauth', JSON.stringify({ url: server.url, state: 'made-up-state', at }))
    for (const url of [server.url, other]) for (const name of lost) local.setItem(`p:${name}:${url}`, '"made-up"')
  }
  const stays = { 'p:client:https://other.example/mcp': '{"client_id":"c"}', 'p:v2': '{}', 'q:verifier:x': '"another page"' }
  for (const [key, text] of Object.entries(stays)) local.setItem(key, text)
  session.setItem('p:tokens:' + server.url, '{"access_token":"made-up-token"}')
  const { auth } = openTab(local, { session })

  leave(now - PENDING_MAX_MS + 1)
  auth.dropLostSignIns(now)
  const kept = lost.map((name) => `p:${name}:${server.url}`)
  assert.deepEqual([...local.items.keys()].sort(), [...Object.keys(stays), 'p:oauth', ...kept].sort(), 'the one waited for, and no other')
  for (const at of [now - PENDING_MAX_MS, undefined]) {
    leave(at)
    auth.dropLostSignIns(now)
    assert.deepEqual(Object.fromEntries(local.items), stays, 'left at ' + at)
  }
  assert.ok(auth.hasTokens(server))
})

test('tokens of 0.1.4 that do not say whose they are: refreshed as the client made beforehand, or as one kept for that authorization server', () => {
  const issuer = 'https://auth.example'
  const tokens = { access_token: 'made-up-token', token_type: 'Bearer', refresh_token: 'made-up-refresh', issuer }
  const clientIn = (server: Server, clients: object[] = []) => {
    const [local, session] = [storage(), storage()]
    session.setItem('p:tokens:' + server.url, JSON.stringify(tokens))
    if (clients.length) local.setItem('p:client:' + server.url, JSON.stringify(clients[0]))
    const client = (openTab(local, { session }).auth.provider(server) as any).clientInformation({ issuer })
    return client && client.client_id
  }
  assert.equal(clientIn(labServer({ custom: true, oauthClient: { id: 'made-before' } })), 'made-before')
  assert.equal(clientIn(labServer(), [{ client_id: 'registered', issuer, redirect_uris: [SITE + '/'] }]), 'registered')
  assert.equal(clientIn(labServer()), undefined, 'none is known: it registers')
})

/*
 * sign-in-ended.js, and what failure.js says with it: a sign-in that ends (401) or is not enough (403 insufficient_scope) in the
 * middle of a visit. The errors are the SDK's own, made as it makes them, or thrown by a real connection to the local server behind
 * the OAuth lab. How the page shows it is in browser-signin.test.ts.
 */
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { InsufficientScopeError, SdkErrorCode, SdkHttpError, UnauthorizedError } from '@modelcontextprotocol/client'
import { openKept } from '../src/kept.js'
import { scopeAsked, scopeShown, scopesTogether, signInOf } from '../src/sign-in-ended.js'
import { failureOf, failureWords } from '../src/failure.js'
import { explainError } from '../src/lib.js'
import { oauthStore } from '../src/oauth.js'
import { Conn } from '../src/conn.js'
import { STRINGS } from '../src/strings.js'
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

const storage = () => {
  const items = new Map<string, string>()
  return {
    getItem: (key: string) => (items.has(key) ? items.get(key)! : null),
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  }
}
/* A page with one server, which leaves only while a press is under way. Each connection is closed when the test is over. */
function openPage(context: { after: (close: () => void) => void }) {
  const server = { key: 'lab', name: 'Lab', url: base + '/lab-mcp' }
  const went: string[] = []
  let pressed = false
  const page = { origin: 'https://inspector.example', pathname: '/', assign: (url: string) => void went.push(url) }
  const auth = oauthStore({ kept: openKept({ prefix: 'p', local: storage(), session: storage() }).kept, oauth: {}, page, allowRedirect: () => pressed })
  const newConn = () => {
    const conn = new Conn(server, {
      authProvider: () => auth.provider(server),
      hasTokens: () => auth.hasTokens(server),
      explain: (error: Error, inOauth: boolean) => explainError(error, inOauth, STRINGS.en),
    })
    context.after(() => conn.close())
    return conn
  }
  return {
    server,
    auth,
    newConn,
    /**
     * The sign-in button, and the person pressing Allow when the page leaves: the scope it left for (null when it stayed), and the
     * connection. on: the connection the page has already, when it matters what that one was told.
     */
    async press({ on, ...opts }: { anew?: boolean; scope?: string; on?: Conn } = {}) {
      went.length = 0
      pressed = true
      auth.startSignIn(server, { anew: opts.anew })
      const leaving = on || newConn()
      await leaving.connect({ oauth: true, ...opts }).catch(() => {})
      pressed = false
      if (!went.length) return { asked: null, conn: leaving }
      const back = await lab.follow(went[0])
      assert.ok(auth.takePending(Date.now(), back.query.get('state')))
      const conn = newConn()
      await conn.connect({ oauth: true, callback: back.query })
      auth.clearVerifier(server)
      return { asked: new URL(went[0]).searchParams.get('scope'), conn }
    },
  }
}

const refused = (requiredScope?: string, errorDescription?: string) => new InsufficientScopeError({ requiredScope, errorDescription })
const answered = (status: number) => new SdkHttpError(SdkErrorCode.ClientHttpForbidden, 'Error POSTing to endpoint', { status, statusText: '', text: '' })
/* A request of the trace as failure.js looks at it: its status, and the headers a page could read. */
const request = (status: number, resHeaders: Record<string, string>) => ({ type: 'http', status, resHeaders })

test('the scope a 403 names is read off the error of the SDK by what it holds, and no other error has one', () => {
  assert.equal(scopeAsked(refused('notes.write')), 'notes.write')
  assert.equal(scopeAsked(refused('  notes.read   notes.write ')), 'notes.read   notes.write')
  assert.equal(scopeAsked(refused()), '', 'insufficient_scope with no scope named')
  /* A bundle renames the class: what the error holds is what is left to go by. */
  assert.equal(scopeAsked({ requiredScope: 'a', message: 'Insufficient scope: required "a"' }), 'a')
  for (const other of [
    null,
    undefined,
    'Insufficient scope',
    new Error('Insufficient scope: required "a"'),
    new UnauthorizedError(),
    answered(403),
    { requiredScope: 'a', message: 'something else' },
    { requiredScope: 'a' },
  ])
    assert.equal(scopeAsked(other), null)
  assert.equal(scopeAsked({ requiredScope: 7, message: 'Insufficient scope' }), '', 'a scope that is no text names none')
})

test('scopes are asked for together: each name once, in the order they came, and what is no scope is left out', () => {
  assert.equal(scopesTogether('notes.read', 'notes.write'), 'notes.read notes.write')
  assert.equal(scopesTogether('a b', 'b  c\ta', '\n d '), 'a b c d')
  assert.equal(scopesTogether('', undefined, null, 5, ['x'], 'only'), 'only')
  assert.equal(scopesTogether(), '')
  /* A server can name any number of them, of any length: 50 are asked for, and none longer than 200 characters. */
  const many = Array.from({ length: 80 }, (_, at) => 'scope' + at).join(' ')
  assert.equal(scopesTogether('held', many).split(' ').length, 50)
  assert.equal(scopesTogether('held', many).split(' ')[0], 'held', 'what is held comes first, so it is never the part that is cut')
  assert.equal(scopesTogether('x'.repeat(201), 'ok', 'y'.repeat(200)), 'ok ' + 'y'.repeat(200))
  assert.equal(scopesTogether(' x'.repeat(200000)), 'x')
})

test('a scope is drawn whole up to 200 characters and cut from there', () => {
  assert.equal(scopeShown('notes.read notes.write'), 'notes.read notes.write')
  assert.equal(scopeShown('s'.repeat(200)), 's'.repeat(200))
  assert.equal(scopeShown('s'.repeat(5000)), 's'.repeat(199) + '…')
})

test('failureOf: a 403 for a scope has the scope and what the server said of it, and one that names no scope is a plain failure', () => {
  assert.deepEqual(failureOf(refused('notes.write')), { kind: 'way', status: 403, why: 'scope', scope: 'notes.write' })
  assert.deepEqual(failureOf(refused(' b  a b ', 'Writing needs it')), { kind: 'way', status: 403, why: 'scope', scope: 'b a', message: 'Writing needs it' })
  assert.equal(failureOf(refused('a', 'd'.repeat(9000))).message.length, 500, 'what a server says can be any length')
  assert.deepEqual(failureOf(refused()), { kind: 'way' })
  assert.deepEqual(failureOf(refused('x'.repeat(300))), { kind: 'way' }, 'nothing that could be asked for')
  assert.equal(signInOf(failureOf(refused('a'))), 'scope')
  assert.equal(signInOf(failureOf(refused())), '')
})

test('failureOf: a 403 that says nothing a page can read is told from one that does, by the last such answer in the trace', () => {
  const hidden = [request(200, {}), request(403, { 'content-type': 'application/json' })]
  const readable = [request(403, { 'www-authenticate': 'Bearer error="invalid_token"' })]
  assert.deepEqual(failureOf(answered(403), hidden), { kind: 'way', status: 403, why: 'forbidden' })
  assert.deepEqual(failureOf(answered(403), readable), { kind: 'way', status: 403 })
  assert.deepEqual(failureOf(answered(403), [...hidden, ...readable]), { kind: 'way', status: 403 }, 'the last one counts')
  assert.deepEqual(failureOf(answered(403), [...readable, ...hidden]), { kind: 'way', status: 403, why: 'forbidden' })
  /* With no trace to look at, or no such answer in it, nothing is claimed. */
  assert.deepEqual(failureOf(answered(403)), { kind: 'way', status: 403 })
  assert.deepEqual(failureOf(answered(403), [request(401, {})]), { kind: 'way', status: 403 })
  assert.deepEqual(failureOf(answered(404), hidden), { kind: 'way', status: 404 })
  assert.equal(signInOf(failureOf(answered(403), hidden)), '', 'no sign-in is known to help')
})

test('failureOf: the error of the SDK for a sign-in that did not go through is about the sign-in, like a 401', () => {
  assert.deepEqual(failureOf(new UnauthorizedError()), { kind: 'way', why: 'auth' })
  assert.deepEqual(failureOf(answered(401)), { kind: 'way', status: 401, why: 'auth' })
  assert.equal(signInOf(failureOf(new UnauthorizedError())), 'auth')
  assert.equal(signInOf(failureOf(new TypeError('Failed to fetch'))), '')
  assert.equal(signInOf(null), '')
})

test('failureWords: more permission is asked for by name, with what is held when that is known, in both languages', () => {
  const failure = failureOf(refused('notes.write'))
  assert.deepEqual(failureWords(failure, STRINGS.en), {
    title: 'This needs more permission: notes.write',
    tags: ['HTTP 403'],
    means: '',
    signIn: true,
    needs: '',
    addresses: [],
  })
  const held = { ...failure, held: 'notes.read' }
  assert.equal(failureWords(held, STRINGS.en).means, 'You have: notes.read. Other tools still work.')
  assert.deepEqual(
    [failureWords(held, STRINGS.ko).title, failureWords(held, STRINGS.ko).means],
    ['권한이 더 필요해요: notes.write', '지금 권한: notes.read. 다른 도구는 그대로 쓸 수 있어요.'],
  )
  /* The server's text, as text and no longer than 200 characters each. */
  const names = Array.from({ length: 40 }, (_, at) => '<b>scope' + at + '</b>').join(' ')
  const endless = failureWords({ ...failureOf(refused(names)), held: 'h'.repeat(900) }, STRINGS.en)
  assert.equal(endless.title, 'This needs more permission: ' + names.slice(0, 199) + '…')
  assert.equal(endless.means, 'You have: ' + 'h'.repeat(199) + '…. Other tools still work.')
  for (const odd of [7, '', null, ['a']]) assert.equal(failureWords({ ...failure, held: odd }, STRINGS.en).means, '', 'held: ' + JSON.stringify(odd))
})

test('failureWords: a sign-in that ended says so, with what to do where the page has a sign-in, in both languages', () => {
  const failure = failureOf(new UnauthorizedError())
  const words = (ended: unknown, lang: 'en' | 'ko' = 'en') => {
    const { title, means, signIn } = failureWords({ ...failure, ended }, STRINGS[lang])
    return [title, means, signIn]
  }
  assert.deepEqual(words('again'), ['The sign-in has ended.', 'Sign in again, then run it once more. What you typed stays.', true])
  assert.deepEqual(words('secrets'), [
    'The sign-in has ended.',
    'Sign in again, then run it once more. Values under secret names have to be typed again.',
    true,
  ])
  assert.deepEqual(words('only'), ['The sign-in has ended.', '', true], 'a server with no sign-in on the page: the first line only')
  assert.deepEqual(words('again', 'ko'), ['인증이 더 이상 유효하지 않아요.', '다시 인증한 뒤 한 번 더 실행해 주세요. 적은 값은 남아 있어요.', true])
  assert.deepEqual(words('secrets', 'ko'), [
    '인증이 더 이상 유효하지 않아요.',
    '다시 인증한 뒤 한 번 더 실행해 주세요. password, token 같은 이름의 값은 다시 적어야 해요.',
    true,
  ])
  /* Not told that it ended (a failure kept by an earlier version, or one of a connection of your own): as it was. */
  assert.deepEqual(words(undefined), [STRINGS.en.errWay, STRINGS.en.failAuth, undefined])
  assert.deepEqual(words('something else'), ['The sign-in has ended.', '', true])
  assert.deepEqual(failureWords({ ...failureOf(answered(401)), ended: 'again' }, STRINGS.en).tags, ['HTTP 401'])
})

test('failureWords: a 403 the browser cannot read the reason of says so, and leads to the guide on sign-in', () => {
  const failure = failureOf(answered(403), [request(403, {})])
  assert.deepEqual(failureWords(failure, STRINGS.en), {
    title: STRINGS.en.errWay,
    tags: ['HTTP 403'],
    means: 'The server refused this (403), and the browser could not read why.',
    help: 'sign-in',
    signIn: true,
    needs: '',
    addresses: [],
  })
  assert.equal(failureWords(failure, STRINGS.ko).means, '서버가 거절했어요 (403). 이유는 브라우저가 읽지 못했어요.')
  assert.equal(failureWords(failureOf(answered(403)), STRINGS.en).means, STRINGS.en.errHttpDenied, 'one that may have said why is as it was')
})

test('a request refused for its scope fails with the scope named: the page stays, nothing is asked of the authorization server, and the rest works', async (context) => {
  lab.scopes = ['notes.read']
  lab.scopeFor = { 'tools/call': 'notes.write' }
  lab.scopeSaid = 'Writing needs it'
  const page = openPage(context)
  const { asked, conn } = await page.press()
  assert.equal(asked, 'notes.read')
  const before = lab.asked.filter(({ path }) => path !== '/lab-mcp').length
  const error = await conn.send('tools/call', { name: 'echo', arguments: { text: 'hi' } }).then(
    () => null,
    (thrown: unknown) => thrown,
  )
  assert.equal(scopeAsked(error), 'notes.write')
  assert.deepEqual(failureOf(error, conn.trace.events), { kind: 'way', status: 403, why: 'scope', scope: 'notes.write', message: 'Writing needs it' })
  assert.equal(lab.asked.filter(({ path }) => path !== '/lab-mcp').length, before, 'no sign-in, no refresh, no look at the metadata')
  assert.deepEqual([conn.state, conn.needAuth, page.auth.signedIn(page.server).scope], ['connected', false, 'notes.read'])
  assert.equal((await conn.send('ping')) !== undefined, true, 'what the scope is enough for still answers')
})

test('signing in for a scope asks for it with the one held, and what was refused then answers', async (context) => {
  lab.scopes = ['notes.read']
  lab.scopeFor = { 'tools/call': 'notes.write' }
  const page = openPage(context)
  await page.press()
  const held = page.auth.signedIn(page.server).scope
  const { asked, conn } = await page.press({ anew: true, scope: scopesTogether(held, 'notes.write') })
  assert.equal(asked, 'notes.read notes.write')
  assert.equal(page.auth.signedIn(page.server).scope, 'notes.read notes.write')
  const answer = (await conn.send('tools/call', { name: 'echo', arguments: { text: 'hi' } })) as { content: { text: string }[] }
  assert.equal(answer.content[0].text, 'hi')
})

test('signing in again while signed in goes to the authorization page with the sign-in kept meanwhile, and without that it only connects', async (context) => {
  const page = openPage(context)
  await page.press()
  const first = page.auth.signedIn(page.server)
  /* As before: a press on a server that is signed in to connects with what is kept. */
  const stayed = await page.press()
  assert.deepEqual([stayed.asked, stayed.conn.state, lab.askedFor('/authorize').length], [null, 'connected', 1])
  /* Asked for again, the page leaves. The tokens are not sent or refreshed for it, and are still kept if it never comes back. */
  lab.asked.length = 0
  const kept = lab.hold('/authorize')
  const again = page.press({ anew: true })
  await kept.reached
  assert.deepEqual(page.auth.signedIn(page.server), first)
  assert.equal(lab.askedFor('/token').length, 0)
  assert.ok(
    lab.asked.every(({ path, headers }) => path !== '/lab-mcp' || !headers.authorization),
    'the press went without the token',
  )
  kept.letGo()
  assert.equal((await again).conn.state, 'connected')
  assert.notDeepEqual(page.auth.signedIn(page.server), first)
  /* A connection that opens by itself afterwards has the tokens as ever. */
  const later = page.newConn()
  await later.connect()
  assert.equal(later.state, 'connected')
})

test('signing in again at a server that lets anybody connect goes to the authorization page too, and does not go on as a stranger', async (context) => {
  lab.asksOnlyFor = 'tools/call'
  lab.scopes = ['notes.read', 'profile']
  const call = (conn: Conn) => conn.send('tools/call', { name: 'echo', arguments: { text: 'hi' } })
  const page = openPage(context)
  const stranger = page.newConn()
  await stranger.connect()
  await assert.rejects(call(stranger))
  assert.equal((await page.press({ on: stranger })).asked, 'notes.read profile')
  /* The page came back, a load of its own: nothing has been refused in it yet. */
  const { asked, conn } = await page.press({ anew: true })
  assert.deepEqual([asked, conn.state, lab.askedFor('/authorize').length], ['notes.read profile', 'connected', 2])
  assert.ok(await call(conn))
  /* A 403 says which scope one request lacked. Signing in again is for all of what the server names, not for that one alone. */
  lab.scopeFor = { 'tools/call': 'notes.write' }
  await assert.rejects(call(conn))
  assert.equal((await page.press({ anew: true, on: conn })).asked, 'notes.read profile')
})

test('refused for its scope while connecting, a server waits for a sign-in as one that answers 401 does', async (context) => {
  const page = openPage(context)
  await page.press()
  lab.scopeFor = { initialize: 'notes.admin' }
  const conn = page.newConn()
  const error = await conn.connect().then(
    () => null,
    (thrown: unknown) => thrown,
  )
  assert.equal(scopeAsked(error), 'notes.admin')
  assert.deepEqual([conn.state, conn.needAuth], ['failed', true])
  assert.equal(lab.askedFor('/authorize').length, 1, 'only the sign-in of before')
  const { asked, conn: signed } = await page.press({ anew: true, scope: scopesTogether(page.auth.signedIn(page.server).scope, scopeAsked(conn.failure)) })
  assert.equal(asked, 'notes.admin')
  assert.equal(signed.state, 'connected')
})

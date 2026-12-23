/*
 * sharedRefresh (src/oauth-refresh.js): one refresh of a token for all who ask at the same moment. The whole of it, with the SDK and an
 * authorization server that takes a refresh token once, is in oauth.test.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sharedRefresh } from '../src/oauth-refresh.js'

const TOKEN_URL = 'https://as.example/token'
let unique = 0
/* A refresh token of its own for each test: what is under way is kept for the page, not for one fetch. */
const newToken = () => 'refresh-' + ++unique
const form = (fields: Record<string, string>) => ({ method: 'POST', body: new URLSearchParams(fields) })
const refreshWith = (token: string, more: Record<string, string> = {}) =>
  form({ grant_type: 'refresh_token', refresh_token: token, client_id: 'client-1', ...more })

/* An authorization server that answers when told to: what it was asked, and the answer to each. */
function server() {
  const asked: { url: string; body: string; answer: (response: Response) => void; fail: (error: Error) => void }[] = []
  const fetchFn = (url: string | URL, init?: RequestInit) =>
    new Promise<Response>((answer, fail) => void asked.push({ url: String(url), body: String(init && init.body), answer, fail }))
  return { asked, fetchFn }
}
const tokens = (fields: Record<string, string>) =>
  Response.json({ access_token: 'access-new', token_type: 'Bearer', ...fields }, { headers: { 'x-from': 'as' } })
const settled = () => new Promise((done) => setTimeout(done, 5))

test('two equal refresh requests at once: one is sent, and each gets the answer to read for itself', async () => {
  const { asked, fetchFn } = server()
  const shared = sharedRefresh(fetchFn)
  const token = newToken()
  const both = [shared(TOKEN_URL, refreshWith(token)), shared(new URL(TOKEN_URL), refreshWith(token))]
  await settled()
  assert.equal(asked.length, 1)
  asked[0].answer(tokens({ refresh_token: 'refresh-next' }))
  const [first, second] = await Promise.all(both)
  assert.notEqual(first, second)
  assert.deepEqual([second.status, second.headers.get('x-from'), second.headers.get('content-type')], [200, 'as', 'application/json'])
  const said = { access_token: 'access-new', token_type: 'Bearer', refresh_token: 'refresh-next' }
  assert.deepEqual([await first.json(), await second.json()], [said, said])
})

test('a refusal is shared too, and the next request after it is sent', async () => {
  const { asked, fetchFn } = server()
  const shared = sharedRefresh(fetchFn)
  const token = newToken()
  const both = [shared(TOKEN_URL, refreshWith(token)), shared(TOKEN_URL, refreshWith(token))]
  await settled()
  asked[0].answer(Response.json({ error: 'invalid_grant' }, { status: 400 }))
  const [first, second] = await Promise.all(both)
  assert.deepEqual([first.status, second.status, await second.json()], [400, 400, { error: 'invalid_grant' }])
  await settled()
  void shared(TOKEN_URL, refreshWith(token))
  await settled()
  assert.equal(asked.length, 2)
})

test('what differs is asked by itself: another refresh token, client, scope, address or secret, and any other request', async () => {
  const { asked, fetchFn } = server()
  const shared = sharedRefresh(fetchFn)
  const token = newToken()
  const basic = (secret: string) => ({ ...refreshWith(token), headers: new Headers({ authorization: 'Basic ' + btoa('client-1:' + secret) }) })
  const requests: [string, RequestInit | undefined][] = [
    [TOKEN_URL, refreshWith(token)],
    [TOKEN_URL, refreshWith(newToken())],
    [TOKEN_URL, refreshWith(token, { client_id: 'client-2' })],
    [TOKEN_URL, refreshWith(token, { scope: 'read' })],
    ['https://other.example/token', refreshWith(token)],
    [TOKEN_URL, basic('one')],
    [TOKEN_URL, basic('two')],
    [TOKEN_URL, form({ grant_type: 'authorization_code', code: 'code-1' })],
    [TOKEN_URL, form({ grant_type: 'authorization_code', code: 'code-1' })],
    [TOKEN_URL, { method: 'POST', body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: token }) }],
    [TOKEN_URL, { method: 'POST', body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: token }) }],
    [TOKEN_URL + '?grant_type=refresh_token&refresh_token=' + token, undefined],
    [TOKEN_URL + '?grant_type=refresh_token&refresh_token=' + token, { method: 'GET' }],
  ]
  for (const [url, init] of requests) void shared(url, init)
  await settled()
  assert.equal(asked.length, requests.length)
  for (const request of asked) request.answer(Response.json({ error: 'invalid_grant' }, { status: 400 }))
})

test('an answer that replaced the refresh token is kept for one who asks with the old one just after, and for ten seconds', async () => {
  const { asked, fetchFn } = server()
  let clock = 1000
  const shared = sharedRefresh(fetchFn, () => clock)
  const token = newToken()
  const first = shared(TOKEN_URL, refreshWith(token))
  await settled()
  asked[0].answer(tokens({ refresh_token: 'refresh-next' }))
  await (await first).json()
  await settled()
  /* The one who read the old token before the new one was saved. */
  clock += 9000
  const late = await shared(TOKEN_URL, refreshWith(token))
  assert.deepEqual([asked.length, (await late.json()).refresh_token], [1, 'refresh-next'])
  clock += 1001
  void shared(TOKEN_URL, refreshWith(token))
  await settled()
  assert.equal(asked.length, 2, 'asked again after that')
})

test('an answer that left the refresh token as it was is not kept: the next refresh is a new request', async () => {
  for (const fields of [{}, { refresh_token: 'same' }]) {
    const { asked, fetchFn } = server()
    const shared = sharedRefresh(fetchFn)
    const token = 'refresh_token' in fields ? 'same' : newToken()
    const first = shared(TOKEN_URL, refreshWith(token))
    await settled()
    asked[0].answer(tokens(fields))
    await (await first).json()
    await settled()
    void shared(TOKEN_URL, refreshWith(token))
    await settled()
    assert.equal(asked.length, 2)
    asked[1].answer(tokens(fields))
    await settled()
  }
})

test('a request that got no answer leaves the one who waited to ask by itself', async () => {
  const { asked, fetchFn } = server()
  const shared = sharedRefresh(fetchFn)
  const token = newToken()
  const first = shared(TOKEN_URL, refreshWith(token))
  const second = shared(TOKEN_URL, refreshWith(token))
  await settled()
  asked[0].fail(new TypeError('Failed to fetch'))
  await assert.rejects(first, /Failed to fetch/)
  await settled()
  assert.equal(asked.length, 2)
  asked[1].answer(tokens({}))
  assert.equal((await second).status, 200)
})

test('an answer that cannot be made a second time is not handed on: a hidden redirect, or a body that breaks off', async () => {
  for (const answer of [
    () => Object.assign(Response.error(), { clone: () => Response.error() }),
    () => new Response(new ReadableStream({ pull: (controller) => controller.error(new Error('broke off')) }), { status: 200 }),
  ]) {
    const { asked, fetchFn } = server()
    const shared = sharedRefresh(fetchFn)
    const token = newToken()
    const first = shared(TOKEN_URL, refreshWith(token))
    const second = shared(TOKEN_URL, refreshWith(token))
    await settled()
    const given = answer()
    asked[0].answer(given)
    assert.equal(await first, given, 'the one who asked gets the answer as it came')
    await settled()
    assert.equal(asked.length, 2)
    asked[1].answer(tokens({}))
    assert.equal((await second).status, 200)
  }
})

test('one that is never answered is waited for no longer than twenty seconds: then one of those waiting asks again, for all of them', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const turns = async () => {
    for (let turn = 0; turn < 20; turn++) await Promise.resolve()
  }
  const { asked, fetchFn } = server()
  const shared = sharedRefresh(fetchFn)
  const token = newToken()
  void shared(TOKEN_URL, refreshWith(token))
  const waiting = [shared(TOKEN_URL, refreshWith(token)), shared(TOKEN_URL, refreshWith(token))]
  await turns()
  context.mock.timers.tick(19999)
  await turns()
  assert.equal(asked.length, 1)
  context.mock.timers.tick(1)
  await turns()
  assert.equal(asked.length, 2, 'one request for the two')
  asked[1].answer(Response.json({ access_token: 'access-new', token_type: 'Bearer', refresh_token: 'refresh-next' }))
  context.mock.timers.reset()
  const said = await Promise.all((await Promise.all(waiting)).map((response) => response.json()))
  assert.deepEqual(
    said.map((tokens) => tokens.refresh_token),
    ['refresh-next', 'refresh-next'],
  )
})

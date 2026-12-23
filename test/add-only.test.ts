/*
 * Which failed connection is one the browser was kept from (src/add-only.js), so the server may still be added to an AI app.
 * The link that only adds is read in test/share.test.ts, and what the page does with both is in test/browser-add-only.test.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createTrace } from '../src/trace.js'
import { blockedByBrowser } from '../src/add-only.js'
import { STRINGS } from '../src/strings.js'
import { STRINGS as ADD_TO_AI_STRINGS } from '../src/add-to-ai-strings.js'

/* A connection whose one request got no answer the page could read: answered is whether the server is there all the same. */
async function failedAt(server: string, asked: string, answered: boolean) {
  const fake = async (_address: unknown, init?: RequestInit) => {
    if (init && init.mode === 'no-cors' && answered) return new Response(null)
    throw new TypeError('Failed to fetch')
  }
  const trace = createTrace({ url: server, fetch: fake, probe: true })
  await assert.rejects(trace.fetch(asked, { method: 'POST', body: '{"jsonrpc":"2.0","id":1,"method":"initialize"}' }), TypeError)
  await new Promise((resolve) => setTimeout(resolve, 0))
  return { state: 'failed', needAuth: false, server: { url: server }, trace }
}

test('blockedByBrowser: a server that is there but does not let this page read it, and no other failure', async () => {
  const server = 'https://s.example/mcp'
  const blocked = await failedAt(server, server, true)
  assert.equal(blocked.trace.events[0].reach, 'cors')
  assert.equal(blockedByBrowser(blocked), true)
  assert.equal(blockedByBrowser({ ...blocked, state: 'connecting' }), false, 'only once it has failed')
  assert.equal(blockedByBrowser({ ...blocked, state: 'connected' }), false, 'a later connection that works')
  assert.equal(blockedByBrowser({ ...blocked, needAuth: true }), false, 'a sign-in is not the browser')

  const gone = await failedAt(server, server, false)
  assert.equal(gone.trace.events[0].reach, 'unreachable')
  assert.equal(blockedByBrowser(gone), false, 'a server that does not answer would not answer an AI app either')

  const elsewhere = await failedAt(server, 'https://as.example/token', true)
  assert.equal(elsewhere.trace.events[0].reach, 'cors')
  assert.equal(blockedByBrowser(elsewhere), false, 'the request that failed went to the sign-in, not to the server')

  for (const local of ['http://localhost:3000/mcp', 'http://127.0.0.1:3000/mcp', 'http://[::1]:3000/mcp']) {
    const here = await failedAt(local, local, true)
    assert.equal(blockedByBrowser(here), false, local + ': an AI app elsewhere cannot reach this computer')
  }

  const untouched = { state: 'failed', needAuth: false, server: { url: server }, trace: createTrace({ url: server }) }
  assert.equal(blockedByBrowser(untouched), false, 'nothing was asked, so nothing is known')
  assert.equal(blockedByBrowser(undefined), false)
  assert.equal(blockedByBrowser(null), false)
})

test('the words of a link that only adds and of a blocked server: both languages, the server and the address in their places', () => {
  for (const lang of ['en', 'ko'] as const) {
    for (const key of ['failBlockedAdd', 'addedOnly', 'tryHere', 'shareAddOnly'] as const) assert.ok(STRINGS[lang][key], lang + ' ' + key)
    assert.match(STRINGS[lang].addedOnly, /\{v\}/, lang)
    assert.match(ADD_TO_AI_STRINGS[lang].addUntried, /\{s\}/, lang)
  }
  for (const text of [STRINGS.ko.failBlockedAdd, STRINGS.ko.addedOnly, STRINGS.ko.tryHere, STRINGS.ko.shareAddOnly, ADD_TO_AI_STRINGS.ko.addUntried])
    assert.doesNotMatch(text, /니다|[\u2014\u2013\u00b7]/, text)
})

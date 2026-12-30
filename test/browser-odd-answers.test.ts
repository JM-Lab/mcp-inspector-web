/*
 * A server that does not answer as it should, in a real browser: a list it cannot give, a form with odd parts, an answer too deep to be
 * indented, a stream that ends with no answer in it, a subscription it leaves out, a handshake that never ends. What was left out of a list
 * is in browser-left-out.test.ts, and what the connection makes of such answers in left-out.test.ts and stream-ended.test.ts.
 */
import type http from 'node:http'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { STRINGS } from '../src/strings.js'
import { browser, mcp, mount, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'
import { listingServer, refuse } from './support/listing-server.ts'

const { route, lists, instead } = listingServer()
useBrowser({ mcpRoute: route })
const input = { type: 'object' }
const LINE = `document.querySelector('.mcpi-left-out').textContent`
const show = (path = '/listing', lang = 'en') => mount({ lang, servers: [{ key: 'l', name: 'Listing', url: mcp.base + path }] })
const failure = `document.querySelector('.mcpi-pane .mcpi-out').innerText`
/* The answer to a call: what a test wants in it, as JSON of any size. */
const answering = (result: string) => (res: http.ServerResponse, id: number) =>
  void res.writeHead(200, { 'content-type': 'application/json' }).end('{"jsonrpc":"2.0","id":' + id + ',"result":' + result + '}')
const inText = (text: string) => answering(JSON.stringify({ content: [{ type: 'text', text }] }))

test('browser: a server that does not answer as it should', { skip, timeout: 120000 }, async (suite) => {
  suite.beforeEach(async () => {
    await plainBrowser()
    for (const method of Object.keys(instead)) delete instead[method]
    Object.assign(lists, {
      tools: [{ name: 'a', inputSchema: input }],
      prompts: [{ name: 'p' }],
      resources: [{ uri: 'test://r', name: 'r' }],
      resourceTemplates: [],
    })
  })

  await suite.test('a list it cannot give is said in its own tab, with its words, and everything else works', async () => {
    instead['prompts/list'] = refuse(-32603, 'the <b>database</b> is away')
    await show()
    assert.deepEqual(await browser.run(`[$t.status(), $t.count('Tools'), $t.count('Prompts'), $t.count('Resources'), ${LINE}]`), ['Connected', 1, 0, 1, ''])
    await browser.run(`$t.run(); true`)
    await browser.until(`$t.out() === 'it is a'`)
    await browser.run(`$t.tab('Prompts').click(); true`)
    const pane = `document.querySelector('.mcpi-pane').textContent`
    assert.deepEqual(await browser.run(`[${LINE}, ${pane}]`), ['The server could not give this list: the <b>database</b> is away', ''])
    /* Read again, it is there, and the line is gone. */
    delete instead['prompts/list']
    await browser.run(`$t.button('Reconnect').click(); true`)
    await browser.until(`$t.status() === 'Connected' && $t.count('Prompts') === 1`)
    assert.equal(await browser.run(LINE), '')
  })

  await suite.test('the same in Korean, with a whole page for an error, on a phone', async () => {
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 900, deviceScaleFactor: 1, mobile: false })
    instead['resources/list'] = (res) => void res.writeHead(500, { 'content-type': 'text/html' }).end('<h1>' + 'x'.repeat(5000) + '</h1>')
    await show('/listing', 'ko')
    await browser.run(`$t.tab('Resources').click(); true`)
    assert.equal(await browser.run(LINE), '서버에서 이 목록을 받지 못했어요. HTTP 500')
    assert.equal(await browser.run('document.documentElement.scrollWidth <= 360'), true, 'nothing is wider than a phone')
    await browser.send('Emulation.clearDeviceMetricsOverride')
  })

  await suite.test('a tool whose schema has odd parts opens with a form, and the list names the tool that is open', async () => {
    const odd = { either: { anyOf: 5 }, one: { oneOf: ['x', null] }, some: { anyOf: { type: 'number' } }, flags: { oneOf: [true, 3] } }
    lists.tools = [
      { name: 'a', inputSchema: input },
      { name: 'odd', inputSchema: { type: 'object', properties: odd } },
    ]
    await show('/listing-modern')
    await browser.run(`$t.pick('odd'); true`)
    const names = `[...document.querySelectorAll('.mcpi-pane [data-field]')].map((field) => field.dataset.field).sort()`
    assert.deepEqual(await browser.run(`[document.querySelector('.mcpi-pane h3').textContent, document.querySelector('.mcpi-pick.is-on').textContent]`), [
      'odd',
      'odd',
    ])
    assert.deepEqual(await browser.run(names), ['either', 'flags', 'one', 'some'])
    await browser.run(`$t.set($t.field('some'), '5'); $t.run(); true`)
    await browser.until(`$t.out() === 'it is odd'`)
  })

  await suite.test('an answer too deep to be indented, or with megabytes in one string, shows all the same, and Run can be pressed again', async () => {
    await show()
    const deep = '['.repeat(60000) + ']'.repeat(60000)
    const long = JSON.stringify({ log: 'line \\ "\n'.repeat(1200000) })
    for (const text of [deep, long]) {
      instead['tools/call'] = inText(text)
      await browser.run(`$t.run(); true`)
      /* As it came, or indented by a browser that can go through that much. */
      await browser.until(`document.querySelector('.mcpi-pane .mcpi-res pre')?.textContent.length >= ${text.length}`, 20000)
      assert.equal(await browser.run(`document.querySelector('.mcpi-pane .mcpi-run').disabled`), false)
    }
    /* Deep in the part that is no text: there is nothing to show it as, and that is said. */
    instead['tools/call'] = answering('{"content":[],"structuredContent":{"a":' + deep + '}}')
    await browser.run(`$t.run(); true`)
    await browser.until(`!document.querySelector('.mcpi-pane .mcpi-run').disabled`, 20000)
    assert.ok(String(await browser.run(failure)).trim())
    delete instead['tools/call']
    await browser.run(`$t.run(); true`)
    await browser.until(`$t.out() === 'it is a'`)
  })

  await suite.test('an answer nested 3,000 deep is shown as it came, and Debug and History do not stop at it', async () => {
    await show()
    const deep = '['.repeat(3000) + '"the very bottom"' + ']'.repeat(3000)
    instead['tools/call'] = answering('{"content":[{"type":"text","text":"it is deep"}],"structuredContent":{"a":' + deep + '}}')
    await browser.run(`$t.run(); true`)
    await browser.until(`document.querySelector('.mcpi-pane .mcpi-structured pre')?.textContent.includes('the very bottom')`)
    assert.match(await browser.run(`document.querySelector('.mcpi-pane .mcpi-out').textContent`), /it is deep/)
    const kept = await browser.until(
      `new Promise((resolve) => { const request = indexedDB.open('mcpi-history'); request.onsuccess = () => { const all = request.result.transaction('calls').objectStore('calls').getAll(); all.onsuccess = () => { resolve(all.result.map((call) => call.result).find((result) => result === '[REDACTED]')); request.result.close() } } })`,
    )
    assert.equal(kept, '[REDACTED]', 'too deep to look for secrets in: hidden whole')
    await browser.run(
      `$t.tab('Debug').click(); document.querySelector('.mcpi-dbg-check input').click(); document.querySelector('.mcpi-dbg-pill[data-mode=log]').click(); true`,
    )
    await browser.until(`document.querySelector('.mcpi-dbg-log')?.textContent.includes('tools/call')`)
    const log = await browser.run(`document.querySelector('.mcpi-dbg-log').textContent`)
    assert.match(log, /\[REDACTED\]/)
    assert.doesNotMatch(log, /it is deep|the very bottom/)
  })

  await suite.test('answers with thousands of secrets: shown as they came, and none of them is in Debug', async () => {
    const list = (call: number) =>
      Array.from({ length: 3000 }, (_, at) => ({ id: at, name: 'user ' + at, token: `tok_${call}_${(at * 7919).toString(36).padStart(9, 'x')}` }))
    await show()
    for (const call of [1, 2, 3]) {
      instead['tools/call'] = inText(JSON.stringify(list(call)))
      await browser.run(`$t.run(); true`)
      await browser.until(`document.querySelector('.mcpi-pane .mcpi-res pre')?.textContent.includes('tok_${call}_')`, 20000)
    }
    await browser.run(
      `$t.tab('Debug').click(); document.querySelector('.mcpi-dbg-check input').click(); document.querySelector('.mcpi-dbg-pill[data-mode=log]').click(); true`,
    )
    await browser.until(`document.querySelector('.mcpi-dbg-log')?.textContent.includes('[REDACTED]')`, 20000)
    assert.doesNotMatch(await browser.run(`document.querySelector('.mcpi-dbg-log').textContent`), /tok_/)
  })

  await suite.test('a stream that ends with no answer in it says so at once, in English and in Korean, with no limit to change', async () => {
    instead['tools/call'] = (res) => void res.writeHead(200, { 'content-type': 'text/event-stream' }).end(': nothing\n\n')
    for (const lang of ['en', 'ko'] as const) {
      await show('/listing', lang)
      await browser.run(`$t.run(); true`)
      await browser.until(`!document.querySelector('.mcpi-pane .mcpi-run').disabled && !document.querySelector('.mcpi-pane .mcpi-out').hidden`, 5000)
      const said = String(await browser.run(failure))
      assert.ok(said.includes(STRINGS[lang].failStreamEnded) && said.includes(STRINGS[lang].errWay), said)
      assert.equal(await browser.run(`document.querySelectorAll('.mcpi-pane .mcpi-out .mcpi-btn').length`), 0, 'no button of a limit')
      assert.equal(await browser.run(`document.querySelector('.mcpi-status').dataset.state`), 'connected')
    }
  })

  await suite.test('a subscription the server leaves the resource out of says so, in English and in Korean', async () => {
    instead['subscriptions/listen'] = (res, id) => {
      const params = { _meta: { 'io.modelcontextprotocol/subscriptionId': id }, notifications: {} }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write('data: ' + JSON.stringify({ jsonrpc: '2.0', method: 'notifications/subscriptions/acknowledged', params }) + '\n\n')
    }
    for (const lang of ['en', 'ko'] as const) {
      const words = STRINGS[lang]
      await show('/listing-modern', lang)
      await browser.run(`$t.tab(${JSON.stringify(words.tabResources)}).click(); $t.button(${JSON.stringify(words.btnSubscribe)}).click(); true`)
      await browser.until(`!document.querySelector('.mcpi-pane .mcpi-out').hidden`)
      const said = String(await browser.run(failure))
      assert.ok(said.includes(words.errServer) && said.includes(words.errSubscription), said)
      assert.ok(await browser.run(`!!$t.button(${JSON.stringify(words.btnSubscribe)})`), 'it is not on')
    }
  })

  await suite.test('Cancel ends a call that waits for a connection still being made, and nothing connects for it later', async () => {
    await mount({ lang: 'en', servers: [{ key: 'l', name: 'Listing', url: mcp.base + '/listing', timeouts: { connect: 1500 } }] })
    let handshakes = 0
    instead.initialize = () => void handshakes++
    await browser.run(`$t.button('Reconnect').click(); $t.run(); true`)
    await browser.until(`$t.button('Cancel', document.querySelector('.mcpi-pane'))`)
    await browser.run(`$t.button('Cancel', document.querySelector('.mcpi-pane')).click(); true`)
    await browser.until(`$t.out() === 'Cancelled'`, 3000)
    assert.deepEqual(await browser.run(`[document.querySelector('.mcpi-pane .mcpi-run').disabled, document.querySelector('.mcpi-status').dataset.state]`), [
      false,
      'connecting',
    ])
    /* The connection it waited for fails at its time limit. */
    await browser.until(`document.querySelector('.mcpi-status').dataset.state === 'failed'`)
    await new Promise((resolve) => setTimeout(resolve, 500))
    assert.deepEqual([handshakes, await browser.run(`document.querySelector('.mcpi-status').dataset.state`)], [1, 'failed'])
  })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

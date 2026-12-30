/*
 * Values a tool wants in a header too (x-mcp-header), in a real browser: the SDK does not send them from one, so the inspector does. The rules of
 * the headers alone are in mirror-headers.test.ts, and the servers in test/support/mirror-server.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type http from 'node:http'
import { browser, mcp, mount, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'
import { startMcpServer } from './support/mcp-server.ts'
import { mirrorServer } from './support/mirror-server.ts'

const open = mirrorServer()
useBrowser({ mcpFixtures: open.fixtures, mcpRoute: open.route })

const run = (js: string) => browser.run(js + '; true')
const show = async (path: string, options: Record<string, unknown> = {}, base = mcp.base) => {
  await mount({ lang: 'en', servers: [{ key: 'mirror', name: 'Mirror', url: base + path }], ...options })
  await run(`$t.pick('forecast')`)
}
/* Runs what is in the form, and waits for the answer in place of the one before. */
const answer = async () => {
  await run(`document.querySelector('.mcpi-pane .mcpi-res').textContent = ''; $t.run()`)
  await browser.until(`!document.querySelector('.mcpi-pane .mcpi-busy') && $t.out()`, 15000)
  return browser.run('$t.out()') as Promise<string>
}
const paramsOf = (headers: Record<string, unknown> = {}) => Object.fromEntries(Object.entries(headers).filter(([name]) => name.startsWith('mcp-param-')))

test('browser: values that go in a header too', { skip, timeout: 180000 }, async (suite) => {
  suite.beforeEach(plainBrowser)

  await suite.test('they arrive with the call, in words of any language, and the server finds that the two agree', async () => {
    await show('/mirror-mcp')
    await run(`$t.set($t.field('city'), 'Seoul Station'); $t.set($t.field('days'), '3')`)
    assert.deepEqual(JSON.parse(await answer()), { city: 'Seoul Station', days: 3 })
    assert.deepEqual(paramsOf(open.calls.at(-1)), { 'mcp-param-city': 'Seoul Station', 'mcp-param-days': '3' }, 'none for what is left empty')

    await run(`$t.set($t.field('city'), '서울'); $t.set($t.field('days'), ''); $t.set($t.field('place'), '{ "region": "=?base64?x?=" }')`)
    assert.deepEqual(JSON.parse(await answer()), { city: '서울', place: { region: '=?base64?x?=' } })
    assert.deepEqual(paramsOf(open.calls.at(-1)), { 'mcp-param-city': '=?base64?7ISc7Jq4?=', 'mcp-param-region': '=?base64?PT9iYXNlNjQ/eD89?=' })

    const before = open.calls.length
    await run(`$t.pick('plain'); $t.set($t.field('city'), 'Seoul')`)
    assert.deepEqual(JSON.parse(await answer()), { city: 'Seoul' })
    assert.equal(open.calls.length, before + 1)
    assert.deepEqual(paramsOf(open.calls.at(-1)), {}, 'a tool that wants none gets none')
  })

  await suite.test('a server of the 2025 way gets none', async () => {
    await show('/mirror-2025-mcp')
    const before = open.earlier.length
    await run(`$t.set($t.field('city'), '서울')`)
    assert.deepEqual(JSON.parse(await answer()), { city: '서울' })
    assert.ok(open.earlier.length > before)
    for (const headers of open.earlier) assert.deepEqual(paramsOf(headers), {})
  })

  await suite.test('Debug hides what is in them, and an ordinary value is no secret for that: it stays readable in the message', async () => {
    await show('/mirror-mcp')
    await run(`$t.set($t.field('city'), 'Seoul Station'); $t.set($t.field('api_key'), 'sk-비밀-12345')`)
    assert.match(await answer(), /Seoul Station/)
    assert.equal(paramsOf(open.calls.at(-1))['mcp-param-key'], '=?base64?' + Buffer.from('sk-비밀-12345').toString('base64') + '?=', 'the server gets it')
    await run(`$t.tab('Debug').click()`)
    const row = `[...document.querySelectorAll('.mcpi-pane .mcpi-dbg-row')].find((one) => /tools\\/call/.test(one.textContent))`
    await browser.until(row)
    await run(row + `.open = true`)
    await browser.until(`/mcp-param-city/.test(${row}.textContent)`)
    const shown: string = await browser.run(`${row}.textContent`)
    assert.match(shown, /mcp-param-city: \[REDACTED\]/)
    assert.match(shown, /"city": "Seoul Station"/)
    assert.match(shown, /"api_key": "\[REDACTED\]"/)
    assert.doesNotMatch(shown, /비밀|c2st/)
  })

  await suite.test('they go to the address of the server and not on to another site it points at', async () => {
    const elsewhere: http.IncomingHttpHeaders[] = []
    const other = await startMcpServer({ cors: true, route: (req) => (elsewhere.push(req.headers), false) })
    const calls: http.IncomingHttpHeaders[] = []
    const server = await startMcpServer({
      cors: true,
      fixtures: open.fixtures,
      route: (req, res) => {
        if (req.headers['mcp-method'] !== 'tools/call') return false
        calls.push(req.headers)
        res.writeHead(307, { location: other.base + '/mirror-mcp' }).end()
        return true
      },
    })
    try {
      await show('/mirror-mcp', {}, server.base)
      await run(`$t.set($t.field('city'), 'Seoul')`)
      await answer()
      assert.deepEqual(calls.map(paramsOf), [{ 'mcp-param-city': 'Seoul' }])
      assert.deepEqual(elsewhere, [])
    } finally {
      await server.close()
      await other.close()
    }
  })
})

test('browser: a header the server does not allow from a browser', { skip, timeout: 180000 }, async (suite) => {
  suite.beforeEach(plainBrowser)
  const narrow = mirrorServer()
  let base = ''
  let stop: () => unknown = () => {}
  suite.before(async () => {
    const server = await startMcpServer({ fixtures: narrow.fixtures, route: narrow.route })
    base = server.base
    stop = server.close
  })
  suite.after(() => stop())

  await suite.test('one try, and the sentence that names the header, in both languages', async () => {
    await show('/narrow-mcp', {}, base)
    await run(`$t.set($t.field('city'), 'Seoul')`)
    const from = narrow.methods.length
    const said = await answer()
    assert.match(said, /The request failed on the way/)
    assert.match(said, /the server must list Mcp-Param-City in Access-Control-Allow-Headers \(CORS\)\. The call cannot go without it, so it was not sent\./)
    assert.equal(narrow.calls.length, 0, 'no call reached the server, with the header or without')
    /* What tells the header from a server that is down or that breaks calls off. The browser asks about the headers of each (OPTIONS). */
    const asked = narrow.methods.slice(from).filter((method) => method !== 'OPTIONS')
    assert.ok(asked.includes('POST server/discover'))
    assert.deepEqual(new Set(asked), new Set(['GET', 'POST server/discover']))

    await run(`$t.pick('plain'); $t.set($t.field('city'), 'Seoul')`)
    assert.deepEqual(JSON.parse(await answer()), { city: 'Seoul' }, 'a tool that wants no header runs')

    await show('/narrow-mcp', { lang: 'ko' }, base)
    await run(`$t.set($t.field('city'), 'Busan'); $t.set($t.field('days'), '2')`)
    assert.match(await answer(), /서버의 Access-Control-Allow-Headers\(CORS\)에 Mcp-Param-City, Mcp-Param-Days 헤더가 있어야 해요/)
  })

  await suite.test('a header is not blamed for a server that is gone, a call that breaks off, or an answer the page may not read', async () => {
    const calls: unknown[] = []
    const ends = {
      'breaks off': (req: http.IncomingMessage) => void req.socket.destroy(),
      'a gateway answers for the server, with no CORS headers': (_: http.IncomingMessage, res: http.ServerResponse) => {
        for (const name of res.getHeaderNames()) res.removeHeader(name)
        res.writeHead(502, { 'content-type': 'text/plain' }).end('Bad Gateway')
      },
      gone: null,
    }
    for (const [why, end] of Object.entries(ends)) {
      calls.length = 0
      const server = await startMcpServer({
        cors: true,
        fixtures: narrow.fixtures,
        route: (req, res) => {
          if (!end || req.headers['mcp-method'] !== 'tools/call') return false
          calls.push(req.headers['mcp-param-city'])
          end(req, res)
          return true
        },
      })
      try {
        await show('/mirror-mcp', {}, server.base)
        await run(`$t.set($t.field('city'), 'Seoul')`)
        if (!end) await server.close()
        const said = await answer()
        assert.match(said, /Could not reach the server from the browser/, why)
        assert.doesNotMatch(said, /Mcp-Param/, why)
        assert.deepEqual(calls, end ? ['Seoul'] : [], why + ': the call reached the server, and once')
      } finally {
        if (end) await server.close()
      }
    }
  })

  await suite.test('Cancel ends the wait for the reason at once', async () => {
    const held: (() => void)[] = []
    let isHolding = false
    const server = await startMcpServer({
      fixtures: narrow.fixtures,
      /* As the narrow server, but it stops answering the question whether it is there. */
      route: async (req, res, url) => {
        if (isHolding && req.headers['mcp-method'] === 'server/discover') return new Promise<boolean>((resolve) => held.push(() => resolve(true)))
        return narrow.route(req, res, url)
      },
    })
    try {
      await show('/narrow-mcp', {}, server.base)
      isHolding = true
      await run(`$t.set($t.field('city'), 'Seoul'); $t.run()`)
      for (let tries = 0; !held.length && tries < 500; tries++) await new Promise((resolve) => setTimeout(resolve, 20))
      assert.ok(held.length, 'the inspector asked whether the server is there')
      const from = performance.now()
      await run(`$t.button('Cancel', document.querySelector('.mcpi-pane')).click()`)
      await browser.until(`!document.querySelector('.mcpi-pane .mcpi-busy') && /Cancelled/.test($t.out())`)
      assert.ok(performance.now() - from < 3500)
    } finally {
      for (const done of held) done()
      await server.close()
    }
  })
})

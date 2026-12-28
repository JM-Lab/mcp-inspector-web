/*
 * A connection in a real browser, on what test/support/browser-harness.ts starts, with the servers of test/support/odd-servers.ts:
 * what a person sees of it, and what the browser really sends (test/conn.test.ts has the rest, in node).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HELPERS, browser, mcp, mount, origin, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'
import { startMcpServer } from './support/mcp-server.ts'
import { oddServers } from './support/odd-servers.ts'

const odd = oddServers()

/* An address of the MCP server that sends each request on to another origin, the page server, which takes whatever comes. */
const sentOn: { method?: string; key?: string | string[] }[] = []
const anyOrigin = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization', 'access-control-allow-methods': '*' }
let sendsOn = 0
useBrowser({
  mcpFixtures: odd.fixtures,
  mcpRoute: (req, res, url) => {
    if (url.pathname !== '/moved-away-mcp') return odd.route(req, res, url)
    if (req.method !== 'OPTIONS') sendsOn++
    res.writeHead(req.method === 'OPTIONS' ? 204 : 307, { ...anyOrigin, location: origin + '/elsewhere-mcp' }).end()
    return true
  },
  pageRoute: (req, res, url) => {
    if (url.pathname !== '/elsewhere-mcp') return false
    sentOn.push({ method: req.method, key: req.headers['x-api-key'] || req.headers.authorization })
    res.writeHead(req.method === 'OPTIONS' ? 204 : 200, { ...anyOrigin, 'content-type': 'application/json' }).end('{}')
    return true
  },
})

const serverAt = (path: string, more: Record<string, unknown> = {}) => ({ key: 'odd', name: 'Odd', url: mcp.base + path, ...more })

test('browser: what a connection asks of its server', { skip, timeout: 120000 }, async (suite) => {
  suite.beforeEach(plainBrowser)

  await suite.test('Read pressed again shows the resource as it is now, though the server lets it be kept', async () => {
    await mount({ lang: 'en', servers: [serverAt('/reading-mcp')] })
    await browser.run(`$t.tab('Resources').click(); $t.pick('reading'); $t.run(); true`)
    await browser.until(`$t.out().includes('read 1')`, 10000)
    await browser.run(`$t.run(); true`)
    await browser.until(`$t.out().includes('read 2')`, 10000)
    assert.equal(odd.reads.count, 2)
  })

  /* The module mounted with one server, pressed, with no wait for it to connect: some of these never do. */
  const press = async (options: Record<string, unknown>) => {
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    await browser.run(`window.inst = MCPI.mount(document.querySelector('#x'), ${JSON.stringify({ registry: null, syncUrl: false, openFirst: false, ...options })});
      document.querySelector('.mcpi-server').click(); true`)
  }

  for (const [lang, path, sentence] of [
    ['en', '/silent-mcp', 'The connection was not ready within 0.4 seconds, so connecting was stopped.'],
    ['ko', '/mute-mcp', '0.4초 안에 연결되지 않아서 멈췄어요.'],
  ])
    await suite.test('a connection past its limit stops and the notice says so (' + lang + ', ' + path + ')', async () => {
      await press({ lang, servers: [serverAt(path, { timeouts: { connect: 400 } })] })
      const notice = `document.querySelector('.mcpi-dbg-notice:not([hidden]) p')`
      await browser.until(notice, 10000)
      const said: string = await browser.run(notice + '.textContent')
      assert.ok(said.includes(sentence), said)
      assert.equal(await browser.run(`document.querySelector('.mcpi-status').dataset.state`), 'failed')
    })

  await suite.test('a server that sends its requests on to another origin takes no header token there', async () => {
    const headers = { 'X-Api-Key': 'secret-key', Authorization: 'Bearer secret-token' }
    await press({ lang: 'en', servers: [serverAt('/moved-away-mcp', { headers })] })
    await browser.until(`document.querySelector('.mcpi-status').dataset.state === 'failed'`, 10000)
    assert.ok(sendsOn > 0, 'the server was asked, and answered with the other address')
    assert.deepEqual(sentOn, [], 'nothing reached the other origin')
  })

  await suite.test('a question left open past the limits of its call is still there, and its answer is the call answer', async () => {
    await mount({ lang: 'en', servers: [serverAt('/mcp', { timeouts: { request: 700, total: 900 } })] })
    await browser.run(`$t.pick('ask_name'); $t.run(); true`)
    await browser.until(`document.querySelector('.mcpi-asks [data-field="name"]')`, 10000)
    await new Promise((resolve) => setTimeout(resolve, 1500))
    assert.equal(await browser.run(`$t.out()`), '')
    await browser.run(`$t.set($t.field('name', '.mcpi-asks'), 'Ada'); document.querySelector('.mcpi-asks .mcpi-run').click(); true`)
    await browser.until(`$t.out().includes('Ada')`, 10000)
  })

  for (const [lang, sentence] of [
    ['en', 'The request took longer than 0.3 seconds in all, so it was stopped.'],
    ['ko', '요청에 걸린 전체 시간이 0.3초를 넘어서 멈췄어요.'],
  ])
    await suite.test('a call past its total time says so (' + lang + ')', async () => {
      await mount({ lang, servers: [serverAt('/mcp', { timeouts: { total: 300 } })] })
      await browser.run(`$t.pick('slow'); $t.set($t.field('steps'), '40'); $t.run(); true`)
      await browser.until(`$t.out().includes(${JSON.stringify(sentence)})`, 10000)
    })

  /* The failure notice as a person reads it. help: it links to the guide on fixing the server. */
  const noticeSaid = async () => {
    await browser.until(`document.querySelector('.mcpi-dbg-notice:not([hidden])')`, 10000)
    return browser.run(`(() => {
      const notice = document.querySelector('.mcpi-dbg-notice')
      const [title, detail] = [notice.querySelector('b'), notice.querySelector('p > span')].map((part) => part.textContent)
      return { title, detail, help: !notice.querySelector('.mcpi-dbg-help').hidden }
    })()`)
  }
  await suite.test('a time limit that passes in a sign-in is what the notice says, not an answer from before it', async () => {
    /* A saved sign-in to be renewed: no metadata, which is allowed, and a token request nobody answers. */
    const server = await startMcpServer({
      cors: true,
      route: (_, res, url) => {
        if (url.pathname !== '/token') res.writeHead(url.pathname.startsWith('/.well-known/') ? 404 : 401, { 'content-type': 'application/json' }).end('{}')
        return true
      },
    })
    const url = server.base + '/mcp'
    try {
      for (const [lang, title, detail] of [
        ['en', 'Connecting failed.', 'The connection was not ready within 0.7 seconds, so connecting was stopped.'],
        ['ko', '연결하지 못했어요.', '0.7초 안에 연결되지 않아서 멈췄어요.'],
      ]) {
        await browser.go(origin + '/lib.html')
        await browser.run(`sessionStorage.setItem('mcpi:tokens:${url}', JSON.stringify({ access_token: 'an-old-token', refresh_token: 'to-renew-it', token_type: 'Bearer' }))
          localStorage.setItem('mcpi:client:${url}', JSON.stringify({ client_id: 'registered-before' })); true`)
        await press({ lang, servers: [{ key: 'odd', name: 'Odd', url, timeouts: { connect: 700 } }] })
        assert.deepEqual(await noticeSaid(), { title, detail, help: false })
      }
    } finally {
      await browser.run(`localStorage.clear(); sessionStorage.clear(); true`)
      await server.close()
    }
  })

  const debugRows = async () => {
    await browser.run(`$t.tab('Debug').click(); true`)
    return browser.run(
      `[...document.querySelectorAll('.mcpi-dbg-row')].map((row) => row.querySelector('summary').textContent.replace(/\\s+/g, ' ').trim()).reverse()`,
    )
  }

  await suite.test('a 2025 server that answers the probe with 500 connects, and Debug has both tries', async () => {
    await mount({ lang: 'en', servers: [serverAt('/probe-500-mcp')] })
    assert.equal(await browser.run(`$t.count('Tools')`), 5)
    const rows: string[] = await debugRows()
    const posts = rows.filter((row) => row.includes('POST /probe-500-mcp'))
    assert.match(posts[0], /server\/discover.*500/)
    assert.match(posts[1], /initialize.*200/)
    const protocol: string = await browser.run(`document.querySelector('.mcpi-dbg-proto').textContent`)
    assert.match(protocol, /2025-11-25/)
    assert.match(protocol, /got "500" for an answer/)
  })

  await suite.test('a server the page may not read (CORS) is not tried again by us: one probe and one initialize, as before', async () => {
    await browser.go(origin + '/lib.html')
    const asked = await browser.run(`(async () => {
      const conn = new MCPI.Conn({ key: 'k', url: ${JSON.stringify(mcp.base)} + '/no-cors-mcp' })
      await conn.connect().catch(() => {})
      return conn.log.filter((entry) => entry.dir === 'out').map((entry) => entry.method).reverse()
    })()`)
    assert.deepEqual(asked, ['server/discover', 'initialize'])
  })
})

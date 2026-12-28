/*
 * A connection in a real browser, on what test/support/browser-harness.ts starts, with the servers of test/support/odd-servers.ts:
 * what a person sees of it, and what the browser really sends (test/conn.test.ts has the rest, in node).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browser, mcp, mount, origin, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'
import { oddServers } from './support/odd-servers.ts'

const odd = oddServers()
useBrowser({ mcpFixtures: odd.fixtures, mcpRoute: odd.route })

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
    assert.match(protocol, /answered “500”/)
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

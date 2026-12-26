/*
 * The line over a list that says what was left out of it, in a real browser. Which items those are is in left-out.test.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browser, mcp, mount, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'
import { listingServer } from './support/listing-server.ts'

const { route, lists } = listingServer()
useBrowser({ mcpRoute: route })
const input = { type: 'object' }
const LINE = `document.querySelector('.mcpi-left-out').textContent`
const show = (path = '/listing', lang = 'en') => mount({ lang, servers: [{ key: 'l', name: 'Listing', url: mcp.base + path }] })

test('browser: items left out of a list', { skip, timeout: 120000 }, async (suite) => {
  suite.beforeEach(plainBrowser)

  await suite.test('one line over the list says how many and why the first, and the others work', async () => {
    Object.assign(lists, {
      tools: [{ name: '<img src=x onerror="window.$hit=1">' }, { name: 'a', inputSchema: input }, { name: 'bad', inputSchema: { type: 'string' } }],
      prompts: [{ name: 'p' }, {}],
      resources: [{ uri: 'test://r', name: 'r' }],
      resourceTemplates: [],
    })
    for (const path of ['/listing', '/listing-modern']) {
      await show(path)
      const said = 'Tools left out for not following the MCP specification: 2. First: <img src=x onerror="window.$hit=1"> (inputSchema is missing)'
      assert.equal(await browser.run(LINE), said)
      assert.equal(await browser.run(`$t.count('Tools')`), 1)
      await browser.run(`$t.run(); true`)
      await browser.until(`/it is a/.test($t.out())`)
      await browser.run(`$t.tab('Prompts').click(); true`)
      assert.equal(await browser.run(LINE), 'Prompts left out for not following the MCP specification: 1. First: one without a name (name is missing)')
      for (const tab of ['Resources', 'Debug']) {
        await browser.run(`$t.tab('${tab}').click(); true`)
        assert.equal(await browser.run(LINE), '', tab + ' has nothing to say')
      }
      assert.deepEqual(await browser.run(`[typeof window.$hit, document.querySelectorAll('.mcpi-left-out img').length]`), ['undefined', 0])
    }
  })

  await suite.test('in Korean, with every tool left out, on a phone', async () => {
    Object.assign(lists, { tools: [{ name: 'n'.repeat(5000), inputSchema: { type: 'array' } }], prompts: [], resources: [], resourceTemplates: [] })
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 900, deviceScaleFactor: 1, mobile: false })
    await show('/listing', 'ko')
    const said = 'MCP 규격에 맞지 않는 도구 1개를 목록에서 뺐어요. 첫 번째는 ' + 'n'.repeat(80) + '… (inputSchema.type: expected "object")'
    assert.equal(await browser.run(LINE), said)
    assert.equal(await browser.run(`document.querySelector('.mcpi-pane').textContent`), '여기에는 아무것도 없어요.')
    assert.equal(await browser.run('document.documentElement.scrollWidth <= 360'), true, 'nothing is wider than a phone')
  })
})

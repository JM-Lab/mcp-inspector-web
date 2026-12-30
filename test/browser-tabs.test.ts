/*
 * What the page keeps, with the inspector open in two real tabs at once: localStorage and IndexedDB are the same for both, and each has
 * a sessionStorage of its own that is gone once the tab is closed. What one tab does is browser-kept.test.ts.
 * What the browser steps use is in test/support/browser-harness.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod/v4'
import type { McpFixture } from './support/mcp-server.ts'
import { browser, HELPERS, mcp, origin, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'

const lab: McpFixture['add'] = (mcpServer) => {
  mcpServer.registerTool('find', { inputSchema: z.object({ query: z.string() }) }, async ({ query }) => ({
    content: [{ type: 'text', text: 'found ' + query }],
  }))
}
/* A path that starts with /token wants the header x-test-key (mcp-server.ts). */
useBrowser({ mcpFixtures: { '/token-kept': { add: lab }, '/kept-mcp': { add: lab } } })

const quoted = (value: unknown) => JSON.stringify(value)
const waitFor = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
type Tab = Awaited<ReturnType<typeof browser.tab>>
/* Closed after each step, also one that failed: an open tab holds connections to the server. */
let tabs: Tab[] = []
const newTab = async () => {
  const tab = await browser.tab()
  tabs.push(tab)
  return tab
}
const HELP = `window.$k = {
  kept: (storage, name) => JSON.parse(storage.getItem('two:' + name) || 'null') || {},
  urls: () => [...($k.kept(localStorage, 'v2').mine || []), ...($k.kept(localStorage, 'v2').recent || [])].map((server) => server.url.split('?')[1] || 'token').sort(),
  cards: () => [...document.querySelectorAll('.mcpi-server')].map((card) => card.dataset.key.split('?')[1] || 'token').sort(),
  card: (url) => [...document.querySelectorAll('.mcpi-card-wrap')].find((wrap) => wrap.querySelector('.mcpi-server')?.dataset.key === url),
  remove: (url) => $k.card(url).querySelector('.mcpi-remove').click(),
  row: (scope) => { const [name, value] = document.querySelectorAll(scope + ' .mcpi-header-row input:not([type=checkbox])'); return { name, value, check: document.querySelector(scope + ' .mcpi-secret-check input') } },
  past: () => document.querySelector('.mcpi-pane .mcpi-past summary')?.textContent,
}; true`
const mountIn = async (tab: Tab, options: Record<string, unknown> = {}) => {
  await tab.run(HELPERS)
  await tab.run(HELP)
  await tab.run(
    `window.inst = MCPI.mount(document.querySelector('#x'), ${quoted({ registry: null, storagePrefix: 'two', syncUrl: false, openFirst: false, ...options })}); true`,
  )
}
const visit = async (tab: Tab, options?: Record<string, unknown>) => {
  await tab.run(`location.href = ${quoted(origin + '/lib.html')}; true`)
  await waitFor(150)
  await tab.until(`location.pathname === '/lib.html' && document.readyState === 'complete' && window.MCPI && !window.inst`)
  await mountIn(tab, options)
}
const at = (name: string) => mcp.base + '/kept-mcp?' + name
const open = async (tab: Tab, url: string) => {
  await tab.run(`void inst.open(${quoted(url)}); true`)
  await tab.until(`inst.servers().find((server) => server.url === ${quoted(url)})?.state === 'connected' && document.querySelector('.mcpi-pick')`)
}
/* Both open, with the servers one and two connected to in the first. */
const twoTabs = async () => {
  await browser.go(origin + '/add-to-ai.html')
  await browser.run(
    `localStorage.clear(); new Promise((done) => { const gone = indexedDB.deleteDatabase('two-history'); gone.onsuccess = gone.onerror = () => done(true) })`,
  )
  const [first, second] = [await newTab(), await newTab()]
  await visit(first)
  for (const name of ['one', 'two']) await open(first, at(name))
  await visit(second)
  return { first, second }
}

test('browser: what is kept, with two tabs open', { skip, timeout: 120000 }, async (suite) => {
  suite.beforeEach(plainBrowser)
  suite.afterEach(async () => {
    for (const tab of tabs) await tab.close().catch(() => {})
    tabs = []
  })

  await suite.test('a server removed in one tab is gone in the other, and does not come back when that one saves', async () => {
    const { first, second } = await twoTabs()
    assert.deepEqual(await second.run(`$k.cards()`), ['one', 'two'])
    await first.run(`$k.remove(${quoted(at('one'))}); true`)
    await second.until(`$k.cards().join() === 'two'`)
    await open(second, at('three'))
    assert.deepEqual(await second.run(`$k.urls()`), ['three', 'two'])
    await first.until(`$k.cards().join() === 'three,two'`)
  })

  await suite.test('a server added in one tab is there in the other, and stays when that one saves', async () => {
    const { first, second } = await twoTabs()
    await open(first, at('three'))
    await second.until(`$k.cards().join() === 'one,three,two'`)
    await open(second, at('four'))
    assert.deepEqual(await second.run(`$k.urls()`), ['four', 'one', 'three', 'two'])
    /* Taken off its page, the inspector there draws nothing more. */
    await second.run(`inst.destroy(); true`)
    await first.run(`$k.remove(${quoted(at('one'))}); true`)
    await waitFor(200)
    assert.equal(await second.run(`document.querySelector('#x').childElementCount`), 0)
  })

  await suite.test(
    'the one connected to last in the other tab is the last connected here too: a save keeps it first, and it is not the one to drop off',
    async () => {
      const { first, second } = await twoTabs()
      const order = `($k.kept(localStorage, 'v2').recent || []).map((server) => server.url.split('?')[1])`
      assert.deepEqual(await first.run(order), ['two', 'one'])
      await open(second, at('one'))
      await first.until(`${order}.join() === 'one,two'`)
      await waitFor(200)
      /* The first tab connected to "two" after "one", and saves now: what the second did since is not undone. */
      await open(first, at('three'))
      assert.deepEqual(await first.run(order), ['three', 'one', 'two'])
      await second.until(`$k.cards().join() === 'one,three,two'`)
      /* Past ten, the one to go is the one no tab connected to for the longest, but for "one", which is open here. */
      for (const name of ['four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']) {
        await second.run(`inst.connect(${quoted(at(name))}).then((server) => inst.disconnect(server.url)); true`)
        await second.until(`${order}[0] === ${quoted(name)}`)
      }
      await first.until(`$k.cards().length === 10`)
      await waitFor(200)
      await first.run(`inst.disconnect(${quoted(at('two'))}); true`)
      await open(first, at('two'))
      await second.until(`${order}[0] === 'two'`)
      await waitFor(200)
      await second.run(`void inst.connect(${quoted(at('eleven'))}); true`)
      await second.until(`${order}[0] === 'eleven'`)
      assert.deepEqual(await second.run(order), ['eleven', 'two', 'ten', 'nine', 'eight', 'seven', 'six', 'five', 'four', 'one'])
      await first.until(`!$k.cards().includes('three')`)
      assert.equal(await first.run(`$k.cards().includes('two')`), true)
    },
  )

  await suite.test('a page the browser kept and brings back reads the lists again, and its next save undoes nothing', async () => {
    const { first, second } = await twoTabs()
    /* What a kept page misses: it hears of no change while it is away. Written here, the change is not told to this page either. */
    await second.run(`(() => {
      const lists = $k.kept(localStorage, 'v2')
      lists.recent = [{ url: ${quoted(at('away'))}, name: 'away' }, ...lists.recent.filter((server) => !server.url.endsWith('?one'))]
      localStorage.setItem('two:v2', JSON.stringify(lists))
      dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
      return true
    })()`)
    await second.until(`$k.cards().join() === 'away,two'`)
    await open(second, at('three'))
    assert.deepEqual(await second.run(`$k.urls()`), ['away', 'three', 'two'])
    await first.until(`$k.cards().join() === 'away,three,two'`)
  })

  await suite.test('a server open here and removed there goes on here, and is not put back into the list by a save', async () => {
    const { first, second } = await twoTabs()
    await open(second, at('one'))
    await second.run(`$t.set($t.field('query'), 'mine'); true`)
    await first.run(`$k.remove(${quoted(at('one'))}); true`)
    await second.until(`$k.urls().join() === 'two'`)
    await waitFor(200)
    await second.run(`$t.run(); true`)
    await second.until(`$t.out().includes('found mine')`)
    await second.run(`void inst.connect(${quoted(at('three'))}); true`)
    await second.until(`$k.urls().includes('three')`)
    assert.deepEqual(await second.run(`[$k.urls(), document.querySelector('.mcpi-main').hidden]`), [['three', 'two'], false])
  })

  await suite.test('a header value marked Secret in one tab does not go back to localStorage from the other, and one unmarked is kept', async () => {
    const { first, second } = await twoTabs()
    const url = mcp.base + '/token-kept'
    await first.run(`(() => {
      const form = document.querySelector('.mcpi-add')
      $t.set(form.querySelector('input[type=url]'), ${quoted(url)}); $t.set(form.querySelector('.mcpi-add-auth'), 'header')
      const row = $k.row('.mcpi-add-header'); $t.set(row.name, 'x-test-key'); $t.set(row.value, 'secret'); row.check.click()
      form.requestSubmit(); return true })()`)
    await first.until(`$t.status() === 'Connected'`)
    const inBrowser = (tab: Tab) => tab.run(`localStorage.getItem('two:headers')`)
    assert.match(await inBrowser(first), /secret/)
    await second.until(`$k.cards().includes('token')`)
    await open(second, url)
    await first.run(`$k.row('.mcpi-token').check.click(); true`)
    await second.until(`!localStorage.getItem('two:headers')`)
    await open(second, at('three'))
    assert.equal(await inBrowser(second), null, 'the save of the other tab does not bring it back')
    await second.run(`$k.card(${quoted(url)}).querySelector('.mcpi-server').click(); true`)
    assert.deepEqual(
      await second.run(`(() => { const { value, check } = $k.row('.mcpi-token'); return [value.value, check.checked] })()`),
      ['secret', true],
      'this tab still has it, as a secret',
    )
    await first.run(`$k.row('.mcpi-token').check.click(); true`)
    await second.until(`localStorage.getItem('two:headers')`)
    /* A server fewer, and saved: a page has room for six connections to one host. */
    await second.run(`$k.remove(${quoted(at('two'))}); true`)
    assert.match(await inBrowser(second), /secret/)
  })

  await suite.test('a header value marked Secret in one tab is hidden in Debug of the other at once', async () => {
    const { first, second } = await twoTabs()
    const url = mcp.base + '/token-kept'
    await first.run(`(() => {
      const form = document.querySelector('.mcpi-add')
      $t.set(form.querySelector('input[type=url]'), ${quoted(url)}); $t.set(form.querySelector('.mcpi-add-auth'), 'header')
      const row = $k.row('.mcpi-add-header'); $t.set(row.name, 'x-test-key'); $t.set(row.value, 'secret'); row.check.click()
      form.requestSubmit(); return true })()`)
    await first.until(`$t.status() === 'Connected'`)
    await second.until(`$k.cards().includes('token')`)
    await open(second, url)
    await second.run(
      `$t.tab('Debug').click(); const row = [...document.querySelectorAll('.mcpi-dbg-row')].find((one) => one.textContent.includes('tools/list')); row.open = true; true`,
    )
    const headers = `[...document.querySelectorAll('.mcpi-dbg-row')].map((one) => one.textContent).join()`
    await second.until(`/x-test-key\\W+secret/.test(${headers})`)
    await first.run(`$k.row('.mcpi-token').check.click(); true`)
    await second.until(`/x-test-key\\W+REDACTED/.test(${headers}) && !/x-test-key\\W+secret/.test(${headers})`)
  })

  await suite.test('a value marked Secret is of its tab only, and gone once that is closed; one that is not marked is there in the next', async () => {
    const { first, second } = await twoTabs()
    const typed = `$t.field('query').value`
    await first.run(`$t.set($t.field('query'), 'mine'); $t.run(); true`)
    await first.until(`$k.past() === 'History (1)'`)
    await open(second, at('two'))
    assert.deepEqual(await second.run(`[${typed}, document.querySelector('.mcpi-pane .mcpi-past').hidden]`), ['', true])
    await first.close()
    const third = await newTab()
    await visit(third)
    await open(third, at('two'))
    assert.deepEqual(await third.run(`[${typed}, document.querySelector('.mcpi-pane .mcpi-past')?.hidden ?? true]`), ['', true])
    await third.run(`document.querySelector('.mcpi-pane .mcpi-secret-check input').click(); $t.set($t.field('query'), 'ours'); $t.run(); true`)
    await third.until(`$k.past() === 'History (1)'`)
    await third.close()
    const fourth = await newTab()
    await visit(fourth)
    await open(fourth, at('two'))
    await fourth.until(`$k.past() === 'History (1)'`)
    assert.equal(await fourth.run(typed), 'ours')
  })

  await suite.test('the calls go on being kept after another tab emptied the database', async () => {
    const { first, second } = await twoTabs()
    await first.run(`document.querySelector('.mcpi-pane .mcpi-secret-check input').click(); $t.set($t.field('query'), 'before'); $t.run(); true`)
    await first.until(`$k.past() === 'History (1)'`)
    assert.equal(
      await second.run(
        `new Promise((done) => { const gone = indexedDB.deleteDatabase('two-history'); gone.onsuccess = () => done('gone'); gone.onerror = () => done('error') })`,
      ),
      'gone',
    )
    await first.run(`$t.set($t.field('query'), 'after'); $t.run(); true`)
    await first.until(`$t.out().includes('found after') && $k.past() === 'History (1)'`, 4000)
    await open(second, at('two'))
    await second.until(`$k.past() === 'History (1)'`)
  })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

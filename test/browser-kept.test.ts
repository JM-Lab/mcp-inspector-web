/*
 * What the page keeps, where and for how long, as a person makes it: the Secret check beside a value, the place that comes back at the
 * next visit, and the rows of cards. storage.test.ts has the module itself, and docs/storage.md says it to a reader.
 * What the browser steps use is in test/support/browser-harness.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod/v4'
import { ResourceTemplate } from '@modelcontextprotocol/server'
import type { McpFixture } from './support/mcp-server.ts'
import { browser, HELPERS, mcp, origin, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'

let ran = 0
const lab: McpFixture['add'] = (mcpServer) => {
  const text = z.string().optional()
  mcpServer.registerTool(
    'find',
    { inputSchema: z.object({ query: z.string(), region: text, limit: z.number().optional(), sort: z.enum(['new', 'old']).optional() }) },
    async ({ query }) => ({ content: [{ type: 'text', text: `run ${++ran} found ${query}` }] }),
  )
  mcpServer.registerTool('other', { inputSchema: z.object({ city: text }) }, async () => ({ content: [{ type: 'text', text: 'ok' }] }))
  mcpServer.registerResource('notes', new ResourceTemplate('notes://{+path}', { list: undefined }), {}, async (uri) => ({
    contents: [{ uri: uri.href, text: 'a note' }],
  }))
}
/* A path that starts with /token wants the header x-test-key (mcp-server.ts). */
useBrowser({ mcpFixtures: { '/token-kept': { add: lab }, '/kept-mcp': { add: lab } } })

const quoted = (value: unknown) => JSON.stringify(value)
const waitFor = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const phone = (width: number) => browser.send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: false })
const wide = () => browser.send('Emulation.clearDeviceMetricsOverride')

const HELP = `window.$k = {
  /* One key as a storage has it, by what is under the server's address. */
  at: (storage, name, url) => (JSON.parse(storage.getItem('kept:' + name) || 'null') || {})[url] || null,
  both: (name, url) => [$k.at(localStorage, name, url), $k.at(sessionStorage, name, url)],
  check: (name) => $t.field(name).closest('.mcpi-field').querySelector('.mcpi-secret-check input'),
  row: (at, scope = '.mcpi-token') => { const row = document.querySelectorAll(scope + ' .mcpi-header-row')[at]; const [name, value] = row.querySelectorAll('input:not([type=checkbox])'); return { name, value, check: row.querySelector('.mcpi-secret-check input') } },
  calls: async () => {
    const inBrowser = await new Promise((done) => { const asked = indexedDB.open('kept-history'); asked.onsuccess = () => { const db = asked.result; if (!db.objectStoreNames.contains('calls')) { db.close(); return done([]) } const all = db.transaction('calls').objectStore('calls').getAll(); all.onsuccess = () => { db.close(); done(all.result) } } })
    return [inBrowser, JSON.parse(sessionStorage.getItem('kept:calls') || '[]')].map((calls) => calls.map((call) => call.fill.query ?? call.fill.uri ?? ''))
  },
  mount: (options) => { window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, storagePrefix: 'kept', syncUrl: false, ...options }) },
}; true`
const visit = async (options: Record<string, unknown> = {}) => {
  await browser.go(origin + '/lib.html')
  await browser.run(HELPERS)
  await browser.run(HELP)
  await browser.run(
    `new Promise((done) => { document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/mcp-inspector.css', onload: () => done(true) })) })`,
  )
  await browser.run(`$k.mount(${quoted(options)}); true`)
}
/* The tab closed and a new one opened: sessionStorage is the tab's own, so it is emptied where no inspector writes into it any more. */
const nextTab = async (options: Record<string, unknown> = {}) => {
  await browser.go(origin + '/add-to-ai.html').catch(() => {})
  await browser.run(`sessionStorage.clear(); true`)
  await visit(options)
}
const firstVisit = async (options: Record<string, unknown> = {}) => {
  await browser.go(origin + '/add-to-ai.html').catch(() => {})
  await browser.run(
    `localStorage.clear(); sessionStorage.clear(); new Promise((done) => { const gone = indexedDB.deleteDatabase('kept-history'); gone.onsuccess = gone.onerror = gone.onblocked = () => done(true) })`,
  )
  await visit(options)
}
const connected = () => browser.until(`document.querySelector('.mcpi-status')?.dataset.state === 'connected' && document.querySelector('.mcpi-pick')`, 10000)
/* What is typed is written once the typing pauses. */
const settled = () => waitFor(400)

test('browser: what is kept of what a person writes', { skip, timeout: 120000 }, async (suite) => {
  suite.beforeEach(plainBrowser)

  for (const [lang, secretWord] of [
    ['en', 'Secret'],
    ['ko', '비밀'],
  ])
    await suite.test(`a header value goes where its Secret check says, and moves when that changes (${lang}, on a phone)`, async () => {
      const url = mcp.base + '/token-kept'
      if (lang === 'ko') await phone(360)
      await firstVisit({ lang })
      await browser.run(`(() => {
        const form = document.querySelector('.mcpi-add')
        $t.set(form.querySelector('input[type=url]'), ${quoted(url)})
        $t.set(form.querySelector('.mcpi-add-auth'), 'header')
        form.querySelector('.mcpi-header-add').click()
        const [key, region] = [0, 1].map((at) => $k.row(at, '.mcpi-add-header'))
        $t.set(key.name, 'x-test-key'); $t.set(key.value, 'secret'); $t.set(region.name, 'x-region'); $t.set(region.value, 'seoul')
        window.start = [key, region].map((row) => row.check.checked)
        region.check.click()
        return true
      })()`)
      assert.deepEqual(await browser.run(`start`), [true, true], 'on from the start')
      assert.equal(await browser.run(`document.querySelector('.mcpi-secret-check').textContent`), secretWord)
      assert.equal(await browser.run(`document.documentElement.scrollWidth <= innerWidth`), true)
      await browser.run(`document.querySelector('.mcpi-add').requestSubmit(); true`)
      await connected()
      const kept = () => browser.run(`$k.both('headers', ${quoted(url)})`)
      assert.deepEqual(await kept(), [{ '': { 'x-region': 'seoul' } }, { '': { 'x-test-key': 'secret' } }])
      assert.doesNotMatch(await browser.run(`JSON.stringify(Object.entries(localStorage))`), /"secret\\?"/)

      /* Turned over: each moves to the other storage at once, and is in one only. */
      await browser.run(`[0, 1].forEach((at) => $k.row(at).check.click()); true`)
      assert.deepEqual(await kept(), [{ '': { 'x-test-key': 'secret' } }, { '': { 'x-region': 'seoul' } }])
      await browser.run(`[0, 1].forEach((at) => $k.row(at).check.click()); true`)
      assert.deepEqual(await kept(), [{ '': { 'x-region': 'seoul' } }, { '': { 'x-test-key': 'secret' } }])

      /* A reload has both. The next tab has the fields of both, the check of each as it was, and the value of one. */
      const rows = () =>
        browser.run(`[0, 1].map((at) => { const { name, value, check } = $k.row(at); return [name.value, value.value, value.type, check.checked] })`)
      await visit({ lang })
      await connected()
      assert.deepEqual(await rows(), [
        ['x-test-key', 'secret', 'password', true],
        ['x-region', 'seoul', 'text', false],
      ])
      await nextTab({ lang })
      await browser.until(`document.querySelectorAll('.mcpi-token .mcpi-header-row').length === 2 && inst.servers()[0].needAuth`)
      assert.deepEqual(await rows(), [
        ['x-test-key', '', 'password', true],
        ['x-region', 'seoul', 'text', false],
      ])

      /* The card taken away: nothing of it is anywhere. */
      await browser.run(`document.querySelector('.mcpi-card-wrap .mcpi-remove').click(); true`)
      assert.doesNotMatch(await browser.run(`JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)])`), /token-kept|seoul|x-region/)
      await browser.run(`inst.destroy(); true`)
      await wide()
    })

  await suite.test('the card of a server that a tool link opened and that never connected takes what the link carried with it', async () => {
    await firstVisit()
    await browser.run(`inst.destroy(); true`)
    const dead = 'http://' + new URL(mcp.base).hostname + ':1/not-there'
    await browser.go(origin + '/lib.html?u=' + dead + '&tool=find&a.query=my+note&to=cursor')
    await browser.run(HELPERS)
    await browser.run(HELP)
    await browser.run(`$k.mount({}); true`)
    await browser.until(`document.querySelector('.mcpi-status')?.dataset.state === 'failed'`)
    const kept = () => browser.run(`JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)])`)
    assert.match(await kept(), /my note.*"kept:handoff"|"kept:handoff".*my note/)
    await browser.run(`document.querySelector('.mcpi-card-wrap .mcpi-remove').click(); true`)
    assert.doesNotMatch(await kept(), /my note|not-there|kept:handoff/)

    /* Nor does the notice of the link come back with the same address added by hand: nothing is left to fill in. */
    const address = mcp.base + '/oauth-mcp?n=link'
    await browser.run(`inst.destroy(); true`)
    await browser.go(origin + '/lib.html?u=' + encodeURIComponent(address) + '&tool=find&a.query=my+note&to=cursor')
    await browser.run(HELPERS)
    await browser.run(HELP)
    await browser.run(`$k.mount({}); true`)
    const notice = `(document.querySelector('.mcpi-arrival:not([hidden])')?.textContent || '')`
    await browser.until(`${notice}.includes('find')`)
    await browser.run(`document.querySelector('.mcpi-card-wrap .mcpi-remove').click(); true`)
    await browser.run(`(() => {
      const form = document.querySelector('.mcpi-add')
      $t.set(form.querySelector('input[type=url]'), ${quoted(address)}); form.requestSubmit(); return true })()`)
    await browser.until(`document.querySelector('.mcpi-status')?.dataset.state === 'auth'`)
    assert.equal(await browser.run(notice), '')
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('a call that runs while its server is removed is not kept, with its values marked Secret or not', async () => {
    const url = mcp.base + '/mcp?n=removed'
    for (const isMarked of [true, false]) {
      await firstVisit()
      await browser.run(`void inst.open(${quoted(url)}); true`)
      await connected()
      await browser.run(`$t.pick('slow'); $t.set($t.field('steps'), '60'); true`)
      if (!isMarked) await browser.run(`$k.check('steps').click(); true`)
      await browser.run(`$t.run(); true`)
      await browser.until(`$t.button('Cancel', document.querySelector('.mcpi-pane'))`)
      await browser.run(`document.querySelector('.mcpi-card-wrap .mcpi-remove').click(); true`)
      await browser.until(`!document.querySelector('.mcpi-card-wrap')`)
      await settled()
      assert.deepEqual(await browser.run(`$k.calls()`), [[], []], 'marked Secret: ' + isMarked)
      await browser.run(`inst.destroy(); true`)
    }
  })

  await suite.test('a server the site lists has no header fields, and nothing kept for its address is sent to it', async () => {
    const url = mcp.base + '/token-kept'
    await firstVisit({ servers: [] })
    await browser.run(`localStorage.setItem('kept:headers', JSON.stringify({ [${quoted(url)}]: { '': { 'x-test-key': 'secret' } } })); true`)
    await visit({ servers: [{ key: 'site', name: 'Site', url }] })
    await browser.until(`inst.servers()[0].needAuth`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-token').getClientRects().length`), 0)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('the inputs of a tool are kept by server and tool, each by its check, and the calls go with their values', async () => {
    const url = mcp.base + '/kept-mcp'
    await firstVisit()
    await browser.run(`void inst.open(${quoted(url)}); true`)
    await connected()
    /* A choice out of the server's own list has no check. */
    assert.deepEqual(
      await browser.run(`[...document.querySelectorAll('.mcpi-pane .mcpi-field')].map((field) => !!field.querySelector('.mcpi-secret-check'))`),
      [true, true, true, false],
    )
    await browser.run(`$t.set($t.field('query'), 'mine'); $t.set($t.field('region'), 'kr'); $k.check('region').click(); $t.set($t.field('sort'), 'old'); true`)
    await settled()
    const place = quoted(['tools', 'find'])
    const kept = () => browser.run(`$k.both('inputs', ${quoted(url)}).map((places) => places && places[${quoted(place)}])`)
    assert.deepEqual(await kept(), [{ region: 'kr', sort: 'old' }, { query: 'mine' }])

    const run = async (count: number) => {
      await browser.run(`$t.run(); true`)
      await browser.until(`document.querySelector('.mcpi-pane .mcpi-past summary')?.textContent === 'History (${count})'`)
    }
    await run(1)
    assert.deepEqual(await browser.run(`$k.calls()`), [[], ['mine']], 'a value marked Secret is in it: it goes with the tab')
    await browser.run(`$k.check('query').click(); $t.set($t.field('query'), 'open'); true`)
    await run(2)
    assert.deepEqual(await browser.run(`$k.calls()`), [['open'], ['mine']])
    await browser.run(`$k.check('query').click(); true`)
    await browser.until(`$k.calls().then(([inBrowser]) => !inBrowser.length)`)
    assert.deepEqual((await browser.run(`$k.calls()`))[1].sort(), ['mine', 'open'], 'marked again, it takes the calls made with it along')
    await browser.run(`$k.check('query').click(); true`)
    await run(3)

    /* The next tab: what is not marked is filled in, with its check off, and only the call without a secret is there. */
    await nextTab()
    await connected()
    assert.deepEqual(await browser.run(`['query', 'region', 'sort'].map((name) => $t.field(name).value)`), ['open', 'kr', 'old'])
    assert.deepEqual(await browser.run(`['query', 'region', 'limit'].map((name) => $k.check(name).checked)`), [false, false, true])
    await browser.until(`document.querySelector('.mcpi-pane .mcpi-past summary')?.textContent === 'History (1)'`)

    /* An address written by hand for a template, the same. */
    await browser.run(`$t.tab('Resources').click(); $t.pick('notes'); true`)
    await browser.run(`$t.set(document.querySelector('.mcpi-pane [aria-label=URI]'), 'notes://a/b'); true`)
    await settled()
    const uri = () =>
      browser.run(`$k.both('inputs', ${quoted(url)}).map((places) => (places || {})[${quoted(quoted(['resources', 'notes://{+path}']))}] || null)`)
    assert.deepEqual(await uri(), [null, { uri: 'notes://a/b' }])
    await browser.run(`document.querySelector('.mcpi-pane .mcpi-secret-check input').click(); true`)
    await settled()
    assert.deepEqual(await uri(), [{ uri: 'notes://a/b' }, null])

    /* Removed while something typed still waits to be written: it does not come back. */
    await browser.run(
      `$t.set(document.querySelector('.mcpi-pane [aria-label=URI]'), 'notes://late'); document.querySelector('.mcpi-card-wrap .mcpi-remove').click(); true`,
    )
    await settled()
    assert.deepEqual(await browser.run(`[$k.both('inputs', ${quoted(url)}), sessionStorage.getItem('kept:calls')]`), [[null, null], null])
    await browser.until(`$k.calls().then(([inBrowser]) => !inBrowser.length)`)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

test('browser: the place a person comes back to', { skip, timeout: 120000 }, async (suite) => {
  suite.beforeEach(plainBrowser)
  const at = `[document.querySelector('.mcpi-server[aria-pressed=true]')?.dataset.key.split('?')[1], document.querySelector('.mcpi-tab.is-on span').firstChild.textContent, document.querySelector('.mcpi-pane').dataset.item || '']`
  const title = `[...document.querySelectorAll('.mcpi-servers .mcpi-label')].at(-1).textContent.replace(/\\s+/g, ' ').trim()`

  await suite.test(
    'the server, the tab and the tool are open again after a reload and in a new tab, and a server that is connected is not connected again',
    async () => {
      const [one, two] = ['one', 'two'].map((name) => mcp.base + '/kept-mcp?' + name)
      await firstVisit()
      assert.equal(await browser.run(title), 'Recently connected 0 / 10', 'the list is there with nothing in it')
      for (const url of [one, two]) {
        await browser.run(`void inst.open(${quoted(url)}); true`)
        await browser.until(`inst.servers().some((server) => server.url === ${quoted(url)} && server.state === 'connected')`)
      }
      const card = (url: string) => `document.querySelector('.mcpi-server[data-key=' + ${quoted(quoted(url))} + ']')`
      await browser.run(`${card(one)}.click(); $t.pick('other'); true`)
      assert.deepEqual(await browser.run(at), ['one', 'Tools', 'other'])
      /* Pressed again while it is green, and gone to and back: it asks its server nothing, and the tool is still the open one. */
      const asked = `performance.getEntriesByType('resource').filter((entry) => entry.name === ${quoted(one)}).length`
      const before = await browser.run(asked)
      await browser.run(`${card(one)}.click(); true`)
      await waitFor(200)
      assert.deepEqual(await browser.run(`[${asked}, inst.servers().map((server) => server.state)]`), [before, ['connected', 'connected']])
      assert.deepEqual(await browser.run(at), ['one', 'Tools', 'other'])

      for (const comeBack of [visit, nextTab]) {
        await comeBack()
        await connected()
        assert.deepEqual(await browser.run(at), ['one', 'Tools', 'other'])
      }
      /* With Auto-connect off it is opened, and waits for the person. */
      await browser.run(`document.querySelector('.mcpi-connects input').click(); true`)
      await visit()
      await browser.until(`!document.querySelector('.mcpi-main').hidden`)
      await waitFor(200)
      assert.deepEqual(await browser.run(`[document.querySelector('.mcpi-server[aria-pressed=true]').dataset.key, inst.servers()[0].state]`), [one, 'idle'])
      await browser.run(`document.querySelector('.mcpi-connects input').click(); true`)

      /* Taken away, it is not the place any more. The last one gone, the list stays empty at the next visit. */
      const remove = (url: string) => browser.run(`${card(url)}.closest('.mcpi-card-wrap').querySelector('.mcpi-remove').click(); true`)
      await remove(one)
      await visit()
      await browser.until(`document.querySelectorAll('.mcpi-server').length === 1`)
      assert.doesNotMatch(await browser.run(`JSON.stringify([localStorage, sessionStorage])`), /kept-mcp\?one/)
      await remove(two)
      await visit({ servers: [] })
      await waitFor(200)
      assert.deepEqual(await browser.run(`[${title}, document.querySelectorAll('.mcpi-server').length, document.querySelector('.mcpi-main').hidden]`), [
        'Recently connected 0 / 10',
        0,
        true,
      ])
      await browser.run(`inst.destroy(); true`)
    },
  )

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

test('browser: the rows of cards', { skip, timeout: 120000 }, async (suite) => {
  suite.beforeEach(plainBrowser)

  const HELP_ROWS = `window.$row = {
    shelf: (at) => document.querySelectorAll('.mcpi-shelf')[at],
    seen: (part) => part.getClientRects().length > 0 && getComputedStyle(part).visibility === 'visible',
    arrows: (at) => ['left', 'right'].filter((side) => $row.seen($row.shelf(at).querySelector('.is-' + side))),
    lines: (at) => new Set([...$row.shelf(at).querySelectorAll('.mcpi-card-wrap')].filter($row.seen).map((card) => Math.round(card.getBoundingClientRect().top))).size,
    still: async (row) => { let was = -1, same = 0; for (let tries = 0; tries < 80 && same < 4; tries++) { await new Promise((done) => setTimeout(done, 40)); same = row.scrollLeft === was ? same + 1 : 0; was = row.scrollLeft } return Math.round(was) },
    /* Presses an arrow until it is gone. Every press moves the row. */
    toEnd: async (at, side) => {
      const row = $row.shelf(at).querySelector('.mcpi-shelf-row'), arrow = $row.shelf(at).querySelector('.is-' + side), stops = []
      while ($row.seen(arrow) && stops.length < 40) { arrow.click(); stops.push(await $row.still(row)) }
      return stops
    },
  }; true`
  const featured = Array.from({ length: 14 }, (_, at) => ({ id: 'io.test/s' + at, name: 'Listed ' + at, url: 'https://s' + at + '.example/mcp', open: at < 9 }))
  const saved = Array.from({ length: 8 }, (_, at) => ({ url: 'https://saved' + at + '.example/mcp', name: 'Saved ' + at }))
  const arrive = async (width: number, lang: string, servers = saved) => {
    await phone(width)
    await browser.go(origin + '/lib.html')
    await browser.run(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem('kept:v2', ${quoted(quoted({ mine: [], recent: servers }))}); true`)
    await visit({ lang, registry: '/registry/v0/servers', featured, openFirst: false, icons: false })
    await browser.run(HELP_ROWS)
    await browser.until(`document.querySelectorAll('.mcpi-reg').length === 14`)
    await browser.run(`new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))`)
  }

  for (const [width, lang, words] of [
    [320, 'en', ['Previous', 'Next']],
    [390, 'ko', []],
  ] as const)
    await suite.test(`on a phone each list is one row, with an arrow where there is more, and opens into rows (${width}, ${lang})`, async () => {
      await arrive(width, lang)
      for (const at of [0, 1]) {
        assert.deepEqual(await browser.run(`[$row.lines(${at}), $row.arrows(${at})]`), [1, ['right']], 'one row, with an arrow only where there is more')
        /* No bar to scroll with, and the page itself does not move sideways. */
        assert.deepEqual(
          await browser.run(
            `[getComputedStyle($row.shelf(${at}).querySelector('.mcpi-shelf-row')).scrollbarWidth, document.documentElement.scrollWidth, [...$row.shelf(${at}).querySelectorAll('.mcpi-shelf-arrow')].every((arrow) => arrow.title && arrow.getAttribute('aria-label') === arrow.title && arrow.getBoundingClientRect().height >= 44)]`,
          ),
          ['none', width, true],
        )
        const toggle = `document.querySelectorAll('.mcpi-shelf-toggle')[${at}]`
        await browser.run(`${toggle}.focus(); ${toggle}.click(); true`)
        const count = at ? 14 : 8
        assert.deepEqual(
          await browser.run(`[$row.lines(${at}), $row.arrows(${at}), ${toggle}.getAttribute('aria-expanded'), document.activeElement === ${toggle}]`),
          [count, [], 'true', true],
        )
        await browser.run(`${toggle}.click(); true`)
        assert.deepEqual(await browser.run(`[$row.lines(${at}), $row.arrows(${at}), ${toggle}.getAttribute('aria-expanded')]`), [1, ['right'], 'false'])
      }
      if (words.length)
        assert.equal(await browser.run(`$row.shelf(0).querySelector('.is-right').title !== $row.shelf(0).querySelector('.is-left').title`), true)
      await browser.run(`inst.destroy(); true`)
      await wide()
    })

  await suite.test('the arrows of a row move it from end to end, a step at each press', async () => {
    await arrive(320, 'en', saved.slice(0, 4))
    const on = await browser.run(`$row.toEnd(0, 'right')`)
    const end = await browser.run(
      `(() => { const row = $row.shelf(0).querySelector('.mcpi-shelf-row'); return Math.round(row.scrollWidth - row.clientWidth) })()`,
    )
    assert.ok(Math.abs(on.at(-1) - end) <= 1 && on.every((stop: number, i: number) => i === 0 || stop > on[i - 1]), `${on} to ${end}`)
    assert.deepEqual(await browser.run(`$row.arrows(0)`), ['left'])
    const back = await browser.run(`$row.toEnd(0, 'left')`)
    assert.ok(back.at(-1) <= 4 && back.every((stop: number, i: number) => i === 0 || stop < back[i - 1]), String(back))
    assert.deepEqual(await browser.run(`$row.arrows(0)`), ['right'])
    /* The row of the other list is made the same way: a press moves that one. */
    await browser.run(`$row.shelf(1).querySelector('.is-right').click(); $row.still($row.shelf(1).querySelector('.mcpi-shelf-row')).then(() => true)`)
    assert.deepEqual(await browser.run(`[$row.arrows(0), $row.arrows(1)]`), [['right'], ['left', 'right']])
    await browser.run(`inst.destroy(); true`)
    await wide()
  })

  await suite.test('on a computer the cards stand in rows with nothing to move, and the count follows the chip and the search', async () => {
    await arrive(1200, 'en')
    assert.deepEqual(await browser.run(`[0, 1].map((at) => $row.arrows(at))`), [[], []])
    assert.ok((await browser.run(`$row.lines(0)`)) > 1)
    assert.deepEqual(await browser.run(`[...document.querySelectorAll('.mcpi-shelf-toggle')].map($row.seen)`), [false, false])
    const count = `document.querySelector('.mcpi-registry .mcpi-list-count').textContent`
    assert.equal(await browser.run(count), '14')
    await browser.run(`document.querySelector('.mcpi-chip[data-filter=open]').click(); true`)
    await browser.until(`${count} === '9'`)
    await browser.run(`$t.set(document.querySelector('.mcpi-reg-bar input'), 'many'); true`)
    await browser.until(`${count} === '8'`)
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-reg').length`), 8)
    await browser.run(`inst.destroy(); true`)
    await wide()
  })

  await suite.test('the button a person is on keeps the focus while a list is drawn again', async () => {
    await arrive(390, 'en')
    for (const button of [`$row.shelf(0).querySelector('.is-right')`, `document.querySelector('.mcpi-shelf-toggle')`]) {
      await browser.run(`${button}.focus(); true`)
      const url = mcp.base + '/kept-mcp?' + (button.includes('toggle') ? 'b' : 'a')
      await browser.run(`inst.connect(${quoted(url)}).then(() => true)`)
      assert.equal(await browser.run(`document.activeElement === ${button}`), true, button)
    }
    await browser.run(`inst.destroy(); true`)
    await wide()
  })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

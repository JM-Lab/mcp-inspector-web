/*
 * What stays of what a person did: the calls run, under History and in the browser itself (IndexedDB), with no secret in them, and a form
 * with its answer, left and come back to or open while the list of the server changes.
 * What needs no browser is in history.test.ts and kept-panes.test.ts.
 * What the browser steps use is in test/support/browser-harness.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod/v4'
import { inputRequired } from '@modelcontextprotocol/server'
import type { McpFixture } from './support/mcp-server.ts'
import { HELPERS, agree, browser, mcp, mount, open, origin, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'
import { listingServer, refuse } from './support/listing-server.ts'

const { route, lists, instead } = listingServer()
/* A tool that asks for a password, and says it again. */
const asks: McpFixture['add'] = (mcpServer) => {
  mcpServer.registerTool('unlock', { inputSchema: z.object({}) }, async (_, ctx) => {
    const reply = ctx.mcpReq.inputResponses?.password as { content?: { password?: string } } | undefined
    if (reply) return { content: [{ type: 'text', text: 'open with ' + reply.content?.password }] }
    const requestedSchema = { type: 'object' as const, properties: { password: { type: 'string' as const } } }
    return inputRequired({ inputRequests: { password: inputRequired.elicit({ message: 'The password?', requestedSchema }) } })
  })
}
useBrowser({ mcpRoute: route, mcpFixtures: { '/asking-mcp': { add: asks } } })

test('browser: what stays of the calls run and the forms filled in', { skip, timeout: 180000 }, async (suite) => {
  suite.beforeEach(plainBrowser)

  await suite.test('where the browser refuses storage (reading localStorage throws), the inspector still opens and runs, keeping nothing', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    await browser.run(
      `for (const storeName of ['localStorage', 'sessionStorage', 'indexedDB']) Object.defineProperty(window, storeName, { configurable: true, get() { throw new DOMException('The operation is insecure.', 'SecurityError') } }); true`,
    )
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, servers: [{ key: 'local', name: 'Local', url: ${JSON.stringify(mcp.base + '/mcp')} }], syncUrl: false }); document.querySelector('.mcpi-server').click(); true`,
    )
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.pick('echo'); $t.set($t.field('text'), 'no storage'); $t.run()`)
    await browser.until(`$t.out().includes('no storage')`)
    /* The history is kept in memory for this page, and says it goes when the page does. */
    await browser.until(`document.querySelector('.mcpi-pane .mcpi-past summary')?.textContent === 'History (1)'`)
    assert.equal(
      await browser.run(`document.querySelector('.mcpi-pane .mcpi-past .mcpi-hint').textContent`),
      'This browser does not allow saving here, so the history is lost when you leave the page.',
    )
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('the calls run are kept in IndexedDB: listed under the answer, there after a reload, put back when pressed, and cleared', async () => {
    const local = JSON.stringify([{ key: 'local', name: 'Local', url: mcp.base + '/mcp' }])
    const mountHistory = async () => {
      await browser.go(origin + '/lib.html')
      await browser.run(HELPERS)
      await browser.run(
        `window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, storagePrefix: 'histA', servers: ${local}, syncUrl: false }); document.querySelector('.mcpi-server').click(); true`,
      )
      await browser.until(`$t.status() === 'Connected'`)
    }
    const past = `document.querySelector('.mcpi-pane .mcpi-past')`
    const rows = `[...document.querySelectorAll('.mcpi-pane .mcpi-past-row')].map((row) => row.textContent)`
    await mountHistory()
    await browser.run(`$t.pick('echo'); true`)
    assert.equal(await browser.run(`${past}.hidden`), true, 'nothing run yet, so no history')
    for (const text of ['first call', 'second call']) {
      await browser.run(`$t.set($t.field('text'), ${JSON.stringify(text)}); $t.run()`)
      await browser.until(`$t.out().includes(${JSON.stringify(text)})`)
    }
    await browser.until(`${past}.querySelector('summary').textContent === 'History (2)'`)
    const listed: string[] = await browser.run(rows)
    assert.match(listed[0], /second call/, 'newest first')
    assert.match(listed[1], /first call/)
    assert.match(listed[0], /\d+ ms/)
    assert.equal(await browser.run(`indexedDB.databases().then((list) => list.some((database) => database.name === 'histA-history'))`), true)

    /* A reload: still there, and the note says it is kept in this browser with secrets hidden. */
    await browser.run(`inst.destroy(); true`)
    await mountHistory()
    await browser.run(`$t.pick('echo'); true`)
    await browser.until(`${past}?.querySelector('summary').textContent === 'History (2)'`)
    assert.equal(
      await browser.run(`${past}.querySelector('.mcpi-hint').textContent`),
      'Still here after a reload. A call with a value marked Secret goes when you close this tab; the others stay in this browser. Values under names like password or token are hidden.',
    )
    /* Pressing one puts its values back and shows the answer it got, marked as from history, without sending anything. */
    await browser.run(`${past}.open = true; document.querySelectorAll('.mcpi-pane .mcpi-past-row')[1].click(); true`)
    assert.equal(await browser.run(`$t.field('text').value`), 'first call')
    assert.match(await browser.run('$t.out()'), /first call/)
    assert.match(await browser.run('$t.note()'), /^From history, .+, \d+ ms$/)

    /* A cancelled call is kept as an error, marked so. */
    await browser.run(`$t.pick('slow'); $t.set($t.field('steps'), '50'); $t.run()`)
    await browser.until(`/Asking/.test($t.note())`)
    await browser.run(`$t.button('Cancel', document.querySelector('.mcpi-pane')).click()`)
    await browser.until(`${past}?.querySelector('.mcpi-past-row.is-err b')?.textContent === 'Error'`)
    assert.match(await browser.run(rows + '[0]'), /\{"steps":50\}/)

    /* A prompt and a resource read are kept too, each under its own item. */
    await browser.run(`$t.tab('Prompts').click(); $t.set($t.field('lang'), 'korean'); $t.run()`)
    await browser.until(`${past}?.querySelector('summary').textContent === 'History (1)'`)
    await browser.run(`$t.set($t.field('lang'), ''); ${past}.open = true; document.querySelector('.mcpi-pane .mcpi-past-row').click(); true`)
    assert.equal(await browser.run(`$t.field('lang').value`), 'korean')
    await browser.run(`$t.tab('Resources').click(); $t.run()`)
    await browser.until(`${past}?.querySelector('summary').textContent === 'History (1)'`)

    /* Clear takes one item's history away, and only that item's. */
    await browser.run(`$t.tab('Tools').click(); $t.pick('echo'); true`)
    await browser.until(`${past}?.querySelector('summary').textContent === 'History (2)'`)
    await browser.run(`${past}.open = true; ${past}.querySelector('.mcpi-past-end button[title="Clear history"]').click(); true`)
    await browser.until(`${past}.hidden`)
    await browser.run(`$t.pick('slow'); true`)
    await browser.until(`${past}?.querySelector('summary').textContent === 'History (1)'`)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('in IndexedDB too, past the limits the oldest calls go: per item and in all, and clear and forget reach only theirs', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(
      `new Promise((resolve) => { const script = document.createElement('script'); script.src = '/history.js'; script.onload = () => resolve(true); document.head.append(script) })`,
    )
    const kept = await browser.run(`(async () => {
      const store = MCPIHistory.historyStore('trim', { perItem: 3, inAll: 5 })
      const add = (item, number, server = 'https://a.example/mcp') => store.add(MCPIHistory.historyEntry({ server, kind: 'tools/call', item, fill: { n: number }, params: {}, result: {} }))
      for (let number = 1; number <= 5; number++) await add('echo', number)
      const perItem = (await store.list('https://a.example/mcp', 'tools/call', 'echo')).map((entry) => entry.fill.n)
      for (const item of ['b', 'c']) await add(item, 0)
      await add('d', 0, 'https://b.example/mcp')
      const inAll = (await store.list('https://a.example/mcp', 'tools/call', 'echo')).map((entry) => entry.fill.n)
      await store.clear('https://a.example/mcp', 'tools/call', 'b')
      const afterClear = [(await store.list('https://a.example/mcp', 'tools/call', 'b')).length, (await store.list('https://a.example/mcp', 'tools/call', 'c')).length]
      await store.forget('https://a.example/mcp')
      const afterForget = [(await store.list('https://a.example/mcp', 'tools/call', 'c')).length, (await store.list('https://b.example/mcp', 'tools/call', 'd')).length]
      const persistent = await store.persistent()
      store.close()
      return { perItem, inAll, afterClear, afterForget, persistent }
    })()`)
    assert.deepEqual(kept, { perItem: [5, 4, 3], inAll: [5, 4], afterClear: [0, 1], afterForget: [0, 1], persistent: true })
  })

  await suite.test('a header token never reaches the history: not in the list, and not in IndexedDB', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    await browser.run(`window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, storagePrefix: 'histS', servers: [], syncUrl: false }); true`)
    await browser.run(`(() => {
      const form = document.querySelector('.mcpi-add')
      $t.set(form.querySelector('input[type=url]'), ${JSON.stringify(mcp.base + '/token?n=hist')})
      $t.set(form.querySelector('.mcpi-add-auth'), 'header')
      const [name, value] = form.querySelectorAll('.mcpi-add-header input:not([type=checkbox])')
      $t.set(name, 'x-test-key'); $t.set(value, 'open-sesame-77')
      form.requestSubmit()
    })()`)
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.pick('echo'); $t.set($t.field('text'), 'the key is open-sesame-77'); $t.run()`)
    await browser.until(`document.querySelector('.mcpi-pane .mcpi-past summary')?.textContent === 'History (1)'`)
    assert.match(await browser.run(`document.querySelector('.mcpi-pane .mcpi-past-row code').textContent`), /the key is \[REDACTED\]/)
    /* A call with a value marked Secret is the tab's, one without is the browser's: neither has it. */
    assert.doesNotMatch(await browser.run(`sessionStorage.getItem('histS:calls')`), /the key is open-sesame-77/)
    assert.match(await browser.run(`sessionStorage.getItem('histS:calls')`), /the key is \[REDACTED\]/)
    await browser.run(`document.querySelector('.mcpi-pane .mcpi-secret-check input').click(); $t.run()`)
    await browser.until(`document.querySelector('.mcpi-pane .mcpi-past summary')?.textContent === 'History (2)'`)
    const stored = await browser.run(
      `new Promise((resolve) => { const request = indexedDB.open('histS-history'); request.onsuccess = () => { const all = request.result.transaction('calls').objectStore('calls').getAll(); all.onsuccess = () => { resolve(JSON.stringify(all.result)); request.result.close() } } })`,
    )
    assert.doesNotMatch(stored, /sesame/)
    assert.match(stored, /the key is \[REDACTED\]/)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('a credential typed in a form never reaches the history, by name or inside an address, and a past call leaves its field empty', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, storagePrefix: 'histK', servers: [{ key: 'rich', name: 'Rich', url: ${JSON.stringify(mcp.base + '/rich-mcp')} }], syncUrl: false }); document.querySelector('.mcpi-server').click(); true`,
    )
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.pick('login'); $t.set($t.field('user'), 'kim'); $t.set($t.field('password'), 'example-password'); $t.run()`)
    await browser.until(`$t.out().includes('welcome kim')`)
    await browser.until(`document.querySelector('.mcpi-pane .mcpi-past summary')?.textContent === 'History (1)'`)
    /* Typed over, then put back from history: the name is back, and the password field is empty, not the mask. */
    await browser.run(`$t.set($t.field('user'), 'lee'); $t.set($t.field('password'), 'other'); document.querySelector('.mcpi-pane .mcpi-past-row').click()`)
    assert.deepEqual(await browser.run(`[$t.field('user').value, $t.field('password').value]`), ['kim', ''])
    /* A short one is hidden as a word of its own, and the words it is a piece of can still be read. */
    await browser.run(`$t.set($t.field('user'), 'kim come'); $t.set($t.field('password'), 'come'); $t.run()`)
    await browser.until(`$t.out().includes('welcome kim come')`)
    await browser.until(`document.querySelector('.mcpi-pane .mcpi-past summary')?.textContent === 'History (2)'`)
    await browser.run(`document.querySelector('.mcpi-pane .mcpi-past-row').click(); true`)
    await browser.until(`$t.out().includes('welcome kim [REDACTED]')`)
    await browser.run(`$t.set($t.field('user'), 'kim come again'); $t.set($t.field('password'), 'other'); $t.run()`)
    await browser.until(`$t.out().includes('welcome kim come again')`)
    /* A template puts the key into the address, and the server echoes the address: hidden there too. */
    await browser.run(
      `$t.tab('Resources').click(); [...document.querySelectorAll('.mcpi-pick')].find((option) => option.textContent.includes('account')).click()`,
    )
    await browser.run(`$t.set($t.field('api_key'), 'sk-live-SECRET99'); $t.run()`)
    await browser.until(`$t.out().includes('profile of sk-live-SECRET99')`)
    await browser.until(`document.querySelector('.mcpi-pane .mcpi-past summary')?.textContent === 'History (1)'`)
    /* What was typed is kept as its check says. The calls with it are the tab's while it is marked Secret, and hide it all the same. */
    const inTab = await browser.run(`sessionStorage.getItem('histK:calls')`)
    assert.doesNotMatch(inTab, /example-password|SECRET/)
    assert.match(inTab, /test:\/\/acct\/\[REDACTED\]\/profile/)
    await browser.run(`document.querySelector('.mcpi-pane .mcpi-secret-check input').click(); $t.run()`)
    await browser.until(`document.querySelector('.mcpi-pane .mcpi-past summary')?.textContent === 'History (2)'`)
    const stored = await browser.run(
      `new Promise((resolve) => { const request = indexedDB.open('histK-history'); request.onsuccess = () => { const all = request.result.transaction('calls').objectStore('calls').getAll(); all.onsuccess = () => { resolve(JSON.stringify(all.result)); request.result.close() } } })`,
    )
    assert.doesNotMatch(stored, /example-password|SECRET/)
    assert.match(stored, /test:\/\/acct\/\[REDACTED\]\/profile/)
    assert.match(stored, /profile of \[REDACTED\]/)
    /* Nor does it reach Debug: a request, the log with message content, the command. */
    await browser.run(`navigator.clipboard.writeText = async (command) => { window.$command = command }; $t.tab('Debug').click(); true`)
    const row = `[...document.querySelectorAll('.mcpi-dbg-row')].find((one) => one.querySelector('summary').textContent.includes('resources/read'))`
    await browser.run(`${row}.open = true; document.querySelector('.mcpi-dbg-check input').click(); true`)
    await browser.until(`${row}.querySelector('.mcpi-dbg-curl')`)
    await browser.run(`${row}.querySelector('.mcpi-dbg-curl').click(); true`)
    assert.match(await browser.until(`window.$command`), /"uri":"test:\/\/acct\/<hidden>\/profile"/)
    assert.match(await browser.run(`${row}.textContent`), /test:\/\/acct\/\[REDACTED\]\/profile/)
    const log = await browser.run(`document.querySelector('.mcpi-dbg-pill[data-mode=log]').click(); document.querySelector('.mcpi-dbg').textContent`)
    assert.match(log, /profile of \[REDACTED\]/)
    assert.doesNotMatch(log, /example-password|SECRET/)
    /* The short one is hidden under its name there, and is a word like any other elsewhere. */
    assert.match(log, /welcome kim come/)
    assert.doesNotMatch(log, /"password": "(?!\[REDACTED\])/)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('nor does a password typed as the answer to a question of the server', async () => {
    await mount({ storagePrefix: 'histQ', servers: [{ key: 'q', name: 'Asking', url: mcp.base + '/asking-mcp' }] })
    await browser.run(`$t.pick('unlock'); $t.run()`)
    await browser.until(`document.querySelector('.mcpi-asks .mcpi-ask [data-field=password]')`)
    await browser.run(`$t.set($t.field('password', '.mcpi-asks'), 'cat-and-dog'); true`)
    await agree(`$t.button('Accept', document.querySelector('.mcpi-asks'))`)
    await browser.until(`$t.out().includes('open with cat-and-dog')`)
    await browser.until(`document.querySelector('.mcpi-pane .mcpi-past summary')?.textContent === 'History (1)'`)
    const stored = await browser.run(
      `new Promise((resolve) => { const request = indexedDB.open('histQ-history'); request.onsuccess = () => { const all = request.result.transaction('calls').objectStore('calls').getAll(); all.onsuccess = () => { resolve(JSON.stringify(all.result)); request.result.close() } } })`,
    )
    assert.match(stored, /open with \[REDACTED\]/)
    await browser.run(`$t.tab('Debug').click(); document.querySelector('.mcpi-dbg-check input').click(); true`)
    const log = await browser.run(`document.querySelector('.mcpi-dbg-pill[data-mode=log]').click(); document.querySelector('.mcpi-dbg').textContent`)
    assert.match(log, /open with \[REDACTED\]/)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('nor does a key in an address written by hand for a template', async () => {
    lists.resourceTemplates = [{ uriTemplate: 'notes://{api_key}/{+path}', name: 'notes' }]
    instead['resources/read'] = (res, id, _, { uri }) =>
      void res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ jsonrpc: '2.0', id, result: { contents: [{ uri, text: 'read with cat-and-dog' }] } }))
    try {
      await mount({ storagePrefix: 'histW', servers: [{ key: 'l', name: 'Listing', url: mcp.base + '/listing' }] })
      await browser.run(`$t.tab('Resources').click(); true`)
      await browser.run(`document.querySelector('.mcpi-pick').click(); true`)
      await browser.run(`$t.set(document.querySelector('.mcpi-pane input[aria-label=URI]'), 'notes://cat-and-dog/docs/a.txt'); $t.run()`)
      await browser.until(`$t.out().includes('read with cat-and-dog')`)
      await browser.until(`document.querySelector('.mcpi-pane .mcpi-past summary')?.textContent === 'History (1)'`)
      const inTab = await browser.run(`sessionStorage.getItem('histW:calls')`)
      await browser.run(`$t.tab('Debug').click(); document.querySelector('.mcpi-dbg-check input').click(); true`)
      const log = await browser.run(`document.querySelector('.mcpi-dbg-pill[data-mode=log]').click(); document.querySelector('.mcpi-dbg').textContent`)
      for (const [where, text] of Object.entries({ inTab, log })) {
        assert.match(String(text), /read with \[REDACTED\]/, where)
        assert.doesNotMatch(String(text), /\bcat\b/, where)
      }

      /* Nor when the server is down, and the read never goes out. */
      const down = refuse(-32000, 'down for now')
      Object.assign(instead, { initialize: down, 'server/discover': down })
      await browser.run(`[...document.querySelectorAll('.mcpi-main button')].find((button) => button.textContent.trim() === 'Disconnect').click(); true`)
      await browser.run(`$t.tab('Resources').click(); true`)
      await browser.run(`$t.set(document.querySelector('.mcpi-pane input[aria-label=URI]'), 'notes://cat-and-dog/docs/b.txt'); $t.run()`)
      await browser.until(`document.querySelector('.mcpi-pane .mcpi-past summary')?.textContent === 'History (2)'`)
      const kept = String(await browser.run(`sessionStorage.getItem('histW:calls')`))
      assert.match(kept, /notes:\/\/\[REDACTED\]\/docs\/b\.txt/)
      assert.doesNotMatch(kept, /\bcat\b/)
      await browser.run(`inst.destroy(); true`)
    } finally {
      for (const method of ['resources/read', 'initialize', 'server/discover']) delete instead[method]
      lists.resourceTemplates = []
    }
  })

  await suite.test('a header value with its Secret check off is shown in the history and in Debug, also where an answer calls it a token', async () => {
    lists.tools = [{ name: 'whoami', inputSchema: { type: 'object', properties: {} } }]
    const said = JSON.stringify({ token: 'team-blue-77', secret: 'other-99-red' })
    instead['tools/call'] = (res, id) =>
      void res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: said }], structuredContent: { token: 'team-blue-77' } } }))
    try {
      for (const isSecret of [false, true]) {
        const storagePrefix = 'histU' + isSecret
        await browser.go(origin + '/lib.html')
        await browser.run(HELPERS)
        await browser.run(`(() => {
          window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, storagePrefix: '${storagePrefix}', servers: [], syncUrl: false })
          const form = document.querySelector('.mcpi-add')
          $t.set(form.querySelector('input[type=url]'), ${JSON.stringify(mcp.base + '/listing')})
          $t.set(form.querySelector('.mcpi-add-auth'), 'header')
          const [name, value] = form.querySelectorAll('.mcpi-add-header input:not([type=checkbox])')
          $t.set(name, 'x-team'); $t.set(value, 'team-blue-77')
          if (!${isSecret}) form.querySelector('.mcpi-add-header .mcpi-secret-check input').click()
          form.requestSubmit()
        })()`)
        await browser.until(`$t.status() === 'Connected'`)
        await browser.run(`$t.pick('whoami'); $t.run()`)
        await browser.until(`$t.out().includes('team-blue-77')`)
        await browser.until(`document.querySelector('.mcpi-pane .mcpi-past summary')?.textContent === 'History (1)'`)
        await browser.run(`document.querySelector('.mcpi-pane .mcpi-past-row').click(); true`)
        await browser.until(`$t.out().includes('[REDACTED]')`)
        const past = await browser.run(`$t.out()`)
        await browser.run(`$t.tab('Debug').click(); document.querySelector('.mcpi-dbg-check input').click(); true`)
        const log = await browser.run(`document.querySelector('.mcpi-dbg-pill[data-mode=log]').click(); document.querySelector('.mcpi-dbg').textContent`)
        for (const [where, text] of Object.entries({ past, log })) {
          assert.equal(String(text).includes('team-blue-77'), !isSecret, where)
          assert.doesNotMatch(String(text), /other-99-red/, where)
        }
        await browser.run(`inst.destroy(); true`)
      }
    } finally {
      delete instead['tools/call']
      lists.tools = []
    }
  })

  await suite.test('nor does one in an answer that is JSON as text: shown in the answer, and hidden in the history and in Debug', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, storagePrefix: 'histJ', servers: [{ key: 'local', name: 'Local', url: ${JSON.stringify(mcp.base + '/mcp')} }], syncUrl: false }); document.querySelector('.mcpi-server').click(); true`,
    )
    await browser.until(`$t.status() === 'Connected'`)
    const body = JSON.stringify({ refresh_token: 'body-SECRET-99' })
    const text = JSON.stringify({ user: 'kim', api_key: 'text-SECRET-77', db: 'postgres://app:pw-SECRET-88@db.example/x', body })
    await browser.run(`$t.pick('echo'); $t.set($t.field('text'), ${JSON.stringify(text)}); true`)
    await browser.run(`document.querySelector('.mcpi-pane .mcpi-secret-check input').click(); $t.run()`)
    await browser.until(`$t.out().includes('text-SECRET-77')`)
    await browser.until(`document.querySelector('.mcpi-pane .mcpi-past summary')?.textContent === 'History (1)'`)
    const stored = await browser.run(
      `new Promise((resolve) => { const request = indexedDB.open('histJ-history'); request.onsuccess = () => { const all = request.result.transaction('calls').objectStore('calls').getAll(); all.onsuccess = () => { resolve(JSON.stringify(all.result)); request.result.close() } } })`,
    )
    assert.match(stored, /postgres:\/\/app:\[REDACTED\]@db\.example/)
    assert.match(stored, /refresh_token[\\":]+\[REDACTED\]/)
    assert.doesNotMatch(stored, /SECRET/)
    /* Put back from history: the answer says what was taken out, and the field waits to be typed again. */
    await browser.run(`document.querySelector('.mcpi-pane .mcpi-past-row').click(); true`)
    await browser.until(`$t.out().includes('[REDACTED]')`)
    assert.equal(await browser.run(`$t.field('text').value`), '')
    await browser.run(`$t.tab('Debug').click(); document.querySelector('.mcpi-dbg-check input').click(); true`)
    const log = await browser.run(`document.querySelector('.mcpi-dbg-pill[data-mode=log]').click(); document.querySelector('.mcpi-dbg').textContent`)
    assert.match(log, /kim/)
    assert.doesNotMatch(log, /SECRET/)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('nor does one in an address written by hand, in a header in base64, or asked about while it is typed', async () => {
    const key = 'sk-live-48151623'
    lists.tools = []
    lists.resourceTemplates = ['notes://{api_key}/{+path}', 'notes://list/{api_key}{?limit}', 'notes://메모/{api_key}/today'].map((uriTemplate, at) => ({
      uriTemplate,
      name: 'template ' + at,
    }))
    const answer = (res: import('node:http').ServerResponse, id: number, result: object) =>
      void res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ jsonrpc: '2.0', id, result: { resultType: 'complete', ttlMs: 0, cacheScope: 'private', ...result } }))
    let completions = 0
    instead['resources/read'] = (res, id, req, { uri }) => answer(res, id, { contents: [{ uri, text: 'read with ' + uri }] })
    instead['completion/complete'] = (res, id) => {
      completions++
      answer(res, id, { completion: { values: [] } })
    }
    const row = `[...document.querySelectorAll('.mcpi-dbg-row')].find((one) => one.querySelector('summary').textContent.includes('resources/read'))`
    /* What a header in base64 says. */
    const read = (text: unknown) => String(text).replace(/=\?base64\?([^?]*)\?=/g, (_, base64) => Buffer.from(base64, 'base64').toString())
    for (const path of ['/listing', '/listing-modern'])
      for (const [at, address, shown] of [
        [0, `notes://${key}/docs/a.txt`, 'notes://<hidden>/docs/a.txt'],
        [1, `notes://list/${key}?limit=5`, 'notes://list/<hidden>?limit=5'],
        [2, '', 'notes://메모/<hidden>/today'],
      ] as [number, string, string][]) {
        const storagePrefix = 'histT' + at + path.length
        await mount({ storagePrefix, servers: [{ key: 'l', name: 'Listing', url: mcp.base + path }] })
        await browser.run(`navigator.clipboard.writeText = async (command) => { window.$command = command }; $t.tab('Resources').click(); true`)
        await browser.run(`document.querySelectorAll('.mcpi-pick')[${at}].click(); true`)
        const before = completions
        if (address) await browser.run(`$t.set(document.querySelector('.mcpi-pane input[aria-label=URI]'), ${JSON.stringify(address)}); true`)
        else {
          /* A pause where what is typed so far is a word that Debug has everywhere. */
          await browser.run(`$t.set($t.field('api_key'), 'listing'); true`)
          const waited = Date.now() + 5000
          while (completions === before && Date.now() < waited) await new Promise((resolve) => setTimeout(resolve, 20))
          await browser.run(`$t.set($t.field('api_key'), ${JSON.stringify(key)}); true`)
        }
        await browser.run('$t.run()')
        await browser.until(`$t.out().includes('read with')`)
        if (!address) assert.ok(completions > before, 'it was asked about')
        await browser.until(`document.querySelector('.mcpi-pane .mcpi-past summary')?.textContent === 'History (1)'`)
        const stored = await browser.run(
          `new Promise((resolve) => { const request = indexedDB.open('${storagePrefix}-history'); request.onsuccess = () => { const all = request.result.transaction('calls').objectStore('calls').getAll(); all.onsuccess = () => { resolve(JSON.stringify(all.result)); request.result.close() } } })`,
        )
        await browser.run(`$t.tab('Debug').click(); document.querySelector('.mcpi-dbg-check input').click(); ${row}.open = true; true`)
        await browser.until(`${row}.querySelector('.mcpi-dbg-curl')`)
        await browser.run(`${row}.querySelector('.mcpi-dbg-curl').click(); true`)
        const command = await browser.until(`window.$command`)
        assert.ok(String(command).includes(`"uri":"${shown}"`), command)
        assert.ok(String(command).includes(mcp.base + path + `'`), 'the address of the server is whole: ' + command)
        /* A row is filled a moment after it opens, and one can still come in: what was typed is asked about with a wait. */
        await browser.until(
          `[...document.querySelectorAll('.mcpi-dbg-row')].map((one) => { one.open = true; return one.childElementCount > 1 }).every(Boolean)`,
        )
        const rows = await browser.run(`document.querySelector('.mcpi-dbg').textContent`)
        const log = await browser.run(`document.querySelector('.mcpi-dbg-pill[data-mode=log]').click(); document.querySelector('.mcpi-dbg').textContent`)
        if (!address) assert.match(String(rows), /"name": "api_key",\s*"value": "\[REDACTED\]"/)
        for (const [where, text] of Object.entries({ stored, command, rows, log })) assert.doesNotMatch(read(text), /48151623/, `${where} of ${path} ${at}`)
        assert.match(String(log), new RegExp('POST ' + path + '\\b'))
        await browser.run(`inst.destroy(); true`)
      }
  })

  await suite.test('a template with a part named as something every object has (constructor) is read as any other', async () => {
    lists.tools = []
    lists.resourceTemplates = [{ uriTemplate: 'f1://standings/{constructor}{?season}', name: 'standings' }]
    instead['resources/read'] = (res, id, _req, { uri }) =>
      void res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ jsonrpc: '2.0', id, result: { contents: [{ uri, text: 'read ' + uri }] } }))
    await mount({ storagePrefix: 'histC', servers: [{ key: 'l', name: 'Listing', url: mcp.base + '/listing' }] })
    await browser.run(`$t.tab('Resources').click(); document.querySelector('.mcpi-pick').click(); true`)
    await browser.run(`$t.set(document.querySelector('.mcpi-pane input[aria-label=URI]'), 'f1://standings/ferrari?season=2024'); $t.run(); true`)
    await browser.until(`$t.out().includes('read f1://standings/ferrari?season=2024')`)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('removing a server takes its history with it, and history: false keeps none', async () => {
    const address = mcp.base + '/mcp?n=hist'
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    const addAndRun = async (text: string) => {
      await browser.run(
        `(() => { const form = document.querySelector('.mcpi-add'); $t.set(form.querySelector('input[type=url]'), ${JSON.stringify(address)}); form.requestSubmit() })()`,
      )
      await browser.until(`$t.status() === 'Connected'`)
      await browser.run(`$t.pick('echo'); $t.set($t.field('text'), ${JSON.stringify(text)}); $t.run()`)
      await browser.until(`$t.out().includes(${JSON.stringify(text)})`)
    }
    await browser.run(`window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, storagePrefix: 'histB', servers: [], syncUrl: false }); true`)
    await addAndRun('kept')
    await browser.until(`document.querySelector('.mcpi-pane .mcpi-past summary')?.textContent === 'History (1)'`)
    const card = `[...document.querySelectorAll('.mcpi-card-wrap')].find((wrap) => wrap.querySelector('.mcpi-server')?.dataset.key === ${JSON.stringify(address)})`
    await browser.run(`${card}.querySelector('.mcpi-remove').click(); true`)
    await browser.until(`!${card}`)
    await addAndRun('again')
    await browser.until(`document.querySelector('.mcpi-pane .mcpi-past summary')?.textContent === 'History (1)'`)
    assert.doesNotMatch(await browser.run(`document.querySelector('.mcpi-pane .mcpi-past').textContent`), /kept/, 'the call before the removal is gone')
    await browser.run(`inst.destroy(); true`)

    /* Turned off: no history under the answer, and no database. The element takes it as an attribute too. */
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, storagePrefix: 'histOff', history: false, servers: [{ key: 'local', name: 'Local', url: ${JSON.stringify(mcp.base + '/mcp')} }], syncUrl: false }); document.querySelector('.mcpi-server').click(); true`,
    )
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.pick('echo'); $t.set($t.field('text'), 'not kept'); $t.run()`)
    await browser.until(`$t.out().includes('not kept')`)
    await new Promise((resolve) => setTimeout(resolve, 200))
    assert.equal(await browser.run(`document.querySelector('.mcpi-past')`), null)
    assert.equal(await browser.run(`indexedDB.databases().then((list) => list.some((database) => database.name === 'histOff-history'))`), false)
    await browser.run(`inst.destroy(); true`)
    await browser.run(
      `(() => { MCPI.defineInspector(); const inspector = document.createElement('mcp-inspector'); inspector.id = 'off'; inspector.setAttribute('history', 'false'); inspector.setAttribute('storage-prefix', 'histOffTag'); inspector.setAttribute('sync-url', 'false'); inspector.options = { registry: null, servers: [{ key: 'local', name: 'Local', url: ${JSON.stringify(mcp.base + '/mcp')} }] }; document.body.append(inspector); return true })()`,
    )
    await browser.until(`document.querySelector('#off .mcpi-server')`)
    await browser.run(`document.querySelector('#off .mcpi-server').click(); true`)
    await browser.until(`document.querySelector('#off .mcpi-status')?.textContent === 'Connected'`)
    await browser.run(`$t.pick('echo'); $t.set($t.field('text'), 'tag off'); $t.run()`)
    await browser.until(`$t.out().includes('tag off')`)
    await new Promise((resolve) => setTimeout(resolve, 200))
    assert.equal(await browser.run(`document.querySelector('#off .mcpi-past')`), null)
    await browser.run(`document.querySelector('#off').remove(); true`)
  })

  await suite.test('the history in Korean, and on a phone its rows fit the pane', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    /* lib.html has no stylesheet: the layout checked below is the one the stylesheet makes. */
    await browser.run(
      `new Promise((resolve) => { const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = '/mcp-inspector.css'; link.onload = () => resolve(true); document.head.append(link) })`,
    )
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { lang: 'ko', registry: null, storagePrefix: 'histKo', servers: [{ key: 'local', name: 'Local', url: ${JSON.stringify(mcp.base + '/mcp')} }], syncUrl: false }); document.querySelector('.mcpi-server').click(); true`,
    )
    await browser.until(`document.querySelector('.mcpi-pick')`)
    await browser.run(`$t.pick('echo'); $t.set($t.field('text'), ${JSON.stringify('a long line of text '.repeat(8))}); $t.run()`)
    const past = `document.querySelector('.mcpi-pane .mcpi-past')`
    await browser.until(`${past}?.querySelector('summary').textContent === '실행 기록 (1)'`)
    assert.equal(
      await browser.run(`${past}.querySelector('.mcpi-hint').textContent`),
      '새로고침해도 남아 있어요. 비밀로 체크한 값이 든 호출은 이 탭을 닫을 때 지우고, 나머지는 이 브라우저에 남겨요. password, token 같은 이름의 값은 가려서 보관해요.',
    )
    assert.equal(await browser.run(`${past}.querySelector('.mcpi-btn').title`), '기록 지우기')
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
    await browser.run(`${past}.open = true; true`)
    await new Promise((resolve) => setTimeout(resolve, 100))
    assert.deepEqual(
      await browser.run(
        `(() => { const row = document.querySelector('.mcpi-pane .mcpi-past-row'); const answer = document.querySelector('.mcpi-pane .mcpi-out').getBoundingClientRect(); const box = row.getBoundingClientRect(); return [Math.abs(box.left - answer.left) <= 1 && Math.abs(box.right - answer.right) <= 1, box.height >= 44, row.scrollWidth <= row.clientWidth + 1] })()`,
      ),
      [true, true, true],
      'a row lines up with the answer box above it, tall enough to press, and cuts its text off inside',
    )
    /* Its words are as small as the answer bar's, not the size a button gets by default. */
    assert.equal(
      await browser.run(
        `getComputedStyle(document.querySelector('.mcpi-pane .mcpi-past-row code')).fontSize === getComputedStyle(document.querySelector('.mcpi-pane .mcpi-past-row time')).fontSize && parseFloat(getComputedStyle(document.querySelector('.mcpi-pane .mcpi-past-row')).fontSize) < parseFloat(getComputedStyle(document.querySelector('.mcpi-pane .mcpi-desc') || document.querySelector('.mcpi-pane')).fontSize)`,
      ),
      true,
    )
    await browser.run(`${past}.querySelector('.mcpi-past-row').click(); true`)
    assert.match(await browser.run('$t.note()'), /^기록, /)
    await browser.send('Emulation.clearDeviceMetricsOverride')
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test(
    'another tab or tool and back shows the last values and answer again, and after a reload the values are there with the calls under History',
    async () => {
      const local = JSON.stringify([{ key: 'local', name: 'Local', url: mcp.base + '/mcp' }])
      const mountLocal = async (more: string) => {
        await browser.go(origin + '/lib.html')
        await browser.run(HELPERS)
        await browser.run(
          `window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, storagePrefix: 'keepShown', servers: ${local}, syncUrl: false${more} }); document.querySelector('.mcpi-server').click(); true`,
        )
        await browser.until(`$t.status() === 'Connected' && document.querySelector('.mcpi-pick')`)
      }
      const picked = `document.querySelector('.mcpi-pick.is-on')?.textContent`
      const shown = `[${picked}, $t.field('text')?.value, $t.out(), document.querySelector('.mcpi-pane .mcpi-out').hidden]`
      await mountLocal('')
      await browser.run(`$t.pick('echo'); $t.set($t.field('text'), 'stays'); $t.run(); true`)
      await browser.until(`$t.out().includes('stays')`)
      const note = await browser.run('$t.note()')
      assert.match(note, /^\d+ ms$/)

      /* Prompts, Debug, another tool: back on Tools, echo is open as it was, its answer not marked as from History. */
      await browser.run(`$t.tab('Prompts').click(); $t.set($t.field('lang', '.mcpi-pane'), 'korean'); $t.run(); true`)
      await browser.until(`$t.out().includes('hello in korean')`)
      await browser.run(`$t.tab('Tools').click(); true`)
      assert.deepEqual(await browser.run(shown), ['echo', 'stays', 'stays', false])
      assert.equal(await browser.run('$t.note()'), note)
      await browser.run(`$t.tab('Debug').click(); true`)
      await browser.until(`document.querySelector('.mcpi-dbg-row')`)
      await browser.run(`$t.tab('Tools').click(); true`)
      assert.deepEqual(await browser.run(shown), ['echo', 'stays', 'stays', false])
      await browser.run(`$t.pick('wipe'); true`)
      assert.equal(await browser.run(`document.querySelector('.mcpi-pane .mcpi-out').hidden`), true, 'a tool not run here shows no answer')
      await browser.run(`$t.pick('echo'); true`)
      assert.deepEqual(await browser.run(shown), ['echo', 'stays', 'stays', false])
      await browser.run(`$t.tab('Prompts').click(); true`)
      assert.deepEqual(await browser.run(`[$t.field('lang').value, $t.out().includes('hello in korean')]`), ['korean', true])

      /* Typed and not run: it stays, with the last answer under it. */
      await browser.run(`$t.tab('Tools').click(); $t.set($t.field('text'), 'typed only'); $t.tab('Debug').click(); $t.tab('Tools').click(); true`)
      assert.deepEqual(await browser.run(shown), ['echo', 'typed only', 'stays', false])
      await browser.run(`$t.set($t.field('text'), 'stays'); true`)

      /* A call still running when the tab changed: on the way back it still runs, with Cancel, and its answer comes. */
      await browser.run(`$t.pick('slow'); $t.set($t.field('steps'), '25'); $t.run(); $t.tab('Debug').click(); $t.tab('Tools').click(); true`)
      assert.deepEqual(
        await browser.run(
          `[document.querySelector('.mcpi-pane .mcpi-run').getAttribute('aria-busy'), !!$t.button('Cancel', document.querySelector('.mcpi-pane'))]`,
        ),
        ['true', true],
      )
      await browser.until(`$t.out() !== '' && !document.querySelector('.mcpi-pane .mcpi-run').disabled`, 10000)
      await browser.run(`$t.pick('echo'); true`)

      /* A past call pressed is what shows on the way back, still marked as from History. */
      await browser.run(`$t.tab('Tools').click(); $t.set($t.field('text'), 'second'); $t.run(); true`)
      await browser.until(`$t.out().includes('second') && document.querySelectorAll('.mcpi-pane .mcpi-past-row').length === 2`)
      await browser.run(`document.querySelectorAll('.mcpi-pane .mcpi-past-row')[1].click(); $t.tab('Debug').click(); $t.tab('Tools').click(); true`)
      assert.deepEqual(await browser.run(shown), ['echo', 'stays', 'stays', false])
      assert.match(await browser.run('$t.note()'), /^From history, /)
      await browser.run(`inst.destroy(); true`)

      /* A reload: what was typed is there, with no answer, and the calls are under History. */
      await mountLocal('')
      await browser.run(`$t.pick('echo'); true`)
      assert.deepEqual(await browser.run(shown), ['echo', 'stays', '', true])
      await browser.until(`document.querySelector('.mcpi-pane .mcpi-past summary')?.textContent === 'History (2)'`)
      await browser.run(`inst.destroy(); true`)

      /* With history: false the way back works the same, with nothing kept. */
      await mountLocal(', history: false')
      await browser.run(`$t.pick('echo'); $t.set($t.field('text'), 'unkept'); $t.run(); true`)
      await browser.until(`$t.out().includes('unkept')`)
      await browser.run(`$t.tab('Resources').click(); $t.tab('Tools').click(); true`)
      assert.deepEqual(await browser.run(shown), ['echo', 'unkept', 'unkept', false])
      assert.equal(await browser.run(`document.querySelector('.mcpi-past')`), null)
      await browser.run(`inst.destroy(); true`)
    },
  )

  await suite.test('a tool the server no longer lists is let go with what it showed, and the rest stay as they were', async () => {
    const local = JSON.stringify([{ key: 'local', name: 'Local', url: mcp.base + '/mcp' }])
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, storagePrefix: 'letGo', servers: ${local}, syncUrl: false }); document.querySelector('.mcpi-server').click(); true`,
    )
    await browser.until(`$t.status() === 'Connected' && document.querySelector('.mcpi-pick')`)
    /* The tool added lives in this session only, so after Reconnect the server lists it no more. */
    await browser.run(`$t.pick('add_tool'); $t.run(); true`)
    await browser.until(`[...document.querySelectorAll('.mcpi-pick')].some((pick) => pick.textContent === 'added')`)
    await browser.run(`$t.pick('added'); $t.run(); true`)
    await browser.until(`$t.out().includes('hi')`)
    await browser.run(`window.$added = document.querySelector('.mcpi-pane .mcpi-item'); $t.pick('echo'); $t.set($t.field('text'), 'kept'); true`)
    assert.equal(await browser.run(`$added.isConnected && $added.closest('.mcpi-parked') !== null`), true, 'kept out of view')
    await browser.run(`$t.button('Reconnect').click(); true`)
    await browser.until(`$t.status() === 'Connected' && ![...document.querySelectorAll('.mcpi-pick')].some((pick) => pick.textContent === 'added')`, 8000)
    assert.equal(await browser.run(`$added.isConnected`), false)
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-parked .mcpi-item').length`), 1, 'add_tool only')
    assert.equal(await browser.run(`$t.field('text').value`), 'kept')
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('a list that changes keeps the open form as it was: what was typed and the answer shown', async () => {
    await open('?s=local')
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.pick('add_tool'); $t.set($t.field('later'), '1500'); $t.run()`)
    await browser.until(`$t.out().includes('added')`)
    await browser.run(`$t.pick('echo'); $t.set($t.field('text'), 'typed before'); $t.run()`)
    await browser.until(`$t.out().includes('typed before')`)
    await browser.run(`$t.set($t.field('text'), 'still typing'); true`)
    await browser.until(`$t.count('Tools') === 6`, 5000)
    assert.equal(await browser.run(`$t.field('text').value`), 'still typing')
    assert.match(await browser.run(`$t.out()`), /typed before/)
    assert.equal(await browser.run(`document.querySelector('.mcpi-pick.is-on').textContent`), 'echo')
    assert.ok(await browser.run(`[...document.querySelectorAll('.mcpi-pick')].some((option) => option.textContent === 'added')`), 'the new tool is listed')
  })

  await suite.test('a list change that changes the item shown draws its pane again, with the new form', async () => {
    await open('?u=' + mcp.base + '/rich-mcp')
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.tab('Tools').click(); $t.pick('reshape'); $t.set($t.field('later'), '2000'); $t.run()`)
    await browser.until(`$t.out().includes('reshaping')`)
    await browser.run(`$t.pick('shape'); $t.set($t.field('first'), 'old form'); window.__oldField = $t.field('first'); true`)
    assert.equal(await browser.run(`$t.field('second')`), null)
    await browser.until(`!!$t.field('second')`, 5000)
    assert.equal(await browser.run(`document.querySelector('.mcpi-pick.is-on').textContent`), 'shape', 'the same tool stays picked')
    assert.equal(await browser.run(`window.__oldField.isConnected`), false, 'the old form is gone')
    assert.deepEqual(await browser.run(`[...document.querySelectorAll('.mcpi-pane [data-field]')].map((field) => field.dataset.field)`), ['first', 'second'])
  })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

/*
 * The line about the open server and what it folds, in a real browser: the facts of the connection, Disconnect, and the time
 * limits (src/connection-fold.js, src/timeouts-form.js). What they do without a page is in test/connection.test.ts, timeouts.test.ts,
 * timeouts-store.test.ts and conn.test.ts. The harness is test/support/browser-harness.ts, the servers that answer oddly test/support/odd-servers.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { McpServer } from '@modelcontextprotocol/server'
import type { McpFixture } from './support/mcp-server.ts'
import { HELPERS, browser, mcp, mount, origin, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'
import { oddServers } from './support/odd-servers.ts'
import { STRINGS } from '../src/strings.js'

/* A server that says something else of itself than the test server does. */
const saysOfItself = (serverInfo: object, capabilities = {}): McpFixture['add'] =>
  ((mcpServer: McpServer) => {
    Object.assign((mcpServer.server as unknown as { _serverInfo: object })._serverInfo, serverInfo)
    mcpServer.server.registerCapabilities(capabilities)
  }) as McpFixture['add']
const MARKUP = '<img src=x onerror="window.hit = 1"> <b>bold</b>'
const TOKEN = 'open-sesame-77'

const odd = oddServers()
useBrowser({
  mcpFixtures: {
    ...odd.fixtures,
    '/markup-mcp': { add: saysOfItself({ name: MARKUP, version: 'v'.repeat(5000) }, { extensions: { [MARKUP + '/x']: {} } }) },
    '/throws-mcp': {
      add: (mcpServer) =>
        void mcpServer.registerResource('broken', 'test://broken', {}, () => {
          throw new Error('no such luck')
        }),
    },
    /* Its name has the value of the header it wants (a path that starts with /token wants x-test-key: secret). */
    '/token-said-mcp': { add: saysOfItself({ name: 'knows ' + TOKEN }, { extensions: { ['com.example/' + TOKEN]: {} } }) },
    /* Never answers who subscribes. */
    '/deaf-mcp': {
      add: (mcpServer) => {
        mcpServer.registerResource('quiet', 'test://quiet', {}, async (uri) => ({ contents: [{ uri: uri.href, text: 'now' }] }))
        mcpServer.server.registerCapabilities({ resources: { subscribe: true } })
        mcpServer.server.setRequestHandler('resources/subscribe', () => new Promise<never>(() => {}))
      },
    },
  },
  mcpRoute: odd.route,
  /* A site's list of servers at an address of its own. */
  pageRoute: (_req, res, url) => {
    if (url.pathname !== '/site-servers.json') return false
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify([serverAt('/told-mcp', { timeouts: { total: 90000 } })]))
    return true
  },
})

const PAGE = `window.$c = {
  fold: () => document.querySelector('.mcpi-conn'),
  limits: () => $c.fold().querySelector('.mcpi-fold'),
  line: () => $c.fold().querySelector('summary').textContent,
  open: (withLimits = true) => { $c.fold().open = true; if (withLimits) $c.limits().open = true; return true },
  facts: () => Object.fromEntries([...document.querySelectorAll('.mcpi-facts > div')].map((row) => [...row.children].map((part) => part.textContent))),
  /* A field of the form, by the words beside it. */
  field: (words) => [...document.querySelectorAll('.mcpi-limits label')].find((label) => label.textContent === words).control,
  type: (words, value) => { $t.set($c.field(words), value); return true },
  save: () => { document.querySelector('.mcpi-limits').requestSubmit(); return true },
  press: (words) => { $t.button(words, document.querySelector('.mcpi-main')).click(); return true },
  wrong: () => [...document.querySelectorAll('.mcpi-limits .mcpi-field-err')].filter((line) => !line.hidden).map((line) => line.textContent),
  seen: (part) => part.getClientRects().length > 0,
  notice: () => { const box = document.querySelector('.mcpi-dbg-notice:not([hidden])'); return box && {
    title: box.querySelector('b').textContent, detail: box.querySelector('p > span').textContent,
    buttons: [...box.querySelectorAll('button')].map((button) => button.textContent) } },
  state: () => document.querySelector('.mcpi-status').dataset.state,
  spins: () => [document.querySelector('.mcpi-conn-row .mcpi-btn'), document.querySelector('.mcpi-limits-end [type=submit]')]
    .map((button) => button.textContent + ' ' + button.getAttribute('aria-busy')),
  box: (selector) => { const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect(); return { x, y, width, height } },
  inView: (selector) => { const box = document.querySelector(selector)?.getBoundingClientRect(); return !!box && box.height > 0 && box.top > -2 && box.bottom < innerHeight + 2 },
}; true`
const run = (js: string) => browser.run(js)
const until = (js: string) => browser.until(js, 20000)
const isConnected = `$c.state() === 'connected'`
const isFailed = `$c.state() === 'failed' && $c.notice()`

const serverAt = (path: string, more: Record<string, unknown> = {}) => ({ key: 'one', name: 'One', url: mcp.base + path, ...more })
/* The module with one pinned server, connected. */
const connect = async (path: string, more: Record<string, unknown> = {}, options: Record<string, unknown> = {}) => {
  await mount({ lang: 'en', servers: [serverAt(path, more)], ...options })
  await run(PAGE)
}
/* The same, with no wait: for one that does not connect. Returns the state right after the press, and whether the fold is seen then. */
const press = async (path: string, more: Record<string, unknown> = {}, options: Record<string, unknown> = {}) => {
  await browser.go(origin + '/lib.html')
  await run(HELPERS + ';' + PAGE)
  const all = { registry: null, syncUrl: false, openFirst: false, lang: 'en', servers: [serverAt(path, more)], ...options }
  await run(`document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/mcp-inspector.css' }))
    window.inst = MCPI.mount(document.querySelector('#x'), ${JSON.stringify(all)}); true`)
  return run(`document.querySelector('.mcpi-server').click(); [$c.state(), $c.seen($c.fold())]`)
}
const cleanStorage = async () => {
  await browser.go(origin + '/lib.html')
  await run(`localStorage.clear(); sessionStorage.clear(); true`)
}
/* Saves the form, and waits until the server is connected with it. */
const save = async (from = odd.seen.length) => {
  await run(`window.before = $c.facts(); $c.save()`)
  await until(isConnected)
  return odd.seen.slice(from)
}
const width = (px: number, height = 900) => browser.send('Emulation.setDeviceMetricsOverride', { width: px, height, deviceScaleFactor: 1, mobile: false })
const withTouch = async (steps: () => Promise<void>) => {
  await browser.send('Emulation.setTouchEmulationEnabled', { enabled: true })
  try {
    await steps()
  } finally {
    await browser.send('Emulation.setTouchEmulationEnabled', { enabled: false })
  }
}
const sentTo = (path: string, from: number) => odd.seen.slice(from).filter((request) => request.path === path && request.method !== 'OPTIONS')
/* The event stream is asked for once the page is connected, so the request comes a moment after. */
const streamAsked = async (path: string, from: number) => {
  const end = Date.now() + 10000
  while (!sentTo(path, from).some(({ method }) => method === 'GET')) {
    assert.ok(Date.now() < end, 'the event stream is asked for')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

const KEYS = {
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
}
const key = async (name: keyof typeof KEYS) => {
  const { text, ...others } = KEYS[name] as { text?: string }
  await browser.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...others, text })
  await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', ...others })
}

test('browser: the facts of a connection, folded in the line about the server', { skip, timeout: 240000 }, async (suite) => {
  suite.beforeEach(plainBrowser)
  suite.beforeEach(cleanStorage)

  await suite.test('the line reads as it did, and unfolds what is known of a 2025 connection (en, ko)', async () => {
    const said = {
      en: {
        line: 'mcpi-test 0.0.1 | protocol 2025-11-25 (earlier way) | logging, tools, completions, prompts, resources',
        name: 'Connection details: ',
        facts: ['Server', 'Protocol', 'Session ID', 'Connected', 'Server can', 'This page can', 'List changes'],
        calm: /2025-11-25 \(earlier way\)Connected the earlier way/,
        when: /^\d.*, in \d+ ms$/,
        limits: 'Time limits',
      },
      ko: {
        line: 'mcpi-test 0.0.1 | protocol 2025-11-25 (이전 방식) | logging, tools, completions, prompts, resources',
        name: '연결 정보: ',
        facts: ['서버', '프로토콜', 'Session ID', '연결', '서버 기능', '이 페이지 기능', '목록 변경 알림'],
        calm: /2025-11-25 \(이전 방식\)이전 방식으로 연결/,
        when: /^.*\d, \d+ ms 걸림$/,
        limits: '시간 제한',
      },
    }
    for (const lang of ['en', 'ko'] as const) {
      const words = said[lang]
      await connect('/told-mcp', {}, { lang })
      const sorted = (line: string) => line.split(' | ').map((part) => part.split(', ').sort().join(', '))
      assert.deepEqual(sorted(await run(`$c.line()`)), sorted(words.line))
      assert.equal(await run(`$c.fold().open`), false)
      assert.equal(await run(`$c.fold().querySelector('summary').getAttribute('aria-label') === ${JSON.stringify(words.name)} + $c.line()`), true)
      const { nodes } = (await browser.send('Accessibility.getFullAXTree')) as { nodes: { name?: { value: string }; description?: { value: string } }[] }
      const heard = nodes.filter((node) => node.name?.value.startsWith(words.name)).map(({ description }) => description?.value || '')
      assert.deepEqual(heard, [''], 'a screen reader reads the line once')
      await run(`$c.open(false)`)
      const facts = await run(`$c.facts()`)
      assert.deepEqual(Object.keys(facts), words.facts)
      const [server, protocol, session, when, serverCan, pageCan] = Object.values(facts) as string[]
      assert.equal(server, 'mcpi-test 0.0.1')
      assert.match(protocol, words.calm)
      assert.equal(session, '•••')
      assert.match(when, words.when)
      assert.match(serverCan, /tools/)
      assert.equal(pageCan, 'elicitation, sampling')
      assert.equal(await run(`$c.limits().querySelector('summary').textContent + $c.limits().open`), words.limits + 'false')
      assert.equal(await run(`document.querySelectorAll('.mcpi-main > .mcpi-proto-note:not([hidden])').length`), 0, 'the calm note is in the fold')
    }
  })

  await suite.test('the eye stays where it is while it is held, with the ID beside it, and is as quiet as the words around it', async () => {
    const eye = '.mcpi-hold-eye'
    for (const px of [360, 760]) {
      await width(px)
      await connect('/told-mcp')
      await run(`$c.open(false); document.querySelector('${eye}').scrollIntoView({ block: 'center' }); true`)
      const [rest, color, mute] = await run(
        `[$c.box('${eye}'), getComputedStyle(document.querySelector('${eye}')).color, getComputedStyle(document.querySelector('.mcpi-facts dt')).color]`,
      )
      assert.equal(color, mute)
      const mouse = (type: string) =>
        browser.send('Input.dispatchMouseEvent', { type, x: rest.x + rest.width / 2, y: rest.y + rest.height / 2, button: 'left', buttons: 1, clickCount: 1 })
      await mouse('mousePressed')
      const [held, value, fits] = await run(
        `[$c.box('${eye}'), $c.box('${eye} + code'), document.querySelector('${eye} + code').getBoundingClientRect().right <= $c.fold().getBoundingClientRect().right]`,
      )
      const id: string = await run(`$c.facts()['Session ID']`)
      await mouse('mouseReleased')
      assert.match(id, /^[0-9a-f-]{30,}$/)
      assert.deepEqual(held, rest, px + ' px')
      assert.ok(value.x >= held.x + held.width, 'nothing of it is under the finger')
      assert.equal(fits, true)
    }
  })

  await suite.test('the session ID is on the page only while the eye is held, and nowhere in the JSON', async () => {
    await connect('/told-mcp')
    await run(`$c.open(false); document.querySelector('.mcpi-hold-eye').scrollIntoView({ block: 'center' }); true`)
    const middle = await run(
      `(() => { const box = document.querySelector('.mcpi-hold-eye').getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 } })()`,
    )
    const mouse = (type: string) =>
      browser.send('Input.dispatchMouseEvent', { type, ...middle, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 })
    const session = `$c.facts()['Session ID']`
    assert.equal(await run(session), '•••')
    await mouse('mousePressed')
    const id: string = await run(session)
    await mouse('mouseReleased')
    assert.match(id, /^[0-9a-f-]{30,}$/)
    assert.equal(await run(session), '•••')
    await run(`document.querySelector('.mcpi-conn-row .mcpi-json').click(); true`)
    assert.equal(await run(`document.querySelector('.mcpi-conn').outerHTML.includes(${JSON.stringify(id)})`), false)
    assert.ok(
      sentTo('/told-mcp', 0).some(({ headers }) => headers['mcp-session-id'] === id),
      'it was the one of the connection',
    )
  })

  await suite.test('JSON has what both sides said of themselves, with a copy button and no value of a header', async () => {
    await connect('/token-said-mcp', { headers: { 'x-test-key': TOKEN } })
    await run(`$c.open(false); document.querySelector('.mcpi-conn-row .mcpi-json').click(); true`)
    const [text, copied] = await run(`[document.querySelector('.mcpi-conn pre').textContent, document.querySelector('.mcpi-conn .mcpi-copy').dataset.copy]`)
    assert.equal(copied, text)
    assert.doesNotMatch(text, /sesame/)
    const told = JSON.parse(text)
    assert.deepEqual(Object.keys(told), ['serverInfo', 'capabilities', 'clientCapabilities'])
    assert.deepEqual(told.serverInfo, { name: 'knows [REDACTED]', version: '0.0.1' })
    assert.deepEqual(Object.keys(told.clientCapabilities), ['elicitation', 'sampling'])
    assert.deepEqual(told.capabilities.extensions, { 'com.example/[REDACTED]': {} }, 'a name has it too')
    const heights = `['.mcpi-conn-row .mcpi-btn', '.mcpi-conn-row .mcpi-json', '.mcpi-conn .mcpi-copy'].map((part) => $c.box(part)).map(({ height }) => height)`
    assert.deepEqual(await run(heights), [42, 42, 40], 'as tall as the buttons beside it, and the copy button as every icon')
    await run(`document.querySelector('.mcpi-conn-row .mcpi-json').click(); true`)
    assert.equal(await run(`$c.seen(document.querySelector('.mcpi-conn pre'))`), false)
  })

  await suite.test('a 2026-07-28 server has no session, names its versions, and its last notice is told', async () => {
    await connect('/modern-mcp')
    await run(`$c.open(false)`)
    const facts = await run(`$c.facts()`)
    assert.equal('Session ID' in facts, false)
    assert.equal(facts['Revisions it named'], '2026-07-28')
    assert.equal(facts.Protocol, '2026-07-28 (current)')
    await until(`/^opened .*, no notice yet$/.test($c.facts()['List changes'])`)
    await run(`$t.pick('add_tool'); $t.run(); true`)
    await until(`/^opened .*, last notice .*\\d/.test($c.facts()['List changes'])`)
    await run(`document.querySelector('.mcpi-conn-row .mcpi-json').click(); true`)
    assert.deepEqual(JSON.parse(await run(`document.querySelector('.mcpi-conn pre').textContent`)).supportedVersions, ['2026-07-28'])
  })

  await suite.test('what an older revision lacks is said beside the fold, not in it', async () => {
    await connect('/rev-2025-03-26-mcp')
    assert.equal(await run(`$c.fold().open`), false)
    const note = `document.querySelector('.mcpi-conn + .mcpi-proto-note')`
    assert.match(await run(`${note}.textContent`), /an older one/)
    assert.equal(await run(`$c.seen(${note})`), true)
    assert.equal(await run(`document.querySelectorAll('.mcpi-facts .mcpi-proto-note').length`), 0)
  })

  await suite.test('a name that looks like HTML, or is very long, is text, and stays in the box', async () => {
    await connect('/markup-mcp')
    for (const px of [360, 1200]) {
      await width(px)
      await run(`$c.open()`)
      assert.equal(await run(`document.querySelectorAll('.mcpi-conn img, .mcpi-conn b').length`), 0)
      assert.equal(await run(`'hit' in window`), false)
      assert.ok((await run(`$c.facts().Server.length`)) < 300)
      assert.ok((await run(`$c.facts().Server`)).startsWith(MARKUP))
      assert.equal(await run(`document.documentElement.scrollWidth <= innerWidth`), true, px + ' px')
    }
  })

  await suite.test('with nothing known of the server, the line is Time limits, there while it connects only when one is set', async () => {
    for (const [lang, words, changed] of [
      ['en', 'Time limits', 'changed 1'],
      ['ko', '시간 제한', '1개 바꿈'],
    ]) {
      await cleanStorage()
      const site = { timeouts: { connect: 700 } }
      assert.deepEqual(await press('/silent-mcp', site, { lang }), ['connecting', false], 'nothing jumps while it connects for the first time')
      await until(isFailed)
      assert.equal(await run(`$c.line()`), words, 'what the site gave is the usual here')
      assert.equal(await run(`$c.seen($c.fold())`), true)
      /* No facts and no second fold: the form is what the line unfolds. */
      await run(`$c.fold().querySelector('summary').click(); true`)
      const shown = `[...document.querySelectorAll('.mcpi-conn-body > *')].filter($c.seen).map((part) => part.className)`
      assert.deepEqual(await run(shown), ['mcpi-fold'])
      assert.equal(await run(`$c.seen($c.limits().querySelector('summary')) || !$c.seen(document.querySelector('.mcpi-limits'))`), false)
      const saved = `$c.save(); [$c.state(), $c.seen(document.querySelector('.mcpi-limits'))]`
      await run(`$t.set(document.querySelector('.mcpi-limits-row input'), '3600'); true`)
      assert.deepEqual(await run(saved), ['connecting', true], 'open, it stays there while it connects')
      assert.equal(await run(`$c.line()`), words + changed)
      /* An hour, set by mistake: the next time too it can be taken back while it runs. */
      assert.deepEqual(await press('/silent-mcp', site, { lang }), ['connecting', true])
      assert.equal(await run(`$c.line()`), words + changed)
      await run(`$c.fold().querySelector('summary').click(); document.querySelector('.mcpi-limits-end [type=button]').click(); true`)
      await until(isFailed)
      assert.equal(await run(`$c.line()`), words)
    }
  })

  await suite.test('connected after that, the form a person is in stays open and the facts come above it', async () => {
    await press('/slow-mcp', { timeouts: { connect: 300 } })
    await until(isFailed)
    await run(`$c.open(); $c.type('Connect', '20'); $c.save()`)
    await until(isConnected)
    assert.deepEqual(await run(`[$c.fold().open, $c.limits().open, Object.keys($c.facts()).length > 0]`), [true, true, true])
    assert.equal(await run(`document.querySelector('.mcpi-facts').getBoundingClientRect().bottom <= $c.box('.mcpi-limits').y`), true)
    /* Another server, opened and connected, starts folded. */
    await cleanStorage()
    await press('/mcp', {}, { servers: [serverAt('/silent-mcp', { timeouts: { connect: 400 } }), { ...serverAt('/mcp'), key: 'two', name: 'Two' }] })
    await until(isFailed)
    await run(`$c.open()`)
    await run(`document.querySelectorAll('.mcpi-server')[1].click(); true`)
    await until(isConnected)
    assert.deepEqual(await run(`[$c.fold().open, $c.limits().open]`), [false, false])
    await run(`document.querySelectorAll('.mcpi-server')[0].click(); true`)
    await until(isFailed)
    assert.equal(await run(`$c.line()`), 'Time limits')
  })

  await suite.test('no uncaught errors in the page', () => assert.deepEqual(browser.errors, []))
})

test('browser: Disconnect', { skip, timeout: 240000 }, async (suite) => {
  suite.beforeEach(plainBrowser)
  suite.beforeEach(cleanStorage)

  await suite.test('ends the connection and leaves the page as it is, and Run connects once and runs once (en, ko)', async () => {
    for (const [lang, end, again, said, status] of [
      ['en', 'Disconnect', 'Reconnect', 'Disconnected. Running a tool connects again.', 'Not connected'],
      ['ko', '연결 끊기', '다시 연결', '연결을 끊었어요. 도구를 실행하면 다시 연결해요.', '연결 안 됨'],
    ]) {
      await connect('/told-mcp', {}, { lang })
      await run(`$c.open(false); $t.pick('echo'); $t.set($t.field('text'), 'kept'); true`)
      const before = await run(`$c.facts()`)
      const from = odd.seen.length
      const button = `document.querySelector('.mcpi-conn-row .mcpi-btn')`
      assert.equal(await run(`${button}.focus(); ${button}.textContent`), end)
      await run(`${button}.click(); true`)
      assert.deepEqual(await run(`[$t.status(), ${button}.textContent, document.activeElement === ${button}]`), [status, again, true])
      assert.equal(await run(`document.querySelector('.mcpi-conn .mcpi-said').textContent`), said)
      const { [Object.keys(before).at(-1)!]: stream, ...others } = await run(`$c.facts()`)
      assert.ok(stream)
      assert.deepEqual(others, Object.fromEntries(Object.entries(before).slice(0, -1)), 'the facts stay')
      assert.equal(await run(`$t.count('Tools')`), 6)
      assert.equal(await run(`$t.field('text').value`), 'kept')
      await until(`true`)
      const ended = Date.now() + 10000
      while (!sentTo('/told-mcp', from).length && Date.now() < ended) await new Promise((resolve) => setTimeout(resolve, 20))
      assert.deepEqual(
        sentTo('/told-mcp', from).map(({ method }) => method),
        ['DELETE'],
        'the session is given back',
      )
      assert.equal(await run(`document.querySelector('.mcpi-card-share').disabled`), false, 'it answered, so it can still be shared')

      const next = odd.seen.length
      await run(`$t.run(); true`)
      await until(`$t.out() === 'kept'`)
      assert.equal(await run(`$c.state()`), 'connected')
      assert.equal(await run(`${button}.textContent + (document.querySelector('.mcpi-conn .mcpi-said') ? ' said' : '')`), end)
      const calls = sentTo('/told-mcp', next).filter(({ headers }) => headers['mcp-session-id'])
      assert.equal(new Set(calls.map(({ headers }) => headers['mcp-session-id'])).size, 1)
      assert.equal(await run(`$t.out()`), 'kept')
    }
  })

  await suite.test('the button that ended it connects it again', async () => {
    await connect('/both-mcp')
    await run(`$c.open(false); $c.press('Disconnect')`)
    assert.equal(await run(`$c.state()`), 'idle')
    await run(`document.querySelector('.mcpi-conn-row .mcpi-btn').click(); true`)
    await until(isConnected)
    assert.equal(await run(`document.querySelector('.mcpi-conn-row .mcpi-btn').textContent`), 'Disconnect')
    assert.equal(await run(`$c.fold().open`), true)
  })

  await suite.test('a subscription and a question that waits end with it', async () => {
    await connect('/rich-mcp')
    await run(`$t.tab('Resources').click(); $t.pick('clock'); true`)
    await run(`document.querySelector('.mcpi-pane .mcpi-btn').click(); true`)
    await until(`document.querySelector('.mcpi-pane .mcpi-btn').textContent === 'Unsubscribe'`)
    await run(`$c.open(false); $c.press('Disconnect')`)
    assert.equal(await run(`document.querySelector('.mcpi-pane .mcpi-btn').textContent`), 'Subscribe')

    await connect('/mcp')
    await run(`$t.pick('ask_name'); $t.run(); true`)
    await until(`document.querySelector('.mcpi-asks [data-field="name"]')`)
    await run(`$c.open(false); $c.press('Disconnect')`)
    await until(`!document.querySelector('.mcpi-asks [data-field="name"]')`)
    await until(`$t.out() === 'Cancelled'`)
    assert.equal(await run(`$c.state()`), 'idle')
    assert.equal(await run(`document.querySelector('.mcpi-pane .mcpi-run').disabled`), false)
  })

  await suite.test('a call and a subscription under way are cancelled, and have not failed, when it is connected again (en, ko)', async () => {
    for (const [lang, again, cancelled] of [
      ['en', `$c.open(); $c.save()`, 'Cancelled'],
      ['ko', `document.querySelector('.mcpi-top-actions button:last-child').click(); true`, '취소했어요.'],
    ]) {
      await connect('/deaf-mcp', {}, { lang })
      await run(`$t.pick('slow'); $t.set($t.field('steps'), '60'); $t.run(); true`)
      await run(again)
      await until(`$t.out().trim() === ${JSON.stringify(cancelled)}`)
      await until(isConnected)
      assert.deepEqual(await run(`[$c.notice() || '', document.querySelectorAll('.mcpi-pane .mcpi-res button').length]`), ['', 0])
      await run(`$t.tab('Resources').click(); $t.pick('quiet'); true`)
      await run(`document.querySelector('.mcpi-pane .mcpi-btn').click(); true`)
      await run(again)
      await until(`$t.out().trim() === ${JSON.stringify(cancelled)}`)
      await until(isConnected)
    }
  })

  await suite.test('brought back with the Back button, by a browser that keeps the page: connected anew, and what a person ended stays ended', async () => {
    /* A page kept so has none of its requests and streams any more. Chrome keeps none here, so it is only told that it is back. */
    const back = (persisted: boolean) => run(`dispatchEvent(new PageTransitionEvent('pageshow', { persisted: ${persisted} })); $c.state()`)
    const cards = () => run(`[...document.querySelectorAll('.mcpi-server')].map((card) => card.dataset.state)`)
    const servers = [serverAt('/told-mcp'), { ...serverAt('/mcp'), key: 'two', name: 'Two' }]
    await connect('/told-mcp', {}, { servers })
    const from = odd.seen.length
    assert.equal(await back(false), 'connected', 'shown for the first time')
    assert.equal(await back(true), 'connecting')
    await until(isConnected)
    await streamAsked('/told-mcp', from)
    assert.equal(await run(`$t.count('Tools')`), 6)

    /* Another server that was connected is not, until it is opened. A question that waited for an answer is gone. */
    await run(`document.querySelectorAll('.mcpi-server')[1].click(); true`)
    await until(isConnected)
    await run(`$t.pick('ask_name'); $t.run(); true`)
    await until(`document.querySelector('.mcpi-asks [data-field="name"]')`)
    assert.deepEqual(await cards(), ['connected', 'connected'])
    await back(true)
    assert.deepEqual(await cards(), ['idle', 'connecting'])
    await until(isConnected)
    assert.deepEqual(await run(`[!!document.querySelector('.mcpi-asks [data-field="name"]'), $t.out()]`), [false, 'Cancelled'])
    await run(`document.querySelectorAll('.mcpi-server')[0].click(); true`)
    await until(isConnected)

    await run(`$c.open(false); $c.press('Disconnect')`)
    assert.equal(await back(true), 'idle')
    /* Taken down, the page asks for nothing. */
    await run(`document.querySelector('.mcpi-conn-row .mcpi-btn').click(); true`)
    await until(isConnected)
    const last = odd.seen.length
    await run(`inst.destroy(); dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); true`)
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.deepEqual(sentTo('/told-mcp', last), [])
  })

  await suite.test('while it is connected again the button says Reconnect and spins, and so does the one that saves', async () => {
    await connect('/slow-mcp')
    await run(`$c.open(); true`)
    assert.deepEqual(await run(`$c.spins()`), ['Disconnect false', 'Save & reconnect false'])
    assert.deepEqual(await run(`$c.save(); $c.spins()`), ['Reconnect true', 'Save & reconnect true'])
    await until(isConnected)
    assert.deepEqual(await run(`$c.spins()`), ['Disconnect false', 'Save & reconnect false'])
    await run(`$c.press('Disconnect')`)
    assert.deepEqual(await run(`$c.spins()`), ['Reconnect false', 'Save & reconnect false'])
  })

  await suite.test('the notice of a link does not go back to connecting', async () => {
    await browser.go(origin + '/demo.html?lang=en&u=' + mcp.base + '/both-mcp')
    await run(HELPERS + ';' + PAGE)
    await until(`document.querySelector('.mcpi-arrival.is-ok')`)
    await run(`$c.open(false); $c.press('Disconnect')`)
    assert.equal(await run(`$c.seen(document.querySelector('.mcpi-arrival'))`), false)
  })

  await suite.test('no uncaught errors in the page', () => assert.deepEqual(browser.errors, []))
})

const stored = () => run(`JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)])`)
const changedCount = () => run(`document.querySelector('.mcpi-info-changed')?.textContent || ''`)

test('browser: the time limits of a server', { skip, timeout: 300000 }, async (suite) => {
  suite.beforeEach(plainBrowser)
  suite.beforeEach(cleanStorage)
  const times = `['Connect', 'No answer', 'In total'].map((name) => $c.field(name).value)`

  await suite.test('a person who touches none of it is connected as before, and pressing save changes and keeps nothing', async () => {
    for (const [path, streams] of [
      ['/told-mcp', true],
      ['/told-modern-mcp', false],
    ] as [string, boolean][]) {
      let from = odd.seen.length
      await connect(path)
      assert.equal(await changedCount(), '')
      await run(`$c.open()`)
      assert.deepEqual(await run(times), ['', '', ''], 'nothing is filled in')
      assert.deepEqual(
        await run(`[...document.querySelectorAll('.mcpi-limits-row input')].map((input) => input.placeholder)`),
        ['60', '60', 'none'],
        'an empty limit shows what it is',
      )
      assert.equal(await run(`$t.button('Back to defaults').hidden`), true)
      for (const round of ['connected', 'saved']) {
        if (round === 'saved') {
          from = odd.seen.length
          await save(from)
        }
        if (streams) await streamAsked(path, from)
        const sent = sentTo(path, from).filter(({ method }) => method !== 'DELETE')
        assert.equal(sent[0].headers['mcp-method'], 'server/discover')
        assert.equal(
          sent.some(({ method }) => method === 'GET'),
          streams,
          path + ' ' + round,
        )
      }
      assert.equal(await changedCount(), '')
      assert.doesNotMatch(await stored(), /timeouts/)
    }
  })

  await suite.test('what is saved holds, is there after a reload, is in no link, and goes with Back to defaults', async () => {
    await connect('/told-mcp')
    await run(`$c.open(); $c.type('Connect', '20'); $c.type('No answer', '1.5')`)
    await save()
    assert.equal(await changedCount(), 'time limits changed: 2')
    assert.deepEqual(await run(`[$c.fold().open, $c.limits().open]`), [true, true])
    assert.deepEqual(await run(times), ['20', '1.5', ''])

    const link: string = await run(`$t.share('link')`)
    assert.doesNotMatch(decodeURIComponent(link), /timeouts|20000|1500/)
    await run(`$t.unshare()`)
    const [[, kept]] = JSON.parse(await run(`localStorage.getItem('mcpi:timeouts')`))
    assert.deepEqual(kept, { connect: 20000, request: 1500 })

    await connect('/told-mcp')
    assert.equal(await changedCount(), 'time limits changed: 2')
    await run(`$c.open(); $t.button('Back to defaults').focus(); $t.button('Back to defaults').click(); true`)
    await until(isConnected)
    assert.equal(await run(`document.activeElement === document.querySelector('.mcpi-limits-end [type=submit]')`), true, 'the pressed button is gone')
    assert.equal(await changedCount(), '')
    assert.deepEqual(await run(times), ['', '', ''])
    assert.doesNotMatch(await stored(), /timeouts/)
  })

  await suite.test('the limits a site gave are the usual ones: not counted, and what Back to defaults goes back to', async () => {
    const timeouts = { total: 90000 }
    await connect('/told-mcp', { timeouts })
    assert.equal(await changedCount(), '')
    await run(`$c.open()`)
    assert.deepEqual(await run(`[$c.field('In total').value, $c.field('In total').placeholder]`), ['', '90'])
    await run(`$c.type('In total', '0')`)
    await save()
    assert.equal(await changedCount(), 'time limits changed: 1')
    await connect('/told-mcp', { timeouts })
    assert.equal(await changedCount(), 'time limits changed: 1')
    assert.equal(await run(`$c.field('In total').value`), '0', 'no limit, where the site has one')
    await run(`$c.open(); $t.button('Back to defaults').click(); true`)
    await until(isConnected)
    assert.deepEqual(await run(`[$c.field('In total').value, $c.field('In total').placeholder]`), ['', '90'])
    assert.doesNotMatch(await stored(), /timeouts/)
  })

  await suite.test('Back to defaults puts every field back, what was typed and not saved too', async () => {
    await connect('/told-mcp')
    await run(`$c.open(); $c.type('In total', '30')`)
    await save()
    await run(`$c.type('Connect', '7'); $c.type('No answer', 'x'); $t.button('Back to defaults').click(); true`)
    await until(isConnected)
    assert.deepEqual(await run(times), ['', '', ''])
    assert.deepEqual(await run(`$c.wrong()`), [])
    assert.doesNotMatch(await stored(), /timeouts/)
  })

  await suite.test('saved, a time is written as it is kept, and next to nothing is not the 0 that is no limit', async () => {
    await connect('/told-mcp')
    await run(`$c.open(); $c.type('Connect', ' 060 '); $c.type('No answer', '090'); $c.type('In total', '1.50')`)
    await save()
    assert.deepEqual(await run(times), ['', '90', '1.5'], 'the usual limit is an empty field')
    assert.equal(await changedCount(), 'time limits changed: 2')
    /* Nothing is read from the server in that time, so there is no connection to wait for. */
    const [[, kept]] = JSON.parse(await run(`$c.type('No answer', '0.0004'); $c.type('In total', '0'); $c.save(); localStorage.getItem('mcpi:timeouts')`))
    assert.deepEqual(kept, { request: 1 })
  })

  await suite.test('another server under the same key gets none of what was set for the first', async () => {
    await connect('/told-mcp')
    await run(`$c.open(); $c.type('Connect', '20')`)
    await save()
    await connect('/told-modern-mcp')
    assert.equal(await changedCount(), '')
    await connect('/told-mcp')
    assert.equal(await changedCount(), 'time limits changed: 1', 'the first one still has it')
  })

  await suite.test('the servers a site has at an address of their own (servers: "…json") get what was set for them too', async () => {
    const options = { servers: '/site-servers.json', registry: null, syncUrl: false, lang: 'en' }
    const openPage = async () => {
      await browser.go(origin + '/lib.html')
      await run(HELPERS + ';' + PAGE)
      await run(`window.inst = MCPI.mount(document.querySelector('#x'), ${JSON.stringify(options)}); true`)
      await until(`document.querySelector('.mcpi-status') && ${isConnected}`)
    }
    const total = () => run(`[$c.field('In total').value, $c.field('In total').placeholder]`)
    await openPage()
    assert.deepEqual([await changedCount(), await total()], ['', ['', '90']], 'what the site gave is the usual')
    await run(`$c.open(); $c.type('In total', '30')`)
    await save()
    await openPage()
    assert.deepEqual([await changedCount(), await total()], ['time limits changed: 1', ['30', '90']])
    await run(`$c.open(); $t.button('Back to defaults').click(); true`)
    await until(isConnected)
    assert.deepEqual([await changedCount(), await total()], ['', ['', '90']])
  })

  await suite.test('each server has its own, and the form is that of the open one', async () => {
    const servers = [serverAt('/told-mcp'), { ...serverAt('/told-modern-mcp'), key: 'two', name: 'Two' }]
    await connect('', {}, { servers })
    const go = async (which: number) => {
      await run(`document.querySelectorAll('.mcpi-server')[${which}].click(); true`)
      await until(isConnected)
    }
    await run(`$c.open(); $c.type('In total', '30')`)
    await save()
    await run(`$c.type('Connect', '7')`)
    await go(1)
    assert.equal(await changedCount(), '')
    assert.deepEqual(await run(`[$c.fold().open, ...${times}]`), [false, '', '', ''])
    await go(0)
    assert.equal(await changedCount(), 'time limits changed: 1')
    assert.deepEqual(await run(times), ['', '', '30'], 'what was typed and not saved is not kept')
  })

  await suite.test('a server a link opened keeps its own, and neither save button drops what is typed by the other', async () => {
    const page = origin + '/?u=' + encodeURIComponent(mcp.base + '/told-mcp')
    const openPage = async () => {
      await browser.go(page)
      await run(HELPERS + ';' + PAGE)
      await until(isConnected)
    }
    const teamSent = (from: number) => new Set(sentTo('/told-mcp', from).flatMap(({ method, headers }) => (method === 'POST' ? [headers['x-team']] : [])))
    await openPage()
    const name = `document.querySelector('.mcpi-token input:not([type=checkbox])')`
    const value = `document.querySelectorAll('.mcpi-token input:not([type=checkbox])')[1]`
    await run(`$c.open(); $c.type('In total', '30')
      document.querySelector('.mcpi-auth, .mcpi-token').closest('details')?.setAttribute('open', ''); $t.set(${name}, 'X-Team'); $t.set(${value}, 'blue'); true`)
    let from = odd.seen.length
    await run(`document.querySelector('.mcpi-token').requestSubmit(); true`)
    await until(isConnected)
    assert.deepEqual([await changedCount(), ...teamSent(from)], ['time limits changed: 1', 'blue'], 'saved by the button of the headers')

    await run(`$t.set(${value}, 'red'); $c.type('Connect', '20'); true`)
    from = odd.seen.length
    await save(from)
    assert.deepEqual([await changedCount(), ...teamSent(from)], ['time limits changed: 2', 'red'], 'saved by the button of the limits')
    assert.doesNotMatch(await run(`JSON.stringify(localStorage)`), /"red"/)

    await openPage()
    assert.equal(await changedCount(), 'time limits changed: 2')
    assert.doesNotMatch(await run('location.href'), /timeouts|20000|30000/)
  })

  await suite.test('a server a person adds keeps its own, and removed it takes them along', async () => {
    const url = mcp.base + '/told-modern-mcp'
    const add = async () => {
      await run(HELPERS + ';' + PAGE)
      await run(
        `$t.set(document.querySelector('.mcpi-add input[type=url]'), ${JSON.stringify(url)}); document.querySelector('.mcpi-add input[type=url]').form.requestSubmit(); true`,
      )
      await until(isConnected)
    }
    await browser.go(origin + '/')
    await add()
    await run(`$c.open(); $c.type('In total', '30')`)
    await save()
    await browser.go(origin + '/')
    await run(HELPERS + ';' + PAGE)
    const card = `[...document.querySelectorAll('.mcpi-server')].find((card) => card.closest('.mcpi-card-wrap').querySelector('.mcpi-remove'))`
    await run(`${card}.click(); true`)
    await until(isConnected)
    assert.equal(await changedCount(), 'time limits changed: 1')
    await run(`${card}.closest('.mcpi-card-wrap').querySelector('.mcpi-remove').click(); true`)
    await until(`!${card}`)
    assert.doesNotMatch(await stored(), /timeouts/)
    await add()
    assert.equal(await changedCount(), '')
  })

  await suite.test('what cannot be used is said at its field, and nothing is saved or sent (en, ko)', async () => {
    /* The name of a field and the reason by their keys in strings.js. */
    const cases = [
      ['limitConnect', '0', 'limitNeeded'],
      ['limitQuiet', 'soon', 'limitBad'],
      ['limitTotal', '-1', 'limitBad'],
      ['limitTotal', '86401', 'limitBad'],
    ]
    for (const lang of ['en', 'ko'] as const) {
      await connect('/told-mcp', {}, { lang })
      for (const [field, value, reason] of cases) {
        const ui = STRINGS[lang] as Record<string, string>
        const [at, words] = [`$c.field(${JSON.stringify(ui[field])})`, ui[reason]]
        const from = odd.seen.length
        await run(`$c.open(); $c.type(${JSON.stringify(ui[field])}, ${JSON.stringify(value)}); $c.fold().open = false; $c.save()`)
        assert.deepEqual(await run(`$c.wrong()`), [words])
        assert.deepEqual(
          await run(`[$c.fold().open, document.activeElement === ${at}, ${at}.getAttribute('aria-invalid'),
            ${at}.getAttribute('aria-describedby').split(' ').map((id) => document.getElementById(id).textContent).includes(${JSON.stringify(words)})]`),
          [true, true, 'true', true],
        )
        assert.equal(await run(`$c.state()`), 'connected')
        assert.deepEqual(sentTo('/told-mcp', from), [], 'the connection there is goes on')
        assert.doesNotMatch(await stored(), /timeouts/)
        await run(`$c.type(${JSON.stringify(ui[field])}, '')`)
        assert.deepEqual(await run(`$c.wrong()`), [], 'typing in it takes the mark away')
      }
    }
  })

  await suite.test('with several wrong the first has the focus, and the button of the headers saves nothing either', async () => {
    await browser.go(origin + '/?u=' + encodeURIComponent(mcp.base + '/told-mcp'))
    await run(HELPERS + ';' + PAGE)
    await until(isConnected)
    const from = odd.seen.length
    await run(`$c.open(); $c.type('No answer', 'x'); $c.type('In total', 'y'); $c.fold().open = false
      document.querySelector('.mcpi-token').requestSubmit(); true`)
    assert.equal(await run(`$c.fold().open && document.activeElement === $c.field('No answer')`), true)
    const bad = 'No answer, In total: Enter seconds, up to 86400 (one day).'
    assert.deepEqual(await run(`$c.wrong()`), [bad], 'the times share one place')
    assert.equal(await run(`document.querySelectorAll('.mcpi-limits [aria-invalid=true]').length`), 2)
    await run(`$c.type('Connect', '0'); document.querySelector('.mcpi-token').requestSubmit(); true`)
    const needed = 'Connect: Connecting always has a limit. Enter more than 0.'
    assert.deepEqual(await run(`$c.wrong()`), [needed + '\n' + bad], 'each reason with the names it is for')
    /* A page in front, as a person has it: without that nothing in it looks focused. */
    await browser.send('Emulation.setFocusEmulationEnabled', { enabled: true })
    try {
      const outlines = await run(`['Connect', 'No answer'].map((name) => getComputedStyle($c.field(name)).outlineWidth)`)
      assert.deepEqual(outlines, ['2px', '1px'], 'which of them has the focus is seen')
    } finally {
      await browser.send('Emulation.setFocusEmulationEnabled', { enabled: false })
    }
    assert.deepEqual(sentTo('/told-mcp', from), [])
  })

  await suite.test('by keyboard alone: into the folds, through the fields, and saved with Enter', async () => {
    await connect('/told-mcp')
    await run(`$c.fold().querySelector('summary').focus(); true`)
    await key('Enter')
    assert.equal(await run(`$c.fold().open`), true)
    const reached: string[] = []
    for (let tabs = 0; tabs < 12 && reached.at(-1) !== 'Save & reconnect'; tabs++) {
      await key('Tab')
      reached.push(
        await run(`(() => { const at = document.activeElement
          if (at.textContent === 'Time limits' && !at.parentElement.open) at.click()
          return at.getAttribute('aria-label') || (at.labels && at.labels[0]?.textContent) || at.textContent })()`),
      )
    }
    assert.deepEqual(
      reached.map((name) => name.split('. ')[0]),
      ['Session ID', 'Disconnect', 'JSON', 'Time limits', 'Connect', 'No answer', 'In total', 'Save & reconnect'],
    )
    const from = odd.seen.length
    await run(`$c.field('In total').focus(); true`)
    await browser.send('Input.insertText', { text: '30' })
    await key('Enter')
    await until(isConnected)
    assert.ok(sentTo('/told-mcp', from).length)
    assert.equal(await run(`document.activeElement.textContent`), 'Save & reconnect')
    assert.equal(await changedCount(), 'time limits changed: 1')
  })

  await suite.test('it fits a phone, a narrow box in a wide window, and a wide one, and a finger has room', async () => {
    const fits = `(() => {
      const box = document.querySelector('.mcpi-conn').getBoundingClientRect()
      const out = [...document.querySelectorAll('.mcpi-conn *')].filter((part) => $c.seen(part) && part.getBoundingClientRect().right > box.right + 1)
      return out.map((part) => part.tagName + '.' + part.className).concat(document.documentElement.scrollWidth > innerWidth ? ['the page'] : [])
    })()`
    const limitTops = `new Set([...document.querySelectorAll('.mcpi-limits-row input')].map((input) => Math.round(input.getBoundingClientRect().top))).size`
    for (const lang of ['en', 'ko'])
      for (const [px, box] of [
        [360, 0],
        [1200, 480],
        [1200, 0],
      ]) {
        await width(px)
        await connect('/told-mcp', {}, { lang })
        if (box) await run(`document.querySelector('#x').style.width = '${box}px'; true`)
        await run(`$c.open(); document.querySelector('.mcpi-conn-row .mcpi-json').click(); true`)
        assert.deepEqual(await run(fits), [], lang + ' ' + px + ' ' + box)
        assert.equal(await run(limitTops), 1, 'the three times stand in a row')
      }
    await width(360)
    await withTouch(async () => {
      const small = await run(`[...document.querySelectorAll('.mcpi-conn button, .mcpi-conn summary, .mcpi-limits input')]
        .filter((part) => $c.seen(part) && part.getBoundingClientRect().height < 44).map((part) => part.className + ' ' + part.textContent + ' ' + part.getBoundingClientRect().height)`)
      assert.deepEqual(small, [])
      /* Room for a finger, and no more: a line of words is 44 pixels, not 72. */
      for (const px of [360, 1200]) {
        await width(px)
        await connect('/told-mcp')
        assert.equal((await run(`$c.box('.mcpi-conn > summary')`)).height, 44, px + ' px')
      }
    })
  })

  await suite.test('the count of changed limits stays in one piece on a narrow line', async () => {
    await width(360)
    for (const [lang, words] of [
      ['en', 'time limits changed: 1'],
      ['ko', '바꾼 시간 제한 1개'],
    ]) {
      await connect('/told-mcp', {}, { lang })
      await run(`$c.open(); $t.set(document.querySelector('.mcpi-limits-row input'), '7'); $c.save()`)
      await until(isConnected)
      assert.equal(await changedCount(), words)
      assert.equal(await run(`document.querySelector('.mcpi-info-changed').getClientRects().length`), 1, lang)
      assert.equal(await run(`document.documentElement.scrollWidth <= innerWidth`), true)
      await cleanStorage()
    }
  })

  await suite.test('on a phone, saved at the end of the form: it spins there, and a failure is brought into view for who is still there', async () => {
    const saveButton = '.mcpi-limits-end [type=submit]'
    const notice = '.mcpi-dbg-notice:not([hidden])'
    await width(360, 740)
    for (const leaves of [false, true]) {
      await cleanStorage()
      await connect('/slow-mcp')
      await run(`$c.open(); $c.type('Connect', '0.3'); document.querySelector('${saveButton}').scrollIntoView({ block: 'center' }); true`)
      await run(`document.querySelector('${saveButton}').click(); true`)
      /* All asked at once: on a slow computer the limit of 0.3 s is over before a second question. */
      const [from, ...saving] = await run(`${leaves ? 'document.activeElement.blur(); ' : ''}[scrollY, $c.state(), $c.inView('${saveButton}'), $c.spins()[1]]`)
      assert.deepEqual(saving, ['connecting', true, 'Save & reconnect true'])
      await until(isFailed)
      assert.deepEqual(await run(`[$c.inView('${notice}'), scrollY < ${from}]`), leaves ? [false, false] : [true, true])
      assert.equal(await run(`$c.fold().open`), true)
    }
  })

  await suite.test('where the browser refuses storage the limits hold until the page is left', async () => {
    await browser.go(origin + '/lib.html')
    await run(HELPERS + ';' + PAGE)
    await run(`for (const name of ['localStorage', 'sessionStorage', 'indexedDB'])
        Object.defineProperty(window, name, { configurable: true, get() { throw new DOMException('The operation is insecure.', 'SecurityError') } })
      window.inst = MCPI.mount(document.querySelector('#x'), ${JSON.stringify({ lang: 'en', registry: null, syncUrl: false, servers: [serverAt('/told-mcp')] })}); document.querySelector('.mcpi-server').click(); true`)
    await until(isConnected)
    await run(`$c.open(); $c.type('In total', '30')`)
    await save()
    assert.equal(await changedCount(), 'time limits changed: 1')
    assert.equal(await run(`$c.field('In total').value`), '30')
  })

  await suite.test('the page taken down while it connects again, or while a call runs, leaves nothing and says nothing', async () => {
    await connect('/slow-mcp')
    await run(`$c.open(); $c.save(); inst.destroy(); true`)
    assert.equal(await run(`document.querySelector('#x').childElementCount`), 0)
    await connect('/mcp')
    await run(`$t.pick('slow'); $t.set($t.field('steps'), '10'); $t.run(); $c.open(); $c.press('Disconnect'); inst.destroy(); true`)
    assert.equal(await run(`document.querySelector('#x').childElementCount`), 0)
    await run(`new Promise((resolve) => setTimeout(resolve, 1200))`)
  })

  await suite.test('the demo page has it too, in Korean', async () => {
    await browser.go(origin + '/demo.html?lang=ko&u=' + mcp.base + '/told-mcp')
    await run(HELPERS + ';' + PAGE)
    await until(isConnected)
    await run(`$c.open(); $c.type('전체', '30')`)
    await save()
    assert.equal(await changedCount(), '바꾼 시간 제한 1개')
  })

  await suite.test('no uncaught errors in the page', () => assert.deepEqual(browser.errors, []))
})

test('browser: what a time limit ends says so, with a button that goes there', { skip, timeout: 300000 }, async (suite) => {
  suite.beforeEach(plainBrowser)
  suite.beforeEach(cleanStorage)
  const outButton = `document.querySelector('.mcpi-pane .mcpi-res > .mcpi-btn')`

  /* The limits here hold for the lists read while connecting too: long enough for a busy computer. */
  await suite.test('a call past a limit has Change the limit in its answer, at that limit, and another failure has not (en, ko)', async () => {
    for (const [lang, words] of [
      ['en', 'Change the limit'],
      ['ko', '시간 제한 바꾸기'],
    ] as const) {
      await cleanStorage()
      await connect('/mcp', { timeouts: { total: 1500 } }, { lang })
      await run(`$t.pick('slow'); $t.set($t.field('steps'), '60'); $t.run(); true`)
      await until(outButton)
      assert.equal(await run(`${outButton}.textContent`), words)
      assert.equal(await run(`$c.state()`), 'connected', 'the connection is still there')
      await run(`${outButton}.click(); true`)
      const at = await run(`[$c.fold().open, $c.limits().open, document.activeElement.labels[0].textContent]`)
      assert.deepEqual(at, [true, true, STRINGS[lang].limitTotal])
      await run(`$t.set(document.activeElement, '9'); $c.save()`)
      await until(isConnected)
      await run(`$t.run(); true`)
      await until(`$t.out().trim() === 'done'`)
      assert.equal(await run(`!!${outButton}`), false)
    }
    /* A subscription is a request with a limit too. */
    await cleanStorage()
    await connect('/deaf-mcp', { timeouts: { request: 1500 } })
    await run(`$t.tab('Resources').click(); $t.pick('quiet'); true`)
    await run(`document.querySelector('.mcpi-pane .mcpi-btn').click(); true`)
    await until(outButton)
    assert.match(await run(`$t.out()`), /1\.5 seconds/)
    await run(`${outButton}.click(); true`)
    assert.equal(await run(`$c.fold().open && document.activeElement === $c.field('No answer')`), true)

    await connect('/throws-mcp')
    await run(`$t.tab('Resources').click(); $t.pick('broken'); $t.run(); true`)
    await until(`$t.out().includes('no such luck')`)
    assert.equal(await run(`!!${outButton}`), false)
  })

  await suite.test('news of progress restarts the clock', async () => {
    await connect('/mcp', { timeouts: { request: 1500 } })
    await run(`$t.pick('slow'); $t.set($t.field('steps'), '60'); $t.run(); true`)
    await until(`$t.out()`)
    assert.equal(await run(`$t.out().trim()`), 'done', 'over two seconds of work, with news all along')
  })

  for (const [name, path, timeouts, en, ko] of [
    ['the connect limit ran out', '/silent-mcp', { connect: 400 }, /not ready within 0\.4 seconds/, /0\.4초 안에 연결되지 않아서/],
    ['the limit ran out after initialize was answered', '/mute-mcp', { connect: 400 }, /not ready within 0\.4 seconds/, /0\.4초 안에 연결되지 않아서/],
    ['the server fails, whatever its limits are', '/all-500-mcp', { total: 30000 }, /500/, /500/],
  ] as [string, string, object, RegExp, RegExp][])
    await suite.test('connecting failed: ' + name + ' (en, ko)', async () => {
      for (const [lang, detail, words] of [
        ['en', en, 'Change the limit'],
        ['ko', ko, '시간 제한 바꾸기'],
      ] as [string, RegExp, string][]) {
        await press(path, { timeouts }, { lang })
        await until(isFailed)
        const notice = await run(`$c.notice()`)
        assert.match(notice.title + notice.detail, detail)
        assert.deepEqual(notice.buttons.slice(1), 'connect' in timeouts ? [words] : [])
      }
    })

  await suite.test('Change the limit goes to the connect limit', async () => {
    await press('/silent-mcp', { timeouts: { connect: 400 } })
    await until(isFailed)
    await run(`$t.button('Change the limit').click(); true`)
    assert.equal(await run(`$c.fold().open && document.activeElement === $c.field('Connect')`), true)
  })

  await suite.test('no uncaught errors in the page', () => assert.deepEqual(browser.errors, []))
})

/*
 * Adding a server to an AI app without trying it here (src/add-only.js): a link with &add opens the Add to AI popup and asks the
 * server nothing, the failure notice of a server the browser was kept from leads to the same popup, and that popup can pass such a
 * link on. That nothing was asked is read from what the test MCP server received (mcp.asked): every request to it, preflights too.
 * What the browser steps use is in test/support/browser-harness.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Route } from './support/mcp-server.ts'
import { HELPERS, NETWORK_HOST, PUBLIC_HOST, browser, mcp, origin, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'

/* A server that is there and answers, with none of the headers a browser needs to let a page read it. */
const blocked: Route = (req, res, url) => {
  if (url.pathname !== '/blocked-mcp') return false
  for (const header of res.getHeaderNames()) res.removeHeader(header)
  res.writeHead(500, { 'content-type': 'text/plain' })
  res.end('Internal Server Error')
  return true
}

/* A registry entry whose publisher wrote markup for a title, with an icon on the server's own host. */
const HOSTILE_TITLE = '<img src=x onerror="window.ran = 1"><b>Bold</b>' + ' long'.repeat(60)
const hostileEntry = () => ({
  server: {
    name: 'io.test/hostile',
    title: HOSTILE_TITLE,
    description: '<script>window.ran = 2</script>',
    icons: [{ src: mcp.base + '/icon.png' }],
    websiteUrl: mcp.base + '/site',
    remotes: [{ type: 'streamable-http', url: mcp.base + '/hostile-mcp' }],
  },
})

/*
 * A page that mounts by itself as a site's would, so a reload or going back mounts it again: it pins one server, which it opens on a
 * visit with no link, and looks servers up in the test registry. It keeps the links pressed and the windows opened by script.
 */
const page = () => `<!doctype html><html lang="en"><meta charset="utf-8"><title>add only</title><link rel="stylesheet" href="/mcp-inspector.css">
<style>body { margin: 16px }</style><div id="mcpi"></div>
<script>
  window.clicked = []
  addEventListener('click', (event) => { const link = event.composedPath()[0].closest?.('a[href]'); if (link) clicked.push(link.href) }, true)
  window.opened = []
  window.openTab = window.open.bind(window)
  window.open = (...args) => { opened.push(args); return null }
  const asked = new URLSearchParams(location.search)
  window.MCP_INSPECTOR = Object.assign({ lang: asked.get('lang') || 'en', registry: '/registry/v0/servers', featured: false,
    servers: [{ key: 'local', name: 'Local test server', url: ${JSON.stringify(mcp.base + '/mcp')} }] }, JSON.parse(asked.get('options') || '{}'))
</script><script src="/mcp-inspector.js"></script>`

useBrowser({
  mcpRoute: blocked,
  pageRoute: (req, res, url) => {
    const answer = (type: string, body: string) => {
      res.writeHead(200, { 'content-type': type })
      res.end(body)
      return true
    }
    if (url.pathname === '/add-only.html') return answer('text/html; charset=utf-8', page())
    /* The featured list of a site, which comes late. */
    if (url.pathname === '/late.json') {
      setTimeout(() => answer('application/json', '{"servers":[]}'), 700)
      return true
    }
    if (url.pathname === '/registry/v0/servers/' + encodeURIComponent('io.test/hostile') + '/versions/latest')
      return answer('application/json', JSON.stringify(hostileEntry()))
    return false
  },
})

const popup = `document.querySelector('dialog.mcpi-addto[open]')`
const note = `document.querySelector('.mcpi > .mcpi-hold')`
const quiet = (ms = 250) => browser.run(`new Promise((done) => setTimeout(() => done(true), ${ms}))`)
/* What the page did by itself: links pressed by script, windows opened, and whether a server is open. */
const did = `({ clicked, opened, open: !!document.querySelector('.mcpi-server[aria-pressed=true]'), cards: document.querySelectorAll('.mcpi-server').length })`
const QUIET = { clicked: [], opened: [], open: false, cards: 1 }
const kept = `JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)])`

test('browser: a link that only adds (&add)', { skip, timeout: 300000 }, async (suite) => {
  suite.beforeEach(plainBrowser)
  const at = (query: string, base = origin) => base + '/add-only.html' + query
  /* Opens the page at this query and waits for the popup: what the server was asked since is returned by asked(). */
  const visit = async (query: string, base = origin) => {
    const before = mcp.asked.length
    await browser.go(at(query, base))
    await browser.run(HELPERS)
    await browser.until(popup, 8000)
    return () => mcp.asked.slice(before)
  }

  await suite.test(
    'the page is one that connects by itself: with no link it opens its first server, and a connect link connects before it hands on',
    async () => {
      const before = mcp.asked.length
      await browser.go(at(''))
      await browser.run(HELPERS)
      await browser.until(`$t.status() === 'Connected'`)
      assert.ok(mcp.asked.slice(before).includes('/mcp'), 'the server was asked')
      const quietServer = mcp.asked.length
      await browser.go(at('?u=' + mcp.base + '/quiet-mcp&to=ai'))
      await browser.run(HELPERS)
      await browser.until(popup, 8000)
      assert.ok(mcp.asked.slice(quietServer).includes('/quiet-mcp'), 'without &add the link connects first')
      assert.deepEqual(await browser.run(`[!!${popup}.querySelector('.mcpi-addto-ok'), !!${popup}.querySelector('#mcpi-addto-untried')]`), [true, false])
      /* And for a server the page lists it presses the app's install link by itself: what the steps below look for is seen when it happens. */
      await browser.go(at('?s=local&to=cursor'))
      await browser.until(`${popup} && clicked.length === 1`, 8000)
      assert.match((await browser.run(`clicked[0]`)) as string, /^cursor:/)
      await browser.run(`localStorage.clear(); sessionStorage.clear(); true`)
    },
  )

  await suite.test('with each of the other keys, the server is asked nothing, no app is opened and no card is added', async () => {
    const servers = [
      { form: '?u=' + mcp.base + '/quiet-mcp', name: new URL(mcp.base).host, address: mcp.base + '/quiet-mcp', listed: false },
      { form: '?r=io.test/local', name: 'Registry test server', address: mcp.base + '/from-registry', listed: false },
      { form: '?s=local', name: 'Local test server', address: mcp.base + '/mcp', listed: true },
    ]
    const clients = ['', '&to=ai', '&to=cursor', '&to=nope', '&to=../x']
    const tools = ['', '&tool=echo&a.text=hi']
    const signIns = ['', '&h=X-Key', '&oauth', '&oauth&cid=client-1&scope=read&secret']
    /* Every app with every server, and every sign-in with a tool and without one. */
    for (const [turn, server] of servers.entries())
      for (const [nth, client] of clients.entries()) {
        const signIn = server.listed ? '' : signIns[(turn + nth) % signIns.length]
        const query = server.form + signIn + client + tools[nth % tools.length] + '&add'
        const asked = await visit(query)
        const seen =
          (await browser.run(`({ untried: ${popup}.querySelector('#mcpi-addto-untried')?.textContent, unlisted: !!${popup}.querySelector('#mcpi-addto-unlisted'),
          verified: !!${popup}.querySelector('.mcpi-addto-ok'), address: ${popup}.querySelector('.mcpi-addto-address code').textContent,
          picked: ${popup}.querySelector('.mcpi-addto-tile.is-on').dataset.client, described: ${popup}.getAttribute('aria-describedby'),
          note: ${note}.textContent, role: ${note}.getAttribute('role'), search: location.search })`)) as Record<string, unknown>
        assert.deepEqual(
          seen,
          {
            untried: `Not tried here: this page did not connect to ${server.name}. Look at its address first.`,
            unlisted: !server.listed,
            verified: false,
            address: server.address,
            picked: client === '&to=cursor' ? 'cursor' : seen.picked,
            described: server.listed ? 'mcpi-addto-untried' : 'mcpi-addto-untried mcpi-addto-unlisted',
            note: `${server.address} was not connected here. Try it here`,
            role: 'alert',
            search: query,
          },
          query,
        )
        await quiet(150)
        assert.deepEqual(await browser.run(did), QUIET, query)
        assert.deepEqual(asked(), [], query + ': nothing was asked of the server')
        /* Nothing of the server or of the link is kept: only the popup's own note of the app it last showed, as whenever it opens. */
        assert.deepEqual(JSON.parse((await browser.run(kept)) as string), [[['mcpi:add-to-ai:last', seen.picked]], []], query + ': nothing is kept')
      }
  })

  await suite.test('what the link says of the sign-in is in the setups: the header to fill, or that it signs in with OAuth', async () => {
    const said = `[${popup}.querySelector('.mcpi-addto-detail').textContent, [...${popup}.querySelectorAll('.mcpi-addto-detail pre, .mcpi-addto-detail code, .mcpi-addto-detail textarea')].map((part) => part.value || part.textContent).join(' ')].join(' ')`
    for (const form of ['?u=' + mcp.base + '/quiet-mcp', '?r=io.test/local']) {
      const seen = []
      for (const more of ['&h=X-Api-Key', '&h=X-Api-Key&add', '&oauth', '&oauth&add', '&add']) {
        await visit(form + '&to=claude-code' + more)
        const words = (await browser.run(said)) as string
        seen.push([/--header "?X-Api-Key: /.test(words), /OAuth/.test(words)])
        await browser.run(`localStorage.clear(); sessionStorage.clear(); true`)
      }
      assert.deepEqual(
        seen,
        [
          [true, false],
          [true, false],
          [false, true],
          [false, true],
          [false, false],
        ],
        form,
      )
    }
  })

  await suite.test("Try it here pressed while the site's list is still on its way: the popup does not come up over the open server", async () => {
    await browser.go(at('?u=' + mcp.base + '/quiet-mcp&to=ai&add&options=' + encodeURIComponent('{"featured":"/late.json"}')))
    await browser.run(HELPERS)
    await browser.until(note)
    await browser.run(`${note}.querySelector('button').click(); true`)
    await browser.until(`$t.status() === 'Connected'`, 8000)
    await quiet(1200)
    assert.equal(await browser.run(`document.querySelector('dialog')`), null)
    await browser.run(`localStorage.clear(); sessionStorage.clear(); true`)
  })

  await suite.test('a reload, going back and a second tab ask nothing either, and closing the popup leaves the notice as the only way on', async () => {
    const query = '?u=' + mcp.base + '/quiet-mcp&h=X-Key&to=cursor&tool=echo&a.text=hi&add'
    const asked = await visit(query)
    /* Reloaded. */
    await browser.go(at(query))
    await browser.until(popup, 8000)
    /* Left, and come back to by the Back button. */
    await browser.go(origin + '/lib.html')
    await browser.run(`setTimeout(() => history.back()); true`)
    await browser.until(`location.pathname === '/add-only.html' && ${popup}`, 8000)
    assert.equal(await browser.run(`location.search`), query)
    /* A second tab of the same browser, which has what this one keeps. */
    await browser.send('Runtime.evaluate', { expression: `window.second = openTab(location.href); true`, userGesture: true })
    await browser.until(`window.second && second.document.querySelector('dialog.mcpi-addto[open]')`, 8000)
    await quiet()
    assert.deepEqual(await browser.run(`[second.clicked, second.opened, second.document.querySelectorAll('.mcpi-server').length]`), [[], [], 1])
    await browser.run(`second.close(); true`)
    /* The popup closed by its X, by Escape or by a press beside it: the notice stays, and nothing else happens however long one waits. */
    await browser.run(HELPERS)
    await browser.run(`${popup}.querySelector('.mcpi-addto-close').click(); true`)
    await browser.until(`!document.querySelector('dialog')`)
    await quiet(600)
    assert.deepEqual(await browser.run(did), QUIET)
    assert.equal(await browser.run(`location.search`), query, 'the address stays as it came, so the next reload only adds too')
    assert.equal(await browser.run(`${note}.textContent`), `${mcp.base}/quiet-mcp was not connected here. Try it here`)
    assert.deepEqual(asked(), [], 'nothing was asked of the server in all of that')
    /* The only way on: the press. It adds the server and connects, as a card does, and the keys of the link mean what they mean. */
    await browser.run(`${note}.querySelector('button').click(); true`)
    await browser.until(`$t.status() === 'Connected'`, 8000)
    assert.ok(asked().includes('/quiet-mcp'), 'now it is asked')
    await quiet(300)
    assert.deepEqual(await browser.run(`[!!${note}, document.querySelectorAll('.mcpi-server').length, !!document.querySelector('dialog'), clicked.length]`), [
      false,
      2,
      false,
      0,
    ])
    assert.equal(
      await browser.run(`location.search`),
      '?u=' + mcp.base + '/quiet-mcp&h=X-Key',
      'the address is a link that connects, with the header it names and no hand-on',
    )
    assert.equal(
      await browser.run(`[...document.querySelectorAll('.mcpi-auth input')].some((field) => field.value === 'X-Key')`),
      true,
      'the header the link names has its field',
    )
    assert.equal(await browser.run(`${kept}.includes('handoff')`), false, 'the app the link named is not kept to be handed on to later')
    await browser.run(`localStorage.clear(); sessionStorage.clear(); true`)
  })

  await suite.test('Try it here opens the tool the link names with its values, and never the popup again', async () => {
    const asked = await visit('?u=' + mcp.base + '/mcp?tried&to=cursor&tool=echo&a.text=hi&add')
    await browser.run(`${popup}.close(); true`)
    await browser.until(`!document.querySelector('dialog')`)
    assert.deepEqual(asked(), [])
    await browser.run(`${note}.querySelector('button').click(); true`)
    await browser.until(`$t.status() === 'Connected' && $t.field('text')?.value === 'hi'`, 8000)
    await quiet(400)
    assert.deepEqual(
      await browser.run(`[!!document.querySelector('dialog'), clicked.length, opened.length, $t.out()]`),
      [false, 0, 0, ''],
      'nothing ran, and no app was opened',
    )
    assert.match(await browser.run(`document.querySelector('.mcpi-arrival').textContent`), /Connection confirmed/)
    await browser.run(`localStorage.clear(); sessionStorage.clear(); true`)
  })

  await suite.test('with &oauth the sign-in waits for a press of its own after Try it here: the page leaves for no sign-in by itself', async () => {
    const asked = await visit('?u=' + mcp.base + '/oauth-mcp?add-only&oauth&to=ai&add')
    assert.deepEqual(asked(), [])
    await browser.run(`${popup}.close(); true`)
    await browser.until(`!document.querySelector('dialog')`)
    await browser.run(`${note}.querySelector('button').click(); true`)
    await browser.until(`document.querySelector('.mcpi-status')?.dataset.state === 'auth'`, 8000)
    await quiet(300)
    assert.equal(await browser.run(`location.pathname`), '/add-only.html', 'still here')
    assert.ok(!asked().some((path) => path.endsWith('/authorize')), 'the authorization page was not opened')
    await browser.run(`localStorage.clear(); sessionStorage.clear(); true`)
  })

  await suite.test('a private address from a link on a public page is asked nothing, and Try it here is the press that connects it', async () => {
    const publicPage = 'http://' + PUBLIC_HOST + ':' + new URL(origin).port
    const target = 'http://' + NETWORK_HOST + ':' + new URL(mcp.base).port + '/network-mcp'
    const asked = await visit('?u=' + target + '&to=cursor&add', publicPage)
    assert.deepEqual(
      await browser.run(`[${popup}.querySelector('#mcpi-addto-untried').textContent, !!${popup}.querySelector('#mcpi-addto-unlisted'), ${note}.textContent]`),
      [
        `Not tried here: this page did not connect to ${NETWORK_HOST}:${new URL(mcp.base).port}. Look at its address first.`,
        true,
        `${target} was not connected here. Try it here`,
      ],
    )
    await quiet()
    assert.deepEqual(await browser.run(did), QUIET)
    assert.deepEqual(asked(), [])
    await browser.run(`${popup}.close(); true`)
    await browser.until(`!document.querySelector('dialog')`)
    await browser.run(`${note}.querySelector('button').click(); true`)
    await browser.until(`$t.status() === 'Connected'`, 8000)
    assert.ok(asked().includes('/network-mcp'))
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-hold').length`), 0, 'no second press is asked for')
    await browser.run(`localStorage.clear(); sessionStorage.clear(); true`)
  })

  await suite.test('however &add is written it only adds, and an address that cannot be used is a visit like one with no link', async () => {
    for (const query of [
      '?u=' + mcp.base + '/quiet-mcp&to=cursor&add=0',
      '?u=' + mcp.base + '/quiet-mcp&add=',
      '?add&u=' + mcp.base + '/quiet-mcp&to=ai&add=no',
    ]) {
      const asked = await visit(query)
      await quiet(150)
      assert.deepEqual(await browser.run(did), QUIET, query)
      assert.deepEqual(asked(), [], query)
    }
    for (const query of ['?u=javascript:window.ran=1&to=ai&add', '?u=ftp://files.example/mcp&to=cursor&add', '?add', '?to=cursor&add']) {
      await browser.go(at(query))
      await browser.run(HELPERS)
      await browser.until(`$t.status() === 'Connected'`, 8000)
      assert.deepEqual(await browser.run(`[!!document.querySelector('dialog'), !!${note}, window.ran, clicked.length]`), [false, false, null, 0], query)
      await browser.run(`localStorage.clear(); sessionStorage.clear(); true`)
    }
  })

  await suite.test('a card the person opens meanwhile opens as any card does, and the notice stays as the way to the server of the link', async () => {
    const asked = await visit('?u=' + mcp.base + '/quiet-mcp&to=ai&add')
    await browser.run(`${popup}.close(); true`)
    await browser.until(`!document.querySelector('dialog')`)
    await browser.run(`document.querySelector('.mcpi-server').click(); true`)
    await browser.until(`$t.status() === 'Connected'`, 8000)
    assert.deepEqual(
      asked(),
      asked().filter((path) => path === '/mcp'),
      'only the server of the card was asked',
    )
    assert.equal(await browser.run(`${note}.textContent`), `${mcp.base}/quiet-mcp was not connected here. Try it here`)
    await browser.run(`${note}.querySelector('button').click(); true`)
    await browser.until(`document.querySelector('.mcpi-server[aria-pressed=true]')?.dataset.key.endsWith('/quiet-mcp')`, 8000)
    await browser.until(`${JSON.stringify(mcp.base)} && !${note}`)
    assert.ok(asked().includes('/quiet-mcp'))
    await browser.run(`localStorage.clear(); sessionStorage.clear(); true`)
  })

  await suite.test('a retired registry entry, one that is not there and a server the page does not pin open no popup and say why', async () => {
    for (const [query, words] of [
      ['?r=io.test/retired&to=ai&add', /marked deprecated/],
      ['?r=io.test/nothing&to=cursor&add', /was not found in the MCP Registry/],
    ] as const) {
      await browser.go(at(query))
      await browser.until(`document.querySelector('.mcpi > .mcpi-notice')`, 8000)
      await quiet()
      assert.match(await browser.run(`document.querySelector('.mcpi > .mcpi-notice').textContent`), words)
      assert.deepEqual(await browser.run(`[!!document.querySelector('dialog'), !!${note}, clicked.length]`), [false, false, 0], query)
    }
    await browser.go(at('?s=gone&to=ai&add'))
    await browser.until(`document.querySelector('.mcpi-status')?.dataset.state === 'connected'`, 8000)
    assert.deepEqual(await browser.run(`[!!document.querySelector('dialog'), !!${note}]`), [false, false], 'a visit like one with no link')
    await browser.run(`localStorage.clear(); sessionStorage.clear(); true`)
  })

  await suite.test(
    "a registry title written as markup is shown as text, its icon is not fetched from the server's host, and nothing is past the side at a phone width",
    async () => {
      await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 1, mobile: false })
      const asked = await visit('?r=io.test/hostile&to=cursor&add&lang=ko')
      await quiet()
      assert.deepEqual(asked(), [], 'neither the server nor its icon')
      const untried = (await browser.run(`${popup}.querySelector('#mcpi-addto-untried').textContent`)) as string
      assert.equal(untried, `${HOSTILE_TITLE}: 이 페이지에서 연결해 보지 않은 서버예요. 주소를 먼저 확인해 주세요.`)
      assert.deepEqual(
        await browser.run(
          `[window.ran, ${popup}.querySelectorAll('img[src="x"], script, h2 *, #mcpi-addto-untried *').length, document.documentElement.scrollWidth > innerWidth]`,
        ),
        [null, 0, false],
      )
      assert.equal(
        await browser.run(`${popup}.querySelector('#mcpi-addto-unlisted').textContent`),
        '링크로 받은 서버예요. 이 사이트가 올려 둔 서버가 아니에요. 아는 서버일 때만 추가하세요.',
      )
      await browser.run(`${popup}.close(); true`)
      await browser.until(`!document.querySelector('dialog')`)
      const notice = (await browser.run(`(() => { const box = ${note}.getBoundingClientRect(), button = ${note}.querySelector('button')
      return { text: ${note}.textContent, icon: !!button.querySelector('svg'), height: button.getBoundingClientRect().height, inside: box.left >= 0 && box.right <= innerWidth,
        sideways: document.documentElement.scrollWidth > innerWidth } })()`)) as Record<string, unknown>
      assert.deepEqual(notice, {
        text: `여기서는 연결하지 않은 서버예요: ${mcp.base}/hostile-mcp 여기서 써 보기`,
        icon: true,
        height: 36,
        inside: true,
        sideways: false,
      })
      /* By the keyboard: the button is reached and pressed like any other. */
      await browser.run(`${note}.querySelector('button').focus(); true`)
      await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' })
      await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
      await browser.until(`document.querySelector('.mcpi-server[aria-pressed=true]')`, 8000)
      assert.equal(await browser.run(`[window.ran, document.querySelectorAll('.mcpi img[src="x"], .mcpi-name b').length].join()`), ',0')
      /* All it asks is asked by then: what comes later would be counted as the next step's. */
      await browser.until(`document.querySelector('.mcpi-status')?.dataset.state !== 'connecting'`, 8000)
      await quiet(400)
      await browser.run(`localStorage.clear(); sessionStorage.clear(); true`)
    },
  )

  await suite.test('where storage is refused the link still only adds, and a page taken down while the registry answers opens nothing', async () => {
    await browser.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `for (const storeName of ['localStorage', 'sessionStorage', 'indexedDB']) Object.defineProperty(window, storeName, { configurable: true, get() { throw new DOMException('The operation is insecure.', 'SecurityError') } })`,
    })
    const asked = await visit('?u=' + mcp.base + '/quiet-mcp&to=cursor&add')
    await quiet()
    assert.deepEqual(asked(), [])
    assert.deepEqual(await browser.run(`[clicked.length, !!${note}]`), [0, true])
    await plainBrowser()
    /* Taken down with the popup open: the popup goes with it, and nothing is left behind. */
    await browser.go(origin + '/lib.html?u=' + mcp.base + '/quiet-mcp&to=cursor&add')
    await browser.run(`window.inst = MCPI.mount(document.querySelector('#x'), { registry: null }); true`)
    await browser.until(popup, 8000)
    await browser.run(`inst.destroy(); true`)
    await quiet(300)
    assert.deepEqual(await browser.run(`[document.querySelectorAll('dialog').length, document.querySelector('#x').childElementCount]`), [0, 0])
    /* Taken down before the registry has answered. */
    const before = mcp.asked.length
    await browser.go(origin + '/lib.html?r=io.test/local&to=cursor&add')
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { registry: '/registry-slow/v0/servers', featured: false }); inst.destroy(); true`,
    )
    await quiet(900)
    assert.deepEqual(await browser.run(`[document.querySelectorAll('dialog').length, document.querySelector('#x').childElementCount]`), [0, 0])
    assert.deepEqual(mcp.asked.slice(before), [])
  })

  await suite.test('the popup used alone: untried says so in place of the line that the server answered, and opens no app though asked to', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(
      `window.clicked = []; addEventListener('click', (event) => { const link = event.composedPath()[0].closest?.('a[href]'); if (link) clicked.push(link.href) }, true); true`,
    )
    const server = `{ url: 'https://docs.example/mcp', name: 'Docs' }`
    await browser.run(`MCPI.openAddToAi(${server}, { client: 'cursor', autoOpen: true, verified: true }); true`)
    await browser.until(`clicked.length === 1`)
    assert.deepEqual(
      await browser.run(
        `[!!${popup}.querySelector('.mcpi-addto-ok'), !!${popup}.querySelector('#mcpi-addto-untried'), ${popup}.getAttribute('aria-describedby')]`,
      ),
      [true, false, null],
    )
    await browser.run(`${popup}.close(); clicked.length = 0; true`)
    await browser.until(`!document.querySelector('dialog')`)
    for (const [lang, words] of [
      ['en', 'Not tried here: this page did not connect to Docs. Look at its address first.'],
      ['ko', 'Docs: 이 페이지에서 연결해 보지 않은 서버예요. 주소를 먼저 확인해 주세요.'],
    ]) {
      await browser.run(`MCPI.openAddToAi(${server}, { client: 'cursor', autoOpen: true, verified: true, untried: true, lang: '${lang}' }); true`)
      await browser.until(popup)
      await quiet()
      assert.deepEqual(
        await browser.run(`[${popup}.querySelector('#mcpi-addto-untried').textContent, !!${popup}.querySelector('.mcpi-addto-ok'), ${popup}.getAttribute('aria-describedby'), clicked.length,
          getComputedStyle(${popup}.querySelector('#mcpi-addto-untried')).color === getComputedStyle(${popup}.querySelector('h2')).color]`),
        [words, false, 'mcpi-addto-untried', 0, false],
        lang,
      )
      /* The press is still the person's: the app's link is there and works. */
      assert.match((await browser.run(`${popup}.querySelector('a.mcpi-addto-open').href`)) as string, /^cursor:/)
      await browser.run(`${popup}.close(); true`)
      await browser.until(`!document.querySelector('dialog')`)
    }
    /* A wording of the site's own, and one with markup in it: text. */
    await browser.run(`MCPI.openAddToAi(${server}, { untried: true, ui: { addUntried: '<b>{s}</b> was not opened' } }); true`)
    await browser.until(popup)
    assert.deepEqual(
      await browser.run(`[${popup}.querySelector('#mcpi-addto-untried').textContent, ${popup}.querySelectorAll('#mcpi-addto-untried *').length]`),
      ['<b>Docs</b> was not opened', 0],
    )
    await browser.run(`${popup}.close(); true`)
  })

  await suite.test('the demo page does the same', async () => {
    const before = mcp.asked.length
    await browser.go(origin + '/demo.html?u=' + mcp.base + '/quiet-mcp&to=ai&add')
    await browser.until(popup, 8000)
    await quiet()
    assert.equal(await browser.run(`!!${popup}.querySelector('#mcpi-addto-untried') && !!${note}`), true)
    assert.equal(await browser.run(`!!document.querySelector('.mcpi-server[aria-pressed=true]')`), false, 'no server is opened behind the popup')
    assert.deepEqual(mcp.asked.slice(before), [])
    await browser.run(`localStorage.clear(); sessionStorage.clear(); true`)
  })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

test('browser: a server the browser was kept from can still be added, and passed on to be added', { skip, timeout: 240000 }, async (suite) => {
  suite.beforeEach(plainBrowser)
  const failed = async (address: string, query = '') => {
    await browser.go(origin + '/add-only.html?u=' + address + query)
    await browser.run(HELPERS)
    await browser.until(
      `document.querySelector('.mcpi-status')?.dataset.state === 'failed' || document.querySelector('.mcpi-status')?.dataset.state === 'auth'`,
      15000,
    )
  }
  const box = `document.querySelector('.mcpi-alert .mcpi-dbg-notice')`
  const buttons = `[...${box}.querySelectorAll('button')].map((button) => button.textContent)`

  await suite.test(
    'the failure notice of a server that is there but does not allow this page says an AI app may still work, with Add to AI beside Show in Debug',
    async () => {
      await failed(mcp.base + '/blocked-mcp')
      await browser.until(`${buttons}.length === 2`, 8000)
      const seen =
        (await browser.run(`({ words: ${box}.querySelector('p').innerText, more: ${box}.querySelector('.mcpi-dbg-more').textContent, buttons: ${buttons},
      icons: [...${box}.querySelectorAll('button')].every((button) => button.querySelector('svg')), role: ${box}.getAttribute('role') })`)) as Record<
          string,
          unknown
        >
      assert.match(seen.words as string, /is there, but does not allow requests from this page \(CORS\)/)
      assert.deepEqual(
        { ...seen, words: '' },
        { words: '', more: 'An AI app is not a browser, so it may still work there.', buttons: ['Show in Debug', 'Add to AI'], icons: true, role: 'alert' },
      )
      /* The popup it opens says nothing about the server answering here, and tries no app. */
      await browser.run(`[...${box}.querySelectorAll('button')].at(-1).click(); true`)
      await browser.until(`document.querySelector('dialog.mcpi-addto[open]')`)
      assert.deepEqual(
        await browser.run(
          `[!!${'document.querySelector("dialog.mcpi-addto")'}.querySelector('.mcpi-addto-ok, #mcpi-addto-untried, #mcpi-addto-unlisted'), clicked.length, opened.length]`,
        ),
        [false, 0, 0],
      )
      await browser.run(`document.querySelector('dialog.mcpi-addto').close(); localStorage.clear(); sessionStorage.clear(); true`)
    },
  )

  await suite.test(
    'in Korean and at a phone width the two buttons stand under the sentences, one under the other where they do not fit side by side',
    async () => {
      await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 1, mobile: false })
      await failed(mcp.base + '/blocked-mcp', '&lang=ko')
      await browser.until(`${buttons}.length === 2`, 8000)
      const laidOut = `(() => { const [show, add] = [...${box}.querySelectorAll('button')].map((button) => button.getBoundingClientRect())
      const words = ${box}.querySelector('p').getBoundingClientRect(), edge = ${box}.getBoundingClientRect()
      return { underWords: show.top >= words.bottom && add.top >= words.bottom, apart: add.left >= show.right || add.top >= show.bottom, stacked: add.top >= show.bottom,
        heights: [show.height, add.height], inside: show.left >= edge.left && add.left >= edge.left && show.right <= edge.right && add.right <= edge.right,
        sideways: document.documentElement.scrollWidth > innerWidth } })()`
      assert.deepEqual(await browser.run(`[${box}.querySelector('.mcpi-dbg-more').textContent, ${buttons}]`), [
        'AI 앱은 브라우저가 아니라서 거기서는 될 수 있어요.',
        ['디버그에서 보기', 'AI에 추가'],
      ])
      assert.deepEqual(await browser.run(laidOut), { underWords: true, apart: true, stacked: false, heights: [36, 36], inside: true, sideways: false })
      /* In a column too narrow for both: one under the other, each whole. As wide as the two are in this computer's font, with no room for the gap. */
      await browser.run(
        `document.querySelector('.mcpi-alert').style.width = [...${box}.querySelectorAll('button')].reduce((width, button) => width + button.offsetWidth, 0) + 'px'; true`,
      )
      assert.deepEqual(await browser.run(laidOut), { underWords: true, apart: true, stacked: true, heights: [36, 36], inside: true, sideways: false })
      await browser.send('Emulation.setTouchEmulationEnabled', { enabled: true })
      await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'pointer', value: 'coarse' }] })
      assert.deepEqual((await browser.run(laidOut)).heights, [44, 44], 'for a finger')
      await browser.send('Emulation.setEmulatedMedia', { features: [] })
      await browser.send('Emulation.setTouchEmulationEnabled', { enabled: false })
      await browser.run(`localStorage.clear(); sessionStorage.clear(); true`)
    },
  )

  await suite.test('not for a server that does not answer, or one that asks for a sign-in', async () => {
    for (const [why, address, wait] of [
      /* The probe that tells a blocked server from one that is not there has answered by then. */
      ['a closed port', 'http://' + new URL(mcp.base).hostname + ':1/mcp', 700],
      /* The page can read this answer, so no probe starts. */
      ['a sign-in', mcp.base + '/token-mcp', 150],
    ] as const) {
      await failed(address)
      await quiet(wait)
      assert.deepEqual(await browser.run(`${box}.hidden ? [] : ${buttons}`), ['Show in Debug'], why)
      assert.equal(await browser.run(`!!${box}.querySelector('.mcpi-dbg-more:not([hidden])')`), false, why)
      await browser.run(`localStorage.clear(); sessionStorage.clear(); true`)
    }
  })

  await suite.test(
    'Share in that popup gives a link that only adds, as a link, a badge and a QR card, and the inspector link of the server stays off',
    async () => {
      await failed(mcp.base + '/blocked-mcp')
      await browser.until(`${buttons}.length === 2`, 8000)
      const card = `document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap')`
      assert.deepEqual(await browser.run(`[${card}.querySelector('.mcpi-card-share').disabled, ${card}.querySelector('.mcpi-card-share').title]`), [
        true,
        'Sharing turns on once this server connects here',
      ])
      await browser.run(`${card}.querySelector('.mcpi-card-ai').click(); true`)
      await browser.until(`document.querySelector('dialog.mcpi-addto[open]')`)
      const pass = `document.querySelector('dialog.mcpi-addto .mcpi-addto-head .mcpi-addto-pass')`
      assert.deepEqual(await browser.run(`[${pass}.disabled, document.querySelectorAll('dialog.mcpi-addto .mcpi-addto-pass:disabled').length]`), [false, 0])
      await browser.run(`${pass}.click(); true`)
      await browser.until(`document.querySelector('dialog.mcpi-popup[open]')`)
      const host = new URL(mcp.base).host
      const shared =
        (await browser.run(`({ does: document.querySelector('dialog.mcpi-popup .mcpi-share-does').textContent, link: $t.share('link'), badge: $t.share('badge'),
      qr: !!document.querySelector('dialog.mcpi-popup [data-tab=qr]') })`)) as Record<string, string>
      const link = `${origin}/add-only.html?u=${mcp.base}/blocked-mcp&to=ai&add`
      assert.deepEqual(shared, {
        does: 'Whoever opens this link can add the server. This page does not check the server first.',
        link,
        badge: shared.badge,
        qr: true,
      })
      assert.ok(shared.badge.includes(`(${link})`), shared.badge)
      assert.ok(host.length > 0)
      await browser.run(`$t.share('qr'); true`)
      await browser.until(`document.querySelector('dialog.mcpi-popup .mcpi-qr-body')?.checkVisibility()`)
      await browser.run(`$t.unshare()`)
      /* For one AI app: its own id, and &add after it. */
      await browser.run(`document.querySelector('dialog.mcpi-addto .mcpi-addto-tile[data-client=cursor]').click(); true`)
      await browser.until(`document.querySelectorAll('dialog.mcpi-addto .mcpi-addto-pass').length === 2`)
      await browser.run(`[...document.querySelectorAll('dialog.mcpi-addto .mcpi-addto-pass')].at(-1).click(); true`)
      await browser.until(`document.querySelector('dialog.mcpi-popup[open]')`)
      assert.equal(await browser.run(`$t.share('link')`), `${origin}/add-only.html?u=${mcp.base}/blocked-mcp&to=cursor&add`)
      await browser.run(`$t.unshare()`)
      await browser.run(`document.querySelector('dialog.mcpi-addto').close(); true`)

      /* Whoever opens the link gets the popup, and their page asks the server nothing. */
      const before = mcp.asked.length
      await browser.run(`localStorage.clear(); sessionStorage.clear(); true`)
      await browser.go(link)
      await browser.until(popup, 8000)
      await quiet()
      assert.deepEqual(
        await browser.run(
          `[!!${popup}.querySelector('#mcpi-addto-untried'), !!${popup}.querySelector('#mcpi-addto-unlisted'), clicked.length, !!${note}, ${popup}.querySelector('.mcpi-addto-head .mcpi-addto-pass').disabled]`,
        ),
        [true, true, 0, true, true],
        'and what was not tried there is not passed on from there',
      )
      assert.deepEqual(mcp.asked.slice(before), [])
      await browser.run(`localStorage.clear(); sessionStorage.clear(); true`)
    },
  )

  await suite.test('a server that connects is shared as before, and one on this computer is not shared at all', async () => {
    await browser.go(origin + '/add-only.html')
    await browser.run(HELPERS)
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap').querySelector('.mcpi-card-ai').click(); true`)
    await browser.until(`document.querySelector('dialog.mcpi-addto[open]')`)
    await browser.run(`document.querySelector('dialog.mcpi-addto .mcpi-addto-head .mcpi-addto-pass').click(); true`)
    await browser.until(`document.querySelector('dialog.mcpi-popup[open]')`)
    assert.deepEqual(
      await browser.run(
        `[$t.share('link'), /first checks that the server connects/.test(document.querySelector('dialog.mcpi-popup .mcpi-share-does').textContent)]`,
      ),
      [`${origin}/add-only.html?s=local&to=ai`, true],
    )
    await browser.run(`$t.unshare()`)
    await browser.run(`document.querySelector('dialog.mcpi-addto').close(); localStorage.clear(); sessionStorage.clear(); true`)

    await failed('http://localhost:' + new URL(mcp.base).port + '/blocked-mcp')
    await quiet(700)
    assert.deepEqual(await browser.run(`${box}.hidden ? [] : ${buttons}`), ['Show in Debug'], 'an AI app could not reach it either')
    assert.equal(await browser.run(`!!${box}.querySelector('.mcpi-dbg-more:not([hidden])')`), false)
    await browser.run(`document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap').querySelector('.mcpi-card-ai').click(); true`)
    await browser.until(`document.querySelector('dialog.mcpi-addto[open]')`)
    assert.deepEqual(
      await browser.run(
        `(() => { const pass = document.querySelector('dialog.mcpi-addto .mcpi-addto-head .mcpi-addto-pass'); return [pass.disabled, pass.title] })()`,
      ),
      [true, 'A server on localhost opens only on your computer, so it is not shared.'],
    )
    await browser.run(`document.querySelector('dialog.mcpi-addto').close(); localStorage.clear(); sessionStorage.clear(); true`)
  })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

/*
 * The sign-in fold in a real browser (src/sign-in-fold.js, and what src/app.js does with it): one row while the sign-in works, open
 * while the server wants something, and what this tab holds of an OAuth sign-in. The authorization server is the strict one of
 * test/support/oauth-lab.ts, reached through real redirects. What the row says without a page is in test/sign-in-fold.test.ts, and what
 * the store tells in test/oauth.test.ts. The harness is test/support/browser-harness.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod/v4'
import { HELPERS, browser, mcp, origin, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'
import { oauthLab } from './support/oauth-lab.ts'

const lab = oauthLab()
/* /plain-mcp asks for no sign-in, until the test says its sign-in is over: from then on it answers 401. */
const plain = { ended: false }

const pageOf = (options: object) =>
  `<!doctype html><html lang="en"><meta charset="utf-8"><title>sign-in</title><meta name="viewport" content="width=device-width">
<link rel="stylesheet" href="/mcp-inspector.css"><body style="margin: 0"><div id="mcpi"></div>
<script>window.MCP_INSPECTOR = ${JSON.stringify({ registry: false, featured: false, openFirst: false, ...options })}</script><script src="/mcp-inspector.js"></script>`
/* LAB is where the lab is, by 127.0.0.1: the SDK sends a token request over http only to this computer. */
const pages: Record<string, string> = {
  '/en/': pageOf({ lang: 'en' }),
  '/ko/': pageOf({ lang: 'ko' }),
  /* A server the site pinned, which asks for a sign-in all the same. */
  '/pinned/': pageOf({ lang: 'en', openFirst: true, servers: [{ key: 'lab', name: 'Lab', url: 'LAB/lab-mcp' }] }),
  '/pinned-plain/': pageOf({ lang: 'en', openFirst: true, servers: [{ key: 'plain', name: 'Plain', url: 'LAB/plain-mcp' }] }),
  '/pinned-file/': pageOf({ lang: 'en', servers: '/pinned-file.json' }),
  /* A page that keeps its address to itself. */
  '/own-address/': pageOf({ lang: 'en', syncUrl: false, readUrl: false }),
  '/blank/': '<!doctype html><title>blank</title>',
}

useBrowser({
  /* A tool with an input that is a secret by its name. */
  mcpFixtures: {
    '/lab-mcp': {
      add: (mcpServer) =>
        void mcpServer.registerTool(
          'login',
          { description: 'takes a password', inputSchema: z.object({ user: z.string(), password: z.string() }) },
          async ({ user }) => ({
            content: [{ type: 'text', text: 'welcome ' + user }],
          }),
        ),
    },
  },
  mcpRoute: (req, res, url) => {
    if (url.pathname !== '/plain-mcp') return lab.route(req, res, url)
    if (!plain.ended || req.method !== 'POST') return false
    res.writeHead(401, { 'content-type': 'application/json', 'www-authenticate': 'Bearer error="invalid_token"' })
    res.end('{"error":"invalid_token"}')
    return true
  },
  pageRoute: (_req, res, url) => {
    /* A moment late, so that the page is there before its servers are. */
    if (url.pathname === '/pinned-file.json') {
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify([{ key: 'lab', name: 'Lab', url: mcp.loopback + '/lab-mcp' }]))
      }, 300)
      return true
    }
    const html = pages[url.pathname]
    if (!html) return false
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(html.replaceAll('LAB', mcp.loopback))
    return true
  },
})

/* What the steps read of the fold, as $s. */
const PAGE = `window.$s = {
  fold: () => document.querySelector('.mcpi-auth'),
  row: () => [...$s.fold().querySelectorAll(':scope > summary > span')].map((part) => part.textContent),
  facts: () => Object.fromEntries([...$s.fold().querySelectorAll('.mcpi-facts > div')].map((fact) => [...fact.children].map((part) => part.textContent))),
  seen: (part) => !!part && part.getClientRects().length > 0,
  buttons: () => [...$s.fold().querySelectorAll('.mcpi-auth-row button')].filter($s.seen).map((button) => button.textContent),
  press: () => { $s.fold().querySelector(':scope > summary').click(); return $s.fold().open },
  kept: (url) => JSON.parse(sessionStorage.getItem('mcpi:tokens:' + url)),
  out: () => $s.fold().querySelectorAll('.mcpi-auth-row button')[1],
  said: () => [...$s.fold().querySelectorAll('.mcpi-auth-said .mcpi-hint')].map((line) => [line.textContent, line.classList.contains('is-warn')]),
  keys: (part) => [localStorage, sessionStorage].map((store) => Object.keys(store).filter((name) => name.includes(part)).sort()),
  past: () => [...$s.fold().querySelectorAll('*')].filter((part) => $s.seen(part) && part.getBoundingClientRect().right > innerWidth + 1).map((part) => part.className),
  /* The error panel of the open item: its first line, what follows it, and its buttons. */
  panel: () => {
    const answer = document.querySelector('.mcpi-pane .mcpi-res')
    const head = answer && answer.querySelector('.mcpi-err-head')
    if (!head) return null
    const texts = (parts) => [...answer.querySelectorAll(parts)].map((part) => part.textContent)
    return [head.querySelector('b').textContent, head.getAttribute('role'), texts('.mcpi-part-tag'), texts('pre'), texts('.mcpi-hint'), texts('.mcpi-btn')]
  },
  /* The notice under the head. */
  notice: () => {
    const box = document.querySelector('.mcpi-arrival')
    const texts = (parts) => [...box.querySelectorAll(parts)].map((part) => part.textContent)
    return box.hidden ? null : [box.className, box.getAttribute('role'), texts('b'), texts('p'), texts('.mcpi-btn')]
  },
  /* The same, when it is about a sign-in that ended or is not enough. */
  alert: () => ($s.notice() && $s.notice()[1] === 'alert' ? $s.notice() : null),
  /* Nothing that appeared took the focus: it is where the press left it (a button that is busy for a moment gives it to the page). */
  focusKept: () => [document.body, document.querySelector('.mcpi-pane .mcpi-run')].includes(document.activeElement),
  wide: (scope) => [...document.querySelectorAll(scope + ' *')].filter((part) => $s.seen(part) && part.getBoundingClientRect().right > innerWidth + 1).map((part) => part.className),
}; true`
/* Runs before the inspector: the waits that are set and taken back, by the name of what they run. */
const TIMERS = `window.waits = new Map()
  const plainSet = window.setTimeout, plainClear = window.clearTimeout
  window.setTimeout = (run, ms, ...rest) => { const id = plainSet((...given) => { waits.delete(id); run(...given) }, ms, ...rest); waits.set(id, { name: run.name, ms }); return id }
  window.clearTimeout = (id) => { waits.delete(id); plainClear(id) }
  window.rowWaits = () => [...waits.values()].filter((wait) => wait.name === 'showState').map((wait) => wait.ms)`

const run = (js: string) => browser.run(js)
const until = (js: string, ms = 20000) => browser.until(js, ms)
const labUrl = () => mcp.loopback + '/lab-mcp'
const at = async (address: string) => {
  await browser.go(origin + address)
  await run(HELPERS)
  await run(PAGE)
}
const openLab = (path = '/en/', more = '&oauth') => at(path + '?u=' + labUrl() + more)
/* The sign-in button, whatever it says, once it shows. */
const signInButton = `document.querySelector('.mcpi-auth-row button')`
const pressSignIn = async () => {
  await until(`$s.seen(${signInButton})`)
  await run(`${signInButton}.click(); true`)
}
const connected = async () => {
  await until(`!/code=/.test(location.search) && document.querySelector('.mcpi-status')?.dataset.state === 'connected'`)
  await run(HELPERS)
  await run(PAGE)
}
const signIn = async (path = '/en/') => {
  await openLab(path)
  await pressSignIn()
  await connected()
}
/* A sign-in this tab holds from before, with a token the lab takes: the page opens the server signed in, with no round trip. */
const holdSignIn = async (tokens: Record<string, unknown> = {}, path = '/en/') => {
  lab.accessTokens.add('held-access')
  lab.addClient('client-held', [origin + path])
  lab.refreshTokens.set('held-refresh', { client: 'client-held', scope: '' })
  const kept = { access_token: 'held-access', refresh_token: 'held-refresh', token_type: 'Bearer', client_id: 'client-held', ...tokens }
  await browser.go(origin + '/blank/')
  await run(`sessionStorage.setItem('mcpi:tokens:' + ${JSON.stringify(labUrl())}, ${JSON.stringify(JSON.stringify(kept))}); true`)
  await at(path + '?u=' + labUrl())
  await until(`document.querySelector('.mcpi-status')?.dataset.state === 'connected'`)
}
const mouse = (type: 'mousePressed' | 'mouseReleased', point: { x: number; y: number }) =>
  browser.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 })
const width = (px: number) => browser.send('Emulation.setDeviceMetricsOverride', { width: px, height: 900, deviceScaleFactor: 1, mobile: false })

/* Waits for something this side can see, such as a request the lab got: a state of the page may pass between two looks at it. */
const eventually = async (isSo: () => boolean, what: string, ms = 20000) => {
  const end = Date.now() + ms
  while (!isSo()) {
    if (Date.now() > end) throw new Error('Timed out waiting for: ' + what)
    await new Promise((done) => setTimeout(done, 50))
  }
}
/* The requests the MCP server of the lab got that a page sends to ask something: a stream that is let go is none. */
const askedOfLab = () => lab.askedFor('/lab-mcp').filter((request) => request.method === 'POST').length

/* The JSON-RPC requests of one method that the MCP server of the lab got. */
const sentToLab = (method: string) => lab.askedFor('/lab-mcp').filter((request) => request.body.method === method).length
/* Opens a tool, once the server has listed it, and types into its form. */
const openTool = async (name: string, texts: Record<string, string> = {}) => {
  await until(`[...document.querySelectorAll('.mcpi-pick')].some((option) => option.textContent === ${JSON.stringify(name)})`)
  await run(`$t.pick(${JSON.stringify(name)}); true`)
  for (const [field, text] of Object.entries(texts)) await run(`$t.set($t.field(${JSON.stringify(field)}), ${JSON.stringify(text)}); true`)
}
/* Run, pressed as a person does: the button has the focus. */
const pressRun = () => run(`document.querySelector('.mcpi-pane .mcpi-run').focus(); $t.run(); true`)
/* The sign-in is over: no token of any kind is good any more. */
const endSignIn = () => {
  lab.expire()
  lab.refreshTokens.clear()
}

const fresh = async () => {
  await plainBrowser()
  lab.reset()
  plain.ended = false
  await browser.go(origin + '/blank/')
  await run(`localStorage.clear(); sessionStorage.clear(); true`)
}

test('browser: the sign-in of a server, folded into one row', { skip, timeout: 300000 }, async (suite) => {
  suite.beforeEach(fresh)

  await suite.test('asked for a sign-in the fold is open with its button, and signed in it is one row that says until when', async () => {
    lab.expiresIn = 3600
    lab.scopes = ['notes.read', 'notes.write']
    await openLab()
    await until(`$t.status() === 'Sign-in needed' && !$s.fold().hidden`)
    assert.deepEqual(await run(`[$s.fold().tagName, $s.fold().className, $s.fold().open, $s.row(), $s.buttons(), $s.facts()]`), [
      'DETAILS',
      'mcpi-fold mcpi-auth',
      true,
      ['Sign-in', 'needed'],
      ['Connect with OAuth (PKCE)'],
      {},
    ])
    assert.equal(await run(`$s.fold().querySelector('.mcpi-fold-state').classList.contains('is-changed')`), true, 'in ink')
    await pressSignIn()
    await connected()
    const [isOpen, [words, state], seen] = await run(`[$s.fold().open, $s.row(), $s.seen($s.fold())]`)
    assert.deepEqual([isOpen, words, seen], [false, 'Sign-in', true])
    assert.match(state, /^signed in, until .*\d{1,2}:\d{2}(\s[AP]M)?$/)
    assert.equal(await run(`$s.fold().querySelector('.mcpi-fold-state').classList.contains('is-changed')`), false)
    /* Where the sign-in box was: after the line about the server and before the instructions and the tabs. */
    const order = await run(
      `[...document.querySelector('.mcpi-main').children].filter((part) => /mcpi-(conn|auth|tabs)( |$)/.test(part.className)).map((part) => part.className.split(' ').pop())`,
    )
    assert.deepEqual(order, ['mcpi-conn', 'mcpi-auth', 'mcpi-tabs'])

    assert.equal(await run(`$s.press()`), true)
    assert.deepEqual(await run(`[$s.facts(), $s.buttons()]`), [
      {
        Client: 'registered by this page',
        'Client ID': 'client-1',
        Scope: 'notes.read notes.write',
        Issuer: mcp.loopback + '/lab-as',
        'Access token': '•••',
        'Refresh token': '•••',
      },
      ['Sign in again', 'Sign out'],
    ])
    assert.deepEqual(
      await run(
        `(() => { const copy = $s.fold().querySelector('.mcpi-facts .mcpi-copy'); return [copy.dataset.copy, copy.title, copy.getAttribute('aria-label')] })()`,
      ),
      ['client-1', 'Copy', 'Copy'],
    )
    /* What the box had stands under it, in the order it had. */
    const parts = await run(`[...$s.fold().querySelector('.mcpi-auth-body').children].map((part) => part.className.split(' ')[0] || part.tagName)`)
    assert.deepEqual(parts, [
      'mcpi-auth-note',
      'mcpi-label',
      'mcpi-facts',
      'mcpi-auth-row',
      'mcpi-auth-said',
      'mcpi-client-needed',
      'mcpi-fold',
      'mcpi-label',
      'mcpi-hint',
      'mcpi-token',
    ])
  })

  await suite.test('the same in Korean', async () => {
    lab.expiresIn = 3600
    lab.scopes = ['notes.read']
    await openLab('/ko/')
    await until(`$t.status() === '인증 필요' && !$s.fold().hidden`)
    assert.deepEqual(await run(`[$s.fold().open, $s.row(), $s.buttons()]`), [true, ['인증', '필요'], ['OAuth로 연결 (PKCE)']])
    await pressSignIn()
    await connected()
    const [isOpen, [words, state]] = await run(`[$s.fold().open, $s.row()]`)
    assert.deepEqual([isOpen, words], [false, '인증'])
    assert.match(state, /^인증됨, .*\d{1,2}:\d{2}까지$/)
    await run(`$s.press()`)
    assert.deepEqual(await run(`[$s.facts(), $s.buttons()]`), [
      {
        클라이언트: '이 페이지가 등록함',
        'Client ID': 'client-1',
        Scope: 'notes.read',
        Issuer: mcp.loopback + '/lab-as',
        'Access token': '•••',
        'Refresh token': '•••',
      },
      ['다시 인증', '인증 해제'],
    ])
  })

  await suite.test('a token is on the page only while its eye is held, and what is copied meanwhile is dots', async () => {
    await signIn()
    await run(`$s.press()`)
    const kept = await run(`$s.kept(${JSON.stringify(labUrl())})`)
    assert.match(kept.access_token, /^access-/)
    const onPage = (token: string) => run(`document.documentElement.outerHTML.includes(${JSON.stringify(token)})`)
    for (const [name, token, nth] of [
      ['Access token', kept.access_token, 0],
      ['Refresh token', kept.refresh_token, 1],
    ] as const) {
      assert.equal(await onPage(token), false, name + ' at rest')
      const eye = `$s.fold().querySelectorAll('.mcpi-hold-eye')[${nth}]`
      assert.deepEqual(await run(`[${eye}.title, ${eye}.getAttribute('aria-label')]`), [
        'Hold to see. It stays hidden in what you copy.',
        name + '. Hold to see. It stays hidden in what you copy.',
      ])
      const point = await run(`$t.middle(${eye})`)
      await mouse('mousePressed', point)
      const [shown, copied] = await run(`(() => {
        const copy = new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: new DataTransfer() })
        document.body.dispatchEvent(copy)
        return [$s.facts()[${JSON.stringify(name)}], copy.clipboardData.getData('text/plain')]
      })()`)
      await mouse('mouseReleased', point)
      assert.equal(shown, token, name + ' while held')
      assert.equal(copied, '[REDACTED]')
      assert.equal(await run(`$s.facts()[${JSON.stringify(name)}]`), '•••')
      assert.equal(await onPage(token), false, name + ' let go')
    }
    /* By the keyboard, and the token as it is now: it is read when the eye is pressed, not when the row was drawn. */
    await run(
      `sessionStorage.setItem('mcpi:tokens:' + ${JSON.stringify(labUrl())}, JSON.stringify({ ...$s.kept(${JSON.stringify(labUrl())}), access_token: 'another-one' })); true`,
    )
    await run(`$s.fold().querySelector('.mcpi-hold-eye').focus(); true`)
    await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 })
    const held = await run(`$s.facts()['Access token']`)
    await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 })
    assert.equal(held, 'another-one')
    assert.equal(await run(`$s.facts()['Access token']`), '•••')
  })

  await suite.test('what the token answer did not say is not drawn, and a token that ended says when', async () => {
    /* No scope asked for or given, and nothing of how long it lasts. */
    await signIn()
    assert.deepEqual(await run(`$s.row()`), ['Sign-in', 'signed in'])
    await run(`$s.press()`)
    assert.deepEqual(await run(`Object.keys($s.facts())`), ['Client', 'Client ID', 'Issuer', 'Access token', 'Refresh token'])

    await fresh()
    lab.expiresIn = 1
    await signIn()
    assert.match((await run(`$s.row()`))[1], /^signed in, until /)
    await run(`new Promise((done) => setTimeout(() => done(true), 1100))`)
    assert.match((await run(`$s.row()`))[1], /^signed in, until /, 'nothing wakes for it while the fold is closed')
    /* Opening it looks again. */
    await run(`$s.press()`)
    await until(`/^signed in, the token expired .*\\d{1,2}:\\d{2}/.test($s.row()[1])`)
    assert.deepEqual(await run(`$s.buttons()`), ['Sign in again', 'Sign out'], 'still signed in: the next request refreshes it')
  })

  await suite.test('a sign-in held from before a reload has its row, with what can still be told of it', async () => {
    await holdSignIn({ expires_in: 'soon', scope: ['all'], issuer: 7, id_token: 'held-id' })
    assert.deepEqual(await run(`[$s.fold().hidden, $s.fold().open, $s.row()]`), [false, false, ['Sign-in', 'signed in']])
    await run(`$s.press()`)
    /* The registration is not in this browser, so the client's kind is unknown, and what is no text is left out. */
    assert.deepEqual(await run(`$s.facts()`), { 'Client ID': 'client-held', 'Access token': '•••', 'Refresh token': '•••', 'ID token': '•••' })
    await browser.go(origin + '/en/?u=' + labUrl())
    await run(HELPERS)
    await run(PAGE)
    await until(`document.querySelector('.mcpi-status')?.dataset.state === 'connected'`)
    assert.deepEqual(await run(`[$s.fold().hidden, $s.fold().open, $s.row()]`), [false, false, ['Sign-in', 'signed in']], 'after a reload')
  })

  await suite.test('markup and endless values from an authorization server are text, cut where they are long, and stay inside at 360 pixels', async () => {
    await width(360)
    const markup = '<img src=x onerror="window.hit = 1"> <b>bold</b>'
    await holdSignIn({
      client_id: markup + 'c'.repeat(5000),
      scope: markup + ' s'.repeat(5000),
      issuer: 'https://as.example/' + 'i'.repeat(5000),
      expires_in: 600,
      obtained_at: Date.now(),
    })
    await run(`$s.press()`)
    const facts = await run(`$s.facts()`)
    for (const name of ['Client ID', 'Scope', 'Issuer']) assert.equal(facts[name].length, 200, name)
    assert.ok(facts['Client ID'].startsWith(markup) && facts.Scope.startsWith(markup))
    assert.deepEqual(await run(`[window.hit === undefined, $s.fold().querySelectorAll('img, b').length]`), [true, 0])
    assert.equal((await run(`$s.fold().querySelector('.mcpi-facts .mcpi-copy').dataset.copy`)).length, markup.length + 5000, 'the copy is whole')
    /* A token as long as they come, while it is held. */
    await run(
      `sessionStorage.setItem('mcpi:tokens:' + ${JSON.stringify(labUrl())}, JSON.stringify({ ...$s.kept(${JSON.stringify(labUrl())}), refresh_token: 'r'.repeat(9000) })); true`,
    )
    const point = await run(`$t.middle($s.fold().querySelectorAll('.mcpi-hold-eye')[1])`)
    await mouse('mousePressed', point)
    const [held, past] = await run(
      `[$s.facts()['Refresh token'].length, [...$s.fold().querySelectorAll('*')].filter((part) => $s.seen(part) && part.getBoundingClientRect().right > innerWidth + 1).length]`,
    )
    await mouse('mouseReleased', point)
    assert.deepEqual([held, past], [600, 0])
    assert.equal(await run(`document.documentElement.scrollWidth <= innerWidth`), true)
  })

  await suite.test('at 360 pixels a name stands over its value and the buttons are a finger wide, in both languages', async () => {
    for (const [path, again] of [
      ['/en/', 'Sign in again'],
      ['/ko/', '다시 인증'],
    ]) {
      await fresh()
      await width(360)
      lab.expiresIn = 3600
      lab.scopes = ['notes.read']
      await signIn(path)
      await run(`$s.press()`)
      const [rows, past, button, summary] = await run(`[
        [...$s.fold().querySelectorAll('.mcpi-facts > div')].map((fact) => { const [name, value] = [...fact.children].map((part) => part.getBoundingClientRect()); return name.bottom <= value.top + 1 && Math.abs(name.left - value.left) < 1 }),
        [...$s.fold().querySelectorAll('*')].filter((part) => $s.seen(part) && part.getBoundingClientRect().right > innerWidth + 1).map((part) => part.className),
        (() => { const box = ${signInButton}.getBoundingClientRect(); return [${signInButton}.textContent, box.height >= 42] })(),
        $s.fold().querySelector('summary').getBoundingClientRect().height,
      ]`)
      assert.deepEqual(rows, Array(6).fill(true), path)
      assert.deepEqual(past, [], path)
      assert.deepEqual(button, [again, true], path)
      assert.ok(summary >= 36, path)
      assert.equal(await run(`document.documentElement.scrollWidth <= innerWidth`), true, path)
    }
  })

  await suite.test('each point of a token eye shows its own token, for a mouse and a finger, wide and narrow', async () => {
    await holdSignIn({ id_token: 'held-id' })
    await run(`$s.press()`)
    for (const [px, isTouch, eyeWidth] of [
      [1100, false, 36],
      [760, true, 44],
      [360, false, 36],
      [360, true, 44],
    ] as const) {
      await width(px)
      await browser.send('Emulation.setTouchEmulationEnabled', { enabled: isTouch })
      try {
        await run(`$t.middle($s.fold().querySelectorAll('.mcpi-hold-eye')[1])`)
        const eyes = await run(`[...$s.fold().querySelectorAll('.mcpi-hold-eye')].map((eye) => {
          const box = eye.getBoundingClientRect()
          const icon = eye.querySelector('svg').getBoundingClientRect()
          const owners = new Set()
          for (let y = Math.ceil(icon.top) - 4; y <= icon.bottom + 4; y++) owners.add(document.elementFromPoint(box.x + box.width / 2, y)?.closest('button') === eye)
          return [box.width, box.height >= 24, [...owners], Math.abs(icon.top + icon.bottom - box.top - box.bottom) < 1]
        })`)
        assert.deepEqual(eyes, Array(3).fill([eyeWidth, true, [true], true]), px + (isTouch ? ' touch' : ' mouse'))
      } finally {
        await browser.send('Emulation.setTouchEmulationEnabled', { enabled: false })
      }
    }
  })

  await suite.test('for a finger the X of a header row and the eye in its value are 44 pixels, at 360 and 760 pixels, and 36 for a mouse', async () => {
    const sizes = `(() => {
      const row = document.querySelectorAll('.mcpi-auth .mcpi-header-row')[1].getBoundingClientRect()
      const remove = document.querySelectorAll('.mcpi-auth .mcpi-header-remove')[1].getBoundingClientRect()
      const eye = document.querySelector('.mcpi-auth .mcpi-header-row .mcpi-eye').getBoundingClientRect()
      const value = document.querySelector('.mcpi-auth .mcpi-header-row .mcpi-secret input')
      return [remove.width, remove.height, eye.width, eye.height, parseFloat(getComputedStyle(value).paddingRight) >= eye.width, remove.right <= row.right + 1, $s.past(), document.documentElement.scrollWidth <= innerWidth]
    })()`
    for (const [px, isTouch, size] of [
      [360, true, 44],
      [760, true, 44],
      [360, false, 36],
    ] as const) {
      await fresh()
      await width(px)
      await browser.send('Emulation.setTouchEmulationEnabled', { enabled: isTouch })
      try {
        await at('/en/?u=' + mcp.base + '/token-mcp&h=x-test-key')
        await until(`!$s.fold().hidden && document.querySelector('.mcpi-auth .mcpi-header-add')`)
        assert.equal(await run(`matchMedia('(pointer: coarse)').matches`), isTouch)
        await run(`document.querySelector('.mcpi-auth .mcpi-header-add').click(); true`)
        await until(`document.querySelectorAll('.mcpi-auth .mcpi-header-row').length === 2`)
        assert.deepEqual(await run(sizes), [size, size, size, size, true, true, [], true], px + (isTouch ? ' touch' : ' mouse'))
      } finally {
        await browser.send('Emulation.setTouchEmulationEnabled', { enabled: false })
      }
    }
  })

  await suite.test('a header a link names: open until it has its value, then one row with its name', async () => {
    await at('/en/?u=' + mcp.base + '/token-mcp&h=x-test-key')
    await until(`$t.status() === 'Sign-in needed' && !$s.fold().hidden`)
    /* A server that refuses may take a header or a sign-in: both are offered, as before. */
    assert.deepEqual(await run(`[$s.fold().open, $s.row(), $s.buttons(), $s.facts()]`), [true, ['Sign-in', 'needed'], ['Connect with OAuth (PKCE)'], {}])
    /* Closed by hand, what leads to one of its fields opens it first. */
    assert.equal(await run(`$s.press()`), false)
    await run(`document.querySelector('.mcpi-arrival .mcpi-btn').click(); true`)
    assert.deepEqual(await run(`[$s.fold().open, document.activeElement === document.querySelectorAll('.mcpi-token input:not([type=checkbox])')[1]]`), [
      true,
      true,
    ])
    await run(
      `$t.set(document.querySelectorAll('.mcpi-token input:not([type=checkbox])')[1], 'secret'); document.querySelector('.mcpi-token').requestSubmit(); true`,
    )
    await until(`document.querySelector('.mcpi-status')?.dataset.state === 'connected'`)
    assert.deepEqual(await run(`[$s.fold().hidden, $s.fold().open, $s.row()]`), [false, false, ['Sign-in', 'x-test-key']])
  })

  await suite.test('what is being typed in it, and the focus, stay when the server connects meanwhile', async () => {
    /* The first answer of this server waits until something is typed, and it takes no header: the link only names one. */
    lab.asksOnlyFor = 'nothing'
    const held = lab.hold('/lab-mcp')
    await at('/en/?u=' + labUrl() + '&h=x-note')
    await until(`!$s.fold().hidden && document.querySelector('.mcpi-token input:not([type=checkbox])')`)
    assert.equal(await run(`[document.querySelector('.mcpi-status').dataset.state, $s.fold().open].join()`), 'connecting,true')
    const value = `document.querySelectorAll('.mcpi-token input:not([type=checkbox])')[1]`
    await run(`${value}.focus(); true`)
    await browser.send('Input.insertText', { text: 'half a val' })
    held.letGo()
    await until(`document.querySelector('.mcpi-status').dataset.state === 'connected'`)
    assert.deepEqual(await run(`[$s.fold().open, ${value}.value, document.activeElement === ${value}]`), [true, 'half a val', true])
    await browser.send('Input.insertText', { text: 'ue' })
    assert.equal(await run(`${value}.value`), 'half a value')
    /* Without the focus in it, it closes once the server is connected, and its name is all the row says. */
    await at('/en/?u=' + labUrl() + '&h=x-note')
    await until(`document.querySelector('.mcpi-status')?.dataset.state === 'connected'`)
    assert.deepEqual(await run(`[$s.fold().open, $s.row()]`), [false, ['Sign-in', 'x-note']])
  })

  await suite.test('it stays as the person left it until the server wants something again', async () => {
    await openLab()
    await until(`$t.status() === 'Sign-in needed' && $s.fold().open`)
    /* Closed by hand: drawing the page again does not open it. */
    assert.equal(await run(`$s.press()`), false)
    await run(`$t.tab('Debug').click(); $t.tab('Tools').click(); true`)
    assert.equal(await run(`$s.fold().open`), false)
    /* Signed in by the button of the notice, it is closed as it was left. */
    await run(`document.querySelector('.mcpi-arrival .mcpi-btn').click(); true`)
    await connected()
    assert.equal(await run(`$s.fold().open`), false)
    /* Opened by hand: it stays open over a reconnect. */
    assert.equal(await run(`$s.press()`), true)
    const asked = askedOfLab()
    await run(`$t.button('Reconnect').click(); true`)
    await eventually(() => askedOfLab() > asked, 'a reconnect')
    await until(`document.querySelector('.mcpi-status').dataset.state === 'connected'`)
    assert.equal(await run(`$s.fold().open`), true)
    /* Closed by hand and the sign-in is refused: it opens. */
    assert.equal(await run(`$s.press()`), false)
    lab.expire()
    lab.refreshTokens.clear()
    await run(`$t.button('Reconnect').click(); true`)
    await until(`$t.status() === 'Sign-in needed'`)
    assert.deepEqual(await run(`[$s.fold().open, $s.row(), $s.buttons()]`), [true, ['Sign-in', 'needed'], ['Connect with OAuth (PKCE)']])
  })

  await suite.test('the row waits for the end of the token only while it is open and the page is in front, and no longer than the page', async () => {
    await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: TIMERS })
    await holdSignIn({ expires_in: 3600, obtained_at: Date.now() })
    assert.match((await run(`$s.row()`))[1], /^signed in, until /)
    assert.deepEqual(await run(`rowWaits()`), [], 'closed')
    await run(`$s.press()`)
    await until(`rowWaits().length === 1`)
    const [wait] = await run(`rowWaits()`)
    assert.ok(wait > 3500000 && wait <= 3600000, 'until the token ends: ' + wait)
    /* Drawn again and again, it is still the one wait. */
    await run(`$t.tab('Debug').click(); $t.tab('Tools').click(); true`)
    assert.equal(await run(`rowWaits().length`), 1)
    const show = (state: string) =>
      run(
        `Object.defineProperty(document, 'visibilityState', { get: () => '${state}', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); rowWaits().length`,
      )
    assert.equal(await show('hidden'), 0, 'the page is behind another')
    assert.equal(await show('visible'), 1)
    await run(`$s.press()`)
    await until(`rowWaits().length === 0`)
    /* A token that ends in a moment is looked at a minute later, not sooner. */
    await holdSignIn({ expires_in: 5, obtained_at: Date.now() })
    await run(`$s.press()`)
    await until(`rowWaits().length === 1`)
    assert.deepEqual(await run(`rowWaits()`), [60000])
  })

  await suite.test('destroy() leaves no wait and no listener of the row behind', async () => {
    await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: TIMERS })
    lab.accessTokens.add('held-access')
    await browser.go(origin + '/lib.html')
    await run(HELPERS)
    await run(PAGE)
    const kept = { access_token: 'held-access', token_type: 'Bearer', expires_in: 3600, obtained_at: Date.now() }
    await run(`sessionStorage.setItem('mcpi:tokens:' + ${JSON.stringify(labUrl())}, ${JSON.stringify(JSON.stringify(kept))}); true`)
    const options = { registry: null, syncUrl: false, featured: false, lang: 'en', servers: [{ key: 'lab', name: 'Lab', url: labUrl(), custom: true }] }
    await run(`window.inst = MCPI.mount(document.querySelector('#x'), ${JSON.stringify(options)}); true`)
    await until(`document.querySelector('.mcpi-status')?.dataset.state === 'connected'`)
    await run(`$s.press()`)
    await until(`rowWaits().length === 1`)
    assert.equal(await run(`inst.destroy(); rowWaits().length`), 0)
    assert.equal(await run(`document.dispatchEvent(new Event('visibilitychange')); rowWaits().length`), 0)
  })

  await suite.test('a server with no sign-in has no such row, and neither has one the site pinned', async () => {
    await at('/en/?u=' + mcp.base + '/mcp')
    await until(`document.querySelector('.mcpi-status')?.dataset.state === 'connected'`)
    assert.deepEqual(await run(`[$s.fold().hidden, $s.seen($s.fold())]`), [true, false])
    await fresh()
    await at('/pinned/')
    await until(`$t.status() === 'Sign-in needed'`)
    assert.deepEqual(await run(`[$s.fold().hidden, $s.seen($s.fold())]`), [true, false])
  })

  await suite.test('back from a sign-in to a server of the file the site gives: it is that one, with no copy among the recently connected', async () => {
    await at('/pinned-file/')
    await until(`document.querySelectorAll('.mcpi-server').length === 1`)
    await run(`(() => {
      const form = document.querySelector('.mcpi-add')
      $t.set(form.querySelector('input[type=url]'), ${JSON.stringify(labUrl())}); $t.set(form.querySelector('.mcpi-add-auth'), 'oauth')
      form.requestSubmit(); return true })()`)
    await until(`!location.search.includes('code=') && document.querySelector('.mcpi-status')?.dataset.state === 'connected'`)
    assert.deepEqual(await run(`[...document.querySelectorAll('.mcpi-server')].map((card) => [card.dataset.key, card.dataset.state])`), [['lab', 'connected']])
    assert.deepEqual(await run(`(JSON.parse(localStorage.getItem('mcpi:v2')) || { recent: [] }).recent`), [])
  })

  await suite.test('readUrl: false opens no server a link names, and still finishes a sign-in that comes back', async () => {
    await at('/own-address/?u=' + labUrl() + '&oauth')
    await until(`!!document.querySelector('.mcpi-add')`)
    await pause(300)
    assert.deepEqual(await run(`[document.querySelectorAll('.mcpi-server').length, document.querySelector('.mcpi-main').hidden]`), [0, true])
    await run(`(() => {
      const form = document.querySelector('.mcpi-add')
      $t.set(form.querySelector('input[type=url]'), ${JSON.stringify(labUrl())}); $t.set(form.querySelector('.mcpi-add-auth'), 'oauth')
      form.requestSubmit(); return true })()`)
    await until(`!location.search.includes('code=') && document.querySelector('.mcpi-status')?.dataset.state === 'connected'`)
    await run(PAGE)
    assert.deepEqual(await run(`[location.search, $s.row()]`), ['', ['Sign-in', 'signed in']])
    assert.match(await run(`$s.kept(${JSON.stringify(labUrl())}).access_token`), /^access-/)
  })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

const pause = (ms: number) => run(`new Promise((done) => setTimeout(() => done(true), ${ms}))`)

test('browser: signing out of a server', { skip, timeout: 300000 }, async (suite) => {
  suite.beforeEach(fresh)

  await suite.test('Sign out stands beside Sign in again, and pressed it clears what is kept, says what became of the token and connects nothing', async () => {
    lab.expiresIn = 3600
    await openLab()
    await until(`$t.status() === 'Sign-in needed' && !$s.fold().hidden`)
    assert.deepEqual(await run(`[$s.buttons(), $s.seen($s.out())]`), [['Connect with OAuth (PKCE)'], false], 'nothing to sign out of yet')
    await pressSignIn()
    await connected()
    await run(`$s.press()`)
    assert.deepEqual(await run(`[$s.buttons(), $s.out().className, $s.out().querySelectorAll('svg').length, $s.said()]`), [
      ['Sign in again', 'Sign out'],
      'mcpi-btn',
      1,
      [],
    ])
    /* What is kept for another server, and what is kept of this one that is no sign-in. */
    const other = 'https://other.example/mcp'
    await run(
      `localStorage.setItem('mcpi:client:${other}', '{"client_id":"theirs"}'); sessionStorage.setItem('mcpi:tokens:${other}', '{"access_token":"theirs"}'); true`,
    )
    assert.deepEqual(await run(`$s.keys(${JSON.stringify(labUrl())})`), [['mcpi:client:' + labUrl()], ['mcpi:tokens:' + labUrl()]])
    assert.deepEqual([lab.accessTokens.size, lab.refreshTokens.size], [1, 1])

    const before = mcp.asked.length
    await run(`$s.out().focus(); $s.out().click(); true`)
    await until(`$s.said().length`)
    assert.deepEqual(await run(`$s.said()`), [['Signed out. The server revoked the token.', false]])
    assert.equal(await run(`$s.fold().querySelector('.mcpi-auth-said .mcpi-said').getAttribute('role')`), 'status')
    assert.deepEqual(await run(`[$t.status(), $s.fold().open, $s.row(), $s.buttons(), $s.facts(), $s.seen($s.out())]`), [
      'Not connected',
      true,
      ['Sign-in', ''],
      ['Connect with OAuth (PKCE)'],
      {},
      false,
    ])
    assert.equal(await run(`document.activeElement === ${signInButton}`), true, 'the focus is on the button that is left')
    assert.deepEqual(await run(`$s.keys(${JSON.stringify(labUrl())})`), [[], []], 'nothing of this sign-in is kept')
    assert.deepEqual(await run(`[$s.keys('other.example'), Object.keys(localStorage).includes('mcpi:v2')]`), [
      [['mcpi:client:' + other], ['mcpi:tokens:' + other]],
      true,
    ])
    assert.deepEqual([lab.accessTokens.size, lab.refreshTokens.size], [0, 0], 'revoked at the authorization server')
    /* The browser asks nothing first, which a server that allows no browser requests would not answer: one request for each token. */
    assert.equal(mcp.asked.slice(before).filter((path) => path.endsWith('/revoke')).length, 2)
    /* The server stays in the list, and nothing asks it anything until a person does. */
    const asked = askedOfLab()
    await run(`$t.tab('Debug').click(); $t.tab('Tools').click(); true`)
    await pause(1200)
    assert.deepEqual([askedOfLab(), await run(`$t.status()`)], [asked, 'Not connected'])
    assert.deepEqual(await run(`$s.said()`), [['Signed out. The server revoked the token.', false]], 'drawn again, the line stays')
    /* Signed in again, the line is over. */
    await pressSignIn()
    await connected()
    assert.deepEqual(await run(`[$s.fold().open, $s.said()]`), [false, []], 'one row again')
    await run(`$s.press()`)
    assert.deepEqual(await run(`[$s.said(), $s.buttons()]`), [[], ['Sign in again', 'Sign out']])
  })

  await suite.test('an answer the page cannot read and a server that cannot revoke are said as they are, as warnings, in English and Korean', async () => {
    for (const [path, revocation, words, warn, left] of [
      ['/en/', 'hidden', 'Signed out here. The server was asked to revoke the token, but its answer could not be read.', true, [0, 0]],
      ['/en/', 'fails', 'Signed out here. The server was asked to revoke the token, but its answer could not be read.', true, [1, 1]],
      ['/en/', 'none', 'Signed out here. This server cannot revoke tokens, so the token works until it expires.', true, [1, 1]],
      ['/ko/', 'on', '인증을 해제했어요. 서버가 토큰을 폐기했어요.', false, [0, 0]],
      ['/ko/', 'hidden', '여기서는 인증을 해제했어요. 서버에 토큰 폐기를 요청했지만 답을 확인하지 못했어요.', true, [0, 0]],
      ['/ko/', 'none', '여기서는 인증을 해제했어요. 이 서버에는 폐기 기능이 없어서 토큰은 만료될 때까지 쓸 수 있어요.', true, [1, 1]],
    ] as const) {
      await fresh()
      lab.revocation = revocation
      await signIn(path)
      await run(`$s.press()`)
      assert.equal(await run(`$s.out().textContent`), path === '/ko/' ? '인증 해제' : 'Sign out', path)
      await run(`$s.out().click(); true`)
      await until(`$s.said().length`)
      assert.deepEqual(await run(`$s.said()`), [[words, warn]], path + ' ' + revocation)
      assert.deepEqual([lab.accessTokens.size, lab.refreshTokens.size], left, path + ' ' + revocation)
      assert.deepEqual(await run(`[$s.keys(${JSON.stringify(labUrl())}), $s.seen($s.out()), $s.fold().open]`), [[[], []], false, true], path + ' ' + revocation)
      assert.deepEqual(await run(`$s.keys('mcpi:oauth')`), [[], []], path + ' ' + revocation)
      assert.equal(await run(`$t.status()`), path === '/ko/' ? '연결 안 됨' : 'Not connected')
      /* Debug has a row for each token, and an answer the page could not read is no failure of the server. */
      const level = { on: 'ok', hidden: 'warn', fails: 'warn', none: '' }[revocation]
      const row = [level, 'POST /lab-as/revoke | ' + (path === '/ko/' ? '토큰 폐기' : 'Token revocation')]
      await run(`$t.tab('${path === '/ko/' ? '디버그' : 'Debug'}').click(); true`)
      const rows = `[...document.querySelectorAll('.mcpi-dbg-row')].map((row) => [row.dataset.level, row.querySelector('code').textContent])`
      assert.deepEqual(await run(`${rows}.filter(([, title]) => title.includes('/revoke'))`), level ? [row, row] : [], path + ' ' + revocation)
    }
  })

  await suite.test(
    'while the authorization server has not answered, the sign-in is gone already, the button is busy and a second press asks nothing more',
    async () => {
      await signIn()
      await run(`$s.press()`)
      const held = lab.hold('/revoke')
      await run(`$s.out().focus(); $s.out().click(); true`)
      await held.reached
      assert.deepEqual(
        await run(`[$s.keys(${JSON.stringify(labUrl())}), $t.status(), $s.buttons(), $s.out().getAttribute('aria-busy'), $s.said(), $s.facts()]`),
        [[[], []], 'Not connected', ['Connect with OAuth (PKCE)', 'Sign out'], 'true', [], {}],
      )
      await run(`$s.out().click(); $s.out().click(); $t.tab('Debug').click(); $t.tab('Tools').click(); true`)
      await pause(300)
      assert.deepEqual(await run(`[$s.seen($s.out()), $s.out().getAttribute('aria-busy'), document.activeElement === $s.out()]`), [true, 'true', true])
      held.letGo()
      await until(`$s.said().length`)
      assert.deepEqual(await run(`[$s.said(), $s.seen($s.out()), $s.out().getAttribute('aria-busy'), document.activeElement === ${signInButton}]`), [
        [['Signed out. The server revoked the token.', false]],
        false,
        null,
        true,
      ])
      assert.equal(lab.askedFor('/revoke').length, 2, 'one for each token, and none for the presses after the first')
    },
  )

  await suite.test('a client made beforehand stays typed, a header token stays, and the line is gone for another server', async () => {
    /* Another server this browser knows, to go to later. */
    const other = { mine: [{ url: mcp.base + '/token-mcp', name: 'Other', authHeader: 'x-test-key', authHeaders: ['x-test-key'] }], recent: [] }
    await at('/en/')
    await run(`localStorage.setItem('mcpi:v2', ${JSON.stringify(JSON.stringify(other))}); true`)
    lab.addClient('given-1', [origin + '/en/'])
    lab.scopes = ['notes.read']
    await openLab('/en/', '&oauth&cid=given-1&scope=notes.read')
    await pressSignIn()
    await connected()
    await run(`$s.press()`)
    assert.deepEqual(await run(`[$s.facts().Client, $s.facts()['Client ID'], $s.facts().Scope]`), ['made beforehand', 'given-1', 'notes.read'])
    /* A header that goes along with the sign-in. */
    await run(`(() => {
      const [name, value] = document.querySelectorAll('.mcpi-token input:not([type=checkbox])')
      $t.set(name, 'X-Team'); $t.set(value, 'blue')
      document.querySelector('.mcpi-token').requestSubmit()
    })(); true`)
    await eventually(() => lab.askedFor('/lab-mcp').some((request) => request.headers['x-team'] === 'blue'), 'a request with the header')
    await until(`document.querySelector('.mcpi-status').dataset.state === 'connected'`)
    await run(`$s.fold().open || $s.press(); $s.out().click(); true`)
    await until(`$s.said().length`)
    assert.deepEqual(await run(`$s.said()`), [['Signed out. The server revoked the token.', false]])
    const typed = await run(
      `[[...$s.fold().querySelectorAll('.mcpi-oauth-client-fields input')].slice(0, 2).map((field) => field.value), [...document.querySelectorAll('.mcpi-token input:not([type=checkbox])')].map((field) => field.value)]`,
    )
    assert.deepEqual(typed, [
      ['given-1', 'notes.read'],
      ['X-Team', 'blue'],
    ])
    assert.equal(await run(`JSON.stringify(sessionStorage.getItem('mcpi:headers')).includes('blue')`), true)
    /* Which authorization server that client is held to stays with it: its next sign-in may go nowhere else. */
    assert.deepEqual(await run(`$s.keys(${JSON.stringify(labUrl())})`), [['mcpi:client-issuer:' + labUrl()], []])

    /* Another server has no such line, and coming back there is none either. */
    const card = (address: string) => `document.querySelector('.mcpi-server[data-key=' + JSON.stringify(${JSON.stringify(address)}) + ']')`
    await run(`${card(mcp.base + '/token-mcp')}.click(); true`)
    await until(`$t.status() === 'Sign-in needed' && $s.row()[1] === 'needed'`)
    assert.deepEqual(await run(`[$s.said(), $s.seen($s.out())]`), [[], false])
    await run(`${card(labUrl())}.click(); true`)
    await until(`document.querySelector('.mcpi-status').dataset.state !== 'connecting' && $s.buttons().length === 1`)
    assert.deepEqual(await run(`[$s.said(), $s.seen($s.out()), $s.buttons()]`), [[], false, ['Connect with OAuth (PKCE)']])
  })

  await suite.test('at 360 pixels the two buttons and the line that follows stay inside, in both languages', async () => {
    for (const path of ['/en/', '/ko/']) {
      await fresh()
      await width(360)
      lab.revocation = 'none'
      await signIn(path)
      await run(`$s.press()`)
      const heights = await run(`[...$s.fold().querySelectorAll('.mcpi-auth-row button')].map((button) => button.getBoundingClientRect().height >= 42)`)
      assert.deepEqual([heights, await run(`$s.past()`)], [[true, true], []], path)
      await run(`$s.out().click(); true`)
      await until(`$s.said().length`)
      assert.deepEqual(await run(`[$s.said()[0][1], $s.past(), document.documentElement.scrollWidth <= innerWidth]`), [true, [], true], path)
    }
  })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

test('browser: a sign-in that ends, or is not enough, in the middle of a visit', { skip, timeout: 420000 }, async (suite) => {
  suite.beforeEach(fresh)

  await suite.test(
    'a tool that needs more permission says which, and Sign in to allow it asks for it with what is held; back from it what was typed is there and nothing ran',
    async () => {
      lab.scopes = ['notes.read']
      lab.scopeFor = { 'tools/call': 'notes.write' }
      lab.scopeSaid = '<b>Writing</b> needs it'
      await signIn()
      await openTool('login', { user: 'ann', password: 'hunter2-is-not-kept' })
      await pressRun()
      await until(`$s.panel()`)
      assert.deepEqual(await run(`$s.panel()`), [
        'This needs more permission: notes.write',
        'alert',
        ['HTTP 403'],
        ['<b>Writing</b> needs it'],
        ['You have: notes.read. Other tools still work.'],
        ['Sign in to allow it'],
      ])
      assert.equal(await run(`document.querySelector('.mcpi-pane .mcpi-res b b')`), null, 'what the server says is text')
      /* The server is as connected as it was, nothing was asked of the authorization server, and it is said in one place. */
      assert.deepEqual(await run(`[$t.status(), document.querySelector('.mcpi-status').dataset.state, $s.fold().open, $s.alert()]`), [
        'Connected',
        'connected',
        false,
        null,
      ])
      assert.equal(await run(`$s.focusKept()`), true, 'the focus is not taken')
      assert.deepEqual([lab.askedFor('/authorize').length, lab.askedFor('/token').length, sentToLab('tools/call')], [1, 1, 1])
      assert.match(
        await run(`$s.panel() && getComputedStyle(document.querySelector('.mcpi-pane .mcpi-res .mcpi-btn svg')).display`),
        /inline|block/,
        'the button has its icon',
      )

      /* Pressed twice: one sign-in. */
      await run(`(() => { const button = document.querySelector('.mcpi-pane .mcpi-res .mcpi-btn'); button.click(); button.click() })(); true`)
      await eventually(() => lab.askedFor('/authorize').length > 1, 'the page to leave for the authorization page')
      await connected()
      assert.equal(lab.askedFor('/authorize').at(-1)!.query.scope, 'notes.read notes.write')
      assert.equal(lab.askedFor('/authorize').length, 2)
      await until(`$t.field('user') && $t.field('user').value === 'ann'`)
      assert.deepEqual(await run(`[$t.field('password').value, $s.panel(), $t.out()]`), ['', null, ''], 'a value under a secret name did not go along')
      assert.equal(sentToLab('tools/call'), 1, 'only the one that was refused')
      const [, role, , words] = await run(`$s.notice()`)
      assert.equal(role, 'status')
      assert.match(words.join(' '), /^What you typed is back on the login tool\. Press Run to run it\./)
      assert.deepEqual(
        await run(
          `[/tool=|ann|hunter2/.test(location.href), Object.keys(sessionStorage).filter((name) => /tool/.test(name)), JSON.stringify(localStorage).includes('hunter2')]`,
        ),
        [false, [], false],
        'what was typed is in no address, and is not kept after it is put back',
      )
      assert.equal(await run(`$s.kept(${JSON.stringify(labUrl())}).scope`), 'notes.read notes.write')
      /* Now it runs, when the person says so. */
      await run(`$t.set($t.field('password'), 'hunter2'); true`)
      await pressRun()
      await until(`/welcome ann/.test($t.out())`)
    },
  )

  await suite.test('the same in Korean at 360 pixels: the button stands under the words and nothing reaches past the side', async () => {
    lab.scopes = ['notes.read']
    const names = 'notes.write ' + Array.from({ length: 30 }, (_, at) => 'long-scope-name-' + at).join(' ')
    lab.scopeFor = { 'tools/call': names }
    await width(360)
    await signIn('/ko/')
    await openTool('echo', { text: 'hi' })
    await pressRun()
    await until(`$s.panel()`)
    const [head, role, , , notes, buttons] = await run(`$s.panel()`)
    assert.equal(head, '권한이 더 필요해요: ' + names.slice(0, 199) + '…')
    assert.deepEqual([role, notes, buttons], ['alert', ['지금 권한: notes.read. 다른 도구는 그대로 쓸 수 있어요.'], ['이 권한으로 인증']])
    assert.equal(await run(`$t.status()`), '연결됨')
    const [isUnder, past, fits] = await run(`(() => {
      const answer = document.querySelector('.mcpi-pane .mcpi-res')
      const button = answer.querySelector('.mcpi-btn').getBoundingClientRect()
      return [button.top >= answer.querySelector('.mcpi-hint').getBoundingClientRect().bottom, $s.wide('.mcpi-pane .mcpi-res'), document.documentElement.scrollWidth <= innerWidth]
    })()`)
    assert.deepEqual([isUnder, past, fits], [true, [], true])
  })

  await suite.test('a 403 whose reason the browser cannot read says so, with no button, in English and Korean', async () => {
    for (const [path, said, status] of [
      ['/en/', 'The server refused this (403), and the browser could not read why.', 'Connected'],
      ['/ko/', '서버가 거절했어요 (403). 이유는 브라우저가 읽지 못했어요.', '연결됨'],
    ]) {
      await fresh()
      lab.scopeFor = { 'tools/call': 'notes.write' }
      lab.hidesChallenge = true
      await signIn(path)
      await openTool('echo', { text: 'hi' })
      await pressRun()
      await until(`$s.panel()`)
      const [, role, tags, , notes, buttons] = await run(`$s.panel()`)
      assert.deepEqual([role, tags, notes, buttons], ['alert', ['HTTP 403'], [said], []], path)
      assert.deepEqual(await run(`[$t.status(), $s.fold().open, $s.alert()]`), [status, false, null], path)
      assert.equal(lab.askedFor('/authorize').length, 1, path)
    }
  })

  await suite.test(
    'a sign-in that ended is said where Run was pressed: the server waits for a sign-in, and after it what was typed is back, but for a secret',
    async () => {
      await signIn()
      await openTool('login', { user: 'ann', password: 'hunter2-is-not-kept' })
      endSignIn()
      await pressRun()
      await until(`$s.panel()`)
      assert.deepEqual(await run(`$s.panel()`), [
        'The sign-in has ended.',
        'alert',
        [],
        [],
        ['Sign in again, then run it once more. Values under secret names have to be typed again.'],
        ['Sign in again'],
      ])
      assert.deepEqual(await run(`[$t.status(), document.querySelector('.mcpi-status').dataset.state, $s.fold().open, $s.row(), $s.notice()]`), [
        'Sign-in needed',
        'auth',
        true,
        ['Sign-in', 'needed'],
        null,
      ])
      assert.deepEqual(await run(`[$t.field('user').value, $t.field('password').value]`), ['ann', 'hunter2-is-not-kept'], 'the page stayed')
      assert.equal(await run(`$s.focusKept()`), true)
      assert.equal(lab.askedFor('/authorize').length, 1, 'the page did not leave by itself')
      await run(`document.querySelector('.mcpi-pane .mcpi-res .mcpi-btn').click(); true`)
      await eventually(() => lab.askedFor('/authorize').length > 1, 'the page to leave for the authorization page')
      await connected()
      await until(`$t.field('user') && $t.field('user').value === 'ann'`)
      assert.deepEqual(await run(`[$t.field('password').value, $t.status(), $s.fold().open, $s.panel()]`), ['', 'Connected', false, null])
      assert.equal(sentToLab('tools/call'), 1, 'only the one that was refused')
      assert.equal(await run(`/tool=|ann|hunter2/.test(location.href)`), false)
    },
  )

  await suite.test(
    'with no secret typed what was typed stays, in Korean at 360 pixels, and the sign-in button of the fold does the same as the one in the answer',
    async () => {
      await width(360)
      await signIn('/ko/')
      await openTool('echo', { text: 'hi there' })
      endSignIn()
      await pressRun()
      await until(`$s.panel()`)
      const [head, role, , , notes, buttons] = await run(`$s.panel()`)
      assert.deepEqual(
        [head, role, notes, buttons],
        ['인증이 더 이상 유효하지 않아요.', 'alert', ['다시 인증한 뒤 한 번 더 실행해 주세요. 적은 값은 남아 있어요.'], ['다시 인증']],
      )
      assert.deepEqual(await run(`[$t.status(), $s.fold().open, $s.wide('.mcpi-pane .mcpi-res'), document.documentElement.scrollWidth <= innerWidth]`), [
        '인증 필요',
        true,
        [],
        true,
      ])
      await pressSignIn()
      await eventually(() => lab.askedFor('/authorize').length > 1, 'the page to leave for the authorization page')
      await connected()
      assert.equal(await run(`$t.status()`), '연결됨')
    },
  )

  await suite.test(
    'when no press brought it up (a list read again) it is said under the head, once, and a press on Run then says it in the answer instead',
    async () => {
      await signIn()
      await openTool('add_tool')
      /* The call is the last thing the sign-in is good for: the list the server then says has changed is refused. */
      lab.endsWith = 'tools/call'
      await pressRun()
      await until(`$s.alert()`)
      assert.deepEqual(await run(`$s.notice()`), ['mcpi-arrival is-auth', 'alert', ['The sign-in has ended.'], [], ['Sign in again']])
      assert.deepEqual(await run(`[$t.status(), $s.fold().open, $s.panel(), /added/.test($t.out())]`), ['Sign-in needed', true, null, true])
      assert.equal(lab.askedFor('/authorize').length, 1)
      /* Closed, it is gone, and the server still waits for its sign-in. */
      await run(`document.querySelector('.mcpi-arrival-close').click(); true`)
      assert.deepEqual(await run(`[$s.notice(), $t.status()]`), [null, 'Sign-in needed'])
      /* Said again by the next thing that is refused, and then in the answer only. */
      await run(`[...document.querySelectorAll('.mcpi button')].find((button) => /^Ping/.test(button.textContent.trim() || button.title)).click(); true`)
      await until(`$s.alert()`)
      await pressRun()
      await until(`$s.panel()`)
      assert.deepEqual(await run(`[$s.panel()[0], $s.panel()[5], $s.notice()]`), ['The sign-in has ended.', ['Sign in again'], null])
    },
  )

  await suite.test('a server with a header token leads to its field, and one the site pinned has the first line only', async () => {
    await at('/en/?u=' + mcp.loopback + '/plain-mcp&h=x-test-key')
    await until(`document.querySelector('.mcpi-status')?.dataset.state === 'connected'`)
    await openTool('echo', { text: 'hi' })
    plain.ended = true
    await pressRun()
    await until(`$s.panel()`)
    assert.deepEqual(await run(`$s.panel()`), [
      'The sign-in has ended.',
      'alert',
      ['HTTP 401'],
      ['{"error":"invalid_token"}'],
      ['Sign in again, then run it once more. What you typed stays.'],
      ['Go to the header fields'],
    ])
    assert.equal(await run(`$t.status()`), 'Sign-in needed')
    await run(`document.querySelector('.mcpi-pane .mcpi-res .mcpi-btn').click(); true`)
    assert.deepEqual(
      await run(`[$s.fold().open, document.activeElement === document.querySelectorAll('.mcpi-token input:not([type=checkbox])')[1], $t.field('text').value]`),
      [true, true, 'hi'],
    )

    await fresh()
    await at('/pinned-plain/')
    await until(`document.querySelector('.mcpi-status')?.dataset.state === 'connected'`)
    await openTool('echo', { text: 'hi' })
    plain.ended = true
    await pressRun()
    await until(`$s.panel()`)
    /* Under it only what the server itself answered: there is no sign-in on the page to send the person to. */
    assert.deepEqual(await run(`$s.panel()`), ['This request needs a sign-in.', 'alert', ['HTTP 401'], ['{"error":"invalid_token"}'], [], []])
    assert.deepEqual(await run(`[$t.status(), $s.fold().hidden]`), ['Sign-in needed', true])
  })

  await suite.test('a sign-in that came back and did not go through says why, and does not only ask for one again (en, ko)', async () => {
    const refused = { error: 'unauthorized_client', error_description: 'Unauthorized: this client may not ask for a code' }
    for (const [path, status, title, words, set] of [
      ['/en/', 'Sign-in needed', 'step 8, First MCP request.', 'The MCP server still answered 401 with the new token.', () => (lab.refusesTokens = true)],
      ['/ko/', '인증 필요', '8단계 첫 MCP 요청', '새 토큰으로도 MCP 서버가 401로 응답했어요.', () => (lab.refusesTokens = true)],
      ['/en/', 'Failed', 'step 7, Token exchange.', 'answered 500.', () => (lab.failsWith = 'Unauthorized')],
      ['/ko/', '연결 실패', '7단계 토큰 교환', '500으로 응답했어요.', () => (lab.failsWith = 'Unauthorized')],
      ['/en/', 'Failed', 'step 6, Back from authorization.', 'unauthorized_client. Unauthorized: this client', () => (lab.refusesWith = refused)],
    ] as [string, string, string, string, () => void][]) {
      await fresh()
      await openLab(path)
      set()
      await pressSignIn()
      await until(
        `document.querySelector('.mcpi-main .mcpi-dbg-notice')?.innerText.includes(${JSON.stringify(words)}) && !/[?&](code|error)=/.test(location.search)`,
      )
      await run(HELPERS + ';' + PAGE)
      const [shown, says, arrival, buttons] = await run(
        `[document.querySelector('.mcpi-main .mcpi-dbg-notice').innerText, $t.status(), document.querySelector('.mcpi-arrival').hidden, $s.buttons().length]`,
      )
      assert.ok(shown.includes(title), shown)
      /* The button to sign in with is still there, under it. */
      assert.deepEqual([says, arrival, buttons > 0], [status, true, true], path + title)
    }
  })

  await suite.test('a link opened with a sign-in that ran out asks for one, with its button, as at the first visit', async () => {
    await signIn()
    lab.expire()
    lab.refreshTokens.clear()
    await run(`(() => {
      const key = 'mcpi:tokens:' + ${JSON.stringify(labUrl())}
      const { refresh_token: gone, ...kept } = JSON.parse(sessionStorage.getItem(key))
      sessionStorage.setItem(key, JSON.stringify(kept))
    })()`)
    await openLab('/en/', '')
    await until(`$s.notice() && $s.notice()[0] === 'mcpi-arrival is-auth'`)
    assert.deepEqual(await run(`[$t.status(), $s.notice()[2], $s.notice()[4]]`), [
      'Sign-in needed',
      ['This server asks for a sign-in.'],
      ['Connect with OAuth (PKCE)'],
    ])
  })

  await suite.test('Sign in again, pressed while signed in, goes to the authorization page and comes back with a new sign-in', async () => {
    await signIn()
    const first = await run(`$s.kept(${JSON.stringify(labUrl())}).access_token`)
    await run(`$s.press()`)
    assert.deepEqual(await run(`$s.buttons()`), ['Sign in again', 'Sign out'])
    await pressSignIn()
    await eventually(() => lab.askedFor('/authorize').length > 1, 'the page to leave for the authorization page')
    await connected()
    const second = await run(`$s.kept(${JSON.stringify(labUrl())}).access_token`)
    assert.ok(second && second !== first)
    assert.deepEqual(await run(`[$t.status(), $s.fold().open]`), ['Connected', false])
  })

  await suite.test(
    'Sign in again, given up twice with the Back button: the sign-in there was goes on when its token ends, and Sign out revokes it',
    async () => {
      lab.givesSecret = true
      await signIn()
      lab.asksFirst = true
      for (const client of ['client-1', 'client-2']) {
        await run(`$s.fold().open = true; true`)
        await pressSignIn()
        await until(`document.querySelector('#allow')`)
        assert.equal(await run(`new URL(location.href).searchParams.get('client_id')`), client)
        /* A moment later, so the answer to this comes before the page goes. */
        await run(`setTimeout(() => history.back()); true`)
        await connected()
      }
      lab.expire()
      lab.asked.length = 0
      await openLab('/en/', '')
      await connected()
      assert.deepEqual(
        lab.askedFor('/token').map(({ body }) => [body.grant_type, body.client_id, body.client_secret]),
        [['refresh_token', 'client-1', 'secret-of-client-1']],
      )
      await run(`$s.fold().open = true; $s.out().click(); true`)
      await until(`$s.said().length`)
      assert.deepEqual(await run('$s.said()'), [['Signed out. The server revoked the token.', false]])
    },
  )

  await suite.test('Back to the page as it was left, in a browser that keeps it: connected with the sign-in there was, and what is typed stays', async () => {
    /*
     * Chrome keeps no such page here. It never leaves for the authorization page, so it stands as Safari brings it back, and is told so.
     * A moment after that Safari empties the fields that browsers are not to fill in, but for one with a value in its markup.
     */
    const leaveAndComeBack = async (persisted: boolean, press = pressSignIn) => {
      lab.staysAway = true
      lab.asked.length = 0
      await run(`$s.fold().open = true; true`)
      await press()
      await eventually(() => lab.askedFor('/authorize').length > 0, 'the page to leave for the authorization page')
      await until(`$t.status() === 'Sign-in needed'`)
      await run(`(() => {
        dispatchEvent(new PageTransitionEvent('pageshow', { persisted: ${persisted} }))
        if (${persisted}) for (const field of document.querySelectorAll('input[autocomplete=off]')) field.value = field.defaultValue
      })()`)
    }
    const limit = `document.querySelectorAll('.mcpi-limits input')[1]`
    const saveLimits = `document.querySelector('.mcpi-limits').requestSubmit(); true`
    const keptLimits = () => run(`localStorage.getItem('mcpi:v2').match(/"timeouts":{[^}]*}/)?.[0]`)
    await signIn()
    await run(`$t.set(${limit}, '5'); ${saveLimits}`)
    await until(`$t.status() === 'Connected'`)
    await openTool('echo', { text: 'typed before' })
    const token = await run(`$s.kept(${JSON.stringify(labUrl())}).access_token`)
    await leaveAndComeBack(true)
    await until(`$t.status() === 'Connected'`)
    assert.equal(await run(`$s.kept(${JSON.stringify(labUrl())}).access_token`), token)
    assert.equal(await run(`$t.field('text').value`), 'typed before')
    assert.equal(lab.askedFor('/authorize').length, 1, 'it does not leave again')
    /* What the server has set for it is still in its field, so saving again keeps it. */
    assert.equal(await run(`${limit}.value`), '5')
    await run(saveLimits)
    await until(`$t.status() === 'Connected'`)
    assert.equal(await keptLimits(), '"timeouts":{"request":5000}')
    /* Shown for the first time, a page has nothing to go back to. */
    await leaveAndComeBack(false)
    await pause(300)
    assert.equal(await run('$t.status()'), 'Sign-in needed')
    /* With no sign-in from before, the button is there to press again. */
    await fresh()
    await openLab()
    await leaveAndComeBack(true)
    await pause(300)
    assert.deepEqual(await run(`[$t.status(), $s.buttons()]`), ['Sign-in needed', ['Connect with OAuth (PKCE)']])
    /* One that lets anybody connect, and asked for a sign-in for a call alone, is connected as it was. */
    await fresh()
    lab.asksOnlyFor = 'tools/call'
    await at('/en/?u=' + labUrl())
    await until(`$t.status() === 'Connected'`)
    await openTool('echo', { text: 'hi' })
    await pressRun()
    await until(`$s.panel()`)
    await leaveAndComeBack(true, async () => void (await run(`document.querySelector('.mcpi-pane .mcpi-res .mcpi-btn').click(); true`)))
    await until(`$t.status() === 'Connected'`)
    assert.equal(await run(`$t.field('text').value`), 'hi')
    /* What was set aside for the way back goes with the card of its server. */
    const setAside = `sessionStorage.getItem('mcpi:tool')`
    assert.match(String(await run(setAside)), /"text":"hi"/)
    await run(`document.querySelector('.mcpi-card-wrap .mcpi-remove').click(); true`)
    assert.equal(await run(setAside), null)
  })

  await suite.test('a server that lets anybody connect and asks for a sign-in only for a call: its button signs in, in English and Korean', async () => {
    for (const [path, title, next, button] of [
      ['/en/', 'This request needs a sign-in.', 'Sign in, then run it once more. What you typed stays.', 'Connect with OAuth (PKCE)'],
      ['/ko/', '이 요청은 인증이 필요해요.', '인증한 뒤 한 번 더 실행해 주세요. 적은 값은 남아 있어요.', 'OAuth로 연결 (PKCE)'],
    ]) {
      await fresh()
      await width(360)
      lab.asksOnlyFor = 'tools/call'
      await at(path + '?u=' + labUrl())
      await until(`document.querySelector('.mcpi-status')?.dataset.state === 'connected'`)
      await openTool('echo', { text: 'hi' })
      await pressRun()
      await until(`$s.panel()`)
      const [head, , , , notes, buttons] = await run(`$s.panel()`)
      assert.deepEqual([head, notes, buttons], [title, [next], [button]])
      assert.deepEqual(await run(`$s.wide('.mcpi-pane .mcpi-res')`), [])
      /* The longest status beside the logging level: Reconnect is whole at the end of the row. */
      assert.ok(
        await run(
          `document.querySelector('.mcpi-top-actions').lastElementChild.getBoundingClientRect().right <= document.querySelector('.mcpi-top').getBoundingClientRect().right`,
        ),
      )
      assert.equal(lab.askedFor('/authorize').length, 0)
      await run(`document.querySelector('.mcpi-pane .mcpi-res .mcpi-btn').click(); true`)
      await eventually(() => lab.askedFor('/authorize').length > 0, 'the page to leave for the authorization page')
      await connected()
      await until(`$t.field('text') && $t.field('text').value === 'hi'`)
      await pressRun()
      await until(`$t.out().includes('hi') && !$s.panel()`)

      /* Nothing was refused since the page came back. Signing in again leaves for the authorization page all the same, and comes back signed in. */
      await run(`$s.press()`)
      await pressSignIn()
      await eventually(() => lab.askedFor('/authorize').length > 1, 'the page to leave to sign in again')
      await connected()
      await openTool('echo', { text: 'hi' })
      await pressRun()
      await until(`$t.out().includes('hi') && !$s.panel()`)

      /* Its sign-in ends, and is done again the same way. */
      endSignIn()
      await pressRun()
      await until(`$s.panel()`)
      const before = lab.askedFor('/authorize').length
      await run(`document.querySelector('.mcpi-pane .mcpi-res .mcpi-btn').click(); true`)
      await eventually(() => lab.askedFor('/authorize').length > before, 'the page to leave a second time')
      await connected()
    }
  })

  await suite.test('signed out while Run waits for the connection: nothing connects again, and the tool is not run', async () => {
    await signIn()
    await openTool('echo', { text: 'hi' })
    const held = lab.hold('/lab-mcp')
    await run(`$t.button('Reconnect').click(); true`)
    await held.reached
    await pressRun()
    await run(`$s.fold().open = true; $s.out().click(); true`)
    const before = sentToLab('server/discover') + sentToLab('initialize')
    held.letGo()
    await until(`/Cancelled/.test(document.querySelector('.mcpi-pane .mcpi-res')?.textContent || '')`)
    await new Promise((done) => setTimeout(done, 500))
    assert.deepEqual([sentToLab('server/discover') + sentToLab('initialize') - before, sentToLab('tools/call')], [0, 0])
    assert.notEqual(await run(`document.querySelector('.mcpi-status').dataset.state`), 'connected')
  })

  await suite.test('a sign-in given up with Reconnect does not take the page away when its server answers after all', async () => {
    lab.asksOnlyFor = 'notifications/initialized'
    await openLab()
    await until(`$s.seen(${signInButton})`)
    const held = lab.hold('/.well-known/oauth-authorization-server/lab-as')
    await pressSignIn()
    await held.reached
    lab.asksOnlyFor = 'nothing'
    await run(`$t.button('Reconnect').click(); true`)
    await until(`document.querySelector('.mcpi-status')?.dataset.state === 'connected'`)
    held.letGo()
    await new Promise((done) => setTimeout(done, 1000))
    assert.equal(lab.askedFor('/authorize').length, 0)
    assert.equal(await run('location.pathname'), '/en/')
  })

  await suite.test('a token that ran out is refreshed once when the page opens the server again, with no sign-in', async () => {
    await signIn()
    lab.expire()
    lab.asked.length = 0
    await at('/en/?u=' + labUrl())
    await until(`document.querySelector('.mcpi-status')?.dataset.state === 'connected'`)
    assert.deepEqual([lab.askedFor('/token').map((request) => request.body.grant_type), lab.askedFor('/authorize').length], [['refresh_token'], 0])
  })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

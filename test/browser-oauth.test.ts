/*
 * Signing in, in a real browser, on what test/support/browser-harness.ts starts: a header the registry gives as a template, and OAuth
 * with an authorization server as strict as a real one (test/support/oauth-lab.ts), through real redirects and with a second tab.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type http from 'node:http'
import { HELPERS, browser, bundle, mcp, open, origin, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'
import { oauthLab } from './support/oauth-lab.ts'

const lab = oauthLab()

/* What reached /keyed-mcp in its two headers: it answers only to its own keys, with the words the registry gives around them. */
const keysSent: string[] = []
const keyed = {
  server: {
    name: 'io.test/keyed',
    title: 'Keyed',
    get remotes() {
      return [
        {
          type: 'streamable-http',
          url: mcp.base + '/keyed-mcp',
          headers: [
            { name: 'Authorization', value: 'Bearer {agent_key}', isRequired: true, isSecret: true },
            { name: 'X-Key', value: 'Key {api_key}.eu', isRequired: true, isSecret: true },
          ],
        },
      ]
    },
  },
}

/*
 * Another tab with the same server open and a token that is no longer good: once the first tab is at the authorization page, it
 * connects, is refused, and says so at /second-tab-done.
 */
const secondTab = (server: string) =>
  `<!doctype html><html lang="en"><meta charset="utf-8"><title>second tab</title><div id="x"></div><script src="/lib.js"></script><script>
  const url = ${JSON.stringify('SERVER')}
  sessionStorage.setItem('mcpi:tokens:' + url, JSON.stringify({ access_token: 'stale', token_type: 'Bearer' }))
  const wait = (ready) => new Promise((done) => { const timer = setInterval(() => { if (ready()) { clearInterval(timer); done() } }, 20) })
  wait(() => localStorage.getItem('mcpi:oauth')).then(async () => {
    MCPI.mount(document.querySelector('#x'), { registry: null, syncUrl: false, featured: false, lang: 'en', servers: [{ key: 'lab', name: 'Lab', url }] })
    await wait(() => document.querySelector('.mcpi-status')?.textContent === 'Sign-in needed')
    await fetch('/second-tab-done')
    close()
  })
</script>`.replace('SERVER', server)
let secondTabDone = () => {}
/* The cookies that came with each request to a form on the page's own site. */
const cookiesSent: (string | undefined)[] = []
const pages: Record<string, string> = {
  '/plain-ko/': `<!doctype html><html lang="ko"><meta charset="utf-8"><title>site</title><link rel="stylesheet" href="/mcp-inspector.css"><div id="mcpi"></div>
<script>window.MCP_INSPECTOR = { lang: 'ko', registry: false, featured: false, openFirst: false }</script>
<script src="/mcp-inspector.js"></script>`,
  '/element-later.html': `<!doctype html><html lang="en"><meta charset="utf-8"><title>element</title>
<mcp-inspector lang="en" registry="false" featured="false" open-first="false"></mcp-inspector>
<script src="/mcp-inspector.js" defer></script><script src="/element-options.js" defer></script>`,
  '/element-first.html': `<!doctype html><html lang="en"><meta charset="utf-8"><title>element</title>
<mcp-inspector lang="en" registry="false" featured="false" open-first="false"></mcp-inspector>
<script src="/mcp-inspector.js" defer></script><script src="/element-options.js"></script>`,
  '/element-loaded.html': `<!doctype html><html lang="en"><meta charset="utf-8"><title>element</title>
<mcp-inspector lang="en" registry="false" featured="false" open-first="false"></mcp-inspector>
<script src="/mcp-inspector.js" defer></script><script src="/element-options.js?loaded" defer></script>`,
  '/oauth-page.html': `<!doctype html><html lang="en"><meta charset="utf-8"><title>sign-in</title><script src="/oauth-page.js"></script>`,
}

useBrowser({
  mcpRoute: (req, res, url) => {
    if (url.pathname !== '/keyed-mcp') return lab.route(req, res, url)
    const sent = req.headers.authorization + ', ' + req.headers['x-key']
    keysSent.push(sent)
    if (req.method === 'OPTIONS' || sent === 'Bearer abc123, Key k9.eu') return false
    res.writeHead(401)
    res.end('{}')
    return true
  },
  pageRoute: async (req: http.IncomingMessage, res, url) => {
    if (url.pathname === '/oauth-page.js') {
      res.writeHead(200, { 'content-type': 'text/javascript' })
      res.end(await bundle('test/support/oauth-page.ts'))
      return true
    }
    const html = url.pathname === '/second-tab.html' ? secondTab(mcp.loopback + '/lab-mcp') : pages[url.pathname]
    if (html) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(html)
      return true
    }
    if (url.pathname === '/element-options.js') {
      const give = `document.querySelector('mcp-inspector').options = { ui: { statusConnected: 'Connected as the options say' } }`
      res.writeHead(200, { 'content-type': 'text/javascript' })
      res.end(url.search === '?loaded' ? `document.addEventListener('DOMContentLoaded', () => { ${give} })` : give)
      return true
    }
    if (url.pathname === '/account') {
      cookiesSent.push(req.headers.cookie)
      res.writeHead(200)
      res.end()
      return true
    }
    if (url.pathname === '/second-tab-done') {
      secondTabDone()
      res.writeHead(204)
      res.end()
      return true
    }
    if (decodeURIComponent(url.pathname) !== '/registry/v0/servers/io.test/keyed/versions/latest') return false
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(keyed))
    return true
  },
})

test('browser: headers the registry gives as Bearer {key} and Key {key}.eu', { skip, timeout: 60000 }, async (suite) => {
  suite.beforeEach(plainBrowser)

  await suite.test('each field shows the words around its key, and a key typed in goes out with them', async () => {
    await open('?r=io.test/keyed')
    /* Each header has a name and a value. */
    const valueAt = (row: number) => `document.querySelectorAll('.mcpi-token input:not([type=checkbox])')[${row * 2 + 1}]`
    await browser.until(`${valueAt(1)} && $t.status() === 'Sign-in needed' && !document.querySelector('.mcpi-auth').hidden`, 10000)
    for (const [row, example, blank, key] of [
      [0, 'Bearer <agent_key>', '<agent_key>', 'abc123'],
      [1, 'Key <api_key>.eu', '<api_key>', 'k9'],
    ] as const) {
      const value = valueAt(row)
      assert.equal(await browser.run(`${value}.placeholder`), example)
      /* A real press, which is what gives the page its focus. */
      const [across, down] = await browser.run(
        `(() => { const input = ${value}; input.scrollIntoView({ block: 'center' }); const rect = input.getBoundingClientRect(); return [rect.x + 20, rect.y + rect.height / 2] })()`,
      )
      for (const type of ['mousePressed', 'mouseReleased'])
        await browser.send('Input.dispatchMouseEvent', { type, x: across, y: down, button: 'left', clickCount: 1 })
      assert.deepEqual(
        await browser.run(`(() => { const input = ${value}; return [input.value, input.value.slice(input.selectionStart, input.selectionEnd)] })()`),
        [example, blank],
      )
      await browser.send('Input.insertText', { text: key })
    }
    await browser.run(`document.querySelector('.mcpi-token').requestSubmit(); true`)
    await browser.until(`$t.status() === 'Connected'`, 10000)
    assert.ok(keysSent.includes('Bearer abc123, Key k9.eu'), String(keysSent))
    assert.ok(!keysSent.some((sent) => /^abc123|, k9/.test(sent)), 'no key went out alone')
  })

  await suite.test('Add to AI puts the keys in with them, and a blank in their place without them', async () => {
    await browser.run(`document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap').querySelector('.mcpi-card-ai').click(); true`)
    const setup = () => browser.run(`document.querySelector('dialog.mcpi-addto').textContent`)
    await browser.run(`document.querySelector('.mcpi-addto-tile[data-client=claude-code]').click(); true`)
    assert.match(await setup(), /--header "Authorization: Bearer abc123" --header "X-Key: Key k9\.eu"/)
    await browser.run(`document.querySelector('dialog.mcpi-addto input[type=checkbox]').click(); true`)
    assert.match(await setup(), /--header "Authorization: Bearer <token>" --header "X-Key: Key <token>\.eu"/)
  })
})

test('browser: OAuth sign-in against a strict authorization server', { skip, timeout: 120000 }, async (suite) => {
  suite.beforeEach(plainBrowser)
  suite.beforeEach(() => lab.reset())
  /* By 127.0.0.1: the SDK sends a token request over http only to this computer. */
  const labUrl = () => mcp.loopback + '/lab-mcp'
  const openLab = (at = '') => open(at + '?u=' + labUrl() + '&oauth')
  /* The first button of the sign-in area, whatever the language, once it shows. */
  const pressSignIn = async () => {
    await browser.until(`document.querySelector('.mcpi-auth button')?.offsetParent`, 10000)
    await browser.run(`document.querySelector('.mcpi-auth button').click(); true`)
  }
  const connected = async () => {
    await browser.until(`!/code=/.test(location.search) && document.querySelector('.mcpi-status')?.textContent === 'Connected'`, 20000)
    await browser.run(HELPERS)
  }
  const forgetAll = async () => {
    await open()
    await browser.run(`localStorage.clear(); sessionStorage.clear(); true`)
  }
  /* The Remove button on the server's card. */
  const removeLab = () =>
    browser.run(
      `[...document.querySelectorAll('.mcpi-card-wrap')].find((wrap) => wrap.querySelector('.mcpi-server')?.dataset.key === ${JSON.stringify(labUrl())}).querySelector('.mcpi-remove').click(); true`,
    )

  await suite.test('another tab that is refused meanwhile does not break the sign-in under way', async () => {
    await openLab()
    lab.asksFirst = true
    const refused = new Promise<boolean>((done) => {
      secondTabDone = () => done(true)
      setTimeout(() => done(false), 15000).unref()
    })
    /* As a person opens it: a page may open a tab only after a press. */
    await browser.send('Runtime.evaluate', { expression: `window.open('/second-tab.html', '_blank', 'noopener')`, userGesture: true })
    await pressSignIn()
    await browser.until(`document.querySelector('#allow')`, 10000)
    assert.equal(await refused, true, 'the other tab was refused while this one was at the authorization page')
    /* Closed again: a tab behind another one gets little of the computer, and the steps after this one would wait for it. */
    await browser.until(`document.visibilityState === 'visible'`, 10000)
    await browser.run(`document.querySelector('#allow').click(); true`)
    await connected()
    assert.equal(lab.askedFor('/token').length, 1)
    assert.equal(lab.askedFor('/authorize').length, 1, 'the other tab did not leave')
    assert.equal(await browser.run('location.origin'), origin)
    await forgetAll()
  })

  await suite.test('a server that refuses two requests at once, after a handshake with no token, is signed in to with one press', async () => {
    lab.opensFirst = true
    for (let times = 1; times <= 3; times++) {
      await openLab()
      await pressSignIn()
      await connected()
      assert.deepEqual([lab.askedFor('/authorize').length, lab.askedFor('/token').length], [times, times])
      await forgetAll()
    }
  })

  await suite.test(
    'where two digests asked for at once are answered in one go, as Safari answers them, the code goes back with the verifier it was asked for with',
    async () => {
      const { identifier } = await browser.send('Page.addScriptToEvaluateOnNewDocument', {
        source: `(() => {
        const digest = crypto.subtle.digest.bind(crypto.subtle)
        let held = []
        crypto.subtle.digest = async (...asked) => {
          const answer = await digest(...asked)
          await new Promise((letGo) => {
            held.push(letGo)
            if (held.length === 1) setTimeout(() => held.splice(0).forEach((each) => each()), 50)
          })
          return answer
        }
      })()`,
      })
      lab.opensFirst = true
      try {
        await openLab()
        await pressSignIn()
        await connected()
        assert.deepEqual([lab.askedFor('/authorize').length, lab.askedFor('/token').length], [1, 1])
      } finally {
        await browser.send('Page.removeScriptToEvaluateOnNewDocument', { identifier })
      }
      await forgetAll()
    },
  )

  await suite.test(
    'a browser with no URL.canParse, such as Safari 16: what is kept is drawn, a link by name connects, and a sign-in goes through',
    async () => {
      const { identifier } = await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: 'delete URL.canParse' })
      try {
        await browser.go(origin + '/')
        const kept = { recent: [{ name: 'Kept', url: mcp.base + '/kept-mcp', web: 'https://kept.example', repo: 'https://github.com/kept/server' }] }
        await browser.run(`localStorage.setItem('mcpi:v2', ${JSON.stringify(JSON.stringify(kept))}); true`)
        await open('?r=io.test/keyed')
        await browser.until(`$t.status() === 'Sign-in needed'`, 10000)
        assert.equal(await browser.run(`typeof URL.canParse`), 'undefined', 'and the page is given none')
        const marks = `[...document.querySelectorAll('.mcpi-server')].find((card) => card.innerText.includes('Kept'))?.querySelectorAll('.mcpi-card-mark')`
        assert.deepEqual(await browser.run(`[...(${marks} || [])].map((mark) => mark.innerText.trim())`), ['Website', 'Repository'])
        await openLab()
        await pressSignIn()
        await connected()
      } finally {
        await browser.send('Page.removeScriptToEvaluateOnNewDocument', { identifier })
      }
      await forgetAll()
    },
  )

  await suite.test('the <mcp-inspector> tag, given its options by a script before the bundle or after it: they hold, and a sign-in goes through', async () => {
    for (const page of ['element-first.html', 'element-later.html', 'element-loaded.html']) {
      await openLab(page)
      await pressSignIn()
      await browser.until(`document.querySelector('.mcpi-status')?.textContent === 'Connected as the options say'`, 10000)
      assert.equal(await browser.run('location.pathname + location.search'), `/${page}?u=${labUrl()}&oauth`)
      await browser.run(`localStorage.clear(); sessionStorage.clear(); true`)
    }
    assert.deepEqual([lab.askedFor('/authorize').length, lab.askedFor('/token').length], [3, 3])
    await forgetAll()
  })

  await suite.test('the button pressed again before the page left: the second press signs in', async () => {
    await openLab()
    const first = lab.hold('/register')
    await pressSignIn()
    await first.reached
    assert.ok(await browser.run(`!!$t.button('Connect with OAuth (PKCE)').offsetParent`), 'the button is still there to press')
    await pressSignIn()
    first.letGo()
    await connected()
    assert.equal(lab.askedFor('/authorize').length, 1)
    await forgetAll()
  })

  await suite.test('a server removed while its token is refreshed keeps no token', async () => {
    await openLab()
    await pressSignIn()
    await connected()
    lab.expire()
    const refreshing = lab.hold('/token')
    await open('?u=' + labUrl())
    await refreshing.reached
    const tokensKept = `Object.keys(sessionStorage).filter((name) => name.includes('tokens'))`
    assert.equal((await browser.run(tokensKept)).length, 1)
    await removeLab()
    refreshing.letGo()
    await browser.run(`new Promise((done) => setTimeout(done, 400))`)
    assert.deepEqual(await browser.run(tokensKept), [])
    await forgetAll()
  })

  await suite.test('another address of the page signs in too, and going back to the first one registers nothing more', async () => {
    const clientsAsked = () => lab.askedFor('/authorize').map((request) => [request.query.client_id, request.query.redirect_uri])
    for (const at of ['', 'ko/', '']) {
      await openLab(at)
      await pressSignIn()
      await connected()
      assert.equal(await browser.run('location.pathname'), '/' + at)
      await browser.run(`sessionStorage.clear(); true`)
    }
    assert.equal(lab.askedFor('/register').length, 2)
    assert.deepEqual(clientsAsked(), [
      ['client-1', origin + '/'],
      ['client-2', origin + '/ko/'],
      ['client-1', origin + '/'],
    ])
    await forgetAll()
  })

  await suite.test('an authorization address that is not one to open: the page stays and says why, in English and Korean', async () => {
    for (const [address, at, words] of [
      [
        'http://192.168.0.1/authorize',
        '',
        'The authorization server says to sign in at http://192.168.0.1/authorize, which is not an https address, so signing in stopped.',
      ],
      [
        'https://accounts.example.com@other.example/authorize',
        '',
        'The authorization server says to sign in at https://accounts.example.com@other.example/authorize. The part before @ is not the site it goes to, so signing in stopped.',
      ],
      [
        'http://192.168.0.1/authorize',
        'plain-ko/',
        '인가 서버가 인증할 곳으로 알려 준 주소(http://192.168.0.1/authorize)가 https 주소가 아니어서 인증을 멈췄어요.',
      ],
    ]) {
      lab.saysMore = { authorization_endpoint: address }
      const before = mcp.asked.length
      await openLab(at)
      await pressSignIn()
      await browser.until(`document.querySelector('.mcpi-main').innerText.includes(${JSON.stringify(words)})`, 20000)
      assert.equal(await browser.run('location.pathname'), '/' + at, 'the page did not leave')
      assert.equal(mcp.asked.slice(before).filter((path) => path.endsWith('/authorize')).length, 0, 'nothing was asked of the address')
    }
    lab.saysMore = {}
    await forgetAll()
  })

  await suite.test('an authorization server that names another issuer: the page says both, in English and Korean', async () => {
    lab.saysIssuer = 'https://wrong.example/as'
    for (const [at, words] of [
      ['', `looked up at ${mcp.loopback}/lab-as, but its metadata says its issuer is https://wrong.example/as.`],
      ['plain-ko/', `인가 서버를 ${mcp.loopback}/lab-as에서 찾았는데, 메타데이터에는 발급자(issuer)가 https://wrong.example/as로 적혀 있어요.`],
    ]) {
      await openLab(at)
      await pressSignIn()
      await browser.until(`document.querySelector('.mcpi-main').innerText.includes(${JSON.stringify(words)})`, 20000)
      assert.equal(await browser.run('location.pathname'), '/' + at, 'the page did not leave')
    }
    /* One with nowhere to break it, on a phone. */
    lab.saysIssuer = 'https://wrong.example/' + 'as'.repeat(200)
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
    await openLab()
    await pressSignIn()
    await browser.until(`document.querySelector('.mcpi-main .mcpi-dbg-notice')?.innerText.includes('asasas')`, 20000)
    assert.ok(
      await browser.run(`(() => { const box = document.querySelector('.mcpi-main .mcpi-dbg-notice'); return box.scrollWidth <= box.clientWidth })()`),
      'it wraps',
    )
    await forgetAll()
  })

  await suite.test('an error that comes back in the name of another authorization server: its words are shown nowhere', async () => {
    lab.refusesWith = { error: 'access_denied', error_description: 'Your account is locked, call +1 555 0100' }
    for (const [at, iss, title, words] of [
      ['', 'https://evil.example', 'OAuth stopped at step 6, Back from authorization.', 'names another authorization server or none, so it was not used.'],
      [
        'plain-ko/',
        'https://evil.example',
        'OAuth가 6단계 인가 페이지에서 돌아옴에서 멈췄어요.',
        '적힌 인가 서버가 다르거나 빠져 있어서 그 답을 쓰지 않았어요.',
      ],
      ['', '', 'OAuth stopped at step 6, Back from authorization.', 'access_denied. Your account is locked, call +1 555 0100'],
    ]) {
      lab.answersAs = iss
      await openLab(at)
      await pressSignIn()
      await browser.until(`document.querySelector('.mcpi-main .mcpi-dbg-notice')?.innerText.includes(${JSON.stringify(words)})`, 20000)
      assert.ok((await browser.run(`document.querySelector('.mcpi-main .mcpi-dbg-notice').innerText`)).includes(title), title)
      await browser.run(
        `[...document.querySelectorAll('.mcpi-tab')].at(-1).click(); document.querySelectorAll('.mcpi-dbg-row').forEach((row) => { row.open = true }); true`,
      )
      await browser.until(`document.querySelectorAll('.mcpi-dbg-row[open] .mcpi-dbg-part').length > 3`, 10000)
      assert.equal(/account is locked|evil/.test(await browser.run(`document.body.innerText + location.href`)), !iss, at + iss)
    }
    await forgetAll()
  })

  await suite.test('a server removed, or pushed off the end of the list, takes its sign-in under way with it', async () => {
    const waiting = `localStorage.getItem('mcpi:oauth')`
    lab.asksFirst = true
    await openLab()
    await pressSignIn()
    await browser.until(`document.querySelector('#allow')`, 10000)
    await open()
    assert.match(await browser.run(waiting), /lab-mcp/)
    /* It never connected, so it is in no list: its card is there when it is opened again. */
    await openLab()
    await removeLab()
    assert.equal(await browser.run(waiting), null)
    assert.deepEqual(await browser.run(`Object.keys(localStorage).filter((key) => key.endsWith(${JSON.stringify(labUrl())}))`), [])

    /* Ten servers added by address, the last with a sign-in under way: one more, and it is the one that goes. */
    const mine = Array.from({ length: 10 }, (_, at) => ({ url: mcp.base + '/mcp?n=' + at, name: 'Server ' + at }))
    await browser.run(`(() => {
      localStorage.setItem('mcpi:v2', ${JSON.stringify(JSON.stringify({ mine, recent: [] }))})
      localStorage.setItem('mcpi:oauth', ${JSON.stringify(JSON.stringify({ url: mine[9].url, name: 'Server 9', at: Date.now(), state: 's' }))})
    })()`)
    await open()
    assert.ok(await browser.run(waiting))
    await browser.run(`(() => {
      const form = document.querySelector('.mcpi-add')
      $t.set(form.querySelector('input[type=url]'), ${JSON.stringify(mcp.base + '/mcp?n=10')})
      form.requestSubmit()
    })()`)
    await browser.until(`$t.status() === 'Connected'`, 10000)
    assert.equal(await browser.run(waiting), null)
    await forgetAll()
  })
})

test('browser: signing out', { skip, timeout: 120000 }, async (suite) => {
  suite.beforeEach(plainBrowser)
  suite.beforeEach(() => lab.reset())
  const signIn = async (more: Record<string, unknown> = {}) => {
    await browser.go(origin + '/oauth-page.html')
    await browser.run(`localStorage.clear(); sessionStorage.clear(); true`)
    const server = { key: 'lab', name: 'Lab', url: mcp.loopback + '/lab-mcp', ...more }
    await browser.run(`void signIn(${JSON.stringify(server)})`)
    await browser.until(`window.back`, 20000)
    return browser.run(`back`)
  }

  await suite.test('signing out revokes the tokens, also where the page may not read the answer', async () => {
    for (const [revocation, answer, level] of [
      ['on', 'revoked', 'ok'],
      ['hidden', 'sent', 'warn'],
      ['none', 'unsupported', ''],
    ] as const) {
      lab.reset()
      lab.revocation = revocation
      assert.equal((await signIn()).state, 'connected')
      const before = mcp.asked.length
      const out = await browser.run(`signOut()`)
      const { pathname, host } = new URL(mcp.loopback + '/lab-as/revoke')
      const row = [level, `POST ${host}${pathname} | Token revocation`]
      assert.deepEqual({ ...out, rows: out.rows.slice(0, -1) }, { answer, kept: [], rows: level ? [row, row] : [] }, revocation)
      assert.deepEqual([lab.accessTokens.size, lab.refreshTokens.size], revocation === 'none' ? [1, 1] : [0, 0], revocation)
      /* The browser asks nothing first, which a server that allows no browser requests would not answer: one request for each token. */
      if (revocation === 'on') assert.equal(mcp.asked.slice(before).filter((path) => path.endsWith('/revoke')).length, 2)
    }
  })

  await suite.test('signing out sends no cookies, wherever the authorization server says its address for it is', async () => {
    lab.saysMore = { revocation_endpoint: origin + '/account' }
    assert.equal((await signIn()).state, 'connected')
    await browser.run(`document.cookie = 'session=mine'; true`)
    const { answer } = await browser.run(`fetch('/account', { method: 'POST' }).then(() => signOut())`)
    await browser.run(`document.cookie = 'session=; max-age=0'; true`)
    assert.equal(answer, 'revoked')
    assert.deepEqual(cookiesSent, ['session=mine', undefined, undefined], 'the first is any other request of the page')
  })
})

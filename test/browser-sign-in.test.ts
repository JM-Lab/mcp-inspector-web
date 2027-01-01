/*
 * A server that asks for a token or a sign-in: header tokens, one or several, typed here or named by a link, and OAuth through a real
 * redirect and back, with a client registered on the way or made beforehand. Also what the notice and Debug say when connecting stops.
 * The authorization server is a small one in test/support/mcp-server.ts.
 * What the browser steps use is in test/support/browser-harness.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HELPERS, browser, mcp, open, origin, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'

useBrowser()

test('browser: a server that asks for a token or a sign-in', { skip, timeout: 180000 }, async (suite) => {
  suite.beforeEach(plainBrowser)

  await suite.test('a server added by address with a header token connects and is kept', async () => {
    await open()
    await browser.run(`(() => {
      const form = document.querySelector('.mcpi-add')
      $t.set(form.querySelector('input[type=url]'), ${JSON.stringify(mcp.base + '/token')})
      $t.set(form.querySelector('.mcpi-add-auth'), 'header')
      const [name, value] = form.querySelectorAll('.mcpi-add-header input:not([type=checkbox])')
      $t.set(name, 'x-test-key'); $t.set(value, 'secret')
      form.requestSubmit()
    })()`)
    await browser.until(`$t.status() === 'Connected'`)
    await open()
    const kept = await browser.run(`[...document.querySelectorAll('.mcpi-server')].map((card) => card.dataset.key)`)
    assert.ok(kept.includes(mcp.base + '/token'), 'the added server is still listed after a reload')
  })

  await suite.test('entering an empty header value puts its example in, so only the token is left to write, and the example is never sent', async () => {
    await open()
    await browser.run(
      `(() => { const form = document.querySelector('.mcpi-add'); form.querySelector('details').open = true; $t.set(form.querySelector('.mcpi-add-auth'), 'header') })()`,
    )
    const [name, value] = [0, 1].map((at) => `document.querySelectorAll('.mcpi-add-header input:not([type=checkbox])')[${at}]`)
    const state = () =>
      browser.run(`(() => { const input = ${value}; return [input.value, input.value.slice(input.selectionStart, input.selectionEnd), input.type] })()`)
    const write = (text: string) => browser.send('Input.insertText', { text })
    const leave = () => browser.run(`document.activeElement.blur(); true`)
    /* A real press: the cursor it sets comes after the focus. */
    const press = async () => {
      const { y: down } = await browser.run(`$t.middle(${value})`)
      const across = await browser.run(`${value}.getBoundingClientRect().x + 20`)
      for (const type of ['mousePressed', 'mouseReleased'])
        await browser.send('Input.dispatchMouseEvent', { type, x: across, y: down, button: 'left', clickCount: 1 })
    }
    await press()
    assert.deepEqual(await state(), ['Bearer <token>', '<token>', 'text'], 'shown, with the blank selected')
    /* Left as it was, or with only the words around the blank, it is empty again. */
    await leave()
    assert.deepEqual(await state(), ['', '', 'password'])
    await press()
    await browser.run(`document.execCommand('delete')`)
    assert.equal((await state())[0], 'Bearer ')
    await leave()
    assert.equal((await state())[0], '')
    /* Written over the blank, hidden from its first character, with the cursor kept at the end. */
    await press()
    await write('a')
    assert.deepEqual(await state(), ['Bearer a', '', 'password'])
    await write('bc')
    assert.equal((await state())[0], 'Bearer abc')
    /* Entered again, what was written stays, and the eye shows it. */
    await leave()
    await press()
    assert.deepEqual((await state()).slice(0, 2), ['Bearer abc', ''])
    await browser.run(`document.querySelector('.mcpi-add-header .mcpi-eye').click()`)
    assert.equal((await state())[2], 'text')
    await leave()
    assert.deepEqual([(await state())[0], (await state())[2]], ['Bearer abc', 'password'])
    /* A whole value pasted over the blank is not given its first word twice. */
    await browser.run(`${value}.value = ''`)
    await press()
    await write('Bearer pasted')
    assert.deepEqual(await state(), ['Bearer pasted', '', 'password'])
    /* Another header has no such word, so there is nothing to put in. */
    await leave()
    await browser.run(`${value}.value = ''; $t.set(${name}, 'x-test-key')`)
    await press()
    assert.deepEqual([await browser.run(`${value}.placeholder`), (await state())[0]], ['<token>', ''])
    await write('secret')
    assert.deepEqual(await state(), ['secret', '', 'password'])
    await leave()
    /* Safari puts the cursor where the press landed once the example is there, and tells of no click: the field became another kind meanwhile. */
    await browser.run(`${value}.value = ''; $t.set(${name}, 'Authorization')
      ${value}.addEventListener('pointerup', (event) => event.target.setSelectionRange(1, 1), { once: true })
      addEventListener('click', (event) => event.stopImmediatePropagation(), { capture: true, once: true })`)
    await press()
    assert.deepEqual(await state(), ['Bearer <token>', '<token>', 'text'], 'as Safari presses it')
    await leave()
    /* Sent with Enter, still in the field: an example left as it was goes to no server, here or in the field of one that is open. */
    await browser.run(
      `${value}.value = ''; $t.set(${name}, 'Authorization'); $t.set(document.querySelector('.mcpi-add input[type=url]'), ${JSON.stringify(mcp.base + '/token?from=example')})`,
    )
    await press()
    assert.equal((await state())[0], 'Bearer <token>')
    await browser.run(`document.querySelector('.mcpi-add').requestSubmit()`)
    await browser.until(`$t.status() === 'Sign-in needed' && !document.querySelector('.mcpi-auth').hidden`)
    const kept = () => browser.run(`String(sessionStorage.getItem('mcpi:headers'))`)
    assert.doesNotMatch(await kept(), /Bearer/)
    await browser.run(`document.querySelectorAll('.mcpi-token input:not([type=checkbox])')[1].focus()`)
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-token input:not([type=checkbox])')[1].value`), 'Bearer <token>')
    await browser.run(`document.querySelector('.mcpi-token').requestSubmit()`)
    await browser.until(`$t.status() === 'Sign-in needed'`)
    assert.doesNotMatch(await kept(), /Bearer/)
    /* Its example follows the header's name too. */
    await browser.run(`$t.set(document.querySelectorAll('.mcpi-token input:not([type=checkbox])')[0], 'x-other')`)
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-token input:not([type=checkbox])')[1].placeholder`), '<token>')
    await browser.run(`document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap').querySelector('.mcpi-remove').click(); true`)
  })

  await suite.test('the header token is hidden on screen, kept for this tab only, and the i says so', async () => {
    const card = `[...document.querySelectorAll('.mcpi-server')].find((card) => card.dataset.key === ${JSON.stringify(mcp.base + '/token')})`
    /* The same tab after a reload: the token is still there, so it connects. */
    await browser.run(`${card}.click()`)
    await browser.until(`$t.status() === 'Connected' && !document.querySelector('.mcpi-auth').hidden`)
    assert.equal(await browser.run(`JSON.stringify(Object.entries(localStorage)).includes('secret')`), false, 'the value is not in localStorage')
    assert.match(await browser.run(`sessionStorage.getItem('mcpi:headers')`), /"x-test-key":"secret"/)
    /* Dots until the eye is pressed, and again when pressed once more. */
    const value = `document.querySelectorAll('.mcpi-token input:not([type=checkbox])')[1]`
    assert.deepEqual(await browser.run(`[${value}.type, ${value}.value]`), ['password', 'secret'])
    await browser.run(`document.querySelector('.mcpi-token .mcpi-eye').click()`)
    assert.deepEqual(await browser.run(`[${value}.type, document.querySelector('.mcpi-token .mcpi-eye').title]`), ['text', 'Hide the token'])
    await browser.run(`document.querySelector('.mcpi-token .mcpi-eye').click()`)
    assert.equal(await browser.run(`${value}.type`), 'password')
    /* The i: its words as a tooltip, and on the page when pressed. */
    const info = `document.querySelector('.mcpi-auth .mcpi-label-info > .mcpi-i')`
    assert.match(await browser.run(`${info}.title`), /gone when you close this tab/)
    assert.equal(await browser.run(`document.querySelector('.mcpi-auth .mcpi-label-info > .mcpi-info-note').hidden`), true)
    await browser.run(`${info}.click()`)
    assert.equal(
      await browser.run(
        `getComputedStyle(document.querySelector('.mcpi-auth .mcpi-label-info > .mcpi-info-note')).display !== 'none' && ${info}.getAttribute('aria-expanded')`,
      ),
      'true',
    )
    /* The add form has the same field and the same i. */
    assert.equal(
      await browser.run(
        `document.querySelector('.mcpi-add-header input[aria-label="Header value"]').type + '|' + !!document.querySelector('.mcpi-add-header .mcpi-i')`,
      ),
      'password|true',
    )
    /* A new tab (nothing in sessionStorage): the server and its header name are there, the token is not, and it asks for it. */
    const tokens = await browser.run(`sessionStorage.getItem('mcpi:headers')`)
    await browser.run(`sessionStorage.removeItem('mcpi:headers')`)
    await open()
    await browser.run(`${card}.click()`)
    await browser.until(`$t.status() === 'Sign-in needed' && !document.querySelector('.mcpi-auth').hidden`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-status').dataset.state`), 'auth', 'not shown as a failure')
    assert.deepEqual(await browser.run(`[...document.querySelectorAll('.mcpi-token input:not([type=checkbox])')].map((input) => input.value)`), [
      'x-test-key',
      '',
    ])
    /* Put back, as the tab had it, for the tests that follow. */
    await browser.run(`sessionStorage.setItem('mcpi:headers', ${JSON.stringify(tokens)})`)
    await open()
  })

  /* No token, code or verifier anywhere on the page or in localStorage (tokens live in sessionStorage, by design). */
  const noSecrets = async (secrets: string[]) => {
    await browser.run(`document.querySelectorAll('.mcpi-dbg-row').forEach((row) => { row.open = true })`)
    await new Promise((resolve) => setTimeout(resolve, 100))
    const seen = await browser.run(`document.documentElement.outerHTML + JSON.stringify(Object.entries(localStorage))`)
    for (const secret of secrets) assert.ok(!seen.includes(secret), secret + ' is not on the page or in localStorage')
  }
  /* By 127.0.0.1: the SDK sends a token request over http only to this computer. */
  const addWithOauth = (path: string) =>
    browser.run(`(() => {
    const form = document.querySelector('.mcpi-add')
    $t.set(form.querySelector('input[type=url]'), ${JSON.stringify(mcp.loopback)} + ${JSON.stringify(path)})
    $t.set(form.querySelector('.mcpi-add-auth'), 'oauth')
    form.requestSubmit()
  })()`)
  const notice = `document.querySelector('.mcpi-dbg-notice:not([hidden])')?.innerText || ''`

  await suite.test('OAuth with PKCE, through a real redirect and back', async () => {
    const before = mcp.oauth.tokenCalls
    await browser.run(`(() => {
      const form = document.querySelector('.mcpi-add')
      $t.set(form.querySelector('input[type=url]'), ${JSON.stringify(mcp.loopback + '/oauth-mcp')})
      $t.set(form.querySelector('.mcpi-add-auth'), 'oauth')
      form.requestSubmit()
    })()`)
    /* The page leaves for the authorization server, which sends it back with a code. */
    await browser.until(
      `!/code=/.test(location.search) && /oauth-mcp/.test(decodeURIComponent(location.search)) && document.querySelector('.mcpi-status')?.textContent === 'Connected'`,
      20000,
    )
    assert.equal(mcp.oauth.tokenCalls, before + 1, 'the code was exchanged once')
    assert.ok(mcp.oauth.registered >= 1, 'the client registered itself')
    /* Back from signing in, the notice says how it went. */
    assert.deepEqual(await browser.run(`[document.querySelector('.mcpi-arrival').className, document.querySelector('.mcpi-arrival b').textContent]`), [
      'mcpi-arrival is-ok',
      'Connection confirmed.',
    ])
    await browser.run(HELPERS)
    assert.equal(await browser.run(`$t.count('Tools')`), 5)
    assert.equal(await browser.run(`Object.keys(sessionStorage).some((key) => key.startsWith('mcpi:tokens:'))`), true, 'tokens are in sessionStorage')
    assert.equal(await browser.run(`localStorage.getItem('mcpi:oauth')`), null, 'the pending sign-in was used up')
    /* Nothing failed, so nothing new on screen. In Debug, the OAuth flow from before and after the redirect, all eight steps done. */
    assert.equal(await browser.run(`document.querySelector('.mcpi-dbg-notice').hidden`), true)
    await browser.run(`$t.tab('Debug').click()`)
    assert.deepEqual(
      await browser.run(`[...document.querySelectorAll('.mcpi-dbg-strip [data-step]')].map((step) => step.dataset.step + ':' + step.dataset.status)`),
      ['unauth:ok', 'resource:ok', 'server:ok', 'register:ok', 'redirect:ok', 'return:ok', 'token:ok', 'ready:ok'],
    )
    assert.equal(
      await browser.run(`Object.keys(localStorage).some((key) => key.startsWith('mcpi:trip:'))`),
      false,
      'the kept sign-in was read back and removed',
    )
    await browser.run(`document.querySelector('.mcpi-dbg-pill[data-mode=log]').click()`)
    const log = await browser.run(`document.querySelector('.mcpi-dbg-log').textContent`)
    assert.match(log, /POST {3}http:\/\/127\.0\.0\.1:\d+\/oauth-as\/token .*"code":"\[REDACTED\]","code_verifier":"\[REDACTED\]"/)
    assert.match(log, /"access_token":"\[REDACTED\]"/)
    await browser.run(`document.querySelector('.mcpi-dbg-pill[data-mode=list]').click()`)
    await noSecrets(['good-token', 'code-1'])
  })

  await suite.test('removing a server takes its sign-in with it: tokens, client registration and the rest', async () => {
    /* By 127.0.0.1: the SDK sends a token request over http only to this computer. */
    const url = mcp.loopback + '/oauth-mcp'
    const kept = `[...Object.keys(localStorage), ...Object.keys(sessionStorage)].filter((key) => key.endsWith(':' + ${JSON.stringify(url)}))`
    assert.ok(
      (await browser.run(kept)).some((key: string) => key.startsWith('mcpi:tokens:')),
      'signed in before',
    )
    await browser.run(
      `[...document.querySelectorAll('.mcpi-card-wrap')].find((wrap) => wrap.querySelector('.mcpi-server')?.dataset.key === ${JSON.stringify(url)}).querySelector('.mcpi-remove').click()`,
    )
    await browser.until(`![...document.querySelectorAll('.mcpi-server')].some((card) => card.dataset.key === ${JSON.stringify(url)})`)
    assert.deepEqual(await browser.run(kept), [])
  })

  await suite.test('OAuth that cannot register: the notice says where it stopped, and its button opens Debug at that step', async () => {
    await open()
    await addWithOauth('/nodcr-mcp')
    await browser.until(`/step 4/.test(${notice})`, 10000)
    assert.match(await browser.run(notice), /OAuth stopped at step 4, Client registration\.\s*The authorization server offers no dynamic client registration/)
    assert.equal(await browser.run('location.origin'), origin, 'still on this page')
    await browser.run(`$t.button('Show in Debug').click()`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-tab.is-on').textContent.startsWith('Debug')`), true)
    assert.equal(await browser.run(`document.querySelector('.mcpi-dbg-flow').open`), true)
    assert.equal(await browser.run(`document.querySelector('.mcpi-dbg-strip [data-step=register]').dataset.status`), 'fail')
    /* The row it points at is the authorization server metadata (no registration_endpoint), opened and marked. */
    assert.match(await browser.run(`document.querySelector('.mcpi-dbg-row.is-hit').textContent`), /oauth-authorization-server\/nodcr-as/)
    assert.equal(await browser.run(`document.querySelector('.mcpi-dbg-row.is-hit').open`), true)
    /* The Debug tab carries a red mark while the connection is failed. */
    assert.equal(await browser.run(`!!document.querySelector('.mcpi-tab i.is-bad')`), true)
  })

  await suite.test('a client made beforehand: put in where registration is not offered, linked without its secret, and signed in with it', async () => {
    /* The server from the test before: its authorization server registers no clients, and the OAuth area says what to do. */
    const needed = `document.querySelector('.mcpi-client-needed')`
    await browser.until(`!${needed}.hidden`)
    assert.match(await browser.run(`${needed}.textContent`), /does not register clients by itself/)
    await browser.run(`${needed}.querySelector('.mcpi-btn').click()`)
    assert.equal(
      await browser.run(`document.querySelector('.mcpi-auth .mcpi-oauth-client').open && document.activeElement.getAttribute('aria-label')`),
      'Client ID',
    )
    /* The redirect address to register there, with its copy button. */
    assert.equal(await browser.run(`document.querySelector('.mcpi-auth .mcpi-client-redirect code').textContent`), origin + '/')
    assert.equal(await browser.run(`document.querySelector('.mcpi-auth .mcpi-client-copy').title`), 'Copy the redirect address')
    await browser.run(`(() => {
      const [id, scope, secret] = document.querySelectorAll('.mcpi-auth .mcpi-oauth-client input')
      $t.set(id, 'given-1'); $t.set(scope, 'read write'); $t.set(secret, 's3cret')
    })()`)
    /* The link carries the client ID and scope, and says a secret is needed, without it. */
    assert.match(await browser.run('location.search'), /&oauth&cid=given-1&scope=read%20write&secret$/)
    /* Signed in with it: the client ID and scope asked for, the secret sent to the token endpoint, nothing registered. */
    const registered = mcp.oauth.registered
    await browser.run(`$t.button('Connect with OAuth (PKCE)').click()`)
    await browser.until(`document.querySelector('.mcpi-status')?.textContent === 'Connected'`, 20000)
    await browser.run(HELPERS)
    assert.deepEqual([mcp.oauth.clientId, mcp.oauth.scope, mcp.oauth.clientSecret, mcp.oauth.registered], ['given-1', 'read write', 's3cret', registered])
    /* Signed in on this computer (127.0.0.1), so not shared: the link with its client is in the test after this one. */
    assert.equal(
      await browser.run(`document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap').querySelector('.mcpi-card-share').title`),
      'A server on localhost opens only on your computer, so it is not shared.',
    )
    /* Debug shows every step, the registration one as a client given here. */
    await browser.run(`$t.tab('Debug').click()`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-dbg-strip [data-step=register]').dataset.status`), 'ok')
    assert.match(
      await browser.run(`document.querySelector('.mcpi-dbg').textContent`),
      /client made beforehand, its client ID given here, no registration request/,
    )
    await noSecrets(['s3cret'])
  })

  await suite.test('a client made beforehand stays with its authorization server: another one the server names later gets nothing', async () => {
    /* The server from the test before, signed in with given-1 at its own authorization server, which is kept with the client ID. */
    const kept = `Object.keys(localStorage).filter((key) => key.includes(':client-issuer:')).map((key) => localStorage.getItem(key))`
    assert.deepEqual(await browser.run(kept), [JSON.stringify({ id: 'given-1', issuer: mcp.loopback + '/nodcr-as' })])
    /* Another tab, so no token and the secret typed again, and the server names another authorization server by now. */
    await browser.run(`sessionStorage.clear(); true`)
    mcp.oauth.moved = true
    try {
      await open('?u=' + mcp.loopback + '/nodcr-mcp&oauth&cid=given-1&scope=read%20write&secret')
      await browser.until(`document.querySelector('.mcpi-arrival.is-auth')`, 10000)
      await browser.run(`$t.set(document.querySelectorAll('.mcpi-auth .mcpi-oauth-client input')[2], 's3cret'); $t.button('Connect with OAuth (PKCE)').click()`)
      await browser.until(`/first used with/.test(${notice})`, 10000)
      const said: string = await browser.run(notice)
      assert.ok(
        said.startsWith('OAuth stopped at step 4, Client registration.') &&
          said.includes(
            `This OAuth client was first used with ${mcp.loopback}/nodcr-as, and the server now names ${mcp.loopback}/moved-as as its authorization server, so the client was not sent there. To use it with ${mcp.loopback}/moved-as, clear the client ID and type it again.`,
          ),
        said,
      )
      assert.equal(await browser.run('location.origin'), origin, 'still on this page')
      assert.deepEqual(mcp.oauth.movedAsked, [], 'the other authorization server was asked for nothing but its metadata')
      /* Debug opens at the row that says so, on the step where the client is chosen. */
      await browser.run(`$t.button('Show in Debug').click()`)
      assert.equal(await browser.run(`document.querySelector('.mcpi-dbg-strip [data-step=register]').dataset.status`), 'fail')
      assert.match(
        await browser.run(`document.querySelector('.mcpi-dbg-row.is-hit').textContent`),
        /Client registration: client made beforehand, not sent to another authorization server/,
      )
      await noSecrets(['s3cret'])
      /* The client ID cleared: what is typed after it goes to the authorization server its next sign-in finds. */
      const idField = `document.querySelector('.mcpi-auth .mcpi-oauth-client input')`
      await browser.run(`$t.set(${idField}, 'given-'); true`)
      assert.equal(((await browser.run(kept)) as string[]).length, 1, 'another client ID leaves it')
      await browser.run(`$t.set(${idField}, ''); true`)
      assert.deepEqual(await browser.run(kept), [])
      await browser.run(`$t.set(${idField}, 'given-1'); true`)
      assert.deepEqual(await browser.run(kept), [])
    } finally {
      mcp.oauth.moved = false
      mcp.oauth.movedAsked.length = 0
    }
  })

  await suite.test('a link with a client made beforehand: its client ID and scope filled in, and the secret asked for', async () => {
    /* Another tab: the client is known from the link, its secret from nowhere. */
    await browser.run(`sessionStorage.clear(); true`)
    await open('?u=' + mcp.base + '/nodcr-mcp&oauth&cid=given-1&scope=read%20write&secret')
    await browser.until(`document.querySelector('.mcpi-arrival.is-auth')`, 10000)
    assert.deepEqual(await browser.run(`[...document.querySelectorAll('.mcpi-auth .mcpi-oauth-client input')].map((input) => input.value)`), [
      'given-1',
      'read write',
      '',
    ])
    assert.equal(await browser.run(`document.querySelector('.mcpi-auth .mcpi-oauth-client').open`), true)
    assert.equal(await browser.run(`!document.querySelector('.mcpi-auth .mcpi-oauth-client .mcpi-header-empty').hidden`), true, 'the empty secret is asked for')
    assert.equal(
      await browser.run(`document.querySelector('.mcpi-arrival p').textContent`),
      'This server needs a client secret. Enter the one you were given below, then sign in.',
    )
    await browser.run(`document.querySelector('.mcpi-arrival .mcpi-btn').click()`)
    assert.equal(await browser.run(`document.activeElement.getAttribute('aria-label')`), 'Client secret')
    /* Not the "no registration" note: a client is given. */
    assert.equal(await browser.run(`document.querySelector('.mcpi-client-needed').hidden`), true)
    /* It asked for sign-in, so it has answered and can be shared, and the share popup says what its link carries. */
    await browser.run(`$t.shared(); true`)
    assert.match(await browser.run(`document.querySelector('dialog.mcpi-popup .mcpi-share-client').textContent`), /client ID and scope, which are not secrets/)
    await browser.run(`$t.unshare()`)
  })

  await suite.test('the i of the client settings says when they are needed, and folds or unfolds nothing', async () => {
    for (const [lang, words] of [
      ['en', 'Only for a server that needs a client ID made beforehand.'],
      ['ko', '미리 만든 Client ID가 필요한 서버만 채우세요.'],
    ]) {
      await browser.go(origin + '/lib.html')
      await browser.run(HELPERS)
      await browser.run(`sessionStorage.clear(); window.inst = MCPI.mount(document.querySelector('#x'), { lang: '${lang}', registry: null }); true`)
      const settings = `document.querySelector('.mcpi-add .mcpi-oauth-client')`
      const state = `(() => {
        const [info, note] = ['.mcpi-i', '.mcpi-info-note'].map((name) => ${settings}.querySelector('summary > ' + name))
        return { isOpen: ${settings}.open, isSaid: !note.hidden, expanded: info.getAttribute('aria-expanded') }
      })()`
      const press = (name: string) => browser.run(`${settings}.querySelector('${name}').click(); true`)
      await browser.run(`document.querySelector('.mcpi-add details').open = true; $t.set(document.querySelector('.mcpi-add-auth'), 'oauth'); true`)
      assert.deepEqual(await browser.run(state), { isOpen: false, isSaid: false, expanded: 'false' }, lang)
      assert.deepEqual(await browser.run(`[${settings}.querySelector('.mcpi-i').title, ${settings}.querySelector('.mcpi-info-note').textContent]`), [
        words,
        words,
      ])
      await press('.mcpi-i')
      assert.deepEqual(await browser.run(state), { isOpen: false, isSaid: true, expanded: 'true' }, lang + ': the i')
      await press('.mcpi-info-note')
      assert.deepEqual(await browser.run(state), { isOpen: false, isSaid: true, expanded: 'true' }, lang + ': its words')
      await press('.mcpi-fold-words')
      assert.deepEqual(await browser.run(state), { isOpen: true, isSaid: true, expanded: 'true' }, lang + ': the words that unfold')
      await press('.mcpi-i')
      assert.deepEqual(await browser.run(state), { isOpen: true, isSaid: false, expanded: 'false' }, lang + ': the i again')
      await browser.run(`inst.destroy(); true`)
    }
  })

  await suite.test('the client settings in Korean, and in the add form', async () => {
    await browser.go(origin + '/lib.html?u=' + mcp.loopback + '/nodcr-mcp&oauth&cid=given-1&secret')
    await browser.run(HELPERS)
    await browser.run(`sessionStorage.clear(); window.inst = MCPI.mount(document.querySelector('#x'), { lang: 'ko', registry: null }); true`)
    await browser.until(`document.querySelector('.mcpi-arrival.is-auth')`, 10000)
    assert.deepEqual(
      await browser.run(
        `[document.querySelector('.mcpi-auth .mcpi-oauth-client .mcpi-fold-words').textContent, document.querySelector('.mcpi-arrival p').textContent, document.querySelector('.mcpi-arrival .mcpi-btn').textContent]`,
      ),
      ['클라이언트 설정 (선택)', '이 서버는 Client secret이 필요해요. 받은 값을 아래 칸에 넣고 인증하세요.', 'Client secret 칸으로'],
    )
    assert.deepEqual(
      await browser.run(
        `(() => { const box = document.querySelector('.mcpi-auth .mcpi-oauth-client'); return [[...box.querySelectorAll('.mcpi-oauth-client-fields > .mcpi-lab > span:first-child')].map((label) => label.textContent), box.querySelector('.mcpi-client-copy').title] })()`,
      ),
      [['Client ID', 'Scope', 'Client secret', '리디렉션 주소 (인가 서버에 등록)'], '리디렉션 주소 복사'],
      'the field names stay as the authorization server writes them, and the redirect address is said in Korean',
    )
    /* The add form shows the same fields once OAuth is picked, and a server added with them keeps them. */
    await browser.run(`(() => {
      const form = document.querySelector('.mcpi-add')
      form.querySelector('details').open = true
      $t.set(form.querySelector('.mcpi-add-auth'), 'oauth')
    })()`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-add .mcpi-oauth-client').hidden`), false)
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
    assert.equal(
      await browser.run(
        `[...document.querySelectorAll('.mcpi-auth .mcpi-oauth-client-fields > *')].every((box) => box.getBoundingClientRect().right <= innerWidth)`,
      ),
      true,
      'on a phone the fields stay inside the page',
    )
    await browser.send('Emulation.clearDeviceMetricsOverride')
    const resetAtOnce = await browser.run(`(() => {
      const form = document.querySelector('.mcpi-add')
      $t.set(form.querySelector('input[type=url]'), ${JSON.stringify(mcp.loopback + '/nodcr-mcp?from=form')})
      const [id] = form.querySelectorAll('.mcpi-oauth-client input')
      $t.set(id, 'form-client')
      form.requestSubmit()
      return form.querySelector('.mcpi-oauth-client').hidden
    })()`)
    assert.equal(resetAtOnce, true, 'the form is reset')
    /* Adding it leaves for its authorization server: wait for the way back, so the next step does not meet the page in between. */
    await browser.until(`/[?&]code=/.test(location.search)`)
    assert.match(await browser.run(`JSON.stringify(Object.entries(localStorage))`), /form-client/)
  })

  await suite.test('a code the token endpoint refuses: stopped at the token exchange with its error, and no second trip by itself', async () => {
    const calls = mcp.oauth.tokenCalls
    await open()
    await addWithOauth('/badtoken-mcp')
    await browser.until(`location.origin === ${JSON.stringify(origin)} && /step 7/.test(${notice})`, 20000)
    await browser.run(HELPERS)
    assert.match(await browser.run(notice), /OAuth stopped at step 7, Token exchange\.\s*The server answered 400: invalid_grant/)
    assert.ok(mcp.oauth.tokenCalls > calls, 'the code was tried')
    await new Promise((resolve) => setTimeout(resolve, 500))
    assert.equal(
      await browser.run('location.origin + !/code=/.test(location.search)'),
      origin + 'true',
      'the SDK retrying sign-in by itself does not leave the page',
    )
    await browser.run(`$t.button('Show in Debug').click()`)
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-dbg-help:not([hidden])').length`), 0, 'no CORS guide link for an OAuth error')
    assert.deepEqual(await browser.run(`[...document.querySelectorAll('.mcpi-dbg-strip [data-step]')].map((step) => step.dataset.status)`), [
      'ok',
      'ok',
      'ok',
      'ok',
      'ok',
      'ok',
      'fail',
      'none',
    ])
    await noSecrets(['code-bad'])
  })

  await suite.test('a token endpoint that does not allow the browser: no answer, and the reason is CORS (the server is there)', async () => {
    await open()
    await addWithOauth('/nocors-mcp')
    await browser.until(`location.origin === ${JSON.stringify(origin)} && /is there/.test(${notice})`, 20000)
    await browser.run(HELPERS)
    assert.match(
      await browser.run(notice),
      /OAuth stopped at step 7, Token exchange\.\s*127\.0\.0\.1:\d+ is there, but does not allow requests from this page \(CORS\)/,
    )
    await browser.run(`$t.button('Show in Debug').click()`)
    assert.match(await browser.run(`document.querySelector('.mcpi-dbg-row.is-hit').textContent`), /POST \S*nocors-as\/token.*No answer/)
    assert.match(await browser.run(`document.querySelector('.mcpi-dbg-steps [data-step=token] .mcpi-dbg-help').href`), /docs\/cors\.md#blocked$/)
    await noSecrets(['code-1'])
  })

  await suite.test('a server that does not expose Mcp-Session-Id: the notice and the Debug row say the header may be hidden', async () => {
    await open('?u=' + mcp.base + '/hidden-session-mcp')
    await browser.until(`/Mcp-Session-Id/.test(${notice})`)
    assert.match(
      await browser.run(notice),
      /Connecting failed\.\s*mcp\.test:\d+ answered 400\. The server may require a session, but the browser could not read Mcp-Session-Id\..*Access-Control-Expose-Headers/,
    )
    const guide = 'https://github.com/JM-Lab/mcp-inspector-web/blob/main/docs/cors.md'
    const links = (scope: string) =>
      `[...document.querySelectorAll('${scope} .mcpi-dbg-help')].filter((link) => !link.hidden).map((link) => link.textContent + ' ' + link.href)`
    assert.deepEqual(await browser.run(links('.mcpi-dbg-notice')), ['How to fix it on the server ' + guide + '#session-id'])
    await browser.run(`$t.button('Show in Debug').click()`)
    assert.match(await browser.run(`document.querySelector('.mcpi-dbg-row.is-hit').textContent`), /notifications\/initialized.*could not read Mcp-Session-Id/)
    assert.deepEqual(await browser.run(links('.mcpi-dbg-row.is-hit')), ['How to fix it on the server ' + guide + '#session-id'])

    /* The row Show in Debug marks has its red line drawn inside it: what it holds stays clear of the line, on a computer and on a phone. */
    const insideMark = `(() => { const row = document.querySelector('.mcpi-dbg-row.is-hit'); const edge = row.getBoundingClientRect(); return [...row.querySelectorAll('*')].filter((element) => element.getClientRects().length).every((element) => { const rect = element.getBoundingClientRect(); return rect.left >= edge.left + 2 && rect.right <= edge.right - 2 }) })()`
    assert.equal(await browser.run(insideMark), true, 'clear of the line on a computer')
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 1, mobile: true })
    assert.equal(
      await browser.run(`[...document.querySelectorAll('.mcpi-dbg-notice, .mcpi-dbg-hint')].every((box) => box.scrollWidth <= box.clientWidth)`),
      true,
      'the long hint wraps on a phone',
    )
    assert.equal(await browser.run(insideMark), true, 'clear of the line on a phone, the link to the fix too')
    await browser.send('Emulation.clearDeviceMetricsOverride')

    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { lang: 'ko', registry: null, servers: [{ key: 'hidden', name: 'Hidden', url: ${JSON.stringify(mcp.base + '/hidden-session-mcp')} }], syncUrl: false }); document.querySelector('.mcpi-server').click(); true`,
    )
    await browser.until(`/Mcp-Session-Id/.test(${notice})`)
    assert.match(await browser.run(notice), /서버가 400.*읽지 못했을 수 있어요.*서버에서 고치는 법/s)
    await browser.run(`document.querySelector('.mcpi-dbg-notice:not([hidden]) button').click()`)
    assert.match(await browser.run(`document.querySelector('.mcpi-dbg-row.is-hit .mcpi-dbg-hint').textContent`), /읽지 못했을 수 있어요/)

    for (const [help, expected] of [
      [`'https://my.example/fix'`, ['https://my.example/fix#session-id']],
      ['false', []],
    ] as const) {
      await browser.go(origin + '/lib.html')
      await browser.run(HELPERS)
      await browser.run(
        `window.inst = MCPI.mount(document.querySelector('#x'), { debugHelp: ${help}, registry: null, servers: [{ key: 'hidden', name: 'Hidden', url: ${JSON.stringify(mcp.base + '/hidden-session-mcp')} }], syncUrl: false }); document.querySelector('.mcpi-server').click(); true`,
      )
      await browser.until(`/Mcp-Session-Id/.test(${notice})`)
      assert.deepEqual(
        await browser.run(
          `[...document.querySelectorAll('.mcpi-dbg-help')].filter((link) => !link.hidden && link.closest('.mcpi-dbg-notice')).map((link) => link.href)`,
        ),
        expected,
      )
    }

    await open('?u=' + mcp.base + '/mcp')
    await browser.until(`$t.status() === 'Connected'`)
    assert.equal(await browser.run(notice), '')
  })

  await suite.test('a sign-in that works before a hidden Mcp-Session-Id: every step done, and the notice still says why', async () => {
    await open()
    await addWithOauth('/hidden-mcp')
    await browser.until(`location.origin === ${JSON.stringify(origin)} && /Mcp-Session-Id/.test(${notice})`, 20000)
    await browser.run(HELPERS)
    assert.match(await browser.run(notice), /Connecting failed\.\s*127\.0\.0\.1:\d+ answered 400\..*could not read Mcp-Session-Id/)
    await browser.run(`$t.button('Show in Debug').click()`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-dbg-steps [data-step=ready]').className`), 'is-ok')
    assert.match(await browser.run(`document.querySelector('.mcpi-dbg-row.is-hit').textContent`), /notifications\/initialized.*could not read Mcp-Session-Id/)
    await noSecrets(['good-token', 'code-1'])
  })

  await suite.test('the guide link goes with the hints about CORS and headers, to its own section, and with no other', async () => {
    await browser.go(origin + '/lib.html')
    const sections = await browser.run(`(async () => {
      const url = 'https://s.example/mcp'
      const linksOf = async (requests, { reach, probe = false } = {}) => {
        let answer
        const trace = MCPI.createTrace({ url, probe, fetch: async () => { if (!answer) throw new TypeError('Failed to fetch'); return new Response('{}', { status: answer }) } })
        trace.begin({ signIn: requests.length > 1 })
        for (const [address, status, method = 'GET'] of requests) {
          answer = status
          await trace.fetch(address, { method, body: method === 'POST' ? '{"jsonrpc":"2.0","id":1,"method":"ping"}' : undefined }).catch(() => {})
        }
        await new Promise((done) => setTimeout(done, 50))
        if (reach) trace.events.filter((event) => event.type === 'http').forEach((event) => (event.reach = reach))
        const view = MCPI.debugView(trace)
        document.body.append(view.el)
        view.el.querySelectorAll('.mcpi-dbg-row').forEach((row) => (row.open = true))
        await new Promise((done) => setTimeout(done, 150))
        const found = [...new Set([...view.el.querySelectorAll('.mcpi-dbg-help')].map((link) => link.hash))]
        view.destroy()
        view.el.remove()
        return found.join()
      }
      return [
        await linksOf([[url, 0, 'POST']]),
        await linksOf([[url, 0, 'POST']], { reach: 'mixed' }),
        await linksOf([[url, 0, 'POST']], { reach: 'unreachable' }),
        await linksOf([[url, 0, 'POST']], { reach: 'local' }),
        await linksOf([[url, 500, 'POST']]),
        await linksOf([[url, 401, 'POST'], ['https://s.example/.well-known/oauth-protected-resource', 200]]),
        await linksOf([['https://s.example/.well-known/oauth-authorization-server', 0], ['https://s.example/.well-known/oauth-authorization-server', 200]]),
      ]
    })()`)
    assert.deepEqual(sections, ['#blocked', '#https', '', '#local', '', '#sign-in', '#headers'])
  })

  await suite.test('a code that comes back with a state this page did not send is not exchanged', async () => {
    const calls = mcp.oauth.tokenCalls
    await browser.run('sessionStorage.clear()')
    await open('?u=' + encodeURIComponent(mcp.base + '/oauth-mcp?from=state') + '&oauth')
    await browser.until(`$t.status() === 'Sign-in needed'`)
    mcp.oauth.swapState = true
    try {
      await browser.run(`$t.button('Connect with OAuth (PKCE)').click()`)
      /* The page leaves and comes back, with the code of a sign-in it did not start. */
      await browser.until(
        `/record of which server started it was not found/.test(document.querySelector('.mcpi-notice[role=alert]')?.textContent || '')`,
        20000,
      )
    } finally {
      mcp.oauth.swapState = false
    }
    assert.match(mcp.oauth.state, /^[0-9a-f]{32}$/, 'the page sent a state of its own')
    assert.equal(mcp.oauth.tokenCalls, calls, 'the code was not exchanged')
    assert.doesNotMatch(await browser.run('location.search'), /code=|state=/, 'and it is taken off the address')
  })

  await suite.test('&oauth shows the sign-in button and waits for a press', async () => {
    const calls = mcp.oauth.tokenCalls
    await browser.run('sessionStorage.clear()')
    await open('?u=' + mcp.base + '/oauth-mcp&oauth')
    await browser.until(`$t.status() === 'Sign-in needed'`)
    assert.equal(await browser.run(`$t.button('Connect with OAuth (PKCE)').hidden`), false)
    /* The notice says it was shared for OAuth, with its own sign-in button, and the 401 is not shown as a failure. */
    assert.deepEqual(
      await browser.run(
        `[document.querySelector('.mcpi-arrival').className, document.querySelector('.mcpi-arrival b').textContent, document.querySelector('.mcpi-arrival .mcpi-btn').textContent, document.querySelector('.mcpi-alert').hidden]`,
      ),
      ['mcpi-arrival is-auth', 'Shared as a server that uses OAuth sign-in (PKCE).', 'Connect with OAuth (PKCE)', true],
    )
    assert.deepEqual(
      await browser.run(
        `(() => { const card = document.querySelector('.mcpi-server[aria-pressed=true]'); return [document.querySelector('.mcpi-main .mcpi-status').dataset.state, card.dataset.state, getComputedStyle(card, '::before').backgroundColor === getComputedStyle(document.querySelector('.mcpi-main .mcpi-status'), '::before').backgroundColor] })()`,
      ),
      ['auth', 'auth', true],
      'waiting for sign-in, the card is in the warning color like the status, not failed',
    )
    assert.equal(await browser.run('location.origin'), origin, 'still on this page, no redirect')
    assert.equal(mcp.oauth.tokenCalls, calls)
    assert.match(await browser.run(`$t.share('link')`), /&oauth$/)
  })

  await suite.test('&h= names the header, the long form still works, and other query keys stay', async () => {
    await open('?lang=en&url=' + mcp.base + '/token&auth=header&header=x-test-key')
    await browser.until(`!document.querySelector('.mcpi-auth').hidden`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-token input:not([type=checkbox])').value`), 'x-test-key')
    assert.match(await browser.run('location.search'), /^\?lang=en&u=http:\/\/mcp\.test:\d+\/token&h=x-test-key$/, 'rewritten in the short form')
  })

  await suite.test('a link with two header names: both rows set, their empty values asked for, and both sent once filled', async () => {
    await open('?u=' + mcp.base + '/two-headers&h=x-test-key&h=x-team')
    await browser.until(`!document.querySelector('.mcpi-auth').hidden && document.querySelectorAll('.mcpi-token .mcpi-header-row').length === 2`)
    const rows = `[...document.querySelectorAll('.mcpi-token .mcpi-header-row')]`
    assert.deepEqual(await browser.run(`${rows}.map((row) => row.querySelector('input').value)`), ['x-test-key', 'x-team'])
    /* Each empty value says to put it in, and the line above names them. */
    assert.deepEqual(
      await browser.run(
        `${rows}.map((row) => !row.querySelector('.mcpi-header-empty').hidden && row.querySelectorAll('input')[1].hasAttribute('aria-invalid'))`,
      ),
      [true, true],
    )
    assert.equal(
      await browser.run(`document.querySelector('.mcpi-headers-missing').textContent`),
      'Headers with no value: x-test-key, x-team. Enter the values and save.',
    )
    assert.equal(await browser.run(`document.querySelector('.mcpi-status').dataset.state`), 'auth', 'asked for, not shown as a failure')
    /* Filled, a row stops asking; with both, they go to the server together. */
    const valueOf = (at: number) => `${rows}[${at}].querySelectorAll('input')[1]`
    await browser.run(`$t.set(${valueOf(0)}, 'secret')`)
    assert.deepEqual(
      await browser.run(`[${rows}[0].querySelector('.mcpi-header-empty').hidden, document.querySelector('.mcpi-headers-missing').textContent]`),
      [true, 'Headers with no value: x-team. Enter the values and save.'],
    )
    await browser.run(`$t.set(${valueOf(1)}, 'ops'); document.querySelector('.mcpi-token').requestSubmit()`)
    await browser.until(`$t.status() === 'Connected'`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-headers-missing').hidden`), true)
    /* The link names both headers, and holds neither value. */
    assert.match(await browser.run('location.search'), /&h=x-test-key&h=x-team$/)
    assert.doesNotMatch(await browser.run(`location.search + localStorage.getItem('mcpi:servers')`), /secret|ops/)
    /* One row has no remove button; with two, a row can be taken away. */
    assert.deepEqual(await browser.run(`${rows}.map((row) => row.querySelector('.mcpi-header-remove').hidden)`), [false, false])
    await browser.run(`${rows}[1].querySelector('.mcpi-header-remove').click()`)
    assert.deepEqual(await browser.run(`${rows}.map((row) => [row.querySelector('input').value, row.querySelector('.mcpi-header-remove').hidden])`), [
      ['x-test-key', true],
    ])
    await browser.run(`document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap').querySelector('.mcpi-remove').click(); true`)
  })

  await suite.test('the add form takes several headers, and Add to AI says which app leaves one out', async () => {
    await open()
    await browser.run(`(() => {
      const form = document.querySelector('.mcpi-add')
      form.querySelector('details').open = true
      $t.set(form.querySelector('input[type=url]'), ${JSON.stringify(mcp.base + '/two-headers?from=form')})
      $t.set(form.querySelector('.mcpi-add-auth'), 'header')
      form.querySelector('.mcpi-header-add').click()
      const [name, value, team, teamValue] = form.querySelectorAll('.mcpi-add-header input:not([type=checkbox])')
      $t.set(name, 'x-test-key'); $t.set(value, 'secret'); $t.set(team, 'x-team'); $t.set(teamValue, 'ops')
    })()`)
    /* Both rows can be taken away. */
    assert.deepEqual(
      await browser.run(`[...document.querySelectorAll('.mcpi-add-header .mcpi-header-remove')].map((button) => [button.hidden, button.title])`),
      [
        [false, 'Remove this header'],
        [false, 'Remove this header'],
      ],
    )
    /* Beside two rows, the picker keeps the height of one field and stands level with the first row's fields. */
    const level = `(() => {
      const pick = document.querySelector('.mcpi-add-auth').getBoundingClientRect()
      const first = document.querySelector('.mcpi-add-header .mcpi-header-row input:not([type=checkbox])').getBoundingClientRect()
      return [Math.round(pick.height - first.height), Math.abs(pick.top - first.top) <= 2]
    })()`
    assert.deepEqual(await browser.run(level), [0, true])
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
    assert.equal(
      await browser.run(
        `[...document.querySelectorAll('.mcpi-add-header .mcpi-header-row')].every((row) => row.scrollWidth <= row.clientWidth + 1 && row.getBoundingClientRect().right <= innerWidth)`,
      ),
      true,
      'on a phone the rows stay inside the form',
    )
    await browser.send('Emulation.clearDeviceMetricsOverride')
    await browser.run(`document.querySelector('.mcpi-add').requestSubmit()`)
    await browser.until(`$t.status() === 'Connected'`)
    /* The form is back to one Authorization row for the next server. */
    assert.deepEqual(await browser.run(`[...document.querySelectorAll('.mcpi-add-header input:not([type=checkbox])')].map((input) => input.value)`), [
      'Authorization',
      '',
    ])
    await browser.run(`document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap').querySelector('.mcpi-card-ai').click()`)
    await browser.until(`document.querySelector('.mcpi-addto')`)
    assert.match(await browser.run(`document.querySelector('.mcpi-addto-auth').textContent`), /x-test-key, x-team/)
    await browser.run(`document.querySelector('.mcpi-addto-tile[data-client=lechat]').click()`)
    await browser.until(`document.querySelector('.mcpi-addto [data-warn="one-header"]')`)
    assert.equal(
      await browser.run(`document.querySelector('.mcpi-addto [data-warn="one-header"]').textContent`),
      'Mistral Le Chat takes one header, which leaves out x-team, so this server may not work there.',
    )
    /* The note on its token names the one header it takes, not the one just said to be left out. */
    assert.deepEqual(
      await browser.run(
        `[...document.querySelectorAll('.mcpi-addto-detail .mcpi-addto-note:not([data-warn])')].map((note) => [/x-test-key/.test(note.textContent), /x-team/.test(note.textContent)])`,
      ),
      [[true, false]],
    )
    await browser.run(
      `document.querySelector('dialog.mcpi-addto, .mcpi-addto').closest('dialog').close(); document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap').querySelector('.mcpi-remove').click(); true`,
    )
  })

  await suite.test('a link for OAuth to a registry server that also takes a key is announced as OAuth', async () => {
    await open('?r=io.test/sso&oauth')
    await browser.until(`document.querySelector('.mcpi-arrival.is-auth')`, 10000)
    assert.equal(await browser.run(`document.querySelector('.mcpi-arrival b').textContent`), 'Shared as a server that uses OAuth sign-in (PKCE).')
  })

  await suite.test('a link with a client ID to a registry server that also takes a key says the client ID is in it', async () => {
    await open('?r=io.test/sso&oauth&cid=client-in-link')
    await browser.until(`$t.status() === 'Sign-in needed'`)
    assert.match(await browser.run(`$t.share('link')`), /r=io\.test\/sso&oauth&cid=client-in-link$/)
    await browser.run(`$t.share('badge'); true`)
    assert.match(await browser.run(`document.querySelector('dialog.mcpi-popup .mcpi-share-client').textContent`), /client ID and scope, which are not secrets/)
    await browser.run(`$t.unshare()`)
  })

  await suite.test('a server that answers after its token is put in shows its tool, though another server showed the same one', async () => {
    await open('?s=local')
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.pick('echo')`)
    const address = mcp.base + '/token?from=same-tools'
    await browser.run(
      `(() => { const addForm = document.querySelector('.mcpi-add'); $t.set(addForm.querySelector('input[type=url]'), ${JSON.stringify(address)}); addForm.requestSubmit() })()`,
    )
    await browser.until(`!document.querySelector('.mcpi-auth').hidden && document.querySelector('.mcpi-pane .mcpi-empty')`)
    await browser.run(
      `(() => { const [name, value] = document.querySelectorAll('.mcpi-token input:not([type=checkbox])'); $t.set(name, 'x-test-key'); $t.set(value, 'secret'); document.querySelector('.mcpi-token').requestSubmit() })()`,
    )
    await browser.until(`$t.status() === 'Connected'`)
    await browser.until(`!document.querySelector('.mcpi-pane .mcpi-empty') && !!$t.field('text')`, 4000)
    await browser.run(`document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap').querySelector('.mcpi-remove').click(); true`)
  })

  await suite.test('a header a link named, given another name before saving, is not asked for again', async () => {
    await open('?u=' + encodeURIComponent(mcp.base + '/token?from=renamed') + '&h=X-Old')
    await browser.until(`!document.querySelector('.mcpi-auth').hidden && document.querySelector('.mcpi-token input:not([type=checkbox])')?.value === 'X-Old'`)
    await browser.run(
      `(() => { const [name, value] = document.querySelectorAll('.mcpi-token input:not([type=checkbox])'); $t.set(name, 'x-test-key'); $t.set(value, 'secret'); document.querySelector('.mcpi-token').requestSubmit() })()`,
    )
    await browser.until(`$t.status() === 'Connected'`)
    assert.match(
      await browser.run('decodeURIComponent(location.search)'),
      /from=renamed&h=x-test-key$/,
      'the link names the header that is sent, and not the old one',
    )
    await browser.run(`document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap').querySelector('.mcpi-remove').click(); true`)
  })

  await suite.test('the client settings follow the server: one added again without a client shows none', async () => {
    const address = mcp.base + '/mcp?from=client-again'
    await open('?u=' + encodeURIComponent(address) + '&oauth&cid=old-client')
    await browser.until(`$t.status() === 'Connected'`)
    const shownId = `document.querySelector('.mcpi-auth .mcpi-oauth-client input').value`
    assert.equal(await browser.run(shownId), 'old-client')
    await browser.run(`document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap').querySelector('.mcpi-remove').click(); true`)
    await browser.run(
      `(() => { const form = document.querySelector('.mcpi-add'); $t.set(form.querySelector('input[type=url]'), ${JSON.stringify(address)}); form.requestSubmit() })()`,
    )
    await browser.until(`$t.status() === 'Connected'`)
    assert.equal(await browser.run(shownId), '', 'the client of the server that was taken off is not shown for the new one')
    await browser.run(`document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap').querySelector('.mcpi-remove').click(); true`)
  })

  await suite.test('the header rows in Korean', async () => {
    await browser.go(origin + '/lib.html?u=' + mcp.base + '/two-headers&h=x-test-key&h=x-team')
    await browser.run(HELPERS)
    await browser.run(`window.inst = MCPI.mount(document.querySelector('#x'), { lang: 'ko', registry: null }); true`)
    await browser.until(`document.querySelectorAll('.mcpi-token .mcpi-header-row').length === 2`)
    assert.deepEqual(
      await browser.run(
        `[document.querySelector('.mcpi-headers-missing').textContent, document.querySelector('.mcpi-token .mcpi-header-empty').textContent, document.querySelector('.mcpi-token .mcpi-header-add').textContent, document.querySelector('.mcpi-token .mcpi-header-remove').title]`,
      ),
      ['값이 빈 헤더: x-test-key, x-team. 값을 넣고 저장하세요.', '값을 넣으세요.', '헤더 추가', '이 헤더 빼기'],
    )
    assert.deepEqual(
      await browser.run(
        `[...document.querySelectorAll('.mcpi-token .mcpi-header-row:first-child input:not([type=checkbox])')].map((input) => input.getAttribute('aria-label'))`,
      ),
      ['헤더 이름', '헤더 값'],
      'a screen reader hears the fields in Korean too',
    )
    assert.deepEqual(
      await browser.run(
        `[document.querySelector('.mcpi-select'), document.querySelector('.mcpi-level'), document.querySelector('.mcpi-add input[type=url]'), document.querySelector('.mcpi-add-auth')].map((field) => field.getAttribute('aria-label'))`,
      ),
      ['항목', '로그 수준', '서버 주소', '인증 방식'],
      'and the pickers and the address field',
    )
    /* A name or a value no request can carry is marked, and is not kept as a header (sending it would fail and read as a network failure). */
    const marks = await browser.run(`(() => {
      const [name, value] = document.querySelectorAll('.mcpi-token .mcpi-header-row:first-child input:not([type=checkbox])')
      const was = name.value
      $t.set(name, 'Bad Name:')
      $t.set(value, '\uD55C\uAE00')
      name.dispatchEvent(new Event('input', { bubbles: true }))
      const marked = [name.hasAttribute('aria-invalid'), value.hasAttribute('aria-invalid')]
      $t.set(value, 'plain-0')
      value.dispatchEvent(new Event('input', { bubbles: true }))
      document.querySelector('.mcpi-token').requestSubmit()
      const kept = sessionStorage.getItem('mcpi:headers') || ''
      $t.set(name, was)
      $t.set(value, 'plain-1')
      value.dispatchEvent(new Event('input', { bubbles: true }))
      const cleared = [name.hasAttribute('aria-invalid'), value.hasAttribute('aria-invalid')]
      $t.set(value, '')
      return [marked, cleared, /Bad Name|plain-0/.test(kept)]
    })()`)
    assert.deepEqual(marks, [[true, true], [false, false], false], 'marked, and saved with it the header is left out')
    await browser.run(
      `document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap').querySelector('.mcpi-remove').click(); inst.destroy(); true`,
    )
  })

  await suite.test('a sign-in that never came back: what it left goes at the next visit, and one still waited for stays', async () => {
    const left = `Object.keys(localStorage).filter((key) => /^mcpi:(oauth$|verifier:|discovery:|state:|trip:)/.test(key)).sort()`
    const leaveAt = (minutes: number) =>
      browser.run(`(() => {
        localStorage.setItem('mcpi:oauth', JSON.stringify({ url: 'https://left.example/mcp', state: 's', at: Date.now() - ${minutes} * 60000 }))
        for (const name of ['verifier', 'discovery', 'trip']) localStorage.setItem('mcpi:' + name + ':https://left.example/mcp', '"left"')
        localStorage.setItem('mcpi:verifier:https://before.example/mcp', '"left"')
        return true
      })()`)
    await leaveAt(5)
    await open('')
    assert.deepEqual(
      await browser.run(left),
      ['discovery', 'trip', 'verifier'].map((name) => `mcpi:${name}:https://left.example/mcp`).toSpliced(1, 0, 'mcpi:oauth'),
    )
    await leaveAt(31)
    await open('')
    assert.deepEqual(await browser.run(left), [])
  })

  await suite.test('coming back from authorization with no sign-in on record says so', async () => {
    await browser.run(`localStorage.removeItem('mcpi:oauth'); true`)
    await open('?code=stray&state=x')
    await browser.until(`document.querySelector('.mcpi-notice')`, 4000)
    assert.match(await browser.run(`document.querySelector('.mcpi-notice').textContent`), /Returned from OAuth/)
    assert.equal(await browser.run('location.search'), '', 'the code is taken out of the address')
  })

  await suite.test(
    'a client secret goes in an Authorization: Basic header where the token endpoint takes it only there, and an old token is refreshed',
    async () => {
      await browser.run(`sessionStorage.clear(); true`)
      await open('?u=' + mcp.loopback + '/basic-mcp&oauth&cid=given-2&secret')
      await browser.until(`document.querySelector('.mcpi-arrival.is-auth')`, 10000)
      await browser.run(
        `$t.set(document.querySelectorAll('.mcpi-auth .mcpi-oauth-client input')[2], 'b4sic-secret'); $t.button('Connect with OAuth (PKCE)').click()`,
      )
      await browser.until(`document.querySelector('.mcpi-status')?.textContent === 'Connected'`, 20000)
      await browser.run(HELPERS)
      assert.deepEqual([mcp.oauth.clientId, mcp.oauth.clientSecret, mcp.oauth.secretBy], ['given-2', 'b4sic-secret', 'basic'])
      /* The token is no longer taken: Reconnect gets another with the refresh token, and the page never leaves to sign in. */
      const refreshed = mcp.oauth.refreshed
      mcp.oauth.expired = true
      try {
        await browser.run(`window.$stayed = true; $t.button('Reconnect').click()`)
        const deadline = Date.now() + 10000
        while (mcp.oauth.refreshed === refreshed && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50))
        assert.equal(mcp.oauth.refreshed, refreshed + 1, 'the refresh token was used once')
        await browser.until(`$t.status() === 'Connected'`, 10000)
        assert.equal(await browser.run(`window.$stayed`), true, 'the page did not leave')
        assert.equal(mcp.oauth.secretBy, 'basic', 'the refresh carried the secret the same way')
      } finally {
        mcp.oauth.expired = false
      }
      /* Neither the secret, in words or as the header carries it, nor a token is shown in Debug. */
      await browser.run(`$t.tab('Debug').click()`)
      await noSecrets(['b4sic-secret', Buffer.from('given-2:b4sic-secret').toString('base64'), 'example-refresh-1', 'good-token-2'])
    },
  )

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

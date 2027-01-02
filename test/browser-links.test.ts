/*
 * Arriving by a link: the notice that says where things stand, a tool link that fills in its form and runs nothing, an address on this
 * computer (it waits for a press, and typed in it says what the browser will ask), a server handed on to an AI app (&to=), and the address
 * of the page, kept in step or left alone.
 * What the browser steps use is in test/support/browser-harness.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HELPERS, MCP_HOST, NETWORK_HOST, PUBLIC_HOST, browser, mcp, open, origin, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'

useBrowser()

test('browser: arriving by a link', { skip, timeout: 180000 }, async (suite) => {
  suite.beforeEach(plainBrowser)

  await suite.test('an unknown registry name says so', async () => {
    await open('?r=io.test/nothing')
    await browser.until(`document.querySelector('.mcpi-notice')`)
    assert.match(await browser.run(`document.querySelector('.mcpi-notice').textContent`), /was not found in the MCP Registry/)
  })

  await suite.test('a registry entry marked deprecated is not opened, and says why', async () => {
    await open('?r=io.test/retired')
    await browser.until(`document.querySelector('.mcpi-notice')`)
    assert.match(await browser.run(`document.querySelector('.mcpi-notice').textContent`), /deprecated/)
    assert.equal(await browser.run(`document.querySelector('.mcpi-main').hidden`), true)
  })

  await suite.test('arriving by a link, a notice says where things stand; picking a card shows none', async () => {
    const notice = `[document.querySelector('.mcpi-arrival').hidden, document.querySelector('.mcpi-arrival').className, document.querySelector('.mcpi-arrival').textContent]`
    /* A server that needs nothing: connected, with what there is to try. */
    await open('?u=' + mcp.base + '/mcp?from=arrival')
    await browser.until(`$t.status() === 'Connected' && document.querySelector('.mcpi-arrival.is-ok')`)
    assert.deepEqual(await browser.run(notice), [false, 'mcpi-arrival is-ok', 'Connection confirmed.Ready to try: tools 5, prompts 1, resources 1.'])
    assert.equal(await browser.run(`document.querySelector('.mcpi-arrival').getAttribute('role')`), 'status')
    /* Closed, it stays closed for that server. */
    await browser.run(`document.querySelector('.mcpi-arrival-close').click()`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-arrival').hidden`), true)
    await browser.run(`$t.tab('Prompts').click(); $t.tab('Tools').click(); true`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-arrival').hidden`), true)
    /* Picking a card is not arriving by a link. */
    await browser.run(`document.querySelector('.mcpi-server[data-key="local"]').click()`)
    await browser.until(`$t.status() === 'Connected'`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-arrival').hidden`), true)
    /* A link that goes on to an AI app says so. */
    await open('?u=' + mcp.base + '/mcp?from=arrival-to&to=claude-code')
    await browser.until(`document.querySelector('.mcpi-arrival.is-ok')`)
    assert.match(await browser.run(`document.querySelector('.mcpi-arrival p').textContent`), /Next, the screen to add it to Claude Code opens\.$/)
    await browser.until(`document.querySelector('dialog.mcpi-addto[open]')`, 4000)
    await browser.run(`document.querySelector('dialog[open]').close(); true`)
    /* Connected again by Reconnect, the popup does not open a second time, so the notice no longer says it will. */
    await browser.run(`$t.button('Reconnect').click()`)
    await new Promise((done) => setTimeout(done, 300))
    await browser.until(`$t.status() === 'Connected'`)
    assert.doesNotMatch(await browser.run(`document.querySelector('.mcpi-arrival p')?.textContent || ''`), /Next,/)
    assert.equal(await browser.run(`document.querySelector('dialog[open]')`), null)
    /* Another server opened, then this one again: the notice of the link does not come back. */
    await browser.run(`document.querySelector('.mcpi-server[data-key="local"]').click()`)
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`[...document.querySelectorAll('.mcpi-server')].find((card) => card.dataset.key.endsWith('from=arrival-to')).click()`)
    await browser.until(`$t.status() === 'Connected'`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-arrival').hidden`), true)
    await open('?u=' + mcp.base + '/mcp?from=arrival-ai&to=ai')
    await browser.until(`document.querySelector('.mcpi-arrival.is-ok')`)
    assert.match(await browser.run(`document.querySelector('.mcpi-arrival p').textContent`), /Next, the screen to pick your AI app opens\.$/)
    await browser.run(`document.querySelector('dialog[open]')?.close(); true`)
    /* A server that cannot be reached: no arrival notice, the failure notice as before. */
    await open('?u=http://' + MCP_HOST + ':1/mcp')
    await browser.until(`$t.status() === 'Failed'`)
    assert.deepEqual(await browser.run(`[document.querySelector('.mcpi-arrival').hidden, document.querySelector('.mcpi-alert').hidden]`), [true, false])
  })

  await suite.test(
    'a link that says nothing of a sign-in, to a server that asks for one: the notice does not say it was shared as one with OAuth',
    async () => {
      for (const [query, title] of [
        ['', 'This server asks for a sign-in.'],
        ['&oauth', 'Shared as a server that uses OAuth sign-in (PKCE).'],
      ]) {
        await open('?u=' + mcp.base + '/locked?from=arrival' + query)
        await browser.until(`document.querySelector('.mcpi-arrival.is-auth')`)
        assert.equal(await browser.run(`document.querySelector('.mcpi-arrival b').textContent`), title)
        await browser.run(`localStorage.clear(); sessionStorage.clear(); true`)
      }
    },
  )

  await suite.test('arriving by a link that names headers: the notice names the empty ones, leads to them, and confirms once they are in', async () => {
    await open('?u=' + mcp.base + '/two-headers?from=arrival&h=x-test-key&h=x-team')
    await browser.until(`document.querySelector('.mcpi-arrival.is-auth')`)
    assert.deepEqual(
      await browser.run(
        `[document.querySelector('.mcpi-arrival b').textContent, document.querySelector('.mcpi-arrival p').textContent, document.querySelector('.mcpi-alert').hidden, document.querySelector('.mcpi-status').dataset.state]`,
      ),
      ['Shared as a server that needs header tokens.', 'Enter the values of x-test-key, x-team below and save. The connection is then checked.', true, 'auth'],
    )
    /* Its button goes to the first empty value. */
    await browser.run(`document.querySelector('.mcpi-arrival .mcpi-btn').click()`)
    assert.equal(
      await browser.run(`document.activeElement === document.querySelectorAll('.mcpi-token .mcpi-header-row')[0].querySelectorAll('input')[1]`),
      true,
    )
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
    assert.equal(
      await browser.run(
        `(() => { const box = document.querySelector('.mcpi-arrival'); return box.scrollWidth <= box.clientWidth + 1 && box.getBoundingClientRect().right <= innerWidth })()`,
      ),
      true,
      'on a phone the notice stays inside the page',
    )
    await browser.send('Emulation.clearDeviceMetricsOverride')
    await browser.run(`(() => {
      const [first, second] = document.querySelectorAll('.mcpi-token .mcpi-header-row')
      $t.set(first.querySelectorAll('input')[1], 'secret'); $t.set(second.querySelectorAll('input')[1], 'ops')
      document.querySelector('.mcpi-token').requestSubmit()
    })()`)
    await browser.until(`$t.status() === 'Connected' && document.querySelector('.mcpi-arrival.is-ok')`)
    await browser.run(`document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap').querySelector('.mcpi-remove').click(); true`)
  })

  await suite.test('the arrival notice in Korean', async () => {
    await browser.go(origin + '/lib.html?u=' + mcp.base + '/mcp?from=arrival-ko&to=ai')
    await browser.run(HELPERS)
    await browser.run(`window.inst = MCPI.mount(document.querySelector('#x'), { lang: 'ko', registry: null }); true`)
    await browser.until(`document.querySelector('.mcpi-arrival.is-ok')`)
    assert.deepEqual(
      await browser.run(
        `[document.querySelector('.mcpi-arrival b').textContent, document.querySelector('.mcpi-arrival p').textContent, document.querySelector('.mcpi-arrival-close').title]`,
      ),
      ['연결을 확인했어요.', '도구 5개, 프롬프트 1개, 리소스 1개를 바로 써 볼 수 있어요. 이어서 AI 앱을 고르는 화면을 열어요.', '닫기'],
    )
    await browser.run(`document.querySelector('dialog[open]')?.close(); inst.destroy(); true`)
    await browser.go(origin + '/lib.html?u=' + mcp.loopback + '/oauth-mcp&oauth')
    await browser.run(HELPERS)
    await browser.run(`sessionStorage.clear(); window.inst = MCPI.mount(document.querySelector('#x'), { lang: 'ko', registry: null }); true`)
    await browser.until(`document.querySelector('.mcpi-arrival.is-auth')`)
    assert.deepEqual(await browser.run(`[document.querySelector('.mcpi-arrival b').textContent, document.querySelector('.mcpi-arrival p').textContent]`), [
      'OAuth(PKCE) 인증이 필요한 서버로 공유되었어요.',
      '인증하면 연결을 확인해요. 돌아오면 결과를 여기서 알려 드려요.',
    ])
    await browser.run(`inst.destroy(); true`)
  })

  const shareTool = `document.querySelector('.mcpi-pane .mcpi-tool-share')`
  const popupText = (part: string) => `document.querySelector('dialog.mcpi-popup ${part}')?.textContent`
  const secretCheckOf = (name: string) => `$t.field('${name}').closest('.mcpi-field').querySelector('.mcpi-secret-check input')`
  const picked = `document.querySelector('.mcpi-pick.is-on').textContent`
  const notRun = `document.querySelector('.mcpi-pane .mcpi-out').hidden`
  const arrivalSaid = `[document.querySelector('.mcpi-arrival').className, document.querySelector('.mcpi-arrival p').textContent]`
  const arrive = async (query: string) => {
    await open(query)
    await browser.until(`$t.status() === 'Connected'`)
  }

  /* These start from an empty browser, and put back at the end what other steps left in it. */
  let keptStorage = ''

  await suite.test('a tool link: the values are shown first, and opening it fills the form and runs nothing', async () => {
    keptStorage = await browser.run(`JSON.stringify([{ ...localStorage }, { ...sessionStorage }])`)
    await browser.run(`localStorage.clear(); sessionStorage.clear()`)
    await arrive('?server=local')
    await browser.run(`$t.pick('slow'); true`)
    assert.match(await browser.run(`${shareTool}.title`), /^Tool link/)
    /* Left as it starts, nothing is carried. */
    await browser.run(`${shareTool}.click()`)
    assert.equal(await browser.run(popupText('.mcpi-share-values p')), 'No values: the link opens the tool with its form as it first appears.')
    assert.equal(await browser.run(popupText('.mcpi-share-opens')), `This link opens at ${new URL(origin).host}.`)
    assert.equal(await browser.run(`$t.share('link')`), origin + '/?s=local&tool=slow')
    await browser.run(`$t.unshare()`)

    /* Marked Secret, as it is from the start, the value stays out, and the popup says how to put it in. */
    await browser.run(`$t.set($t.field('steps'), '2'); ${shareTool}.click()`)
    assert.equal(await browser.run(popupText('.mcpi-share-marked')), 'Left out, marked Secret: steps. To put a value in the link, uncheck Secret beside it.')
    assert.equal(await browser.run(popupText('.mcpi-share-left')), undefined)
    assert.equal(await browser.run(`$t.share('link')`), origin + '/?s=local&tool=slow')
    await browser.run(`$t.unshare()`)
    await browser.run(`${secretCheckOf('steps')}.click(); ${shareTool}.click()`)
    assert.equal(await browser.run(popupText('.mcpi-share-marked')), undefined)
    assert.equal(await browser.run(popupText('.mcpi-popup-head h2')), 'Share a tool link')
    assert.match(await browser.run(popupText('.mcpi-popup-host')), /\| slow$/)
    assert.equal(await browser.run(popupText('.mcpi-share-values li')), 'steps = 2')
    const link = await browser.run(`$t.share('link')`)
    assert.equal(link, origin + '/?s=local&tool=slow&a.steps=2')
    assert.match(await browser.run(`$t.share('badge')`), /\[!\[Try slow on Local test server with MCP Inspector Web\]/)
    await browser.run(`$t.share('qr'); true`)
    assert.equal(
      await browser.run(`document.querySelector('dialog.mcpi-popup .mcpi-qr-body').offsetParent !== null`),
      true,
      'the QR card of the tool link is shown',
    )
    await browser.run(`$t.unshare()`)

    await arrive(link.slice(origin.length + 1))
    assert.equal(await browser.run(picked), 'slow')
    assert.equal(await browser.run(`$t.field('steps').value`), '2')
    assert.equal(await browser.run(notRun), true, 'nothing ran')
    assert.deepEqual(await browser.run(arrivalSaid), [
      'mcpi-arrival is-ok',
      'The values from the link are filled in on the slow tool. Check them, then press Run.',
    ])
    assert.equal(await browser.run('location.search'), '?s=local', 'the values leave the address')
    /* So they are kept, with nothing typed: they are there after another tool, and after a reload. */
    await browser.run(`$t.pick('echo'); $t.pick('slow'); true`)
    assert.equal(await browser.run(`$t.field('steps').value`), '2')
    await browser.go(origin + '/?s=local')
    await browser.run(HELPERS)
    await browser.until(`$t.status() === 'Connected' && $t.field('steps')`)
    assert.equal(await browser.run(`$t.field('steps').value`), '2')
    /* Filled once: changed after, another tool and back keeps the change, and the link is not filled in again. */
    await browser.run(`$t.set($t.field('steps'), '4'); $t.pick('echo'); $t.pick('slow'); true`)
    assert.equal(await browser.run(`$t.field('steps').value`), '4')
  })

  await suite.test('a tool link: a destructive tool is only opened, a missing one is said, and a link with no values just opens the tool', async () => {
    await arrive('?s=local&tool=wipe')
    assert.equal(await browser.run(picked), 'wipe')
    assert.equal(await browser.run(notRun), true)
    assert.deepEqual(await browser.run(arrivalSaid), ['mcpi-arrival is-ok', 'The wipe tool is open. Press Run to try it.'])
    await arrive('?s=local&tool=slow&a.renamed=hi')
    assert.deepEqual(await browser.run(arrivalSaid), ['mcpi-arrival is-ok', 'The slow tool is open. Press Run to try it.'], 'no input of that name now')
    await arrive('?s=local&tool=gone&a.text=hi')
    assert.equal(await browser.run(picked), 'echo', 'the server opens as it would alone')
    assert.equal(await browser.run(`$t.field('text').value`), '')
    assert.deepEqual(await browser.run(arrivalSaid), ['mcpi-arrival is-warn', 'This server has no tool named gone.'])
  })

  await suite.test('a text with line breaks keeps them: a default, a paste, a call put back and a tool link, at phone width too', async () => {
    const sent = async () => {
      await browser.run(`$t.run(); true`)
      await browser.until(`$t.out().includes('"text"')`)
      return JSON.parse(await browser.run(`$t.out()`))
    }
    const tags = `['text', 'note'].map((name) => $t.field(name).tagName + ':' + document.querySelectorAll('.mcpi-pane label[for="' + $t.field(name).id + '"]').length)`
    const paste = (name: string, text: string) =>
      browser.run(`(() => {
        const clipboardData = new DataTransfer()
        clipboardData.setData('text', ${JSON.stringify(text)})
        return $t.field(${JSON.stringify(name)}).dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
      })()`)
    for (const lang of ['en', 'ko']) {
      await arrive('?u=' + mcp.base + '/rich-mcp&tool=verse&lang=' + lang)
      assert.deepEqual(await browser.run(tags), ['TEXTAREA:1', 'INPUT:1'], 'only the field that needs lines has them, each with its label')
      assert.equal(await browser.run(`$t.field('text').value`), 'X:1\nT:Song\nK:C')
      assert.deepEqual(await sent(), { text: 'X:1\nT:Song\nK:C' })
    }

    /* One line is left to the browser; lines go in where the caret is. */
    assert.equal(await paste('note', 'one line\n'), true)
    assert.deepEqual(await browser.run(tags), ['TEXTAREA:1', 'INPUT:1'])
    await browser.run(`$t.set($t.field('note'), 'ad'); $t.field('note').setSelectionRange(1, 1); true`)
    assert.equal(await paste('note', 'b\r\nc'), false)
    assert.deepEqual(await browser.run(`[$t.field('note').value, document.activeElement === $t.field('note'), $t.field('note').selectionStart]`), [
      'ab\ncd',
      true,
      4,
    ])
    await browser.run(`document.querySelector('.mcpi-pane .mcpi-res').textContent = ''; true`)
    assert.deepEqual(await sent(), { text: 'X:1\nT:Song\nK:C', note: 'ab\ncd' })

    /* The call is in History before the page is left: a new form drawn sooner would show the call before it. */
    await browser.until(`document.querySelector('.mcpi-pane .mcpi-past-row code')?.textContent.includes('note')`)
    /* A new form, and the call pressed in History puts the lines back. */
    await arrive('?u=' + mcp.base + '/rich-mcp&tool=verse')
    await browser.until(`document.querySelector('.mcpi-pane .mcpi-past-row')`)
    await browser.run(`document.querySelector('.mcpi-pane .mcpi-past-row').click(); true`)
    await browser.until(`$t.field('note').value === 'ab\\ncd'`)

    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
    await arrive('?s=local&tool=echo&a.text=one%0Atwo')
    assert.deepEqual(await browser.run(`[$t.field('text').tagName, $t.field('text').value]`), ['TEXTAREA', 'one\ntwo'])
    assert.equal(await browser.run(`document.documentElement.scrollWidth <= innerWidth`), true, 'fits a phone')
    assert.equal(
      await browser.run(`(() => { const box = $t.field('text').getBoundingClientRect(); return box.right <= innerWidth && box.height > 42 })()`),
      true,
      'the lines show',
    )
  })

  await suite.test('a tool link: too long a link is refused with its length, and secrets typed into the form are left out', async () => {
    await arrive('?server=local')
    await browser.run(`$t.pick('echo'); ${secretCheckOf('text')}.click(); $t.set($t.field('text'), 'x'.repeat(600)); ${shareTool}.click()`)
    assert.match(await browser.run(popupText('.mcpi-share-long')), /^The link would be 6\d\d characters long, and the limit is 500\./)
    assert.equal(await browser.run(`!!document.querySelector('.mcpi-share-opens')`), false, 'no link, so nowhere it opens')
    assert.equal(await browser.run(`document.querySelectorAll('dialog.mcpi-popup .mcpi-share-tab, dialog.mcpi-popup .mcpi-share-link').length`), 0)
    await browser.run(`$t.unshare()`)
    /* Just inside the limit, all three forms are there. */
    const room = 500 - (origin + '/?s=local&tool=echo&a.text=').length
    await browser.run(`$t.set($t.field('text'), 'x'.repeat(${room})); ${shareTool}.click()`)
    assert.equal(await browser.run(`$t.share('link').length`), 500)
    await browser.run(`$t.unshare()`)

    await arrive('?u=' + mcp.base + '/rich-mcp&tool=login&a.user=ada&a.password=from-a-link')
    assert.deepEqual(await browser.run(`[$t.field('user').value, $t.field('password').value]`), ['ada', ''], 'a secret in a link is not filled in')
    await browser.run(`$t.set($t.field('password'), 'hunter2'); ${secretCheckOf('user')}.click(); ${secretCheckOf('password')}.click(); ${shareTool}.click()`)
    assert.equal(await browser.run(popupText('.mcpi-share-left')), 'Left out as secrets: password')
    assert.equal(await browser.run(popupText('.mcpi-share-values ul')), 'user = ada')
    const link = await browser.run(`$t.share('link')`)
    assert.match(link, /&tool=login&a\.user=ada$/)
    assert.doesNotMatch(await browser.run(`document.querySelector('dialog.mcpi-popup').innerHTML`), /hunter2/)
    await browser.run(`$t.unshare()`)
  })

  await suite.test('a tool link to a server that needs a token or a sign-in first: said, then opened with its values', async () => {
    await browser.run(`localStorage.clear(); sessionStorage.clear()`)
    await open('?u=' + mcp.base + '/token&h=x-test-key&tool=echo&a.text=after%20the%20token')
    await browser.until(`document.querySelector('.mcpi-arrival.is-auth')`)
    assert.match(await browser.run(`document.querySelector('.mcpi-arrival p').textContent`), /Once connected, the echo tool opens\.$/)
    /* Reloaded while it waits for the token: the address still names the tool, so it is still there to fill. */
    assert.match(await browser.run('location.search'), /&tool=echo&a\.text=after%20the%20token$/)
    await browser.go(await browser.run('location.href'))
    await browser.run(HELPERS)
    await browser.until(`document.querySelector('.mcpi-arrival.is-auth')`)
    assert.match(await browser.run(`document.querySelector('.mcpi-arrival p').textContent`), /Once connected, the echo tool opens\.$/)
    await browser.run(`(() => {
      $t.set(document.querySelectorAll('.mcpi-token .mcpi-header-row input:not([type=checkbox])')[1], 'open-sesame-77')
      document.querySelector('.mcpi-token').requestSubmit()
    })()`)
    await browser.until(`$t.status() === 'Connected' && $t.field('text')`)
    assert.equal(await browser.run(`$t.field('text').value`), 'after the token')
    assert.doesNotMatch(await browser.run('location.search'), /tool=/, 'filled in, the address is the server link again')
    assert.equal(await browser.run(notRun), true)
    /* The token, typed as a value, is known as the secret it is. */
    await browser.run(`$t.set($t.field('text'), 'my open-sesame-77 here'); ${shareTool}.click()`)
    assert.equal(await browser.run(popupText('.mcpi-share-left')), 'Left out as secrets: text')
    await browser.run(`$t.unshare()`)

    await browser.run(`localStorage.clear(); sessionStorage.clear()`)
    await open('?u=' + mcp.loopback + '/oauth-mcp&oauth&tool=slow&a.steps=2')
    await browser.until(`document.querySelector('.mcpi-arrival.is-auth')`)
    assert.match(await browser.run(`document.querySelector('.mcpi-arrival p').textContent`), /Once connected, the slow tool opens\.$/)
    await browser.run(`document.querySelector('.mcpi-arrival .mcpi-btn').click()`)
    await browser.until(`!/code=/.test(location.search) && document.querySelector('.mcpi-status')?.textContent === 'Connected'`, 20000)
    await browser.run(HELPERS)
    await browser.until(`$t.field('steps')`)
    assert.equal(await browser.run(`$t.field('steps').value`), '2', 'kept across the trip to the authorization server')
    assert.equal(await browser.run(notRun), true)
    assert.match(await browser.run(`document.querySelector('.mcpi-arrival p').textContent`), /^The values from the link are filled in on the slow tool\./)
    assert.equal(await browser.run(`Object.keys(localStorage).some((key) => localStorage.getItem(key).includes('"steps"'))`), false)
    await browser.run(`localStorage.clear(); sessionStorage.clear()`)
  })

  await suite.test('a tool link to a private address that waits for a press: filled once connected', async () => {
    await browser.go(origin + '/lib.html?u=' + mcp.loopback + '/mcp%3Ffrom%3Dheld&tool=slow&a.steps=2')
    await browser.run(HELPERS)
    await browser.run(`localStorage.clear(); window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, holdPrivate: true }); true`)
    await browser.until(`document.querySelector('.mcpi-hold')`)
    await browser.run(`document.querySelector('.mcpi-hold .mcpi-btn').click()`)
    await browser.until(`$t.status() === 'Connected' && $t.field('steps')`)
    assert.equal(await browser.run(`$t.field('steps').value`), '2')
    assert.equal(await browser.run(notRun), true)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('a tool link in Korean, at phone width', async () => {
    await browser.go(origin + '/lib.html?s=local&tool=echo&a.text=' + encodeURIComponent('안녕'))
    await browser.run(HELPERS)
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
    await browser.run(
      `new Promise((done) => document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/mcp-inspector.css', onload: () => done(true) })))`,
    )
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { lang: 'ko', registry: null, servers: [{ key: 'local', name: 'Local', url: ${JSON.stringify(mcp.base + '/mcp')} }] }); true`,
    )
    await browser.until(`$t.status() === '연결됨' && $t.field('text')`)
    assert.equal(await browser.run(`$t.field('text').value`), '안녕')
    assert.equal(await browser.run(`document.querySelector('.mcpi-arrival p').textContent`), 'echo 도구에 링크의 값을 채웠어요. 확인한 뒤 실행을 누르세요.')
    assert.equal(await browser.run(`${shareTool}.title`), '도구 링크: 비밀로 체크하지 않은 값을 담아 이 도구를 공유')
    /* Only the icon of Share shows on a phone, and its word stays for those who hear it. */
    assert.equal(await browser.run(`getComputedStyle(${shareTool}.querySelector('span')).position`), 'absolute')
    await browser.run(`${shareTool}.click()`)
    assert.equal(await browser.run(popupText('.mcpi-share-marked')), '비밀로 체크한 값이라 뺐어요: text. 링크에 담으려면 값 옆의 비밀 체크를 끄세요.')
    assert.equal(
      await browser.run(`(() => { const box = document.querySelector('dialog.mcpi-popup'); return box.scrollWidth <= box.clientWidth })()`),
      true,
      'the line fits a phone',
    )
    await browser.run(`$t.unshare()`)
    await browser.run(`${secretCheckOf('text')}.click(); ${shareTool}.click()`)
    assert.equal(await browser.run(popupText('.mcpi-popup-head h2')), '도구 링크 공유')
    assert.equal(await browser.run(popupText('.mcpi-share-values p')), '링크에 담기는 값 (링크는 방문 기록, 서버 로그, 채팅 미리보기에 남아요)')
    assert.match(
      await browser.run(`$t.share('badge')`),
      /\[!\[Try echo on Local with MCP Inspector Web\]/,
      'the badge alt follows the English badge, from the strings',
    )
    assert.equal(
      await browser.run(
        `(() => { const box = document.querySelector('dialog.mcpi-popup'); return box.scrollWidth <= box.clientWidth && box.getBoundingClientRect().right <= innerWidth })()`,
      ),
      true,
    )
    await browser.run(`document.querySelector('dialog.mcpi-popup').close()`)
    await browser.send('Emulation.clearDeviceMetricsOverride')
    await browser.run(`inst.destroy(); true`)
    await browser.run(`(() => {
      const [local, session] = JSON.parse(${JSON.stringify(keptStorage)})
      localStorage.clear(); sessionStorage.clear()
      Object.assign(localStorage, local); Object.assign(sessionStorage, session)
    })()`)
  })

  await suite.test(
    'syncUrl: false leaves the address to the page: an OAuth return only loses its code and state, and removing a server changes nothing',
    async () => {
      await browser.go(origin + '/lib.html?keep=1&code=c-1&state=s-1')
      await browser.run(HELPERS)
      await browser.run(
        `window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, servers: [{ key: 'local', name: 'Local', url: ${JSON.stringify(mcp.base + '/mcp')} }], syncUrl: false }); true`,
      )
      await browser.until(`document.querySelector('.mcpi-notice')`)
      assert.equal(await browser.run(`location.search`), '?keep=1', "the code and state are taken off, the page's own key stays")
      await browser.run(`document.querySelector('.mcpi-server').click(); true`)
      await browser.until(`$t.status() === 'Connected'`)
      assert.equal(await browser.run(`location.search`), '?keep=1', 'opening a server writes nothing')
      await browser.run(`inst.destroy(); true`)
      /* The page's own keys that share a name with the inspector's long forms (header here) stay when a server is removed. */
      await browser.go(origin + '/lib.html?keep=1&header=mine')
      await browser.run(HELPERS)
      await browser.run(`window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, servers: [], syncUrl: false }); true`)
      await browser.run(
        `(() => { const form = document.querySelector('.mcpi-add'); $t.set(form.querySelector('input[type=url]'), ${JSON.stringify(mcp.base + '/mcp?n=sync')}); form.requestSubmit() })()`,
      )
      await browser.until(`$t.status() === 'Connected'`)
      const card = `[...document.querySelectorAll('.mcpi-card-wrap')].find((wrap) => wrap.querySelector('.mcpi-server')?.dataset.key === ${JSON.stringify(mcp.base + '/mcp?n=sync')})`
      await browser.run(`${card}.querySelector('.mcpi-remove').click(); true`)
      await browser.until(`!${card}`)
      assert.equal(await browser.run(`location.search`), '?keep=1&header=mine')
      await browser.run(`inst.destroy(); true`)
    },
  )

  await suite.test('readUrl: false reads no link from the address: nothing it names is opened, added, asked or handed on', async () => {
    const target = mcp.base + '/unread-mcp'
    const askedOfIt = () => mcp.asked.filter((path) => path.startsWith('/unread-mcp')).length
    const own = [
      { key: 'first', name: 'First', url: mcp.base + '/mcp' },
      { key: 'second', name: 'Second', url: target },
    ]
    const seen = `({
      open: document.querySelector('.mcpi-server[aria-pressed=true]')?.dataset.key || '',
      cards: [...document.querySelectorAll('.mcpi-server')].map((card) => card.dataset.key),
      notices: document.querySelectorAll('.mcpi-notice:not([hidden]), .mcpi-hold, .mcpi-addto, [role=dialog]').length,
      arrived: !document.querySelector('.mcpi-arrival').hidden,
      search: location.search,
      kept: Object.keys(sessionStorage).filter((key) => /handoff|tool$/.test(key)),
      typed: $t.field('text')?.value || '',
    })`
    const links = [
      '?s=second',
      '?u=' + encodeURIComponent(target),
      '?url=' + encodeURIComponent(target) + '&oauth',
      '?s=second&to=vscode',
      '?u=' + encodeURIComponent(target) + '&to=ai&add',
      '?s=second&tool=echo&a.text=hello',
      '?r=io.test/nothing',
    ]
    /* With a server open already: what a link would still put on that one, an AI app or a tool with its values. */
    const overAnOpenOne = links.filter((link) => /&(to|tool)=/.test(link))
    for (const openFirst of [true, false])
      for (const link of openFirst ? overAnOpenOne : links) {
        await browser.go(origin + '/lib.html' + link)
        await browser.run(HELPERS)
        const options = { registry: '/registry/v0/servers', featured: false, servers: own, syncUrl: false, readUrl: false, openFirst, storagePrefix: 'unread' }
        await browser.run(
          `localStorage.clear(); sessionStorage.clear(); window.inst = MCPI.mount(document.querySelector('#x'), ${JSON.stringify(options)}); true`,
        )
        if (openFirst) await browser.until(`$t.status() === 'Connected' && $t.field('text')`)
        else await new Promise((done) => setTimeout(done, 150))
        assert.deepEqual(
          await browser.run(seen),
          { open: openFirst ? 'first' : '', cards: ['first', 'second'], notices: 0, arrived: false, search: link, kept: [], typed: '' },
          link + ', openFirst ' + openFirst,
        )
        await browser.run(`inst.destroy(); true`)
      }
    assert.equal(askedOfIt(), 0)

    /* What the page itself asks for still opens. The same address is read by the element, unless its attribute says no. */
    await browser.run(`window.inst = MCPI.mount(document.querySelector('#x'), ${JSON.stringify({ registry: null, servers: own, syncUrl: false, readUrl: false, openFirst: false, storagePrefix: 'unread' })})
      inst.open('second'); true`)
    await browser.until(`document.querySelector('.mcpi-server[aria-pressed=true]')?.dataset.key === 'second'`)
    await browser.run(`inst.destroy(); localStorage.clear(); sessionStorage.clear(); history.replaceState(null, '', '?s=second'); MCPI.defineInspector(); true`)
    for (const [text, open] of [
      ['false', ''],
      ['true', 'second'],
      [null, 'second'],
    ]) {
      await browser.run(`(() => {
        const el = document.createElement('mcp-inspector')
        for (const [name, value] of Object.entries({ registry: 'false', 'sync-url': 'false', 'open-first': 'false', 'read-url': ${JSON.stringify(text)} })) if (value !== null) el.setAttribute(name, value)
        el.options = { servers: ${JSON.stringify(own)}, storagePrefix: 'unread' }
        document.querySelector('#x').replaceChildren(el)
      })()`)
      await browser.until(`document.querySelectorAll('mcp-inspector .mcpi-server').length === 2`)
      await new Promise((done) => setTimeout(done, 150))
      assert.equal(await browser.run(`document.querySelector('mcp-inspector .mcpi-server[aria-pressed=true]')?.dataset.key || ''`), open, 'read-url ' + text)
      await browser.run(`document.querySelector('#x').replaceChildren(); localStorage.clear(); sessionStorage.clear(); true`)
    }
  })

  await suite.test('readUrl: false alone writes no link in the address either, and offers none that would open nothing here', async () => {
    const second = { key: 'second', name: 'Second', url: mcp.base + '/unread-mcp' }
    const offered = `({
      search: location.search,
      card: document.querySelectorAll('.mcpi-card-share').length,
      tool: document.querySelectorAll('.mcpi-tool-share').length,
      toAi: document.querySelectorAll('.mcpi-card-ai').length > 0,
    })`
    for (const [pageUrl, count] of [
      [null, 0],
      ['https://reads.example/miw', 1],
    ] as const) {
      await browser.go(origin + '/lib.html?s=second&mine=1')
      await browser.run(HELPERS)
      await browser.run(`localStorage.clear(); sessionStorage.clear()
        window.inst = MCPI.mount(document.querySelector('#x'), ${JSON.stringify({ registry: null, servers: [second], readUrl: false, openFirst: false, storagePrefix: 'unread', pageUrl })}); true`)
      await browser.run(`document.querySelector('.mcpi-server[data-key=second]').click(); true`)
      await browser.until(`$t.status() === 'Connected'`)
      await browser.until(`document.querySelector('.mcpi-pane .mcpi-run')`)
      assert.deepEqual(await browser.run(offered), { search: '?s=second&mine=1', card: count, tool: count, toAi: true }, String(pageUrl))
      await browser.run(`document.querySelector('.mcpi-card-ai').click(); true`)
      await browser.until(`document.querySelector('.mcpi-addto')`)
      const shares = await browser.run(
        `[...document.querySelectorAll('.mcpi-addto button')].filter((button) => /^Share/.test(button.textContent.trim())).length`,
      )
      assert.equal(shares > 0, count > 0, 'Share in Add to AI, pageUrl ' + pageUrl)
      await browser.run(`inst.destroy(); true`)
    }
  })

  await suite.test("the page's #hash is kept when the address follows the server opened", async () => {
    const url = mcp.base + '/mcp?n=hash'
    await browser.go(origin + '/?u=' + encodeURIComponent(url) + '#frag')
    await browser.run(HELPERS)
    await browser.until(`$t.status() === 'Connected'`)
    assert.equal(await browser.run('location.hash'), '#frag')
    await browser.run(`document.querySelector('.mcpi-server[data-key=local]').click(); true`)
    await browser.until(`location.search === '?s=local' && $t.status() === 'Connected'`)
    assert.equal(await browser.run('location.hash'), '#frag')
    await browser.run(
      `[...document.querySelectorAll('.mcpi-card-wrap')].find((wrap) => wrap.querySelector('.mcpi-server')?.dataset.key === ${JSON.stringify(url)}).querySelector('.mcpi-remove').click(); true`,
    )
  })

  await suite.test('an https address of a private network is asked for no icon either while it waits', async () => {
    const target = 'https://' + NETWORK_HOST + ':' + new URL(mcp.base).port + '/held-icon'
    await browser.go(origin + '/lib.html?u=' + target)
    await browser.run(HELPERS)
    /* Every address an image is given, also for a moment. */
    await browser.run(`window.kept = { ...localStorage }; window.images = []; const { set, get } = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')
      Object.defineProperty(HTMLImageElement.prototype, 'src', { get, set(value) { images.push(value); set.call(this, value) } })
      const plain = Element.prototype.setAttribute; Element.prototype.setAttribute = function (name, value) { if (name === 'src') images.push(value); plain.call(this, name, value) }
      window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, servers: [], holdPrivate: true }); true`)
    await browser.until(`document.querySelector('.mcpi-hold')`, 4000)
    assert.deepEqual(await browser.run(`images.filter((address) => address.includes(${JSON.stringify(NETWORK_HOST)}))`), [])
    assert.equal(await browser.run(`document.querySelector('.mcpi-server[aria-pressed=true] img')`), null)
    await browser.run(`inst.destroy(); localStorage.clear(); Object.assign(localStorage, kept); true`)
  })

  await suite.test('a link to an address on this computer waits for a press before the page calls it', async () => {
    /* A private network, not this computer: held back, then shared once connected. */
    const target = 'http://' + NETWORK_HOST + ':' + new URL(mcp.base).port + '/held'
    const askedOfIt = () => mcp.asked.filter((path) => path === '/held').length
    const askedBefore = askedOfIt()
    await browser.go(origin + '/lib.html?u=' + target)
    await browser.run(HELPERS)
    await browser.run(`window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, servers: [], holdPrivate: true }); true`)
    await browser.until(`document.querySelector('.mcpi-hold')`, 4000)
    assert.match(await browser.run(`document.querySelector('.mcpi-hold').textContent`), /this page did not connect to it/)
    assert.equal(await browser.run(`$t.status()`), 'Not connected')
    await new Promise((done) => setTimeout(done, 300))
    assert.equal(askedOfIt(), askedBefore, 'nothing was asked of it')
    assert.equal(await browser.run(`document.querySelector('.mcpi-server[aria-pressed=true] img') === null`), true)
    const heldShare = `document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap').querySelector('.mcpi-card-share')`
    assert.equal(await browser.run(`${heldShare}.disabled`), true, 'held back, so not shared yet')
    /* Opened again before any press, when the server is no longer new: held all the same. And a visit with no link does not open it either. */
    await browser.run(`inst.destroy(); true`)
    await browser.run(`window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, servers: [], holdPrivate: true }); true`)
    await browser.until(`document.querySelector('.mcpi-hold')`, 4000)
    assert.equal(await browser.run(`$t.status()`), 'Not connected', 'the second opening of the link waits too')
    await browser.run(`inst.destroy(); history.replaceState(null, '', location.pathname); true`)
    await browser.run(`window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, servers: [], holdPrivate: true }); true`)
    await new Promise((done) => setTimeout(done, 600))
    /* Another server kept in this browser may be opened by then: not this one. */
    assert.deepEqual(
      await browser.run(
        `[[...document.querySelectorAll('.mcpi-server')].some((card) => card.dataset.key.endsWith('/held')), document.querySelector('.mcpi-id h2').textContent.includes('held'), !!document.querySelector('.mcpi-hold')]`,
      ),
      [false, false, false],
      'not opened on its own, and in no list before it connected',
    )
    await browser.run(`inst.destroy(); history.replaceState(null, '', location.pathname + '?u=' + ${JSON.stringify(target)}); true`)
    await browser.run(`window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, servers: [], holdPrivate: true }); true`)
    await browser.until(`document.querySelector('.mcpi-hold')`, 4000)
    /* Connected by another button than the notice's own: the notice goes all the same. */
    await browser.run(`$t.button('Reconnect').click()`)
    await browser.until(`$t.status() === 'Connected'`)
    assert.equal(await browser.run(`${heldShare}.disabled`), false)
    assert.equal(await browser.run(`!!document.querySelector('.mcpi-hold')`), false)
    assert.ok(askedOfIt() > askedBefore)
    /* Now it is one of the person's own servers: the same link connects by itself. */
    await browser.run(`inst.destroy(); true`)
    await browser.run(`window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, servers: [], holdPrivate: true }); true`)
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(
      `[...document.querySelectorAll('.mcpi-card-wrap')].find((wrap) => wrap.querySelector('.mcpi-server')?.dataset.key.endsWith('/held')).querySelector('.mcpi-remove').click(); inst.destroy(); true`,
    )
  })

  await suite.test('Connect in the notice of an address that waits opens its server also from another one opened meanwhile', async () => {
    await browser.go(origin + '/lib.html?u=' + mcp.loopback + '/mcp%3Ffrom%3Dwaits')
    await browser.run(HELPERS)
    const servers = JSON.stringify([{ key: 'other', name: 'Other', url: mcp.base + '/mcp' }])
    await browser.run(
      `localStorage.clear(); window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, servers: ${servers}, holdPrivate: true }); true`,
    )
    await browser.until(`document.querySelector('.mcpi-hold')`)
    await browser.run(`document.querySelector('.mcpi-server[data-key=other]').click(); true`)
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`document.querySelector('.mcpi-hold .mcpi-btn').click(); true`)
    await browser.until(`document.querySelector('.mcpi-server[aria-pressed=true]').dataset.key.endsWith('from=waits') && $t.status() === 'Connected'`)
    assert.equal(await browser.run(`!!document.querySelector('.mcpi-hold')`), false)
    await browser.run(`inst.destroy(); localStorage.clear(); true`)
  })

  await suite.test('typing a local address on a public page says the browser will ask, and a failure there says it may have blocked it', async () => {
    const publicPage = 'http://' + PUBLIC_HOST + ':' + new URL(origin).port + '/lib.html'
    const hintFor = async (typed: string) => {
      await browser.run(`$t.set(document.querySelector('.mcpi-add input[type=url]'), ${JSON.stringify(typed)}); true`)
      return browser.run(`(() => { const note = document.querySelector('.mcpi-add-local'); return note.hidden ? '' : note.textContent })()`)
    }
    for (const [lang, here, network] of [
      [
        'en',
        'This address is on your computer. Your browser asks once to let this page reach your local network: allow it. Links to this server are not shared, since they open only here.',
        'This address is on a private network. Your browser asks once to let this page reach your local network: allow it. Links to this server open only for people on the same network.',
      ],
      [
        'ko',
        '내 컴퓨터의 주소예요. 브라우저가 이 페이지의 로컬 네트워크 접근을 허용할지 한 번 물으면 허용하세요. 여기서만 열리므로 링크로 공유하지 않아요.',
        '내부망 주소예요. 브라우저가 이 페이지의 로컬 네트워크 접근을 허용할지 한 번 물으면 허용하세요. 링크는 같은 네트워크에 있는 사람에게만 열려요.',
      ],
    ]) {
      await browser.go(publicPage)
      await browser.run(HELPERS)
      await browser.run(`localStorage.clear(); window.inst = MCPI.mount(document.querySelector('#x'), { lang: '${lang}', registry: null, servers: [] }); true`)
      assert.equal(await hintFor('http://localhost:3000/mcp'), here, lang)
      assert.equal(await hintFor('localhost:3000/mcp'), here, lang + ': with no scheme too')
      assert.equal(await hintFor('http://192.168.0.5/mcp'), network, lang)
      assert.equal(await hintFor('https://mcp.example.com/mcp'), '', lang + ': nothing for a server on the internet')
      assert.equal(await hintFor(''), '', lang + ': nothing when empty')
      await browser.run(`inst.destroy(); true`)
    }
    /* At phone width the hint wraps under the field and the Add button, inside the form. */
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
    try {
      await browser.run(
        `new Promise((done) => document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/mcp-inspector.css', onload: () => done(true) })))`,
      )
      await browser.run(`window.inst = MCPI.mount(document.querySelector('#x'), { lang: 'ko', registry: null, servers: [] }); true`)
      await hintFor('http://localhost:3000/mcp')
      assert.deepEqual(
        await browser.run(`(() => {
          const form = document.querySelector('.mcpi-add').getBoundingClientRect()
          const hint = document.querySelector('.mcpi-add-local').getBoundingClientRect()
          const input = document.querySelector('.mcpi-add input[type=url]').getBoundingClientRect()
          return [hint.left >= form.left - 1 && hint.right <= form.right + 1, hint.top >= input.bottom, document.documentElement.scrollWidth <= innerWidth]
        })()`),
        [true, true, true],
      )
      await browser.run(`inst.destroy(); true`)
    } finally {
      await browser.send('Emulation.clearDeviceMetricsOverride')
    }
    /* No answer from this computer, to the public page: the notice names the permission. */
    await browser.go(publicPage + '?u=http://127.0.0.1:1/mcp')
    await browser.run(HELPERS)
    await browser.run(`localStorage.clear(); window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, servers: [], holdPrivate: false }); true`)
    await browser.until(`/allow local network access/.test(document.querySelector('.mcpi-dbg-notice:not([hidden])')?.textContent || '')`, 8000)
    assert.match(await browser.run(`document.querySelector('.mcpi-dbg-notice .mcpi-dbg-help').hash`), /^#local$/)
    await browser.run(`inst.destroy(); localStorage.clear(); true`)
    /* On a page on this computer, the same address asks for nothing, so nothing is said. */
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    await browser.run(`window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, servers: [], syncUrl: false }); true`)
    assert.equal(await hintFor('http://localhost:3000/mcp'), '')
    /* Typed with its port and no scheme, it is added as the http address it means. */
    await browser.run(`$t.set(document.querySelector('.mcpi-add input[type=url]'), 'localhost:3999/mcp'); document.querySelector('.mcpi-add').requestSubmit()`)
    const typedCard = `[...document.querySelectorAll('.mcpi-server')].find((card) => card.dataset.key.endsWith('http://localhost:3999/mcp'))`
    await browser.until(`!!${typedCard}`, 4000)
    await browser.run(`${typedCard}.closest('.mcpi-card-wrap').querySelector('.mcpi-remove').click(); true`)
    await browser.run(`inst.destroy(); true`)
    /* With no holdPrivate given: a page on the internet holds a link to this computer, and a page on this computer connects. */
    await browser.go(publicPage + '?u=' + mcp.loopback + '/mcp?from=default-hold')
    await browser.run(HELPERS)
    await browser.run(`localStorage.clear(); window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, servers: [] }); true`)
    await browser.until(`document.querySelector('.mcpi-hold')`, 4000)
    assert.equal(await browser.run(`$t.status()`), 'Not connected')
    await browser.run(`inst.destroy(); localStorage.clear(); true`)
    await browser.go(origin + '/lib.html?u=' + mcp.loopback + '/mcp?from=default-hold')
    await browser.run(HELPERS)
    const keptHere = await browser.run(`JSON.stringify(Object.entries(localStorage))`)
    await browser.run(`window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, servers: [] }); true`)
    await browser.until(`$t.status() === 'Connected'`)
    assert.equal(await browser.run(`!!document.querySelector('.mcpi-hold')`), false)
    await browser.run(
      `inst.destroy(); localStorage.clear(); for (const [key, value] of ${keptHere}) localStorage.setItem(key, value); history.replaceState(null, '', location.pathname); true`,
    )
  })

  await suite.test('&to= hands a server on to an AI client only once it connects here', async () => {
    const popup = `document.querySelector('dialog.mcpi-addto')`
    /* It connects: the popup opens on that client, says the server answered, and the link leaves the address bar. */
    await open('?s=local&to=cursor')
    await browser.until(`$t.status() === 'Connected'`)
    await browser.until(popup)
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-detail').dataset.client`), 'cursor')
    assert.match(await browser.run(`document.querySelector('.mcpi-addto-ok').textContent`), /answered this page/)
    assert.doesNotMatch(await browser.run('location.search'), /to=/)
    /* Its one-click link was tried at once; with no Cursor here, nothing opens and the popup says so. */
    await browser.until(`!document.querySelector('.mcpi-addto-detail .mcpi-addto-away').hidden`, 6000)
    await browser.run(popup + '.close()')
    await browser.until('!' + popup)

    /* &to=ai: the same, but the popup opens for the visitor to pick a client, and no client's link is tried. */
    await browser.run('sessionStorage.clear(); localStorage.clear()')
    await open('?s=local&to=ai')
    await browser.until(`$t.status() === 'Connected'`)
    await browser.until(popup)
    assert.equal(
      await browser.run(`document.querySelector('.mcpi-addto-ok').textContent`),
      'Local test server answered this page: its tools are listed. Pick your AI app to add it:',
    )
    assert.equal(await browser.run(`document.querySelectorAll('dialog.mcpi-addto .mcpi-addto-pass').length`), 2, 'and it can be passed on again')
    assert.deepEqual(await browser.run(`[...document.querySelectorAll('dialog.mcpi-addto .mcpi-addto-pass')].map((button) => button.disabled)`), [false, false])
    assert.doesNotMatch(await browser.run('location.search'), /to=/)
    await new Promise((resolve) => setTimeout(resolve, 1500))
    assert.equal(
      await browser.run(`[...document.querySelectorAll('.mcpi-addto-detail .mcpi-addto-away')].some((note) => !note.hidden)`),
      false,
      'nothing was opened',
    )
    await browser.run(popup + '.close()')
    await browser.until('!' + popup)

    /* Another server opened while this one still connects: once it has, no popup comes up over the other. */
    await browser.run('sessionStorage.clear(); localStorage.clear()')
    await open('?u=' + mcp.base + '/slow-mcp&to=ai')
    await browser.until(`$t.status() === 'Connecting…'`)
    await browser.run(`document.querySelector('.mcpi-server[data-key=local]').click(); true`)
    await browser.until(
      `[...document.querySelectorAll('.mcpi-server')].find((card) => card.dataset.key.endsWith('/slow-mcp')).dataset.state === 'connected'`,
      15000,
    )
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.deepEqual(await browser.run(`[!!${popup}, document.querySelector('.mcpi-server[aria-pressed=true]').dataset.key]`), [false, 'local'])

    /* It does not connect (it needs a token not given): nothing is handed on. */
    await browser.run('sessionStorage.clear()')
    await open('?u=' + mcp.base + '/locked&to=vscode')
    await browser.until(`$t.status() === 'Sign-in needed'`)
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.equal(await browser.run(popup), null, 'no popup for a server that did not answer')

    /* OAuth: the sign-in leaves the page and comes back; once connected, the server goes on to the client the link named. */
    await open('?u=' + mcp.loopback + '/oauth-mcp&oauth&to=claude-code')
    await browser.until(`$t.status() === 'Sign-in needed'`)
    /* While it waits the address still names the app, so a reload before signing in does not lose it. */
    assert.match(await browser.run('location.search'), /&to=claude-code$/)
    await open(await browser.run('location.search'))
    await browser.until(`$t.status() === 'Sign-in needed'`)
    await browser.run(`$t.button('Connect with OAuth (PKCE)').click()`)
    await browser.until(`document.querySelector('.mcpi-status')?.textContent === 'Connected' && document.querySelector('dialog.mcpi-addto')`, 20000)
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-detail').dataset.client`), 'claude-code')
    assert.doesNotMatch(await browser.run('location.search'), /to=/, 'handed on, the address is the server link again')
    await browser.run(popup + '.close()')
    await browser.until('!' + popup)
  })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

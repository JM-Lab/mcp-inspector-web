/*
 * The Add to AI popup and <mcp-add-to-ai> on a page with nothing else: one click where the AI app allows it, the command or the steps
 * where it does not, on a computer and on a phone, and the badge drawn for each app. What each app is given is in add-to-ai.test.ts.
 * What the browser steps use is in test/support/browser-harness.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PICK, TRY, badgeFile, badgeSvg, clientTarget } from '../src/badge.js'
import { clientsFor } from '../src/add-to-ai-clients.js'
import { browser, desktopUserAgent, origin, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'

useBrowser()

test('browser: adding a server to an AI app', { skip, timeout: 180000 }, async (suite) => {
  suite.beforeEach(plainBrowser)

  await suite.test('the Add to AI title has its row to itself on a phone, with sharing under the address, and shares it on a computer', async () => {
    await browser.go(origin + '/add-to-ai.html')
    for (const lang of ['en', 'ko'])
      for (const [width, onPhone] of [
        [360, true],
        [1200, false],
      ]) {
        await browser.send('Emulation.setDeviceMetricsOverride', { width, height: 780, deviceScaleFactor: 1, mobile: false })
        try {
          await browser.run(`MCPAddToAI.openAddToAi({ url: 'https://basics.example/mcp', name: 'Korea Basics' }, { lang: '${lang}', onShare: () => {} }); true`)
          const { title, share, close, address, lines, fits } = await browser.run(
            `(() => { const dialog = document.querySelector('dialog.mcpi-addto'); const box = (selector) => { const { top, bottom, left, right } = dialog.querySelector(selector).getBoundingClientRect(); return { top, bottom, left, right } }; const h2 = dialog.querySelector('h2'); const words = document.createRange(); words.selectNodeContents(h2); return { title: box('h2'), share: box('.mcpi-addto-head > .mcpi-addto-pass'), close: box('.mcpi-addto-close'), address: box('.mcpi-addto-server'), lines: new Set([...words.getClientRects()].map((line) => Math.round(line.top))).size, fits: dialog.scrollWidth <= dialog.clientWidth } })()`,
          )
          const where = `${lang} at ${width}`
          assert.ok(fits, where)
          assert.ok(close.top < title.bottom && close.left >= title.right, where + ': close is beside the title')
          assert.ok(address.top >= title.bottom, where + ': the address is under the title')
          if (onPhone) {
            assert.ok(share.top >= address.bottom && share.left <= title.left + 1, where + ': sharing is under the address')
            assert.ok(lines <= 2, `${where}: ${lines} lines`)
          } else {
            assert.ok(share.top < title.bottom && share.right <= close.left, where + ': sharing is between the title and close')
            assert.equal(lines, 1, where)
          }
        } finally {
          await browser.send('Emulation.clearDeviceMetricsOverride')
        }
        await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
        await browser.until(`!document.querySelector('dialog.mcpi-addto')`)
      }
  })

  await suite.test('every badge, large and small, ends in an arrow that stands clear of its words and inside its round end', async () => {
    const targets = [TRY, PICK, ...clientsFor({ url: 'https://x.example/mcp', name: 'X' }).map(clientTarget)]
    for (const size of ['large', 'small'] as const) {
      const drawn = targets.map((target) => [badgeFile(target, size), badgeSvg(target, size)])
      const tooClose = await browser.run(`${JSON.stringify(drawn)}.flatMap(([name, svg]) => {
        const box = document.createElement('div')
        box.innerHTML = svg
        document.body.append(box)
        const wordsEnd = Math.max(...[...box.querySelectorAll('text')].map((line) => line.getBBox().x + line.getBBox().width))
        const arrow = box.querySelector('svg > g:last-child').getBBox()
        const before = arrow.x - wordsEnd
        const after = box.querySelector('svg').width.baseVal.value - arrow.x - arrow.width
        box.remove()
        return arrow.width > 0 && before >= 4 && after >= 10 ? [] : [name + ' ' + before + ' ' + after]
      })`)
      assert.deepEqual(tooClose, [], size)
    }
  })

  await suite.test('an open tile in the Add to AI popup folds up when pressed again, and a one-click client is added first', async () => {
    await browser.go(origin + '/add-to-ai.html')
    const tile = (id: string) => `document.querySelector('.mcpi-addto-tile[data-client=${id}]')`
    const openPopup = (opts: string) =>
      browser.run(
        `window.went = []; MCPAddToAI.openAddToAi({ url: 'https://x.example/mcp', name: 'X', headers: { 'x-key': 'secret' } }, Object.assign({ mobile: false }, ${opts})); document.querySelector('dialog.mcpi-addto').addEventListener('click', (event) => { const link = event.target.closest('a.mcpi-addto-open'); if (link) { event.preventDefault(); went.push(document.querySelector('.mcpi-addto-detail').dataset.client) } }, true); true`,
      )
    /* Which tiles are open, for the eye and for a screen reader, whether the detail shows, and how many links were tried. */
    const state = () =>
      browser.run(
        `[[...document.querySelectorAll('.mcpi-addto-tile.is-on')].map((tile) => tile.dataset.client).join(), [...document.querySelectorAll('.mcpi-addto-tile[aria-expanded=true]')].map((tile) => tile.dataset.client).join(), document.querySelector('.mcpi-addto-detail').checkVisibility(), went.length]`,
      )
    const closePopup = async () => {
      await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
      await browser.until(`!document.querySelector('dialog.mcpi-addto')`)
    }
    /* One that is given a command: opened, folded, opened again. */
    await openPopup(`{ client: 'codex' }`)
    assert.deepEqual(await state(), ['codex', 'codex', true, 0])
    await browser.run(`${tile('codex')}.click()`)
    assert.deepEqual(await state(), ['', '', false, 0])
    /* Folded, Tab still reaches it, and the token's checkbox and a search open nothing. */
    assert.equal(await browser.run(`${tile('codex')}.tabIndex`), 0)
    await browser.run(`document.querySelector('.mcpi-addto-secret input').click()`)
    await browser.run(
      `(() => { const search = document.querySelector('.mcpi-addto-search'); search.value = 'codex'; search.dispatchEvent(new Event('input')); search.value = ''; search.dispatchEvent(new Event('input')) })()`,
    )
    assert.deepEqual(await state(), ['', '', false, 0])
    await browser.run(`${tile('codex')}.click()`)
    assert.deepEqual(await state(), ['codex', 'codex', true, 0])
    /* Another tile opens in its place, and an arrow key opens the next. */
    await browser.run(`${tile('gemini')}.click()`)
    assert.deepEqual(await state(), ['gemini', 'gemini', true, 0])
    await browser.run(
      `${tile('gemini')}.click(); ${tile('gemini')}.focus(); ${tile('gemini')}.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))`,
    )
    assert.deepEqual((await state()).slice(0, 3), ['copilot-cli', 'copilot-cli', true])
    await closePopup()
    /* A one-click client the popup opened with: the first press adds it, the next folds it up and tries nothing. */
    await openPopup(`{ client: 'kiro' }`)
    await browser.run(`${tile('kiro')}.click()`)
    assert.deepEqual(await state(), ['kiro', 'kiro', true, 1])
    await browser.run(`${tile('kiro')}.click()`)
    assert.deepEqual(await state(), ['', '', false, 1])
    /* Opened again, it is added again, as a closed tile says it is. */
    await browser.run(`${tile('kiro')}.click()`)
    assert.deepEqual(await state(), ['kiro', 'kiro', true, 2])
    await closePopup()
    /* Tried from its own button: the press on the tile folds it up. */
    await openPopup(`{ client: 'kiro' }`)
    await browser.run(`document.querySelector('.mcpi-addto-open').click(); ${tile('kiro')}.click()`)
    assert.deepEqual(await state(), ['', '', false, 1])
    await closePopup()
    /* On a phone, one that is for a computer adds nothing, so its press only opens and folds. */
    await openPopup(`{ mobile: true, client: 'claude' }`)
    await browser.run(`${tile('kiro')}.click()`)
    assert.deepEqual(await state(), ['kiro', 'kiro', true, 0])
    await browser.run(`${tile('kiro')}.click()`)
    assert.deepEqual(await state(), ['', '', false, 0])
    await closePopup()
  })

  await suite.test(
    'under its address the Add to AI popup says what the server asks for, if anything, and the address can be copied in Korean too',
    async () => {
      await browser.go(origin + '/add-to-ai.html')
      for (const [server, opts, auth, tip] of [
        [`{}`, `{}`, null, 'Copy the address (Streamable HTTP), for any AI app not listed'],
        [`{ header: 'x-key' }`, `{}`, 'It needs your token in the x-key header.', 'Copy the address (Streamable HTTP), for any AI app not listed'],
        [`{ oauth: true }`, `{ lang: 'ko' }`, 'OAuth로 인증해요.', '주소 복사 (Streamable HTTP): 목록에 없는 AI 앱에 쓰세요'],
      ]) {
        await browser.run(
          `MCPAddToAI.openAddToAi(Object.assign({ url: 'https://x.example/' + 'long-path/'.repeat(12) + 'mcp', name: 'X' }, ${server}), ${opts}); true`,
        )
        assert.deepEqual(
          await browser.run(
            `(() => { const head = document.querySelector('.mcpi-addto-server'); const auth = head.querySelector('.mcpi-addto-auth'); const copy = head.querySelector('.mcpi-addto-address .mcpi-addto-copy'); return [auth && auth.textContent, copy.title] })()`,
          ),
          [auth, tip],
        )
        /* Under the title it has the whole width: a long address wraps, on a phone too, and its icon stays a whole round button. */
        await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
        assert.deepEqual(
          await browser.run(
            `(() => { const dialog = document.querySelector('dialog.mcpi-addto'); const box = dialog.querySelector('.mcpi-addto-address .mcpi-addto-copy').getBoundingClientRect(); return [dialog.scrollWidth <= dialog.clientWidth, box.width, box.height, dialog.querySelector('.mcpi-addto-server').getBoundingClientRect().top >= dialog.querySelector('.mcpi-addto-head h2').getBoundingClientRect().bottom] })()`,
          ),
          [true, 36, 36, true],
        )
        await browser.send('Emulation.clearDeviceMetricsOverride')
        await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
        await browser.until(`!document.querySelector('dialog.mcpi-addto')`)
      }
    },
  )

  await suite.test('the AI component on a page of its own: one click where the client allows, steps where it does not', async () => {
    /* A button given by registry name alone looks the server up on the first press, and says when it is not there. */
    await browser.go(origin + '/add-to-ai.html')
    await browser.run(
      `(() => { const missing = MCPAddToAI.addToAiButton({ id: 'io.test/nothing' }, { registryApi: '/registry/v0/servers' }); missing.id = 'byid-missing'; document.body.append(missing); const found = MCPAddToAI.addToAiButton({ id: 'io.test/docs' }, { registryApi: '/registry/v0/servers', mobile: false }); found.id = 'byid-found'; document.body.append(found) })()`,
    )
    await browser.run(`document.querySelector('#byid-missing').click()`)
    await browser.until(`document.querySelector('#byid-missing').textContent === 'Not in the MCP Registry'`, 4000)
    await browser.run(`document.querySelector('#byid-found').click()`)
    await browser.until(`document.querySelector('dialog.mcpi-addto h2')?.textContent === 'Add Docs from the registry to an AI app'`, 4000)
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`)
    /* Not there stays disabled; a registry that did not answer can be asked again, and the next press opens the popup. */
    assert.equal(await browser.run(`document.querySelector('#byid-missing').disabled`), true)
    await browser.run(
      `(() => { const button = MCPAddToAI.addToAiButton({ id: 'io.test/docs' }, { registryApi: '/registry-flaky/v0/servers', mobile: false }); button.id = 'byid-flaky'; document.body.append(button); button.click() })()`,
    )
    await browser.until(`document.querySelector('#byid-flaky').textContent === 'Registry did not answer, try again'`, 4000)
    assert.equal(await browser.run(`document.querySelector('#byid-flaky').disabled`), false)
    await browser.run(`document.querySelector('#byid-flaky').click()`)
    await browser.until(`document.querySelector('dialog.mcpi-addto h2')?.textContent === 'Add Docs from the registry to an AI app'`, 4000)
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`)
    /* The element: a failed lookup offers to try again, and pressing it looks the name up again. */
    await browser.run(
      `(() => { const element = document.createElement('mcp-add-to-ai'); element.id = 'el-flaky'; element.setAttribute('registry-api', '/registry-flaky/el/v0/servers'); element.setAttribute('registry', 'io.test/docs'); document.body.append(element) })()`,
    )
    await browser.until(`document.querySelector('#el-flaky').dataset.state === 'retry'`, 4000)
    await browser.run(`document.querySelector('#el-flaky button').click()`)
    await browser.until(`document.querySelector('#el-flaky').dataset.state === 'ready'`, 4000)
    /* A lookup still on its way does not replace the button drawn for an address set after it. */
    await browser.run(
      `(() => { const element = document.createElement('mcp-add-to-ai'); element.id = 'el-race'; element.setAttribute('registry-api', '/registry-flaky/v0/servers'); element.setAttribute('registry', 'io.test/retired'); document.body.append(element); element.removeAttribute('registry'); element.setAttribute('url', 'https://now.example/mcp'); element.setAttribute('name', 'Now') })()`,
    )
    await new Promise((resolve) => setTimeout(resolve, 600))
    assert.equal(await browser.run(`document.querySelector('#el-race button').disabled`), false)
    assert.equal(await browser.run(`document.querySelector('#el-race').dataset.state`), undefined)

    await browser.go(origin + '/add-to-ai.html')
    assert.equal(await browser.run(`document.querySelector('#open button').textContent`), 'Add to an AI app')
    assert.equal(await browser.run(`document.querySelector('#ko button').textContent`), 'AI 앱에 추가', 'lang="ko"')
    await browser.run(`document.querySelector('#open button').click()`)
    const pick = (id: string) => browser.run(`[...document.querySelectorAll('.mcpi-addto-tile')].find((tile) => tile.dataset.client === '${id}').click()`)
    const detail = `document.querySelector('.mcpi-addto-detail')`
    assert.equal(await browser.run(`[...document.querySelectorAll('.mcpi-addto-tile')].length`), 44)

    await pick('vscode')
    const href = await browser.run(detail + `.querySelector('a.mcpi-addto-open').getAttribute('href')`)
    assert.deepEqual(JSON.parse(decodeURIComponent(href.replace('vscode:mcp/install?', ''))), { name: 'docs', type: 'http', url: 'https://docs.example/mcp' })
    await pick('cursor')
    assert.match(
      await browser.run(detail + `.querySelector('a.mcpi-addto-open').href`),
      /^cursor:\/\/anysphere\.cursor-deeplink\/mcp\/install\?name=docs&config=/,
    )
    await pick('codex')
    assert.equal(await browser.run(detail + `.querySelector('pre').textContent`), 'codex mcp add docs --url https://docs.example/mcp')
    await pick('windsurf')
    assert.match(await browser.run(detail + `.textContent`), /mcp_config\.json/)
    await pick('claude')
    assert.equal(await browser.run(detail + `.querySelectorAll('ol li').length`), 3, 'settings-only clients get steps')
    assert.equal(await browser.run(detail + `.querySelector('pre').textContent`), 'https://docs.example/mcp')
    assert.equal(await browser.run(`getComputedStyle(document.querySelector('dialog.mcpi-addto')).borderRadius`), '12px', 'it brings its own styles')
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`)

    /* The last choice is remembered, and a server that needs a token gets the note for clients that take none. */
    await browser.run(`document.querySelector('#locked button').click()`)
    assert.equal(await browser.run(detail + '.dataset.client'), 'claude', 'opens on the client picked last')
    assert.match(await browser.run(detail + `.querySelector('.mcpi-addto-note').textContent`), /takes header tokens only in some organizations/)
    await pick('codex')
    assert.match(await browser.run(detail + `.querySelector('pre').textContent`), /--bearer-token-env-var KEYED_TOKEN$/)
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`)

    /* Given by registry name alone: the address, title and needed header come from the registry. */
    await browser.until(`document.querySelector('#byname').dataset.state === 'ready'`)
    await browser.run(`document.querySelector('#byname button').click()`)
    await browser.until(`document.querySelector('dialog.mcpi-addto')`)
    assert.equal(await browser.run(`document.querySelector('dialog.mcpi-addto h2').textContent`), 'Add Docs from the registry to an AI app')
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-address code').textContent`), 'https://docs.example/mcp')
    await pick('claude-code')
    assert.equal(
      await browser.run(detail + `.querySelector('pre').textContent`),
      'claude mcp add --transport http docs https://docs.example/mcp --header "X-Docs-Key: <token>"',
      'named after the registry entry, with its header',
    )
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`)
    /* What is given directly wins over the registry. */
    await browser.until(`document.querySelector('#renamed').dataset.state === 'ready'`)
    await browser.run(`document.querySelector('#renamed button').click()`)
    await browser.until(`document.querySelector('dialog.mcpi-addto')`)
    assert.equal(await browser.run(`document.querySelector('dialog.mcpi-addto h2').textContent`), 'Add My docs to an AI app')
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`)
    /* A name the registry does not know says so, on a button that cannot be pressed. */
    await browser.until(`document.querySelector('#missing').dataset.state === 'missing'`)
    assert.equal(await browser.run(`document.querySelector('#missing button').disabled`), true)
    assert.equal(await browser.run(`document.querySelector('#missing button').textContent`), 'Not in the MCP Registry')
    await browser.until(`document.querySelector('#retired').dataset.state === 'missing'`)
    assert.equal(await browser.run(`document.querySelector('#retired button').textContent`), 'Deprecated in the MCP Registry')
    /* And in JS, a registry name alone opens the popup once it is read. */
    await browser.run(`MCPAddToAI.openAddToAi({ id: 'io.test/docs' }, { registryApi: '/registry/v0/servers' })`)
    await browser.until(`document.querySelector('dialog.mcpi-addto')`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-address code').textContent`), 'https://docs.example/mcp')
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`)

    /* Each client has its icon; one that cannot load shows initials, and icons: false leaves them out. */
    await browser.run(`MCPAddToAI.openAddToAi({ url: 'https://x.example/mcp' }, { icons: { claude: '/no-such-icon.svg' } })`)
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-addto-tile .mcpi-addto-ico').length`), 44)
    assert.match(await browser.run(`document.querySelector('[data-client=vscode] .mcpi-addto-ico').dataset.icon`), /^https:\/\/cdn\.jsdelivr\.net\//)
    assert.equal(
      await browser.run(`document.querySelector('[data-client=cursor] .mcpi-addto-ico').classList.contains('is-mono')`),
      true,
      'a mono icon follows the text color',
    )
    await browser.until(`document.querySelector('[data-client=claude] .mcpi-addto-ico').textContent === 'Cl'`)
    assert.equal(await browser.run(`document.querySelector('[data-client=droid] .mcpi-addto-ico').textContent`), 'FD', 'no icon on the CDN: initials')
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`)
    await browser.run(`MCPAddToAI.openAddToAi({ url: 'https://x.example/mcp' }, { icons: false })`)
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-addto-ico').length`), 0)
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`)

    /*
     * A one-click client is added by the press on its tile: its link opens at once. With no such app here nothing opens,
     * which it says after a moment, opening the by-hand setup. Other tiles only show their way.
     */
    await browser.run(`MCPAddToAI.openAddToAi({ url: 'https://x.example/mcp' }, { mobile: false })`)
    await browser.run(
      `window.went = []; document.querySelector('dialog.mcpi-addto').addEventListener('click', (event) => { const link = event.target.closest && event.target.closest('a.mcpi-addto-open'); if (link) went.push(link.getAttribute('href').split(':')[0]) }, true); true`,
    )
    await browser.run(`document.querySelector('[data-client=codex]').click()`)
    assert.equal(await browser.run(`went.length`), 0, 'a command tile starts nothing')
    assert.equal(await browser.run(`document.querySelector('[data-client=vscode] span:last-child').textContent`), 'Press to add')
    await browser.run(`window.pressedAt = performance.now(); document.querySelector('[data-client=vscode]').click()`)
    assert.deepEqual(await browser.run(`went`), ['vscode'], 'the tile press opened the link')
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-detail .mcpi-addto-away').hidden`), true)
    /* Pressed again before the 2.5 seconds of the first press are over: the notice comes 2.5 seconds after the second one. */
    await new Promise((resolve) => setTimeout(resolve, 400))
    await browser.run(`document.querySelector('.mcpi-addto-open').click()`)
    await browser.until(`!document.querySelector('.mcpi-addto-detail .mcpi-addto-away').hidden`, 6000)
    assert.equal(await browser.run('performance.now() - pressedAt > 2800'), true, 'the wait of the latest press counts')
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-manual').open`), true)
    assert.match(await browser.run(`document.querySelector('.mcpi-addto-get').href`), /^https:\/\/code\.visualstudio\.com\//)
    /*
     * It says to open the app first and press Try again, which is right under what pressing the tile did. There is no second add
     * button. The client's website is an icon by its name, and the link to send is a button under how to add it.
     */
    const away = `document.querySelector('.mcpi-addto-detail .mcpi-addto-away')`
    assert.match(
      await browser.run(away + '.textContent'),
      /needs VS Code installed and running\. 1\) If it is not installed, get it from its website \(the globe next to its name\)\. 2\) Open VS Code, then press Try again/,
    )
    assert.equal(
      await browser.run(
        `[...document.querySelectorAll('.mcpi-addto-detail .mcpi-addto-get, .mcpi-addto-detail .mcpi-addto-go')].map((control) => control.className.replace('mcpi-addto-go is-quiet ', '') + ':' + (control.textContent || control.title) + ':' + !!control.querySelector('svg')).join()`,
      ),
      'mcpi-addto-get:VS Code website:true,mcpi-addto-open:Try again:true,mcpi-addto-install:Install link:true',
    )
    assert.match(await browser.run(`document.querySelector('.mcpi-addto-install').dataset.copy`), /^vscode:mcp\/install\?/)
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-addto-detail a.mcpi-addto-go:not(.is-quiet)').length`), 0, 'no big add button')
    assert.equal(
      await browser.run(`!!document.querySelector('.mcpi-addto-share')`),
      false,
      'on its own, the component has no link to this page: that comes from the page using it',
    )
    await browser.run(`document.querySelector('.mcpi-addto-open').click()`)
    assert.equal(await browser.run(away + '.hidden'), true, 'Try again presses the link once more')
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`)

    /* A page gives its own link with shareLink, drawn as one more button under the client. */
    await browser.run(
      `MCPAddToAI.openAddToAi({ url: 'https://x.example/mcp' }, { mobile: false, client: 'codex', shareLink: (client) => 'https://my.example/?u=x.example/mcp&to=' + client.id })`,
    )
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-share').dataset.copy`), 'https://my.example/?u=x.example/mcp&to=codex')
    await browser.run(`document.querySelector('[data-client=trae]').click()`)
    assert.equal(
      await browser.run(`document.querySelector('.mcpi-addto-share').dataset.copy + ' ' + !!document.querySelector('.mcpi-addto-install')`),
      'https://my.example/?u=x.example/mcp&to=trae false',
      "one link to pass on: the page link takes the install link's place",
    )
    assert.equal(await browser.run(`!!document.querySelector('.mcpi-addto-pass')`), false, 'no Share without onShare')
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`)
    /* A page with a way of its own to share (onShare) gets a Share button by the title and by each client, in place of both links. */
    await browser.run(
      `window.$passed = []; MCPAddToAI.openAddToAi({ url: 'https://x.example/mcp' }, { mobile: false, client: 'trae', onShare: (client) => $passed.push(client && client.id), shareLink: () => 'https://my.example/' })`,
    )
    await browser.run(`document.querySelectorAll('.mcpi-addto-pass').forEach((button) => button.click())`)
    assert.deepEqual(await browser.run('$passed'), [null, 'trae'])
    assert.equal(await browser.run(`!!document.querySelector('.mcpi-addto-share, .mcpi-addto-install')`), false)
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`)

    /* Keys: the search box has focus, arrows move through the tiles and pick, and closing gives focus back to the opener. */
    await browser.run(
      `(() => { const opener = document.createElement('button'); opener.id = 'opener'; opener.textContent = 'open'; document.body.append(opener); opener.focus(); MCPAddToAI.openAddToAi({ url: 'https://x.example/mcp' }, { mobile: false, client: 'codex' }) })()`,
    )
    assert.equal(await browser.run(`document.activeElement.classList.contains('mcpi-addto-search')`), true)
    /* Closing is an × icon, named for screen readers, like the inspector's own. */
    assert.equal(
      await browser.run(
        `(() => { const button = document.querySelector('.mcpi-addto-close'); return button.textContent === '' && !!button.querySelector('svg') && button.getAttribute('aria-label') })()`,
      ),
      'Close',
    )
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-addto-tile[tabindex="0"]').length`), 1, 'one tile in the Tab order: the picked one')
    const key = (key: string) => browser.run(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: '${key}', bubbles: true }))`)
    await browser.run(`document.querySelector('.mcpi-addto-tile[data-client=codex]').focus()`)
    await key('ArrowRight')
    assert.equal(await browser.run(`document.activeElement.dataset.client`), 'gemini')
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-detail').dataset.client`), 'gemini', 'moving picks')
    await key('ArrowLeft')
    await key('ArrowLeft')
    assert.equal(await browser.run(`document.activeElement.dataset.client`), 'claude-code')
    await key('End')
    assert.equal(await browser.run(`document.activeElement.dataset.client`), 'manus')
    await key('ArrowDown')
    assert.equal(await browser.run(`document.activeElement.dataset.client`), 'vscode', 'it wraps around, to the one-click group that leads')
    /* The clients with a one-click link sit together at the top, and no other group repeats them. */
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-group').dataset.group`), 'link')
    assert.equal(
      await browser.run(`[...document.querySelectorAll('.mcpi-addto-group[data-group=link] .mcpi-addto-tile')].map((tile) => tile.dataset.client).join()`),
      'vscode,cursor,vscode-insiders,visual-studio,kiro,lmstudio,trae,replit,goose',
    )
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-addto-tile[data-client=vscode]').length`), 1)
    /* The server's address stands once, under the title, with its copy icon. */
    const address = () =>
      browser.run(
        `(() => { const head = document.querySelector('.mcpi-addto-server'); const copy = head.querySelector('[data-copy]'); return [head.querySelector('code').textContent, copy.dataset.copy, copy.title, copy.getAttribute('aria-label') === copy.title, [...document.querySelectorAll('dialog.mcpi-addto *')].filter((element) => !element.children.length && element.textContent === 'https://x.example/mcp').length] })()`,
      )
    const addressOnce = ['https://x.example/mcp', 'https://x.example/mcp', 'Copy the address (Streamable HTTP), for any AI app not listed', true, 1]
    assert.deepEqual(await address(), addressOnce)
    /* Where to get a client is an icon to its website beside its name, not a sentence. */
    await browser.run(`document.querySelector('.mcpi-addto-tile[data-client=gemini]').click()`)
    assert.equal(
      await browser.run(
        `(() => { const link = document.querySelector('.mcpi-addto-detail a.mcpi-addto-get'); return link.title === 'Gemini CLI website' && link.target === '_blank' && link.href })()`,
      ),
      'https://github.com/google-gemini/gemini-cli',
    )
    assert.deepEqual(await address(), addressOnce, 'the same with another client picked')
    /* Where to check it is connected, and copying is an icon named for screen readers. */
    assert.match(await browser.run(`document.querySelector('.mcpi-addto-check').textContent`), /To check it is connected: \/mcp/)
    assert.equal(
      await browser.run(
        `(() => { const button = document.querySelector('.mcpi-addto-detail .mcpi-addto-copy'); return button.textContent === '' && !!button.querySelector('svg') && button.getAttribute('aria-label') + '|' + button.title })()`,
      ),
      'Copy|Copy',
    )
    /* The picked client's way opens right under the row its tile is in, inside that group. */
    assert.equal(
      await browser.run(
        `(() => { const detail = document.querySelector('.mcpi-addto-detail'); const tile = document.querySelector('[data-client=gemini]'); const prev = detail.previousElementSibling; return detail.parentElement === tile.parentElement && prev.offsetTop === tile.offsetTop })()`,
      ),
      true,
    )
    await browser.run(`document.querySelector('[data-client=lmstudio]').click()`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-detail').closest('[data-group]').dataset.group`), 'link')
    /* Searching narrows what the arrows walk through. */
    await browser.run(`(() => { const input = document.querySelector('.mcpi-addto-search'); input.value = 'vs'; input.dispatchEvent(new Event('input')) })()`)
    await browser.run(`document.querySelector('.mcpi-addto-tile[data-client=vscode]').focus()`)
    await key('ArrowRight')
    assert.equal(await browser.run(`document.activeElement.dataset.client`), 'vscode-insiders')
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`)
    assert.equal(await browser.run(`document.activeElement.id`), 'opener')

    /* With your own token in, an app link carries it: the popup says not to pass that link on. Off, it says nothing. */
    await browser.run(
      `MCPAddToAI.openAddToAi({ url: 'https://x.example/mcp', headers: { Authorization: 'Bearer abc' } }, { mobile: false, client: 'lmstudio' })`,
    )
    assert.match(await browser.run(`document.querySelector('[data-warn=link-secret]').textContent`), /carries your token to LM Studio/)
    await browser.run(`document.querySelector('.mcpi-addto-secret input').click()`)
    assert.equal(await browser.run(`!!document.querySelector('[data-warn=link-secret]')`), false)
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`)

    /* On a phone: said at the top, Claude and ChatGPT first, the rest marked Computer only with their one click off. */
    await browser.run(`MCPAddToAI.openAddToAi({ url: 'https://x.example/mcp' }, { mobile: true })`)
    assert.equal(await browser.run(`!!document.querySelector('.mcpi-addto-mobile')`), true)
    assert.deepEqual(await browser.run(`[...document.querySelectorAll('.mcpi-addto-tile')].slice(0, 2).map((tile) => tile.dataset.client)`), [
      'claude',
      'chatgpt',
    ])
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-group').dataset.group`), 'app', 'chat apps come first')
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-addto-tile.is-away').length`), 34)
    assert.equal(await browser.run(`document.querySelector('[data-client=cursor] span:last-child').textContent`), 'Computer only')
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-detail').dataset.client`), 'claude', 'it opens on one that works here')
    await browser.run(`document.querySelector('[data-client=cursor]').click()`)
    assert.match(await browser.run(`document.querySelector('.mcpi-addto-detail .mcpi-addto-away').textContent`), /runs on a computer/)
    assert.equal(
      await browser.run(`!!document.querySelector('.mcpi-addto-detail .mcpi-addto-open, .mcpi-addto-detail .mcpi-addto-install')`),
      false,
      'no one-click link on a phone',
    )
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-manual').open`), true, 'the setup is there to copy')
    assert.doesNotMatch(await browser.run(`document.querySelector('.mcpi-addto-detail').textContent`), /null|undefined/)
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`)

    /* Found on its own, from an iPhone's user agent. */
    const desktopUa = await browser.run('navigator.userAgent')
    await browser.send('Emulation.setUserAgentOverride', {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    })
    await browser.go(origin + '/add-to-ai.html')
    await browser.run(`MCPAddToAI.openAddToAi({ url: 'https://x.example/mcp' })`)
    assert.equal(await browser.run(`!!document.querySelector('.mcpi-addto-mobile')`), true, 'an iPhone is detected')
    await browser.send('Emulation.setUserAgentOverride', { userAgent: desktopUa })
    await browser.go(origin + '/add-to-ai.html')
    await browser.run(`MCPAddToAI.openAddToAi({ url: 'https://x.example/mcp' })`)
    assert.equal(await browser.run(`!!document.querySelector('.mcpi-addto-mobile')`), false, 'a desktop is not')
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`)

    /* Groups, and a search over them: by name or group, Enter picks the first, and no match says so. */
    await browser.run(`MCPAddToAI.openAddToAi({ url: 'https://x.example/mcp' }, { mobile: false })`)
    assert.deepEqual(await browser.run(`[...document.querySelectorAll('.mcpi-addto-group')].map((group) => group.dataset.group)`), [
      'link',
      'agent',
      'editor',
      'app',
    ])
    const find = (text: string) =>
      browser.run(
        `(() => { const search = document.querySelector('.mcpi-addto-search'); search.value = ${JSON.stringify(text)}; search.dispatchEvent(new Event('input')); return [...document.querySelectorAll('.mcpi-addto-tile')].filter((tile) => !tile.hidden).map((tile) => tile.dataset.client) })()`,
      )
    assert.deepEqual(await find('zed'), ['zed'])
    assert.equal((await find('chat apps')).length, 10, 'a group name finds its clients')
    assert.equal(
      await browser.run(`document.querySelectorAll('.mcpi-addto-group:not([hidden])').length`),
      2,
      'empty groups hide (Replit, a chat app, sits with the one-click ones)',
    )
    await find('kiro')
    await browser.run(`document.querySelector('.mcpi-addto-search').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-detail').dataset.client`), 'kiro')
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-detail a.mcpi-addto-open').target`), '_blank', 'a web install link opens in a new tab')
    /*
     * Every link that leaves for a website opens in a new tab, so the page and its connection stay: a client's site, its settings page,
     * a web install page. An app link (vscode:, cursor://, …) is not a page, so it has no target and no tab is left behind.
     */
    await find('')
    const stray = await browser.run(`(() => {
      const press = HTMLAnchorElement.prototype.click
      HTMLAnchorElement.prototype.click = function () {}
      const bad = []
      let web = 0, app = 0
      for (const tile of document.querySelectorAll('.mcpi-addto-tile')) {
        tile.click()
        for (const link of document.querySelectorAll('dialog.mcpi-addto a[href]')) {
          const http = /^https?:/.test(link.getAttribute('href'))
          if (http) web++; else app++
          if (http ? link.target !== '_blank' || !/noopener/.test(link.rel) : link.target === '_blank') bad.push(tile.dataset.client + ' ' + link.getAttribute('href').slice(0, 40))
        }
      }
      HTMLAnchorElement.prototype.click = press
      return { bad, web: web > 44, app: app >= 5 }
    })()`)
    assert.deepEqual(stray, { bad: [], web: true, app: true })
    assert.deepEqual(await find('nothing like this'), [])
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-groups + .mcpi-addto-hint').hidden`), false)
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`)

    /* The same through the script API, into any element. */
    await browser.run(`document.querySelector('#host').append(MCPAddToAI.addToAiButton({ url: 'https://x.example/mcp', name: 'X' }, { label: 'Add X' }))`)
    await browser.run(`document.querySelector('#host button').click()`)
    assert.equal(await browser.run(`document.querySelector('dialog.mcpi-addto h2').textContent`), 'Add X to an AI app')
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`)
  })

  await suite.test('the popup asked only to say the server answered: the pick line in Korean, and on a phone above the phone note', async () => {
    await browser.go(origin + '/add-to-ai.html')
    await browser.run(`MCPAddToAI.openAddToAi({ url: 'https://x.example/mcp', name: 'X' }, { verified: true, lang: 'ko', mobile: false })`)
    await browser.until(`document.querySelector('.mcpi-addto-ok')`)
    assert.equal(
      await browser.run(`document.querySelector('.mcpi-addto-ok').textContent`),
      'X가 정상적으로 응답했어요 (도구 목록 확인). 추가할 AI 앱을 고르세요:',
    )
    await browser.run(`document.querySelector('dialog.mcpi-addto').close(); true`)
    /* Wait for the Korean one to go, so the next look finds the new popup and not it. */
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`)
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true })
    try {
      await browser.run(`MCPAddToAI.openAddToAi({ url: 'https://x.example/mcp', name: 'X' }, { verified: true, mobile: true })`)
      await browser.until(`document.querySelector('.mcpi-addto-ok')`)
      assert.deepEqual(
        await browser.run(
          `(() => { const ok = document.querySelector('.mcpi-addto-ok'), rect = ok.getBoundingClientRect(); return [ok.textContent, !!document.querySelector('.mcpi-addto-mobile'), rect.left >= 0 && rect.right <= innerWidth] })()`,
        ),
        ['X answered this page: its tools are listed. Pick your AI app to add it:', true, true],
      )
      await browser.run(`document.querySelector('dialog.mcpi-addto').close(); true`)
      await browser.until(`!document.querySelector('dialog.mcpi-addto')`)
    } finally {
      await browser.send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 900, deviceScaleFactor: 1, mobile: false })
    }
  })

  await suite.test('Add to AI writes commands for bash on any computer, and for PowerShell when it is picked, kept for the next popup', async () => {
    const server = `{ url: 'https://k.example/mcp', headers: { Authorization: "Bearer it's", 'X-Team': 'blue' } }`
    const code = `document.querySelector('.mcpi-addto-detail .mcpi-addto-code pre').textContent`
    const notes = `[...document.querySelectorAll('.mcpi-addto-detail .mcpi-addto-note')].map((note) => note.textContent)`
    const picked = `[...document.querySelectorAll('.mcpi-addto-shell button')].map((button) => button.textContent + ':' + button.getAttribute('aria-pressed'))`
    const press = (shell: string) => browser.run(`document.querySelector('.mcpi-addto-shell [data-shell=${shell}]').click(); true`)
    const add = `codex mcp add k-example --url https://k.example/mcp --bearer-token-env-var K_EXAMPLE_TOKEN`
    const bash = `export K_EXAMPLE_TOKEN='it'\\''s'\n` + add
    const powershell = `$env:K_EXAMPLE_TOKEN = 'it''s'\n` + add
    const openOn = async (client: string, more = '') => {
      await browser.go(origin + '/add-to-ai.html')
      await browser.run(`MCPAddToAI.openAddToAi(${server}, { client: '${client}', mobile: false${more} }); true`)
      await browser.until(`document.querySelector('.mcpi-addto-detail .mcpi-addto-code pre')`)
    }
    await browser.go(origin + '/add-to-ai.html')
    await browser.run(`localStorage.removeItem('mcpi:add-to-ai:shell'); true`)
    try {
      /* On Windows too, bash first: Git Bash and WSL read it, and PowerShell is a press away. */
      await browser.send('Emulation.setUserAgentOverride', {
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
      })
      await openOn('codex')
      assert.equal(await browser.run(code), bash)
      assert.deepEqual(await browser.run(picked), ['bash, zsh:true', 'PowerShell:false'])
      assert.equal(await browser.run(`document.querySelector('.mcpi-addto-shell').getAttribute('aria-label')`), 'Shell')
      assert.deepEqual(await browser.run(notes), [
        'The first line sets K_EXAMPLE_TOKEN to your token for this terminal. Set it where Codex starts (a shell profile, for example) to keep it.',
        'Codex CLI sends only Authorization, which leaves out X-Team, so this server may not work there.',
      ])
      /* PowerShell pressed: the command and its note are written for it, and the keyboard stays on the button. */
      await press('powershell')
      assert.equal(await browser.run(code), powershell)
      assert.deepEqual(await browser.run(picked), ['bash, zsh:false', 'PowerShell:true'])
      assert.equal(await browser.run(`document.activeElement.dataset.shell`), 'powershell')
      assert.equal(
        (await browser.run(notes))[0],
        'The first line sets K_EXAMPLE_TOKEN to your token for this PowerShell window. Set it in your $PROFILE to keep it.',
      )
      /* Another app with a command follows the pick, and one set up by a file shows no picker. */
      await browser.run(`document.querySelector('.mcpi-addto-tile[data-client=claude-code]').click(); true`)
      assert.equal(
        await browser.run(code),
        `claude mcp add --transport http k-example https://k.example/mcp --header 'Authorization: Bearer it''s' --header "X-Team: blue"`,
      )
      await browser.run(`document.querySelector('.mcpi-addto-tile[data-client=windsurf]').click(); true`)
      assert.equal(await browser.run(`document.querySelector('.mcpi-addto-shell')`), null)
      /* Kept: the next popup, on a Mac, opens on PowerShell, even where the page asked for sh. */
      await browser.send('Emulation.setUserAgentOverride', { userAgent: desktopUserAgent })
      await openOn('codex', `, shell: 'sh'`)
      assert.equal(await browser.run(code), powershell)
      await press('sh')
      assert.equal(await browser.run(code), bash)
      assert.equal(await browser.run(`localStorage.getItem('mcpi:add-to-ai:shell')`), 'sh')
      /* A page may start on PowerShell when nothing was picked. */
      await browser.run(`localStorage.removeItem('mcpi:add-to-ai:shell'); true`)
      await openOn('codex', `, shell: 'powershell'`)
      assert.equal(await browser.run(code), powershell)
      /* In Korean and at a phone's width: its words, and the picker and notes inside the popup. */
      await browser.run(`localStorage.removeItem('mcpi:add-to-ai:shell'); true`)
      await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
      await openOn('codex', `, lang: 'ko'`)
      assert.equal(await browser.run(code), bash)
      assert.equal(await browser.run(`document.querySelector('.mcpi-addto-shell').getAttribute('aria-label')`), '셸')
      await press('powershell')
      assert.deepEqual(await browser.run(notes), [
        '첫 줄은 이 PowerShell 창에서만 K_EXAMPLE_TOKEN에 내 토큰을 설정해요. 계속 쓰려면 $PROFILE에 설정해 두세요.',
        'Codex CLI는 Authorization만 보내 X-Team은 빠지므로 이 서버는 연결되지 않을 수 있어요.',
      ])
      assert.equal(
        await browser.run(
          `[...document.querySelectorAll('.mcpi-addto-shell, .mcpi-addto-detail .mcpi-addto-note')].every((part) => part.getBoundingClientRect().right <= innerWidth && part.scrollWidth <= part.clientWidth + 1)`,
        ),
        true,
      )
      await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    } finally {
      await browser.run(`localStorage.removeItem('mcpi:add-to-ai:shell'); true`)
    }
  })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

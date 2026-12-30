/*
 * A server open in the page, as a person uses it: its tools, prompts and resources with their forms and answers, what it asks back (a form,
 * an address to open), the protocol revision it speaks, Reconnect and Ping, and Debug with what can be copied from it.
 * What stays of the calls run is in browser-history.test.ts, a screen of a tool in browser-apps.test.ts, and a model reply a server asks for
 * in browser-sampling.test.ts.
 * What the browser steps use is in test/support/browser-harness.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { agree, HELPERS, MCP_HOST, browser, mcp, open, origin, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'

useBrowser()

test('browser: a server open in the page, as a person uses it', { skip, timeout: 180000 }, async (suite) => {
  suite.beforeEach(plainBrowser)

  await suite.test('opening a pinned server connects and lists everything', async () => {
    await open('?server=local')
    await browser.until(`$t.status() === 'Connected'`)
    assert.deepEqual(await browser.run(`[$t.count('Tools'), $t.count('Prompts'), $t.count('Resources')]`), [5, 1, 1])
    assert.match(await browser.run(`document.querySelector('.mcpi-info').textContent`), /mcpi-test 0\.0\.1/)
    /* The line is as wide as the panel (a class of the same name on something else once squeezed it into a small box). */
    assert.ok(await browser.run(`document.querySelector('.mcpi-info').getBoundingClientRect().width > 300`), 'the server line has its full width')
    assert.equal(await browser.run(`document.querySelector('.mcpi-instructions pre').textContent`), 'test instructions')
    assert.match(await browser.run('location.search'), /\?s=local/)
  })

  await suite.test('Run is held back while a required field is empty', async () => {
    await browser.run(`$t.pick('echo'); true`)
    /* A required field has a * after its name, and the line above the form says what * means. */
    assert.equal(await browser.run(`$t.field('text').closest('.mcpi-field').querySelector('label span').textContent`), 'text*')
    assert.equal(await browser.run(`$t.field('text').closest('.mcpi-field').querySelector('label .mcpi-req').title`), 'required')
    /* Screen readers hear "required" from aria-required, so the * itself is not read out as well. */
    assert.equal(await browser.run(`$t.field('text').closest('.mcpi-field').querySelector('label .mcpi-req').getAttribute('aria-hidden')`), 'true')
    assert.equal(await browser.run(`$t.field('text').getAttribute('aria-required')`), 'true')
    assert.equal(await browser.run(`document.querySelector('.mcpi-pane .mcpi-req-note').textContent`), '* indicates a required field.')
    await browser.run(`$t.run()`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-pane .mcpi-field-err').textContent`), 'This field is required.')
    assert.equal(await browser.run(`document.querySelector('.mcpi-pane .mcpi-out').hidden`), true)
  })

  await suite.test('a tool runs and its answer shows with timing', async () => {
    await browser.run(`$t.set($t.field('text'), 'hello from the browser'); $t.run()`)
    await browser.until(`$t.out().includes('hello from the browser')`)
    assert.match(await browser.run('$t.note()'), /^\d+ ms$/)
  })

  await suite.test('the server asks for input and the answer goes back', async () => {
    await browser.run(`$t.pick('ask_name'); $t.run()`)
    await browser.until(`document.querySelector('.mcpi-ask')`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-ask-msg').textContent`), 'What is your name?')
    await browser.run(`$t.set($t.field('name', '.mcpi-ask'), 'Ada'); true`)
    await agree(`$t.button('Accept', document.querySelector('.mcpi-ask'))`)
    await browser.until(`$t.out().includes('Ada')`)
    assert.match(await browser.run('$t.out()'), /"action":\s*"accept"/)
    assert.equal(await browser.run(`document.querySelector('.mcpi-ask')`), null)
  })

  await suite.test('a press that was on its way when the question came up agrees to nothing, and moves on nothing', async () => {
    const box = `document.querySelector('.mcpi-ask')`
    await browser.run(`$t.pick('ask_name'); $t.run()`)
    await browser.until(box)
    await browser.run(`$t.set($t.field('name', '.mcpi-ask'), 'Grace'); $t.button('Accept', ${box}).click(); true`)
    assert.equal(await browser.run(`!!${box} && !$t.out().includes('Grace')`), true)
    /* Declining is not held back. */
    await browser.run(`$t.button('Decline', ${box}).click(); true`)
    await browser.until(`!${box} && $t.out().includes('decline')`)
  })

  await suite.test('a long request shows progress and can be cancelled', async () => {
    await browser.run(`$t.pick('slow'); $t.set($t.field('steps'), '50'); $t.run()`)
    await browser.until(`/Asking… \\d+ \\/ 50/.test($t.note())`)
    /* While it waits, a spinner turns: in place of the Run icon, and before "Asking…". */
    const spin = (sel: string) => `getComputedStyle(document.querySelector('${sel}'), '::before').animationName`
    assert.equal(await browser.run(`document.querySelector('.mcpi-pane .mcpi-run').getAttribute('aria-busy')`), 'true')
    assert.equal(await browser.run(spin('.mcpi-pane .mcpi-run')), 'mcpi-spin')
    assert.equal(await browser.run(`getComputedStyle(document.querySelector('.mcpi-pane .mcpi-run svg')).display`), 'none')
    assert.equal(await browser.run(spin('.mcpi-pane .mcpi-out-bar span')), 'mcpi-spin')
    await browser.run(`$t.button('Cancel', document.querySelector('.mcpi-pane')).click()`)
    await browser.until(`$t.out() === 'Cancelled'`)
    /* Done: the spinners stop and the icon is back. */
    assert.equal(await browser.run(`document.querySelector('.mcpi-pane .mcpi-run').hasAttribute('aria-busy')`), false)
    assert.equal(await browser.run(spin('.mcpi-pane .mcpi-out-bar span')), 'none')
  })

  await suite.test('a prompt gets completion suggestions and runs', async () => {
    await browser.run(`$t.tab('Prompts').click()`)
    await browser.run(`$t.set($t.field('lang'), 'ko')`)
    await browser.until(`$t.field('lang')?.list?.querySelector('option')?.value === 'korean'`)
    await browser.run(`$t.set($t.field('lang'), 'korean'); $t.run()`)
    await browser.until(`$t.out().includes('hello in korean')`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-pane .mcpi-role')?.textContent`), 'user', 'prompt messages show their role')
  })

  await suite.test('a resource is read', async () => {
    await browser.run(`$t.tab('Resources').click(); $t.run()`)
    await browser.until(`$t.out().includes('tick')`)
  })

  await suite.test('a list_changed notification refreshes the list', async () => {
    await browser.run(`$t.tab('Tools').click(); $t.pick('add_tool'); $t.run()`)
    await browser.until(`$t.count('Tools') === 5`)
  })

  await suite.test('Debug holds every request with the JSON-RPC message it carried and its answer', async () => {
    await browser.run(`$t.tab('Debug').click()`)
    const rows: string[] = await browser.run(`[...document.querySelectorAll('.mcpi-dbg-row summary code')].map((code) => code.textContent)`)
    for (const method of ['initialize', 'tools/list', 'tools/call', 'prompts/get', 'completion/complete', 'resources/read', 'notifications/cancelled'])
      assert.ok(
        rows.some((row) => row.startsWith('POST /mcp | ' + method)),
        method + ' is in Debug, on its HTTP request',
      )
    /* Opening a row shows what was sent and what came back. */
    const row = `[...document.querySelectorAll('.mcpi-dbg-row')].find((row) => row.querySelector('code').textContent.startsWith('POST /mcp | tools/list'))`
    /*
     * The list just changed, so the newest tools/list may still be waiting for its answer, or a newer one may come above the row opened:
     * whichever is newest is opened, and fills in when its answer comes.
     */
    await browser.until(`(() => { const row = ${row}; row.open = true; return /"tools": \\[/.test(row.textContent) })()`, 5000)
    const opened = await browser.run(`${row}.textContent`)
    assert.match(opened, /"method": "tools\/list"/)
    assert.match(opened, /"tools": \[/)
    assert.match(opened, /mcp-session-id: \[REDACTED\]/, 'the session id is hidden')
    /* A row already drawn is left in place when more comes in, so what is open and selected in it stays (a newer tools/list may come in above it). */
    await browser.run(`window.__row = ${row}; $t.button('Ping').click()`)
    await browser.until(`[...document.querySelectorAll('.mcpi-dbg-row summary code')].some((code) => /\\| ping #/.test(code.textContent))`, 5000)
    assert.equal(await browser.run(`window.__row.isConnected && window.__row.open`), true)
    /* Pressing a filter that hides a row, then asking to show it, still lands on it. */
    await browser.run(`document.querySelector('.mcpi-dbg-pill[data-filter=errors]').click()`)
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-dbg-row').length`), 0)
    await browser.run(`document.querySelector('.mcpi-dbg-pill[data-filter=all]').click()`)
    /* No OAuth here, so no OAuth flow box, and nothing failed. */
    assert.equal(await browser.run(`document.querySelector('.mcpi-dbg-flow').hidden`), true)
    assert.equal(await browser.run(`document.querySelector('.mcpi-dbg-notice')?.hidden ?? true`), true)
    /* The plain log, one line each. */
    await browser.run(`document.querySelector('.mcpi-dbg-pill[data-mode=log]').click()`)
    assert.match(await browser.run(`document.querySelector('.mcpi-dbg-log').textContent`), /→ POST {3}http:\/\/mcp\.test:\d+\/mcp {2}tools\/call #\d+/)
    await browser.run(`document.querySelector('.mcpi-dbg-pill[data-mode=list]').click()`)
  })

  await suite.test('every action button shows an icon with its word, in one style', async () => {
    /* Tool, prompt and resource panes, the header, the auth box and the Share box: none is left as words alone. Copy is an icon alone, its word in the tooltip. */
    const bare = `[...document.querySelectorAll('.mcpi .mcpi-btn, .mcpi .mcpi-run, .mcpi .mcpi-json, .mcpi-addto-trigger')].filter((button) => !button.querySelector('svg') || (!button.textContent.trim() && !button.classList.contains('mcpi-icon-btn'))).map((button) => button.className + ':' + button.textContent)`
    for (const tab of ['Tools', 'Prompts', 'Resources']) {
      await browser.run(`$t.tab('${tab}').click()`)
      assert.deepEqual(await browser.run(bare), [], tab)
    }
    await browser.run(`$t.tab('Tools').click()`)
    /* The tabs too: each has its icon before its name. */
    assert.deepEqual(
      await browser.run(`[...document.querySelectorAll('.mcpi-tab')].map((tab) => !!tab.querySelector('svg') && tab.textContent.trim().split(/\\s|\\d/)[0])`),
      ['Tools', 'Prompts', 'Resources', 'Debug'],
    )
    /* On a phone the four tabs still fit their row, none cut off or scrolled away. (mobile: false keeps the 360px layout: the test page has no viewport tag.) */
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
    await new Promise((resolve) => setTimeout(resolve, 100))
    assert.equal(
      await browser.run(
        `(() => { const tabs = document.querySelector('.mcpi-tabs'); return tabs.scrollWidth <= tabs.clientWidth && [...tabs.children].every((tab) => tab.getBoundingClientRect().right <= tabs.getBoundingClientRect().right + 1) })()`,
      ),
      true,
    )
    /* And no name stands over the next one, also in a box of 288 pixels (a phone of 320, less its margins) and with more to count than here. */
    const nameGaps = `(() => { const names = [...document.querySelectorAll('.mcpi-tab span')].map((name) => name.getBoundingClientRect()); return names.slice(1).map((name, at) => Math.round(name.left - names[at].right)) })()`
    await browser.run(`window.$drawn = [...document.querySelectorAll('.mcpi-tab')].map((tab) => tab.innerHTML); true`)
    /* Debug has its count in a pill, of what came since it was last looked at. */
    const MANY = `[...document.querySelectorAll('.mcpi-tab')].forEach((tab, at) => { tab.querySelector('i')?.remove(); tab.querySelector('span').insertAdjacentHTML('beforeend', ['<i>128</i>', '<i>124</i>', '<i>264</i>', '<i class="is-new">128</i>'][at]) }); true`
    for (const width of [390, 360, 304]) {
      await browser.send('Emulation.setDeviceMetricsOverride', { width, height: 780, deviceScaleFactor: 1, mobile: false })
      for (const counts of ['true', MANY]) {
        await browser.run(counts)
        const gaps = await browser.run(nameGaps)
        const names = await browser.run(`document.querySelector('.mcpi-tabs').textContent`)
        assert.ok(gaps.length === 3 && gaps.every((gap: number) => gap > 2), width + ' ' + names + ': ' + gaps.join(' '))
      }
      await browser.run(`[...document.querySelectorAll('.mcpi-tab')].forEach((tab, at) => (tab.innerHTML = $drawn[at])); true`)
    }
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
    /* There, a button whose icon says it alone shows only the icon, its word kept in the tooltip and for screen readers. */
    assert.deepEqual(
      await browser.run(
        `['Ping', 'Reconnect'].map((word) => { const button = [...document.querySelectorAll('.mcpi button.is-compact')].find((candidate) => candidate.textContent.startsWith(word)); button.classList.remove('is-said'); const label = button.querySelector('span').getBoundingClientRect(); return [word, button.title.startsWith(word), label.width <= 1, button.getBoundingClientRect().width < 60] })`,
      ),
      [
        ['Ping', true, true, true],
        ['Reconnect', true, true, true],
      ],
    )
    assert.ok(await browser.run(`$t.button('Run').querySelector('span').getBoundingClientRect().width > 10`), 'Run keeps its word')
    await browser.send('Emulation.clearDeviceMetricsOverride')
  })

  await suite.test('Ping answers with a time', async () => {
    await browser.run(`[...document.querySelectorAll('button')].find((button) => button.textContent.startsWith('Ping')).click()`)
    await browser.until(`[...document.querySelectorAll('button')].some((button) => /^Ping \\d+ ms$/.test(button.textContent))`)
  })

  /* Which revision of the protocol a server speaks: shown in the head, with what it means, and in Debug with how it was found. */
  const proto = `(() => { const line = document.querySelector('.mcpi-proto'); const note = document.querySelector('.mcpi-proto-note'); const debug = document.querySelector('.mcpi-dbg-proto'); return { text: line && line.textContent, level: line && line.dataset.level, era: line && line.dataset.era, note: note && !note.hidden ? note.textContent : '', debug: debug && !debug.hidden ? debug.textContent : '', debugLevel: debug && debug.dataset.level } })()`
  const openAt = async (path: string) => {
    await open('?u=' + mcp.base + path)
    await browser.until(`$t.status() === 'Connected' && document.querySelector('.mcpi-proto')`)
    await browser.run(`$t.tab('Debug').click()`)
    await browser.until(`document.querySelector('.mcpi-dbg-proto') && !document.querySelector('.mcpi-dbg-proto').hidden`, 3000)
    return browser.run(proto)
  }

  await suite.test('a 2026-07-28 server: shown as current, spoken to without initialize, with Ping, a list change and elicitation working', async () => {
    const protocol = await openAt('/modern-mcp')
    assert.deepEqual([protocol.text, protocol.level, protocol.era, protocol.note], ['protocol 2026-07-28 (current)', 'current', 'modern', ''])
    assert.match(protocol.debug, /^Protocol 2026-07-28 \| the server answered server\/discover: no initialize, no session\.$/)
    const rows: string[] = await browser.run(`[...document.querySelectorAll('.mcpi-dbg-row summary code')].map((code) => code.textContent)`)
    assert.ok(rows.some((row) => row.includes('server/discover')) && !rows.some((row) => row.includes('initialize')), 'discover, and no initialize')
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-dbg-row[data-level=fail]').length`), 0)
    /* The logging level is a 2025 request, so it is not offered. Ping sends server/discover, and says so. */
    assert.equal(await browser.run(`document.querySelector('.mcpi-level').hidden`), true)
    assert.match(
      await browser.run(`[...document.querySelectorAll('button')].find((button) => button.textContent.startsWith('Ping')).title`),
      /server\/discover/,
    )
    await browser.run(`[...document.querySelectorAll('button')].find((button) => button.textContent.startsWith('Ping')).click()`)
    await browser.until(`[...document.querySelectorAll('button')].some((button) => /^Ping \\d+ ms$/.test(button.textContent))`)
    /* Elicitation: the server answers "input required", and the same form appears. */
    await browser.run(`$t.tab('Tools').click(); $t.pick('ask_name'); $t.run()`)
    await browser.until(`document.querySelector('.mcpi-ask')`)
    await browser.run(`$t.set($t.field('name', '.mcpi-ask'), 'Ada'); true`)
    await agree(`$t.button('Accept', document.querySelector('.mcpi-ask'))`)
    await browser.until(`$t.out().includes('Ada')`)
    /* A list change arrives on the stream the client opened. */
    const before = await browser.run(`$t.count('Tools')`)
    await browser.run(`$t.pick('add_tool'); $t.run()`)
    await browser.until(`$t.count('Tools') === ${before} + 1`, 5000)
  })

  await suite.test('a 2025-11-25 server: an info note that it is the earlier way and fine, and Debug says the probe was not answered', async () => {
    const protocol = await openAt('/mcp')
    assert.deepEqual([protocol.text, protocol.level, protocol.era], ['protocol 2025-11-25 (earlier way)', 'info', 'legacy'])
    assert.match(
      protocol.note,
      /^Connected the earlier way: an initialize handshake and a session, at revision 2025-11-25\. That is fine, and the specification still allows it\.$/,
    )
    assert.match(
      protocol.debug,
      /^Protocol 2025-11-25 \| initialize handshake and a session\. The 2026-07-28 probe \(server\/discover\) was tried first and got "400 .*" for an answer, so the earlier way was used\. That is fine: the specification still allows it\. Show the probe$/,
    )
    assert.equal(protocol.debugLevel, 'info')
    /* The probe is a row marked as expected, not as failed, and the Debug tab carries no error mark. */
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-dbg-row[data-level=fail]').length`), 0)
    assert.equal(await browser.run(`!!document.querySelector('.mcpi-tab i.is-bad')`), false)
    await browser.run(`$t.button('Show the probe', document.querySelector('.mcpi-dbg-proto')).click()`)
    await browser.until(`document.querySelector('.mcpi-dbg-row.is-hit .mcpi-dbg-hint')`, 3000)
    assert.match(await browser.run(`document.querySelector('.mcpi-dbg-row.is-hit').textContent`), /server\/discover.*Nothing is wrong\./)
    assert.equal(await browser.run(`document.querySelector('.mcpi-level').hidden`), false, 'the logging level is offered the 2025 way')
  })

  await suite.test('an older server: a warning that names what came later, or says that everything works', async () => {
    const old = await openAt('/rev-2025-03-26-mcp')
    assert.deepEqual([old.text, old.level, old.era, old.debugLevel], ['protocol 2025-03-26 (older revision)', 'warn', 'legacy', 'warn'])
    assert.match(
      old.note,
      /^This server speaks revision 2025-03-26, an older one\. It works here\. These came with a later revision, so it may not offer them: asking you for input \(elicitation, 2025-06-18\), display titles \(2025-06-18\)\.$/,
    )
    assert.equal(await browser.run(`document.querySelector('.mcpi-status').textContent`), 'Connected', 'a warning, not a failure')
    const mid = await openAt('/rev-2025-06-18-mcp')
    assert.deepEqual([mid.text, mid.level], ['protocol 2025-06-18 (older revision)', 'warn'])
    assert.equal(mid.note, 'This server speaks revision 2025-06-18, an older one. Everything this inspector does works with it.')
  })

  await suite.test('Run pressed while Reconnect is still connecting waits for it, and is answered', async () => {
    await open('?s=local')
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.pick('echo'); $t.set($t.field('text'), 'after reconnect')`)
    /* Both in one turn: the connection is still being made when Run is pressed. */
    await browser.run(`$t.button('Reconnect').click(); $t.run()`)
    await browser.until(`$t.out().includes('after reconnect')`, 8000)
    assert.doesNotMatch(await browser.run(`$t.out()`), /CORS|does not allow/)
    assert.equal(await browser.run(`$t.status()`), 'Connected')
    assert.equal(await browser.run(`$t.field('text').value`), 'after reconnect', 'the form was not drawn again under the call')
    /* Ping waits the same way, where it used to start a connection of its own over the one under way. */
    await browser.run(
      `$t.button('Reconnect').click(); [...document.querySelectorAll('.mcpi-main button')].find((button) => /^Ping/.test(button.textContent)).click()`,
    )
    await browser.until(`[...document.querySelectorAll('.mcpi-main button')].some((button) => /^Ping \\d+ ms$/.test(button.textContent))`, 8000)
    assert.equal(await browser.run(`$t.status()`), 'Connected')
    assert.equal(await browser.run(`!!$t.field('text')`), true, 'the tool is still drawn')
  })

  await suite.test('copy as curl in Korean, at phone width', async () => {
    await browser.send('Browser.grantPermissions', { origin, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] })
    await browser.send('Emulation.setFocusEmulationEnabled', { enabled: true })
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
    await browser.run(
      `new Promise((done) => document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/mcp-inspector.css', onload: () => done(true) })))`,
    )
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { lang: 'ko', registry: null, servers: [{ key: 'local', name: 'Local', url: ${JSON.stringify(mcp.base + '/mcp')} }], syncUrl: false }); document.querySelector('.mcpi-server').click(); true`,
    )
    await browser.until(`$t.status() === '연결됨'`)
    await browser.run(`$t.tab('디버그').click()`)
    const row = `[...document.querySelectorAll('.mcpi-dbg-row')].find((row) => row.querySelector('code').textContent.includes('tools/list'))`
    await browser.run(`${row}.open = true`)
    await browser.until(`${row}.querySelector('.mcpi-dbg-curl')`)
    assert.equal(await browser.run(`${row}.querySelector('.mcpi-dbg-curl').title`), 'curl 명령어로 복사 (비밀 값은 채울 자리로 남겨요)')
    await browser.run(`${row}.querySelector('.mcpi-dbg-curl').click()`)
    await browser.until(`!${row}.querySelector('.mcpi-dbg-curl-said').hidden`, 3000)
    assert.equal(await browser.run(`${row}.querySelector('.mcpi-dbg-curl-said').textContent`), '복사했어요. <session-id> 자리를 채운 뒤 실행하세요.')
    assert.equal(await browser.run(`${row}.querySelector('.mcpi-dbg-curl').getBoundingClientRect().right <= innerWidth`), true)
    await browser.send('Emulation.clearDeviceMetricsOverride')
    await browser.run(`inst.destroy(); true`)
  })

  const ask = `document.querySelector('.mcpi-asks .mcpi-ask')`
  const askText = (part: string) => `${ask}.querySelector('${part}')?.textContent`
  const askButtons = `[...${ask}.querySelectorAll('.mcpi-actions button, .mcpi-actions a')].map((button) => button.textContent)`
  /* Notes the address each press of Open would go to, and keeps the test from leaving for it. */
  const spyOnOpen = `window.opened = []; document.addEventListener('click', (event) => { const link = event.target.closest('a.mcpi-ask-open'); if (link) { event.preventDefault(); opened.push([link.href, link.target, link.rel]) } }, true)`
  const openVisit = async (path: string, args: Record<string, string> = {}) => {
    await open('?u=' + mcp.base + path)
    await browser.until(`$t.status() === 'Connected'`)
    const set = Object.entries(args).map(([name, value]) => `$t.set($t.field('${name}'), '${value}')`)
    await browser.run([`$t.pick('visit')`, ...set, spyOnOpen, `$t.run()`].join('; '))
    await browser.until(ask)
  }

  await suite.test('asked to open an address: shown whole, opened only on Open, and the box goes when the server is done', async () => {
    await openVisit('/visit-mcp', { held: 'true' })
    assert.equal(await browser.run(askText('.mcpi-ask-msg')), 'Confirm on the page.')
    assert.equal(await browser.run(askText('.mcpi-ask-url')), 'https://pay.example.com/connect?session=1')
    assert.equal(await browser.run(askText('.mcpi-ask-url b')), 'pay.example.com')
    assert.equal(await browser.run(askText('.mcpi-ask-note')), 'The server sent this address. Press Open to open it in a new tab.')
    assert.deepEqual(await browser.run(askButtons), ['Open', 'Decline', 'Cancel'])
    assert.equal(await browser.run(`opened.length`), 0)
    /* A finger that was already coming down when the box appeared, as over a screen that asks for two taps. */
    await browser.run(
      `window.early = new MouseEvent('click', { bubbles: true, cancelable: true }); ${ask}.querySelector('.mcpi-ask-open').dispatchEvent(early); opened.length = 0; true`,
    )
    assert.equal(await browser.run(`!!${ask}.querySelector('.mcpi-ask-open')`), true, 'not taken for an answer')
    /* Only the Open link points there, and nothing was fetched from it. */
    assert.deepEqual(
      await browser.run(`[...document.querySelectorAll('[href*="pay.example.com"], [src*="pay.example.com"]')].map((element) => element.className)`),
      ['mcpi-run mcpi-ask-open'],
    )
    assert.equal(await browser.run(`performance.getEntriesByType('resource').some((entry) => entry.name.includes('pay.example.com'))`), false)
    await agree(`${ask}.querySelector('.mcpi-ask-open')`)
    assert.deepEqual(await browser.run(`opened`), [['https://pay.example.com/connect?session=1', '_blank', 'noopener noreferrer']])
    assert.equal(
      await browser.run(askText('.mcpi-ask-note')),
      'Opened in a new tab. Finish there and come back: this box closes when the server says it is done.',
    )
    assert.deepEqual(await browser.run(askButtons), [])
    assert.equal(await browser.run(`${ask}.querySelector('.mcpi-ask-close').title`), 'Close')
    assert.equal(await browser.run(`document.activeElement === ${ask}.querySelector('.mcpi-ask-close')`), true, 'the keyboard is not sent back to the top')
    mcp.finishVisit()
    await browser.until(`!${ask} && $t.out().includes('accept')`)
    assert.equal(await browser.run(`document.activeElement === document.querySelector('.mcpi-pane .mcpi-run')`), true, 'the keyboard goes back to Run')
  })

  await suite.test(
    'asked to open an address: Decline, Cancel, closing the waiting box, a middle click, Reconnect, and a server done before an answer',
    async () => {
      for (const [press, action] of [
        ['Decline', 'decline'],
        ['Cancel', 'cancel'],
      ]) {
        await openVisit('/visit-mcp')
        await browser.run(`$t.button('${press}', ${ask}).focus(); $t.button('${press}', ${ask}).click()`)
        await browser.until(`!${ask} && $t.out().includes('${action}')`)
        assert.equal(await browser.run(`document.activeElement === document.querySelector('.mcpi-pane .mcpi-run')`), true)
        assert.equal(await browser.run(`opened.length`), 0)
      }

      /* A middle click opens it in a new tab as well, and is the same answer. Closed at once, the box takes nothing back. */
      await openVisit('/visit-mcp')
      await agree(`${ask}.querySelector('.mcpi-ask-open')`, `dispatchEvent(new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true }))`)
      assert.equal(await browser.run(`${ask}.querySelector('.mcpi-ask-open')`), null, 'answered once: the link is gone')
      await browser.run(`${ask}.querySelector('.mcpi-ask-close').click()`)
      await browser.until(`!${ask} && $t.out().includes('accept')`)

      /* A box waiting for a server goes when that connection does. */
      await openVisit('/visit-mcp')
      await agree(`${ask}.querySelector('.mcpi-ask-open')`)
      await browser.run(`$t.button('Reconnect').click()`)
      await browser.until(`!${ask}`)

      await openVisit('/visit-mcp', { held: 'true', early: 'true' })
      mcp.finishVisit()
      await browser.until(`!${ask} && $t.out().includes('cancel')`)
      assert.equal(await browser.run(`opened.length`), 0)
    },
  )

  await suite.test('asked to open an address with a name before @: said that it is not the site, and where it goes', async () => {
    await openVisit('/visit-mcp', { url: 'https://bank.example.com@evil.example/login' })
    assert.equal(await browser.run(askText('.mcpi-ask-url b')), 'evil.example')
    assert.equal(await browser.run(askText('.mcpi-ask-named')), 'The part before @ is not the site. This opens evil.example.')
    await browser.run(`$t.button('Decline', ${ask}).click()`)
    await browser.until(`!${ask}`)
    await openVisit('/visit-mcp')
    assert.equal(await browser.run(`${ask}.querySelector('.mcpi-ask-named')`), null, 'not for a plain address')
    await browser.run(`$t.button('Decline', ${ask}).click()`)
    await browser.until(`!${ask}`)
  })

  await suite.test('asked to open an address that is not https: it is shown, and cannot be opened', async () => {
    await openVisit('/visit-mcp', { url: 'http://pay.example.com/connect' })
    assert.equal(await browser.run(askText('.mcpi-ask-url')), 'http://pay.example.com/connect')
    assert.equal(await browser.run(askText('.mcpi-ask-note')), 'Only an https address can be opened.')
    assert.deepEqual(await browser.run(askButtons), ['Decline', 'Cancel'])
    await browser.run(`$t.button('Decline', ${ask}).click()`)
    await browser.until(`!${ask}`)
  })

  await suite.test('a 2026-07-28 server asks for an address too: with no way to say it is done, the person closes the box', async () => {
    await openVisit('/visit-modern-mcp')
    await agree(`${ask}.querySelector('.mcpi-ask-open')`)
    assert.equal(await browser.run(askText('.mcpi-ask-note')), 'Opened in a new tab. Finish there, then close this box.')
    await browser.until(`$t.out().includes('accept')`)
    await browser.run(`${ask}.querySelector('.mcpi-ask-close').click()`)
    assert.equal(await browser.run(ask), null)
  })

  await suite.test('a form that asks for a secret says it should not, on that field only', async () => {
    await open('?u=' + mcp.base + '/visit-mcp')
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.pick('secrets'); $t.run()`)
    await browser.until(ask)
    assert.deepEqual(
      await browser.run(
        `[...${ask}.querySelectorAll('.mcpi-ask-secret')].map((note) => note.closest('.mcpi-field').querySelector('[data-field]').dataset.field)`,
      ),
      ['api_key'],
    )
    assert.equal(await browser.run(askText('.mcpi-ask-secret')), 'A server should not ask for a secret this way. Do not type it unless you trust this server.')
    assert.equal(
      await browser.run(`document.getElementById($t.field('api_key', '.mcpi-ask').getAttribute('aria-describedby')).textContent`),
      'A server should not ask for a secret this way. Do not type it unless you trust this server.',
      'read out with the field',
    )
    assert.equal(await browser.run(`$t.field('city', '.mcpi-ask').hasAttribute('aria-describedby')`), false)
    await browser.run(`$t.button('Cancel', ${ask}).click()`)
  })

  await suite.test('the address question and the secret warning in Korean, at phone width', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
    await browser.run(
      `new Promise((done) => document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/mcp-inspector.css', onload: () => done(true) })))`,
    )
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { lang: 'ko', registry: null, servers: [{ key: 'v', name: 'Visit', url: ${JSON.stringify(mcp.base + '/visit-mcp')} }], syncUrl: false }); document.querySelector('.mcpi-server').click(); true`,
    )
    await browser.until(`$t.status() === '연결됨'`)
    const long = 'https://bank.example.com@pay.example.com/' + 'a'.repeat(200)
    await browser.run(`$t.pick('visit'); $t.set($t.field('url'), '${long}'); ${spyOnOpen}; $t.run()`)
    await browser.until(ask)
    assert.equal(await browser.run(askText('.mcpi-ask-note')), '서버가 보낸 주소예요. 열기를 누르면 새 탭에서 열려요.')
    assert.equal(await browser.run(askText('.mcpi-ask-named')), '@ 앞부분은 사이트가 아니에요. 실제로 열리는 곳: pay.example.com')
    assert.equal(await browser.run(askText('.mcpi-label')), 'Elicitation: Visit')
    assert.deepEqual(await browser.run(askButtons), ['열기', '거절', '취소'])
    assert.equal(await browser.run(`${ask}.scrollWidth <= ${ask}.clientWidth && ${ask}.getBoundingClientRect().right <= innerWidth`), true)
    await browser.run(`$t.button('취소', ${ask}).click(); $t.pick('secrets'); $t.run()`)
    await browser.until(`${ask}?.querySelector('.mcpi-ask-secret')`)
    assert.equal(await browser.run(askText('.mcpi-ask-secret')), '서버는 비밀 값을 이렇게 물으면 안 돼요. 믿는 서버가 아니면 입력하지 마세요.')
    await browser.send('Emulation.clearDeviceMetricsOverride')
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('a request stopped by the timeout says why, in English and in Korean', async () => {
    await open('?server=local')
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.pick('slow'); true`)
    /* The SDK's 60 s timer is made short in the page, ahead of the tool's first progress, which would start it over. */
    const shortenTimeout = `window.realSetTimeout = setTimeout; window.setTimeout = (fn, ms, ...rest) => realSetTimeout(fn, ms === 60000 ? 10 : ms, ...rest)`
    await browser.run(`${shortenTimeout}; $t.run()`)
    /* The error panel: what kind it is, then the sentence. */
    const panel = `[...document.querySelectorAll('.mcpi-pane .mcpi-res > *')].map((part) => part.textContent).join(' | ')`
    await browser.until(
      `${panel} === 'The request failed on the way | Nothing came from the server for 60 seconds, so the request was stopped. | Change the limit'`,
    )
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { lang: 'ko', registry: null, servers: [{ key: 'local', name: 'Local', url: ${JSON.stringify(mcp.base + '/mcp')} }], syncUrl: false }); document.querySelector('.mcpi-server').click(); true`,
    )
    await browser.until(`document.querySelector('.mcpi-pane .mcpi-run')`)
    await browser.run(`${shortenTimeout}; $t.pick('slow'); $t.run()`)
    await browser.until(`${panel} === '요청이 도중에 실패했어요 | 60초 동안 서버에서 응답이 없어 요청을 멈췄어요. | 시간 제한 바꾸기'`)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('Cmd+Enter or Ctrl+Enter in a field runs the tool or gets the prompt, and nothing else does', async () => {
    const CTRL = 2
    const META = 4
    const press = async (modifiers: number) => {
      const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers }
      await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', ...enter })
      await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', ...enter })
    }
    const type = (name: string, value: string) => browser.run(`$t.set($t.field('${name}'), '${value}'); $t.field('${name}').focus()`)
    const idle = `!document.querySelector('.mcpi-pane .mcpi-run').hasAttribute('aria-busy')`
    await open('?server=local')
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.pick('echo'); true`)
    await type('text', '')
    await press(CTRL)
    assert.equal(await browser.run(`document.querySelector('.mcpi-pane .mcpi-field-err').textContent`), 'This field is required.', 'checked as Run checks')
    await type('text', 'with ctrl')
    await press(CTRL)
    await browser.until(`$t.out().includes('with ctrl') && ${idle}`)
    await type('text', 'with meta')
    await press(META)
    await browser.until(`$t.out().includes('with meta') && ${idle}`)
    /* Enter alone, a held key and the Enter that ends a composition send nothing. */
    await type('text', 'not sent')
    await press(0)
    for (const more of ['repeat: true', 'isComposing: true'])
      await browser.run(`$t.field('text').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, ${more} }))`)
    assert.equal(await browser.run(idle), true)
    assert.equal(await browser.run(`$t.out().includes('not sent')`), false)

    await browser.run(`$t.tab('Prompts').click()`)
    await type('lang', 'korean')
    await press(META)
    await browser.until(`$t.out().includes('hello in korean')`)

    /* A resource template's form is neither a tool's nor a prompt's. */
    await open('?u=' + mcp.base + '/rich-mcp')
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.tab('Resources').click(); [...document.querySelectorAll('.mcpi-pick')].find((option) => option.textContent.includes('item')).click()`)
    await type('id', '7')
    await press(CTRL)
    assert.equal(await browser.run(`document.querySelector('.mcpi-pane .mcpi-out').hidden`), true)
  })

  await suite.test('a resource template is filled in and read, and a resource is subscribed to and let go', async () => {
    await open('?u=' + mcp.base + '/rich-mcp')
    await browser.until(`$t.status() === 'Connected'`)
    assert.equal(await browser.run(`$t.count('Resources')`), 3, 'the resource and the two templates')
    await browser.run(`$t.tab('Resources').click(); [...document.querySelectorAll('.mcpi-pick')].find((option) => option.textContent.includes('item')).click()`)
    await browser.run(`$t.set($t.field('id'), '7'); $t.run()`)
    await browser.until(`$t.out().includes('item 7')`)
    await browser.run(`[...document.querySelectorAll('.mcpi-pick')].find((option) => option.textContent === 'clock').click()`)
    const sub = `[...document.querySelectorAll('.mcpi-pane .mcpi-btn')].find((button) => /subscribe/i.test(button.textContent))`
    assert.equal(await browser.run(sub + '.textContent'), 'Subscribe')
    await browser.run(sub + '.click()')
    await browser.until(sub + `.textContent === 'Unsubscribe' && ${sub}.getAttribute('aria-pressed') === 'true'`)
    await browser.run(sub + '.click()')
    await browser.until(sub + `.textContent === 'Subscribe'`)

    /* A reconnect ends the subscription: the button says so, on the pane in view and on one kept while another tab was open. */
    await browser.run(sub + '.click()')
    await browser.until(sub + `.textContent === 'Unsubscribe'`)
    await browser.run(`$t.button('Reconnect').click(); true`)
    await browser.until(`$t.status() === 'Connected' && ${sub}.textContent === 'Subscribe' && ${sub}.getAttribute('aria-pressed') === 'false'`, 8000)
    await browser.run(sub + '.click()')
    await browser.until(sub + `.textContent === 'Unsubscribe'`)
    await browser.run(`$t.tab('Tools').click(); $t.button('Reconnect').click(); true`)
    await browser.until(`$t.status() === 'Connected' && document.querySelector('.mcpi-pick')`, 8000)
    await browser.run(`$t.tab('Resources').click(); true`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-pick.is-on').textContent`), 'clock')
    assert.deepEqual(await browser.run(`[${sub}.textContent, ${sub}.getAttribute('aria-pressed')]`), ['Subscribe', 'false'])
  })

  await suite.test('a list of numbers or booleans is sent as numbers and booleans, and a word in it is stopped', async () => {
    await open('?u=' + mcp.base + '/rich-mcp')
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.tab('Tools').click(); $t.pick('types'); $t.set($t.field('nums'), '1, two'); $t.run()`)
    assert.equal(await browser.run(`$t.field('nums').closest('.mcpi-field').querySelector('.mcpi-field-err').textContent`), 'Enter a number.')
    await browser.run(`$t.set($t.field('nums'), '1, 2.5, 1e3'); $t.set($t.field('flags'), 'true, maybe'); $t.run()`)
    assert.equal(await browser.run(`$t.field('flags').closest('.mcpi-field').querySelector('.mcpi-field-err').textContent`), 'Enter true or false.')
    assert.equal(await browser.run(`$t.out()`), '', 'nothing is sent')
    await browser.run(`$t.set($t.field('flags'), 'true, false'); $t.run()`)
    await browser.until(`$t.out().includes('nums')`)
    assert.deepEqual(JSON.parse(await browser.run(`$t.out()`)), { nums: ['number', 'number', 'number'], flags: ['boolean', 'boolean'] })
  })

  await suite.test('a long form: required and enum fields first, four shown, the rest folded; selects start empty; an error in the fold opens it', async () => {
    await open('?u=' + mcp.base + '/rich-mcp')
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.tab('Tools').click(); $t.pick('many'); true`)
    const shown = await browser.run(`[...document.querySelectorAll('.mcpi-pane .mcpi-form > .mcpi-field [data-field]')].map((field) => field.dataset.field)`)
    assert.deepEqual(shown, ['a', 'mode', 'level', 'flag'], 'the main ones (required, enum) and then the first other, in schema order')
    assert.deepEqual(await browser.run(`[...document.querySelectorAll('.mcpi-pane .mcpi-more [data-field]')].map((field) => field.dataset.field)`), [
      'b',
      'c',
      'n',
    ])
    assert.match(await browser.run(`document.querySelector('.mcpi-pane .mcpi-more summary').textContent`), /3/)
    /* A required select starts on "Choose…", not on its first value. */
    assert.deepEqual(await browser.run(`[$t.field('mode').value, $t.field('mode').options[0].textContent, $t.field('flag').value]`), ['', 'Choose…', ''])
    /* Run with the required ones empty and a bad number in the fold: all flagged, and the fold opens. */
    await browser.run(`$t.set($t.field('n'), 'abc'); $t.run()`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-pane .mcpi-more').open`), true)
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-pane .mcpi-field.is-bad').length`), 3)
    assert.equal(await browser.run(`$t.out()`), '')
    /* Filled in: a number enum goes as a number, a boolean as a boolean. */
    await browser.run(
      `$t.set($t.field('mode'), 'slow'); $t.set($t.field('level'), '2'); $t.set($t.field('flag'), 'false'); $t.set($t.field('n'), '.5'); $t.run()`,
    )
    await browser.until(`$t.out().includes('mode')`)
    assert.deepEqual(JSON.parse(await browser.run(`$t.out()`)), { mode: 'string:slow', level: 'number:2', flag: 'boolean:false', n: 'number:0.5' })
  })

  await suite.test('Run is pressed the first time from a field with a hint, by mouse and by finger, though the hint goes away', async () => {
    const mouse = (type: string, at: { x: number; y: number }) => browser.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 })
    const touch = (type: string, touchPoints: { x: number; y: number }[]) => browser.send('Input.dispatchTouchEvent', { type, touchPoints })
    const presses = {
      mouse: async (at: { x: number; y: number }) => {
        await mouse('mousePressed', at)
        await mouse('mouseReleased', at)
      },
      finger: async (at: { x: number; y: number }) => {
        await touch('touchStart', [at])
        await touch('touchEnd', [])
      },
    }
    const field = `$t.field('a').closest('.mcpi-field')`
    const hint = `${field}.querySelector('.mcpi-hint').offsetHeight`
    /* Near the lower edge of Run, where the smallest move is enough to miss it. */
    const lowInRun = `(() => { const run = document.querySelector('.mcpi-pane .mcpi-run'); run.scrollIntoView({ block: 'center' }); const box = run.getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.bottom - 6 } })()`
    try {
      for (const [press, width] of [
        ['mouse', 1200],
        ['mouse', 390],
        ['finger', 390],
      ] as const) {
        const isPhone = press === 'finger'
        await browser.send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: isPhone })
        await browser.send('Emulation.setTouchEmulationEnabled', { enabled: isPhone, maxTouchPoints: isPhone ? 5 : 1 })
        await open('?u=' + mcp.base + '/rich-mcp')
        await browser.until(`$t.status() === 'Connected'`)
        await browser.run(`$t.tab('Tools').click(); $t.pick('many'); $t.set($t.field('mode'), 'slow'); $t.set($t.field('flag'), 'true'); true`)
        await browser.run(`$t.set($t.field('a'), '${press}'); $t.field('a').focus(); true`)
        assert.ok((await browser.run(hint)) > 0, 'the hint shows')
        await presses[press](await browser.run(lowInRun))
        await browser.until(`$t.out().includes('string:${press}')`)
        assert.equal(await browser.run(hint), 0, `${press} at ${width}: the hint is gone`)
        await browser.until(`${field}.style.minHeight === ''`)

        /* Let go beside the button, or taken over by a scroll: nothing runs, and the field is as high as it needs. */
        await browser.run(`$t.set($t.field('a'), 'not sent'); $t.field('a').focus(); true`)
        const at = await browser.run(lowInRun)
        if (isPhone) {
          await touch('touchStart', [at])
          assert.notEqual(await browser.run(`${field}.style.minHeight`), '')
          await touch('touchCancel', [])
        } else {
          await mouse('mousePressed', at)
          assert.notEqual(await browser.run(`${field}.style.minHeight`), '')
          await mouse('mouseReleased', { x: at.x, y: at.y + 60 })
        }
        await browser.until(`${field}.style.minHeight === ''`)
        assert.equal(await browser.run(`$t.out().includes('not sent')`), false)
      }
    } finally {
      await browser.send('Emulation.setTouchEmulationEnabled', { enabled: false })
      await browser.send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 900, deviceScaleFactor: 1, mobile: false })
    }
  })

  await suite.test('answers: an image is shown, a link in text can be followed, and structured content alone is shown as JSON', async () => {
    await open('?u=' + mcp.base + '/rich-mcp')
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.tab('Tools').click(); $t.pick('media'); $t.run()`)
    await browser.until(`document.querySelector('.mcpi-pane .mcpi-res img')`)
    assert.match(await browser.run(`document.querySelector('.mcpi-pane .mcpi-res img').src`), /^data:image\/png;base64,iVBOR/)
    const link = await browser.run(
      `(() => { const anchor = document.querySelector('.mcpi-pane .mcpi-res a'); return [anchor.href, anchor.target, anchor.rel] })()`,
    )
    assert.equal(link[0], 'https://example.com/doc')
    await browser.run(`$t.pick('structured'); $t.run()`)
    await browser.until(`$t.out().includes('total')`)
    assert.deepEqual(JSON.parse(await browser.run(`$t.out()`)), { total: 42 })
  })

  const answerBox = `document.querySelector('.mcpi-pane .mcpi-res')`
  const runTool = async (name: string, set = '') => {
    await browser.run(`$t.pick('${name}'); ${set} $t.run()`)
    await browser.until(`${answerBox} && !document.querySelector('.mcpi-pane .mcpi-run').hasAttribute('aria-busy')`)
  }

  await suite.test('answers: audio plays in a player, and a type the browser cannot play is said, with the text beside it', async () => {
    await open('?u=' + mcp.base + '/rich-mcp')
    await browser.until(`$t.status() === 'Connected'`)
    await runTool('sound')
    assert.deepEqual(
      await browser.run(
        `(() => { const audio = ${answerBox}.querySelector('audio'); return [${answerBox}.querySelector('pre').textContent, audio.controls, audio.src.slice(0, 27), ${answerBox}.querySelector('.mcpi-audio .mcpi-part-tag').textContent] })()`,
      ),
      ['Here is the sound.', true, 'data:audio/wav;base64,UklGR', 'audio/wav'],
    )
    /* The browser reads it as sound: a tenth of a second long. */
    const seconds = await browser.run(
      `new Promise((done) => { const audio = ${answerBox}.querySelector('audio'); if (audio.readyState >= 1) done(audio.duration); else audio.addEventListener('loadedmetadata', () => done(audio.duration)) })`,
    )
    assert.ok(Math.abs(seconds - 0.1) < 0.01, String(seconds))
    assert.equal(await browser.run(`${answerBox}.querySelector('.mcpi-audio .mcpi-hint')`), null)
    const playerTheme = `getComputedStyle(${answerBox}.querySelector('audio')).colorScheme`
    assert.equal(await browser.run(playerTheme), 'light')
    await browser.run(`document.querySelector('.mcpi').dataset.mcpiTheme = 'dark'; true`)
    assert.equal(await browser.run(playerTheme), 'dark', 'the player is light or dark as the inspector is')
    await browser.run(`delete document.querySelector('.mcpi').dataset.mcpiTheme; true`)
    await runTool('sound', `$t.set($t.field('mime'), 'audio/x-none');`)
    assert.equal(await browser.run(`${answerBox}.querySelector('audio')`), null)
    assert.equal(
      await browser.run(`${answerBox}.querySelector('.mcpi-audio .mcpi-hint').textContent`),
      'This browser cannot play audio/x-none. Open JSON to see the data.',
    )
  })

  await suite.test('answers: resource links show their name and address, and only an http(s) one is a link', async () => {
    await runTool('links')
    const shown = await browser.run(
      `[...${answerBox}.querySelectorAll('.mcpi-res-link')].map((card) => { const uri = card.querySelector('.mcpi-res-link-uri'); return [card.querySelector('b').textContent, card.querySelector('.mcpi-part-tag')?.textContent || '', card.querySelector('.mcpi-res-link-desc')?.textContent || '', uri.tagName, uri.textContent, uri.getAttribute('href'), uri.target || '', uri.rel || ''] })`,
    )
    assert.deepEqual(shown, [
      [
        'Functions overview',
        'text/html',
        'An introduction',
        'A',
        'https://docs.example.com/functions',
        'https://docs.example.com/functions',
        '_blank',
        'noopener noreferrer',
      ],
      ['report.csv', 'text/csv', '', 'CODE', 'file:///data/report.csv', null, '', ''],
      ['not a page', '', '', 'CODE', 'javascript:alert(1)', null, '', ''],
      /* Nor is one that would not go where it reads: a name before its host, or a host in other letters. */
      ['another site', '', '', 'CODE', 'https://docs.example.com@other.example/functions', null, '', ''],
      ['other letters', '', '', 'CODE', 'https://d\u043Ecs.example.com/functions', null, '', ''],
    ])
    assert.equal(await browser.run(`${answerBox}.querySelector('pre').textContent`), 'Found 2 documents.', 'the text comes first')
  })

  await suite.test('answers: an SVG picture is drawn, but not one that asks for its own shapes over and over', async () => {
    const picture = `${answerBox}.querySelector('img')`
    await runTool('picture')
    await browser.until(`${picture} && ${picture}.naturalWidth === 100`)
    assert.match(await browser.run(`${picture}.src`), /^data:image\/svg\+xml;base64,/)
    for (const kind of ['use', 'mask', 'marker', 'sheet', 'inner', 'entity']) {
      const started = Date.now()
      await runTool('picture', `$t.set($t.field('kind'), '${kind}');`)
      assert.deepEqual(
        await browser.run(`[${answerBox}.querySelectorAll('img').length, ${answerBox}.querySelector('.mcpi-hint').textContent]`),
        [0, 'This SVG picture is not drawn: it draws its shapes so many times over that the page would freeze. Open JSON to see the data.'],
        kind,
      )
      assert.ok(Date.now() - started < 5000, kind + ': the page did not stop')
    }
    /* The data is all there under JSON. */
    await browser.run(`document.querySelector('.mcpi-pane .mcpi-json').click()`)
    assert.equal(JSON.parse(await browser.run(`${answerBox}.textContent`)).content[0].mimeType, 'image/svg+xml')
    await browser.run(`document.querySelector('.mcpi-pane .mcpi-json').click()`)
    /* A kind with a comma in it would put the picture into the address itself: it is read as a PNG, which this is not. */
    await runTool('picture', `$t.set($t.field('kind'), 'use'); $t.set($t.field('mime'), 'image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>');`)
    assert.match(await browser.run(`${picture}.src`), /^data:image\/png;base64,/)
    assert.equal(await browser.run(`${picture}.naturalWidth`), 0)
    await runTool('picture', `$t.set($t.field('kind'), ''); $t.set($t.field('mime'), '');`)
    await browser.until(`${picture} && ${picture}.naturalWidth === 100`)
  })

  await suite.test('answers: structured content under the text, folded when long, and the same again from History', async () => {
    await runTool('forecast')
    assert.deepEqual(
      await browser.run(
        `(() => { const box = ${answerBox}.querySelector('.mcpi-structured'); return [${answerBox}.firstElementChild.textContent, box.open, box.querySelector('summary').textContent, JSON.parse(box.querySelector('pre').textContent)] })()`,
      ),
      ['Seoul, 2 days.', true, 'Structured content', { city: 'Seoul', days: [0, 1] }],
    )
    await runTool('forecast', `$t.set($t.field('days'), '30');`)
    assert.deepEqual(
      await browser.run(
        `(() => { const box = ${answerBox}.querySelector('.mcpi-structured'); return [box.open, box.querySelector('summary').textContent] })()`,
      ),
      [false, 'Structured content (35 lines)'],
    )
    /* JSON still shows the whole answer as it came. */
    await browser.run(`document.querySelector('.mcpi-pane .mcpi-json').click()`)
    assert.equal(JSON.parse(await browser.run(`${answerBox}.textContent`)).structuredContent.days.length, 30)
    await browser.run(`document.querySelector('.mcpi-pane .mcpi-json').click()`)
    /* Pressed in History, the first call is drawn the same way. */
    await browser.until(`document.querySelectorAll('.mcpi-pane .mcpi-past-row').length === 2`)
    await browser.run(`[...document.querySelectorAll('.mcpi-pane .mcpi-past-row')].pop().click()`)
    assert.deepEqual(await browser.run(`[${answerBox}.querySelector('.mcpi-structured').open, ${answerBox}.firstElementChild.textContent]`), [
      true,
      'Seoul, 2 days.',
    ])
    /* The type an earlier test gave stays in the form on this visit, so it is emptied here. */
    await runTool('sound', `$t.set($t.field('mime'), '');`)
    await browser.run(`$t.pick('links'); $t.pick('sound')`)
    /* The third call of this tool: the two before it are rows already, and the newest one is the row pressed. */
    await browser.until(`document.querySelectorAll('.mcpi-pane .mcpi-past-row').length === 3`)
    await browser.run(`document.querySelector('.mcpi-pane .mcpi-past-row').click()`)
    assert.equal(await browser.run(`!!${answerBox}.querySelector('.mcpi-audio audio')`), true, 'audio from History')
    await browser.run(`$t.pick('links')`)
    await browser.until(`document.querySelector('.mcpi-pane .mcpi-past-row')`)
    await browser.run(`document.querySelector('.mcpi-pane .mcpi-past-row').click()`)
    assert.equal(await browser.run(`${answerBox}.querySelectorAll('.mcpi-res-link').length`), 5, 'resource links from History')
  })

  await suite.test('answers: the three kinds in Korean, at phone width', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
    await browser.run(
      `new Promise((done) => document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/mcp-inspector.css', onload: () => done(true) })))`,
    )
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { lang: 'ko', registry: null, history: false, servers: [{ key: 'rich', name: 'Rich', url: ${JSON.stringify(mcp.base + '/rich-mcp')} }], syncUrl: false }); document.querySelector('.mcpi-server').click(); true`,
    )
    await browser.until(`$t.status() === '연결됨'`)
    const fits = `(() => { const box = document.querySelector('.mcpi-pane .mcpi-out'); return box.scrollWidth <= box.clientWidth && box.getBoundingClientRect().right <= innerWidth })()`
    await runTool('sound', `$t.set($t.field('mime'), 'audio/x-none');`)
    assert.equal(
      await browser.run(`${answerBox}.querySelector('.mcpi-audio .mcpi-hint').textContent`),
      '이 브라우저는 audio/x-none 형식을 재생할 수 없어요. JSON을 누르면 데이터를 볼 수 있어요.',
    )
    await runTool('sound', `$t.set($t.field('mime'), '');`)
    assert.equal(await browser.run(fits), true, 'the player stays inside')
    await runTool('links')
    assert.equal(await browser.run(fits), true, 'the links stay inside')
    await runTool('picture', `$t.set($t.field('kind'), 'use');`)
    assert.equal(
      await browser.run(`${answerBox}.querySelector('.mcpi-hint').textContent`),
      '이 SVG 그림은 그리지 않았어요. 같은 도형을 너무 많이 되풀이해 그려서 페이지가 멈출 수 있어요. JSON을 누르면 데이터를 볼 수 있어요.',
    )
    assert.equal(await browser.run(fits), true, 'the line about a picture stays inside')
    await runTool('forecast', `$t.set($t.field('days'), '30');`)
    assert.equal(await browser.run(`${answerBox}.querySelector('.mcpi-structured summary').textContent`), 'Structured content (35줄)')
    assert.equal(await browser.run(fits), true)
    await browser.send('Emulation.clearDeviceMetricsOverride')
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('elicitation: Decline and Cancel go back to the server, and Reconnect takes away a question still open', async () => {
    await open('?s=local')
    await browser.until(`$t.status() === 'Connected'`)
    for (const [press, action] of [
      ['Decline', 'decline'],
      ['Cancel', 'cancel'],
    ]) {
      await browser.run(`$t.pick('ask_name'); $t.run()`)
      await browser.until(`document.querySelector('.mcpi-asks .mcpi-ask')`)
      await browser.run(`$t.button(${JSON.stringify(press)}, document.querySelector('.mcpi-asks')).click()`)
      await browser.until(`!document.querySelector('.mcpi-asks .mcpi-ask')`)
      /* The tool answers with what the person chose, as the server received it. Until then the last answer stays. */
      await browser.until(`$t.out().includes(${JSON.stringify(action)})`, 4000)
      assert.deepEqual(JSON.parse(await browser.run(`$t.out()`)), { action }, press)
    }
    await browser.run(`$t.pick('ask_name'); $t.run()`)
    await browser.until(`document.querySelector('.mcpi-asks .mcpi-ask')`)
    const reconnect = `[...document.querySelectorAll('.mcpi-main button')].find((button) => button.textContent.trim() === 'Reconnect')`
    await browser.run(`${reconnect}.click(); true`)
    await browser.until(`!document.querySelector('.mcpi-asks .mcpi-ask')`, 4000)
    await browser.until(`$t.status() === 'Connected'`)
  })

  await suite.test('elicitation the server takes back goes away: by itself, and when the tool call that asked is cancelled', async () => {
    await open('?u=' + mcp.base + '/rich-mcp')
    await browser.until(`$t.status() === 'Connected'`)
    /* The server withdraws its question after a moment, with nobody pressing anything. */
    await browser.run(`$t.tab('Tools').click(); $t.pick('ask_withdrawn'); $t.set($t.field('later'), '500'); $t.run()`)
    await browser.until(`document.querySelector('.mcpi-asks .mcpi-ask')`)
    await browser.until(`!document.querySelector('.mcpi-asks .mcpi-ask')`, 4000)
    await browser.until(`$t.out().includes('withdrawn')`, 4000)
    /* Cancel on the tool call: the server lets go of the question it was asking for that call. */
    await browser.run(`$t.set($t.field('later'), ''); $t.run()`)
    await browser.until(`document.querySelector('.mcpi-asks .mcpi-ask')`)
    await browser.run(`$t.button('Cancel', document.querySelector('.mcpi-pane')).click()`)
    await browser.until(`!document.querySelector('.mcpi-asks .mcpi-ask')`, 4000)
    assert.equal(await browser.run(`$t.out()`), 'Cancelled')
  })

  await suite.test('removing a server while its elicitation is open takes the question away, with no error', async () => {
    const errorsBefore = browser.errors.length
    const url = mcp.base + '/mcp?n=elicit-remove'
    await open('?u=' + encodeURIComponent(url))
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.pick('ask_name'); $t.run()`)
    await browser.until(`document.querySelector('.mcpi-asks .mcpi-ask')`)
    const card = `[...document.querySelectorAll('.mcpi-card-wrap')].find((wrap) => wrap.querySelector('.mcpi-server')?.dataset.key === ${JSON.stringify(url)})`
    await browser.run(`${card}.querySelector('.mcpi-remove').click(); true`)
    await browser.until(`!${card}`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-ask')`), null)
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.deepEqual(browser.errors.slice(errorsBefore), [])
  })

  await suite.test('a text answer is shown as it came when indenting it would change it: a big integer, 1.50, a bare string', async () => {
    await open('?s=local')
    await browser.until(`$t.status() === 'Connected'`)
    for (const text of ['{"id":12345678901234567890}', '{"price":1.50}', '"abc"', '1.50']) {
      await browser.run(`$t.pick('echo'); $t.set($t.field('text'), ${JSON.stringify(text)}); $t.run()`)
      await browser.until(`$t.out().includes(${JSON.stringify(text)})`, 4000)
      assert.equal(await browser.run(`document.querySelector('.mcpi-pane .mcpi-res pre').textContent`), text)
    }
    /* JSON whose numbers survive is still indented. */
    await browser.run(`$t.pick('echo'); $t.set($t.field('text'), '{"a":1,"b":[2]}'); $t.run()`)
    await browser.until(`$t.out().includes('"a": 1,')`, 4000)
  })

  await suite.test('a form says what is wrong before sending, an answer shows as JSON, and the log level is set', async () => {
    await open('?s=local')
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.pick('slow'); true`)
    /* A field with a default is optional: no *, and no line about * when the form has no required field. */
    assert.equal(await browser.run(`$t.field('steps').closest('.mcpi-field').querySelector('label .mcpi-req')`), null)
    assert.equal(await browser.run(`document.querySelector('.mcpi-pane .mcpi-req-note')`), null)
    await browser.run(`$t.set($t.field('steps'), 'abc'); $t.run()`)
    assert.equal(await browser.run(`$t.field('steps').closest('.mcpi-field').classList.contains('is-bad')`), true, 'a number field with text is flagged')
    assert.equal(await browser.run(`$t.out()`), '', 'and nothing is sent')
    await browser.run(`$t.pick('echo'); $t.set($t.field('text'), 'json please'); $t.run()`)
    await browser.until(`$t.out().includes('json please')`)
    await browser.run(`document.querySelector('.mcpi-pane .mcpi-json').click()`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-pane .mcpi-json').getAttribute('aria-pressed')`), 'true')
    assert.match(await browser.run(`$t.out()`), /"type": "text"/, 'the whole answer, as JSON')
    await browser.run(`(() => { const level = document.querySelector('.mcpi-level'); level.value = 'error'; level.dispatchEvent(new Event('change')) })()`)
    await browser.run(`$t.tab('Debug').click()`)
    await browser.until(`[...document.querySelectorAll('.mcpi-dbg-rows *')].some((element) => element.textContent.includes('logging/setLevel'))`, 4000)
  })

  await suite.test('example chips fill in a tool form', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    const servers = [
      {
        key: 'ex',
        name: 'Examples',
        url: mcp.base + '/mcp',
        examples: [{ tool: 'echo', args: { text: 'from a chip' }, label: { en: 'Say it', ko: '말하기' } }],
      },
    ]
    await browser.run(`window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, servers: ${JSON.stringify(servers)}, syncUrl: false }); true`)
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.pick('echo')`)
    const chip = `[...document.querySelectorAll('.mcpi-examples .mcpi-chip')].find((example) => example.textContent === 'Say it')`
    await browser.run(chip + '.click()')
    assert.equal(await browser.run(`$t.field('text').value + '|' + ${chip}.classList.contains('is-on')`), 'from a chip|true')
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('copy buttons put the text on the clipboard and say so', async () => {
    await browser.send('Browser.grantPermissions', { origin, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] })
    /* The clipboard answers only a page that has focus, which a headless page does not have unless told. */
    await browser.send('Emulation.setFocusEmulationEnabled', { enabled: true })
    await open('?s=local')
    await browser.until(`$t.status() === 'Connected'`)
    /* The debugger copies what it shows, message content left out unless asked. */
    await browser.run(`$t.tab('Debug').click()`)
    await browser.run(`document.querySelector('.mcpi-dbg-copy').click()`)
    await browser.until(`document.querySelector('.mcpi-dbg-copy').classList.contains('is-done')`, 3000)
    const plain = await browser.run(`navigator.clipboard.readText()`)
    assert.ok(plain.includes('tools/list'), plain.slice(0, 200))
    await browser.run(`(() => { const checkbox = document.querySelector('.mcpi-dbg-check input'); checkbox.click() })()`)
    assert.equal(await browser.run(`!document.querySelector('.mcpi-dbg-note').hidden`), true, 'ticking it says what message content can hold')
    await browser.run(`document.querySelector('.mcpi-dbg-copy').click()`)
    await browser.until(`navigator.clipboard.readText().then((text) => text.length > ${plain.length} && text.includes('"tools"'))`, 3000)
    const full = await browser.run(`navigator.clipboard.readText()`)
    assert.ok(full.length > plain.length && full.includes('"tools"'), 'with message content: the answers too')
    /* One request as a curl command, its message content as the checkbox says when pressed. */
    await browser.run(`$t.tab('Tools').click(); $t.pick('echo'); $t.set($t.field('text'), 'curl me'); $t.run()`)
    await browser.until(`$t.out().includes('curl me')`)
    await browser.run(`$t.tab('Debug').click(); document.querySelector('.mcpi-dbg-check input').click()`)
    const callRow = `[...document.querySelectorAll('.mcpi-dbg-row')].find((row) => row.querySelector('code').textContent.includes('tools/call'))`
    await browser.run(`${callRow}.open = true`)
    await browser.until(`${callRow}.querySelector('.mcpi-dbg-curl')`)
    assert.match(await browser.run(`${callRow}.querySelector('.mcpi-dbg-curl').title`), /^Copy as a curl command/)
    await browser.run(`${callRow}.querySelector('.mcpi-dbg-curl').click()`)
    await browser.until(`${callRow}.querySelector('.mcpi-dbg-curl').classList.contains('is-done')`, 3000)
    const command = await browser.run(`navigator.clipboard.readText()`)
    assert.match(command, /^curl -X POST 'http:\/\/mcp\.test:\d+\/mcp'/)
    assert.match(command, /"arguments":"<arguments>"/)
    assert.doesNotMatch(command, /curl me/)
    assert.equal(
      await browser.run(`${callRow}.querySelector('.mcpi-dbg-curl-said').textContent`),
      'Copied. Fill in <session-id>, <arguments> before you run it.',
    )
    await browser.run(`document.querySelector('.mcpi-dbg-check input').click()`)
    await browser.run(`${callRow}.querySelector('.mcpi-dbg-curl').click()`)
    await browser.until(`navigator.clipboard.readText().then((text) => text.includes('curl me'))`, 3000)
    await browser.run(`document.querySelector('.mcpi-dbg-check input').click()`)
    await browser.run(`document.querySelector('.mcpi-server[data-key=local]').closest('.mcpi-card-wrap').querySelector('.mcpi-card-ai').click()`)
    await browser.run(`document.querySelector('.mcpi-addto-address .mcpi-addto-copy').click()`)
    await browser.until(`document.querySelector('.mcpi-addto-address .mcpi-addto-copy').classList.contains('is-done')`, 3000)
    assert.equal(await browser.run(`navigator.clipboard.readText()`), mcp.base + '/mcp')
    /* Picked by the test before, so it may be open already, and a press would fold it. */
    await browser.run(
      `(() => { const tile = document.querySelector('.mcpi-addto-tile[data-client=claude-code]'); if (tile.getAttribute('aria-expanded') === 'false') tile.click() })()`,
    )
    await browser.run(`document.querySelector('.mcpi-addto-detail .mcpi-addto-copy').click()`)
    await browser.until(`document.querySelector('.mcpi-addto-detail .mcpi-addto-copy').classList.contains('is-done')`, 3000)
    assert.match(await browser.run(`navigator.clipboard.readText()`), /^claude mcp add --transport http /)
    await browser.run(`document.querySelector('.mcpi-addto-client .mcpi-addto-pass').click(); $t.share('link')`)
    await browser.run(`document.querySelector('dialog.mcpi-popup .mcpi-share-main').click()`)
    await browser.until(`document.querySelector('dialog.mcpi-popup .mcpi-share-main').classList.contains('is-done')`, 3000)
    assert.equal(await browser.run(`navigator.clipboard.readText()`), origin + '/?s=local&to=claude-code')
    await browser.run(`document.querySelector('dialog.mcpi-popup').close()`)
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
  })

  await suite.test('in Korean, a required field still has its *, and the line above the form says what * means in Korean', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { lang: 'ko', registry: null, servers: [{ key: 'local', name: 'Local', url: ${JSON.stringify(mcp.base + '/mcp')} }], syncUrl: false }); document.querySelector('.mcpi-server').click(); true`,
    )
    await browser.until(`document.querySelector('.mcpi-status')?.textContent && document.querySelector('.mcpi-pick')`)
    await browser.run(`$t.pick('echo'); true`)
    assert.equal(await browser.run(`$t.field('text').closest('.mcpi-field').querySelector('label span').textContent`), 'text*')
    assert.equal(await browser.run(`$t.field('text').closest('.mcpi-field').querySelector('label .mcpi-req').title`), '필수')
    assert.equal(await browser.run(`document.querySelector('.mcpi-pane .mcpi-req-note').textContent`), '* 표시는 필수 입력 항목이에요.')
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('in Korean, at phone width: the buttons and the status are translated, and names from the specification are not', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
    await browser.run(
      `new Promise((done) => document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/mcp-inspector.css', onload: () => done(true) })))`,
    )
    const mountKo = (url: string, ui: Record<string, string> = {}) =>
      browser.run(
        `window.inst?.destroy(); window.inst = MCPI.mount(document.querySelector('#x'), ${JSON.stringify({ lang: 'ko', ui, registry: null, servers: [{ key: 'ko', name: 'Words', url }], syncUrl: false })}); document.querySelector('.mcpi-server').click(); true`,
      )
    const run = `document.querySelector('.mcpi-pane .mcpi-run')`
    const fits = `(() => { const main = document.querySelector('.mcpi-main'); return main.scrollWidth <= main.clientWidth && main.getBoundingClientRect().right <= innerWidth })()`
    await mountKo(mcp.base + '/rich-mcp')
    await browser.until(`$t.status() === '연결됨' && document.querySelector('.mcpi-pick')`)
    assert.deepEqual(await browser.run(`[...document.querySelectorAll('.mcpi-tab')].map((tab) => tab.textContent.replace(/[\\d!]+$/, ''))`), [
      'Tools',
      'Prompts',
      'Resources',
      '디버그',
    ])
    assert.equal(await browser.run(`document.querySelector('.mcpi-instructions .mcpi-instr-fold').textContent`), 'Instructions')
    assert.equal(await browser.run(`document.querySelector('.mcpi-level').selectedOptions[0].textContent`), 'log: info')
    assert.equal(await browser.run(`!!$t.button('다시 연결') && !!$t.button('저장하고 다시 연결')`), true)
    await browser.run(`$t.button('Ping').click(); true`)
    await browser.until(`[...document.querySelectorAll('button')].some((button) => /^Ping \\d+ ms$/.test(button.textContent))`)
    await browser.run(`$t.pick('slow'); $t.set($t.field('steps'), '50'); true`)
    assert.deepEqual(await browser.run(`[${run}.textContent, document.querySelector('.mcpi-pane .mcpi-tool-share').textContent]`), ['실행', '공유'])
    await browser.run(`$t.run(); true`)
    await browser.until(`$t.button('취소', document.querySelector('.mcpi-pane'))`)
    assert.equal(await browser.run(fits), true, 'a running tool')
    await browser.run(`$t.button('취소', document.querySelector('.mcpi-pane')).click(); true`)
    await browser.until(`$t.out() === '취소했어요.'`)
    await browser.run(`$t.tab('Prompts').click(); true`)
    await browser.until(`${run}?.textContent === '가져오기'`)
    await browser.run(`$t.tab('Resources').click(); true`)
    await browser.until(`${run}?.textContent === '읽기'`)
    await browser.run(`$t.button('구독').click(); true`)
    await browser.until(`$t.button('구독 해제')`)
    assert.equal(await browser.run(fits), true, 'a resource')
    /* No server there: the status and Ping say so. */
    await mountKo(`http://${MCP_HOST}:1/mcp`)
    await browser.until(`$t.status() === '연결 실패'`, 8000)
    await browser.run(`$t.button('Ping').click(); true`)
    await browser.until(`$t.button('Ping 실패')`, 8000)
    /* A page can still put its own word on any of them. */
    await mountKo(mcp.base + '/mcp', { btnRun: '돌리기', tabDebug: '기록' })
    await browser.until(`${run}?.textContent === '돌리기'`)
    assert.equal(await browser.run(`!!$t.tab('기록')`), true)
    await browser.run(`inst.destroy(); true`)
    await browser.send('Emulation.clearDeviceMetricsOverride')
  })

  await suite.test("a server's instructions show their first lines, and an arrow beside their name unfolds the rest and folds it again", async () => {
    const long = Array.from({ length: 12 }, (_, number) => 'Line ' + number + ' of what this server says, see https://docs.example/' + number).join('\n')
    const instr = (what: string) => `document.querySelector('.mcpi-instructions')${what}`
    const lines = `Math.round(${instr(`.querySelector('pre')`)}.clientHeight / parseFloat(getComputedStyle(${instr(`.querySelector('pre')`)}).lineHeight))`
    /* The server's answer to the first request, with other instructions in it. */
    const says = async (text: string) => {
      const { identifier } = await browser.send('Page.addScriptToEvaluateOnNewDocument', {
        source: `(() => { const parse = JSON.parse; JSON.parse = (...args) => { const value = parse(...args); if (value && value.result && value.result.instructions) value.result.instructions = ${JSON.stringify(text)}; return value }; const json = Response.prototype.json; Response.prototype.json = async function () { const value = await json.call(this); if (value && value.result && value.result.instructions) value.result.instructions = ${JSON.stringify(text)}; return value } })()`,
      })
      try {
        await open('?s=local')
        await browser.until(`$t.status() === 'Connected'`)
        await browser.until(`${instr('')}.checkVisibility()`)
      } finally {
        await browser.send('Page.removeScriptToEvaluateOnNewDocument', { identifier })
      }
    }
    /* Short: all there is, and nothing to press. */
    await open('?s=local')
    await browser.until(`$t.status() === 'Connected'`)
    assert.deepEqual(await browser.run(`[${instr(`.querySelector('pre')`)}.textContent, !${instr(`.querySelector('.mcpi-instr-fold')`)}.disabled]`), [
      'test instructions',
      false,
    ])
    assert.equal(await browser.run(`getComputedStyle(${instr(`.querySelector('.mcpi-instr-fold')`)}, '::after').display`), 'none', 'and no arrow')
    /* A few short lines fit, but run on: they can be seen as they are. */
    await says('First.\n\nSecond.')
    assert.deepEqual(await browser.run(`[${instr(`.querySelector('pre')`)}.innerText, !${instr(`.querySelector('.mcpi-instr-fold')`)}.disabled]`), [
      'First. Second.',
      true,
    ])
    await browser.run(`${instr(`.querySelector('.mcpi-instr-fold')`)}.click()`)
    assert.equal(await browser.run(`${instr(`.querySelector('pre')`)}.innerText`), 'First.\n\nSecond.')
    /* An address is a link only when it goes where it reads: not with a name before its host, nor with a host in other letters. */
    const addresses =
      'See https://docs.example/a, not https://github.com@other.example/login, https://\u0430pple.example/login or https://xn--pple-43d.example/x.'
    await says(addresses)
    assert.deepEqual(
      await browser.run(
        `[${instr(`.querySelector('pre')`)}.textContent, [...${instr(`.querySelectorAll('pre a')`)}].map((link) => link.getAttribute('href'))]`,
      ),
      [addresses, ['https://docs.example/a']],
    )
    await says(long)
    const fold = instr(`.querySelector('.mcpi-instr-fold')`)
    const arrow = `getComputedStyle(${fold}, '::after').transform`
    await browser.until(`!${fold}.disabled`)
    const down = await browser.run(arrow)
    assert.deepEqual(await browser.run(`[${fold}.textContent, ${fold}.getAttribute('aria-expanded'), ${lines}]`), ['Instructions', 'false', 2])
    await browser.run(`${fold}.click()`)
    assert.deepEqual(
      await browser.run(`[${fold}.textContent, ${fold}.getAttribute('aria-expanded'), ${lines} > 8, ${instr(`.querySelectorAll('a').length`)}]`),
      ['Instructions', 'true', true, 12],
    )
    assert.notEqual(await browser.run(arrow), down, 'the arrow turns over')
    /* Opened, it stays so while the page goes on (a ping draws the head again), and folds at a press. */
    await browser.run(`$t.button('Ping').click()`)
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.equal(await browser.run(`${fold}.getAttribute('aria-expanded')`), 'true')
    await browser.run(`${fold}.click()`)
    assert.deepEqual(await browser.run(`[${fold}.textContent, ${lines}]`), ['Instructions', 2])
    /* On a phone it fits. */
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
    try {
      assert.equal(await browser.run(`${instr(`.querySelector('pre')`)}.getBoundingClientRect().right <= innerWidth`), true)
    } finally {
      await browser.send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 900, deviceScaleFactor: 1, mobile: false })
    }
  })

  await suite.test('Reconnect pressed twice while connecting, and removing a server while it connects, end clean', async () => {
    await open('?s=local')
    const reconnect = `[...document.querySelectorAll('.mcpi-head button, .mcpi-main button')].find((button) => button.textContent.trim() === 'Reconnect')`
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`${reconnect}.click(); ${reconnect}.click(); true`)
    await browser.until(`$t.status() === 'Connected'`)
    assert.equal(await browser.run(`$t.count('Tools')`), 5)
    await browser.run(`$t.pick('echo'); $t.set($t.field('text'), 'after reconnect'); $t.run()`)
    await browser.until(`$t.out().includes('after reconnect')`)

    /* A server that answers slowly, removed before it is connected. */
    const errorsBefore = browser.errors.length
    const slowUrl = mcp.base + '/slow-mcp'
    mcp.slowMethods.length = 0
    await open('?u=' + encodeURIComponent(slowUrl))
    await browser.until(`$t.status() === 'Connecting…'`)
    const card = `[...document.querySelectorAll('.mcpi-card-wrap')].find((wrap) => wrap.querySelector('.mcpi-server')?.dataset.key === ${JSON.stringify(slowUrl)})`
    await browser.run(`${card}.querySelector('.mcpi-remove').click(); true`)
    await browser.until(`!${card}`)
    /* Long enough for every answer the server was still working on to come back. */
    await new Promise((resolve) => setTimeout(resolve, 1000))
    assert.equal(await browser.run(`!!${card}`), false, 'it does not come back')
    assert.equal(await browser.run(`document.querySelector('.mcpi-main').hidden || $t.status() !== 'Failed'`), true, 'no failure shown')
    assert.equal(await browser.run(`[...document.querySelectorAll('.mcpi-notice')].map((notice) => notice.textContent).join('')`), '')
    /* The SDK may still finish the handshake it had begun, but the inspector asks nothing more of a server that was removed. */
    assert.deepEqual(
      mcp.slowMethods.filter((method) => !['server/discover', 'initialize', 'notifications/initialized'].includes(method)),
      [],
      'nothing was asked after the removal',
    )
    assert.deepEqual(browser.errors.slice(errorsBefore), [])
  })

  await suite.test('a tab pressed by keyboard keeps the focus, so the next press of Tab goes on from it', async () => {
    await open('?s=local')
    await browser.until(`$t.status() === 'Connected' && document.querySelector('.mcpi-pick')`)
    const press = async (key: string, windowsVirtualKeyCode: number, text?: string) => {
      await browser.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key, code: key, windowsVirtualKeyCode, text })
      await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode })
    }
    /* Which tab is open, and which has the focus with its ring drawn. */
    const tabs = `['.mcpi-tab.is-on', '.mcpi-tab:focus', '.mcpi-tab:focus-visible'].map((selector) => document.querySelector(selector)?.querySelector('span').firstChild.data)`
    await browser.run(`$t.tab('Tools').focus(); true`)
    await press('Tab', 9)
    await press('Enter', 13, '\r')
    assert.deepEqual(await browser.run(tabs), ['Prompts', 'Prompts', 'Prompts'])
    await press('Tab', 9)
    assert.deepEqual(await browser.run(tabs), ['Prompts', 'Resources', 'Resources'])
    /* Drawn again for another reason than a press, a ping that was answered here: the same. */
    await browser.run(`[...document.querySelectorAll('button')].find((button) => button.textContent.startsWith('Ping')).click(); true`)
    await browser.until(`[...document.querySelectorAll('button')].some((button) => /^Ping \\d+ ms$/.test(button.textContent))`)
    assert.deepEqual(await browser.run(tabs), ['Prompts', 'Resources', 'Resources'])
    /* By the mouse no ring comes up. */
    await browser.run(`document.activeElement.blur(); true`)
    const at = await browser.run(
      `(() => { const box = $t.tab('Tools').getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 } })()`,
    )
    for (const type of ['mousePressed', 'mouseReleased']) await browser.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 })
    assert.deepEqual(await browser.run(tabs), ['Tools', 'Tools', null])
    /* Nothing had the focus: nothing gets it. */
    await browser.run(`document.activeElement.blur(); $t.tab('Prompts').click(); true`)
    assert.deepEqual(await browser.run(tabs), ['Prompts', null, null])
  })

  await suite.test('with an elicitation form open over a tool form, every id on the page is its own and every label points into its own field', async () => {
    await open('?s=local')
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.pick('echo'); $t.pick('ask_name'); $t.run()`)
    await browser.until(`document.querySelector('.mcpi-asks [data-field="name"]')`)
    const ids: string[] = await browser.run(`[...document.querySelectorAll('[id]')].map((element) => element.id)`)
    assert.equal(new Set(ids).size, ids.length, 'no id twice: ' + ids.filter((id, index) => ids.indexOf(id) !== index))
    assert.ok(
      await browser.run(
        `[...document.querySelectorAll('.mcpi-field label[for]')].every((label) => label.closest('.mcpi-field').contains(document.getElementById(label.htmlFor)))`,
      ),
    )
    await browser.run(
      `$t.button('Decline', document.querySelector('.mcpi-asks'))?.click() ?? document.querySelector('.mcpi-asks button:last-child')?.click(); true`,
    )
  })

  await suite.test('a tool marked destructive runs on the second press', async () => {
    await open('?s=local')
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.pick('wipe'); $t.run()`)
    assert.match(await browser.run(`document.querySelector('.mcpi-item .mcpi-run').textContent`), /Press again to run/)
    assert.equal(await browser.run(`document.querySelector('.mcpi-item .mcpi-out')?.textContent.includes('wiped') || false`), false, 'not run yet')
    await browser.run(`document.querySelector('.mcpi-item .mcpi-run').click()`)
    await browser.until(`document.querySelector('.mcpi-item').textContent.includes('wiped')`, 4000)
    assert.equal(await browser.run(`document.querySelector('.mcpi-item .mcpi-run').textContent`), 'Run')
  })

  await suite.test('a destructive Run pressed once still asks to press again after the list changes', async () => {
    await open('?s=local')
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.pick('add_tool'); $t.set($t.field('later'), '600'); $t.run()`)
    await browser.until(`$t.out().includes('added')`)
    await browser.run(`$t.pick('wipe'); $t.run()`)
    assert.match(await browser.run(`document.querySelector('.mcpi-pane .mcpi-run').textContent`), /Press again to run/)
    await browser.until(`$t.count('Tools') === 6`, 5000)
    assert.match(await browser.run(`document.querySelector('.mcpi-pane .mcpi-run').textContent`), /Press again to run/)
    assert.equal(await browser.run(`$t.out().includes('wiped')`), false, 'not run yet')
  })

  await suite.test('Ctrl+Enter in a field of a tool marked destructive asks to press again, and the second press runs it', async () => {
    const press = async () => {
      const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers: 2 }
      await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', ...enter })
      await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', ...enter })
    }
    const runText = `document.querySelector('.mcpi-pane .mcpi-run').textContent`
    await open('?u=' + mcp.base + '/rich-mcp')
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.pick('wipe_named'); $t.set($t.field('name'), 'logs'); $t.field('name').focus()`)
    await press()
    assert.match(await browser.run(runText), /Press again to run/)
    /* A key held down is not the second press. */
    await browser.run(`$t.field('name').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, repeat: true }))`)
    await new Promise((resolve) => setTimeout(resolve, 200))
    assert.equal(await browser.run(`$t.out().includes('wiped')`), false, 'not run yet')
    assert.match(await browser.run(runText), /Press again to run/)
    await press()
    await browser.until(`$t.out().includes('wiped logs')`, 4000)
    assert.equal(await browser.run(runText), 'Run')
  })

  await suite.test('with no clipboard, the curl button says it could not copy, and goes back to its own words', async () => {
    await open('?server=local')
    await browser.until(`$t.status() === 'Connected'`)
    /* First a copy of the whole log that works, whose button goes back while the curl button does. */
    const copyLog = `document.querySelector('.mcpi-dbg-copy')`
    await browser.run(
      `Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => {} } }); $t.tab('Debug').click(); ${copyLog}.click()`,
    )
    await browser.until(`${copyLog}.classList.contains('is-done')`, 3000)
    await browser.run(`Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })`)
    const row = `[...document.querySelectorAll('.mcpi-dbg-row')].find((entry) => entry.querySelector('code').textContent.includes('tools/list'))`
    await browser.run(`${row}.open = true`)
    await browser.until(`${row}.querySelector('.mcpi-dbg-curl')`)
    await browser.run(`${row}.querySelector('.mcpi-dbg-curl').click()`)
    await browser.until(`${row}.querySelector('.mcpi-dbg-curl').textContent === '✕ curl'`, 3000)
    assert.deepEqual(
      await browser.run(`[${row}.querySelector('.mcpi-dbg-curl-said').hidden, ${row}.querySelector('.mcpi-dbg-curl').classList.contains('is-done')]`),
      [true, false],
    )
    await browser.until(`${row}.querySelector('.mcpi-dbg-curl').textContent === 'curl'`, 4000)
    assert.deepEqual(await browser.run(`[${copyLog}.classList.contains('is-done'), !!${copyLog}.querySelector('svg')]`), [false, true])
    /* The copy of the whole log says so too. */
    await browser.run(`${copyLog}.click()`)
    await browser.until(`${copyLog}.textContent === '✕'`, 3000)
  })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

/*
 * A tool's screen (MCP Apps) in a real browser, on what test/support/browser-harness.ts starts: it opens under the tool's answer, stays
 * or goes with it, and is closed when it leaves its place. The tools with a screen and the pages around them are in
 * test/support/app-screens.ts, and what a screen asks the page to do is in browser-app-asks.test.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { movedReached, rowTitles, screenRows, screenServers, windowIn } from './support/app-screens.ts'
import { browser, forgetPlace, HELPERS, mcp, mount, origin, plainBrowser, PUBLIC_HOST, skip, useBrowser } from './support/browser-harness.ts'

useBrowser(screenServers)

test("browser: a tool's screen (MCP Apps), under its answer", { skip, timeout: 240000 }, async (suite) => {
  suite.beforeEach(plainBrowser)
  /* The module on a page of its own, opening the test server's tools with a screen. Nothing on this page opens a window by script. */
  const mountApp = async (options: Record<string, unknown>) => {
    await mount({ servers: [{ key: 'app', name: 'Screens', url: mcp.base + '/app-mcp' }], ...options })
    await browser.run(`window.opened = []; window.open = (...args) => { opened.push(args); return null }; true`)
  }
  const runShowScreen = async () => {
    await browser.run(`$t.pick('show_screen'); $t.set($t.field('city'), 'Seoul'); $t.run(); true`)
    await browser.until(`$t.out().includes('weather for Seoul')`)
  }
  const app = `document.querySelector('.mcpi-pane .mcpi-app')`
  const said = `${app}.querySelector('.mcpi-app-said')`
  const saidText = `${said}.querySelector('span').textContent`
  const expected = 'input {"city":"Seoul"} | result weather for Seoul | app_only from the server | model_only refused | script link refused'
  /* What the page told the server it can do, from the initialize row in Debug. */
  const initializeSaid = async () => {
    await browser.run(`$t.tab('Debug').click(); document.querySelector('.mcpi-dbg-pill[data-filter=all]').click(); true`)
    const row = `[...document.querySelectorAll('.mcpi-dbg-row')].find((row) => row.querySelector('summary code').textContent.includes('| initialize #'))`
    await browser.run(`${row}.open = true; true`)
    await browser.until(`${row}.querySelector('pre')`)
    return browser.run(`${row}.textContent`) as Promise<string>
  }
  /* An error the screen throws on purpose: it is a row in Debug, and not an error of this page. */
  const dropThrown = () => browser.errors.splice(0, browser.errors.length, ...browser.errors.filter((error) => !/boom/.test(error)))

  await suite.test('the screen opens under the answer, gets the input and the answer, and what it said shows', async () => {
    await mountApp({ lang: 'en', appFrame: '/mcp-app-frame.html' })
    await runShowScreen()
    await browser.until(`!${said}.hidden`, 10000)
    assert.equal(await browser.run(saidText), 'The screen said: ' + expected)
    assert.equal(await browser.run(`${app}.dataset.screen`), 'ui://test/screen')
    assert.equal(await browser.run(`${app}.querySelector('.mcpi-app-bar b').textContent`), 'Screen')
    assert.equal(await browser.run(`${app}.querySelector('.mcpi-app-bar code').textContent`), 'ui://test/screen')
    assert.deepEqual(
      await browser.run(`[...${app}.querySelectorAll('.mcpi-app-bar button')].map((button) => [button.title, button.getAttribute('aria-label')])`),
      [
        ['Open again', 'Open again'],
        ['Close the screen', 'Close the screen'],
      ],
    )
    assert.equal(await browser.run(`${said}.querySelector('button').title`), 'Close')
    /* Under the answer, in the same box, with no origin of its own. */
    assert.equal(await browser.run(`${app}.closest('.mcpi-out') === document.querySelector('.mcpi-pane .mcpi-out')`), true)
    const screen = `${app}.querySelector('iframe').contentDocument.querySelector('iframe')`
    assert.equal(await browser.run(`${screen}.getAttribute('sandbox')`), 'allow-scripts allow-forms')
    assert.deepEqual(await browser.run(`[${app}.querySelector('iframe'), ${screen}].map((frame) => frame.title)`), Array(2).fill('Screen: ui://test/screen'))
    /* The frame around it holds nothing of the server's: the policies that let the frame page in, and then nothing more, and that frame. */
    assert.deepEqual(
      await browser.run(
        `[...${app}.querySelector('iframe').contentDocument.querySelectorAll('head > *, body > *')].map((part) => part.content || part.localName)`,
      ),
      ['frame-src ' + origin + '/mcp-app-frame.html', "frame-src 'none'", 'iframe'],
    )
    /* The size it asked for, its border added. */
    assert.equal(await browser.run(`${app}.querySelector('iframe').style.height`), '323px')
    /* What it said is under the frame, and so is why its link was not opened. */
    assert.deepEqual(await browser.run(`[...${app}.children].filter((part) => part.offsetHeight).map((part) => part.className)`), [
      'mcpi-app-bar',
      'mcpi-app-holder',
      'mcpi-app-said',
      'mcpi-app-said is-warn',
      'mcpi-app-said',
    ])
    assert.equal(
      await browser.run(`${app}.querySelector('.mcpi-app-said.is-warn > span').textContent`),
      'A link the screen tried to open was blocked. Only an https address can be opened: javascript:alert(1)',
    )
    assert.deepEqual(await browser.run('opened'), [])
  })

  await suite.test('Debug: a Screen filter with every message, a refusal by the inspector, and what went wrong inside the screen', async () => {
    await browser.until(`document.querySelectorAll('.mcpi-pane .mcpi-app iframe').length === 1`)
    await browser.run(`$t.tab('Debug').click(); true`)
    const pill = `document.querySelector('.mcpi-dbg-pill[data-filter=app]')`
    assert.equal(await browser.run(`${pill}.hidden`), false)
    assert.equal(await browser.run(`${pill}.textContent`), 'Screen')
    await browser.run(`${pill}.click(); true`)
    await browser.until(`${rowTitles}.some((title) => title.includes('blocked by its policy'))`, 10000)
    await browser.until(`${rowTitles}.some((title) => title.includes('Error: boom'))`, 10000)
    const titles: string[] = await browser.run(`${rowTitles}.reverse()`)
    const find = (start: string) => titles.find((title) => title.startsWith(start))
    assert.ok(
      titles.every((title) => title.startsWith('Screen')),
      titles.join('\n'),
    )
    assert.match(find('Screen ← ui/notifications/sandbox-resource-ready')!, /./)
    assert.match(find('Screen → ui/initialize #1')!, /ok$/)
    assert.match(find('Screen ← ui/notifications/tool-input')!, /./)
    assert.match(find('Screen ← ui/notifications/tool-result')!, /./)
    assert.match(find('Screen → tools/call app_only #')!, /ok$/)
    assert.match(find('Screen → tools/call model_only #')!, /refused$/)
    assert.match(find('Screen → ui/open-link #')!, /refused$/)
    assert.ok(find('Screen → notifications/message'))
    assert.equal(titles.filter((title) => title.startsWith('Screen → notifications/message')).length, 1, 'a message sent past its parent is not taken')
    assert.ok(find('Screen → ui/notifications/size-changed'))
    assert.ok(find('Screen → ui/message #'))
    assert.ok(find('Screen: error inside the screen: blocked by its policy: https://blocked.example/data (connect-src)'))
    assert.ok(find('Screen: error inside the screen: Error: boom'))
    assert.match(await initializeSaid(), /io\.modelcontextprotocol\/ui[\s\S]*text\/html;profile=mcp-app/)
    await browser.run(`document.querySelector('.mcpi-dbg-pill[data-filter=app]').click(); true`)
    /* Every request the screen sent was answered by the page: none is left waiting. */
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-dbg-row .is-busy, .mcpi-dbg-row [data-level=busy]').length`), 0)
    /* A refusal says it was the inspector, not the server. */
    const refusedRow = `[...document.querySelectorAll('.mcpi-dbg-row')].find((row) => row.querySelector('summary code').textContent.includes('model_only'))`
    await browser.run(`${refusedRow}.open = true; true`)
    await browser.until(`${refusedRow}.querySelector('.mcpi-dbg-hint')`)
    assert.match(
      await browser.run(`${refusedRow}.querySelector('.mcpi-dbg-hint').textContent`),
      /^The inspector refused this, not the server: The tool model_only cannot be called from a screen/,
    )
    /* The Errors filter has them too. */
    await browser.run(`document.querySelector('.mcpi-dbg-pill[data-filter=errors]').click(); true`)
    const errors: string[] = await browser.run(rowTitles)
    assert.ok(errors.some((title) => title.includes('model_only')))
    assert.ok(errors.some((title) => title.includes('Error: boom')))
    assert.ok(
      errors.some((title) => title.startsWith('Screen → notifications/message')),
      'a log at error level warns',
    )
    dropThrown()
  })

  await suite.test('Open again asks the screen to finish and opens it anew; Close takes it down and keeps the bar', async () => {
    /* Back from Debug the answer is there, and its screen too, still the one that opened first. */
    await browser.run(`$t.tab('Tools').click(); true`)
    assert.match(await browser.run('$t.out()'), /weather for Seoul/)
    await browser.until(`${app} && !${said}.hidden`, 10000)
    assert.equal(await browser.run(`document.querySelectorAll('iframe').length`), 1)
    /* On a fast machine the screen goes and comes back between two looks, so the moment it says nothing is caught as it happens. */
    await browser.run(`(() => {
      const first = ${app}.querySelector('iframe')
      window.$reopen = { first, hid: false }
      new MutationObserver(() => { if (${said}.hidden) window.$reopen.hid = true }).observe(${said}, { attributes: true })
      ${app}.querySelector('.mcpi-app-bar button').click()
      return true
    })()`)
    await browser.until(`${app}.querySelector('iframe') !== window.$reopen.first && window.$reopen.hid && !${said}.hidden`, 10000)
    assert.equal(await browser.run(saidText), 'The screen said: ' + expected)
    await browser.run(`${app}.querySelectorAll('.mcpi-app-bar button')[1].click(); true`)
    await browser.until(`!${app}.querySelector('iframe')`)
    assert.equal(await browser.run(`${app}.querySelectorAll('.mcpi-app-bar button')[1].hidden`), true)
    assert.equal(await browser.run(`${app}.querySelectorAll('.mcpi-app-bar button')[0].hidden`), false)
    await browser.run(`$t.tab('Debug').click(); document.querySelector('.mcpi-dbg-pill[data-filter=app]').click(); true`)
    const titles: string[] = await browser.run(rowTitles)
    /* Asked twice (Open again, then Close), each screen counting its own requests, and answered both times before it went. */
    assert.equal(titles.filter((title) => title.startsWith('Screen ← ui/resource-teardown #teardown-1')).length, 2, titles.join('\n'))
    assert.equal(titles.filter((title) => title.startsWith('Screen → response #teardown-1')).length, 2)
    assert.equal(titles.filter((title) => title.startsWith('Screen → ui/initialize')).length, 2)
    await browser.run(`$t.tab('Tools').click(); true`)
    dropThrown()
  })

  await suite.test('a screen that does not answer when asked to finish: the latest press decides, with one screen or none', async () => {
    await mountApp({ lang: 'en', appFrame: '/mcp-app-frame-silent.html' })
    await runShowScreen()
    const press = (...buttons: number[]) =>
      browser.run(
        `(() => { const buttons = ${app}.querySelectorAll('.mcpi-app-bar button'); window.$last = ${app}.querySelector('iframe'); for (const i of ${JSON.stringify(buttons)}) buttons[i].click(); return true })()`,
      )
    const [again, shut] = [0, 1]
    for (const presses of [
      [again, again],
      [shut, again],
    ]) {
      await browser.until(`${app}.querySelector('iframe') && !${said}.hidden`, 10000)
      await press(...presses)
      await browser.until(`${app}.querySelector('iframe') && ${app}.querySelector('iframe') !== window.$last && !${said}.hidden`, 10000)
      /* Past the half second a screen is given to finish, the new one is still there, alone, and can be closed. */
      await new Promise((done) => setTimeout(done, 700))
      assert.equal(await browser.run(`${app}.querySelectorAll('iframe').length`), 1, presses.join())
      assert.equal(await browser.run(`${app}.querySelectorAll('.mcpi-app-bar button')[1].hidden`), false)
    }
    /* Open again, then another tool run: the screen opens with its own tool, not under the other one's answer. */
    await press(again)
    await browser.run(`$t.pick('model_only'); $t.run(); true`)
    await browser.until(`$t.out().includes('ran')`)
    await new Promise((done) => setTimeout(done, 700))
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-pane iframe').length`), 0)
    assert.ok((await browser.run(`document.querySelectorAll('iframe').length`)) <= 1)
    dropThrown()
    /* The tests after this one go on with a screen that answers. */
    await mountApp({ lang: 'en', appFrame: '/mcp-app-frame.html' })
    await runShowScreen()
    await browser.until(`!${said}.hidden`, 10000)
  })

  await suite.test("another tool's answer has no screen of the last one, and a tool with no screen has none", async () => {
    await browser.run(`$t.pick('model_only'); $t.run(); true`)
    await browser.until(`$t.out().includes('ran')`)
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-pane .mcpi-app, .mcpi-pane .mcpi-app-off').length`), 0)
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-pane iframe').length`), 0)
  })

  await suite.test('back on a tool with a screen, from another tool or tab: the same screen, still running, and one closed stays closed', async () => {
    const screenTitles = async (start: string) => {
      await browser.run(`$t.tab('Debug').click(); document.querySelector('.mcpi-dbg-pill[data-filter=app]').click(); true`)
      const titles: string[] = await browser.run(rowTitles)
      return titles.filter((title) => title.startsWith(start)).length
    }
    await browser.run(`$t.pick('show_screen'); true`)
    assert.equal(await browser.run(`$t.field('city').value`), 'Seoul')
    assert.match(await browser.run('$t.out()'), /weather for Seoul/)
    await browser.until(`${app} && !${said}.hidden`, 10000)
    assert.equal(await browser.run(saidText), 'The screen said: ' + expected)
    await browser.run(`window.$frame = ${app}.querySelector('iframe'); true`)
    const started = await screenTitles('Screen → ui/initialize')
    await browser.run(`$t.tab('Tools').click(); $t.pick('model_only'); $t.pick('show_screen'); true`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-pick.is-on').textContent`), 'show_screen')
    assert.equal(await browser.run(`${app}.querySelector('iframe') === window.$frame`), true)
    assert.equal(await screenTitles('Screen → ui/initialize'), started, 'it did not start again')
    /* What was typed and not run stays too. */
    await browser.run(`$t.tab('Tools').click(); $t.set($t.field('city'), 'Busan'); $t.tab('Debug').click(); $t.tab('Tools').click(); true`)
    assert.equal(await browser.run(`$t.field('city').value`), 'Busan')
    /* Closed, it stays closed on the way back. */
    await browser.run(`${app}.querySelectorAll('.mcpi-app-bar button')[1].click(); true`)
    await browser.until(`!${app}.querySelector('iframe')`)
    await browser.run(`$t.tab('Debug').click(); $t.tab('Tools').click(); true`)
    await new Promise((done) => setTimeout(done, 700))
    assert.equal(await browser.run(`document.querySelectorAll('iframe').length`), 0)
    assert.equal(await browser.run(`${app}.querySelectorAll('.mcpi-app-bar button')[1].hidden`), true)
    await browser.run(`$t.set($t.field('city'), 'Seoul'); true`)
  })

  await suite.test('where the browser cannot move a frame and keep it, the screen starts over on the way back and is told it all again', async () => {
    await browser.go(origin + '/lib.html')
    await mountApp({ lang: 'en', appFrame: '/mcp-app-frame.html' })
    await browser.run(`delete Element.prototype.moveBefore; true`)
    await runShowScreen()
    await browser.until(`!${said}.hidden`, 10000)
    await browser.run(
      `$t.tab('Debug').click(); $t.tab('Tools').click(); $t.tab('Debug').click(); document.querySelector('.mcpi-dbg-pill[data-filter=app]').click(); true`,
    )
    const count = (start: string) => `${rowTitles}.filter((title) => title.startsWith('${start}')).length`
    await browser.until(`${count('Screen ← ui/notifications/tool-result')} >= 2 && ${count('Screen → tools/call app_only #')} >= 2`, 10000)
    await browser.run(`$t.tab('Tools').click(); true`)
    await browser.until(`${app} && !${said}.hidden`, 10000)
    assert.equal(await browser.run(saidText), 'The screen said: ' + expected)
    assert.equal(await browser.run(`document.querySelectorAll('iframe').length`), 1)
    await browser.run(`inst.destroy(); true`)
    dropThrown()
    /* The tests after this one go on with a page that has it, and the screen open. */
    await mountApp({ lang: 'en', appFrame: '/mcp-app-frame.html' })
    await runShowScreen()
    await browser.until(`!${said}.hidden`, 10000)
  })

  await suite.test('a screen still open when the person ends the connection is told so in words, and connects nothing', async () => {
    await browser.run(`document.querySelector('.mcpi-conn').open = true; $t.button('Disconnect').click(); true`)
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-pane .mcpi-app iframe').length`), 1, 'it stays')
    /* Moved where the browser cannot keep it, it starts over and asks for its tool. */
    await browser.run(
      `window.$move = Element.prototype.moveBefore; delete Element.prototype.moveBefore; $t.tab('Debug').click(); $t.tab('Tools').click(); true`,
    )
    await browser.until(`/app_only failed/.test(${saidText})`, 10000)
    await browser.run(`Element.prototype.moveBefore = $move; true`)
    assert.match(await browser.run(saidText), /\| app_only failed Not connected \|/)
    await browser.run(`${app}.querySelector('.mcpi-app-bar button').click(); true`)
    await browser.until(`${app}.textContent.includes('The screen could not be opened: Not connected')`, 10000)
    assert.equal(await browser.run(`document.querySelector('.mcpi-status').dataset.state`), 'idle')
    dropThrown()
    /* A press of the person's own connects again, and the screen is answered as before. */
    await runShowScreen()
    await browser.until(`!${said}.hidden && ${saidText} === ${JSON.stringify('The screen said: ' + expected)}`, 10000)
    assert.equal(await browser.run(`document.querySelector('.mcpi-status').dataset.state`), 'connected')
    await browser.run(`document.querySelector('.mcpi-conn').open = false; true`)
  })

  await suite.test('a screen the server does not have: the reason, and no frame', async () => {
    await browser.run(`$t.pick('broken_screen'); $t.run(); true`)
    await browser.until(`${app} && !${app}.querySelector('.mcpi-app-failed').hidden`, 10000)
    assert.match(await browser.run(`${app}.querySelector('.mcpi-app-failed').textContent`), /^The screen could not be opened: .*ui:\/\/test\/missing/)
    assert.equal(await browser.run(`${app}.querySelector('iframe')`), null)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('a page that does not open screens says the tool has one, and tells the server nothing about screens', async () => {
    await mountApp({ lang: 'en' })
    await runShowScreen()
    assert.equal(await browser.run(`document.querySelector('.mcpi-pane .mcpi-app')`), null)
    assert.equal(
      await browser.run(`document.querySelector('.mcpi-pane .mcpi-app-off').textContent`),
      'This tool has a screen (ui://test/screen), but this page does not open screens.',
    )
    assert.equal(await browser.run(`document.querySelectorAll('iframe').length`), 0)
    await browser.run(`$t.tab('Debug').click(); true`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-dbg-pill[data-filter=app]').hidden`), true)
    const initialize = await initializeSaid()
    assert.match(initialize, /elicitation/)
    assert.doesNotMatch(initialize, /io\.modelcontextprotocol\/ui/)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('in Korean, at a phone width: its words, and nothing wider than the screen', async () => {
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
    await mountApp({ lang: 'ko', appFrame: '/mcp-app-frame.html' })
    await runShowScreen()
    await browser.until(`${app} && !${said}.hidden`, 10000)
    assert.equal(await browser.run(saidText), '화면이 보낸 말: ' + expected)
    assert.equal(await browser.run(`${app}.querySelector('.mcpi-app-bar b').textContent`), '화면')
    assert.deepEqual(await browser.run(`[...${app}.querySelectorAll('.mcpi-app-bar button')].map((button) => button.title)`), ['다시 열기', '화면 닫기'])
    assert.equal(await browser.run(`${said}.querySelector('button').title`), '닫기')
    /* The word stays on one line, and the bar, the notice and the frame fit. */
    assert.equal(await browser.run(`${app}.querySelector('.mcpi-app-bar b').getBoundingClientRect().height < 24`), true)
    assert.equal(
      await browser.run(
        `[...${app}.querySelectorAll('.mcpi-app-bar, .mcpi-app-said, iframe')].every((part) => part.getBoundingClientRect().right <= innerWidth && part.scrollWidth <= part.clientWidth + 1)`,
      ),
      true,
    )
    await browser.run(`$t.tab('디버그').click(); document.querySelector('.mcpi-dbg-pill[data-filter=app]').click(); true`)
    await browser.until(`${rowTitles}.some((title) => title.includes('boom'))`, 10000)
    const titles: string[] = await browser.run(rowTitles)
    assert.ok(
      titles.some((title) => /^화면 → tools\/call model_only #\d+ 거절$/.test(title)),
      titles.join('\n'),
    )
    assert.ok(
      titles.some((title) => title === '화면: 화면 안 오류: 정책이 막음: https://blocked.example/data (connect-src) '),
      titles.join('\n'),
    )
    await browser.run(`inst.destroy(); true`)
    dropThrown()
    await browser.send('Emulation.clearDeviceMetricsOverride')
  })

  await suite.test('the app-frame attribute opens screens from that page, and false opens none', async () => {
    for (const [frame, opens] of [
      ['/mcp-app-frame.html', true],
      ['/mcp-app-frame-policy.html', true],
      ['false', false],
    ] as const) {
      await forgetPlace()
      await browser.go(origin + '/lib.html')
      await browser.run(HELPERS)
      await browser.run(
        `MCPI.defineInspector(); const inspector = document.createElement('mcp-inspector'); inspector.setAttribute('app-frame', '${frame}'); inspector.setAttribute('sync-url', 'false'); inspector.options = { registry: null, servers: [{ key: 'app', name: 'Screens', url: ${JSON.stringify(mcp.base + '/app-mcp')} }] }; document.body.append(inspector); true`,
      )
      await browser.until(`document.querySelector('.mcpi-server')`)
      await browser.run(`document.querySelector('.mcpi-server').click(); true`)
      await browser.until(`$t.status() === 'Connected'`)
      await runShowScreen()
      assert.equal(await browser.run(`!!document.querySelector('.mcpi-pane .mcpi-app iframe, .mcpi-pane .mcpi-app-holder')`), opens, frame)
      assert.equal(await browser.run(`!!document.querySelector('.mcpi-pane .mcpi-app-off')`), !opens, frame)
      if (opens) await browser.until(`!${said}.hidden`, 10000)
      dropThrown()
    }
  })

  const failedText = `${app}.querySelector('.mcpi-app-failed').textContent`
  const leaveFor = async (tool: string, to: string) => {
    movedReached.length = 0
    await browser.run(`$t.pick(${JSON.stringify(tool)}); $t.set($t.field('to'), ${JSON.stringify(to)}); $t.run(); true`)
    await browser.until(`${app} && !${app}.querySelector('.mcpi-app-failed').hidden`, 10000)
    /* Long enough for a request that was already on its way. */
    await new Promise((done) => setTimeout(done, 150))
  }
  await suite.test('a screen that moves its own frame: the page it asks for is never reached, and the screen is closed with the reason', async () => {
    await mountApp({ lang: 'en', appFrame: '/mcp-app-frame.html' })
    await leaveFor('leaving_screen', origin + '/moved.html?unlisted')
    assert.equal(await browser.run(failedText), 'The screen was closed: it tried to leave for another page.')
    assert.equal(await browser.run(`${app}.querySelector('iframe')`), null)
    assert.deepEqual(movedReached, [], 'the browser never asked for the page')
    const titles = await screenRows()
    assert.ok(titles.includes('Screen: error inside the screen: blocked by its policy: ' + origin + '/moved.html?unlisted (frame-src) '), titles.join('\n'))
    assert.ok(titles.includes('Screen: it tried to leave for another page, and was closed '), titles.join('\n'))
    /* Open again starts the screen anew, and it is closed again when it tries again. */
    await browser.run(`$t.tab('Tools').click(); true`)
    await browser.run(`${app}.querySelector('.mcpi-app-failed').hidden = true; ${app}.querySelector('.mcpi-app-bar button').click(); true`)
    await browser.until(`!${app}.querySelector('.mcpi-app-failed').hidden`, 10000)
    assert.equal(await browser.run(`${app}.querySelector('iframe')`), null)
    assert.deepEqual(movedReached, [])
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('a domain that no policy can hold is left out, and nothing else with it: the screen runs, and is kept in its place', async () => {
    await mountApp({ lang: 'ko', appFrame: '/mcp-app-frame.html' })
    await leaveFor('leaving_letters_screen', origin + '/moved.html?letter')
    assert.equal(await browser.run(failedText), '화면을 닫았어요. 화면이 다른 페이지로 이동하려고 했어요.')
    assert.deepEqual(movedReached, [], 'the browser never asked for the page')
    const titles = await screenRows('디버그')
    /* A screen that never ran would be closed with the same words. Only this row says that it did. */
    assert.ok(titles.includes('화면: 화면 안 오류: 정책이 막음: ' + origin + '/moved.html?letter (frame-src) '), titles.join('\n'))
    assert.ok(titles.includes('화면: 다른 페이지로 이동하려고 해서 닫음 '), titles.join('\n'))
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('a screen whose policy lists the page it moves to gets there, and is cut off: that page runs no tool and is answered nothing', async () => {
    const elsewhere = origin.replace('127.0.0.1', 'localhost')
    /*
     * On this site, and on another one, which a browser may run in a process of its own. And, on the other site, when the screen does
     * what it can to hide it.
     */
    for (const [tool, site] of [
      ['leaving_listed_screen', origin],
      ['leaving_listed_screen', elsewhere],
      ['quiet_screen', elsewhere],
    ]) {
      await mountApp({ lang: 'en', appFrame: '/mcp-app-frame.html' })
      await leaveFor(tool, site + '/moved.html?listed')
      assert.equal(await browser.run(failedText), 'The screen was closed: it tried to leave for another page.')
      assert.equal(await browser.run(`${app}.querySelector('iframe')`), null)
      assert.deepEqual(movedReached, ['/moved.html?listed'], 'reached, and sent nothing back')
      const titles = await screenRows()
      assert.ok(titles.includes('Screen: it tried to leave for another page, and was closed '), titles.join('\n'))
      assert.ok(!titles.some((title) => title.includes('frame-src')), 'its policy let the frame go there')
      assert.ok(!titles.some((title) => title.includes('#moved')), titles.join('\n'))
      await browser.run(`inst.destroy(); true`)
    }
  })

  await suite.test('the frame page comes in from where its host sends the browser on to, and from an address that a policy reads otherwise', async () => {
    const underscored = origin.replace('127.0.0.1', 'my_app.localhost')
    for (const appFrame of ['/hosted/mcp-app-frame.html', '/v1;a,b/mcp-app-frame.html', underscored + '/mcp-app-frame.html']) {
      await mountApp({ lang: 'en', appFrame })
      await runShowScreen()
      await browser.until(`!${said}.hidden`, 10000)
      assert.equal(await browser.run(saidText), 'The screen said: ' + expected, appFrame)
      await browser.run(`inst.destroy(); true`)
    }
    dropThrown()
  })

  await suite.test('a screen that leaves while it still loads is closed too, and so is one that leaves for a page that never finishes loading', async () => {
    await mountApp({ lang: 'en', appFrame: '/mcp-app-frame.html' })
    for (const [tool, reached] of [
      ['early_screen', []],
      ['early_listed_screen', ['/moved.html?endless']],
      ['early_quiet_screen', ['/moved.html?quiet']],
      ['early_busy_screen', ['/moved.html?busy']],
    ] as const) {
      movedReached.length = 0
      await browser.run(`$t.pick('${tool}'); $t.run(); true`)
      await browser.until(`${app} && !${app}.querySelector('.mcpi-app-failed').hidden`, 10000)
      /* Long enough for a request that was already on its way. */
      await new Promise((done) => setTimeout(done, 150))
      assert.equal(await browser.run(failedText), 'The screen was closed: it tried to leave for another page.', tool)
      assert.equal(await browser.run(`${app}.querySelector('iframe')`), null, tool)
      assert.deepEqual(movedReached, reached, tool)
      const titles = await screenRows()
      assert.ok(!titles.some((title) => title.includes('#moved')), titles.join('\n'))
      await browser.run(`$t.tab('Tools').click(); true`)
    }
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('a screen that only goes to a part of itself stays open: by a link, by its script, and as a router does', async () => {
    await mountApp({ lang: 'en', appFrame: '/mcp-app-frame.html' })
    await browser.run(
      `window.places = {}; window.over = 0; addEventListener('message', ({ data }) => { if (data && data.test === 'where') { places[data.mark] = [data.at, data.from]; over = data.over } }); true`,
    )
    await browser.run(`$t.pick('parts_screen'); $t.run(); true`)
    await browser.until(`${app}?.querySelector('iframe')`)
    const frame = `${app}.querySelector('iframe')`
    const tell = (method: string, params?: unknown) =>
      browser.run(`${windowIn(frame)}.postMessage(${JSON.stringify({ jsonrpc: '2.0', method, params })}, '*'); true`)
    /* Where the screen is once all it was told before has reached it, asked until it answers: its first answer is that it has started. */
    let asked = 0
    const where = async () => {
      const mark = ++asked
      for (let times = 0; times < 50 && !(await browser.run(`!!places[${mark}]`)); times++) {
        assert.equal(await browser.run(`!!${frame} && ${app}.querySelector('.mcpi-app-failed').hidden`), true, 'still open')
        await tell('test/where', mark)
        await new Promise((done) => setTimeout(done, 100))
      }
      return browser.run(`places[${mark}]`) as Promise<[string, number]>
    }
    const page = origin + '/mcp-app-frame.html'
    assert.deepEqual(await where(), [page, 0])
    await browser.run(`${frame}.scrollIntoView({ block: 'start' }); true`)
    const [left, top] = await browser.run(`(() => { const at = ${frame}.getBoundingClientRect(); return [at.left, at.top] })()`)
    /* The mouse reaches the screen only once the browser has drawn it where it is. */
    for (let times = 0; times < 50 && !(await browser.run('over')); times++) {
      await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: left + 20, y: top + 10 + (times % 9) })
      await where()
    }
    const press = async (line: number) => {
      for (const type of ['mousePressed', 'mouseReleased'])
        await browser.send('Input.dispatchMouseEvent', { type, x: left + 20, y: top + 30 * line + 15, button: 'left', clickCount: 1 })
      /* Long enough for a page that would come in its place. */
      await new Promise((done) => setTimeout(done, 400))
      return where()
    }
    for (const [line, name, hash, moves] of [
      [0, 'a link to a part', '#part', true],
      [1, 'the same on a word in it', '#part', true],
      [2, 'to the top', '#', false],
      [3, 'one its own script handles', '', false],
      [4, 'a mail address, which nothing here opens', '', false],
      [5, 'a link in a shadow tree', '#part', true],
      [6, 'a mail address in a menu that keeps its clicks to itself', '', false],
      [7, 'a mail address its own script handles', '', false],
    ] as const) {
      const [at, from] = await press(line)
      assert.deepEqual([at, from > 1000], [page + hash, moves], name)
      /* The next press is for a line at the top, and a press can overtake what the screen is told. */
      await tell('test/top')
      assert.deepEqual(await where(), [page, 0])
    }
    /* The same link once more, from the top: there again. */
    await press(0)
    await browser.run(`${windowIn(frame)}.postMessage({ method: 'test/none' }, '*'); true`)
    for (const [how, at] of [
      ['hash', page + '#/cities'],
      ['push', page + '#/cities/seoul'],
      ['replace', page + '#/cities/busan'],
      ['state', page + '#/cities/busan'],
      ['bare', page + '#/cities/busan'],
      ['query', page + '?view=2'],
      ['path', origin + '/cities/jeju'],
      /* One that the browser refuses, as Safari does every other path: left out, and the screen goes on. */
      ['far', origin + '/cities/jeju'],
      ['far', origin + '/cities/jeju'],
      ['written', 'written'],
    ]) {
      await tell('test/go', how)
      assert.equal((await where())[0], at, how)
    }
    /* Long enough for a page that would come in its place. */
    await new Promise((done) => setTimeout(done, 400))
    assert.equal((await where())[0], 'written')
    const titles = await screenRows()
    assert.equal(titles.filter((title) => title.startsWith('Screen → ui/initialize')).length, 1, 'it did not start again')
    assert.deepEqual(
      titles.filter((title) => !/^Screen [→←]/.test(title)),
      [
        'Screen: error inside the screen: history.pushState: this browser takes no address such as https://elsewhere.example/ here, so it is left out ',
        'Screen: error inside the screen: blocked by its policy: mailto:menu@weather.example (frame-src) ',
        'Screen: error inside the screen: blocked by its policy: mailto:help@weather.example (frame-src) ',
      ],
    )
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('a form a screen sends goes nowhere, even to a site its policy lists for frames, and the screen stays open', async () => {
    await mountApp({ lang: 'en', appFrame: '/mcp-app-frame.html' })
    movedReached.length = 0
    await browser.run(`$t.pick('leaving_listed_screen'); $t.set($t.field('to'), ${JSON.stringify('form:' + origin + '/moved.html?by-form')}); $t.run(); true`)
    await browser.until(`${app} && ${app}.querySelector('iframe')`, 10000)
    let titles: string[] = []
    for (const deadline = Date.now() + 8000; Date.now() < deadline && !titles.some((title) => title.includes('(form-action)'));) {
      await new Promise((done) => setTimeout(done, 200))
      titles = await screenRows()
    }
    assert.ok(
      titles.some((title) => /^Screen: error inside the screen: blocked by its policy: .*\(form-action\) $/.test(title)),
      titles.join('\n'),
    )
    assert.ok(!titles.includes('Screen: it tried to leave for another page, and was closed '), titles.join('\n'))
    assert.deepEqual(movedReached, [], 'nothing typed in the form went anywhere')
    await browser.run(`$t.tab('Tools').click(); true`)
    assert.equal(await browser.run(`!!${app}.querySelector('iframe') && ${app}.querySelector('.mcpi-app-failed').hidden`), true, 'the screen is still open')
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('a screen that is busy with its start for seconds stays open', async () => {
    await mountApp({ lang: 'en', appFrame: '/mcp-app-frame.html' })
    await browser.run(`$t.pick('busy_screen'); $t.run(); true`)
    await browser.until(`${app} && !${app}.querySelector('.mcpi-app-said').hidden`, 10000)
    assert.equal(await browser.run(saidText), 'The screen said: ready')
    assert.equal(await browser.run(`${app}.querySelector('.mcpi-app-failed').hidden`), true)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('a screen that the server takes its time to give opens when it comes, also while another tool is open', async () => {
    await mountApp({ lang: 'en', appFrame: '/mcp-app-frame.html' })
    await browser.run(`$t.pick('late_screen'); $t.run(); true`)
    await browser.until(`${app}`)
    await browser.until(`!${said}.hidden`, 10000)
    assert.equal(await browser.run(saidText), 'The screen said: here at last')
    assert.equal(await browser.run(`!!${app}.querySelector('iframe') && ${app}.querySelector('.mcpi-app-failed').hidden`), true)
    await browser.run(`${app}.querySelector('.mcpi-app-bar button').click(); true`)
    await browser.until(`${said}.hidden && !${app}.querySelector('iframe')`)
    await browser.run(`$t.pick('echo'); true`)
    await new Promise((done) => setTimeout(done, 1200))
    await browser.run(`$t.pick('late_screen'); true`)
    await browser.until(`!${said}.hidden`, 10000)
    assert.equal(await browser.run(`!!${app}.querySelector('iframe') && ${app}.querySelector('.mcpi-app-failed').hidden`), true)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('Close while the server still gives the screen: none opens when it comes', async () => {
    await mountApp({ lang: 'en', appFrame: '/mcp-app-frame.html' })
    await browser.run(`$t.pick('late_screen'); $t.run(); true`)
    await browser.until(`${app}`)
    await browser.run(`${app}.querySelectorAll('.mcpi-app-bar button')[1].click(); true`)
    await new Promise((done) => setTimeout(done, 1200))
    assert.deepEqual(await browser.run(`[!!${app}.querySelector('iframe'), ${said}.hidden, ${app}.querySelector('.mcpi-app-failed').hidden]`), [
      false,
      true,
      true,
    ])
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('a page that takes the inspector down is rid of its screens: nothing listens for the keyboard or looks after one any more', async () => {
    await mountApp({ lang: 'en', appFrame: '/mcp-app-frame.html' })
    await browser.run(`{
      window.left = { blur: 0, timers: 0 }
      const [listen, forget, start, stop] = [window.addEventListener, window.removeEventListener, setInterval, clearInterval]
      window.addEventListener = function (name, ...rest) { if (name === 'blur') left.blur++; return listen.call(this, name, ...rest) }
      window.removeEventListener = function (name, ...rest) { if (name === 'blur') left.blur--; return forget.call(this, name, ...rest) }
      const running = new Set()
      window.setInterval = (...args) => { const timer = start(...args); running.add(timer); left.timers = running.size; return timer }
      window.clearInterval = (timer) => { running.delete(timer); left.timers = running.size; stop(timer) }
    } true`)
    /* One in sight, one put away, and one that the server has not given yet. */
    await runShowScreen()
    await browser.until(`!${said}.hidden`, 10000)
    dropThrown()
    await browser.run(`$t.pick('late_screen'); $t.run(); true`)
    await browser.until(`left.blur === 2 && left.timers === 1`)
    await browser.run(`inst.destroy(); true`)
    await browser.until(`!left.blur && !left.timers`)
    assert.equal(await browser.run(`document.querySelectorAll('iframe').length`), 0)
  })

  await suite.test('a page that cannot hold a screen says why: its policy keeps the frame page out, or it is in a sandbox itself', async () => {
    const openOn = async (header: string, value: string, lang: string) => {
      const servers = [{ key: 'app', name: 'Screens', url: mcp.base + '/app-mcp' }]
      await mount({ lang, servers, appFrame: '/mcp-app-frame.html' }, `/page.html?${header}=${encodeURIComponent(value)}`)
      await runShowScreen()
      await browser.until(`${app} && (!${app}.querySelector('.mcpi-app-failed').hidden || !${said}.hidden)`, 10000)
      const seen = await browser.run(`[${failedText}, !!${app}.querySelector('iframe')]`)
      dropThrown()
      return seen
    }
    const policy = 'content-security-policy'
    const elsewhere = 'frame-src https://elsewhere.example'
    assert.deepEqual(await openOn(policy, elsewhere, 'en'), [
      "The screen could not be opened: this page's Content-Security-Policy does not let the frame page in (frame-src)",
      false,
    ])
    assert.deepEqual(await openOn(policy, elsewhere, 'ko'), [
      '화면을 열지 못했어요: 이 페이지의 Content-Security-Policy가 프레임 페이지를 막았어요(frame-src)',
      false,
    ])
    /* The same policy, only reported: it stops nothing. And one as strict as a page with the inspector can have. */
    assert.deepEqual(await openOn(policy + '-report-only', elsewhere, 'en'), ['', true])
    const strict = `default-src 'none'; script-src 'self'; style-src 'self'; img-src data:; connect-src *; frame-src 'self'`
    assert.deepEqual(await openOn(policy, strict, 'en'), ['', true])
    assert.deepEqual(await openOn(policy, 'sandbox allow-scripts allow-forms', 'en'), [
      'The screen could not be opened: this page is itself in a frame with a sandbox and no allow-same-origin',
      false,
    ])
    assert.deepEqual(await openOn(policy, 'sandbox allow-scripts allow-forms', 'ko'), [
      '화면을 열지 못했어요: 이 페이지가 allow-same-origin 없는 샌드박스 프레임 안에 있어요',
      false,
    ])
    browser.errors.length = 0
  })

  await suite.test('a frame page copied from an older version opens no screen, and the box says why', async () => {
    await mountApp({ lang: 'en', appFrame: '/mcp-app-frame-old.html' })
    await runShowScreen()
    await browser.until(`${app} && !${app}.querySelector('.mcpi-app-failed').hidden`, 10000)
    assert.equal(await browser.run(failedText), "The screen could not be opened: this site's frame page (mcp-app-frame.html) is older than the inspector")
    assert.equal(await browser.run(`${app}.querySelector('iframe')`), null)
    /* The screen never ran: it said nothing, and Debug has no message from it. */
    await new Promise((done) => setTimeout(done, 500))
    assert.equal(await browser.run(`${said}.hidden`), true)
    assert.equal((await screenRows()).filter((title) => title.startsWith('Screen →')).length, 0)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('no frame page at its address, or one that no page may hold: the box says so, with the address', async () => {
    for (const [lang, name, words] of [
      ['en', 'missing', 'The screen could not be opened: no frame page (mcp-app-frame.html) answered at {u}'],
      ['ko', 'denied', '화면을 열지 못했어요: {u}에서 프레임 페이지(mcp-app-frame.html)가 응답하지 않았어요'],
    ]) {
      const path = `/mcp-app-frame-${name}.html`
      await mountApp({ lang, appFrame: path })
      /* The three seconds that a frame page has to say it is there pass ten times as fast. */
      await browser.run(`{ const { setTimeout } = window; window.setTimeout = (run, ms, ...rest) => setTimeout(run, ms / 10, ...rest) } true`)
      await runShowScreen()
      await browser.until(`${app} && !${app}.querySelector('.mcpi-app-failed').hidden`, 10000)
      assert.equal(await browser.run(failedText), words.replace('{u}', origin + path))
      assert.equal(await browser.run(`${app}.querySelector('iframe')`), null)
      await browser.run(`inst.destroy(); true`)
    }
    browser.errors.length = 0
    /* An address that is none is a mistake of the site's, and is said the same way. */
    await mountApp({ lang: 'en', appFrame: 'http://[' })
    await runShowScreen()
    await browser.until(`${app} && !${app}.querySelector('.mcpi-app-failed').hidden`, 10000)
    assert.equal(await browser.run(failedText), 'The screen could not be opened: no frame page (mcp-app-frame.html) answered at http://[')
    assert.equal(await browser.run(`${app}.querySelector('iframe')`), null)
    assert.deepEqual(browser.errors, [])
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('in Korean: an older frame page says so in its words', async () => {
    await mountApp({ lang: 'ko', appFrame: '/mcp-app-frame-old.html' })
    await runShowScreen()
    await browser.until(`${app} && !${app}.querySelector('.mcpi-app-failed').hidden`, 10000)
    assert.equal(await browser.run(failedText), '화면을 열지 못했어요: 이 사이트의 프레임 페이지(mcp-app-frame.html)가 인스펙터보다 오래된 버전이에요')
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('another site that puts the frame page in a frame of its own gets nothing written with this origin', async () => {
    /* A page of another site sends the frame page its HTML, in a frame without a sandbox, with one that keeps the origin, and with none. */
    const elsewhere = 'http://' + PUBLIC_HOST + ':' + new URL(origin).port
    const html = `<script>parent.postMessage({ jsonrpc: '2.0', method: 'wrote', params: { origin: self.origin } }, '*')</script>`
    const tryFrames = (path: string) =>
      browser.run(`(async () => {
        const said = {}
        await Promise.all([['no sandbox', null], ['same origin', 'allow-scripts allow-forms allow-same-origin'], ['no origin', 'allow-scripts allow-forms']].map(async ([name, sandbox]) => {
          const got = []
          const frame = document.createElement('iframe')
          if (sandbox) frame.setAttribute('sandbox', sandbox)
          const listen = (event) => {
            if (event.source !== frame.contentWindow) return
            got.push(event.data.method + (event.data.params && event.data.params.origin ? ' ' + event.data.params.origin : ''))
            if (event.ports[0]) event.ports[0].postMessage(${JSON.stringify(html)})
          }
          addEventListener('message', listen)
          const loaded = new Promise((resolve) => { frame.addEventListener('load', resolve, { once: true }); setTimeout(resolve, 3000) })
          frame.src = ${JSON.stringify(origin)} + ${JSON.stringify(path)}
          document.body.append(frame)
          await loaded
          frame.contentWindow.postMessage(${JSON.stringify(html)}, '*')
          await new Promise((resolve) => setTimeout(resolve, 500))
          removeEventListener('message', listen)
          frame.remove()
          said[name] = got
        }))
        return said
      })()`)
    await browser.go(elsewhere + '/lib.html')
    /* The frame page alone: only with no origin of its own does it say it is ready and write what it is sent (then harmless). */
    assert.deepEqual(await tryFrames('/mcp-app-frame.html'), {
      'no sandbox': [],
      'same origin': [],
      'no origin': ['ui/notifications/sandbox-proxy-ready', 'wrote null'],
    })
    /* With the header the README recommends, no other site can put it in a frame at all. */
    assert.deepEqual(await tryFrames('/mcp-app-frame-policy.html'), { 'no sandbox': [], 'same origin': [], 'no origin': [] })
  })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

/*
 * Sharing a server: the popup with its badge, QR card and link, opened from a card and from the Add to AI popup, on a computer and on a
 * phone, when it is turned off, and what it says of a server on this computer, on a private network or with a key in its address.
 * The links themselves and the words on the card are in share.test.ts and qr-card.test.ts.
 * What the browser steps use is in test/support/browser-harness.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HELPERS, MCP_HOST, NETWORK_HOST, browser, mcp, open, origin, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'

/* /keyed/<a token>/mcp is the plain test server, with a key in the path of its address as some hosted ones have it. */
useBrowser({
  mcpRoute: (req) => {
    req.url = req.url!.replace(/^\/keyed\/[^/]+\/mcp/, '/mcp')
    return false
  },
})

test('browser: sharing a server', { skip, timeout: 180000 }, async (suite) => {
  suite.beforeEach(plainBrowser)

  await suite.test('on a phone with a share sheet, the links open it instead of being copied', async () => {
    const desktopUa = await browser.run('navigator.userAgent')
    /* An iPhone, and a share sheet that records what it was given (headless Chrome has none). */
    await browser.send('Emulation.setUserAgentOverride', {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    })
    const { identifier } = await browser.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `window.$shared = []; navigator.share = async (data) => { window.$shared.push(data) }`,
    })
    try {
      await open('?r=io.test/local')
      await browser.until(`$t.status() === 'Connected'`)
      /* The tabs stand in the same order as on a computer, and on a phone the QR card is the one open. */
      const tabsOf = () =>
        browser.run(
          `[...$t.shared().querySelectorAll('.mcpi-share-tab')].map((tab) => tab.textContent + (tab.getAttribute('aria-selected') === 'true' ? ' open' : '')).join()`,
        )
      assert.equal(await tabsOf(), 'Badge,QR card open,Share link')
      /* The link is sent through the share menu with one press. */
      await browser.run(`$t.share('link')`)
      const send = `document.querySelector('.mcpi-share-main')`
      assert.equal(await browser.run(`${send}.textContent + '|' + ${send}.querySelectorAll('svg path').length`), 'Share|3')
      await browser.run(`${send}.click()`)
      await browser.until(`window.$shared.length === 1`)
      assert.deepEqual(await browser.run(`window.$shared[0]`), { url: origin + '/?r=io.test/local' })
      /* It can be copied there too, and a badge is only ever copied: it is for pasting. */
      for (const tab of ['link', 'badge']) {
        await browser.run(`$t.share('${tab}')`)
        assert.equal(await browser.run(`document.querySelector('dialog.mcpi-popup .mcpi-share-row .mcpi-copy').hasAttribute('data-share')`), false, tab)
      }
      await browser.run(`$t.unshare()`)
      /* A phone's browser with no share menu (those inside other apps): the same, and the link is copied. */
      await browser.run(`window.$share = navigator.share; navigator.share = undefined; true`)
      assert.equal(await tabsOf(), 'Badge,QR card open,Share link')
      await browser.run(`$t.share('link')`)
      assert.equal(
        await browser.run(
          `document.querySelector('dialog.mcpi-popup .mcpi-share-main').textContent + '|' + document.querySelector('dialog.mcpi-popup .mcpi-share-form .mcpi-hint').textContent`,
        ),
        'Copy link|Paste it into a chat or an email.',
      )
      await browser.run(`navigator.share = window.$share; document.querySelector('dialog.mcpi-popup').close()`)
      await browser.until(`!document.querySelector('dialog.mcpi-popup')`)
      /* In a popup on a narrow phone, every tab fits, with the longest name of an AI app too. */
      await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
      await browser.run(
        `document.querySelector('.mcpi-card-ai').click(); document.querySelector('.mcpi-addto-tile[data-client=jetbrains]').click(); document.querySelector('.mcpi-addto-client .mcpi-addto-pass').click()`,
      )
      assert.equal(await tabsOf(), 'Badge,QR card open,Share link')
      for (const tab of ['link', 'qr', 'badge']) {
        await browser.run(`$t.share('${tab}')`)
        if (tab === 'qr') await browser.until(`document.querySelector('dialog.mcpi-popup .mcpi-qr-body').dataset.ready`)
        if (tab === 'badge') await browser.run(`document.querySelector('dialog.mcpi-popup .mcpi-share-badge').decode()`)
        assert.equal(
          await browser.run(
            `(() => { const popup = document.querySelector('dialog.mcpi-popup'); return popup.scrollWidth <= popup.clientWidth && [...popup.querySelectorAll('button, input, select, img')].every((element) => element.getBoundingClientRect().right <= innerWidth) })()`,
          ),
          true,
          tab + ': nothing runs off the screen',
        )
      }
      await browser.run(`document.querySelector('dialog.mcpi-popup').close(); document.querySelector('dialog.mcpi-addto').close()`)
      await browser.send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 900, deviceScaleFactor: 1, mobile: false })
    } finally {
      await browser.send('Page.removeScriptToEvaluateOnNewDocument', { identifier })
      await browser.send('Emulation.setUserAgentOverride', { userAgent: desktopUa })
    }
    /* On a computer the badge is the one open, and the link is copied. */
    await open('?r=io.test/local')
    await browser.until(`$t.status() === 'Connected'`)
    assert.equal(
      await browser.run(
        `[...$t.shared().querySelectorAll('.mcpi-share-tab')].map((tab) => tab.textContent + (tab.getAttribute('aria-selected') === 'true' ? ' open' : '')).join()`,
      ),
      'Badge open,QR card,Share link',
    )
    await browser.run(`$t.share('link')`)
    /* One button, with the address under it: pressed, it is copied, says so for a moment, and goes back to its own words. */
    const copy = `document.querySelector('dialog.mcpi-popup .mcpi-share-main')`
    assert.deepEqual(await browser.run(`[${copy}.textContent, document.querySelectorAll('dialog.mcpi-popup .mcpi-share-form button').length]`), [
      'Copy link',
      1,
    ])
    await browser.run(`window.$wrote = []; navigator.clipboard.writeText = async (text) => { $wrote.push(text) }; ${copy}.click()`)
    await browser.until(`${copy}.textContent === 'Copied'`)
    assert.deepEqual(await browser.run('$wrote'), [origin + '/?r=io.test/local'])
    await browser.until(`${copy}.textContent === 'Copy link'`, 3000)
  })

  await suite.test('a registry link opens that server, and its card shares its inspector link, as a badge, a QR card or the link', async () => {
    await open('?r=io.test/local')
    await browser.until(`$t.status() === 'Connected'`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-id h2').textContent`), 'Registry test server')
    assert.equal(await browser.run('location.search'), '?r=io.test/local')
    assert.equal(await browser.run(`$t.share('link')`), origin + '/?r=io.test/local')
    /* Nothing to choose first: it says which link this is and what it does, and the three forms are right there. */
    const panel = `document.querySelector('dialog.mcpi-popup .mcpi-share-panel')`
    const says = () =>
      browser.run(
        `(() => { const popup = document.querySelector('dialog.mcpi-popup'); const drawn = popup.querySelector('h2 svg').innerHTML; return [popup.querySelector('h2').textContent, ['ai', 'share'].filter((name) => document.querySelector('.mcpi-card-' + name + ' svg').innerHTML === drawn).join(), popup.querySelector('.mcpi-share-does').textContent, popup.querySelectorAll('.mcpi-share-panel select, .mcpi-share-panel input[type=radio]').length] })()`,
      )
    /* The title names the screen it opens, with the icon of the card's button for it. */
    assert.deepEqual(await says(), ['Share the inspector link', 'share', 'Whoever opens the link sees this server connected, with its tools ready to try.', 0])
    assert.equal(await browser.run(`!!document.querySelector('.mcpi-main .mcpi-share-panel')`), false, 'shared from its card, not again in its own panel')
    /* Arrows move between the tabs, and the one open is the one Tab reaches. */
    await browser.run(
      `(() => { const tab = ${panel}.querySelector('[data-tab=link]'); tab.focus(); tab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })) })()`,
    )
    assert.deepEqual(
      await browser.run(`[document.activeElement.dataset.tab, [...${panel}.querySelectorAll('.mcpi-share-tab')].map((tab) => tab.tabIndex).join()]`),
      ['badge', '0,-1,-1'],
    )
    /* Its badge, as Markdown. This page is on this computer, so it would open only here: said under it. */
    const badges = 'https://cdn.jsdelivr.net/npm/mcp-inspector-web@0/badges/'
    const alt = 'Try Registry test server with MCP Inspector Web'
    const code = `${panel}.querySelector('.mcpi-share-code')`
    assert.equal(await browser.run(`${code}.value`), `[![${alt}](${badges}try.svg)](${origin}/?r=io.test/local)`)
    assert.match(
      await browser.run(`document.querySelector('.mcpi-badge-local').textContent`),
      /^This page runs at (127\.0\.0\.1|localhost):\d+, so the badges open only on this computer\. Copy them from the page others can reach\.$/,
    )
    /* Where the link opens is the same on every tab, and it is that of the link itself. */
    for (const tab of ['badge', 'qr', 'link']) {
      await browser.run(`${panel}.querySelector('[data-tab=${tab}]').click()`)
      assert.equal(await browser.run(`${panel}.querySelector('.mcpi-share-opens').textContent`), `This link opens at ${new URL(origin).host}.`, tab)
    }
    await browser.run(`${panel}.querySelector('[data-tab=badge]').click()`)
    assert.doesNotMatch(await browser.run(`${panel}.textContent`), /null|undefined|\[object/)
    /* Small, and as HTML with its size: what is shown and what is copied go together, and focus stays on what was pressed. */
    const shown = `(async () => { const img = ${panel}.querySelector('.mcpi-share-badge'); await img.decode(); return [img.naturalHeight, ${code}.value === ${panel}.querySelector('.mcpi-copy').dataset.copy, document.activeElement.className] })()`
    await browser.run(`${panel}.querySelector('.mcpi-share-size-small').focus(); ${panel}.querySelector('.mcpi-share-size-small').click()`)
    assert.deepEqual(await browser.run(shown), [28, true, 'mcpi-share-size-small'])
    await browser.run(`${panel}.querySelector('.mcpi-share-code-html').click()`)
    const asHtml = await browser.run(
      `(() => { const box = document.createElement('template'); box.innerHTML = ${code}.value; const link = box.content.firstElementChild, img = link.firstElementChild; return [link.getAttribute('href'), img.getAttribute('src'), img.alt, img.getAttribute('height'), Number(img.getAttribute('width')) > 100, box.content.childNodes.length] })()`,
    )
    assert.deepEqual(asHtml, [origin + '/?r=io.test/local', badges + 'try-small.svg', alt, '28', true, 1])
    /* Both are kept for the next badge, and the popup always starts over at its first tab. */
    await browser.run(`$t.share('link'); $t.unshare()`)
    await browser.run(`$t.shared(); true`)
    assert.deepEqual(
      await browser.run(
        `(() => { const popup = document.querySelector('dialog.mcpi-popup'); return [popup.getAttribute('aria-label'), popup.querySelector('[aria-selected=true]').textContent, [...popup.querySelectorAll('[aria-pressed=true]')].map((button) => button.textContent).join()] })()`,
      ),
      ['Share the inspector link: Registry test server', 'Badge', 'Small,HTML'],
    )
    await browser.run(
      `document.querySelector('dialog.mcpi-popup .mcpi-share-size-large').click(); document.querySelector('dialog.mcpi-popup .mcpi-share-code-markdown').click(); $t.unshare()`,
    )
    assert.equal(
      await browser.run(`document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap').querySelector('.mcpi-card-share').title`),
      'Inspector link: share it as a badge, a QR card or a link',
    )
    assert.equal(
      await browser.run(
        `document.querySelector('.mcpi-card-ai').textContent + '|' + document.querySelector('.mcpi-card-ai').querySelectorAll('svg path').length`,
      ),
      'Add to AI|3',
      'a spark with a plus, and the words',
    )
    assert.equal(
      await browser.run(`document.querySelector('.mcpi-card-share').textContent + '|' + !!document.querySelector('.mcpi-card-share svg')`),
      'Inspector link|true',
      'the card button says what it shares',
    )
    await browser.run(
      `document.querySelector('.mcpi-server[data-key="${mcp.base}/from-registry"]').closest('.mcpi-card-wrap').querySelector('.mcpi-card-ai').click()`,
    )
    await browser.run(`[...document.querySelectorAll('.mcpi-addto-tile')].find((tile) => tile.dataset.client === 'claude-code').click()`)
    /* The client's title row: its name, its website as an icon, and sharing it. Below it, only how to add it. */
    assert.deepEqual(
      await browser.run(
        `(() => { const detail = document.querySelector('.mcpi-addto-detail'); return [detail.firstElementChild.className, detail.querySelector('.mcpi-addto-client b').textContent, detail.querySelector('.mcpi-addto-get').title, detail.querySelector('.mcpi-addto-get').textContent, detail.querySelector('.mcpi-addto-pass').title, !!detail.querySelector('.mcpi-addto-share, .mcpi-addto-install, .mcpi-addto-acts')] })()`,
      ),
      ['mcpi-addto-client', 'Claude Code', 'Claude Code website', '', 'Share the screen that adds this to Claude Code', false],
    )
    /* Each Share passes on its own connect link: by the client for that client, by the title for whichever client they pick. */
    const sharedBy = async (button: string) => {
      await browser.run(`document.querySelector('${button}').click()`)
      const line = (await says()) as [string, string, string, number]
      const at = await browser.run(
        `(() => { const drawn = decodeURIComponent(document.querySelector('dialog.mcpi-popup .mcpi-share-badge').src); return [$t.share('badge'), /font-weight="600"[^>]*>([^<]*)</.exec(drawn)[1], /font-size="12"[^>]*>([^<]*)</.exec(drawn)[1], $t.share('link')] })()`,
      )
      await browser.run(`document.querySelector('dialog.mcpi-popup').close()`)
      await browser.until(`!document.querySelector('dialog.mcpi-popup')`)
      return [...line, ...at]
    }
    const connectTo = (words: string, file: string, to: string) =>
      `[![Add Registry test server to ${words} with MCP Inspector Web](${badges}${file}.svg)](${origin}/?r=io.test/local&to=${to})`
    const byClient = '.mcpi-addto-client .mcpi-addto-pass'
    /* A client that is given a command, one with an install link, and whichever one they pick: the badge says what happens. */
    assert.deepEqual(await sharedBy(byClient), [
      'Share the Add to Claude Code screen',
      'ai',
      'Whoever opens the link gets the Add to AI screen with Claude Code picked, and how to add this MCP server to it. The page first checks that the server connects.',
      0,
      connectTo('Claude Code', 'to/claude-code', 'claude-code'),
      'Add to Claude Code',
      'MCP Inspector Web, ready to copy',
      origin + '/?r=io.test/local&to=claude-code',
    ])
    await browser.run(`HTMLAnchorElement.prototype.click = () => {}; document.querySelector('.mcpi-addto-tile[data-client=cursor]').click()`)
    assert.deepEqual((await sharedBy(byClient)).slice(4, 7), [connectTo('Cursor', 'to/cursor', 'cursor'), 'Add to Cursor', 'MCP Inspector Web, in one click'])
    await browser.run(`document.querySelector('.mcpi-addto-tile[data-client=claude-code]').click()`)
    assert.equal(
      await browser.run(`document.querySelector('.mcpi-addto-head .mcpi-addto-pass').title`),
      'Share this screen: whoever gets it picks their own AI app',
    )
    assert.deepEqual(await sharedBy('.mcpi-addto-head .mcpi-addto-pass'), [
      'Share the Add to AI screen',
      'ai',
      'Whoever opens the link gets the Add to AI screen you see now, and picks their own AI app to add this MCP server to. The page first checks that the server connects.',
      0,
      connectTo('your AI app', 'connect', 'ai'),
      'Add to your AI app',
      'MCP Inspector Web, in one click',
      origin + '/?r=io.test/local&to=ai',
    ])
    assert.equal(await browser.run(`document.querySelector('dialog.mcpi-addto').open`), true, 'the popup is still there under it')
    assert.equal(
      await browser.run(`document.querySelector('.mcpi-addto-detail pre').textContent`),
      'claude mcp add --transport http local ' + mcp.base + '/from-registry',
    )
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`)
  })

  await suite.test('a popup holds the page still behind it, one over another too, and lets it go with the last', async () => {
    await open('?r=io.test/local')
    await browser.until(`$t.status() === 'Connected'`)
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 420, deviceScaleFactor: 1, mobile: false })
    await new Promise((done) => setTimeout(done, 500))
    await browser.run(`scrollTo(0, 120)`)
    const page = `[document.documentElement.style.overflow, scrollY, document.documentElement.scrollHeight > innerHeight]`
    assert.deepEqual(await browser.run(page), ['', 120, true], 'a page long enough to scroll')
    const wheel = async (selector: string) => {
      const [across, down] = (await browser.run(
        `(() => { const rect = document.querySelector('${selector}').getBoundingClientRect(); return [rect.left + 20, rect.top + 10] })()`,
      )) as number[]
      await browser.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: across, y: down, deltaX: 0, deltaY: 600 })
      await new Promise((done) => setTimeout(done, 300))
    }
    await browser.run(`document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap').querySelector('.mcpi-card-ai').click()`)
    await wheel('dialog.mcpi-addto .mcpi-addto-head')
    assert.deepEqual(await browser.run(page), ['hidden', 120, true], 'the wheel on the popup leaves the page where it was')
    await browser.run(`document.querySelector('.mcpi-addto-head .mcpi-addto-pass').click()`)
    await browser.until(`document.querySelector('dialog.mcpi-popup')`)
    await browser.run(`document.querySelector('dialog.mcpi-popup').close()`)
    assert.deepEqual(await browser.run(page), ['hidden', 120, true], 'still held while the popup under it is open')
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`)
    assert.deepEqual(await browser.run(page), ['', 120, true], 'let go with the last')
    await wheel('.mcpi-main')
    assert.ok(((await browser.run('scrollY')) as number) > 120, 'and the wheel moves the page again')
    await browser.run(`scrollTo(0, 0)`)
    await browser.send('Emulation.clearDeviceMetricsOverride')
  })

  await suite.test('a press on the page behind closes a popup, and one that begins, ends or stays in it does not', async () => {
    const mouse = (type: string, at: number[]) => browser.send('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button: 'left', clickCount: 1 })
    const press = async (from: number[], to = from) => {
      await mouse('mousePressed', from)
      await mouse('mouseReleased', to)
    }
    await browser.go(origin + '/lib.html')
    const server = `{ url: 'https://docs.example/mcp', name: 'Docs' }`
    for (const [name, show] of [
      ['.mcpi-addto', `MCPI.openAddToAi(${server})`],
      ['.mcpi-qr', `MCPI.openQrCard({ link: 'https://x.example/miw?u=docs.example/mcp', name: 'Docs' })`],
    ]) {
      const popup = `document.querySelector('dialog${name}[open]')`
      await browser.run(`${show}; true`)
      await browser.until(popup)
      const { left, top, middle } = await browser.run(
        `(() => { const box = ${popup}.getBoundingClientRect(); return { left: box.left, top: box.top, middle: box.top + box.height / 2 } })()`,
      )
      const padding = [left + 5, middle]
      const outside = [left - 20, middle]
      assert.equal(await browser.run(`document.elementFromPoint(${padding}) === ${popup}`), true, name + ': the room around its parts is the dialog itself')
      await press(padding)
      await press([left + 60, top + 30], outside)
      await press(outside, padding)
      assert.equal(await browser.run(`!!${popup}`), true, name + ' is still open')
      await press(outside)
      await browser.until(`!${popup}`)
    }
    /* The popup of a card, by a finger too. */
    await open('?server=local')
    await browser.until(`$t.status() === 'Connected'`)
    const popup = `document.querySelector('dialog.mcpi-popup')`
    for (const how of ['mouse', 'finger']) {
      const { left, middle } = await browser.run(
        `(() => { const box = $t.shared().getBoundingClientRect(); return { left: box.left, middle: box.top + box.height / 2 } })()`,
      )
      for (const [across, isClosed] of [
        [left + 5, false],
        [left - 20, true],
      ] as const) {
        if (how === 'mouse') await press([across, middle])
        else {
          await browser.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: across, y: middle }] })
          await browser.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        }
        if (isClosed) await browser.until(`!${popup}`)
        else assert.equal(await browser.run(`!!${popup}`), true, how)
      }
    }
  })

  await suite.test('the inspector taken off the page with a popup open lets the page go too', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, servers: [{ key: 'local', name: 'Local', url: ${JSON.stringify(mcp.base + '/mcp')} }] }); document.querySelector('.mcpi-server').click(); true`,
    )
    await browser.until(`document.querySelector('.mcpi-status')?.textContent === 'Connected'`)
    await browser.run(`document.querySelector('.mcpi-card-share').click()`)
    await browser.until(`document.querySelector('dialog.mcpi-popup[open]')`)
    assert.equal(await browser.run(`document.documentElement.style.overflow`), 'hidden')
    await browser.run(`inst.destroy(); true`)
    await browser.until(`document.documentElement.style.overflow === ''`)
  })

  await suite.test('sharing waits, turned off, until a server answered this page, and one that asks for sign-in has answered', async () => {
    const card = `(() => { const button = document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap').querySelector('.mcpi-card-share'); return [button.disabled, button.title] })()`
    const off = [true, 'Sharing turns on once this server connects here']
    const on = [false, 'Inspector link: share it as a badge, a QR card or a link']
    /* In the Add to AI popup too: by the title and by the picked app's name. */
    const popupShare = async () => {
      await browser.run(`document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap').querySelector('.mcpi-card-ai').click()`)
      await browser.until(`!!document.querySelector('.mcpi-addto-pass')`)
      const states = await browser.run(`[...document.querySelectorAll('.mcpi-addto-pass')].map((button) => button.disabled)`)
      await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
      await browser.until(`!document.querySelector('dialog.mcpi-addto')`)
      return [...new Set(states as boolean[])]
    }
    await open('?u=http://' + MCP_HOST + ':1/mcp')
    await browser.until(`$t.status() === 'Failed'`, 8000)
    assert.deepEqual(await browser.run(card), off)
    assert.deepEqual(await popupShare(), [true])
    /* Its 401 came back readable, so a browser reaches it. */
    await open('?u=' + mcp.base + '/locked')
    await browser.until(`$t.status() === 'Sign-in needed'`)
    assert.deepEqual(await browser.run(card), on)
    assert.deepEqual(await popupShare(), [false])
    await open('?r=io.test/local')
    await browser.until(`$t.status() === 'Connected'`)
    assert.deepEqual(await browser.run(card), on)
    assert.deepEqual(await popupShare(), [false])
    /* In Korean too. */
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { lang: 'ko', registry: null, servers: [{ key: 'gone', name: 'Gone', url: 'http://${MCP_HOST}:1/mcp' }], syncUrl: false }); true`,
    )
    assert.deepEqual(
      await browser.run(`(() => { const button = document.querySelector('.mcpi-card-share'); return [button.textContent, button.disabled, button.title] })()`),
      ['인스펙터 링크', true, '이 서버가 여기서 연결되면 공유할 수 있어요'],
    )
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('sharing follows the connection: off while connecting and after a failed reconnect, on again after, in the registry list too', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    /* Pinned with an address written its own way, which the registry list gives in the usual one. */
    const url = mcp.base + '/mcp'
    const featured = { servers: [{ id: 'io.test/same', name: 'Same server', url, open: true }] }
    await browser.run(
      `window.$fetch = window.fetch; window.inst = MCPI.mount(document.querySelector('#x'), { storagePrefix: 'gate', openFirst: false, syncUrl: false, registry: '/registry/v0/servers', featured: ${JSON.stringify(featured)}, servers: [{ key: 'local', name: 'Local', url: ${JSON.stringify(url.replace('http://', 'HTTP://'))} }] }); true`,
    )
    await browser.until(`document.querySelector('.mcpi-reg-list .mcpi-card-share')`, 4000)
    const buttons = `[...document.querySelectorAll('.mcpi-card-share')].map((button) => button.disabled)`
    assert.deepEqual(await browser.run(buttons), [true, true], 'neither is opened yet')
    assert.deepEqual(
      await browser.run(`[...document.querySelectorAll('.mcpi-card-share')].map((button) => button.title)`),
      Array(2).fill('Sharing turns on once this server connects here'),
      'the registry card says why too',
    )
    /* A press on one turned off does nothing. */
    await browser.run(`for (const button of document.querySelectorAll('.mcpi-card-share')) button.click(); true`)
    assert.equal(await browser.run(`!!document.querySelector('dialog.mcpi-popup') + '|' + document.querySelector('.mcpi-main').hidden`), 'false|true')

    await browser.run(`document.querySelector('.mcpi-server').click(); true`)
    await browser.until(`$t.status() === 'Connected'`)
    assert.deepEqual(await browser.run(buttons), [false, false], 'its own card and the registry card of the same address')
    /* Drawn again, the list keeps them on. */
    await browser.run(`document.querySelector('.mcpi-chip[data-filter=known]').click(); true`)
    await browser.until(`document.querySelector('.mcpi-reg-list .mcpi-card-share')?.disabled === false`, 4000)

    const reconnect = `document.querySelector('.mcpi-top-actions [title=Reconnect]').click()`
    await browser.run(
      `window.fetch = () => new Promise((resolve, reject) => { window.$drop = () => reject(new TypeError('Failed to fetch')) }); ${reconnect}; true`,
    )
    await browser.until(`typeof window.$drop === 'function'`, 4000)
    assert.deepEqual(await browser.run(buttons), [true, true], 'off while connecting')
    await browser.run(`window.fetch = () => Promise.reject(new TypeError('Failed to fetch')); window.$drop(); true`)
    await browser.until(`$t.status() === 'Failed'`, 8000)
    assert.deepEqual(await browser.run(buttons), [true, true], 'off after it failed')
    await browser.run(`window.fetch = window.$fetch; ${reconnect}; true`)
    await browser.until(`$t.status() === 'Connected'`)
    assert.deepEqual(await browser.run(buttons), [false, false])
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('sharing turned off on a phone: dimmed on the card and in the Add to AI popup, which a component can be told in en and ko', async () => {
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
    try {
      await open('?u=http://' + MCP_HOST + ':1/mcp')
      await browser.until(`$t.status() === 'Failed'`, 8000)
      const card = `document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap')`
      assert.deepEqual(
        await browser.run(
          `(() => { const button = ${card}.querySelector('.mcpi-card-share'); return [button.disabled, getComputedStyle(button).opacity, getComputedStyle(button).cursor, document.documentElement.scrollWidth <= 360] })()`,
        ),
        [true, '0.45', 'default', true],
      )
      await browser.run(`${card}.querySelector('.mcpi-card-ai').click()`)
      /* By the title and by the name of the app picked as it opens. */
      assert.deepEqual(
        await browser.run(
          `[...document.querySelectorAll('.mcpi-addto-pass')].map((button) => [button.disabled, getComputedStyle(button).opacity, button.getAttribute('aria-label')].join('|')).concat(document.querySelector('dialog.mcpi-addto').scrollWidth <= document.querySelector('dialog.mcpi-addto').clientWidth)`,
        ),
        ['true|0.45|Sharing turns on once this server connects here', 'true|0.45|Sharing turns on once this server connects here', true],
      )
      await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    } finally {
      await browser.send('Emulation.clearDeviceMetricsOverride')
    }
    /* The component alone: shareOff turns its Share buttons off, and without it they work as before. */
    await browser.go(origin + '/add-to-ai.html')
    for (const [lang, why, title] of [
      ['en', 'Not yet', 'Share this screen: whoever gets it picks their own AI app'],
      ['ko', '아직 안 돼요', '이 화면 공유: 받은 사람이 자기 AI 앱을 골라요'],
    ]) {
      for (const [off, expected, calls] of [
        [why, [true, why, why], 0],
        ['', [false, title, title], 1],
      ] as const) {
        await browser.run(
          `window.$passed = 0; MCPAddToAI.openAddToAi({ url: 'https://docs.example/mcp', name: 'Docs' }, { lang: '${lang}', onShare: () => window.$passed++, shareOff: '${off}' }); true`,
        )
        assert.deepEqual(
          await browser.run(
            `(() => { const button = document.querySelector('.mcpi-addto-pass'); button.click(); return [button.disabled, button.title, button.getAttribute('aria-label')] })()`,
          ),
          expected,
          lang + ' ' + off,
        )
        assert.equal(await browser.run(`window.$passed`), calls)
        await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
        await browser.until(`!document.querySelector('dialog.mcpi-addto')`)
      }
    }
  })

  await suite.test('pageUrl with a query of its own: links keep it and add the server after it', async () => {
    /* The Add to AI popup opens on the app picked last. An earlier step picked Claude Code, and pressed again its tile would fold up. */
    await browser.run(`localStorage.removeItem('mcpi:add-to-ai:last')`)
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, openFirst: false, pageUrl: 'https://my.example/miw?lang=ko#top', servers: [{ key: 'local', name: 'Local', url: ${JSON.stringify(mcp.base + '/mcp')} }], syncUrl: false }); document.querySelector('.mcpi-server').click(); true`,
    )
    await browser.until(`$t.status() === 'Connected'`)
    assert.equal(await browser.run(`$t.linkOn(document.querySelector('.mcpi-card-share'))`), 'https://my.example/miw?lang=ko&s=local#top')
    /* The connect link too: &to= goes with the server's keys, before the page's #part, or the page opened would hand nothing on. */
    await browser.run(`document.querySelector('.mcpi-card-ai').click()`)
    await browser.run(`document.querySelector('.mcpi-addto-tile[data-client=claude-code]').click()`)
    await browser.run(`document.querySelector('.mcpi-addto-client .mcpi-addto-pass').click()`)
    assert.equal(await browser.run(`$t.share('link')`), 'https://my.example/miw?lang=ko&s=local&to=claude-code#top')
    await browser.run(`document.querySelector('dialog.mcpi-popup').close()`)
    await browser.run(`document.querySelector('dialog.mcpi-addto').close(); inst.destroy(); true`)
  })

  await suite.test('sharing in Korean, on a public pageUrl, with a badgeBase of its own: no warning, those images, that page', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { lang: 'ko', registry: null, pageUrl: 'https://my.example/miw?lang=ko#top', badgeBase: 'https://my.example/my badges/', servers: [{ key: 'local', name: 'Local', url: ${JSON.stringify(mcp.base + '/mcp')} }], syncUrl: false }); document.querySelector('.mcpi-server').click(); true`,
    )
    await browser.until(`$t.status() === 'Connected' || /연결/.test($t.status())`)
    await browser.until(`document.querySelector('.mcpi-server').dataset.state === 'connected'`)
    assert.equal(
      await browser.run(`$t.share('badge')`),
      '[![Try Local with MCP Inspector Web](https://my.example/my%20badges/try.svg)](https://my.example/miw?lang=ko&s=local#top)',
    )
    assert.equal(await browser.run(`document.querySelector('.mcpi-share-form .mcpi-hint').textContent`), '복사해서 배지를 넣을 곳에 붙여 넣으세요.')
    assert.equal(await browser.run(`document.querySelector('dialog.mcpi-popup .mcpi-copy').title`), '배지 복사')
    assert.equal(await browser.run(`document.querySelector('.mcpi-share-pairs').textContent`), '크게작게MarkdownHTML')
    assert.equal(
      await browser.run(`document.querySelectorAll('.mcpi-share-form .is-warn').length`),
      0,
      'a public page and a server that connected need no warning',
    )
    assert.deepEqual(await browser.run(`[document.querySelector('.mcpi-share-does').textContent, document.querySelector('.mcpi-share-tabs').textContent]`), [
      '받은 사람이 링크를 열면 이 서버가 연결되고, 도구를 바로 써 볼 수 있어요.',
      '배지QR 카드링크 공유',
    ])
    assert.equal(await browser.run(`document.querySelector('.mcpi-share-opens').textContent`), '이 링크는 my.example/miw에서 열려요.')
    await browser.run(`$t.share('link')`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-share-main').textContent`), '링크 복사')
    await browser.run(`$t.share('badge')`)
    /* Badges of the site's own are shown from where they are, not drawn as the package's. */
    assert.equal(await browser.run(`document.querySelector('.mcpi-share-badge').getAttribute('src')`), 'https://my.example/my badges/try.svg')
    await browser.run(`document.querySelector('.mcpi-share-code-html').click()`)
    assert.doesNotMatch(await browser.run(`document.querySelector('.mcpi-share-code').value`), /width=|my badges/)
    await browser.run(`document.querySelector('.mcpi-share-code-markdown').click()`)
    await browser.run(`$t.unshare()`)
    /* The Add to AI popup's own words. */
    await browser.run(`document.querySelector('.mcpi-card-ai').click(); document.querySelector('.mcpi-addto-tile[data-client=codex]').click()`)
    assert.deepEqual(await browser.run(`[...document.querySelectorAll('.mcpi-addto-pass')].map((button) => button.textContent + '|' + button.title)`), [
      'AI에 추가 화면 공유|이 화면 공유: 받은 사람이 자기 AI 앱을 골라요',
      'Codex CLI에 추가 화면 공유|Codex CLI에 추가하는 화면 공유',
    ])
    /* Each has the sign of the card's Add to AI button, since that screen is what it passes on. */
    assert.deepEqual(
      await browser.run(
        `[...document.querySelectorAll('.mcpi-addto-pass svg')].map((drawn) => drawn.innerHTML === document.querySelector('.mcpi-card-ai svg').innerHTML)`,
      ),
      [true, true],
    )
    /* Shared from there: what each link does, &to=ai before the page's hash, and where the QR card says it is added. */
    for (const [button, title, does, to, hero] of [
      [
        '.mcpi-addto-head',
        'AI에 추가 화면 공유',
        '받은 사람이 링크를 열면 서버가 연결되는지 확인한 뒤, 지금 보던 AI에 추가 화면이 그대로 열려요. 거기서 자기 AI 앱을 골라 이 MCP 서버를 추가해요.',
        'ai',
        '내 AI 앱에\n이 MCP 서버를 더하세요',
      ],
      [
        '.mcpi-addto-client',
        'Codex CLI에 추가 화면 공유',
        '받은 사람이 링크를 열면 서버가 연결되는지 확인한 뒤, AI에 추가 화면이 Codex CLI를 고른 채로 열려요. 거기서 이 MCP 서버를 추가해요.',
        'codex',
        'Codex CLI에\n이 MCP 서버를 더하세요',
      ],
    ]) {
      await browser.run(`document.querySelector('${button} .mcpi-addto-pass').click()`)
      assert.deepEqual(
        await browser.run(
          `[document.querySelector('dialog.mcpi-popup h2').textContent, document.querySelector('dialog.mcpi-popup .mcpi-share-does').textContent]`,
        ),
        [title, does],
      )
      assert.equal(await browser.run(`document.querySelector('.mcpi-share-opens').textContent`), '이 링크는 my.example/miw에서 열려요.')
      assert.equal(await browser.run(`$t.share('link')`), `https://my.example/miw?lang=ko&s=local&to=${to}#top`)
      await browser.run(`$t.share('qr')`)
      await browser.until(`document.querySelector('dialog.mcpi-popup .mcpi-qr-body').dataset.ready`)
      assert.equal(await browser.run(`document.querySelector('dialog.mcpi-popup .mcpi-qr-hero').value`), hero)
      await browser.run(`document.querySelector('dialog.mcpi-popup').close()`)
      await browser.until(`!document.querySelector('dialog.mcpi-popup')`)
    }
    await browser.run(`document.querySelector('dialog.mcpi-addto').close(); inst.destroy(); true`)
    /* Without pageUrl the page is this computer's, and the warning is in Korean too. */
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { lang: 'ko', registry: null, servers: [{ key: 'local', name: 'Local', url: ${JSON.stringify(mcp.base + '/mcp')} }], syncUrl: false }); document.querySelector('.mcpi-server').click(); true`,
    )
    await browser.until(`document.querySelector('.mcpi-server').dataset.state === 'connected'`)
    await browser.run(`$t.share('badge'); true`)
    assert.match(
      await browser.run(`document.querySelector('.mcpi-badge-local').textContent`),
      /^이 페이지는 (127\.0\.0\.1|localhost):\d+에서 열려 있어 배지가 이 컴퓨터에서만 열려요\. 다른 사람이 들어올 수 있는 페이지에서 복사하세요\.$/,
    )
    assert.match(
      await browser.run(`document.querySelector('.mcpi-share-opens').textContent`),
      /^이 링크는 (127\.0\.0\.1|localhost):\d+\/lib\.html에서 열려요\.$/,
    )
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('an address with a key in it: sharing it says the link carries it, offers no badge, and the QR card hides it', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    const keyed = mcp.base + '/mcp?api_key=sk_live_1234567890abcdef'
    await browser.run(
      `window.drawnWords = []; const fillText = CanvasRenderingContext2D.prototype.fillText; CanvasRenderingContext2D.prototype.fillText = function (words, ...rest) { window.drawnWords.push(String(words)); return fillText.call(this, words, ...rest) }; true`,
    )
    const mountKeyed = (lang: string) =>
      browser.run(
        `window.inst = MCPI.mount(document.querySelector('#x'), { lang: '${lang}', registry: null, storagePrefix: 'keyed', servers: [], syncUrl: false }); (() => { const addForm = document.querySelector('.mcpi-add'); $t.set(addForm.querySelector('input[type=url]'), ${JSON.stringify(keyed)}); addForm.requestSubmit() })(); true`,
      )
    await mountKeyed('en')
    await browser.until(`document.querySelector('.mcpi-server')?.dataset.state === 'connected'`)
    await browser.run(`$t.shared(); true`)
    assert.match(await browser.run(`document.querySelector('.mcpi-share-secret').textContent`), /^This address seems to carry a key or token/)
    assert.equal(await browser.run(`!!document.querySelector('.mcpi-share-badge')`), false, 'no badge to put on a public page')
    assert.doesNotMatch(await browser.run(`$t.shared().textContent`), /null/)
    assert.match(await browser.run(`$t.share('link')`), /api_key/, 'the link is the address, as it says')
    await browser.run(`$t.unshare()`)
    /* The same from a card, and from the Add to AI popup. */
    const inPopup = `(() => { const popup = document.querySelector('dialog.mcpi-popup'); const seen = !!popup.querySelector('.mcpi-share-secret') + '|' + [...popup.querySelectorAll('.mcpi-share-tab')].map((tab) => tab.textContent).join(); popup.close(); return seen })()`
    await browser.run(`document.querySelector('.mcpi-card-share').click()`)
    assert.equal(await browser.run(inPopup), 'true|QR card,Share link')
    await browser.until(`!document.querySelector('dialog.mcpi-popup')`)
    await browser.run(`document.querySelector('.mcpi-card-ai').click(); document.querySelector('.mcpi-addto-head .mcpi-addto-pass').click()`)
    assert.equal(await browser.run(inPopup), 'true|QR card,Share link')
    await browser.run(`document.querySelector('dialog.mcpi-addto').close(); window.drawnWords = []`)
    await browser.until(`!document.querySelector('dialog.mcpi-popup, dialog.mcpi-addto')`)
    await browser.run(`$t.share('qr')`)
    await browser.until(`document.querySelector('.mcpi-qr-body').dataset.ready`)
    const drawn: string[] = await browser.run(`window.drawnWords`)
    assert.ok(
      drawn.some((words) => words.includes('api_key=[REDACTED]')),
      'the card prints the address with the key hidden: ' + drawn.join(' | '),
    )
    assert.ok(!drawn.some((words) => words.includes('sk_live')), 'and never the key')
    await browser.run(`inst.destroy(); true`)
    /* In Korean, and a pinned server with the same address has no key in its link (?s=key), so it keeps its badges. */
    await mountKeyed('ko')
    await browser.until(`document.querySelector('.mcpi-server')?.dataset.state === 'connected'`)
    await browser.run(`$t.shared(); true`)
    assert.match(await browser.run(`document.querySelector('.mcpi-share-secret').textContent`), /^이 주소에 키나 토큰으로 보이는 값이 있고/)
    await browser.run(`inst.destroy(); for (const key of Object.keys(localStorage)) if (key.startsWith('keyed')) localStorage.removeItem(key); true`)
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, storagePrefix: 'keyed', servers: [{ key: 'pinned', name: 'Pinned', url: ${JSON.stringify(keyed)} }], syncUrl: false }); document.querySelector('.mcpi-server').click(); true`,
    )
    await browser.until(`document.querySelector('.mcpi-server')?.dataset.state === 'connected'`)
    assert.match(await browser.run(`$t.share('badge')`), /s=pinned/)
    assert.equal(await browser.run(`!!document.querySelector('.mcpi-share-secret')`), false)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('a key in the path that ends in = or stands after a name and a :, and a short name for a password, are seen as keys as well', async () => {
    for (const [path, isKeyed] of [
      ['/keyed/NDhhYzQ3ZjQtYjQ2Mi00YmE2LTk3ZDctMWE4OGVk==/mcp', true],
      ['/keyed/bot123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw/mcp', true],
      ['/mcp?pwd=opensesame', true],
      ['/keyed/urn:example:weather-server-2026/mcp', false],
    ] as [string, boolean][]) {
      await browser.go(origin + '/lib.html')
      await browser.run(HELPERS)
      await browser.run(
        `window.inst = MCPI.mount(document.querySelector('#x'), { lang: 'en', registry: null, storagePrefix: 'keyedPath', servers: [], syncUrl: false }); $t.set(document.querySelector('.mcpi-add input[type=url]'), ${JSON.stringify(mcp.base + path)}); document.querySelector('.mcpi-add').requestSubmit(); true`,
      )
      await browser.until(`document.querySelector('.mcpi-server')?.dataset.state === 'connected'`)
      await browser.run(`$t.shared(); true`)
      assert.deepEqual(
        await browser.run(`[!!document.querySelector('.mcpi-share-secret'), !!document.querySelector('.mcpi-share-badge')]`),
        [isKeyed, !isKeyed],
        path,
      )
      await browser.run(`$t.unshare(); $t.tab('Debug').click(); document.querySelector('.mcpi-dbg-pill[data-mode=log]').click(); true`)
      const log: string = await browser.run(`document.querySelector('.mcpi-dbg').textContent`)
      assert.match(log, isKeyed ? /POST [^\n]*\[REDACTED\]/ : /POST [^\n]*urn:example:weather-server-2026/)
      assert.doesNotMatch(log, /NDhhYzQ3|AAHdqTcv|opensesame/)
      await browser.run(`inst.destroy(); for (const key of Object.keys(localStorage)) if (key.startsWith('keyedPath')) localStorage.removeItem(key); true`)
    }
  })

  await suite.test('a server on localhost is not shared, one on a private network is, with a note, and Add to AI works for both', async () => {
    /* What the tests after this one find in localStorage, put back at the end. */
    const kept = await browser.run(`JSON.stringify(Object.entries(localStorage))`)
    const shareState = `(() => {
      const card = document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap')
      const tool = document.querySelector('.mcpi-tool-share')
      return [card.querySelector('.mcpi-card-share').disabled, card.querySelector('.mcpi-card-share').title, tool.disabled, tool.title, card.querySelector('.mcpi-card-ai').disabled]
    })()`
    for (const [lang, off] of [
      ['en', 'A server on localhost opens only on your computer, so it is not shared.'],
      ['ko', 'localhost 서버는 내 컴퓨터에서만 열리므로 공유하지 않아요'],
    ]) {
      await browser.go(origin + '/lib.html')
      await browser.run(HELPERS)
      await browser.run(
        `localStorage.clear(); window.inst = MCPI.mount(document.querySelector('#x'), { lang: '${lang}', registry: null, servers: [{ key: 'here', name: 'Here', url: ${JSON.stringify(mcp.loopback + '/mcp')} }] }); document.querySelector('.mcpi-server').click(); true`,
      )
      await browser.until(`document.querySelector('.mcpi-status').dataset.state === 'connected' && document.querySelector('.mcpi-tool-share')`)
      assert.deepEqual(await browser.run(shareState), [true, off, true, off, false], lang + ': both Share buttons off, Add to AI on')
      await browser.run(`document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap').querySelector('.mcpi-card-ai').click()`)
      await browser.until(`document.querySelector('dialog.mcpi-addto .mcpi-addto-pass')`, 3000)
      assert.deepEqual(
        await browser
          .run(`[...document.querySelectorAll('dialog.mcpi-addto .mcpi-addto-pass')].map((button) => button.disabled + '|' + button.title)`)
          .then((list: string[]) => [...new Set(list)]),
        ['true|' + off],
        lang + ': the popup passes nothing on either',
      )
      await browser.run(`document.querySelector('dialog.mcpi-addto').close(); inst.destroy(); true`)
    }
    const network = 'http://' + NETWORK_HOST + ':' + new URL(mcp.base).port + '/mcp'
    for (const [lang, note] of [
      ['en', 'This server is on a private network, so the link opens only for people on the same network.'],
      ['ko', '내부망 서버라서 링크는 같은 네트워크에 있는 사람에게만 열려요.'],
    ]) {
      await browser.run(
        `localStorage.clear(); window.inst = MCPI.mount(document.querySelector('#x'), { lang: '${lang}', registry: null, servers: [{ key: 'office', name: 'Office', url: ${JSON.stringify(network)} }] }); document.querySelector('.mcpi-server').click(); true`,
      )
      await browser.until(`document.querySelector('.mcpi-status').dataset.state === 'connected' && document.querySelector('.mcpi-tool-share')`)
      assert.deepEqual(
        (await browser.run(shareState)).filter((_: unknown, index: number) => index % 2 === 0),
        [false, false, false],
        lang + ': shared',
      )
      assert.match(await browser.run(`$t.share('link')`), /\?s=office$/)
      /* Said above the tabs, so it stands for the badge, the QR card and the link alike. */
      for (const tab of ['badge', 'qr', 'link'])
        assert.equal(
          await browser.run(`(() => { $t.share('${tab}'); return document.querySelector('dialog.mcpi-popup .mcpi-share-network')?.textContent })()`),
          note,
          lang + ' ' + tab,
        )
      await browser.run(`$t.unshare()`)
      await browser.run(`inst.destroy(); true`)
    }
    assert.equal(
      await browser.run(
        `(async () => { inst = MCPI.mount(document.querySelector('#x'), { registry: null, servers: [{ key: 'far', name: 'Far', url: ${JSON.stringify(mcp.base + '/mcp')} }] }); document.querySelector('.mcpi-server').click(); return true })()`,
      ),
      true,
    )
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.shared(); true`)
    assert.equal(await browser.run(`!!document.querySelector('dialog.mcpi-popup .mcpi-share-network')`), false, 'no note for a server on the internet')
    await browser.run(`$t.unshare()`)
    await browser.run(`inst.destroy(); localStorage.clear(); for (const [key, value] of ${kept}) localStorage.setItem(key, value); true`)
  })

  await suite.test(
    'a QR card: drawn in the browser, its words changed and kept, the QR alone, downloaded or copied on a computer, shared as a picture on a phone',
    async () => {
      /* A camera's view of the card, where the browser can read QR codes (Chrome on macOS, Windows, Android). */
      const qrOf = `(async () => { if (!('BarcodeDetector' in window)) return null; const img = document.querySelector('.mcpi-qr-img'); await img.decode(); return ((await new BarcodeDetector({ formats: ['qr_code'] }).detect(img))[0] || {}).rawValue || '' })()`
      const ready = (draws = 1) => browser.until(`Number(document.querySelector('.mcpi-qr-body')?.dataset.ready) >= ${draws}`, 10000)
      /* Presses what sel finds, and says which when nothing is there. */
      const press = (sel: string) =>
        browser.run(
          `(() => { const element = ${sel}; if (!element) throw new Error('nothing at ' + ${JSON.stringify(JSON.stringify(sel))} + ' (dialogs: ' + [...document.querySelectorAll('dialog')].map((dialog) => dialog.className + ':' + dialog.open + ':' + dialog.querySelectorAll('button').length + ':' + [...dialog.querySelectorAll('button')].map((button) => button.getAttribute('aria-label')).join(',')).join(' ') + ')'); element.click(); return true })()`,
        )
      const close = async () => {
        await press(`document.querySelector('dialog.mcpi-qr .mcpi-qr-close')`)
        await browser.until(`!document.querySelector('dialog.mcpi-qr')`)
      }

      await open('?r=io.test/local')
      await browser.until(`$t.status() === 'Connected'`)
      /* In its tab, with all it does: nothing else opens. Going to another tab takes it away. */
      const openQr = () => browser.run(`$t.share('qr')`)
      const closeQr = () => browser.run(`$t.share('badge')`)
      await openQr()
      await ready()
      assert.equal(await browser.run(`document.querySelectorAll('dialog').length`), 1)
      assert.equal(await browser.run(`document.querySelector('.mcpi-qr-hero').value`), 'Try this MCP server,\nnothing to install')
      assert.equal(await browser.run(`document.querySelector('.mcpi-qr-scan').value`), 'Point your phone camera here to open it')
      assert.equal(
        await browser.run(
          `(async () => { const img = document.querySelector('.mcpi-qr-img'); await img.decode(); return img.naturalWidth + 'x' + img.naturalHeight + '|' + img.src.slice(0, 5) })()`,
        ),
        '1080x1350|blob:',
      )
      const read = await browser.run(qrOf)
      if (read !== null) assert.equal(read, origin + '/?r=io.test/local', 'the QR code opens the inspector link, with MIW in its middle')
      /* On a computer: download it, or copy it as an image. */
      assert.deepEqual(
        await browser.run(
          `[...document.querySelectorAll('.mcpi-qr-act')].map((button) => button.textContent + ':' + !!button.querySelector('svg') + ':' + button.disabled)`,
        ),
        ['Download PNG:true:false', 'Copy image:true:false'],
      )
      assert.equal(await browser.run(`!!document.querySelector('.mcpi-qr-note')`), false, 'the note on sharing is for a phone')

      /* The words wait under Edit words; changed, the card is drawn again; the original words come back on a press. */
      assert.equal(await browser.run(`document.querySelector('.mcpi-qr-words').hidden`), true, 'folded at first')
      assert.equal(await browser.run(`document.querySelector('.mcpi-qr-edit').textContent`), 'Edit words')
      await press(`document.querySelector('.mcpi-qr-edit')`)
      assert.equal(
        await browser.run(
          `document.querySelector('.mcpi-qr-words').hidden + '|' + document.querySelector('.mcpi-qr-edit').getAttribute('aria-expanded') + '|' + (document.activeElement === document.querySelector('.mcpi-qr-hero'))`,
        ),
        'false|true|true',
      )
      /* What changes the picture stands above it, the buttons that send it below, and Edit words looks like the button it is. */
      assert.deepEqual(
        await browser.run(
          `(() => { const top = (name) => document.querySelector(name).getBoundingClientRect().top; const edit = getComputedStyle(document.querySelector('.mcpi-qr-edit')); return [['.mcpi-qr-kind', '.mcpi-qr-words', '.mcpi-qr-img', '.mcpi-qr-acts'].every((name, index, all) => !index || top(all[index - 1]) < top(name)), edit.borderTopStyle + ' ' + edit.borderTopWidth, getComputedStyle(document.querySelector('.mcpi-qr-reset')).borderTopStyle] })()`,
        ),
        [true, 'solid 1px', 'solid'],
      )
      const before = await browser.run(`document.querySelector('.mcpi-qr-img').src`)
      await browser.run(`$t.set(document.querySelector('.mcpi-qr-hero'), 'Ask it about the docs')`)
      await ready(2)
      assert.notEqual(await browser.run(`document.querySelector('.mcpi-qr-img').src`), before)
      await press(`document.querySelector('.mcpi-qr-reset')`)
      await ready(3)
      assert.equal(await browser.run(`document.querySelector('.mcpi-qr-hero').value`), 'Try this MCP server,\nnothing to install')

      await browser.run(
        `window.$saved = []; HTMLAnchorElement.prototype.click = function () { $saved.push(this.download + '|' + this.href.slice(0, 5)) }; true`,
      )
      await press(`document.querySelector('.mcpi-qr-download')`)
      assert.deepEqual(await browser.run('$saved'), ['registry-test-server-qr-card.png|blob:'])
      await browser.run(`navigator.clipboard.write = async (items) => { window.$copied = items[0].types }; true`)
      await press(`document.querySelector('.mcpi-qr-copy')`)
      await browser.until(`document.querySelector('.mcpi-qr-copy').classList.contains('is-done')`, 3000)
      assert.deepEqual(await browser.run('$copied'), ['image/png'])
      assert.equal(await browser.run(`document.querySelector('.mcpi-qr-copy').textContent`), 'Copied')

      /* QR only: the code alone, square, with no words to change; downloaded under its own name. */
      assert.equal(await browser.run(`document.querySelector('.mcpi-qr-kind-card').getAttribute('aria-pressed')`), 'true')
      await press(`document.querySelector('.mcpi-qr-kind-qr')`)
      await ready(4)
      assert.equal(
        await browser.run(
          `(async () => { const img = document.querySelector('.mcpi-qr-img'); await img.decode(); return img.naturalWidth + 'x' + img.naturalHeight })()`,
        ),
        '1080x1080',
      )
      assert.equal(
        await browser.run(`document.querySelector('.mcpi-qr-words').hidden + '|' + document.querySelector('.mcpi-qr-edit').hidden`),
        'true|true',
        'no words on the QR alone',
      )
      const alone = await browser.run(qrOf)
      if (alone !== null) assert.equal(alone, origin + '/?r=io.test/local')
      await browser.run(`$saved = []; true`)
      await press(`document.querySelector('.mcpi-qr-download')`)
      assert.deepEqual(await browser.run('$saved'), ['registry-test-server-qr.png|blob:'])
      await closeQr()

      /* Next time: QR only is still picked, and words typed for a link come back for that link. */
      await openQr()
      await ready()
      assert.equal(await browser.run(`document.querySelector('.mcpi-qr-kind-qr').getAttribute('aria-pressed')`), 'true')
      await press(`document.querySelector('.mcpi-qr-kind-card')`)
      await ready(2)
      assert.equal(await browser.run(`document.querySelector('.mcpi-qr-edit').hidden`), false)
      await browser.run(`$t.set(document.querySelector('.mcpi-qr-hero'), 'Ask it about the docs')`)
      await ready(3)
      await closeQr()
      await openQr()
      await ready()
      assert.equal(await browser.run(`document.querySelector('.mcpi-qr-hero').value`), 'Ask it about the docs')
      await press(`document.querySelector('.mcpi-qr-reset')`)
      await ready(2)
      await closeQr()
      await openQr()
      await ready()
      assert.equal(await browser.run(`document.querySelector('.mcpi-qr-hero').value`), 'Try this MCP server,\nnothing to install', 'put back: not kept')
      await closeQr()

      /* Its picture's address is let go when the tab is left. */
      await browser.run(`window.$let = []; const revoke = URL.revokeObjectURL; URL.revokeObjectURL = (url) => { $let.push(url); revoke.call(URL, url) }; true`)
      await openQr()
      await ready()
      const picture = await browser.run(`document.querySelector('.mcpi-qr-img').src`)
      await closeQr()
      assert.ok((await browser.run('$let')).includes(picture))

      await browser.run(`$t.unshare()`)
      /* A connect link from the AI popup: its own QR, and the client named on the card. Whichever they pick: their own AI app. */
      await press(`document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap').querySelector('.mcpi-card-ai')`)
      await press(`document.querySelector('.mcpi-addto-tile[data-client=lmstudio]')`)
      for (const [button, hero, to] of [
        ['.mcpi-addto-client .mcpi-addto-pass', 'Add this MCP server\nto LM Studio', 'lmstudio'],
        ['.mcpi-addto-head .mcpi-addto-pass', 'Add this MCP server\nto your AI app', 'ai'],
      ]) {
        await press(`document.querySelector('${button}')`)
        await browser.run(`$t.share('qr')`)
        await ready()
        assert.equal(await browser.run(`document.querySelector('.mcpi-qr-hero').value`), hero)
        const connect = await browser.run(qrOf)
        if (connect !== null) assert.equal(connect, origin + '/?r=io.test/local&to=' + to)
        await press(`document.querySelector('.mcpi-popup-close')`)
        await browser.until(`!document.querySelector('dialog.mcpi-popup')`)
      }
      assert.equal(await browser.run(`document.querySelector('dialog.mcpi-addto').open`), true, 'the AI popup is still there under it')
      await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)

      /* From a card that is not the open one, and it stays that way. */
      await open('?s=local')
      await browser.until(`$t.status() === 'Connected'`)
      await press(`[...document.querySelectorAll('.mcpi-server')].find((server) => server.dataset.key !== 'local')`)
      await browser.until(`$t.status() === 'Connected' && document.querySelector('.mcpi-id h2').textContent !== 'Local test server'`)
      await press(
        `[...document.querySelectorAll('.mcpi-card-wrap')].find((wrap) => wrap.querySelector('.mcpi-server')?.dataset.key === 'local').querySelector('.mcpi-card-share')`,
      )
      await browser.run(`$t.share('qr')`)
      await ready()
      assert.notEqual(await browser.run(`document.querySelector('.mcpi-id h2').textContent`), 'Local test server')
      const card = await browser.run(qrOf)
      if (card !== null) assert.equal(card, origin + '/?s=local')
      await browser.run(`document.querySelector('dialog.mcpi-popup').close()`)

      /* On a phone: the share sheet takes the picture and the link. Where it takes no files, download instead. */
      await browser.go(origin + '/lib.html')
      const phone = (
        files: boolean,
      ) => `window.$shared = null; MCPI.openQrCard({ link: 'https://x.example/miw?u=a.example/mcp', name: 'A server', tools: 2 }, { lang: 'ko', mobile: true, card: { site: 'x.example', accent: '#2e7d4f' },
      nav: { userAgent: '', share: async (data) => { window.$shared = { files: data.files.map((file) => file.type + '|' + file.name), url: data.url } }, canShare: (data) => ${files} || !data.files, clipboard: navigator.clipboard } }); true`
      await browser.run(phone(true))
      await ready()
      assert.deepEqual(await browser.run(`[...document.querySelectorAll('.mcpi-qr-act')].map((button) => button.textContent)`), ['공유'])
      assert.match(await browser.run(`document.querySelector('.mcpi-qr-note').textContent`), /그림 속 QR/)
      assert.equal(await browser.run(`document.querySelector('.mcpi-qr-hero').value`), '이 MCP 서버,\n설치 없이 바로 써 보세요')
      await press(`document.querySelector('.mcpi-qr-share')`)
      await browser.until('window.$shared', 3000)
      assert.deepEqual(await browser.run('$shared'), { files: ['image/png|a-server-qr-card.png'], url: 'https://x.example/miw?u=a.example/mcp' })
      await close()
      await browser.run(phone(false))
      await ready()
      assert.deepEqual(
        await browser.run(`[...document.querySelectorAll('.mcpi-qr-act')].map((button) => button.textContent)`),
        ['PNG 내려받기'],
        'no file sharing: download, and no copy on a phone',
      )
      await close()
    },
  )

  await suite.test('the words changed on a QR card go with the card of its server, and those of another stay', async () => {
    await open('?r=io.test/local')
    await browser.until(`$t.status() === 'Connected'`)
    const words = `Object.keys(JSON.parse(localStorage.getItem('mcpi:qr-card:words') || '{}'))`
    const other = origin + '/?u=other.example/mcp'
    await browser.run(`localStorage.setItem('mcpi:qr-card:words', JSON.stringify({ '${other}': { hero: 'Another', scan: '' } })); true`)
    await browser.run(`$t.share('qr'); document.querySelector('.mcpi-qr-kind-card').click(); true`)
    await browser.until(`Number(document.querySelector('.mcpi-qr-body')?.dataset.ready) >= 1`)
    await browser.run(`$t.set(document.querySelector('.mcpi-qr-hero'), 'Ask it about the docs'); true`)
    await browser.until(`${words}.length === 2`)
    assert.deepEqual(await browser.run(words), [other, origin + '/?r=io.test/local'])
    await browser.run(`$t.unshare()`)
    await browser.run(`document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap').querySelector('.mcpi-remove').click(); true`)
    assert.deepEqual(await browser.run(words), [other])

    /* Two addresses of one name in the registry have one link: its words stay until both are gone. */
    const [link, id] = [origin + '/?r=io.test/two-ways', 'io.test/two-ways']
    const mine = ['/mcp', '/oauth-mcp'].map((path) => ({ url: mcp.base + path + '?from=two-ways', id, name: 'Two ways' }))
    const before = await browser.run(`localStorage.getItem('mcpi:v2')`)
    await browser.run(`localStorage.setItem('mcpi:v2', ${JSON.stringify(JSON.stringify({ mine, recent: [] }))}); true`)
    await browser.run(`localStorage.setItem('mcpi:qr-card:words', JSON.stringify({ '${link}': { hero: 'Two', scan: '' } })); true`)
    await browser.go(origin + '/lib.html')
    await browser.run(`window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, servers: [], openFirst: false, syncUrl: false }); true`)
    const remove = (at: number) => browser.run(`document.querySelectorAll('.mcpi-card-wrap .mcpi-remove')[${at}].click(); true`)
    await remove(1)
    assert.deepEqual(await browser.run(words), [link])
    await remove(0)
    assert.deepEqual(await browser.run(words), [])
    await browser.run(`inst.destroy(); true`)

    /* A server of the site's own at the same address is shared by a link of another kind. */
    const url = mcp.base + '/mcp?n=both'
    const byAddress = origin + '/?u=' + url
    await browser.run(`localStorage.setItem('mcpi:v2', ${JSON.stringify(JSON.stringify({ mine: [{ url, name: 'Mine' }], recent: [] }))}); true`)
    await browser.run(`localStorage.setItem('mcpi:qr-card:words', JSON.stringify({ '${byAddress}': { hero: 'Mine', scan: '' } })); true`)
    await browser.go(origin + '/lib.html')
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, servers: [{ key: 'docs', name: 'Docs', url: '${url}' }], openFirst: false, syncUrl: false }); true`,
    )
    assert.deepEqual(await browser.run(words), [byAddress])
    await remove(0)
    assert.deepEqual(await browser.run(words), [])
    await browser.run(`inst.destroy(); true`)
    await browser.run(`localStorage.removeItem('mcpi:v2'); true`)
    if (before) await browser.run(`localStorage.setItem('mcpi:v2', ${JSON.stringify(before)}); true`)
  })

  await suite.test(
    'the QR card mark, colors and edges: the club with its word, a light accent, a site logo, a link too long for a QR code, a failed share or copy, long words',
    async () => {
      await browser.go(origin + '/lib.html')
      const link = 'https://x.example/miw?u=a.example/mcp'
      const ready = (draws = 1) => browser.until(`Number(document.querySelector('.mcpi-qr-body')?.dataset.ready) >= ${draws}`, 10000)
      const close = async () => {
        await browser.run(`document.querySelector('dialog.mcpi-qr .mcpi-qr-close').click(); true`)
        await browser.until(`!document.querySelector('dialog.mcpi-qr')`)
      }
      /* What a camera reads from a canvas, where the browser can read QR codes (null where it cannot). */
      await browser.run(
        `window.$read = async (canvas) => ('BarcodeDetector' in window ? ((await new BarcodeDetector({ formats: ['qr_code'] }).detect(canvas))[0] || {}).rawValue || '' : null); true`,
      )
      await browser.run(`window.$pixel = (canvas, x, y) => [...canvas.getContext('2d').getImageData(x, y, 1, 1).data.slice(0, 3)].join(','); true`)
      const scans = async (script: string) => {
        const read = await browser.run(`(async () => { const canvas = document.createElement('canvas'); ${script}; return $read(canvas) })()`)
        if (read !== null) assert.equal(read, link, script)
      }

      /* The club, with MIW in its stud or a word of the site's own, and the QR still opens the link. '' leaves the QR plain. */
      await scans(`MCPI.drawQrImage(canvas, ${JSON.stringify(link)})`)
      await scans(`MCPI.drawQrImage(canvas, ${JSON.stringify(link)}, { mark: 'aljal.kr' })`)
      await scans(`MCPI.drawQrImage(canvas, ${JSON.stringify(link)}, { mark: '' })`)
      await scans(`MCPI.drawCard(canvas, { link: ${JSON.stringify(link)}, name: 'A server', tools: 2 })`)
      const centers = await browser.run(
        `[undefined, 'XYZ', ''].map((mark) => { const canvas = document.createElement('canvas'); MCPI.drawQrImage(canvas, ${JSON.stringify(link)}, { mark }); return canvas.toDataURL() })`,
      )
      assert.notEqual(centers[0], centers[1], 'the word in the stud is drawn')
      assert.notEqual(centers[0], centers[2])
      /* The middle of the hole is the green tile, with the white club across it. */
      assert.equal(
        await browser.run(
          `(() => { const canvas = document.createElement('canvas'); MCPI.drawQrImage(canvas, ${JSON.stringify(link)}); return $pixel(canvas, 470, 470) })()`,
        ),
        '31,98,83',
      )

      /* The finder patterns take the accent, unless it is too light for a camera to find on white. */
      const finder = (accent: string) =>
        browser.run(
          `(() => { const canvas = document.createElement('canvas'); MCPI.drawQrImage(canvas, ${JSON.stringify(link)}, { accent: ${JSON.stringify(accent)} }); return $pixel(canvas, 118, 200) })()`,
        )
      assert.equal(await finder('#7a1fa2'), '122,31,162')
      assert.equal(await finder('navy'), '0,0,128', 'a color name is read the way the canvas reads it')
      assert.equal(await finder('#ffeb3b'), '31,98,83', 'too light: the green instead')
      assert.equal(await finder('#74c4a6'), '31,98,83', 'the dark theme green is too light on white')
      assert.equal(await finder('rgba(0, 0, 0, 0.2)'), '31,98,83', 'see-through')
      assert.equal(await finder('no color'), '0,0,0', 'what is no color is black')
      assert.deepEqual(
        await browser.run(
          `(() => { const canvas = document.createElement('canvas'); return ['#7a1fa2', 'no color'].map((accent) => { MCPI.drawQrImage(canvas, ${JSON.stringify(link)}, { accent }); return $pixel(canvas, 118, 200) }) })()`,
        ),
        ['122,31,162', '0,0,0'],
        'a canvas drawn on before keeps nothing of its last color',
      )
      await scans(`MCPI.drawQrImage(canvas, ${JSON.stringify(link)}, { accent: '#ffeb3b' })`)

      /* Long words: three lines of headline at most, the rest cut, and the QR code still clear of them. */
      await scans(
        `MCPI.drawCard(canvas, { link: ${JSON.stringify(link)}, name: 'A very long server name '.repeat(8), url: 'https://a.example/' + 'path/'.repeat(40), tools: 12 }, { site: 'site '.repeat(30), hero: 'Words '.repeat(80), scan: 'Scan '.repeat(40) })`,
      )

      /* A site logo at the top of the card; one that does not load leaves the card without it. */
      await browser.run(
        `(() => { const canvas = document.createElement('canvas'); canvas.width = canvas.height = 8; const ctx = canvas.getContext('2d'); ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 0, 8, 8); window.$logo = canvas.toDataURL(); return true })()`,
      )
      const cardPixel = `(async () => { const img = document.querySelector('.mcpi-qr-img'); await img.decode(); const canvas = document.createElement('canvas'); canvas.width = img.naturalWidth; canvas.height = img.naturalHeight; canvas.getContext('2d').drawImage(img, 0, 0); return $pixel(canvas, 120, 110) })()`
      const noKind = `{ getItem: () => null, setItem: () => {} }`
      await browser.run(
        `MCPI.openQrCard({ link: ${JSON.stringify(link)}, name: 'A server' }, { mobile: false, storage: ${noKind}, card: { site: 'x.example', logo: $logo } }); true`,
      )
      await ready()
      assert.equal(await browser.run(cardPixel), '255,0,0')
      await close()
      await browser.run(
        `MCPI.openQrCard({ link: ${JSON.stringify(link)}, name: 'A server' }, { mobile: false, storage: ${noKind}, card: { logo: '/no-such-logo.png' } }); true`,
      )
      await ready()
      assert.equal(await browser.run(cardPixel), '255,255,255', 'no logo, and the card drawn all the same')
      assert.equal(await browser.run(`document.querySelector('.mcpi-qr-download').disabled`), false)
      await close()

      /* A link no QR code can hold: said in the popup, with nothing to send, and the popup still closes. */
      await browser.run(
        `MCPI.openQrCard({ link: 'https://x.example/?u=' + 'a'.repeat(3000), name: 'A server' }, { lang: 'ko', mobile: false, storage: ${noKind} }); true`,
      )
      await ready()
      assert.equal(
        await browser.run(
          `(() => { const dialog = document.querySelector('dialog.mcpi-qr'), problem = dialog.querySelector('.mcpi-qr-problem'); return [problem.hidden, problem.getAttribute('role'), problem.textContent, getComputedStyle(dialog.querySelector('.mcpi-qr-acts')).display, getComputedStyle(dialog.querySelector('.mcpi-qr-frame')).display].join('|') })()`,
        ),
        'false|alert|링크가 너무 길어 QR 코드로 만들 수 없어요. 링크를 그대로 보내 주세요.|none|none',
      )
      await close()

      /* While the picture is being drawn, its frame is blank, not the browser's broken-image icon with the alt text. */
      await browser.run(
        `window.$toBlob = HTMLCanvasElement.prototype.toBlob; HTMLCanvasElement.prototype.toBlob = function (...args) { window.$draw = () => window.$toBlob.apply(this, args) }; true`,
      )
      await browser.run(`MCPI.openQrCard({ link: ${JSON.stringify(link)}, name: 'A server' }, { mobile: false, storage: ${noKind} }); true`)
      assert.deepEqual(
        await browser.run(
          `(async () => { const img = document.querySelector('.mcpi-qr-img'); await img.decode(); return [img.src.startsWith('data:image/gif'), img.naturalWidth > 0] })()`,
        ),
        [true, true],
      )
      await browser.until('!!window.$draw')
      await browser.run('window.$draw(); true')
      await ready()
      assert.match(await browser.run(`document.querySelector('.mcpi-qr-img').src`), /^blob:/)
      await close()
      await browser.run(`HTMLCanvasElement.prototype.toBlob = window.$toBlob; true`)

      /* A browser that gives no picture from the canvas says so in the same place, instead of leaving dead buttons. */
      await browser.run(`window.$toBlob = HTMLCanvasElement.prototype.toBlob; HTMLCanvasElement.prototype.toBlob = function (done) { done(null) }; true`)
      await browser.run(`MCPI.openQrCard({ link: ${JSON.stringify(link)}, name: 'A server' }, { mobile: false, storage: ${noKind} }); true`)
      await ready()
      assert.equal(
        await browser.run(
          `(() => { const dialog = document.querySelector('dialog.mcpi-qr'), problem = dialog.querySelector('.mcpi-qr-problem'); return [problem.hidden, problem.textContent, getComputedStyle(dialog.querySelector('.mcpi-qr-acts')).display].join('|') })()`,
        ),
        'false|This browser could not draw the picture. Share the link itself instead.|none',
      )
      await close()
      await browser.run(`HTMLCanvasElement.prototype.toBlob = window.$toBlob; true`)

      /* A browser from before roundRect draws the card with square corners. */
      await browser.run(`window.$roundRect = CanvasRenderingContext2D.prototype.roundRect; delete CanvasRenderingContext2D.prototype.roundRect; true`)
      await browser.run(`MCPI.openQrCard({ link: ${JSON.stringify(link)}, name: 'A server' }, { mobile: false, storage: ${noKind} }); true`)
      await ready()
      assert.equal(await browser.run(`document.querySelector('.mcpi-qr-problem').hidden`), true)
      assert.equal(await browser.run(`document.querySelector('.mcpi-qr-download').disabled`), false)
      await close()
      await browser.run(`CanvasRenderingContext2D.prototype.roundRect = window.$roundRect; true`)

      /* On a phone, QR only shares the code alone under its own name. */
      const phone = (share: string, kind: string) =>
        `window.$shared = null; MCPI.openQrCard({ link: ${JSON.stringify(link)}, name: 'A server' }, { mobile: true, storage: { getItem: (key) => (key === 'mcpi:qr-card:kind' ? ${JSON.stringify(kind)} : null), setItem: () => {} },
        nav: { userAgent: '', share: ${share}, canShare: () => true } }); true`
      await browser.run(phone(`async (data) => { window.$shared = data.files.map((file) => file.name) }`, 'qr'))
      await ready()
      assert.equal(await browser.run(`document.querySelector('.mcpi-qr-kind-qr').getAttribute('aria-pressed')`), 'true')
      await browser.run(`document.querySelector('.mcpi-qr-share').click(); true`)
      await browser.until('window.$shared', 3000)
      assert.deepEqual(await browser.run('$shared'), ['a-server-qr.png'])
      await close()

      /* A share sheet that fails downloads instead; one the person closed does nothing. */
      await browser.run(`window.$saved = []; HTMLAnchorElement.prototype.click = function () { $saved.push(this.download) }; true`)
      await browser.run(phone(`async () => { throw new Error('not allowed') }`, 'card'))
      await ready()
      await browser.run(`document.querySelector('.mcpi-qr-share').click(); true`)
      await browser.until('$saved.length === 1', 3000)
      assert.deepEqual(await browser.run('$saved'), ['a-server-qr-card.png'])
      await close()
      await browser.run(phone(`async () => { throw new DOMException('closed', 'AbortError') }`, 'card'))
      await ready()
      await browser.run(`document.querySelector('.mcpi-qr-share').click(); true`)
      await new Promise((resolve) => setTimeout(resolve, 300))
      assert.deepEqual(await browser.run('$saved'), ['a-server-qr-card.png'], 'closed: no download')
      await close()

      /* A copy the browser refuses says so, and goes back to its own words. */
      await browser.run(
        `MCPI.openQrCard({ link: ${JSON.stringify(link)}, name: 'A server' }, { mobile: false, storage: ${noKind}, nav: { userAgent: '', clipboard: { write: async () => { throw new Error('denied') } } } }); true`,
      )
      await ready()
      await browser.run(`document.querySelector('.mcpi-qr-copy').click(); true`)
      await browser.until(`document.querySelector('.mcpi-qr-copy').textContent === 'Could not copy'`, 3000)
      assert.equal(await browser.run(`document.querySelector('.mcpi-qr-copy').classList.contains('is-done')`), false)
      /* Pressed again while it still says so, it goes back to its own words all the same, not to the passing ones. */
      await browser.run(`document.querySelector('.mcpi-qr-copy').click(); true`)
      await browser.until(`document.querySelector('.mcpi-qr-copy').textContent === 'Copy image'`, 4000)
      await new Promise((resolve) => setTimeout(resolve, 1700))
      assert.equal(await browser.run(`document.querySelector('.mcpi-qr-copy').textContent`), 'Copy image')
      await close()
    },
  )

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

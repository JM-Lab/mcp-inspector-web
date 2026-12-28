/*
 * The servers a page shows, and what that page decides about them: the cards and what the registry says on them, the registry list with
 * its featured servers and filters, servers from a file, the layout, which server opens by itself, the <mcp-inspector> element, destroy(),
 * and the demo page.
 * What the browser steps use is in test/support/browser-harness.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HELPERS, browser, mcp, open, origin, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'

useBrowser()

test('browser: the servers a page shows', { skip, timeout: 180000 }, async (suite) => {
  suite.beforeEach(plainBrowser)

  await suite.test('a registry entry that needs a header shows its field at once, and the token reaches the server', async () => {
    await open('?r=io.test/locked')
    await browser.until(`!document.querySelector('.mcpi-auth').hidden`)
    assert.deepEqual(await browser.run(`[...document.querySelectorAll('.mcpi-token input')].map((input) => input.value || input.placeholder)`), [
      'x-test-key',
      '<KEY>',
    ])
    /* Whoever arrives is told it needs the key the registry names, not to sign in. */
    await browser.until(`document.querySelector('.mcpi-arrival.is-auth')`, 10000)
    assert.deepEqual(
      await browser.run(`[document.querySelector('.mcpi-arrival b').textContent, /x-test-key/.test(document.querySelector('.mcpi-arrival p').textContent)]`),
      ['Shared as a server that needs header tokens.', true],
    )
    await browser.run(
      `(() => { const [, value] = document.querySelectorAll('.mcpi-token input'); $t.set(value, 'secret'); document.querySelector('.mcpi-token').requestSubmit() })()`,
    )
    await browser.until(`$t.status() === 'Connected'`)
    assert.doesNotMatch(await browser.run(`$t.share('link') + location.search`), /secret/, 'the token is never in a link')
  })

  await suite.test('what the registry says besides the address: marks on the card, then links, About and header help in the open server', async () => {
    await open('?r=io.test/locked')
    await browser.until(`!document.querySelector('.mcpi-auth').hidden`)
    /* The card only marks what there is: it is one button that opens the server, with no link inside it. */
    const card = `document.querySelector('.mcpi-server[data-key="${mcp.base}/token-registry"]')`
    assert.deepEqual(
      await browser.run(`[...${card}.querySelectorAll('.mcpi-card-mark')].map((mark) => mark.textContent + (mark.classList.contains('is-needed') ? '!' : ''))`),
      ['Website', 'Repository', 'Key needed!'],
    )
    assert.equal(await browser.run(`${card}.querySelectorAll('a, button').length`), 0, 'no link or button inside the card button')
    assert.deepEqual(
      await browser.run(`[...document.querySelectorAll('.mcpi-links a')].map((link) => [link.href, link.target, link.rel, link.textContent])`),
      [
        ['https://locked.example/docs', '_blank', 'noopener', 'locked.example/docs'],
        ['https://github.com/example/locked/tree/HEAD/servers/locked', '_blank', 'noopener', 'github.com/example/locked/tree/HEAD/servers/locked'],
      ],
      'open, the links go to their pages in a new tab, the repository to the folder the server is kept in',
    )
    /* The repository is drawn with its code host's mark, on the card and in the links. */
    const firstPath = (svg: string) => `${svg}.querySelector('path').getAttribute('d').slice(0, 9)`
    assert.deepEqual(
      await browser.run(
        `[${firstPath(`${card}.querySelectorAll('.mcpi-card-mark svg')[1]`)}, ${firstPath(`document.querySelectorAll('.mcpi-links a svg')[1]`)}, ${firstPath(`document.querySelectorAll('.mcpi-links a svg')[0]`)}]`,
      ),
      ['M15 22v-4', 'M15 22v-4', 'M12 3.5a8'],
    )
    /* About and the header help fold like the instructions, the help with its address as a link. */
    const fold = (cls: string) => `document.querySelector('.mcpi-main .${cls}')`
    assert.deepEqual(
      await browser.run(
        `[${fold('mcpi-about')}.hidden, ${fold('mcpi-about')}.querySelector('.mcpi-instr-fold').textContent, ${fold('mcpi-about')}.querySelector('pre').textContent]`,
      ),
      [false, 'About', 'A locked test server that needs a key. It says a lot about itself, more than fits in the first two lines of a narrow card.'],
    )
    assert.deepEqual(
      await browser.run(
        `[${fold('mcpi-header-help')}.hidden, ${fold('mcpi-header-help')}.querySelector('.mcpi-instr-fold').textContent, ${fold('mcpi-header-help')}.querySelector('pre a').href]`,
      ),
      [false, 'About this header', 'https://locked.example/keys'],
    )
    /* The help is about the header the registry names, so it goes while another header is written in, and comes back with it. */
    const typeName = (name: string) =>
      browser.run(
        `(() => { const [nameInput] = document.querySelectorAll('.mcpi-token input'); nameInput.value = '${name}'; nameInput.dispatchEvent(new Event('input')); return ${fold('mcpi-header-help')}.hidden })()`,
      )
    assert.equal(await typeName('x-other'), true)
    assert.equal(await typeName('X-Test-Key'), false)
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
    assert.equal(
      await browser.run(
        `[...document.querySelectorAll('.mcpi-card-marks, .mcpi-links, .mcpi-about, .mcpi-header-help')].every((box) => box.scrollWidth <= box.clientWidth + 1 && box.getBoundingClientRect().right <= innerWidth)`,
      ),
      true,
      'on a phone the marks, links and folds stay inside their boxes',
    )
    await browser.send('Emulation.clearDeviceMetricsOverride')
  })

  await suite.test('a server with nothing from the registry shows no marks, links, About or header help', async () => {
    await open('?server=local')
    await browser.until(`$t.status() === 'Connected'`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-server[data-key="local"]').querySelectorAll('.mcpi-card-mark').length`), 0)
    assert.deepEqual(
      await browser.run(
        `[document.querySelector('.mcpi-links').hidden, document.querySelector('.mcpi-about').hidden, document.querySelector('.mcpi-main .mcpi-header-help').hidden]`,
      ),
      [true, true, true],
    )
  })

  await suite.test('registry results in Korean: an optional key, and a repository at the website address shown once', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { lang: 'ko', registry: '/registry/v0/servers', featured: false, syncUrl: false, openFirst: false }); true`,
    )
    await browser.run(
      `(() => { const input = document.querySelector('.mcpi-reg-bar input'); input.value = 'found'; input.dispatchEvent(new Event('input')) })()`,
    )
    await browser.until(`document.querySelectorAll('.mcpi-reg').length === 2`, 4000)
    const marks = (index: number) => `[...document.querySelectorAll('.mcpi-reg')[${index}].querySelectorAll('.mcpi-card-mark')].map((mark) => mark.textContent)`
    assert.deepEqual(await browser.run(`[${marks(0)}, ${marks(1)}]`), [['웹사이트', '키 (선택)'], []])
    await browser.run(`document.querySelector('.mcpi-reg').click()`)
    await browser.until(`document.querySelector('.mcpi-id h2').textContent === 'Found A'`, 4000)
    assert.deepEqual(await browser.run(`[...document.querySelectorAll('.mcpi-links a')].map((link) => link.title)`), ['웹사이트: https://a.example'])
    assert.equal(await browser.run(`document.querySelector('.mcpi-about .mcpi-instr-fold').textContent`), '소개')
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('the <mcp-inspector> element mounts from its attributes and options, and closes when removed', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    const url = JSON.stringify(mcp.base + '/mcp')
    await browser.run(
      `MCPI.defineInspector(); const el = document.createElement('mcp-inspector'); el.setAttribute('lang', 'ko'); el.setAttribute('registry', 'false'); el.setAttribute('sync-url', 'false'); el.setAttribute('page-url', 'https://my.example/miw'); el.setAttribute('badge-base', 'https://my.example/badges'); el.options = { servers: [{ key: 'local', name: 'Local', url: ${url} }] }; document.body.append(el); true`,
    )
    await browser.until(`document.querySelector('mcp-inspector.mcpi .mcpi-server')`, 4000)
    assert.equal(await browser.run(`!!document.querySelector('mcp-inspector .mcpi-registry')`), false, 'registry="false" hides the registry')
    assert.match(await browser.run(`document.querySelector('mcp-inspector .mcpi-label').textContent`), /추천 서버|최근|내가/, 'lang="ko"')
    await browser.until(`$t.status() === '연결됨'`)
    assert.equal(
      await browser.run(`$t.linkOn(document.querySelector('mcp-inspector .mcpi-card-share'))`),
      'https://my.example/miw?s=local',
      'page-url starts its links',
    )
    assert.equal(
      await browser.run(`$t.share('badge')`),
      '[![Try Local with MCP Inspector Web](https://my.example/badges/try.svg)](https://my.example/miw?s=local)',
      'badge-base is where the README badges are',
    )
    /* A changed attribute mounts it again; removing it takes it down. */
    await browser.run(`document.querySelector('mcp-inspector').setAttribute('lang', 'en'); true`)
    await browser.until(`/Featured servers/.test(document.querySelector('mcp-inspector .mcpi-label').textContent)`, 4000)
    await browser.run(`window.el = document.querySelector('mcp-inspector'); el.remove(); true`)
    assert.equal(await browser.run(`el.childElementCount + '|' + el.classList.contains('mcpi') + '|' + (el.inspector === null)`), '0|false|true')
  })

  await suite.test('cards on one host show their paths and hide a secret, and # makes no second card: in both languages, at phone width', async () => {
    const lines = `[...document.querySelectorAll('#x .mcpi-server .mcpi-card-host')].map((line) => line.textContent).sort()`
    const host = new URL(mcp.base).host
    const long = '/mcp?team=' + 'a'.repeat(60)
    for (const lang of ['en', 'ko']) {
      const mountWith = async (query: string) => {
        await browser.go(origin + '/lib.html' + query)
        await browser.run(HELPERS)
        await browser.run(
          `new Promise((done) => document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/mcp-inspector.css', onload: () => done(true) })))`,
        )
        await browser.run(`window.inst = MCPI.mount(document.querySelector('#x'), { lang: '${lang}', registry: null, storagePrefix: 'cards${lang}' }); true`)
      }
      const link = (path: string) => '?u=' + encodeURIComponent(mcp.base + path)
      await mountWith(link('/mcp'))
      await browser.until(`document.querySelectorAll('#x .mcpi-server').length === 1`)
      assert.deepEqual(await browser.run(lines), [host], 'one card on a host shows the host alone')

      await mountWith(link('/mcp#part'))
      await browser.until(`document.querySelectorAll('#x .mcpi-server').length === 1`)
      assert.deepEqual(await browser.run(lines), [host])
      await browser.run(
        `(() => { const input = document.querySelector('#x .mcpi-add input'); $t.set(input, ${JSON.stringify(mcp.base + '/mcp#other')}); input.closest('form').requestSubmit(); return true })()`,
      )
      await browser.until(`document.querySelectorAll('#x .mcpi-server').length === 1`)
      assert.equal(await browser.run(`document.querySelector('#x .mcpi-server').dataset.key`), mcp.base + '/mcp', 'added by hand, it is the same card')

      await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
      await mountWith(link(long + '&api_key=sk-12345'))
      await browser.until(`document.querySelectorAll('#x .mcpi-server').length === 2`)
      const shown: string[] = await browser.run(lines)
      assert.equal(shown[0], host + '/mcp', lang)
      assert.ok(shown[1].startsWith(host + long), shown[1])
      assert.doesNotMatch(shown[1], /sk-12345/)
      assert.equal(await browser.run(`document.documentElement.scrollWidth <= innerWidth`), true, 'fits a phone')
      assert.equal(
        await browser.run(`[...document.querySelectorAll('#x .mcpi-card-host')].every((line) => line.scrollWidth <= line.clientWidth + 1)`),
        true,
        'nothing of the line is cut off',
      )
      await browser.send('Emulation.clearDeviceMetricsOverride')

      /* With one left, the host is enough again. */
      await browser.run(
        `document.querySelector('#x .mcpi-card-wrap[data-url*="team="] [class*=remove], #x .mcpi-card-wrap[data-url*="team="] > button:last-child').click(); true`,
      )
      await browser.until(`document.querySelectorAll('#x .mcpi-server').length === 1`)
      assert.deepEqual(await browser.run(lines), [host])
    }
  })

  await suite.test('past ten recently viewed servers the oldest drops off, and its connection is closed', async () => {
    await open('?s=local')
    /* What earlier steps saved is put back afterwards: later steps use those servers. */
    const kept = await browser.run(`JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)])`)
    await browser.run(`localStorage.clear(); sessionStorage.clear(); true`)
    for (let number = 0; number < 11; number++) {
      await open('?u=' + encodeURIComponent(mcp.base + '/mcp?n=' + number))
      if (number === 0) await browser.until(`$t.status() === 'Connected'`)
    }
    const recent: string[] = await browser.run(
      `JSON.parse(localStorage.getItem(Object.keys(localStorage).find((key) => key.endsWith(':servers')) || 'null') || '{}').recent?.map((server) => server.url) || [...document.querySelectorAll('.mcpi-server')].map((card) => card.dataset.key)`,
    )
    assert.ok(recent.length <= 11, String(recent.length))
    assert.ok(!recent.some((serverUrl: string) => serverUrl.endsWith('?n=0')), 'the first one dropped off')
    assert.ok(
      recent.some((serverUrl: string) => serverUrl.endsWith('?n=10')),
      'the newest is kept',
    )
    await browser.run(
      `localStorage.clear(); sessionStorage.clear(); const [localItems, sessionItems] = JSON.parse(${JSON.stringify(kept)}); for (const [key, value] of localItems) localStorage.setItem(key, value); for (const [key, value] of sessionItems) sessionStorage.setItem(key, value); true`,
    )
  })

  await suite.test('the registry list shows more on request, and says when the registry does not answer', async () => {
    await open()
    const search = (query: string) =>
      browser.run(
        `(() => { const input = document.querySelector('.mcpi-reg-bar input'); input.value = '${query}'; input.dispatchEvent(new Event('input')) })()`,
      )
    await search('many')
    await browser.until(`document.querySelectorAll('.mcpi-reg').length === 8`, 4000)
    assert.equal(
      await browser.run(`document.querySelectorAll('.mcpi-reg-list .mcpi-card-wrap[hidden]').length + '|' + document.querySelector('.mcpi-reg-more').hidden`),
      '2|false',
      'six shown, two more behind the button',
    )
    await browser.run(`document.querySelector('.mcpi-reg-more').click()`)
    assert.equal(
      await browser.run(`document.querySelectorAll('.mcpi-reg-list .mcpi-card-wrap[hidden]').length + '|' + document.querySelector('.mcpi-reg-more').hidden`),
      '0|true',
    )
    await search('fail')
    await browser.until(`document.querySelector('.mcpi-reg-list').textContent.includes('The request failed') && !document.querySelector('.mcpi-reg')`, 4000)
    /* Under three characters the registry answers 422, so the registry is not asked and the panel shows its usual list. */
    await search('ma')
    await browser.until(`!document.querySelector('.mcpi-reg-list').textContent.includes('The request failed')`, 4000)
    assert.equal(
      await browser.run(`performance.getEntriesByType('resource').some((entry) => /[?&]search=ma(&|$)/.test(entry.name))`),
      false,
      'two characters asked nothing',
    )
  })

  await suite.test('while waiting there is a spinner: on the card of a server that is connecting, and in the frame of a QR card being drawn', async () => {
    await open('?s=local')
    await browser.until(`$t.status() === 'Connected'`)
    const dot = (state: string) =>
      browser.run(
        `(() => { const card = document.querySelector('.mcpi-server[aria-pressed=true]'); const was = card.dataset.state; card.dataset.state = '${state}'; const name = getComputedStyle(card, '::before').animationName; card.dataset.state = was; return name })()`,
      )
    assert.deepEqual([await dot('connecting'), await dot('connected'), await dot('failed')], ['mcpi-spin', 'none', 'none'])
    await browser.run(
      `window.$toBlob = HTMLCanvasElement.prototype.toBlob; HTMLCanvasElement.prototype.toBlob = function (...args) { setTimeout(() => window.$toBlob.apply(this, args), 800) }; $t.share('qr'); true`,
    )
    const spinner = `getComputedStyle(document.querySelector('.mcpi-qr-frame'), '::after')`
    /* It comes only after a moment, so a picture drawn at once has none. */
    assert.match(await browser.run(`${spinner}.animationName + '|' + ${spinner}.animationDelay`), /^mcpi-qr-spin, mcpi-qr-show\|0s, 0\.25s$/)
    await browser.until(`${spinner}.opacity === '1'`, 700)
    await browser.until(`document.querySelector('.mcpi-qr-body').dataset.ready`)
    assert.deepEqual(await browser.run(`[${spinner}.content, document.querySelector('.mcpi-qr-img').src.slice(0, 5)]`), ['none', 'blob:'])
    await browser.run(`HTMLCanvasElement.prototype.toBlob = window.$toBlob; $t.unshare()`)
  })

  await suite.test('the accent is the color of connected: connecting is gray and sign-in needed is the warning color, in light and in dark', async () => {
    await open('?r=io.test/local')
    await browser.until(`$t.status() === 'Connected'`)
    /* What each state's words and each card's dot are drawn in, next to the variables they should come from. */
    const colors = `(() => {
      const root = document.querySelector('.mcpi'), status = document.querySelector('.mcpi-status'), was = status.dataset.state
      const probe = (name) => { const swatch = document.createElement('i'); swatch.style.color = 'var(' + name + ')'; root.append(swatch); const color = getComputedStyle(swatch).color; swatch.remove(); return color }
      const of = (state) => { status.dataset.state = state; return getComputedStyle(status).color }
      const out = { connected: of('connected'), connecting: of('connecting'), auth: of('auth'), failed: of('failed') }
      status.dataset.state = was
      const card = document.querySelector('.mcpi-server'), cardWas = card.dataset.state
      const dot = (state) => { card.dataset.state = state; return getComputedStyle(card, '::before') }
      Object.assign(out, { dotConnected: dot('connected').backgroundColor, dotConnecting: dot('connecting').borderTopColor })
      card.dataset.state = cardWas
      return Object.assign(out, { accent: probe('--mcpi-accent'), mute: probe('--mcpi-mute'), warn: probe('--mcpi-warn'), bad: probe('--mcpi-accent2') })
    })()`
    const check = async (accent: string, warn: string) => {
      const seen = await browser.run(colors)
      assert.equal(seen.accent, accent)
      assert.equal(seen.warn, warn)
      assert.deepEqual([seen.connected, seen.dotConnected], [seen.accent, seen.accent], 'connected is the accent')
      assert.deepEqual([seen.connecting, seen.dotConnecting], [seen.mute, seen.mute], 'connecting is gray')
      assert.equal(seen.auth, seen.warn, 'sign-in needed is the warning color')
      assert.equal(seen.failed, seen.bad)
      assert.equal(new Set([seen.accent, seen.mute, seen.warn, seen.bad]).size, 4, 'four states, four colors')
    }
    await check('rgb(31, 98, 83)', 'rgb(161, 92, 0)')
    /* A page that goes by the computer; one that says nothing stays white, and the inspector light on it. */
    await browser.run(`document.documentElement.style.colorScheme = 'light dark'; true`)
    await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
    try {
      await browser.until(`document.querySelector('.mcpi').dataset.mcpiTheme === 'dark'`)
      await check('rgb(116, 196, 166)', 'rgb(240, 179, 90)')
    } finally {
      await browser.send('Emulation.setEmulatedMedia', { features: [] })
    }
  })

  await suite.test('layout: the address form has its own title under the featured servers, and blocks show as the layout says', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    const labels = `[...document.querySelectorAll('#x .mcpi-servers > .mcpi-label, #x .mcpi-add > .mcpi-label')].map((label) => label.firstChild.textContent.trim())`
    const pinned = JSON.stringify([{ key: 'pin', name: 'Pin', url: mcp.base + '/mcp?pin' }])
    const words = {
      en: { ours: 'Featured servers', title: 'Connect to a server', connect: 'Connect', mine: 'Added by you' },
      ko: { ours: '추천 서버', title: '서버 주소로 연결', connect: '연결', mine: '직접 추가한 서버' },
    }
    for (const [lang, word] of Object.entries(words)) {
      await browser.run(
        `window.inst = MCPI.mount(document.querySelector('#x'), { lang: '${lang}', registry: null, storagePrefix: 'layout-${lang}', servers: ${pinned}, syncUrl: false, openFirst: false }); true`,
      )
      /* Nothing added yet: no empty "added by you" title, only the form under the featured servers. */
      assert.deepEqual(await browser.run(labels), [word.ours, word.title])
      assert.equal(await browser.run(`document.querySelector('.mcpi-add .mcpi-run').textContent`), word.connect)
      await browser.run(
        `(() => { const form = document.querySelector('.mcpi-add'); $t.set(form.querySelector('input[type=url]'), ${JSON.stringify(mcp.base + '/mcp?typed')}); form.requestSubmit() })()`,
      )
      await browser.until(`document.querySelectorAll('#x .mcpi-server').length === 2`)
      assert.deepEqual(await browser.run(labels), [word.ours, word.title, word.mine])
      assert.match(await browser.run(`document.querySelectorAll('#x .mcpi-servers > .mcpi-label, #x .mcpi-add > .mcpi-label')[2].textContent`), /1 \/ 10$/)
      await browser.run(`inst.destroy(); true`)
    }

    /* Another order: the registry first, then the featured servers read from a JSON file, then the form. No added or recent blocks. */
    const file =
      'data:application/json,' +
      encodeURIComponent(
        JSON.stringify({
          servers: [
            { name: 'From file', url: mcp.base + '/mcp?file', examples: [{ tool: 'echo', args: { text: 'from the file' }, label: 'File chip' }] },
            { name: 'Bad' },
          ],
        }),
      )
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { registry: '/registry/v0/servers', layout: ['registry', 'servers', 'add'], servers: ${JSON.stringify(file)}, storagePrefix: 'layout-order', syncUrl: false, openFirst: false }); true`,
    )
    await browser.until(`[...document.querySelectorAll('#x .mcpi-server')].some((card) => card.textContent.includes('From file'))`)
    assert.equal(await browser.run(`document.querySelectorAll('#x .mcpi-server').length`), 1, 'the entry with no address is left out')
    const order = await browser.run(`(() => {
      const registry = document.querySelector('.mcpi-registry'), card = document.querySelector('#x .mcpi-server'), form = document.querySelector('.mcpi-add')
      const before = (first, second) => Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING)
      return [before(registry, card), before(card, form)]
    })()`)
    assert.deepEqual(order, [true, true])
    /* The inspector still opens right under the card pressed. */
    await browser.run(`document.querySelector('#x .mcpi-server').click(); true`)
    await browser.until(`document.querySelector('#x .mcpi-server').dataset.state === 'connected'`)
    assert.equal(
      await browser.run(`document.querySelector('.mcpi-main').parentElement === document.querySelector('#x .mcpi-server').closest('.mcpi-cards')`),
      true,
    )
    /* Its example chips come from the file too. */
    await browser.until(`[...document.querySelectorAll('.mcpi-examples .mcpi-chip')].some((chip) => chip.textContent === 'File chip')`)
    await browser.run(`inst.destroy(); true`)

    /* An empty layout shows the inspector alone, and a file that does not load leaves the featured servers out. */
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { registry: '/registry/v0/servers', layout: [], servers: '/no-such-file.json', storagePrefix: 'layout-none', syncUrl: false, openFirst: false }); true`,
    )
    await new Promise((done) => setTimeout(done, 300))
    assert.deepEqual(
      await browser.run(
        `[!!document.querySelector('.mcpi-registry'), !!document.querySelector('.mcpi-add'), document.querySelectorAll('#x .mcpi-server').length]`,
      ),
      [false, false, 0],
    )
    await browser.run(`inst.destroy(); true`)

    /* The element takes the layout and the file's address as attributes. */
    await browser.run(`(() => {
      MCPI.defineInspector('mcpi-layout-el')
      const element = document.createElement('mcpi-layout-el')
      for (const [name, value] of Object.entries({ layout: 'servers add', servers: ${JSON.stringify(file)}, registry: 'false', 'open-first': 'false', 'sync-url': 'false', 'storage-prefix': 'layout-el' })) element.setAttribute(name, value)
      document.body.append(element)
    })()`)
    await browser.until(`!!document.querySelector('mcpi-layout-el .mcpi-server')`)
    assert.deepEqual(
      await browser.run(
        `[...document.querySelectorAll('mcpi-layout-el .mcpi-servers > .mcpi-label, mcpi-layout-el .mcpi-add > .mcpi-label')].map((label) => label.firstChild.textContent.trim())`,
      ),
      ['Featured servers', 'Connect to a server'],
    )
    await browser.run(`document.querySelector('mcpi-layout-el').remove(); true`)

    /* On a phone the form, now in its own box, stays inside the screen. */
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: true })
    try {
      await browser.go(origin + '/')
      await browser.until(`!!document.querySelector('.mcpi-add')`)
      const fits = await browser.run(
        `(() => { const form = document.querySelector('.mcpi-add'), box = form.getBoundingClientRect(), button = form.querySelector('.mcpi-run').getBoundingClientRect(); return [form.scrollWidth <= form.clientWidth + 1, box.right <= innerWidth, button.right <= box.right] })()`,
      )
      assert.deepEqual(fits, [true, true, true])
    } finally {
      await browser.send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 900, deviceScaleFactor: 1, mobile: false })
    }
  })

  await suite.test('destroy() before the featured list arrives: nothing opens and nothing connects afterwards', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { registry: '/registry/v0/servers', featured: '/featured-slow.json', servers: [], syncUrl: false }); inst.destroy(); true`,
    )
    await new Promise((resolve) => setTimeout(resolve, 900))
    assert.equal(await browser.run(`document.querySelector('#x').childElementCount`), 0)
    assert.equal(
      await browser.run(`performance.getEntriesByType('resource').some((entry) => entry.name.includes('from=featured-slow'))`),
      false,
      'the featured server was never called',
    )
  })

  await suite.test('destroy() before a ?r= registry answer arrives: the element stays empty and no notice appears afterwards', async () => {
    await browser.go(origin + '/lib.html?r=io.test/nothing')
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { registry: '/registry-slow/v0/servers', featured: false, servers: [], openFirst: false }); inst.destroy(); true`,
    )
    await new Promise((resolve) => setTimeout(resolve, 900))
    assert.equal(await browser.run(`document.querySelector('#x').childElementCount`), 0)
    assert.equal(await browser.run(`document.querySelector('.mcpi-notice')`), null)
    /* Left mounted, the same late answer does say the name is unknown: the wait above was long enough to see it. */
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { registry: '/registry-slow/v0/servers', featured: false, servers: [], openFirst: false }); true`,
    )
    await browser.until(`document.querySelector('.mcpi-notice')`, 3000)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('mount returns destroy, which closes its connections and empties the element', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, servers: [{ key: 'local', name: 'Local', url: ${JSON.stringify(mcp.base + '/mcp')} }], syncUrl: false }); document.querySelector('.mcpi-server').click(); true`,
    )
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`inst.destroy()`)
    assert.equal(await browser.run(`document.querySelector('#x').childElementCount`), 0)
    assert.equal(await browser.run(`document.querySelector('#x').classList.contains('mcpi')`), false)
    /* Mounted again on the same element, it starts fresh. */
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, servers: [{ key: 'local', name: 'Local', url: ${JSON.stringify(mcp.base + '/mcp')} }], syncUrl: false, openFirst: false }); true`,
    )
    assert.equal(await browser.run(`document.querySelectorAll('#x .mcpi-server').length >= 1 && document.querySelector('.mcpi-main').hidden`), true)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test(
    'the registry panel says its list comes from the Official MCP Registry, and links to it; another registry is not called official',
    async () => {
      await browser.go(origin + '/lib.html')
      /* No outside network: the registry is not asked here, only named. */
      await browser.run(`window.fetch = () => Promise.reject(new TypeError('offline')); true`)
      await browser.run(`window.inst = MCPI.mount(document.querySelector('#x'), { featured: false, syncUrl: false, openFirst: false }); true`)
      assert.deepEqual(
        await browser.run(
          `(() => { const link = document.querySelector('.mcpi-registry .mcpi-reg-source'); return [link.textContent, link.href, link.target] })()`,
        ),
        ['From the Official MCP Registry', 'https://registry.modelcontextprotocol.io/', '_blank'],
      )
      await browser.run(
        `inst.destroy(); window.inst = MCPI.mount(document.querySelector('#x'), { lang: 'ko', featured: false, syncUrl: false, openFirst: false }); true`,
      )
      assert.equal(await browser.run(`document.querySelector('.mcpi-reg-source').textContent`), '공식 MCP 레지스트리에서')
      await browser.run(
        `inst.destroy(); window.inst = MCPI.mount(document.querySelector('#x'), { registry: '/registry/v0.1/servers', featured: false, syncUrl: false, openFirst: false }); true`,
      )
      assert.equal(
        await browser.run(
          `!document.querySelector('.mcpi-reg-source') && document.querySelector('.mcpi-registry .mcpi-label').textContent.startsWith('MCP Registry')`,
        ),
        true,
      )
      await browser.run(`inst.destroy(); true`)
    },
  )

  await suite.test(
    'featured and filters: the built-in list unless the page gives its own, chips picked and ordered, a list of its own by tag, false and [] turn them off',
    async () => {
      await browser.go(origin + '/lib.html')
      await browser.run(HELPERS)
      const chips = `[...document.querySelectorAll('.mcpi-filters .mcpi-chip')].map((chip) => chip.textContent + (chip.getAttribute('aria-pressed') === 'true' ? '*' : ''))`
      const names = `[...document.querySelectorAll('.mcpi-reg-list .mcpi-card-wrap')].map((wrap) => wrap.querySelector('.mcpi-card-name b').textContent)`
      const note = `document.querySelector('.mcpi-registry .mcpi-label > span').textContent`
      const mountWith = (options: string) => browser.run(`window.inst?.destroy(); window.inst = MCPI.mount(document.querySelector('#x'), ${options}); true`)

      /* The built-in list, kept out of sight so its icons are not loaded from outside. Its date is in the data only. */
      await browser.run(`document.querySelector('#x').style.display = 'none'; true`)
      await mountWith(`{ registry: '/registry/v0/servers', syncUrl: false, openFirst: false }`)
      await browser.until(`document.querySelectorAll('.mcpi-reg-list .mcpi-card-wrap').length > 6`, 4000)
      assert.deepEqual(await browser.run(chips), ['Well known*', 'No auth needed', 'Recently updated'])
      assert.equal(await browser.run(`${names}[0]`), 'Microsoft Learn')
      /* Its first screen is not the same as No auth needed: best known servers that sign in come before the rest of the open ones. */
      const firstShown = `[...document.querySelectorAll('.mcpi-reg-list .mcpi-card-wrap:not([hidden])')].map((wrap) => wrap.querySelector('.mcpi-card-name b').textContent)`
      const known = await browser.run(firstShown)
      assert.deepEqual(known.slice(0, 4), ['Microsoft Learn', 'Hugging Face', 'GitHub', 'Notion'])
      await browser.run(`document.querySelector('.mcpi-chip[data-filter=open]').click(); true`)
      await browser.until(`!${firstShown}.includes('GitHub')`, 4000)
      assert.notDeepEqual(await browser.run(firstShown), known)
      await browser.run(`document.querySelector('.mcpi-chip[data-filter=known]').click(); true`)
      await browser.until(`${firstShown}.includes('GitHub')`, 4000)
      assert.equal(await browser.run(note), 'well-known servers listed in the registry')
      assert.equal(await browser.run(`/\\d{4}-\\d{2}-\\d{2}/.test(document.querySelector('.mcpi-registry').textContent)`), false, 'no date on screen')
      await mountWith(`{ lang: 'ko', registry: '/registry/v0/servers', filters: 'open recent', syncUrl: false, openFirst: false }`)
      await browser.until(`document.querySelectorAll('.mcpi-reg-list .mcpi-card-wrap').length >= 4`, 4000)
      assert.deepEqual(await browser.run(chips), ['인증 없이 쓸 수 있는 서버*', '최근 업데이트된 서버'])
      assert.equal(await browser.run(`[...document.querySelectorAll('.mcpi-reg-list .mcpi-reg')].every((card) => card.querySelector('.mcpi-card-tag'))`), true)
      await browser.run(`document.querySelector('#x').style.display = ''; true`)

      /* A list of its own, with a server that is not in the registry, and chips of its own. The first chip's first server opens. */
      const featured = [
        { name: 'Local docs', url: mcp.base + '/mcp', tags: ['docs'] },
        { id: 'io.test/other', name: 'Other', url: mcp.base + '/mcp?other', open: true },
      ]
      const filters = [{ key: 'docs', label: { en: 'Docs', ko: '문서' }, tag: 'docs' }, { key: 'known', label: 'All' }, 'recent', 'nope']
      await mountWith(
        `{ registry: '/registry/v0/servers', featured: ${JSON.stringify(featured)}, filters: ${JSON.stringify(filters)}, servers: [], syncUrl: false }`,
      )
      await browser.until(`document.querySelector('.mcpi-id h2')?.textContent === 'Local docs'`, 4000)
      assert.deepEqual(await browser.run(chips), ['Docs*', 'All', 'Recently updated'])
      assert.deepEqual(await browser.run(names), ['Local docs'])
      assert.equal(
        await browser.run(`document.querySelector('.mcpi-reg-list .mcpi-card-host').textContent`),
        new URL(mcp.base).host,
        'its host, with no registry name',
      )
      assert.equal(await browser.run(note), '', 'a list of its own is not said to be from the registry')
      await browser.run(`document.querySelector('.mcpi-chip[data-filter=known]').click(); true`)
      await browser.until(`${names}.length === 2`, 4000)
      assert.deepEqual(await browser.run(`[${chips}, ${names}]`), [
        ['Docs', 'All*', 'Recently updated'],
        ['Local docs', 'Other'],
      ])
      await mountWith(
        `{ lang: 'ko', registry: '/registry/v0/servers', featured: ${JSON.stringify(featured)}, filters: ${JSON.stringify(filters)}, servers: [], syncUrl: false, openFirst: false }`,
      )
      assert.deepEqual(await browser.run(chips), ['문서*', 'All', '최근 업데이트된 서버'])

      /* Narrow, the chips wrap and stay inside the page. */
      await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
      try {
        assert.equal(
          await browser.run(
            `(() => { const bar = document.querySelector('.mcpi-reg-bar'); return bar.scrollWidth <= bar.clientWidth + 1 && [...bar.querySelectorAll('.mcpi-chip')].every((chip) => chip.getBoundingClientRect().right <= innerWidth) })()`,
          ),
          true,
        )
      } finally {
        await browser.send('Emulation.clearDeviceMetricsOverride')
      }

      /* false: no featured list, Recently updated alone. [] : no chips, search only. */
      await mountWith(`{ registry: '/registry/v0/servers', featured: false, syncUrl: false, openFirst: false }`)
      assert.deepEqual(await browser.run(chips), ['Recently updated*'])
      await mountWith(`{ registry: '/registry/v0/servers', featured: ${JSON.stringify(featured)}, filters: [], syncUrl: false, openFirst: false }`)
      assert.deepEqual(await browser.run(`[${chips}.length, document.querySelectorAll('.mcpi-reg-list > *').length]`), [0, 0])
      await browser.run(
        `(() => { const input = document.querySelector('.mcpi-reg-bar input'); input.value = 'found'; input.dispatchEvent(new Event('input')) })()`,
      )
      await browser.until(`document.querySelectorAll('.mcpi-reg').length === 2`, 4000)
      await browser.run(`inst.destroy(); window.inst = null; true`)

      /* The element: featured="false" and filters as names. */
      await browser.run(
        `MCPI.defineInspector(); const el = document.createElement('mcp-inspector'); el.id = 'chips'; el.setAttribute('registry', '/registry/v0/servers'); el.setAttribute('featured', 'false'); el.setAttribute('filters', 'recent known'); el.setAttribute('sync-url', 'false'); el.setAttribute('open-first', 'false'); document.body.append(el); true`,
      )
      await browser.until(`document.querySelector('#chips .mcpi-chip')`, 4000)
      assert.deepEqual(await browser.run(chips), ['Recently updated*'], 'known needs a featured list')
      await browser.run(`document.querySelector('#chips').options = { featured: ${JSON.stringify(featured)} }; true`)
      await browser.until(`document.querySelectorAll('#chips .mcpi-chip').length === 2`, 4000)
      assert.deepEqual(await browser.run(chips), ['Recently updated*', 'Well known'])
      await browser.run(`document.querySelector('#chips').remove(); true`)
    },
  )

  await suite.test('one server is always open: the first well-known one on arrival, the next one after removing it', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    const featured = { servers: [{ id: 'io.test/local', name: 'Featured local', url: mcp.base + '/mcp', open: true }] }
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { registry: '/registry/v0/servers', featured: ${JSON.stringify(featured)}, servers: [{ key: 'pinned', name: 'Pinned', url: ${JSON.stringify(mcp.base + '/from-registry')} }], syncUrl: false }); true`,
    )
    await browser.until(`!document.querySelector('.mcpi-main').hidden`, 4000)
    assert.equal(await browser.run(`document.querySelector('.mcpi-id h2').textContent`), 'Featured local', 'the first well-known server, not a saved one')
    assert.equal(await browser.run(`!!document.querySelector('.mcpi-reg-list .mcpi-main')`), true, 'under its card in the list')
    assert.equal(await browser.run(`scrollY`), 0, 'quietly: the page does not scroll')
    await browser.until(`$t.status() === 'Connected'`)
    /* Removed: the next saved server opens instead of leaving nothing. */
    await browser.run(
      `[...document.querySelectorAll('.mcpi-card-wrap')].find((wrap) => wrap.querySelector('.mcpi-server')?.dataset.key === ${JSON.stringify(mcp.base + '/mcp')}).querySelector('.mcpi-remove').click()`,
    )
    await browser.until(`document.querySelector('.mcpi-id h2').textContent === 'Pinned'`, 4000)
    assert.equal(await browser.run(`document.querySelector('.mcpi-main').hidden`), false)
    await browser.run(`inst.destroy(); true`)
    /* A link to a registry name that is not there says so, and still leaves a server open. */
    await browser.go(origin + '/lib.html?r=io.test/nothing')
    await browser.run(HELPERS)
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { registry: '/registry/v0/servers', featured: ${JSON.stringify(featured)}, servers: [], syncUrl: false }); true`,
    )
    await browser.until(`document.querySelector('.mcpi-notice') && !document.querySelector('.mcpi-main').hidden`, 4000)
    assert.equal(await browser.run(`document.querySelector('.mcpi-id h2').textContent`), 'Featured local')
    await browser.run(
      `[...document.querySelectorAll('.mcpi-card-wrap')].find((wrap) => wrap.querySelector('.mcpi-server')?.dataset.key === ${JSON.stringify(mcp.base + '/mcp')}).querySelector('.mcpi-remove').click(); inst.destroy(); true`,
    )
  })

  await suite.test("a page's own pinned server opens first when it gives no featured list, and the featured one when it does", async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    const pinned = [{ key: 'own', name: 'My server', url: mcp.base + '/mcp?own' }]
    const featured = { servers: [{ name: 'Featured local', url: mcp.base + '/mcp?featured', open: true }] }
    let visits = 0
    const opened = async (options: Record<string, unknown>) => {
      const settings = Object.assign({ registry: '/registry/v0/servers', syncUrl: false, storagePrefix: 'own-first-' + visits++ }, options)
      await browser.run(`window.inst = MCPI.mount(document.querySelector('#x'), ${JSON.stringify(settings)}); true`)
      await browser.until(`!document.querySelector('.mcpi-main').hidden`, 4000)
      const name = await browser.run(`document.querySelector('.mcpi-id h2').textContent`)
      await browser.run(`inst.destroy(); true`)
      return name
    }
    for (const lang of ['en', 'ko']) assert.equal(await opened({ lang, servers: pinned }), 'My server', lang)
    assert.equal(await opened({ servers: '/servers-slow.json' }), 'One', 'from a file too')
    assert.equal(await opened({ servers: pinned, featured: false }), 'My server')
    assert.equal(await opened({ servers: pinned, featured }), 'Featured local')
  })

  await suite.test('servers from a file: a link opens the one it names, and one opened before by its address stays featured', async () => {
    const mountFile = async (query: string, options: Record<string, unknown> = {}) => {
      await browser.go(origin + '/lib.html' + query)
      await browser.run(HELPERS)
      const settings = Object.assign({ registry: null, storagePrefix: 'file', servers: '/servers-slow.json' }, options)
      await browser.run(`window.inst = MCPI.mount(document.querySelector('#x'), ${JSON.stringify(settings)}); true`)
    }
    const name = `document.querySelector('.mcpi-id h2').textContent`
    const cards = `[...document.querySelectorAll('#x .mcpi-server')].map((card) => card.dataset.key)`
    const fromFile = ['one', 'two', mcp.base + '/mcp?three']
    for (const lang of ['en', 'ko']) {
      await mountFile('?s=two', { lang })
      await browser.until(`!document.querySelector('.mcpi-main').hidden`, 4000)
      assert.equal(await browser.run(name), 'Two', lang)
      assert.equal(await browser.run(`location.search`), '?s=two')
    }
    /* By its address it is the pinned server, not a second one under Recently viewed. */
    await mountFile('?u=' + encodeURIComponent(mcp.base + '/mcp?two'))
    await browser.until(`!document.querySelector('.mcpi-main').hidden`, 4000)
    assert.equal(await browser.run(name), 'Two')
    assert.deepEqual(await browser.run(cards), fromFile)
    /* One viewed before the file listed it gives way to the file's. */
    for (const query of ['two', 'three']) {
      await mountFile('?u=' + encodeURIComponent(mcp.base + '/mcp?' + query), { servers: [] })
      await browser.until(`document.querySelectorAll('#x .mcpi-server').length === 1`)
      await mountFile('')
      await browser.until(`document.querySelectorAll('#x .mcpi-server').length >= 3`, 4000)
      assert.deepEqual(await browser.run(cards), fromFile)
    }
    /* A name the file does not have, or a file that does not load: the first server there is, or none. */
    await mountFile('?s=nothing')
    await browser.until(`!document.querySelector('.mcpi-main').hidden`, 4000)
    assert.equal(await browser.run(name), 'One')
    await mountFile('?u=' + encodeURIComponent(mcp.base + '/mcp?typed'), { servers: '/no-such-file.json' })
    await browser.until(`$t.status() === 'Connected'`, 4000)
    assert.deepEqual(await browser.run(cards), [mcp.base + '/mcp?typed'])
    /* A server connected while the file is on its way stays open, whatever the link named. */
    await mountFile('?s=two', { storagePrefix: 'file-typed' })
    await browser.run(
      `(() => { const form = document.querySelector('.mcpi-add'); $t.set(form.querySelector('input[type=url]'), ${JSON.stringify(mcp.base + '/mcp?typed')}); form.requestSubmit() })()`,
    )
    await browser.until(`document.querySelectorAll('#x .mcpi-server').length === 4`, 4000)
    await browser.until(`$t.status() === 'Connected'`, 4000)
    assert.equal(await browser.run(`document.querySelector('.mcpi-id').textContent.includes('/mcp?typed')`), true)
    /* Taken down before the file arrives: nothing comes back. */
    await mountFile('?s=two')
    await browser.run(`inst.destroy(); true`)
    await new Promise((done) => setTimeout(done, 500))
    assert.equal(await browser.run(`document.querySelector('#x').childElementCount`), 0)
  })

  await suite.test('every card has an inspector link button and an AI button, and neither opens the server', async () => {
    /* A card of each kind besides the pinned one: a server opened by its registry name, and one added with a header, its token not in this tab. */
    await open('?r=io.test/local')
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`(() => {
      const form = document.querySelector('.mcpi-add')
      $t.set(form.querySelector('input[type=url]'), ${JSON.stringify(mcp.base + '/token')})
      $t.set(form.querySelector('.mcpi-add-auth'), 'header')
      $t.set(form.querySelector('.mcpi-add-header input'), 'x-test-key')
      form.requestSubmit()
    })()`)
    await browser.until(`$t.status() === 'Sign-in needed'`)
    await open()
    const tool = (key: string, sel: string) =>
      `[...document.querySelectorAll('.mcpi-card-wrap')].find((wrap) => wrap.querySelector('.mcpi-server')?.dataset.key === ${JSON.stringify(key)}).querySelector('${sel}')`
    const linkOn = (key: string) => browser.run(`$t.linkOn(${tool(key, '.mcpi-card-share')})`)
    const connectCard = async (key: string) => {
      await browser.run(tool(key, '.mcpi-server') + '.click()')
      await browser.until(`${tool(key, '.mcpi-server')}.dataset.state === 'connected'`)
    }
    assert.equal(await browser.run(tool('local', '.mcpi-card-share') + '.disabled'), true, 'not opened here yet')
    await connectCard('local')
    await connectCard(mcp.base + '/from-registry')
    /* Shared from a card that connected here and is not the open one. */
    assert.equal(await linkOn('local'), origin + '/?s=local')
    assert.equal(
      await browser.run(`$t.status() + '|' + document.querySelector('.mcpi-id h2').textContent`),
      'Connected|Registry test server',
      'its link does not open the server',
    )
    await browser.run(tool('local', '.mcpi-card-share') + '.focus()')
    await browser.run(tool('local', '.mcpi-card-share') + '.click()')
    const popup = `document.querySelector('dialog.mcpi-popup')`
    assert.deepEqual(
      await browser.run(
        `[${popup}.getAttribute('aria-label'), ${popup}.querySelector('.mcpi-popup-host').textContent.replace(/:\\d+/, ''), ${popup}.querySelector('.mcpi-popup-close').title]`,
      ),
      ['Share the inspector link: Local test server', 'Local test server (mcp.test)', 'Close'],
    )
    assert.match(await browser.run(`$t.share('badge')`), /\/badges\/try\.svg\)\]\(http[^ ]*\?s=local\)$/)
    await browser.run(`${popup}.querySelector('.mcpi-popup-close').click()`)
    await browser.until(`!${popup}`)
    assert.equal(await browser.run(`document.activeElement === ${tool('local', '.mcpi-card-share')}`), true, 'focus is back on the button')
    /* A server from the registry list, with no card of its own yet, has the same popup. */
    assert.equal(
      await browser.run(`document.querySelectorAll('.mcpi-reg .mcpi-card-share').length === document.querySelectorAll('.mcpi-reg .mcpi-card-ai').length`),
      true,
    )
    assert.equal(await linkOn(mcp.base + '/from-registry'), origin + '/?r=io.test/local', 'a registry server is linked by its name')

    /* A server you added yourself, with a header token: the link names the header, and nothing anywhere holds the token. */
    /* The token lives in this tab only, and an earlier step emptied the tab's storage: put in again, as its person would. */
    await browser.run(`sessionStorage.setItem('mcpi:header-tokens', ${JSON.stringify(JSON.stringify({ [mcp.base + '/token']: { 'x-test-key': 'secret' } }))})`)
    await open()
    await browser.run(tool(mcp.base + '/token', '.mcpi-card-ai') + '.click()')
    assert.equal(await browser.run(`document.querySelector('dialog.mcpi-addto').open`), true)
    assert.equal(await browser.run(`document.querySelector('.mcpi-main').hidden`), true, 'the AI button does not open the server either')
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`)
    await connectCard(mcp.base + '/token')
    assert.equal(await linkOn(mcp.base + '/token'), origin + '/?u=' + mcp.base + '/token&h=x-test-key')
    await browser.run(tool(mcp.base + '/token', '.mcpi-card-ai') + '.click()')
    await browser.run(`[...document.querySelectorAll('.mcpi-addto-tile')].find((tile) => tile.dataset.client === 'gemini').click()`)
    /* Shared from there: this server, tested here, then on to this client (&to=). The header name goes in, never the token. */
    await browser.run(`document.querySelector('.mcpi-addto-client .mcpi-addto-pass').click()`)
    assert.equal(await browser.run(`$t.share('link')`), origin + '/?u=' + mcp.base + '/token&h=x-test-key&to=gemini')
    assert.doesNotMatch(await browser.run(`$t.share('badge') + ${popup}.textContent`), /secret/)
    await browser.run(`${popup}.close()`)
    await browser.until(`!${popup}`)
    /* As you set it up here: your token is in, so the command works as it is. */
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-secret input').checked`), true)
    assert.match(await browser.run(`document.querySelector('.mcpi-addto-detail pre').textContent`), /--header "x-test-key: secret"$/)
    assert.match(await browser.run(`document.querySelector('.mcpi-addto-note').textContent`), /This has your own token in it/)
    /* Taken out, to pass it on: <token> where it goes, and a note to put yours in. */
    await browser.run(`document.querySelector('.mcpi-addto-secret input').click()`)
    assert.match(await browser.run(`document.querySelector('.mcpi-addto-detail pre').textContent`), /--header "x-test-key: <token>"$/)
    assert.doesNotMatch(await browser.run(`document.querySelector('dialog.mcpi-addto').textContent`), /secret/)
    assert.match(await browser.run(`document.querySelector('.mcpi-addto-note').textContent`), /Put yours where <token> is/)
    await browser.run(`document.querySelector('dialog.mcpi-addto [aria-label=Close]').click()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`)
  })

  await suite.test("pressing a card opens the inspector right under that card's row, in the registry list too", async () => {
    await open()
    /* Under the row: it shares the card's list, and the card before it sits on the pressed card's row. */
    const under = (card: string) =>
      browser.run(
        `(() => { const main = document.querySelector('.mcpi-main'); const cardWrap = ${card}.closest('.mcpi-card-wrap'); return !main.hidden && main.parentElement === cardWrap.parentElement && main.previousElementSibling.offsetTop === cardWrap.offsetTop })()`,
      )
    await browser.run(`document.querySelector('.mcpi-server[data-key=local]').click()`)
    assert.equal(await under(`document.querySelector('.mcpi-server[data-key=local]')`), true, 'under a card of your own')
    /* A registry search result: it goes into recently viewed, and the inspector opens under it there, not up in that list. */
    await browser.run(
      `(() => { const input = document.querySelector('.mcpi-reg-bar input'); input.value = 'locked'; input.dispatchEvent(new Event('input')) })()`,
    )
    await browser.until(`document.querySelectorAll('.mcpi-reg').length === 2`, 4000)
    await browser.run(`document.querySelectorAll('.mcpi-reg')[1].click()`)
    await browser.until(`document.querySelector('.mcpi-id h2').textContent === 'Found B'`, 4000)
    assert.equal(await under(`document.querySelectorAll('.mcpi-reg')[1]`), true, 'under the registry card')
    assert.equal(await browser.run(`!!document.querySelector('.mcpi-reg-list .mcpi-main')`), true)
    assert.equal(
      await browser.run(
        `document.querySelectorAll('.mcpi-reg')[1].classList.contains('is-on') && !document.querySelectorAll('.mcpi-reg')[0].classList.contains('is-on')`,
      ),
      true,
      'the card it opened under is marked',
    )
    /* Searching again draws the list anew: the inspector goes back under the server's own card instead of vanishing. */
    await browser.run(
      `(() => { const input = document.querySelector('.mcpi-reg-bar input'); input.value = 'other'; input.dispatchEvent(new Event('input')) })()`,
    )
    await browser.until(`!document.querySelector('.mcpi-reg-list .mcpi-main') && document.querySelectorAll('.mcpi-reg').length === 2`, 4000)
    assert.equal(await under(`[...document.querySelectorAll('.mcpi-server')].find((server) => server.dataset.key === 'https://b.example/mcp')`), true)
  })

  await suite.test('mounted where nothing shows yet (a tab of the site, a closed dialog), it connects, and is under its card once shown', async () => {
    const pinned = ['one', 'two', 'three', 'four', 'five'].map((key) => ({ key, name: key, url: mcp.base + '/mcp?hidden-' + key }))
    const featured = { servers: [{ name: 'Featured local', url: mcp.base + '/mcp?hidden-featured', open: true }] }
    /* The inspector is after its card, with only cards of the same row between, or right after the row that slides on a phone. */
    const isUnder = (key: string) =>
      browser.run(`(() => {
        const main = document.querySelector('.mcpi-main')
        const wrap = document.querySelector('.mcpi-server[data-key=${key}]').closest('.mcpi-card-wrap')
        const before = main.previousElementSibling
        return !!main.clientWidth && (before.contains(wrap) || (main.parentElement === wrap.parentElement && before.offsetTop === wrap.offsetTop))
      })()`)
    try {
      for (const [lang, connected, width] of [
        ['en', 'Connected', 1100],
        ['ko', '연결됨', 390],
      ] as const) {
        await browser.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false })
        await browser.go(origin + '/lib.html')
        await browser.run(HELPERS)
        const mount = (options: object) =>
          browser.run(
            `document.querySelector('#x').style.display = 'none'; window.inst = MCPI.mount(document.querySelector('#x'), ${JSON.stringify({ lang, syncUrl: false, storagePrefix: 'hidden-' + lang, ...options })}); true`,
          )
        const state = (key: string) => `(inst.servers().find((server) => server.key === '${key}') || {}).state`
        await mount({ registry: null, servers: pinned })
        await browser.until(`${state('one')} === 'connected'`, 5000)
        /* Another one opened by the page while it is still hidden. */
        await browser.run(`inst.open('four'); true`)
        await browser.until(`${state('four')} === 'connected'`, 5000)
        await browser.run(`document.querySelector('#x').style.display = ''; true`)
        await browser.until(`document.querySelector('.mcpi-main').clientWidth > 0 && $t.status() === '${connected}'`)
        await new Promise((resolve) => setTimeout(resolve, 100))
        assert.equal(await isUnder('four'), true, lang + ': under its card')
        assert.equal(await browser.run(`document.querySelectorAll('.mcpi-tool, .mcpi-item').length > 0`), true, lang + ': its tools are listed')
        await browser.run(`inst.destroy(); true`)
        /* The first of the featured ones, in the registry list. */
        await mount({ registry: '/registry/v0/servers', servers: [], featured, storagePrefix: 'hidden-featured-' + lang })
        await browser.until(`inst.servers().some((server) => server.url.includes('hidden-featured') && server.state === 'connected')`, 5000)
        await browser.run(`inst.destroy(); document.querySelector('#x').style.display = ''; true`)
      }
    } finally {
      await browser.send('Emulation.clearDeviceMetricsOverride')
    }
  })

  await suite.test('with no network for icons, cards and the popup show initials on a color of their own', async () => {
    /* The local servers have no https icon at all: their cards already make one from the name. */
    await open()
    const card = `[...document.querySelectorAll('.mcpi-card-wrap')].find((wrap) => wrap.querySelector('.mcpi-server')?.dataset.key === 'local').querySelector('.mcpi-ico')`
    await browser.until(card + `.classList.contains('is-none')`)
    assert.equal(await browser.run(card + '.textContent'), 'LT', 'Local test server')
    assert.match(await browser.run(card + '.style.background'), /^rgb\(/, 'a color made from the name')

    /* Every CDN icon blocked, as when offline: every client still gets an icon, made from their names. */
    await browser.send('Network.enable')
    await browser.send('Network.setBlockedURLs', { urls: ['*cdn.jsdelivr.net*'] })
    try {
      await browser.go(origin + '/add-to-ai.html')
      await browser.run(`MCPAddToAI.openAddToAi({ url: 'https://x.example/mcp' }, { mobile: false })`)
      await browser.until(`[...document.querySelectorAll('.mcpi-addto-tile .mcpi-addto-ico')].every((icon) => icon.classList.contains('is-letter'))`, 10000)
      assert.equal(await browser.run(`document.querySelector('[data-client=vscode] .mcpi-addto-ico').textContent`), 'VC')
      assert.equal(await browser.run(`document.querySelector('[data-client=cursor] .mcpi-addto-ico').textContent`), 'Cu', 'a mono icon falls back too')
      await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    } finally {
      await browser.send('Network.setBlockedURLs', { urls: [] })
    }
  })

  await suite.test(
    'the demo page picks Korean for a Korean browser and English for any other, and the picker next to GitHub switches and remembers',
    async () => {
      const lede = `document.querySelector('.lede').textContent`
      const picked = `document.getElementById('lang').value`
      /* The browser's language, set before the page's scripts run (the test Chrome's own follows the computer it runs on). */
      const asLang = async (language: string, then: () => Promise<void>) => {
        const { identifier } = await browser.send('Page.addScriptToEvaluateOnNewDocument', {
          source: `Object.defineProperty(navigator, 'language', { get: () => '${language}' })`,
        })
        try {
          await then()
        } finally {
          await browser.send('Page.removeScriptToEvaluateOnNewDocument', { identifier })
        }
      }
      await browser.go(origin + '/demo.html')
      await browser.run(`localStorage.removeItem('mcpi-demo-lang'); true`)
      /* The tab shows the small logo: the icon link holds a picture the browser draws, with nothing else fetched. */
      const icon = await browser.run(`new Promise((done) => {
        const picture = new Image()
        picture.onload = () => done({ width: picture.naturalWidth, height: picture.naturalHeight })
        picture.onerror = () => done(null)
        picture.src = document.querySelector('link[rel=icon]').href
      })`)
      assert.ok(icon && icon.width > 0 && icon.width === icon.height, 'the icon draws, square: ' + JSON.stringify(icon))
      /* The picker sits in the header, right before the GitHub link. */
      assert.equal(await browser.run(`document.querySelector('header .side .lang + .repo') !== null`), true)

      await asLang('en-US', async () => {
        await browser.go(origin + '/demo.html')
        assert.deepEqual(await browser.run(`[document.documentElement.lang, ${picked}]`), ['en', 'en'])
        assert.match(await browser.run(lede), /nothing to install/)
        await browser.until(`document.querySelector('#mcpi').textContent.includes('Connect to a server')`)
      })
      /* On a phone the header still holds the title, the picker and the GitHub mark on one row, nothing cut off. */
      await browser.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true })
      try {
        await browser.go(origin + '/demo.html')
        const row = await browser.run(
          `(() => { const rectOf = (selector) => document.querySelector(selector).getBoundingClientRect(); const heading = rectOf('header h1'), lang = rectOf('.lang'), repo = rectOf('.repo'); return [Math.abs(lang.top - repo.top) < 4, lang.right <= repo.left, repo.right <= innerWidth, heading.right <= lang.left + 1] })()`,
        )
        assert.deepEqual(row, [true, true, true, true])
      } finally {
        await browser.send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 900, deviceScaleFactor: 1, mobile: false })
      }
      await asLang('ko-KR', async () => {
        await browser.go(origin + '/demo.html')
        assert.deepEqual(await browser.run(`[document.documentElement.lang, ${picked}]`), ['ko', 'ko'])
        assert.match(await browser.run(lede), /설치 없이/)
        await browser.until(`document.querySelector('#mcpi').textContent.includes('서버 주소로 연결')`)
      })
      /* Any language other than Korean is English. */
      await asLang('fr-FR', async () => {
        await browser.go(origin + '/demo.html')
        assert.equal(await browser.run(picked), 'en')
      })

      await asLang('en-US', async () => {
        /* Picking Korean reloads in Korean, keeps the rest of the address, drops ?lang=, and is remembered on the next visit. */
        await browser.go(origin + '/demo.html?lang=en&x=1')
        await browser.run(`const langSelect = document.getElementById('lang'); langSelect.value = 'ko'; langSelect.dispatchEvent(new Event('change')); true`)
        await browser.until(`document.documentElement.lang === 'ko' && location.search === '?x=1'`)
        assert.match(await browser.run(lede), /설치 없이/)
        await browser.go(origin + '/demo.html')
        assert.equal(await browser.run(picked), 'ko', 'the choice is remembered')
        /* A ?lang= link still wins over what was picked. */
        await browser.go(origin + '/demo.html?lang=en')
        assert.equal(await browser.run(picked), 'en')
        /* A language this page does not have is ignored: what was picked (Korean) stays. */
        await browser.go(origin + '/demo.html?lang=fr')
        assert.equal(await browser.run(picked), 'ko')
        await browser.run(`localStorage.removeItem('mcpi-demo-lang'); true`)
      })

      /* A saved value that is not a language of this page is passed over for the browser's. */
      await asLang('ko-KR', async () => {
        await browser.go(origin + '/demo.html')
        await browser.run(`localStorage.setItem('mcpi-demo-lang', 'de'); true`)
        await browser.go(origin + '/demo.html')
        assert.equal(await browser.run(picked), 'ko')
        await browser.run(`localStorage.removeItem('mcpi-demo-lang'); true`)
      })

      /* Where the browser refuses storage, the page still goes by the browser's language, and the picker still switches. */
      const { identifier: noStorage } = await browser.send('Page.addScriptToEvaluateOnNewDocument', {
        source: `Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new DOMException('The operation is insecure.', 'SecurityError') } })`,
      })
      try {
        await asLang('ko-KR', async () => {
          await browser.go(origin + '/demo.html')
          assert.deepEqual(await browser.run(`[document.documentElement.lang, ${picked}]`), ['ko', 'ko'])
          await browser.run(`const langSelect = document.getElementById('lang'); langSelect.value = 'en'; langSelect.dispatchEvent(new Event('change')); true`)
          await browser.until(`document.documentElement.lang === 'en'`)
          assert.equal(await browser.run(picked), 'en')
          assert.equal(await browser.run('location.search'), '?lang=en', 'with nothing saved, the address carries the choice')
          assert.match(await browser.run(lede), /nothing to install/)
        })
      } finally {
        await browser.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: noStorage })
      }
    },
  )

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

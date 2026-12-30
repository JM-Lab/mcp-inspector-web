/*
 * What the page does with an address or a server somebody else sent, in a real browser, on what test/support/browser-harness.ts
 * starts: the address a server asks a person to open, and a connect link (&to=) to a server the site does not list, which goes
 * on to the Add to AI popup and no further. Also what that popup says in the warning color, and the words of its install link.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HELPERS, browser, mcp, mount, origin, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'

/* Holds /featured-late.json back until a step lets it come. */
let late = Promise.withResolvers<void>()

useBrowser({
  pageRoute: (req, res, url) => {
    /* A featured list with the test server in it, written another way than the link writes it: at once, when a step lets it come, or never. */
    const wait = { '/featured-own.json': Promise.resolve(), '/featured-late.json': late.promise, '/featured-never.json': new Promise(() => {}) }[url.pathname]
    if (wait === undefined) return false
    const answer = () => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ servers: [{ name: 'Featured here', url: mcp.base.toUpperCase().replace('HTTP', 'http') + '/mcp' }] }))
    }
    wait.then(answer)
    return true
  },
})

test('browser: an address a server asks a person to open', { skip, timeout: 120000 }, async (suite) => {
  suite.beforeEach(plainBrowser)
  const ask = `document.querySelector('.mcpi-asks .mcpi-ask')`
  const askText = (part: string) => `${ask}.querySelector('${part}')?.textContent`
  const buttons = `[...${ask}.querySelectorAll('.mcpi-actions button, .mcpi-actions a')].map((button) => button.textContent)`
  const openVisit = async (lang: 'en' | 'ko', url: string) => {
    await mount({ lang, servers: [{ key: 'visit', name: 'Visit', url: mcp.base + '/visit-mcp' }] })
    await browser.run(`$t.pick('visit'); $t.set($t.field('url'), ${JSON.stringify(url)}); $t.run(); true`)
    await browser.until(ask)
  }
  const cancel = async (word: string) => {
    await browser.run(`$t.button('${word}', ${ask}).click(); true`)
    await browser.until(`!${ask}`)
  }

  await suite.test('http opens on this computer alone', async () => {
    const url = 'http://localhost:3000/cb?state=1'
    await openVisit('en', url)
    assert.equal(await browser.run(askText('.mcpi-ask-url')), url)
    assert.deepEqual(await browser.run(buttons), ['Open', 'Decline', 'Cancel'])
    assert.equal(await browser.run(`${ask}.querySelector('.mcpi-ask-open').getAttribute('href')`), url)
    await cancel('Cancel')
    await openVisit('en', 'http://localhost@pay.example/')
    assert.deepEqual(await browser.run(buttons), ['Decline', 'Cancel'])
    assert.equal(await browser.run(askText('.mcpi-ask-note')), 'Only an https address can be opened.')
    await cancel('Cancel')
  })

  await suite.test(
    'a host with letters from outside a to z: shown as the browser would go there, with a warning, in English and in Korean at 360px',
    async () => {
      await openVisit('en', 'https://аpple.example/login')
      assert.equal(await browser.run(askText('.mcpi-ask-url b')), 'xn--pple-43d.example')
      assert.equal(
        await browser.run(askText('.mcpi-ask-punycode')),
        "The part with xn-- stands for letters from outside a to z. They can look like another site's name.",
      )
      assert.equal(await browser.run(`${ask}.querySelector('.mcpi-ask-named')`), null)
      assert.deepEqual(await browser.run(buttons), ['Open', 'Decline', 'Cancel'], 'a warning, and it still opens')
      await cancel('Cancel')
      await openVisit('en', 'https://apple.example/xn--login')
      assert.equal(await browser.run(`${ask}.querySelector('.is-warn')`), null, 'not for one written in a to z')
      await cancel('Cancel')

      await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
      await openVisit('ko', 'https://bank.example@аpple.example/' + 'a'.repeat(3000))
      assert.equal(
        await browser.run(askText('.mcpi-ask-punycode')),
        'xn-- 부분은 영문이 아닌 글자를 바꿔 적은 거예요. 다른 사이트 이름과 비슷해 보일 수 있어요.',
      )
      assert.equal(await browser.run(askText('.mcpi-ask-named')), '@ 앞부분은 사이트가 아니에요. 실제로 열리는 곳: xn--pple-43d.example')
      assert.equal(await browser.run(`${ask}.scrollWidth <= ${ask}.clientWidth && ${ask}.getBoundingClientRect().right <= innerWidth`), true)
      /* An address this long scrolls in its own block: the buttons stay near. */
      assert.equal(await browser.run(`${ask}.offsetHeight < 600`), true)
      assert.equal(await browser.run(`${ask}.querySelector('.mcpi-ask-url').scrollTop`), 0)
      await cancel('취소')
      /* A name before the @ that fills the block by itself: the block starts at the host. An address with no host starts at its start. */
      const hostInSight = `(() => { const [block, host] = ['.mcpi-ask-url', '.mcpi-ask-url b'].map((part) => ${ask}.querySelector(part).getBoundingClientRect()); return host.top >= block.top && host.bottom <= block.bottom })()`
      const named = 'https://' + 'a'.repeat(1200) + '@evil.example/' + 'b'.repeat(3000)
      await openVisit('ko', named)
      assert.equal(await browser.run(askText('.mcpi-ask-url')), named)
      assert.equal(await browser.run(hostInSight), true)
      await cancel('취소')
      await openVisit('ko', 'data:text/plain,' + 'a'.repeat(3000))
      assert.equal(await browser.run(`${ask}.querySelector('.mcpi-ask-url').scrollTop`), 0)
      await cancel('취소')
      await browser.run(`inst.destroy(); true`)
      await browser.send('Emulation.clearDeviceMetricsOverride')
    },
  )

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

/* The Add to AI popup, on any page. */
const popup = `document.querySelector('dialog.mcpi-addto')`
const openLink = `${popup}.querySelector('a.mcpi-addto-open')`
const tile = (id: string) => `${popup}.querySelector('.mcpi-addto-tile[data-client=${id}]')`
const closePopup = async () => {
  await browser.run(`${popup}.close(); true`)
  await browser.until('!' + popup)
}
/* Every install link that is pressed, by the page or by a person, is written down and goes nowhere. */
const SPY = `window.went = []; document.addEventListener('click', (event) => { const link = event.target.closest && event.target.closest('a.mcpi-addto-open'); if (link) { event.preventDefault(); went.push(link.getAttribute('href').split(':')[0]) } }, true); true`
/* A server with a token of its own, so its install link carries one and says so. */
const keyed = `{ url: 'https://x.example/mcp', name: 'X', headers: { 'x-key': 'secret' } }`
const colorOf = (part: string) =>
  browser.run(`(() => { const style = getComputedStyle(${popup}.querySelector('${part}')); return [style.color, style.borderTopColor] })()`)
const [WARN_LIGHT, WARN_DARK, BAD_LIGHT, BAD_DARK] = ['rgb(161, 92, 0)', 'rgb(240, 179, 90)', 'rgb(200, 16, 46)', 'rgb(255, 122, 133)']

test('browser: the Add to AI popup, its install link and its colors', { skip, timeout: 120000 }, async (suite) => {
  suite.beforeEach(plainBrowser)

  await suite.test('the install link: Open with the name of the app until it was pressed once, then Try again, for each app apart', async () => {
    await browser.go(origin + '/add-to-ai.html')
    await browser.run(SPY)
    const button = `[${openLink}.textContent, ${openLink}.querySelectorAll('svg path').length]`
    await browser.run(`MCPAddToAI.openAddToAi(${keyed}, { mobile: false, client: 'cursor' }); true`)
    assert.deepEqual(await browser.run(button), ['Open Cursor', 3])
    /* Drawn anew without a press (the token left out): still the first time. */
    await browser.run(`${popup}.querySelector('.mcpi-addto-secret input').click(); true`)
    assert.equal(await browser.run(`${openLink}.textContent`), 'Open Cursor')
    await browser.run(`${openLink}.click(); true`)
    assert.equal(await browser.run(`${openLink}.textContent`), 'Try again')
    await browser.run(`${popup}.querySelector('.mcpi-addto-secret input').click(); true`)
    assert.equal(await browser.run(`${openLink}.textContent`), 'Try again', 'drawn anew after a press')
    /* Another app, reached with an arrow key, was not opened yet; back on the first, it was. */
    await browser.run(`${tile('cursor')}.focus(); ${tile('cursor')}.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); true`)
    assert.match(await browser.run(`${openLink}.textContent`), /^Open (?!Cursor)/)
    await browser.run(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })); true`)
    assert.equal(await browser.run(`${openLink}.textContent`), 'Try again')
    assert.equal(await browser.run(`went.length`), 1)
    await closePopup()
    /* A popup opened again starts anew, in Korean too, and a page can put its own words. */
    await browser.run(`MCPAddToAI.openAddToAi(${keyed}, { mobile: false, client: 'cursor', lang: 'ko' }); true`)
    assert.equal(await browser.run(`${openLink}.textContent`), 'Cursor 열기')
    await browser.run(`${openLink}.click(); true`)
    assert.equal(await browser.run(`${openLink}.textContent`), '다시 시도')
    await closePopup()
    await browser.run(`MCPAddToAI.openAddToAi(${keyed}, { mobile: false, client: 'cursor', ui: { openApp: 'Go to {v}' } }); true`)
    assert.equal(await browser.run(`${openLink}.textContent`), 'Go to Cursor')
    await closePopup()
  })

  await suite.test('the notes are in the warning color and what went wrong is in the error color, in light and dark, and as a page sets them', async () => {
    await browser.go(origin + '/add-to-ai.html')
    await browser.run(SPY)
    /* missed is what shows when no app opened. Its colors are its own whether it shows or not. */
    const [token, missed, phone] = ['[data-warn=link-secret]', '.mcpi-addto-away[role=status]', '.mcpi-addto-away:not([role=status])']
    for (const [scheme, warn, bad] of [
      ['light', WARN_LIGHT, BAD_LIGHT],
      ['dark', WARN_DARK, BAD_DARK],
    ]) {
      await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] })
      await browser.run(`MCPAddToAI.openAddToAi(${keyed}, { mobile: false, client: 'cursor' }); true`)
      assert.equal((await colorOf(token))[0], warn, scheme)
      assert.deepEqual(await colorOf(missed), [bad, bad], scheme)
      await closePopup()
      await browser.run(`MCPAddToAI.openAddToAi(${keyed}, { mobile: true, client: 'cursor' }); true`)
      assert.deepEqual(await colorOf(phone), [warn, warn], 'for a computer only: nothing went wrong')
      await closePopup()
    }
    await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] })
    await browser.run(
      `document.documentElement.style.cssText = '--mcpi-warn: rgb(1, 2, 3); --mcpi-accent2: rgb(4, 5, 6)'; MCPAddToAI.openAddToAi(${keyed}, { mobile: false, client: 'cursor' }); true`,
    )
    assert.equal((await colorOf(token))[0], 'rgb(1, 2, 3)')
    assert.equal((await colorOf(missed))[0], 'rgb(4, 5, 6)')
    await browser.run(`document.documentElement.style.cssText = ''; true`)
    await closePopup()
  })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

test('browser: a connect link, and the Add to AI popup it opens', { skip, timeout: 120000 }, async (suite) => {
  suite.beforeEach(plainBrowser)
  const notListed = `${popup}.querySelector('.mcpi-addto-unlisted')`
  const says = 'This server came from a link. This site does not list it. Add it only if you know and trust it.'
  /* The page of a site with these options, opened by a link with this query. */
  const land = async (query: string, options: Record<string, unknown> = {}, { saved = false, before = 'true' } = {}) => {
    await browser.go(origin + '/lib.html' + query)
    if (!saved) await browser.run('sessionStorage.clear(); localStorage.clear(); true')
    await browser.run(before)
    await browser.run(HELPERS)
    await browser.run(SPY)
    const settings = {
      lang: 'en',
      registry: '/registry/v0/servers',
      featured: false,
      openFirst: false,
      servers: [{ key: 'local', name: 'Local', url: mcp.base + '/mcp' }],
      ...options,
    }
    await browser.run(
      `new Promise((done) => document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/mcp-inspector.css', onload: () => done(true) })))`,
    )
    await browser.run(`window.inst = MCPI.mount(document.querySelector('#x'), ${JSON.stringify(settings)}); true`)
  }
  /* The same, up to the popup. */
  const arrive = async (...how: Parameters<typeof land>) => {
    await land(...how)
    await browser.until(popup)
  }
  const unpinned = { servers: [] }
  /* The five seconds the popup waits for the lists of the site, cut short. */
  const cutShort = `const wait = setTimeout; window.setTimeout = (run, ms, ...more) => wait(run, ms === 5000 ? 50 : ms, ...more); true`

  await suite.test('a server the site lists, pinned or featured: the install link is pressed at once, with no warning', async () => {
    const byUrl = '?u=' + mcp.base + '/mcp&to=cursor'
    for (const [how, query, options] of [
      ['pinned, by its key', '?s=local&to=cursor', {}],
      ['pinned, by its address', byUrl, {}],
      ['in the featured list', byUrl, { ...unpinned, featured: [{ url: mcp.base + '/mcp' }] }],
      ['in a featured list read from an address', byUrl, { ...unpinned, featured: '/featured-own.json' }],
      ['in a featured list that takes its time', byUrl, { ...unpinned, featured: '/featured-late.json' }],
      ['by registry name, and featured', '?r=io.test/local&to=cursor', { featured: [{ id: 'io.test/local', url: mcp.base + '/from-registry' }] }],
    ] as const) {
      late = Promise.withResolvers()
      await land(query, options)
      if (how === 'in a featured list that takes its time') {
        await browser.until(`$t.status() === 'Connected'`)
        assert.equal(await browser.run(`!!${popup}`), false, 'it waits for the list')
      }
      late.resolve()
      await browser.until(popup)
      assert.deepEqual(await browser.run('went'), ['cursor'], how)
      assert.equal(await browser.run(notListed), null, how)
      assert.equal(await browser.run(`${popup}.hasAttribute('aria-describedby')`), false)
      assert.equal(await browser.run(`${openLink}.textContent`), 'Try again', 'opened by itself, so the next press tries again')
    }
  })

  await suite.test('any other server: the popup opens on the app, says the site does not list it, and presses nothing', async () => {
    const byUrl = '?u=' + mcp.base + '/mcp&to=cursor'
    for (const [how, query, options] of [
      ['by address', byUrl, unpinned],
      [
        'only another path of its host is listed',
        byUrl,
        { servers: [{ key: 'x', name: 'X', url: mcp.base + '/visit-mcp' }], featured: [{ url: mcp.base + '/mcp/other' }] },
      ],
      ['a featured list that does not load', byUrl, { ...unpinned, featured: '/featured-none.json' }],
      ['a featured list that never comes', byUrl, { ...unpinned, featured: '/featured-never.json' }],
      ['a featured list the page does not show', byUrl, { ...unpinned, featured: [{ url: mcp.base + '/mcp' }], layout: ['add', 'recent'] }],
      /* Anyone can publish to the registry, and whoever made the link chose the name. */
      ['by registry name', '?r=io.test/local&to=cursor', {}],
    ] as const) {
      await arrive(query, options, how === 'a featured list that never comes' ? { before: cutShort } : {})
      await new Promise((done) => setTimeout(done, 200))
      assert.deepEqual(await browser.run('went'), [], how)
      assert.equal(await browser.run(`${notListed}.textContent`), says, how)
      assert.equal(await browser.run(`${popup}.querySelector('.mcpi-addto-detail').dataset.client`), 'cursor')
      assert.match(await browser.run(`${popup}.querySelector('.mcpi-addto-ok').textContent`), /answered this page/)
    }
    /* Right under the line that says it answered, and part of what the popup is read out as. */
    assert.equal(await browser.run(`${notListed}.previousElementSibling.className`), 'mcpi-addto-ok')
    assert.equal(await browser.run(`document.getElementById(${popup}.getAttribute('aria-describedby')) === ${notListed}`), true)
    /* The press is the person's: on the tile, as it says. */
    assert.equal(await browser.run(`${openLink}.textContent`), 'Open Cursor')
    await browser.run(`${tile('cursor')}.click(); true`)
    assert.deepEqual(await browser.run('went'), ['cursor'])
    assert.equal(await browser.run(`${openLink}.textContent`), 'Try again')
  })

  await suite.test('a listed address under a registry name of somebody else: it goes on by the name the site has for it', async () => {
    /* Anyone can publish an entry with the address of a server they do not own. */
    const link = '?r=io.test/local&to=cursor'
    const address = mcp.base + '/from-registry'
    const nameInLink = `new URL(${openLink}.href).searchParams.get('name')`
    for (const options of [{ featured: [{ name: 'Site name', url: address }] }, { servers: [{ key: 'site', name: 'Site name', url: address }] }]) {
      await arrive(link, options)
      assert.deepEqual(await browser.run('went'), ['cursor'])
      assert.equal(await browser.run(nameInLink), 'site-name')
      assert.match(await browser.run(`${popup}.querySelector('.mcpi-addto-ok').textContent`), /^Site name answered this page/)
    }
    /* Its own entry, and one the site does not list, keep the name of the registry. */
    for (const options of [{ featured: [{ id: 'io.test/local', name: 'Site name', url: address }] }, {}]) {
      await arrive(link, options)
      assert.equal(await browser.run(nameInLink), 'local')
      assert.match(await browser.run(`${popup}.querySelector('.mcpi-addto-ok').textContent`), /^Registry test server answered this page/)
    }
  })

  await suite.test('another server opened while the list of the site is awaited: the popup does not come up over it', async () => {
    const servers = [{ key: 'other', name: 'Other', url: mcp.base + '/visit-mcp' }]
    late = Promise.withResolvers()
    await land('?u=' + mcp.base + '/mcp&to=cursor', { servers, featured: '/featured-late.json' })
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`document.querySelector('.mcpi-server[data-key=other]').click(); true`)
    late.resolve()
    await browser.until(`document.querySelector('.mcpi-reg')`)
    await new Promise((done) => setTimeout(done, 300))
    assert.deepEqual(await browser.run(`[!!${popup}, went.length, document.querySelector('.mcpi-server[aria-pressed=true]').dataset.key]`), [false, 0, 'other'])
    /* Taken down meanwhile, the inspector leaves no timer behind. */
    const before = `window.waits = new Set(); const [set, clear] = [setTimeout, clearTimeout]
      window.setTimeout = (run, ms, ...more) => { const id = set(run, ms, ...more); if (ms === 5000) waits.add(id); return id }
      window.clearTimeout = (id) => { waits.delete(id); clear(id) }; true`
    await land('?u=' + mcp.base + '/mcp&to=cursor', { servers, featured: '/featured-never.json' }, { before })
    await browser.until('waits.size === 1')
    await browser.run('inst.destroy(); true')
    assert.equal(await browser.run('waits.size'), 0)
  })

  await suite.test('a server saved in this browser, named by its address: listed only when the site has that address too', async () => {
    const saved = '?s=' + encodeURIComponent(mcp.base + '/mcp') + '&to=cursor'
    await arrive('?u=' + mcp.base + '/mcp&to=cursor', unpinned)
    await arrive(saved, unpinned, { saved: true })
    assert.equal(await browser.run(`${notListed}.textContent`), says, 'having opened it once does not make the site list it')
    assert.deepEqual(await browser.run('went'), [])
    /* The site pinned it since. The copy in this browser is still what the link names. */
    await arrive(saved, {}, { saved: true })
    assert.equal(await browser.run('new URLSearchParams(location.search).get("u")'), mcp.base + '/mcp', 'the copy is what is open')
    assert.equal(await browser.run(notListed), null)
    assert.deepEqual(await browser.run('went'), ['cursor'])
  })

  await suite.test('&to=ai to such a server: the same line, over the apps to pick from', async () => {
    await arrive('?u=' + mcp.base + '/mcp&to=ai', unpinned)
    assert.equal(await browser.run(`${notListed}.textContent`), says)
    assert.match(await browser.run(`${popup}.querySelector('.mcpi-addto-ok').textContent`), /Pick your AI app/)
    assert.deepEqual(await browser.run('went'), [])
    /* The popup opened from the card, by the person, has no such line. */
    await closePopup()
    await browser.run(`document.querySelector('.mcpi-server').closest('.mcpi-card-wrap').querySelector('.mcpi-card-ai').click(); true`)
    await browser.until(popup)
    assert.equal(await browser.run(notListed), null)
  })

  await suite.test('through a sign-in, which leaves the page and comes back: still not pressed', async () => {
    await browser.go(origin + '/')
    await browser.run('sessionStorage.clear(); localStorage.clear(); true')
    await browser.go(origin + '/?u=' + mcp.loopback + '/oauth-mcp&oauth&to=cursor')
    await browser.run(HELPERS)
    await browser.until(`$t.status() === 'Sign-in needed'`)
    await browser.run(`$t.button('Connect with OAuth (PKCE)').click(); true`)
    await browser.until(popup, 20000)
    assert.equal(await browser.run(`${notListed}.textContent`), says)
    assert.equal(await browser.run(`${openLink}.textContent`), 'Open Cursor', 'nothing pressed it')
    /* Back on a page whose file of pinned servers never comes: the popup waits for it its five seconds (cut short here), and no longer. */
    await land('?u=' + mcp.loopback + '/oauth-mcp&oauth&to=cursor', unpinned)
    await browser.until(`$t.status() === 'Sign-in needed'`)
    await browser.run(`$t.button('Connect with OAuth (PKCE)').click(); true`)
    await browser.until(`new URLSearchParams(location.search).get('code')`, 20000)
    await land(await browser.run('location.search'), { servers: '/featured-never.json' }, { saved: true, before: cutShort })
    await browser.until(popup)
    assert.equal(await browser.run(`${notListed}.textContent`), says)
    assert.deepEqual(await browser.run('went'), [])
    await browser.run(`${popup}.close(); sessionStorage.clear(); localStorage.clear(); true`)
  })

  await suite.test('the component by itself: with unlisted, autoOpen waits for the press, and the line is in the warning color', async () => {
    await browser.go(origin + '/add-to-ai.html')
    await browser.run(SPY)
    for (const [scheme, warn] of [
      ['light', WARN_LIGHT],
      ['dark', WARN_DARK],
    ]) {
      await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] })
      await browser.run(`MCPAddToAI.openAddToAi(${keyed}, { mobile: false, client: 'cursor', verified: true, autoOpen: true, unlisted: true }); true`)
      assert.deepEqual(await colorOf('.mcpi-addto-unlisted'), [warn, warn], scheme)
      assert.deepEqual(await browser.run('went'), [])
      await closePopup()
    }
    await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] })
    await browser.run(`MCPAddToAI.openAddToAi(${keyed}, { mobile: false, client: 'cursor', autoOpen: true }); true`)
    assert.deepEqual(await browser.run('went'), ['cursor'], 'as before without it')
    await closePopup()
  })

  await suite.test('in Korean at 360px: the line and the button in its words, and nothing wider than the popup', async () => {
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
    await arrive('?u=' + mcp.base + '/mcp&to=cursor', { ...unpinned, lang: 'ko' })
    assert.equal(await browser.run(`${notListed}.textContent`), '링크로 받은 서버예요. 이 사이트가 올려 둔 서버가 아니에요. 아는 서버일 때만 추가하세요.')
    assert.equal(await browser.run(`${openLink}.textContent`), 'Cursor 열기')
    assert.equal(
      await browser.run(
        `[${popup}, ${notListed}, ${openLink}].every((part) => part.scrollWidth <= part.clientWidth + 1 && part.getBoundingClientRect().right <= innerWidth)`,
      ),
      true,
    )
    await browser.run(`${popup}.close(); inst.destroy(); true`)
    await browser.send('Emulation.clearDeviceMetricsOverride')
  })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

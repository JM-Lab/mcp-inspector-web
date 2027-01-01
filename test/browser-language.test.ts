/*
 * Another language picked while the page is in use: every word changes, and nothing else does. What the browser steps use is in
 * test/support/browser-harness.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { STRINGS } from '../src/strings.js'
import { screenServers, windowIn } from './support/app-screens.ts'
import { browser, HELPERS, mcp, mount, MCP_HOST, origin, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'

useBrowser(screenServers)

/*
 * All the words of the inspector, seen or not, and where each stands. What is another at each visit is left out: times, how long something
 * took, ids, and the row of a request that came in another order.
 */
const WORDS = `window.wordsOf = (root) => {
  const plain = (text) => text
    .replace(/(오전|오후) ?\\d+:\\d+(:\\d+)?|\\d+:\\d+(:\\d+)?( [AP]M)?/g, 'TIME')
    .replace(/\\d+(\\.\\d+)? ?ms/g, 'MS')
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'ID')
  const found = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) {
    const node = walker.currentNode
    const place = (element) => element.tagName.toLowerCase() + (element.className.baseVal ?? '.' + element.className)
    if (node.nodeType === 3) node.data.trim() && found.push(place(node.parentElement) + ' | ' + plain(node.data))
    else for (const name of ['title', 'aria-label', 'placeholder', 'alt', 'aria-description']) if (node.getAttribute(name)) found.push(place(node) + ' ' + name + ' | ' + plain(node.getAttribute(name)))
  }
  return found
}; true`

test('browser: another language picked while the page is in use', { skip, timeout: 240000 }, async (suite) => {
  suite.beforeEach(plainBrowser)
  const words = () => browser.run(`wordsOf(document.querySelector('#x'))`) as Promise<string[]>
  const setLang = (lang: string) => browser.run(`inst.setLang('${lang}'); true`)
  const settled = async () => {
    let before = ''
    for (let same = 0; same < 4;) {
      const now = JSON.stringify(await words())
      same = now === before ? same + 1 : 0
      before = now
      await new Promise((done) => setTimeout(done, 60))
    }
  }
  const tab = (at: number) => browser.run(`document.querySelectorAll('.mcpi-tab')[${at}].click(); true`)
  const server = (path: string, more = {}) => ({ registry: null, servers: [{ key: 'one', name: 'One', url: mcp.base + path }], ...more })
  const answered = () => browser.until(`!document.querySelector('.mcpi-pane .mcpi-run').disabled && document.querySelector('.mcpi-pane .mcpi-res').textContent`)
  /* Each page starts with nothing kept. */
  let pages = 0
  const anew = () => ({ storagePrefix: 'lang' + ++pages })
  /* A page with nothing connected yet, for what mount() of the harness would wait for. */
  const bare = async (options: Record<string, unknown>, query = '') => {
    await browser.go(origin + '/lib.html' + query)
    await browser.run(HELPERS)
    await browser.run(WORDS)
    const settings = JSON.stringify({ registry: null, openFirst: false, syncUrl: false, ...anew(), ...options })
    await browser.run(`window.inst = MCPI.mount(document.querySelector('#x'), ${settings}); true`)
  }
  const connected = async (options: Record<string, unknown>) => {
    await mount({ ...anew(), ...options })
    await browser.run(WORDS)
  }

  /* Each scene brings the page to a state by what is in it, never by its words, so that it is played in either language. */
  const SCENES: Record<string, (lang: string) => Promise<void>> = {
    'nothing open: the address form with a token and the registry': async (lang) => {
      await bare({ lang, registry: '/registry/v0/servers', featured: false })
      await browser.run(`document.querySelector('.mcpi-add details').open = true; $t.set(document.querySelector('.mcpi-add-auth'), 'header')
        document.querySelector('.mcpi-add .mcpi-i').click(); document.querySelector('.mcpi-header-add').click(); $t.set(document.querySelector('.mcpi-reg-bar input'), 'found'); true`)
      await browser.until(`document.querySelector('.mcpi-reg')`)
    },
    'an answer, its facts, a field left empty and a destructive tool': async (lang) => {
      await connected({ lang, ...server('/rich-mcp') })
      await browser.run(`document.querySelector('.mcpi-conn').open = true; $t.pick('wipe'); $t.run(); $t.pick('forecast'); $t.run(); true`)
      await answered()
      await browser.run(`$t.pick('echo'); $t.run(); true`)
    },
    'an error and the calls before it': async (lang) => {
      await connected({ lang, ...server('/rich-mcp') })
      await browser.run(`$t.pick('echo'); $t.set($t.field('text'), 'hi'); $t.run(); true`)
      await answered()
      await browser.until(`document.querySelector('.mcpi-pane .mcpi-past:not([hidden]) li')`)
      await browser.run(`document.querySelector('.mcpi-pane .mcpi-past').open = true; document.querySelector('.mcpi-past-row').click(); true`)
    },
    'a resource with a subscription, and a template': async (lang) => {
      await connected({ lang, ...server('/rich-mcp') })
      await tab(2)
      await browser.run(`document.querySelector('.mcpi-pane .mcpi-actions .mcpi-btn').click(); true`)
      await browser.until(`document.querySelector('.mcpi-pane [aria-pressed=true]')`)
    },
    'the Debug tab with a request open': async (lang) => {
      await connected({ lang, ...server('/mcp') })
      await tab(3)
      await browser.until(`document.querySelector('.mcpi-dbg-row')`)
      await settled()
      await browser.run(`document.querySelector('.mcpi-dbg-row:last-child').open = true; document.querySelector('.mcpi-dbg-check input').click(); true`)
    },
    'disconnected by the person': async (lang) => {
      await connected({ lang, ...server('/mcp') })
      await browser.run(`document.querySelector('.mcpi-conn').open = true; document.querySelector('.mcpi-conn-row .mcpi-btn').click(); true`)
    },
    'on its way to being connected again, with what is known of the last connection': async (lang) => {
      await SCENES['disconnected by the person'](lang)
      await browser.run(`window.fetch = () => new Promise(() => {}); document.querySelector('.mcpi-conn-row .mcpi-btn').click(); true`)
      await browser.until(
        `document.querySelector('.mcpi-status').dataset.state === 'connecting' && document.querySelectorAll('.mcpi-conn .mcpi-facts dd').length > 4`,
      )
      /* The head is drawn as the press finds it, and the share buttons at the next change: both languages start from one drawn anew. */
      await setLang(lang === 'en' ? 'ko' : 'en')
      await setLang(lang)
    },
    'a server that asks for a token': async (lang) => {
      await bare({ lang }, '?u=' + encodeURIComponent(mcp.base + '/token-registry') + '&h=x-test-key')
      await browser.until(`document.querySelector('.mcpi-arrival.is-auth')`)
      await browser.run(`document.querySelector('.mcpi-auth .mcpi-oauth-client').open = true; true`)
    },
    'a server that is not there': async (lang) => {
      await bare({ lang }, '?u=' + encodeURIComponent('http://' + MCP_HOST + ':1/mcp'))
      await browser.until(`document.querySelector('.mcpi-status').dataset.state === 'failed'`)
    },
    'a question of the server': async (lang) => {
      await connected({ lang, ...server('/visit-mcp') })
      await browser.run(`$t.pick('secrets'); $t.run(); true`)
      await browser.until(`document.querySelector('.mcpi-ask')`)
    },
    "a reply asked for in a model's place": async (lang) => {
      await connected({ lang, ...server('/sample-mcp') })
      await browser.run(`$t.pick('ask_model'); $t.run(); true`)
      await browser.until(`document.querySelector('.mcpi-sample')`)
    },
  }
  for (const [name, play] of Object.entries(SCENES))
    await suite.test('the words are those of a page opened in that language: ' + name, async () => {
      const stands: Record<string, string[]> = {}
      const changed: Record<string, string[]> = {}
      for (const [lang, other] of [
        ['en', 'ko'],
        ['ko', 'en'],
      ]) {
        await play(lang)
        await settled()
        stands[lang] = await words()
        await setLang(other)
        changed[other] = await words()
        await setLang(lang)
        assert.deepEqual(await words(), stands[lang], lang + ': and back again')
      }
      assert.notDeepEqual(stands.en, stands.ko)
      assert.deepEqual(changed.ko, stands.ko, 'en to ko')
      assert.deepEqual(changed.en, stands.en, 'ko to en')
    })

  await suite.test('what is connected, open, typed, answered and focused stays, and nothing is asked of the server', async () => {
    await connected({ lang: 'en', ...server('/rich-mcp') })
    await browser.run(`document.querySelector('.mcpi-add details').open = true
      $t.set(document.querySelector('.mcpi-add input[type=url]'), 'https://typed.example/mcp')
      $t.set(document.querySelector('.mcpi-add-auth'), 'header')
      $t.set(document.querySelector('.mcpi-add .mcpi-secret input'), 'Bearer typed-token')
      $t.pick('echo'); $t.set($t.field('text'), 'hello'); $t.run(); true`)
    await answered()
    await browser.until(`document.querySelector('.mcpi-pane .mcpi-past:not([hidden]) li')`)
    await browser.run(`$t.set($t.field('text'), 'typed after'); $t.field('text').focus(); $t.field('text').setSelectionRange(2, 5); scrollTo(0, 300); true`)
    await settled()
    const state = `({
      address: document.querySelector('.mcpi-add input[type=url]').value, auth: document.querySelector('.mcpi-add-auth').value,
      token: document.querySelector('.mcpi-add .mcpi-secret input').value, unfolded: document.querySelector('.mcpi-add details').open,
      answer: $t.out(), typed: $t.field('text').value, selected: [$t.field('text').selectionStart, $t.field('text').selectionEnd],
      focused: document.activeElement === $t.field('text'), state: inst.servers()[0].state,
      requests: performance.getEntriesByType('resource').length, stored: JSON.stringify(Object.entries(localStorage).concat(Object.entries(sessionStorage))),
    })`
    const before = await browser.run(state)
    assert.deepEqual([before.answer, before.typed, before.token, before.state], ['hello', 'typed after', 'Bearer typed-token', 'connected'])
    /* The elements are the same ones, not new ones that look like them. But for the tabs and the links of the head, drawn at every change of state. */
    await browser.run(`window.parts = [...document.querySelectorAll('.mcpi-card-wrap, .mcpi-add *, .mcpi-pane *, .mcpi-conn > *')]; true`)
    await setLang('ko')
    await settled()
    assert.deepEqual(await browser.run(state), before)
    assert.equal(await browser.run(`parts.length > 50 && parts.every((part) => part.isConnected)`), true)
    assert.equal(await browser.run(`$t.status()`), '연결됨')
  })

  await suite.test('the next answer, a failure and the strings of the site come in the new language', async () => {
    await connected({ lang: 'en', ui: { btnRun: 'Go' }, ...server('/rich-mcp') })
    await setLang('ko')
    await browser.run(`$t.pick('echo'); $t.run(); true`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-pane .mcpi-field-err:not([hidden])').textContent`), STRINGS.ko.missing)
    assert.equal(await browser.run(`document.querySelector('.mcpi-pane .mcpi-run').textContent`), 'Go')
    /* One it does not have is English, as in options.lang. The same one again changes nothing. */
    await setLang('fr')
    assert.equal(await browser.run(`$t.status()`), 'Connected')
    await setLang('fr')
    assert.equal(await browser.run(`inst.destroy(); inst.setLang('ko'); document.querySelector('#x').childNodes.length`), 0)
  })

  await suite.test('the page that hosts the inspector reads why a server failed in the new language', async () => {
    await SCENES['a server that is not there']('en')
    const error = `inst.servers().find(({ state }) => state === 'failed').error`
    const first = await browser.run(error)
    await browser.run(`window.told = 0; document.querySelector('#x').addEventListener('mcpi:change', () => told++); true`)
    await setLang('ko')
    await browser.until(`told === 1`)
    assert.match(await browser.run(error), /[가-힣]/)
    await setLang('en')
    assert.equal(await browser.run(error), first)
  })

  await suite.test("a tool's screen is told the language and does not start over", async () => {
    await connected({ lang: 'en', appFrame: '/mcp-app-frame.html', servers: [{ key: 'app', name: 'Screens', url: mcp.base + '/app-mcp' }] })
    const frame = `document.querySelector('.mcpi-pane .mcpi-app iframe')`
    await browser.run(
      `window.started = 0; addEventListener('message', ({ data }) => { if (data && data.test === 'started') started++ }); $t.pick('driven_screen'); $t.run(); true`,
    )
    await browser.until(`started === 1`)
    await browser.run(`window.screenFrame = ${frame}; window.screenWindow = ${windowIn(frame)}; true`)
    await setLang('ko')
    await settled()
    assert.deepEqual(await browser.run(`[started, ${frame} === screenFrame, ${windowIn(frame)} === screenWindow]`), [1, true, true])
    await tab(3)
    const told = `[...document.querySelectorAll('.mcpi-dbg-row')].filter((row) => row.textContent.includes('host-context-changed'))`
    await browser.until(`${told}.length`)
    await browser.run(`${told}[0].open = true; true`)
    await browser.until(`/"locale": "ko"/.test(${told}[0].textContent)`)
  })

  await suite.test('a popup that is open stays as it was opened, and the next one is in the new language', async () => {
    await connected({ lang: 'en', ...server('/mcp') })
    const title = `$t.shared().querySelector('h2').textContent`
    const english = await browser.run(title)
    await setLang('ko')
    await browser.run(`$t.share('link')`)
    assert.equal(await browser.run(title), english)
    assert.doesNotMatch(await browser.run(`$t.shared().textContent`), /[가-힣]/)
    await browser.run(`$t.unshare()`)
    assert.match(await browser.run(title), /[가-힣]/)
    await browser.run(`$t.unshare()`)
  })

  await suite.test('<mcp-inspector>: a changed lang changes the words alone, and any other attribute mounts it again', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(`MCPI.defineInspector(); window.tag = document.createElement('mcp-inspector'); tag.lang = 'en'
      tag.options = { registry: null, openFirst: false, storagePrefix: 'tag' }; document.body.append(tag); true`)
    await browser.until(`tag.inspector`)
    await browser.run(`window.was = tag.inspector; tag.setAttribute('lang', 'ko'); true`)
    assert.deepEqual(await browser.run(`[tag.inspector === was, /[가-힣]/.test(tag.querySelector('.mcpi-add .mcpi-label').textContent)]`), [true, true])
    await browser.run(`tag.removeAttribute('lang'); true`)
    assert.deepEqual(await browser.run(`[tag.inspector === was, tag.querySelector('.mcpi-add .mcpi-label').textContent]`), [true, 'Connect to a server'])
    await browser.run(`tag.setAttribute('icons', 'false'); true`)
    assert.equal(await browser.run(`tag.inspector === was`), false)
  })

  await suite.test('the debugger on a page of its own: its words change, and a request that is open stays open', async () => {
    const draw = async (lang: string) => {
      await browser.go(origin + '/lib.html')
      await browser.run(WORDS)
      await browser.run(`(async () => {
        const trace = MCPI.createTrace({ url: 'https://alone.example/mcp', fetch: async () => new Response('no', { status: 500 }) })
        window.view = MCPI.debugView(trace, { lang: '${lang}' })
        window.notice = MCPI.debugNotice(trace, { lang: '${lang}' })
        document.querySelector('#x').append(notice.el, view.el)
        await trace.fetch('https://alone.example/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }) })
      })()`)
      await browser.until(`document.querySelector('.mcpi-dbg-row')`)
      await browser.run(`document.querySelector('.mcpi-dbg-row').open = true; true`)
      await settled()
    }
    await draw('ko')
    const korean = await words()
    await draw('en')
    const english = await words()
    await browser.run(`view.setLang('ko'); notice.setLang('ko'); true`)
    assert.deepEqual(await words(), korean)
    assert.equal(await browser.run(`document.querySelector('.mcpi-dbg-row').open && !notice.el.hidden`), true)
    await browser.run(`view.setLang('en'); notice.setLang('en'); true`)
    assert.deepEqual(await words(), english)
  })

  await suite.test('the demo: the picker leaves what is typed, and the page is not loaded again', async () => {
    await browser.go(origin + '/demo.html?lang=en')
    await browser.until(`document.querySelector('.mcpi-add input[type=url]')`)
    await browser.run(HELPERS)
    await browser.run(
      `window.isSamePage = true; $t.set(document.querySelector('.mcpi-add input[type=url]'), 'https://typed.example/mcp'); $t.set(document.getElementById('lang'), 'ko'); true`,
    )
    assert.deepEqual(
      await browser.run(
        `[window.isSamePage, document.querySelector('.mcpi-add input[type=url]').value, document.querySelector('.mcpi-add .mcpi-label').textContent, document.documentElement.lang, location.search, localStorage.getItem('mcpi-demo-lang')]`,
      ),
      [true, 'https://typed.example/mcp', '서버 주소로 연결', 'ko', '', 'ko'],
    )
    await browser.run(`localStorage.removeItem('mcpi-demo-lang'); true`)
  })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

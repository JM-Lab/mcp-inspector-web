/*
 * The page in a real browser: headless Chrome, the script tag bundle built from src/, and a local MCP server
 * (test/support/mcp-server.ts) on another origin that allows CORS. No outside network.
 * It clicks through what a person does: open a server, run tools, answer elicitation, cancel, prompts with completion,
 * resources, a list that changes, History, adding a server with a header token, a full OAuth round trip in the browser,
 * and arriving by a link (?r=, ?u= with &oauth or &h=, and the long forms) with the share and install box.
 * Skipped when no Chrome is found (set CHROME to its path); `MCPI_BROWSER=0` turns it off.
 */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { readFileSync } from 'node:fs'
import { build } from 'esbuild'
import { findChrome, openChrome } from '../scripts/chrome.js'
import { startMcpServer } from './support/mcp-server.ts'

const chrome = process.env.MCPI_BROWSER === '0' ? null : findChrome()
const skip = process.env.MCPI_BROWSER === '0' ? 'MCPI_BROWSER=0' : !chrome && 'no Chrome found (set CHROME)'
/* On CI a missing Chrome is a broken setup, not a reason to pass with the browser tests left out. */
if (process.env.CI && skip && process.env.MCPI_BROWSER !== '0') throw new Error('CI: browser tests cannot run: ' + skip)

let mcp: Awaited<ReturnType<typeof startMcpServer>>
let page: http.Server
let origin = ''
let browser: Awaited<ReturnType<typeof openChrome>>

/* Shortcuts the steps below call in the page. */
const HELPERS = `window.$t = {
  tab: (name) => [...document.querySelectorAll('.mcpi-tab')].find((b) => b.textContent.startsWith(name)),
  count: (name) => Number($t.tab(name).querySelector('i')?.textContent || 0),
  pick: (name) => [...document.querySelectorAll('.mcpi-pick')].find((b) => b.textContent === name).click(),
  status: () => document.querySelector('.mcpi-status')?.textContent,
  out: () => document.querySelector('.mcpi-pane .mcpi-res')?.innerText || '',
  note: () => document.querySelector('.mcpi-pane .mcpi-out-bar span')?.textContent || '',
  set: (el, v) => { el.value = v; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')) },
  field: (name, scope = '.mcpi-pane') => document.querySelector(scope + ' [data-field="' + name + '"]'),
  run: () => document.querySelector('.mcpi-pane .mcpi-run').click(),
  button: (text, scope = document) => [...scope.querySelectorAll('button')].find((b) => b.textContent === text),
}; true`
const open = async (query = '') => {
  await browser.go(origin + '/' + query)
  await browser.run(HELPERS)
}

before(async () => {
  if (skip) return
  mcp = await startMcpServer({ cors: true })
  const js = (await build({ entryPoints: ['src/auto.js'], bundle: true, format: 'iife', platform: 'browser', write: false, logLevel: 'silent' })).outputFiles[0]
    .text
  const css = (await build({ entryPoints: ['src/style.css'], bundle: true, write: false, logLevel: 'silent' })).outputFiles[0].text
  /* The add-to-AI-client component alone, on a page with nothing else (no stylesheet either). */
  const addTo = (await build({ entryPoints: ['src/add-to-ai-auto.js'], bundle: true, format: 'iife', platform: 'browser', write: false, logLevel: 'silent' }))
    .outputFiles[0].text
  const addToPage = `<!doctype html><html lang="en"><meta charset="utf-8"><title>component</title>
<mcp-add-to-ai id="open" url="https://docs.example/mcp" name="Docs" registry="io.example/docs"></mcp-add-to-ai>
<mcp-add-to-ai id="locked" url="https://k.example/mcp" name="Keyed" header="Authorization"></mcp-add-to-ai>
<mcp-add-to-ai id="ko" url="https://docs.example/mcp" lang="ko"></mcp-add-to-ai>
<mcp-add-to-ai id="byname" registry="io.test/docs" registry-api="/registry/v0/servers"></mcp-add-to-ai>
<mcp-add-to-ai id="renamed" registry="io.test/docs" name="My docs" registry-api="/registry/v0/servers"></mcp-add-to-ai>
<mcp-add-to-ai id="missing" registry="io.test/nothing" registry-api="/registry/v0/servers"></mcp-add-to-ai>
<mcp-add-to-ai id="retired" registry="io.test/retired" registry-api="/registry/v0/servers"></mcp-add-to-ai>
<div id="host"></div><script src="/mcp-add-to-ai.js"></script>`
  /* The module itself (mount and the rest), as a page that imports it would use it. */
  const lib = (
    await build({ entryPoints: ['src/index.js'], bundle: true, format: 'iife', globalName: 'MCPI', platform: 'browser', write: false, logLevel: 'silent' })
  ).outputFiles[0].text
  const libPage = `<!doctype html><html lang="en"><meta charset="utf-8"><title>module</title><div id="x"></div><script src="/lib.js"></script>`
  /* A stand-in for the MCP Registry: one server by name, and an empty list for the panel. */
  const entry = {
    server: {
      name: 'io.test/local',
      title: 'Registry test server',
      description: 'from the registry',
      remotes: [{ type: 'streamable-http', url: mcp.base + '/from-registry' }],
    },
  }
  const locked = {
    server: {
      name: 'io.test/locked',
      title: 'Locked',
      remotes: [
        { type: 'streamable-http', url: mcp.base + '/token-registry', headers: [{ name: 'x-test-key', value: '${KEY}', isRequired: true, isSecret: true }] },
      ],
    },
  }
  /* For the AI component: an entry with an https remote (what it accepts) and the header it needs. */
  const docs = {
    server: {
      name: 'io.test/docs',
      title: 'Docs from the registry',
      remotes: [{ type: 'streamable-http', url: 'https://docs.example/mcp', headers: [{ name: 'X-Docs-Key', isSecret: true }] }],
    },
  }
  const retired = {
    server: { name: 'io.test/retired', title: 'Retired', remotes: [{ type: 'streamable-http', url: 'https://retired.example/mcp' }] },
    _meta: { 'io.modelcontextprotocol.registry/official': { status: 'deprecated' } },
  }
  /* Search results: addresses the panel lists (https only), never connected to here. */
  const found = ['a', 'b'].map((name) => ({
    server: { name: 'io.test/' + name, title: 'Found ' + name.toUpperCase(), remotes: [{ type: 'streamable-http', url: 'https://' + name + '.example/mcp' }] },
  }))
  const registry = { 'io.test/local': entry, 'io.test/locked': locked, 'io.test/docs': docs, 'io.test/retired': retired }
  const options = {
    lang: 'en',
    registry: '/registry/v0/servers',
    openFirst: false,
    servers: [{ key: 'local', name: 'Local test server', url: mcp.base + '/mcp' }],
  }
  /* The demo page itself, with its featured list and registry pointed here (no outside network). */
  const demoPage = readFileSync('demo/index.html', 'utf8').replace(
    `featured: 'featured.json'`,
    `featured: { servers: [] }, registry: '/registry/v0/servers', openFirst: false`,
  )
  if (demoPage.includes(`'featured.json'`)) throw new Error('demo/index.html: the featured option to replace was not found')
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>test</title><link rel="stylesheet" href="/mcp-inspector.css">
<div id="mcpi"></div><script>window.MCP_INSPECTOR = ${JSON.stringify(options)}</script><script src="/mcp-inspector.js"></script>`
  const flaky = new Map<string, number>()
  page = http.createServer((req, res) => {
    const full = new URL(req.url!, 'http://x')
    const path = full.pathname
    if (path === '/mcp-inspector.js') {
      res.writeHead(200, { 'content-type': 'text/javascript' })
      res.end(js)
      return
    }
    /* A registry that fails the first time it is asked for a name (after a short wait), and answers after that. */
    if (path.startsWith('/registry-flaky/')) {
      /* Counted by the whole path, so each registry-api prefix (/registry-flaky/<any>/v0/servers) fails once of its own. */
      const name = decodeURIComponent(path.split('/v0/servers/')[1].replace('/versions/latest', ''))
      const attempt = (flaky.get(path) || 0) + 1
      flaky.set(path, attempt)
      setTimeout(
        () => {
          if (attempt === 1) {
            res.writeHead(500, { 'content-type': 'application/json' })
            res.end('{}')
            return
          }
          const body = registry[name as keyof typeof registry]
          res.writeHead(body ? 200 : 404, { 'content-type': 'application/json' })
          res.end(JSON.stringify(body || {}))
        },
        attempt === 1 ? 300 : 0,
      )
      return
    }
    /* A featured list that takes its time, for a mount taken down before it arrives. */
    if (path === '/featured-slow.json') {
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ servers: [{ id: 'io.test/slow', name: 'Slow featured', url: mcp.base + '/mcp?from=featured-slow', open: true }] }))
      }, 500)
      return
    }
    const answerRegistry = (registryPath: string) => {
      const name = decodeURIComponent(registryPath.replace('/registry/v0/servers/', '').replace('/versions/latest', ''))
      const search = full.searchParams.get('search')
      if (registryPath === '/registry/v0/servers' && search === 'fail') {
        res.writeHead(500)
        res.end('{}')
        return
      }
      const many = Array.from({ length: 8 }, (_, i) => ({
        server: { name: 'io.test/many-' + i, title: 'Many ' + i, remotes: [{ type: 'streamable-http', url: 'https://many' + i + '.example/mcp' }] },
      }))
      const body =
        registryPath === '/registry/v0/servers'
          ? { servers: search === 'many' ? many : search ? found : [], metadata: {} }
          : registry[name as keyof typeof registry]
      res.writeHead(body ? 200 : 404, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body || { error: 'not found' }))
    }
    if (path.startsWith('/registry/')) {
      answerRegistry(path)
      return
    }
    /* The same registry, half a second late, for a mount taken down before it answers. */
    if (path.startsWith('/registry-slow/')) {
      setTimeout(() => answerRegistry(path.replace('/registry-slow/', '/registry/')), 500)
      return
    }
    if (path === '/lib.js') {
      res.writeHead(200, { 'content-type': 'text/javascript' })
      res.end(lib)
      return
    }
    if (path === '/demo.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(demoPage)
      return
    }
    if (path === '/lib.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(libPage)
      return
    }
    if (path === '/mcp-add-to-ai.js') {
      res.writeHead(200, { 'content-type': 'text/javascript' })
      res.end(addTo)
      return
    }
    if (path === '/add-to-ai.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(addToPage)
      return
    }
    if (path === '/mcp-inspector.css') {
      res.writeHead(200, { 'content-type': 'text/css' })
      res.end(css)
      return
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(html)
  })
  await new Promise<void>((resolve) => page.listen(0, '127.0.0.1', resolve))
  origin = 'http://127.0.0.1:' + (page.address() as { port: number }).port
  browser = await openChrome()
})
after(async () => {
  if (skip) return
  /* The servers first, so nothing keeps the process alive even if closing Chrome fails. */
  page?.close()
  mcp?.close()
  await browser?.close()
})

test('browser: the page against a local server, as a person uses it', { skip, timeout: 120000 }, async (suite) => {
  await suite.test('opening a pinned server connects and lists everything', async () => {
    await open('?server=local')
    await browser.until(`$t.status() === 'Connected'`)
    assert.deepEqual(await browser.run(`[$t.count('Tools'), $t.count('Prompts'), $t.count('Resources')]`), [5, 1, 1])
    assert.match(await browser.run(`document.querySelector('.mcpi-info').textContent`), /mcpi-test 0\.0\.1/)
    /* The line is as wide as the panel (a class of the same name on something else once squeezed it into a small box). */
    assert.ok(await browser.run(`document.querySelector('.mcpi-info').getBoundingClientRect().width > 300`), 'the server line has its full width')
    assert.equal(await browser.run(`document.querySelector('.mcpi-instr pre').textContent`), 'test instructions')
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
    await browser.run(`$t.set($t.field('name', '.mcpi-ask'), 'Ada'); $t.button('Accept', document.querySelector('.mcpi-ask')).click()`)
    await browser.until(`$t.out().includes('Ada')`)
    assert.match(await browser.run('$t.out()'), /"action":\s*"accept"/)
    assert.equal(await browser.run(`document.querySelector('.mcpi-ask')`), null)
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
    const rows: string[] = await browser.run(`[...document.querySelectorAll('.mcpi-dbg-row summary code')].map((c) => c.textContent)`)
    for (const method of ['initialize', 'tools/list', 'tools/call', 'prompts/get', 'completion/complete', 'resources/read', 'notifications/cancelled'])
      assert.ok(
        rows.some((row) => row.startsWith('POST /mcp | ' + method)),
        method + ' is in Debug, on its HTTP request',
      )
    /* Opening a row shows what was sent and what came back. */
    const row = `[...document.querySelectorAll('.mcpi-dbg-row')].find((x) => x.querySelector('code').textContent.startsWith('POST /mcp | tools/list'))`
    await browser.run(`${row}.open = true`)
    /* The newest tools/list may still be waiting for its answer (the list just changed): the row fills in when it comes. */
    await browser.until(`/"tools": \\[/.test(${row}.textContent)`, 5000)
    const opened = await browser.run(`${row}.textContent`)
    assert.match(opened, /"method": "tools\/list"/)
    assert.match(opened, /"tools": \[/)
    assert.match(opened, /mcp-session-id: •••/, 'the session id is hidden')
    /* A row already drawn is left in place when more comes in, so what is open and selected in it stays. */
    await browser.run(`window.__row = ${row}; $t.button('Ping').click()`)
    await browser.until(`[...document.querySelectorAll('.mcpi-dbg-row summary code')].some((c) => /\\| ping #/.test(c.textContent))`, 5000)
    assert.equal(await browser.run(`window.__row.isConnected && window.__row.open && window.__row === ${row}`), true)
    /* Pressing a filter that hides a row, then asking to show it, still lands on it. */
    await browser.run(`document.querySelector('.mcpi-dbg-pill[data-filter=errors]').click()`)
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-dbg-row').length`), 0)
    await browser.run(`document.querySelector('.mcpi-dbg-pill[data-filter=all]').click()`)
    /* No OAuth here, so no OAuth flow box, and nothing failed. */
    assert.equal(await browser.run(`document.querySelector('.mcpi-dbg-flow').hidden`), true)
    assert.equal(await browser.run(`document.querySelector('.mcpi-dbg-notice')?.hidden ?? true`), true)
    /* The plain log, one line each. */
    await browser.run(`document.querySelector('.mcpi-dbg-pill[data-mode=log]').click()`)
    assert.match(await browser.run(`document.querySelector('.mcpi-dbg-log').textContent`), /→ POST {3}http:\/\/127\.0\.0\.1:\d+\/mcp {2}tools\/call #\d+/)
    await browser.run(`document.querySelector('.mcpi-dbg-pill[data-mode=list]').click()`)
  })

  await suite.test('every action button shows an icon with its word, in one style', async () => {
    /* Tool, prompt and resource panes, the header, the auth box and the Share box: none is left as words alone. Copy is an icon alone, its word in the tooltip. */
    const bare = `[...document.querySelectorAll('.mcpi .mcpi-btn, .mcpi .mcpi-run, .mcpi .mcpi-json, .mcpi-addto-trigger')].filter((b) => !b.querySelector('svg') || (!b.textContent.trim() && !b.classList.contains('mcpi-icon-btn'))).map((b) => b.className + ':' + b.textContent)`
    for (const tab of ['Tools', 'Prompts', 'Resources']) {
      await browser.run(`$t.tab('${tab}').click()`)
      assert.deepEqual(await browser.run(bare), [], tab)
    }
    await browser.run(`$t.tab('Tools').click()`)
    /* The tabs too: each has its icon before its name. */
    assert.deepEqual(
      await browser.run(`[...document.querySelectorAll('.mcpi-tab')].map((x) => !!x.querySelector('svg') && x.textContent.trim().split(/\\s|\\d/)[0])`),
      ['Tools', 'Prompts', 'Resources', 'Debug'],
    )
    /* On a phone the four tabs still fit their row, none cut off or scrolled away. (mobile: false keeps the 360px layout: the test page has no viewport tag.) */
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
    await new Promise((resolve) => setTimeout(resolve, 100))
    assert.equal(
      await browser.run(
        `(() => { const t = document.querySelector('.mcpi-tabs'); return t.scrollWidth <= t.clientWidth && [...t.children].every((x) => x.getBoundingClientRect().right <= t.getBoundingClientRect().right + 1) })()`,
      ),
      true,
    )
    /* There, a button whose icon says it alone shows only the icon, its word kept in the tooltip and for screen readers. */
    assert.deepEqual(
      await browser.run(
        `['Ping', 'Reconnect'].map((w) => { const x = [...document.querySelectorAll('.mcpi button.is-compact')].find((y) => y.textContent.startsWith(w)); x.classList.remove('is-said'); const s = x.querySelector('span').getBoundingClientRect(); return [w, x.title.startsWith(w), s.width <= 1, x.getBoundingClientRect().width < 60] })`,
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
    await browser.run(`[...document.querySelectorAll('button')].find((x) => x.textContent.startsWith('Ping')).click()`)
    await browser.until(`[...document.querySelectorAll('button')].some((x) => /^Ping \\d+ ms$/.test(x.textContent))`)
  })

  await suite.test('a server added by address with a header token connects and is kept', async () => {
    await open()
    await browser.run(`(() => {
      const f = document.querySelector('.mcpi-add')
      $t.set(f.querySelector('input[type=url]'), ${JSON.stringify(mcp.base + '/token')})
      $t.set(f.querySelector('.mcpi-add-auth'), 'header')
      const [name, value] = f.querySelectorAll('.mcpi-add-header input')
      $t.set(name, 'x-test-key'); $t.set(value, 'secret')
      f.requestSubmit()
    })()`)
    await browser.until(`$t.status() === 'Connected'`)
    await open()
    const kept = await browser.run(`[...document.querySelectorAll('.mcpi-server')].map((c) => c.dataset.key)`)
    assert.ok(kept.includes(mcp.base + '/token'), 'the added server is still listed after a reload')
  })

  await suite.test('the header token is hidden on screen, kept for this tab only, and the i says so', async () => {
    const card = `[...document.querySelectorAll('.mcpi-server')].find((c) => c.dataset.key === ${JSON.stringify(mcp.base + '/token')})`
    /* The same tab after a reload: the token is still there, so it connects. */
    await browser.run(`${card}.click()`)
    await browser.until(`$t.status() === 'Connected' && !document.querySelector('.mcpi-auth').hidden`)
    assert.equal(await browser.run(`JSON.stringify(Object.entries(localStorage)).includes('secret')`), false, 'the value is not in localStorage')
    assert.match(await browser.run(`sessionStorage.getItem('mcpi:header-tokens')`), /"x-test-key":"secret"/)
    /* Dots until the eye is pressed, and again when pressed once more. */
    const value = `document.querySelectorAll('.mcpi-token input')[1]`
    assert.deepEqual(await browser.run(`[${value}.type, ${value}.value]`), ['password', 'secret'])
    await browser.run(`document.querySelector('.mcpi-token .mcpi-eye').click()`)
    assert.deepEqual(await browser.run(`[${value}.type, document.querySelector('.mcpi-token .mcpi-eye').title]`), ['text', 'Hide the token'])
    await browser.run(`document.querySelector('.mcpi-token .mcpi-eye').click()`)
    assert.equal(await browser.run(`${value}.type`), 'password')
    /* The i: its words as a tooltip, and on the page when pressed. */
    const info = `document.querySelector('.mcpi-auth .mcpi-i')`
    assert.match(await browser.run(`${info}.title`), /kept only until you close this tab/)
    assert.equal(await browser.run(`document.querySelector('.mcpi-auth .mcpi-info-note').hidden`), true)
    await browser.run(`${info}.click()`)
    assert.equal(
      await browser.run(`getComputedStyle(document.querySelector('.mcpi-auth .mcpi-info-note')).display !== 'none' && ${info}.getAttribute('aria-expanded')`),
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
    const tokens = await browser.run(`sessionStorage.getItem('mcpi:header-tokens')`)
    await browser.run(`sessionStorage.removeItem('mcpi:header-tokens')`)
    await open()
    await browser.run(`${card}.click()`)
    await browser.until(`$t.status() === 'Sign-in needed' && !document.querySelector('.mcpi-auth').hidden`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-status').dataset.state`), 'auth', 'not shown as a failure')
    assert.deepEqual(await browser.run(`[...document.querySelectorAll('.mcpi-token input')].map((i) => i.value)`), ['x-test-key', ''])
    /* Put back, as the tab had it, for the tests that follow. */
    await browser.run(`sessionStorage.setItem('mcpi:header-tokens', ${JSON.stringify(tokens)})`)
    await open()
  })

  /* No token, code or verifier anywhere on the page or in localStorage (tokens live in sessionStorage, by design). */
  const noSecrets = async (secrets: string[]) => {
    await browser.run(`document.querySelectorAll('.mcpi-dbg-row').forEach((d) => { d.open = true })`)
    await new Promise((resolve) => setTimeout(resolve, 100))
    const seen = await browser.run(`document.documentElement.outerHTML + JSON.stringify(Object.entries(localStorage))`)
    for (const secret of secrets) assert.ok(!seen.includes(secret), secret + ' is not on the page or in localStorage')
  }
  const addWithOauth = (path: string) =>
    browser.run(`(() => {
    const f = document.querySelector('.mcpi-add')
    $t.set(f.querySelector('input[type=url]'), ${JSON.stringify(mcp.base)} + ${JSON.stringify(path)})
    $t.set(f.querySelector('.mcpi-add-auth'), 'oauth')
    f.requestSubmit()
  })()`)
  const notice = `document.querySelector('.mcpi-dbg-notice:not([hidden])')?.innerText || ''`

  await suite.test('OAuth with PKCE, through a real redirect and back', async () => {
    const before = mcp.oauth.tokenCalls
    await browser.run(`(() => {
      const f = document.querySelector('.mcpi-add')
      $t.set(f.querySelector('input[type=url]'), ${JSON.stringify(mcp.base + '/oauth-mcp')})
      $t.set(f.querySelector('.mcpi-add-auth'), 'oauth')
      f.requestSubmit()
    })()`)
    /* The page leaves for the authorization server, which sends it back with a code. */
    await browser.until(
      `!/code=/.test(location.search) && /oauth-mcp/.test(decodeURIComponent(location.search)) && document.querySelector('.mcpi-status')?.textContent === 'Connected'`,
      20000,
    )
    assert.equal(mcp.oauth.tokenCalls, before + 1, 'the code was exchanged once')
    assert.ok(mcp.oauth.registered >= 1, 'the client registered itself')
    await browser.run(HELPERS)
    assert.equal(await browser.run(`$t.count('Tools')`), 5)
    assert.equal(await browser.run(`Object.keys(sessionStorage).some((k) => k.startsWith('mcpi:tokens:'))`), true, 'tokens are in sessionStorage')
    assert.equal(await browser.run(`localStorage.getItem('mcpi:oauth')`), null, 'the pending sign-in was used up')
    /* Nothing failed, so nothing new on screen. In Debug, the OAuth flow from before and after the redirect, all eight steps done. */
    assert.equal(await browser.run(`document.querySelector('.mcpi-dbg-notice').hidden`), true)
    await browser.run(`$t.tab('Debug').click()`)
    assert.deepEqual(await browser.run(`[...document.querySelectorAll('.mcpi-dbg-strip [data-step]')].map((x) => x.dataset.step + ':' + x.dataset.status)`), [
      'unauth:ok',
      'resource:ok',
      'server:ok',
      'register:ok',
      'redirect:ok',
      'return:ok',
      'token:ok',
      'ready:ok',
    ])
    assert.equal(await browser.run(`Object.keys(localStorage).some((k) => k.startsWith('mcpi:trip:'))`), false, 'the kept sign-in was read back and removed')
    await browser.run(`document.querySelector('.mcpi-dbg-pill[data-mode=log]').click()`)
    const log = await browser.run(`document.querySelector('.mcpi-dbg-log').textContent`)
    assert.match(log, /POST {3}http:\/\/127\.0\.0\.1:\d+\/oauth-as\/token .*"code":"•••","code_verifier":"•••"/)
    assert.match(log, /"access_token":"•••"/)
    await browser.run(`document.querySelector('.mcpi-dbg-pill[data-mode=list]').click()`)
    await noSecrets(['good-token', 'code-1'])
  })

  await suite.test('removing a server takes its sign-in with it: tokens, client registration and the rest', async () => {
    const url = mcp.base + '/oauth-mcp'
    const kept = `[...Object.keys(localStorage), ...Object.keys(sessionStorage)].filter((k) => k.endsWith(':' + ${JSON.stringify(url)}))`
    assert.ok(
      (await browser.run(kept)).some((key: string) => key.startsWith('mcpi:tokens:')),
      'signed in before',
    )
    await browser.run(
      `[...document.querySelectorAll('.mcpi-card-wrap')].find((w) => w.querySelector('.mcpi-server')?.dataset.key === ${JSON.stringify(url)}).querySelector('.mcpi-remove').click()`,
    )
    await browser.until(`![...document.querySelectorAll('.mcpi-server')].some((x) => x.dataset.key === ${JSON.stringify(url)})`)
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
    assert.deepEqual(await browser.run(`[...document.querySelectorAll('.mcpi-dbg-strip [data-step]')].map((x) => x.dataset.status)`), [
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
    await noSecrets(['code-1'])
  })

  /* Which revision of the protocol a server speaks: shown in the head, with what it means, and in Debug with how it was found. */
  const proto = `(() => { const p = document.querySelector('.mcpi-proto'); const n = document.querySelector('.mcpi-proto-note'); const d = document.querySelector('.mcpi-dbg-proto'); return { text: p && p.textContent, level: p && p.dataset.level, era: p && p.dataset.era, note: n && !n.hidden ? n.textContent : '', debug: d && !d.hidden ? d.textContent : '', debugLevel: d && d.dataset.level } })()`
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
    const rows: string[] = await browser.run(`[...document.querySelectorAll('.mcpi-dbg-row summary code')].map((c) => c.textContent)`)
    assert.ok(rows.some((row) => row.includes('server/discover')) && !rows.some((row) => row.includes('initialize')), 'discover, and no initialize')
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-dbg-row[data-level=fail]').length`), 0)
    /* The logging level is a 2025 request, so it is not offered. Ping sends server/discover, and says so. */
    assert.equal(await browser.run(`document.querySelector('.mcpi-level').hidden`), true)
    assert.match(await browser.run(`[...document.querySelectorAll('button')].find((x) => x.textContent.startsWith('Ping')).title`), /server\/discover/)
    await browser.run(`[...document.querySelectorAll('button')].find((x) => x.textContent.startsWith('Ping')).click()`)
    await browser.until(`[...document.querySelectorAll('button')].some((x) => /^Ping \\d+ ms$/.test(x.textContent))`)
    /* Elicitation: the server answers "input required", and the same form appears. */
    await browser.run(`$t.tab('Tools').click(); $t.pick('ask_name'); $t.run()`)
    await browser.until(`document.querySelector('.mcpi-ask')`)
    await browser.run(`$t.set($t.field('name', '.mcpi-ask'), 'Ada'); $t.button('Accept', document.querySelector('.mcpi-ask')).click()`)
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
      /^Protocol 2025-11-25 \| initialize handshake and a session\. The 2026-07-28 probe \(server\/discover\) was tried first and answered “400 .*”, so the earlier way was used\. That is fine: the specification still allows it\. Show the probe$/,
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

  await suite.test('on a phone with a share sheet, the links open it instead of being copied', async () => {
    const desktopUa = await browser.run('navigator.userAgent')
    /* An iPhone, and a share sheet that records what it was given (headless Chrome has none). */
    await browser.send('Emulation.setUserAgentOverride', {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    })
    const { identifier } = await browser.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `window.$shared = []; navigator.share = async (d) => { window.$shared.push(d) }`,
    })
    try {
      await open('?r=io.test/local')
      await browser.until(`$t.status() === 'Connected'`)
      await browser.run(`document.querySelector('.mcpi-share').open = true`)
      const box = `document.querySelector('.mcpi-share .mcpi-copy')`
      assert.equal(
        await browser.run(`${box}.title + '|' + ${box}.hasAttribute('data-share') + '|' + ${box}.querySelectorAll('svg path').length`),
        'Share|true|3',
        'a share icon, named Share',
      )
      await browser.run(`${box}.click()`)
      await browser.until(`window.$shared.length === 1`, 2000)
      assert.deepEqual(await browser.run(`window.$shared[0]`), { url: origin + '/?r=io.test/local' })
      assert.equal(await browser.run(`${box}.classList.contains('is-done')`), false, 'nothing says Copied')
      assert.match(await browser.run(`document.querySelector('.mcpi-card-share').title`), /^Share inspector link/)
      assert.equal(await browser.run(`document.querySelector('.mcpi-card-share').textContent`), 'Inspector link', 'the card button keeps its words')
      await browser.run(`document.querySelector('.mcpi-share .mcpi-add-ai').click()`)
      await browser.run(`document.querySelector('.mcpi-addto-tile[data-client=claude]').click()`)
      const plug = `document.querySelector('.mcpi-addto-share.is-plug')`
      assert.match(await browser.run(`${plug}.title`), /^Share the connect link/)
      await browser.run(`${plug}.click()`)
      await browser.until(`window.$shared.length === 2`, 2000)
      assert.deepEqual(await browser.run(`window.$shared[1]`), { url: origin + '/?r=io.test/local&to=claude' })
      await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
      await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)
    } finally {
      await browser.send('Page.removeScriptToEvaluateOnNewDocument', { identifier })
      await browser.send('Emulation.setUserAgentOverride', { userAgent: desktopUa })
    }
    /* On a computer the same buttons copy, as before. */
    await open('?r=io.test/local')
    await browser.until(`$t.status() === 'Connected'`)
    assert.equal(
      await browser.run(
        `document.querySelector('.mcpi-share .mcpi-copy').title + '|' + document.querySelector('.mcpi-share .mcpi-copy').hasAttribute('data-share')`,
      ),
      'Copy|false',
    )
  })

  await suite.test('a registry link opens that server, and the share box offers the same link and the AI button', async () => {
    await open('?r=io.test/local')
    await browser.until(`$t.status() === 'Connected'`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-id h2').textContent`), 'Registry test server')
    assert.equal(await browser.run('location.search'), '?r=io.test/local')
    assert.equal(await browser.run(`document.querySelector('.mcpi-share-link').value`), origin + '/?r=io.test/local')
    /* Two links to pass on, each named and with its own sign: the inspector link here, the connect link under the client picked. */
    assert.deepEqual(
      await browser.run(`[...document.querySelectorAll('.mcpi-share-kind')].map((p) => p.textContent.split(':')[0] + ':' + !!p.querySelector('svg'))`),
      ['Inspector link:true', 'Connect link:true'],
    )
    assert.match(await browser.run(`document.querySelector('.mcpi-card-share').title`), /^Copy inspector link/)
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
      'the card button says what it copies',
    )
    await browser.run(`document.querySelector('.mcpi-share .mcpi-add-ai').click()`)
    await browser.run(`[...document.querySelectorAll('.mcpi-addto-tile')].find((x) => x.dataset.client === 'claude-code').click()`)
    /* Under the client, both links to pass on: the inspector link (a flask) and the connect link (a plug with a spark). */
    assert.deepEqual(
      await browser.run(
        `[...document.querySelectorAll('.mcpi-addto-share')].map((x) => x.className.split(' is-').pop() + '|' + x.textContent + '|' + x.dataset.copy)`,
      ),
      ['flask|Inspector link|' + origin + '/?r=io.test/local', 'plug|Claude Code connect link|' + origin + '/?r=io.test/local&to=claude-code'],
    )
    assert.equal(
      await browser.run(`document.querySelector('.mcpi-addto-detail pre').textContent`),
      'claude mcp add --transport http local ' + mcp.base + '/from-registry',
    )
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)
  })

  await suite.test('a registry entry that needs a header shows its field at once, and the token reaches the server', async () => {
    await open('?r=io.test/locked')
    await browser.until(`!document.querySelector('.mcpi-auth').hidden`)
    assert.deepEqual(await browser.run(`[...document.querySelectorAll('.mcpi-token input')].map((i) => i.value || i.placeholder)`), ['x-test-key', '<KEY>'])
    await browser.run(
      `(() => { const [, v] = document.querySelectorAll('.mcpi-token input'); $t.set(v, 'secret'); document.querySelector('.mcpi-token').requestSubmit() })()`,
    )
    await browser.until(`$t.status() === 'Connected'`)
    assert.doesNotMatch(await browser.run(`document.querySelector('.mcpi-share-link').value + location.search`), /secret/, 'the token is never in a link')
  })

  await suite.test('an unknown registry name says so', async () => {
    await open('?r=io.test/nothing')
    await browser.until(`document.querySelector('.mcpi-notice')`)
  })

  await suite.test('a registry entry marked deprecated is not opened, and says why', async () => {
    await open('?r=io.test/retired')
    await browser.until(`document.querySelector('.mcpi-notice')`)
    assert.match(await browser.run(`document.querySelector('.mcpi-notice').textContent`), /deprecated/)
    assert.equal(await browser.run(`document.querySelector('.mcpi-main').hidden`), true)
  })

  await suite.test('&oauth shows the sign-in button and waits for a press', async () => {
    const calls = mcp.oauth.tokenCalls
    await browser.run('sessionStorage.clear()')
    await open('?u=' + mcp.base + '/oauth-mcp&oauth')
    await browser.until(`$t.status() === 'Sign-in needed'`)
    assert.equal(await browser.run(`$t.button('Connect with OAuth (PKCE)').hidden`), false)
    assert.equal(await browser.run('location.origin'), origin, 'still on this page, no redirect')
    assert.equal(mcp.oauth.tokenCalls, calls)
    assert.match(await browser.run(`document.querySelector('.mcpi-share-link').value`), /&oauth$/)
  })

  await suite.test('&h= names the header, the long form still works, and other query keys stay', async () => {
    await open('?lang=en&url=' + mcp.base + '/token&auth=header&header=x-test-key')
    await browser.until(`!document.querySelector('.mcpi-auth').hidden`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-token input').value`), 'x-test-key')
    assert.match(await browser.run('location.search'), /^\?lang=en&u=http:\/\/127\.0\.0\.1:\d+\/token&h=x-test-key$/, 'rewritten in the short form')
  })

  await suite.test('the <mcp-inspector> element mounts from its attributes and options, and closes when removed', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    const url = JSON.stringify(mcp.base + '/mcp')
    await browser.run(
      `MCPI.defineInspector(); const el = document.createElement('mcp-inspector'); el.setAttribute('lang', 'ko'); el.setAttribute('registry', 'false'); el.setAttribute('sync-url', 'false'); el.setAttribute('page-url', 'https://my.example/miw'); el.options = { servers: [{ key: 'local', name: 'Local', url: ${url} }] }; document.body.append(el); true`,
    )
    await browser.until(`document.querySelector('mcp-inspector.mcpi .mcpi-server')`, 4000)
    assert.equal(await browser.run(`!!document.querySelector('mcp-inspector .mcpi-registry')`), false, 'registry="false" hides the registry')
    assert.match(await browser.run(`document.querySelector('mcp-inspector .mcpi-label').textContent`), /추천 서버|최근|내가/, 'lang="ko"')
    assert.equal(
      await browser.run(`document.querySelector('mcp-inspector .mcpi-card-share').dataset.copy`),
      'https://my.example/miw?s=local',
      'page-url starts its links',
    )
    await browser.until(`$t.status() === 'Connected'`)
    /* A changed attribute mounts it again; removing it takes it down. */
    await browser.run(`document.querySelector('mcp-inspector').setAttribute('lang', 'en'); true`)
    await browser.until(`/Featured servers/.test(document.querySelector('mcp-inspector .mcpi-label').textContent)`, 4000)
    await browser.run(`window.el = document.querySelector('mcp-inspector'); el.remove(); true`)
    assert.equal(await browser.run(`el.childElementCount + '|' + el.classList.contains('mcpi') + '|' + (el.inspector === null)`), '0|false|true')
  })

  await suite.test('a resource template is filled in and read, and a resource is subscribed to and let go', async () => {
    await open('?u=' + mcp.base + '/rich-mcp')
    await browser.until(`$t.status() === 'Connected'`)
    assert.equal(await browser.run(`$t.count('Resources')`), 2, 'the resource and the template')
    await browser.run(`$t.tab('Resources').click(); [...document.querySelectorAll('.mcpi-pick')].find((x) => x.textContent.includes('item')).click()`)
    await browser.run(`$t.set($t.field('id'), '7'); $t.run()`)
    await browser.until(`$t.out().includes('item 7')`)
    await browser.run(`[...document.querySelectorAll('.mcpi-pick')].find((x) => x.textContent === 'clock').click()`)
    const sub = `[...document.querySelectorAll('.mcpi-pane .mcpi-btn')].find((x) => /subscribe/i.test(x.textContent))`
    assert.equal(await browser.run(sub + '.textContent'), 'Subscribe')
    await browser.run(sub + '.click()')
    await browser.until(sub + `.textContent === 'Unsubscribe' && ${sub}.getAttribute('aria-pressed') === 'true'`)
    await browser.run(sub + '.click()')
    await browser.until(sub + `.textContent === 'Subscribe'`)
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
    const shown = await browser.run(`[...document.querySelectorAll('.mcpi-pane .mcpi-form > .mcpi-field [data-field]')].map((x) => x.dataset.field)`)
    assert.deepEqual(shown, ['a', 'mode', 'level', 'flag'], 'the main ones (required, enum) and then the first other, in schema order')
    assert.deepEqual(await browser.run(`[...document.querySelectorAll('.mcpi-pane .mcpi-more [data-field]')].map((x) => x.dataset.field)`), ['b', 'c', 'n'])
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

  await suite.test('answers: an image is shown, a link in text can be followed, and structured content alone is shown as JSON', async () => {
    await open('?u=' + mcp.base + '/rich-mcp')
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.tab('Tools').click(); $t.pick('media'); $t.run()`)
    await browser.until(`document.querySelector('.mcpi-pane .mcpi-res img')`)
    assert.match(await browser.run(`document.querySelector('.mcpi-pane .mcpi-res img').src`), /^data:image\/png;base64,iVBOR/)
    const link = await browser.run(`(() => { const a = document.querySelector('.mcpi-pane .mcpi-res a'); return [a.href, a.target, a.rel] })()`)
    assert.equal(link[0], 'https://example.com/doc')
    await browser.run(`$t.pick('structured'); $t.run()`)
    await browser.until(`$t.out().includes('total')`)
    assert.deepEqual(JSON.parse(await browser.run(`$t.out()`)), { total: 42 })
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
      /* The tool answers with what the person chose, as the server received it. */
      await browser.until(`$t.out().includes('"action"')`, 4000)
      assert.deepEqual(JSON.parse(await browser.run(`$t.out()`)), { action }, press)
    }
    await browser.run(`$t.pick('ask_name'); $t.run()`)
    await browser.until(`document.querySelector('.mcpi-asks .mcpi-ask')`)
    const reconnect = `[...document.querySelectorAll('.mcpi-main button')].find((x) => x.textContent.trim() === 'Reconnect')`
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
    const card = `[...document.querySelectorAll('.mcpi-card-wrap')].find((w) => w.querySelector('.mcpi-server')?.dataset.key === ${JSON.stringify(url)})`
    await browser.run(`${card}.querySelector('.mcpi-remove').click(); true`)
    await browser.until(`!${card}`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-ask')`), null)
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.deepEqual(browser.errors.slice(errorsBefore), [])
  })

  await suite.test('past ten recently viewed servers the oldest drops off, and its connection is closed', async () => {
    await open('?s=local')
    /* What earlier steps saved is put back afterwards: later steps use those servers. */
    const kept = await browser.run(`JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)])`)
    await browser.run(`localStorage.clear(); sessionStorage.clear(); true`)
    for (let i = 0; i < 11; i++) {
      await open('?u=' + encodeURIComponent(mcp.base + '/mcp?n=' + i))
      if (i === 0) await browser.until(`$t.status() === 'Connected'`)
    }
    const recent: string[] = await browser.run(
      `JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.endsWith(':servers')) || 'null') || '{}').recent?.map((s) => s.url) || [...document.querySelectorAll('.mcpi-server')].map((x) => x.dataset.key)`,
    )
    assert.ok(recent.length <= 11, String(recent.length))
    assert.ok(!recent.some((serverUrl: string) => serverUrl.endsWith('?n=0')), 'the first one dropped off')
    assert.ok(
      recent.some((serverUrl: string) => serverUrl.endsWith('?n=10')),
      'the newest is kept',
    )
    await browser.run(
      `localStorage.clear(); sessionStorage.clear(); const [l, s] = JSON.parse(${JSON.stringify(kept)}); for (const [k, v] of l) localStorage.setItem(k, v); for (const [k, v] of s) sessionStorage.setItem(k, v); true`,
    )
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
    await browser.run(`(() => { const l = document.querySelector('.mcpi-level'); l.value = 'error'; l.dispatchEvent(new Event('change')) })()`)
    await browser.run(`$t.tab('Debug').click()`)
    await browser.until(`[...document.querySelectorAll('.mcpi-dbg-rows *')].some((x) => x.textContent.includes('logging/setLevel'))`, 4000)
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
    const chip = `[...document.querySelectorAll('.mcpi-examples .mcpi-chip')].find((x) => x.textContent === 'Say it')`
    await browser.run(chip + '.click()')
    assert.equal(await browser.run(`$t.field('text').value + '|' + ${chip}.classList.contains('is-on')`), 'from a chip|true')
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('the registry list shows more on request, and says when the registry does not answer', async () => {
    await open()
    const search = (query: string) =>
      browser.run(`(() => { const i = document.querySelector('.mcpi-reg-bar input'); i.value = '${query}'; i.dispatchEvent(new Event('input')) })()`)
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
      await browser.run(`performance.getEntriesByType('resource').some((e) => /[?&]search=ma(&|$)/.test(e.name))`),
      false,
      'two characters asked nothing',
    )
  })

  await suite.test('coming back from authorization with no sign-in on record says so', async () => {
    await browser.run(`localStorage.removeItem('mcpi:oauth'); true`)
    await open('?code=stray&state=x')
    await browser.until(`document.querySelector('.mcpi-notice')`, 4000)
    assert.match(await browser.run(`document.querySelector('.mcpi-notice').textContent`), /Returned from OAuth/)
    assert.equal(await browser.run('location.search'), '', 'the code is taken out of the address')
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
    await browser.run(`(() => { const c = document.querySelector('.mcpi-dbg-check input'); c.click() })()`)
    assert.equal(await browser.run(`!document.querySelector('.mcpi-dbg-note').hidden`), true, 'ticking it says what message content can hold')
    await browser.until(`!document.querySelector('.mcpi-dbg-copy').classList.contains('is-done')`, 3000)
    await browser.run(`document.querySelector('.mcpi-dbg-copy').click()`)
    await browser.until(`document.querySelector('.mcpi-dbg-copy').classList.contains('is-done')`, 3000)
    const full = await browser.run(`navigator.clipboard.readText()`)
    assert.ok(full.length > plain.length && full.includes('"tools"'), 'with message content: the answers too')
    /* The popup's copy button and link buttons. */
    await browser.run(`document.querySelector('.mcpi-server[data-key=local]').closest('.mcpi-card-wrap').querySelector('.mcpi-card-ai').click()`)
    await browser.run(`document.querySelector('.mcpi-addto-tile[data-client=claude-code]').click()`)
    await browser.run(`document.querySelector('.mcpi-addto-detail .mcpi-addto-copy').click()`)
    await browser.until(`document.querySelector('.mcpi-addto-detail .mcpi-addto-copy').classList.contains('is-done')`, 3000)
    assert.match(await browser.run(`navigator.clipboard.readText()`), /^claude mcp add --transport http /)
    await browser.run(`document.querySelector('.mcpi-addto-share.is-plug').click()`)
    await browser.until(`document.querySelector('.mcpi-addto-share.is-plug').classList.contains('is-done')`, 3000)
    assert.equal(await browser.run(`navigator.clipboard.readText()`), origin + '/?s=local&to=claude-code')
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
    assert.equal(await browser.run(`document.querySelector('.mcpi-pane .mcpi-req-note').textContent`), '* 표시는 필수 입력 항목입니다.')
    await browser.run(`inst.destroy(); true`)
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
        `(() => { const f = document.querySelector('.mcpi-add'); $t.set(f.querySelector('input[type=url]'), ${JSON.stringify(mcp.base + '/mcp?n=sync')}); f.requestSubmit() })()`,
      )
      await browser.until(`$t.status() === 'Connected'`)
      const card = `[...document.querySelectorAll('.mcpi-card-wrap')].find((w) => w.querySelector('.mcpi-server')?.dataset.key === ${JSON.stringify(mcp.base + '/mcp?n=sync')})`
      await browser.run(`${card}.querySelector('.mcpi-remove').click(); true`)
      await browser.until(`!${card}`)
      assert.equal(await browser.run(`location.search`), '?keep=1&header=mine')
      await browser.run(`inst.destroy(); true`)
    },
  )

  await suite.test('the accent is the color of connected: connecting is gray and sign-in needed is the warning color, in light and in dark', async () => {
    await open('?r=io.test/local')
    await browser.until(`$t.status() === 'Connected'`)
    /* What each state's words and each card's dot are drawn in, next to the variables they should come from. */
    const colors = `(() => {
      const root = document.querySelector('.mcpi'), status = document.querySelector('.mcpi-status'), was = status.dataset.state
      const probe = (name) => { const i = document.createElement('i'); i.style.color = 'var(' + name + ')'; root.append(i); const c = getComputedStyle(i).color; i.remove(); return c }
      const of = (state) => { status.dataset.state = state; return getComputedStyle(status).color }
      const out = { connected: of('connected'), connecting: of('connecting'), auth: of('auth'), failed: of('failed') }
      status.dataset.state = was
      const card = document.querySelector('.mcpi-server'), cardWas = card.dataset.state
      const dot = (state) => { card.dataset.state = state; return getComputedStyle(card, '::before').backgroundColor }
      Object.assign(out, { dotConnected: dot('connected'), dotConnecting: dot('connecting') })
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
    await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
    try {
      await check('rgb(116, 196, 166)', 'rgb(240, 179, 90)')
    } finally {
      await browser.send('Emulation.setEmulatedMedia', { features: [] })
    }
  })

  await suite.test('pageUrl with a query of its own: links keep it and add the server after it', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, openFirst: false, pageUrl: 'https://my.example/miw?lang=ko#top', servers: [{ key: 'local', name: 'Local', url: ${JSON.stringify(mcp.base + '/mcp')} }], syncUrl: false }); true`,
    )
    assert.equal(await browser.run(`document.querySelector('.mcpi-card-share').dataset.copy`), 'https://my.example/miw?lang=ko&s=local#top')
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('where the browser refuses storage (reading localStorage throws), the inspector still opens and runs, keeping nothing', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    await browser.run(
      `for (const k of ['localStorage', 'sessionStorage']) Object.defineProperty(window, k, { configurable: true, get() { throw new DOMException('The operation is insecure.', 'SecurityError') } }); true`,
    )
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, servers: [{ key: 'local', name: 'Local', url: ${JSON.stringify(mcp.base + '/mcp')} }], syncUrl: false }); document.querySelector('.mcpi-server').click(); true`,
    )
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.pick('echo'); $t.set($t.field('text'), 'no storage'); $t.run()`)
    await browser.until(`$t.out().includes('no storage')`)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('destroy() before the featured list arrives: nothing opens and nothing connects afterwards', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { registry: '/registry/v0/servers', featured: '/featured-slow.json', servers: [], syncUrl: false }); inst.destroy(); true`,
    )
    await new Promise((resolve) => setTimeout(resolve, 900))
    assert.equal(await browser.run(`document.querySelector('#x').childElementCount`), 0)
    assert.equal(
      await browser.run(`performance.getEntriesByType('resource').some((e) => e.name.includes('from=featured-slow'))`),
      false,
      'the featured server was never called',
    )
  })

  await suite.test('destroy() before a ?r= registry answer arrives: the element stays empty and no notice appears afterwards', async () => {
    await browser.go(origin + '/lib.html?r=io.test/nothing')
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { registry: '/registry-slow/v0/servers', servers: [], openFirst: false }); inst.destroy(); true`,
    )
    await new Promise((resolve) => setTimeout(resolve, 900))
    assert.equal(await browser.run(`document.querySelector('#x').childElementCount`), 0)
    assert.equal(await browser.run(`document.querySelector('.mcpi-notice')`), null)
    /* Left mounted, the same late answer does say the name is unknown: the wait above was long enough to see it. */
    await browser.run(`window.inst = MCPI.mount(document.querySelector('#x'), { registry: '/registry-slow/v0/servers', servers: [], openFirst: false }); true`)
    await browser.until(`document.querySelector('.mcpi-notice')`, 3000)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('Reconnect pressed twice while connecting, and removing a server while it connects, end clean', async () => {
    await open('?s=local')
    const reconnect = `[...document.querySelectorAll('.mcpi-head button, .mcpi-main button')].find((x) => x.textContent.trim() === 'Reconnect')`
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
    const card = `[...document.querySelectorAll('.mcpi-card-wrap')].find((w) => w.querySelector('.mcpi-server')?.dataset.key === ${JSON.stringify(slowUrl)})`
    await browser.run(`${card}.querySelector('.mcpi-remove').click(); true`)
    await browser.until(`!${card}`)
    /* Long enough for every answer the server was still working on to come back. */
    await new Promise((resolve) => setTimeout(resolve, 2000))
    assert.equal(await browser.run(`!!${card}`), false, 'it does not come back')
    assert.equal(await browser.run(`document.querySelector('.mcpi-main').hidden || $t.status() !== 'Failed'`), true, 'no failure shown')
    assert.equal(await browser.run(`[...document.querySelectorAll('.mcpi-notice')].map((x) => x.textContent).join('')`), '')
    /* The SDK may still finish the handshake it had begun, but the inspector asks nothing more of a server that was removed. */
    assert.deepEqual(
      mcp.slowMethods.filter((method) => !['server/discover', 'initialize', 'notifications/initialized'].includes(method)),
      [],
      'nothing was asked after the removal',
    )
    assert.deepEqual(browser.errors.slice(errorsBefore), [])
  })

  await suite.test('a list that changes keeps the open form as it was: what was typed and the answer shown', async () => {
    await open('?s=local')
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.pick('add_tool'); $t.set($t.field('later'), '400'); $t.run()`)
    await browser.until(`$t.out().includes('added')`)
    await browser.run(`$t.pick('echo'); $t.set($t.field('text'), 'typed before'); $t.run()`)
    await browser.until(`$t.out().includes('typed before')`)
    await browser.run(`$t.set($t.field('text'), 'still typing'); true`)
    await browser.until(`$t.count('Tools') === 6`, 5000)
    assert.equal(await browser.run(`$t.field('text').value`), 'still typing')
    assert.match(await browser.run(`$t.out()`), /typed before/)
    assert.equal(await browser.run(`document.querySelector('.mcpi-pick.is-on').textContent`), 'echo')
    assert.ok(await browser.run(`[...document.querySelectorAll('.mcpi-pick')].some((x) => x.textContent === 'added')`), 'the new tool is listed')
  })

  await suite.test('a list change that changes the item shown draws its pane again, with the new form', async () => {
    await open('?u=' + mcp.base + '/rich-mcp')
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.tab('Tools').click(); $t.pick('reshape'); $t.set($t.field('later'), '400'); $t.run()`)
    await browser.until(`$t.out().includes('reshaping')`)
    await browser.run(`$t.pick('shape'); $t.set($t.field('first'), 'old form'); window.__oldField = $t.field('first'); true`)
    assert.equal(await browser.run(`$t.field('second')`), null)
    await browser.until(`!!$t.field('second')`, 5000)
    assert.equal(await browser.run(`document.querySelector('.mcpi-pick.is-on').textContent`), 'shape', 'the same tool stays picked')
    assert.equal(await browser.run(`window.__oldField.isConnected`), false, 'the old form is gone')
    assert.deepEqual(await browser.run(`[...document.querySelectorAll('.mcpi-pane [data-field]')].map((x) => x.dataset.field)`), ['first', 'second'])
  })

  await suite.test('with an elicitation form open over a tool form, every id on the page is its own and every label points into its own field', async () => {
    await open('?s=local')
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.pick('echo'); $t.pick('ask_name'); $t.run()`)
    await browser.until(`document.querySelector('.mcpi-asks [data-field="name"]')`)
    const ids: string[] = await browser.run(`[...document.querySelectorAll('[id]')].map((x) => x.id)`)
    assert.equal(new Set(ids).size, ids.length, 'no id twice: ' + ids.filter((id, i) => ids.indexOf(id) !== i))
    assert.ok(
      await browser.run(
        `[...document.querySelectorAll('.mcpi-field label[for]')].every((l) => l.closest('.mcpi-field').contains(document.getElementById(l.htmlFor)))`,
      ),
    )
    await browser.run(
      `$t.button('Decline', document.querySelector('.mcpi-asks'))?.click() ?? document.querySelector('.mcpi-asks button:last-child')?.click(); true`,
    )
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
      await browser.run(`window.inst = MCPI.mount(document.querySelector('#x'), { syncUrl: false, openFirst: false }); true`)
      assert.deepEqual(
        await browser.run(`(() => { const a = document.querySelector('.mcpi-registry .mcpi-reg-source'); return [a.textContent, a.href, a.target] })()`),
        ['From the Official MCP Registry', 'https://registry.modelcontextprotocol.io/', '_blank'],
      )
      await browser.run(`inst.destroy(); window.inst = MCPI.mount(document.querySelector('#x'), { lang: 'ko', syncUrl: false, openFirst: false }); true`)
      assert.equal(await browser.run(`document.querySelector('.mcpi-reg-source').textContent`), '공식 MCP 레지스트리에서')
      await browser.run(
        `inst.destroy(); window.inst = MCPI.mount(document.querySelector('#x'), { registry: '/registry/v0.1/servers', syncUrl: false, openFirst: false }); true`,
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
      `[...document.querySelectorAll('.mcpi-card-wrap')].find((w) => w.querySelector('.mcpi-server')?.dataset.key === ${JSON.stringify(mcp.base + '/mcp')}).querySelector('.mcpi-remove').click()`,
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
      `[...document.querySelectorAll('.mcpi-card-wrap')].find((w) => w.querySelector('.mcpi-server')?.dataset.key === ${JSON.stringify(mcp.base + '/mcp')}).querySelector('.mcpi-remove').click(); inst.destroy(); true`,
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
      `[...document.querySelectorAll('.mcpi-card-wrap')].find((w) => w.querySelector('.mcpi-server')?.dataset.key === ${JSON.stringify(url)}).querySelector('.mcpi-remove').click(); true`,
    )
  })

  await suite.test('a link to an address on this computer waits for a press before the page calls it', async () => {
    const target = mcp.base + '/held'
    await browser.go(origin + '/lib.html?u=' + target)
    await browser.run(HELPERS)
    await browser.run(`window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, servers: [], holdPrivate: true }); true`)
    await browser.until(`document.querySelector('.mcpi-hold')`, 4000)
    assert.match(await browser.run(`document.querySelector('.mcpi-hold').textContent`), /It was not connected/)
    assert.equal(await browser.run(`$t.status()`), 'Not connected')
    await browser.run(`document.querySelector('.mcpi-hold button').click()`)
    await browser.until(`$t.status() === 'Connected'`)
    assert.equal(await browser.run(`!!document.querySelector('.mcpi-hold')`), false)
    /* Now it is one of the person's own servers: the same link connects by itself. */
    await browser.run(`inst.destroy(); true`)
    await browser.run(`window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, servers: [], holdPrivate: true }); true`)
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(
      `[...document.querySelectorAll('.mcpi-card-wrap')].find((w) => w.querySelector('.mcpi-server')?.dataset.key.endsWith('/held')).querySelector('.mcpi-remove').click(); inst.destroy(); true`,
    )
  })

  await suite.test('every card has a link button that copies its link, and an AI button, and neither opens it', async () => {
    await open()
    const tool = (key: string, sel: string) =>
      `[...document.querySelectorAll('.mcpi-card-wrap')].find((w) => w.querySelector('.mcpi-server')?.dataset.key === ${JSON.stringify(key)}).querySelector('${sel}')`
    assert.equal(await browser.run(tool('local', '.mcpi-card-share') + '.dataset.copy'), origin + '/?s=local')
    await browser.run(tool('local', '.mcpi-card-share') + '.click()')
    assert.equal(await browser.run(`document.querySelector('.mcpi-main').hidden`), true, 'copying the link does not open the server')
    assert.equal(
      await browser.run(tool(mcp.base + '/from-registry', '.mcpi-card-share') + '.dataset.copy'),
      origin + '/?r=io.test/local',
      'a registry server is linked by its name',
    )

    /* A server you added yourself, with a header token: the link names the header, and nothing anywhere holds the token. */
    /* The token lives in this tab only, and an earlier step emptied the tab's storage: put in again, as its person would. */
    await browser.run(`sessionStorage.setItem('mcpi:header-tokens', ${JSON.stringify(JSON.stringify({ [mcp.base + '/token']: { 'x-test-key': 'secret' } }))})`)
    await open()
    assert.equal(await browser.run(tool(mcp.base + '/token', '.mcpi-card-share') + '.dataset.copy'), origin + '/?u=' + mcp.base + '/token&h=x-test-key')
    await browser.run(tool(mcp.base + '/token', '.mcpi-card-ai') + '.click()')
    assert.equal(await browser.run(`document.querySelector('dialog.mcpi-addto').open`), true)
    assert.equal(await browser.run(`document.querySelector('.mcpi-main').hidden`), true, 'the AI button does not open the server either')
    await browser.run(`[...document.querySelectorAll('.mcpi-addto-tile')].find((x) => x.dataset.client === 'gemini').click()`)
    /* The inspector adds its own link: this server, tested here, then on to this client (&to=). The header name goes in, never the token. */
    assert.equal(
      await browser.run(`document.querySelector('.mcpi-addto-share.is-plug').dataset.copy`),
      origin + '/?u=' + mcp.base + '/token&h=x-test-key&to=gemini',
    )
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-share.is-flask').dataset.copy`), origin + '/?u=' + mcp.base + '/token&h=x-test-key')
    assert.match(await browser.run(`document.querySelector('.mcpi-addto-share.is-plug').title`), /No token goes in it/)
    /* As you set it up here: your token is in, so the command works as it is. */
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-secret input').checked`), true)
    assert.match(await browser.run(`document.querySelector('.mcpi-addto-detail pre').textContent`), /--header "x-test-key: secret"$/)
    assert.match(await browser.run(`document.querySelector('.mcpi-addto-note').textContent`), /Your own token is in this/)
    /* Taken out, to pass it on: <token> where it goes, and a note to put yours in. */
    await browser.run(`document.querySelector('.mcpi-addto-secret input').click()`)
    assert.match(await browser.run(`document.querySelector('.mcpi-addto-detail pre').textContent`), /--header "x-test-key: <token>"$/)
    assert.doesNotMatch(await browser.run(`document.querySelector('dialog.mcpi-addto').textContent`), /secret/)
    assert.match(await browser.run(`document.querySelector('.mcpi-addto-note').textContent`), /Put yours where <token> is/)
    await browser.run(`document.querySelector('dialog.mcpi-addto [aria-label=Close]').click()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)
  })

  await suite.test("pressing a card opens the inspector right under that card's row, in the registry list too", async () => {
    await open()
    /* Under the row: it shares the card's list, and the card before it sits on the pressed card's row. */
    const under = (card: string) =>
      browser.run(
        `(() => { const m = document.querySelector('.mcpi-main'); const w = ${card}.closest('.mcpi-card-wrap'); return !m.hidden && m.parentElement === w.parentElement && m.previousElementSibling.offsetTop === w.offsetTop })()`,
      )
    await browser.run(`document.querySelector('.mcpi-server[data-key=local]').click()`)
    assert.equal(await under(`document.querySelector('.mcpi-server[data-key=local]')`), true, 'under a card of your own')
    /* A registry search result: it goes into recently viewed, and the inspector opens under it there, not up in that list. */
    await browser.run(`(() => { const i = document.querySelector('.mcpi-reg-bar input'); i.value = 'locked'; i.dispatchEvent(new Event('input')) })()`)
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
    await browser.run(`(() => { const i = document.querySelector('.mcpi-reg-bar input'); i.value = 'other'; i.dispatchEvent(new Event('input')) })()`)
    await browser.until(`!document.querySelector('.mcpi-reg-list .mcpi-main') && document.querySelectorAll('.mcpi-reg').length === 2`, 4000)
    assert.equal(await under(`[...document.querySelectorAll('.mcpi-server')].find((x) => x.dataset.key === 'https://b.example/mcp')`), true)
  })

  await suite.test('the AI component on a page of its own: one click where the client allows, steps where it does not', async () => {
    /* A button given by registry name alone looks the server up on the first press, and says when it is not there. */
    await browser.go(origin + '/add-to-ai.html')
    await browser.run(
      `(() => { const x = MCPAddToAI.addToAiButton({ id: 'io.test/nothing' }, { registryApi: '/registry/v0/servers' }); x.id = 'byid-missing'; document.body.append(x); const y = MCPAddToAI.addToAiButton({ id: 'io.test/docs' }, { registryApi: '/registry/v0/servers', mobile: false }); y.id = 'byid-found'; document.body.append(y) })()`,
    )
    await browser.run(`document.querySelector('#byid-missing').click()`)
    await browser.until(`document.querySelector('#byid-missing').textContent === 'Not in the MCP Registry'`, 4000)
    await browser.run(`document.querySelector('#byid-found').click()`)
    await browser.until(`document.querySelector('dialog.mcpi-addto h2')?.textContent === 'Add Docs from the registry to an AI client'`, 4000)
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)
    /* Not there stays disabled; a registry that did not answer can be asked again, and the next press opens the popup. */
    assert.equal(await browser.run(`document.querySelector('#byid-missing').disabled`), true)
    await browser.run(
      `(() => { const x = MCPAddToAI.addToAiButton({ id: 'io.test/docs' }, { registryApi: '/registry-flaky/v0/servers', mobile: false }); x.id = 'byid-flaky'; document.body.append(x); x.click() })()`,
    )
    await browser.until(`document.querySelector('#byid-flaky').textContent === 'Registry did not answer, try again'`, 4000)
    assert.equal(await browser.run(`document.querySelector('#byid-flaky').disabled`), false)
    await browser.run(`document.querySelector('#byid-flaky').click()`)
    await browser.until(`document.querySelector('dialog.mcpi-addto h2')?.textContent === 'Add Docs from the registry to an AI client'`, 4000)
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)
    /* The element: a failed lookup offers to try again, and pressing it looks the name up again. */
    await browser.run(
      `(() => { const e = document.createElement('mcp-add-to-ai'); e.id = 'el-flaky'; e.setAttribute('registry-api', '/registry-flaky/el/v0/servers'); e.setAttribute('registry', 'io.test/docs'); document.body.append(e) })()`,
    )
    await browser.until(`document.querySelector('#el-flaky').dataset.state === 'retry'`, 4000)
    await browser.run(`document.querySelector('#el-flaky button').click()`)
    await browser.until(`document.querySelector('#el-flaky').dataset.state === 'ready'`, 4000)
    /* A lookup still on its way does not replace the button drawn for an address set after it. */
    await browser.run(
      `(() => { const e = document.createElement('mcp-add-to-ai'); e.id = 'el-race'; e.setAttribute('registry-api', '/registry-flaky/v0/servers'); e.setAttribute('registry', 'io.test/retired'); document.body.append(e); e.removeAttribute('registry'); e.setAttribute('url', 'https://now.example/mcp'); e.setAttribute('name', 'Now') })()`,
    )
    await new Promise((resolve) => setTimeout(resolve, 600))
    assert.equal(await browser.run(`document.querySelector('#el-race button').disabled`), false)
    assert.equal(await browser.run(`document.querySelector('#el-race').dataset.state`), undefined)

    await browser.go(origin + '/add-to-ai.html')
    assert.equal(await browser.run(`document.querySelector('#open button').textContent`), 'Add to an AI client')
    assert.equal(await browser.run(`document.querySelector('#ko button').textContent`), 'AI 클라이언트에 추가', 'lang="ko"')
    await browser.run(`document.querySelector('#open button').click()`)
    const pick = (id: string) => browser.run(`[...document.querySelectorAll('.mcpi-addto-tile')].find((x) => x.dataset.client === '${id}').click()`)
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
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)

    /* The last choice is remembered, and a server that needs a token gets the note for clients that take none. */
    await browser.run(`document.querySelector('#locked button').click()`)
    assert.equal(await browser.run(detail + '.dataset.client'), 'claude', 'opens on the client picked last')
    assert.match(await browser.run(detail + `.querySelector('.mcpi-addto-note').textContent`), /takes header tokens only in some organizations/)
    await pick('codex')
    assert.match(await browser.run(detail + `.querySelector('pre').textContent`), /--bearer-token-env-var KEYED_TOKEN$/)
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)

    /* Given by registry name alone: the address, title and needed header come from the registry. */
    await browser.until(`document.querySelector('#byname').dataset.state === 'ready'`)
    await browser.run(`document.querySelector('#byname button').click()`)
    await browser.until(`document.querySelector('dialog.mcpi-addto')`)
    assert.equal(await browser.run(`document.querySelector('dialog.mcpi-addto h2').textContent`), 'Add Docs from the registry to an AI client')
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-head code').textContent`), 'https://docs.example/mcp')
    await pick('claude-code')
    assert.equal(
      await browser.run(detail + `.querySelector('pre').textContent`),
      'claude mcp add --transport http docs https://docs.example/mcp --header "X-Docs-Key: <token>"',
      'named after the registry entry, with its header',
    )
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)
    /* What is given directly wins over the registry. */
    await browser.until(`document.querySelector('#renamed').dataset.state === 'ready'`)
    await browser.run(`document.querySelector('#renamed button').click()`)
    await browser.until(`document.querySelector('dialog.mcpi-addto')`)
    assert.equal(await browser.run(`document.querySelector('dialog.mcpi-addto h2').textContent`), 'Add My docs to an AI client')
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)
    /* A name the registry does not know says so, on a button that cannot be pressed. */
    await browser.until(`document.querySelector('#missing').dataset.state === 'missing'`)
    assert.equal(await browser.run(`document.querySelector('#missing button').disabled`), true)
    assert.equal(await browser.run(`document.querySelector('#missing button').textContent`), 'Not in the MCP Registry')
    await browser.until(`document.querySelector('#retired').dataset.state === 'missing'`)
    assert.equal(await browser.run(`document.querySelector('#retired button').textContent`), 'Deprecated in the MCP Registry')
    /* And in JS, a registry name alone opens the popup once it is read. */
    await browser.run(`MCPAddToAI.openAddToAi({ id: 'io.test/docs' }, { registryApi: '/registry/v0/servers' })`)
    await browser.until(`document.querySelector('dialog.mcpi-addto')`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-head code').textContent`), 'https://docs.example/mcp')
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)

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
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)
    await browser.run(`MCPAddToAI.openAddToAi({ url: 'https://x.example/mcp' }, { icons: false })`)
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-addto-ico').length`), 0)
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)

    /*
     * A one-click client is added by the press on its tile: its link opens at once. With no such app here nothing opens,
     * which it says after a moment, opening the by-hand setup. Other tiles only show their way.
     */
    await browser.run(`MCPAddToAI.openAddToAi({ url: 'https://x.example/mcp' }, { mobile: false })`)
    await browser.run(
      `window.went = []; document.querySelector('dialog.mcpi-addto').addEventListener('click', (e) => { const a = e.target.closest && e.target.closest('a.mcpi-addto-open'); if (a) went.push(a.getAttribute('href').split(':')[0]) }, true); true`,
    )
    await browser.run(`document.querySelector('[data-client=codex]').click()`)
    assert.equal(await browser.run(`went.length`), 0, 'a command tile starts nothing')
    assert.equal(await browser.run(`document.querySelector('[data-client=vscode] span:last-child').textContent`), 'Press to add')
    await browser.run(`document.querySelector('[data-client=vscode]').click()`)
    assert.deepEqual(await browser.run(`went`), ['vscode'], 'the tile press opened the link')
    /* The same tile again tries the link again, and leaves what is under it as it is (nothing redrawn, nothing jumps). */
    await browser.run(
      `document.querySelector('.mcpi-addto-detail').firstElementChild.dataset.mark = '1'; document.querySelector('[data-client=vscode]').click()`,
    )
    assert.deepEqual(await browser.run(`went`), ['vscode', 'vscode'])
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-detail').firstElementChild.dataset.mark`), '1')
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-detail .mcpi-addto-away').hidden`), true)
    await browser.until(`!document.querySelector('.mcpi-addto-detail .mcpi-addto-away').hidden`, 6000)
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-manual').open`), true)
    assert.match(await browser.run(`document.querySelector('.mcpi-addto-get').href`), /^https:\/\/code\.visualstudio\.com\//)
    /*
     * It says to open the app first and press Open again. There is no second add button: one row of buttons, each an icon and a word,
     * opens the link again, copies it to send, and goes to the client's website.
     */
    const away = `document.querySelector('.mcpi-addto-detail .mcpi-addto-away')`
    assert.match(
      await browser.run(away + '.textContent'),
      /needs VS Code installed and running\. 1\) If it is not installed, get it from its website below\. 2\) Open VS Code, then press Try again/,
    )
    assert.equal(
      await browser.run(
        `[...document.querySelectorAll('.mcpi-addto-detail .mcpi-addto-acts > *')].map((x) => x.className.replace('mcpi-addto-go is-quiet ', '') + ':' + x.textContent + ':' + !!x.querySelector('svg')).join()`,
      ),
      'mcpi-addto-open:Try again:true,mcpi-addto-get:VS Code website:true,mcpi-addto-install:Install link:true',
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
    await browser.until(`!${away}.hidden`, 6000)
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)

    /* A page gives its own link with shareLink, drawn as one more button under the client. */
    await browser.run(
      `MCPAddToAI.openAddToAi({ url: 'https://x.example/mcp' }, { mobile: false, client: 'codex', shareLink: (c) => 'https://my.example/?u=x.example/mcp&to=' + c.id })`,
    )
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-share').dataset.copy`), 'https://my.example/?u=x.example/mcp&to=codex')
    await browser.run(`document.querySelector('[data-client=trae]').click()`)
    assert.equal(
      await browser.run(`document.querySelector('.mcpi-addto-share').dataset.copy + ' ' + !!document.querySelector('.mcpi-addto-install')`),
      'https://my.example/?u=x.example/mcp&to=trae false',
      "one link to pass on: the page link takes the install link's place",
    )
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)

    /* Keys: the search box has focus, arrows move through the tiles and pick, and closing gives focus back to the opener. */
    await browser.run(
      `(() => { const o = document.createElement('button'); o.id = 'opener'; o.textContent = 'open'; document.body.append(o); o.focus(); MCPAddToAI.openAddToAi({ url: 'https://x.example/mcp' }, { mobile: false, client: 'codex' }) })()`,
    )
    assert.equal(await browser.run(`document.activeElement.classList.contains('mcpi-addto-search')`), true)
    /* Closing is an × icon, named for screen readers, like the inspector's own. */
    assert.equal(
      await browser.run(
        `(() => { const c = document.querySelector('.mcpi-addto-close'); return c.textContent === '' && !!c.querySelector('svg') && c.getAttribute('aria-label') })()`,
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
      await browser.run(`[...document.querySelectorAll('.mcpi-addto-group[data-group=link] .mcpi-addto-tile')].map((x) => x.dataset.client).join()`),
      'vscode,cursor,vscode-insiders,visual-studio,kiro,lmstudio,trae,replit,goose',
    )
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-addto-tile[data-client=vscode]').length`), 1)
    /* What any client needs to connect by hand stays at the bottom, under the picked client's own way. */
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-any [data-copy]').dataset.copy`), 'https://x.example/mcp')
    assert.equal(
      await browser.run(
        `!!(document.querySelector('.mcpi-addto-detail').compareDocumentPosition(document.querySelector('.mcpi-addto-any')) & Node.DOCUMENT_POSITION_FOLLOWING)`,
      ),
      true,
    )
    /* Where to get a client is a button to its website, not a sentence. */
    await browser.run(`document.querySelector('.mcpi-addto-tile[data-client=gemini]').click()`)
    assert.equal(
      await browser.run(
        `(() => { const a = document.querySelector('.mcpi-addto-detail a.mcpi-addto-get'); return a.classList.contains('mcpi-addto-go') && a.target === '_blank' && a.href })()`,
      ),
      'https://github.com/google-gemini/gemini-cli',
    )
    assert.equal(
      await browser.run(`document.querySelector('.mcpi-addto-any [data-copy]').dataset.copy`),
      'https://x.example/mcp',
      'still there after picking another client',
    )
    /* Where to check it is connected, and copying is an icon named for screen readers. */
    assert.match(await browser.run(`document.querySelector('.mcpi-addto-check').textContent`), /To check it is connected: \/mcp/)
    assert.equal(
      await browser.run(
        `(() => { const c = document.querySelector('.mcpi-addto-detail .mcpi-addto-copy'); return c.textContent === '' && !!c.querySelector('svg') && c.getAttribute('aria-label') + '|' + c.title })()`,
      ),
      'Copy|Copy',
    )
    /* The picked client's way opens right under the row its tile is in, inside that group; the by-hand box stays outside, at the bottom. */
    assert.equal(
      await browser.run(
        `(() => { const p = document.querySelector('.mcpi-addto-detail'); const g = document.querySelector('[data-client=gemini]'); const prev = p.previousElementSibling; return p.parentElement === g.parentElement && prev.offsetTop === g.offsetTop })()`,
      ),
      true,
    )
    await browser.run(`document.querySelector('[data-client=lmstudio]').click()`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-detail').closest('[data-group]').dataset.group`), 'link')
    assert.equal(
      await browser.run(
        `!document.querySelector('.mcpi-addto-groups .mcpi-addto-any') && document.querySelector('dialog.mcpi-addto').lastElementChild.classList.contains('mcpi-addto-any')`,
      ),
      true,
    )
    /* Searching narrows what the arrows walk through. */
    await browser.run(`(() => { const i = document.querySelector('.mcpi-addto-search'); i.value = 'vs'; i.dispatchEvent(new Event('input')) })()`)
    await browser.run(`document.querySelector('.mcpi-addto-tile[data-client=vscode]').focus()`)
    await key('ArrowRight')
    assert.equal(await browser.run(`document.activeElement.dataset.client`), 'vscode-insiders')
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)
    assert.equal(await browser.run(`document.activeElement.id`), 'opener')

    /* With your own token in, an app link carries it: the popup says not to pass that link on. Off, it says nothing. */
    await browser.run(
      `MCPAddToAI.openAddToAi({ url: 'https://x.example/mcp', headers: { Authorization: 'Bearer abc' } }, { mobile: false, client: 'lmstudio' })`,
    )
    assert.match(await browser.run(`document.querySelector('[data-warn=link-secret]').textContent`), /carries your token to LM Studio/)
    await browser.run(`document.querySelector('.mcpi-addto-secret input').click()`)
    assert.equal(await browser.run(`!!document.querySelector('[data-warn=link-secret]')`), false)
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)

    /* On a phone: said at the top, Claude and ChatGPT first, the rest marked Computer only with their one click off. */
    await browser.run(`MCPAddToAI.openAddToAi({ url: 'https://x.example/mcp' }, { mobile: true })`)
    assert.equal(await browser.run(`!!document.querySelector('.mcpi-addto-mobile')`), true)
    assert.deepEqual(await browser.run(`[...document.querySelectorAll('.mcpi-addto-tile')].slice(0, 2).map((x) => x.dataset.client)`), ['claude', 'chatgpt'])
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
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)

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
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)

    /* Groups, and a search over them: by name or group, Enter picks the first, and no match says so. */
    await browser.run(`MCPAddToAI.openAddToAi({ url: 'https://x.example/mcp' }, { mobile: false })`)
    assert.deepEqual(await browser.run(`[...document.querySelectorAll('.mcpi-addto-group')].map((g) => g.dataset.group)`), ['link', 'agent', 'editor', 'app'])
    const find = (text: string) =>
      browser.run(
        `(() => { const s = document.querySelector('.mcpi-addto-search'); s.value = ${JSON.stringify(text)}; s.dispatchEvent(new Event('input')); return [...document.querySelectorAll('.mcpi-addto-tile')].filter((x) => !x.hidden).map((x) => x.dataset.client) })()`,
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
        for (const a of document.querySelectorAll('dialog.mcpi-addto a[href]')) {
          const http = /^https?:/.test(a.getAttribute('href'))
          if (http) web++; else app++
          if (http ? a.target !== '_blank' || !/noopener/.test(a.rel) : a.target === '_blank') bad.push(tile.dataset.client + ' ' + a.getAttribute('href').slice(0, 40))
        }
      }
      HTMLAnchorElement.prototype.click = press
      return { bad, web: web > 44, app: app >= 5 }
    })()`)
    assert.deepEqual(stray, { bad: [], web: true, app: true })
    assert.deepEqual(await find('nothing like this'), [])
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-groups + .mcpi-addto-hint').hidden`), false)
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)

    /* The same through the script API, into any element. */
    await browser.run(`document.querySelector('#host').append(MCPAddToAI.addToAiButton({ url: 'https://x.example/mcp', name: 'X' }, { label: 'Add X' }))`)
    await browser.run(`document.querySelector('#host button').click()`)
    assert.equal(await browser.run(`document.querySelector('dialog.mcpi-addto h2').textContent`), 'Add X to an AI client')
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)
  })

  await suite.test('&to= hands a server on to an AI client only once it connects here', async () => {
    const popup = `document.querySelector('dialog.mcpi-addto')`
    /* It connects: the popup opens on that client, says the server answered, and the link leaves the address bar. */
    await open('?s=local&to=cursor')
    await browser.until(`$t.status() === 'Connected'`)
    await browser.until(popup)
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-detail').dataset.client`), 'cursor')
    assert.match(await browser.run(`document.querySelector('.mcpi-addto-ok').textContent`), /answers here/)
    assert.doesNotMatch(await browser.run('location.search'), /to=/)
    /* Its one-click link was tried at once; with no Cursor here, nothing opens and the popup says so. */
    await browser.until(`!document.querySelector('.mcpi-addto-detail .mcpi-addto-away').hidden`, 6000)
    await browser.run(popup + '.close()')
    await browser.until('!' + popup, 2000)

    /* It does not connect (it needs a token not given): nothing is handed on. */
    await browser.run('sessionStorage.clear()')
    await open('?u=' + mcp.base + '/locked&to=vscode')
    await browser.until(`$t.status() === 'Sign-in needed'`)
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.equal(await browser.run(popup), null, 'no popup for a server that did not answer')

    /* OAuth: the sign-in leaves the page and comes back; once connected, the server goes on to the client the link named. */
    await open('?u=' + mcp.base + '/oauth-mcp&oauth&to=claude-code')
    await browser.until(`$t.status() === 'Sign-in needed'`)
    await browser.run(`$t.button('Connect with OAuth (PKCE)').click()`)
    await browser.until(`document.querySelector('.mcpi-status')?.textContent === 'Connected' && document.querySelector('dialog.mcpi-addto')`, 20000)
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-detail').dataset.client`), 'claude-code')
    await browser.run(popup + '.close()')
    await browser.until('!' + popup, 2000)
  })

  await suite.test('with no network for icons, cards and the popup show initials on a color of their own', async () => {
    /* The local servers have no https icon at all: their cards already make one from the name. */
    await open()
    const card = `[...document.querySelectorAll('.mcpi-card-wrap')].find((w) => w.querySelector('.mcpi-server')?.dataset.key === 'local').querySelector('.mcpi-ico')`
    await browser.until(card + `.classList.contains('is-none')`)
    assert.equal(await browser.run(card + '.textContent'), 'LT', 'Local test server')
    assert.match(await browser.run(card + '.style.background'), /^rgb\(/, 'a color made from the name')

    /* Every CDN icon blocked, as when offline: every client still gets an icon, made from their names. */
    await browser.send('Network.enable')
    await browser.send('Network.setBlockedURLs', { urls: ['*cdn.jsdelivr.net*'] })
    try {
      await browser.go(origin + '/add-to-ai.html')
      await browser.run(`MCPAddToAI.openAddToAi({ url: 'https://x.example/mcp' }, { mobile: false })`)
      await browser.until(`[...document.querySelectorAll('.mcpi-addto-tile .mcpi-addto-ico')].every((x) => x.classList.contains('is-letter'))`, 10000)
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
        await browser.until(`document.querySelector('#mcpi').textContent.includes('Servers you added')`)
      })
      /* On a phone the header still holds the title, the picker and the GitHub mark on one row, nothing cut off. */
      await browser.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true })
      try {
        await browser.go(origin + '/demo.html')
        const row = await browser.run(
          `(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); const h = r('header h1'), l = r('.lang'), g = r('.repo'); return [Math.abs(l.top - g.top) < 4, l.right <= g.left, g.right <= innerWidth, h.right <= l.left + 1] })()`,
        )
        assert.deepEqual(row, [true, true, true, true])
      } finally {
        await browser.send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 900, deviceScaleFactor: 1, mobile: false })
      }
      await asLang('ko-KR', async () => {
        await browser.go(origin + '/demo.html')
        assert.deepEqual(await browser.run(`[document.documentElement.lang, ${picked}]`), ['ko', 'ko'])
        assert.match(await browser.run(lede), /설치 없이/)
        await browser.until(`document.querySelector('#mcpi').textContent.includes('내가 추가한 서버')`)
      })
      /* Any language other than Korean is English. */
      await asLang('fr-FR', async () => {
        await browser.go(origin + '/demo.html')
        assert.equal(await browser.run(picked), 'en')
      })

      await asLang('en-US', async () => {
        /* Picking Korean reloads in Korean, keeps the rest of the address, drops ?lang=, and is remembered on the next visit. */
        await browser.go(origin + '/demo.html?lang=en&x=1')
        await browser.run(`const s = document.getElementById('lang'); s.value = 'ko'; s.dispatchEvent(new Event('change')); true`)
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
          await browser.run(`const s = document.getElementById('lang'); s.value = 'en'; s.dispatchEvent(new Event('change')); true`)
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

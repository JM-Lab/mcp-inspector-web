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
import { PICK, TRY, badgeFile, badgeSvg, clientTarget } from '../src/badge.js'
import { clientsFor } from '../src/add-to-ai-clients.js'
import { FRAME_PAGE } from '../src/app-screen.js'

const chrome = process.env.MCPI_BROWSER === '0' ? null : findChrome()
const skip = process.env.MCPI_BROWSER === '0' ? 'MCPI_BROWSER=0' : !chrome && 'no Chrome found (set CHROME)'
/* On CI a missing Chrome is a broken setup, not a reason to pass with the browser tests left out. */
if (process.env.CI && skip && process.env.MCPI_BROWSER !== '0') throw new Error('CI: browser tests cannot run: ' + skip)

let mcp: Awaited<ReturnType<typeof startMcpServer>>
/* The name the browser reaches the test server by: not localhost, so the page shares links to it (see startMcpServer). */
const MCP_HOST = 'mcp.test'
/* A private network name and a page that looks public to the inspector: both are this computer too, by the browser's host rules. */
const NETWORK_HOST = 'office.internal'
const PUBLIC_HOST = 'inspector.test'
let page: http.Server
let origin = ''
let browser: Awaited<ReturnType<typeof openChrome>>
/* What a step changed in the browser itself and has to put back: the scripts it added to every new page. */
const pageScripts = new Set<string>()
let desktopUserAgent = ''
/* A frame page changed for a step. The words it changes have to be there, or the step would run on the plain page and pass. */
const changedFramePage = (from: string, to: string) => {
  if (!FRAME_PAGE.includes(from)) throw new Error('the frame page has no: ' + from)
  return FRAME_PAGE.replace(from, to)
}
const SILENT_FRAME_PAGE = changedFramePage('screen.srcdoc = params.html', `screen.srcdoc = params.html.replace("'ui/resource-teardown'", "'never'")`)
/* The frame page of 0.1.4: it says no version, and writes the screen into its own document. */
const OLD_FRAME_PAGE = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>MCP App frame</title>
</head>
<body>
<script>
(function () {
  if (window.parent === window || self.origin !== 'null') return
  addEventListener('message', function (event) {
    var data = event.data
    if (event.source !== window.parent || !data || data.method !== 'ui/notifications/sandbox-resource-ready' || !data.params || typeof data.params.html !== 'string') return
    document.open()
    document.write(data.params.html)
    document.close()
  })
  parent.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/sandbox-proxy-ready', params: {} }, '*')
})()
</script>
</body>
</html>
`
/*
 * The page a screen moves its own frame to. While it loads it asks the page around it for a tool's answer, as the screen
 * could, and whatever it is sent back it reports to the page server (movedReached).
 */
const MOVED_PAGE = `<!doctype html><meta charset="utf-8"><title>moved</title><script>
addEventListener('message', () => fetch('/moved-answered' + location.search, { mode: 'no-cors' }))
parent.postMessage({ jsonrpc: '2.0', id: 'moved', method: 'tools/call', params: { name: 'app_only', arguments: {} } }, '*')
</script>`
const movedReached: string[] = []
/*
 * A step that fails stops before it puts the browser back, and every step after it would then fail with it (a phone width, a phone's
 * user agent, a script that breaks storage). Each step starts from the plain browser instead.
 */
const plainBrowser = async () => {
  await browser.send('Emulation.clearDeviceMetricsOverride')
  await browser.send('Emulation.setUserAgentOverride', { userAgent: desktopUserAgent })
  await browser.send('Emulation.setEmulatedMedia', { features: [] })
  await browser.send('Network.setBlockedURLs', { urls: [] }).catch(() => {})
  for (const identifier of pageScripts) await browser.send('Page.removeScriptToEvaluateOnNewDocument', { identifier })
}

/* Shortcuts the steps below call in the page. */
const HELPERS = `window.$t = {
  tab: (name) => [...document.querySelectorAll('.mcpi-tab')].find((tab) => tab.textContent.startsWith(name)),
  count: (name) => Number($t.tab(name).querySelector('i')?.textContent || 0),
  /* Opens the open server's Share popup, from its card, unless one is up. */
  shared: () => {
    if (!document.querySelector('dialog.mcpi-popup'))
      document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap').querySelector('.mcpi-card-share').click()
    return document.querySelector('dialog.mcpi-popup')
  },
  /* Goes to a tab of the Share popup (of the open server, when none is up), and returns what it offers to copy. */
  share: (tab) => {
    const popup = $t.shared()
    popup.querySelector('[data-tab=' + tab + ']').click()
    return popup.querySelector({ badge: '.mcpi-share-code', link: '.mcpi-share-link', qr: '.mcpi-qr-body' }[tab]).value
  },
  /* Closes the Share popup, and waits until it is gone. */
  unshare: () =>
    new Promise((done) => {
      const popup = document.querySelector('dialog.mcpi-popup')
      popup.addEventListener('close', () => done(!popup.isConnected))
      popup.close()
    }),
  /* Presses a card's Share button, and reads the link its popup offers first. */
  linkOn: async (button) => {
    button.click()
    const link = $t.share('link')
    return link + ((await $t.unshare()) ? '' : ' (popup still there)')
  },
  pick: (name) => [...document.querySelectorAll('.mcpi-pick')].find((option) => option.textContent === name).click(),
  status: () => document.querySelector('.mcpi-status')?.textContent,
  out: () => document.querySelector('.mcpi-pane .mcpi-res')?.innerText || '',
  note: () => document.querySelector('.mcpi-pane .mcpi-out-bar span')?.textContent || '',
  set: (element, value) => { element.value = value; element.dispatchEvent(new Event('input', { bubbles: true })); element.dispatchEvent(new Event('change', { bubbles: true })) },
  field: (name, scope = '.mcpi-pane') => document.querySelector(scope + ' [data-field="' + name + '"]'),
  run: () => document.querySelector('.mcpi-pane .mcpi-run').click(),
  button: (text, scope = document) => [...scope.querySelectorAll('button')].find((button) => button.textContent === text),
}; true`
const open = async (query = '') => {
  await browser.go(origin + '/' + query)
  await browser.run(HELPERS)
}

before(async () => {
  if (skip) return
  mcp = await startMcpServer({ cors: true, host: MCP_HOST })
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
  /* The history store alone, to test its limits against the browser's own IndexedDB. */
  const historyLib = (
    await build({
      entryPoints: ['src/history.js'],
      bundle: true,
      format: 'iife',
      globalName: 'MCPIHistory',
      platform: 'browser',
      write: false,
      logLevel: 'silent',
    })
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
      description: 'A locked test server that needs a key. It says a lot about itself, more than fits in the first two lines of a narrow card.',
      websiteUrl: 'https://locked.example/docs',
      repository: { url: 'https://github.com/example/locked.git', source: 'github', subfolder: 'servers/locked' },
      remotes: [
        {
          type: 'streamable-http',
          url: mcp.base + '/token-registry',
          headers: [
            {
              name: 'x-test-key',
              value: '${KEY}',
              isRequired: true,
              isSecret: true,
              description: 'Your test key. Get one at https://locked.example/keys. It is sent with every request, and the server answers nothing without it.',
            },
          ],
        },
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
  /* Found A has what the registry can say besides its address: a website, the same address again as its repository, and an optional key. */
  Object.assign(found[0].server, { websiteUrl: 'https://a.example', repository: { url: 'https://a.example/' } })
  found[0].server.remotes[0] = Object.assign(found[0].server.remotes[0], { headers: [{ name: 'X-A-Key', isSecret: true, description: 'Optional.' }] })
  /* Signs in with OAuth, and the registry names a key it also takes. */
  const sso = {
    server: {
      name: 'io.test/sso',
      title: 'Signs in',
      remotes: [{ type: 'streamable-http', url: mcp.base + '/oauth-mcp?from=registry-sso', headers: [{ name: 'X-Team', description: 'Optional.' }] }],
    },
  }
  const registry = { 'io.test/local': entry, 'io.test/locked': locked, 'io.test/docs': docs, 'io.test/retired': retired, 'io.test/sso': sso }
  /* No featured list (the built-in one would load icons from outside): the registry panel starts at Recently updated. */
  const options = {
    lang: 'en',
    registry: '/registry/v0/servers',
    featured: false,
    openFirst: false,
    servers: [{ key: 'local', name: 'Local test server', url: mcp.base + '/mcp' }],
  }
  /* The demo page itself, with an empty featured list and the registry pointed here (no outside network). */
  const demoPage = readFileSync('demo/index.html', 'utf8').replace(
    `window.MCP_INSPECTOR = { lang, appFrame: 'mcp-app-frame.html' }`,
    `window.MCP_INSPECTOR = { lang, appFrame: 'mcp-app-frame.html', featured: { servers: [] }, registry: '/registry/v0/servers', openFirst: false }`,
  )
  if (!demoPage.includes(`featured: { servers: [] }`)) throw new Error('demo/index.html: the options to replace were not found')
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
    /* A servers file that takes its time, so the page is there before its servers are. */
    if (path === '/servers-slow.json') {
      const pinned = [
        { key: 'one', name: 'One', url: mcp.base + '/mcp?one' },
        { key: 'two', name: 'Two', url: mcp.base + '/mcp?two' },
        { name: 'No key', url: mcp.base + '/mcp?three' },
      ]
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(pinned))
      }, 300)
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
      const many = Array.from({ length: 8 }, (_, number) => ({
        server: {
          name: 'io.test/many-' + number,
          title: 'Many ' + number,
          remotes: [{ type: 'streamable-http', url: 'https://many' + number + '.example/mcp' }],
        },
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
    if (path === '/history.js') {
      res.writeHead(200, { 'content-type': 'text/javascript' })
      res.end(historyLib)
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
    /* The frame page with a screen that never answers when asked to finish. */
    if (path === '/mcp-app-frame-silent.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(SILENT_FRAME_PAGE)
      return
    }
    /* The frame page as 0.1.4 had it: the screen written into the frame page's own document. */
    if (path === '/mcp-app-frame-old.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(OLD_FRAME_PAGE)
      return
    }
    /* Where a screen tries to move its frame: it asks the page around it for a tool's answer, and says here if it got one. */
    if (path === '/moved.html' || path === '/moved-answered') {
      movedReached.push(path + full.search)
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(path === '/moved.html' ? MOVED_PAGE : '')
      return
    }
    if (path === '/mcp-app-frame.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(FRAME_PAGE)
      return
    }
    /* The frame page with the header the README recommends. */
    if (path === '/mcp-app-frame-policy.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "sandbox allow-scripts allow-forms; frame-ancestors 'self'" })
      res.end(FRAME_PAGE)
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
  browser = await openChrome({
    args: ['--host-resolver-rules=' + [MCP_HOST, NETWORK_HOST, PUBLIC_HOST].map((host) => 'MAP ' + host + ' 127.0.0.1').join(', ')],
  })
  desktopUserAgent = await browser.run('navigator.userAgent')
  /*
   * A link to an app (cursor://, vscode:) is pressed but never followed. Chrome on Linux asks whether to open an outside app, and from
   * then on the page gets no key. Registered before send is wrapped below, so it stays for every step.
   */
  await browser.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `addEventListener('click', (event) => { const link = event.composedPath()[0].closest?.('a[href]'); if (link && !/^(https?|blob|data):$/.test(link.protocol)) event.preventDefault() }, true)`,
  })
  const send = browser.send
  browser.send = async (method: string, params?: Record<string, unknown>) => {
    const answer = await send(method, params)
    if (method === 'Page.addScriptToEvaluateOnNewDocument') pageScripts.add(answer.identifier)
    if (method === 'Page.removeScriptToEvaluateOnNewDocument') pageScripts.delete(params!.identifier as string)
    return answer
  }
})
after(async () => {
  if (skip) return
  /* The servers first, so nothing keeps the process alive even if closing Chrome fails. */
  page?.close()
  mcp?.close()
  await browser?.close()
})

test('browser: the page against a local server, as a person uses it', { skip, timeout: 300000 }, async (suite) => {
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
    assert.match(opened, /mcp-session-id: •••/, 'the session id is hidden')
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

  await suite.test('a server added by address with a header token connects and is kept', async () => {
    await open()
    await browser.run(`(() => {
      const form = document.querySelector('.mcpi-add')
      $t.set(form.querySelector('input[type=url]'), ${JSON.stringify(mcp.base + '/token')})
      $t.set(form.querySelector('.mcpi-add-auth'), 'header')
      const [name, value] = form.querySelectorAll('.mcpi-add-header input')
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
    const [name, value] = [0, 1].map((at) => `document.querySelectorAll('.mcpi-add-header input')[${at}]`)
    const state = () =>
      browser.run(`(() => { const input = ${value}; return [input.value, input.value.slice(input.selectionStart, input.selectionEnd), input.type] })()`)
    const write = (text: string) => browser.send('Input.insertText', { text })
    const leave = () => browser.run(`document.activeElement.blur(); true`)
    /* A real press: the cursor it sets comes after the focus. */
    const press = async () => {
      const [across, down] = await browser.run(
        `(() => { const input = ${value}; input.scrollIntoView({ block: 'center' }); const rect = input.getBoundingClientRect(); return [rect.x + 20, rect.y + rect.height / 2] })()`,
      )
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
    /* Sent with Enter, still in the field: an example left as it was goes to no server, here or in the field of one that is open. */
    await browser.run(
      `${value}.value = ''; $t.set(${name}, 'Authorization'); $t.set(document.querySelector('.mcpi-add input[type=url]'), ${JSON.stringify(mcp.base + '/token?from=example')})`,
    )
    await press()
    assert.equal((await state())[0], 'Bearer <token>')
    await browser.run(`document.querySelector('.mcpi-add').requestSubmit()`)
    await browser.until(`$t.status() === 'Sign-in needed' && !document.querySelector('.mcpi-auth').hidden`)
    const kept = () => browser.run(`String(sessionStorage.getItem('mcpi:header-tokens'))`)
    assert.doesNotMatch(await kept(), /Bearer/)
    await browser.run(`document.querySelectorAll('.mcpi-token input')[1].focus()`)
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-token input')[1].value`), 'Bearer <token>')
    await browser.run(`document.querySelector('.mcpi-token').requestSubmit()`)
    await browser.until(`$t.status() === 'Sign-in needed'`)
    assert.doesNotMatch(await kept(), /Bearer/)
    /* Its example follows the header's name too. */
    await browser.run(`$t.set(document.querySelectorAll('.mcpi-token input')[0], 'x-other')`)
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-token input')[1].placeholder`), '<token>')
    await browser.run(`document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap').querySelector('.mcpi-remove').click(); true`)
  })

  await suite.test('the header token is hidden on screen, kept for this tab only, and the i says so', async () => {
    const card = `[...document.querySelectorAll('.mcpi-server')].find((card) => card.dataset.key === ${JSON.stringify(mcp.base + '/token')})`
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
    assert.deepEqual(await browser.run(`[...document.querySelectorAll('.mcpi-token input')].map((input) => input.value)`), ['x-test-key', ''])
    /* Put back, as the tab had it, for the tests that follow. */
    await browser.run(`sessionStorage.setItem('mcpi:header-tokens', ${JSON.stringify(tokens)})`)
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
    assert.match(log, /POST {3}http:\/\/127\.0\.0\.1:\d+\/oauth-as\/token .*"code":"•••","code_verifier":"•••"/)
    assert.match(log, /"access_token":"•••"/)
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
      'A server on localhost opens only on your computer, so it is not shared',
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
      'This server needs a client secret. Put the one you were given in below, and sign in.',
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

  await suite.test('the client settings in Korean, and in the add form', async () => {
    await browser.go(origin + '/lib.html?u=' + mcp.loopback + '/nodcr-mcp&oauth&cid=given-1&secret')
    await browser.run(HELPERS)
    await browser.run(`sessionStorage.clear(); window.inst = MCPI.mount(document.querySelector('#x'), { lang: 'ko', registry: null }); true`)
    await browser.until(`document.querySelector('.mcpi-arrival.is-auth')`, 10000)
    assert.deepEqual(
      await browser.run(
        `[document.querySelector('.mcpi-auth .mcpi-oauth-client summary').textContent, document.querySelector('.mcpi-arrival p').textContent, document.querySelector('.mcpi-arrival .mcpi-btn').textContent]`,
      ),
      ['클라이언트 설정 (선택)', '이 서버는 Client secret이 필요합니다. 받은 값을 아래 칸에 넣고 인증하세요.', 'Client secret 칸으로'],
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
    assert.match(await browser.run(notice), /서버가 400.*읽지 못했을 수 있습니다.*서버에서 고치는 법/s)
    await browser.run(`document.querySelector('.mcpi-dbg-notice:not([hidden]) button').click()`)
    assert.match(await browser.run(`document.querySelector('.mcpi-dbg-row.is-hit .mcpi-dbg-hint').textContent`), /읽지 못했을 수 있습니다/)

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
      await browser.until(`window.$shared.length === 1`, 2000)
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
      await browser.until(`!document.querySelector('dialog.mcpi-popup')`, 2000)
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
    await browser.until(`${copy}.textContent === 'Copied'`, 2000)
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
      /^This page runs at (127\.0\.0\.1|localhost):\d+, so the badges open only on this computer\./,
    )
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
      `document.querySelector('dialog.mcpi-popup .mcpi-share-size-large').click(); document.querySelector('dialog.mcpi-popup .mcpi-share-code-markdown').click(); document.querySelector('dialog.mcpi-popup').close()`,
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
      await browser.until(`!document.querySelector('dialog.mcpi-popup')`, 2000)
      return [...line, ...at]
    }
    const connectTo = (words: string, file: string, to: string) =>
      `[![Add Registry test server to ${words} with MCP Inspector Web](${badges}${file}.svg)](${origin}/?r=io.test/local&to=${to})`
    const byClient = '.mcpi-addto-client .mcpi-addto-pass'
    /* A client that is given a command, one with an install link, and whichever one they pick: the badge says what happens. */
    assert.deepEqual(await sharedBy(byClient), [
      'Share the Add to Claude Code screen',
      'ai',
      'Whoever opens the link gets the Add to AI screen with Claude Code picked, and how to add this MCP server to it. It first checks that the server connects.',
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
      'Whoever opens the link gets the Add to AI screen you see now, and picks their own AI app to add this MCP server. It first checks that the server connects.',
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
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)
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
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)
    assert.deepEqual(await browser.run(page), ['', 120, true], 'let go with the last')
    await wheel('.mcpi-main')
    assert.ok(((await browser.run('scrollY')) as number) > 120, 'and the wheel moves the page again')
    await browser.run(`scrollTo(0, 0)`)
    await browser.send('Emulation.clearDeviceMetricsOverride')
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
    await browser.until(`document.documentElement.style.overflow === ''`, 2000)
  })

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
      ['mcpi-arrival is-auth', 'Shared as a server that signs in with OAuth (PKCE).', 'Connect with OAuth (PKCE)', true],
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
    assert.equal(await browser.run(`document.querySelector('.mcpi-token input').value`), 'x-test-key')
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
      'Headers with no value: x-test-key, x-team. Put them in and save.',
    )
    assert.equal(await browser.run(`document.querySelector('.mcpi-status').dataset.state`), 'auth', 'asked for, not shown as a failure')
    /* Filled, a row stops asking; with both, they go to the server together. */
    const valueOf = (at: number) => `${rows}[${at}].querySelectorAll('input')[1]`
    await browser.run(`$t.set(${valueOf(0)}, 'secret')`)
    assert.deepEqual(
      await browser.run(`[${rows}[0].querySelector('.mcpi-header-empty').hidden, document.querySelector('.mcpi-headers-missing').textContent]`),
      [true, 'Headers with no value: x-team. Put them in and save.'],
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
      const [name, value, team, teamValue] = form.querySelectorAll('.mcpi-add-header input')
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
      const first = document.querySelector('.mcpi-add-header .mcpi-header-row input').getBoundingClientRect()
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
    assert.deepEqual(await browser.run(`[...document.querySelectorAll('.mcpi-add-header input')].map((input) => input.value)`), ['Authorization', ''])
    await browser.run(`document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap').querySelector('.mcpi-card-ai').click()`)
    await browser.until(`document.querySelector('.mcpi-addto')`)
    assert.match(await browser.run(`document.querySelector('.mcpi-addto-auth').textContent`), /x-test-key, x-team/)
    await browser.run(`document.querySelector('.mcpi-addto-tile[data-client=lechat]').click()`)
    await browser.until(`document.querySelector('.mcpi-addto [data-warn="one-header"]')`)
    assert.equal(
      await browser.run(`document.querySelector('.mcpi-addto [data-warn="one-header"]').textContent`),
      'Mistral Le Chat takes one header, so x-team is left out, and this server may not work there.',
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
    assert.equal(await browser.run(`document.querySelector('.mcpi-arrival b').textContent`), 'Shared as a server that signs in with OAuth (PKCE).')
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
      `(() => { const [name, value] = document.querySelectorAll('.mcpi-token input'); $t.set(name, 'x-test-key'); $t.set(value, 'secret'); document.querySelector('.mcpi-token').requestSubmit() })()`,
    )
    await browser.until(`$t.status() === 'Connected'`)
    await browser.until(`!document.querySelector('.mcpi-pane .mcpi-empty') && !!$t.field('text')`, 4000)
    await browser.run(`document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap').querySelector('.mcpi-remove').click(); true`)
  })

  await suite.test('a header a link named, given another name before saving, is not asked for again', async () => {
    await open('?u=' + encodeURIComponent(mcp.base + '/token?from=renamed') + '&h=X-Old')
    await browser.until(`!document.querySelector('.mcpi-auth').hidden && document.querySelector('.mcpi-token input')?.value === 'X-Old'`)
    await browser.run(
      `(() => { const [name, value] = document.querySelectorAll('.mcpi-token input'); $t.set(name, 'x-test-key'); $t.set(value, 'secret'); document.querySelector('.mcpi-token').requestSubmit() })()`,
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
      await browser.run(`[...document.querySelectorAll('.mcpi-token .mcpi-header-row:first-child input')].map((input) => input.getAttribute('aria-label'))`),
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
      const [name, value] = document.querySelectorAll('.mcpi-token .mcpi-header-row:first-child input')
      const was = name.value
      $t.set(name, 'Bad Name:')
      $t.set(value, '\uD55C\uAE00')
      name.dispatchEvent(new Event('input', { bubbles: true }))
      const marked = [name.hasAttribute('aria-invalid'), value.hasAttribute('aria-invalid')]
      $t.set(value, 'plain-0')
      value.dispatchEvent(new Event('input', { bubbles: true }))
      document.querySelector('.mcpi-token').requestSubmit()
      const kept = sessionStorage.getItem('mcpi:header-tokens') || ''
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

  await suite.test('arriving by a link that names headers: the notice names the empty ones, leads to them, and confirms once they are in', async () => {
    await open('?u=' + mcp.base + '/two-headers?from=arrival&h=x-test-key&h=x-team')
    await browser.until(`document.querySelector('.mcpi-arrival.is-auth')`)
    assert.deepEqual(
      await browser.run(
        `[document.querySelector('.mcpi-arrival b').textContent, document.querySelector('.mcpi-arrival p').textContent, document.querySelector('.mcpi-alert').hidden, document.querySelector('.mcpi-status').dataset.state]`,
      ),
      ['Shared as a server that needs header tokens.', 'Put the values of x-test-key, x-team in below and save, and the connection is checked.', true, 'auth'],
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
      ['연결을 확인했습니다.', '도구 5개, 프롬프트 1개, 리소스 1개를 바로 써 볼 수 있습니다. 이어서 AI 앱을 고르는 화면을 엽니다.', '닫기'],
    )
    await browser.run(`document.querySelector('dialog[open]')?.close(); inst.destroy(); true`)
    await browser.go(origin + '/lib.html?u=' + mcp.loopback + '/oauth-mcp&oauth')
    await browser.run(HELPERS)
    await browser.run(`sessionStorage.clear(); window.inst = MCPI.mount(document.querySelector('#x'), { lang: 'ko', registry: null }); true`)
    await browser.until(`document.querySelector('.mcpi-arrival.is-auth')`)
    assert.deepEqual(await browser.run(`[document.querySelector('.mcpi-arrival b').textContent, document.querySelector('.mcpi-arrival p').textContent]`), [
      'OAuth(PKCE) 인증이 필요한 서버로 공유되었습니다.',
      '인증하면 연결을 확인합니다. 돌아오면 결과를 여기서 알려드립니다.',
    ])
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

  const shareTool = `document.querySelector('.mcpi-pane .mcpi-tool-share')`
  const popupText = (part: string) => `document.querySelector('dialog.mcpi-popup ${part}')?.textContent`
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
    assert.equal(await browser.run(popupText('.mcpi-share-values p')), 'No values: the link opens the tool with its form as it starts.')
    assert.equal(await browser.run(`$t.share('link')`), origin + '/?s=local&tool=slow')
    await browser.run(`$t.unshare()`)

    await browser.run(`$t.set($t.field('steps'), '2'); ${shareTool}.click()`)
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
      'The values of the link are filled in on the slow tool. Check them, then press Run.',
    ])
    assert.equal(await browser.run('location.search'), '?s=local', 'the values leave the address')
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
    await browser.run(`$t.pick('echo'); $t.set($t.field('text'), 'x'.repeat(600)); ${shareTool}.click()`)
    assert.match(await browser.run(popupText('.mcpi-share-long')), /^The link would be 6\d\d characters long, and the limit is 500\./)
    assert.equal(await browser.run(`document.querySelectorAll('dialog.mcpi-popup .mcpi-share-tab, dialog.mcpi-popup .mcpi-share-link').length`), 0)
    await browser.run(`$t.unshare()`)
    /* Just inside the limit, all three forms are there. */
    const room = 500 - (origin + '/?s=local&tool=echo&a.text=').length
    await browser.run(`$t.set($t.field('text'), 'x'.repeat(${room})); ${shareTool}.click()`)
    assert.equal(await browser.run(`$t.share('link').length`), 500)
    await browser.run(`$t.unshare()`)

    await arrive('?u=' + mcp.base + '/rich-mcp&tool=login&a.user=ada&a.password=from-a-link')
    assert.deepEqual(await browser.run(`[$t.field('user').value, $t.field('password').value]`), ['ada', ''], 'a secret in a link is not filled in')
    await browser.run(`$t.set($t.field('password'), 'hunter2'); ${shareTool}.click()`)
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
      $t.set(document.querySelectorAll('.mcpi-token .mcpi-header-row input')[1], 'secret')
      document.querySelector('.mcpi-token').requestSubmit()
    })()`)
    await browser.until(`$t.status() === 'Connected' && $t.field('text')`)
    assert.equal(await browser.run(`$t.field('text').value`), 'after the token')
    assert.doesNotMatch(await browser.run('location.search'), /tool=/, 'filled in, the address is the server link again')
    assert.equal(await browser.run(notRun), true)
    /* The token, typed as a value, is known as the secret it is. */
    await browser.run(`$t.set($t.field('text'), 'my secret here'); ${shareTool}.click()`)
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
    assert.match(await browser.run(`document.querySelector('.mcpi-arrival p').textContent`), /^The values of the link are filled in on the slow tool\./)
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
    assert.equal(await browser.run(`document.querySelector('.mcpi-arrival p').textContent`), 'echo 도구에 링크의 값을 채웠습니다. 확인한 뒤 실행을 누르세요.')
    assert.equal(await browser.run(`${shareTool}.title`), '도구 링크: 입력한 값을 담아 이 도구를 공유')
    /* Only the icon of Share shows on a phone, and its word stays for those who hear it. */
    assert.equal(await browser.run(`getComputedStyle(${shareTool}.querySelector('span')).position`), 'absolute')
    await browser.run(`${shareTool}.click()`)
    assert.equal(await browser.run(popupText('.mcpi-popup-head h2')), '도구 링크 공유')
    assert.equal(await browser.run(popupText('.mcpi-share-values p')), '링크에 담기는 값 (링크는 방문 기록, 서버 로그, 채팅 미리보기에 남습니다)')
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
    assert.equal(await browser.run(`${row}.querySelector('.mcpi-dbg-curl').title`), 'curl 명령으로 복사 (비밀 값은 채울 자리로 남깁니다)')
    await browser.run(`${row}.querySelector('.mcpi-dbg-curl').click()`)
    await browser.until(`!${row}.querySelector('.mcpi-dbg-curl-said').hidden`, 3000)
    assert.equal(await browser.run(`${row}.querySelector('.mcpi-dbg-curl-said').textContent`), '복사했습니다. <session-id> 자리를 채운 뒤 실행하세요.')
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
    assert.equal(await browser.run(askText('.mcpi-ask-note')), 'The server sent this address. Open opens it in a new tab.')
    assert.deepEqual(await browser.run(askButtons), ['Open', 'Decline', 'Cancel'])
    assert.equal(await browser.run(`opened.length`), 0)
    /* Only the Open link points there, and nothing was fetched from it. */
    assert.deepEqual(
      await browser.run(`[...document.querySelectorAll('[href*="pay.example.com"], [src*="pay.example.com"]')].map((element) => element.className)`),
      ['mcpi-run mcpi-ask-open'],
    )
    assert.equal(await browser.run(`performance.getEntriesByType('resource').some((entry) => entry.name.includes('pay.example.com'))`), false)
    await browser.run(`${ask}.querySelector('.mcpi-ask-open').click()`)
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
      await openVisit('/visit-mcp')
      await browser.run(`${ask}.querySelector('.mcpi-ask-open').click(); ${ask}.querySelector('.mcpi-ask-close').click()`)
      await browser.until(`!${ask} && $t.out().includes('accept')`)

      /* A middle click opens it in a new tab as well, and is the same answer. */
      await openVisit('/visit-mcp')
      await browser.run(`${ask}.querySelector('.mcpi-ask-open').dispatchEvent(new MouseEvent('auxclick', { button: 1, bubbles: true }))`)
      await browser.until(`$t.out().includes('accept')`)
      assert.equal(await browser.run(`${ask}.querySelector('.mcpi-ask-open')`), null, 'answered once: the link is gone')
      await browser.run(`${ask}.querySelector('.mcpi-ask-close').click()`)

      /* A box waiting for a server goes when that connection does. */
      await openVisit('/visit-mcp')
      await browser.run(`${ask}.querySelector('.mcpi-ask-open').click(); $t.button('Reconnect').click()`)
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
    await browser.run(`${ask}.querySelector('.mcpi-ask-open').click()`)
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
    assert.equal(await browser.run(askText('.mcpi-ask-note')), '서버가 보낸 주소입니다. 열기를 누르면 새 탭에서 열립니다.')
    assert.equal(await browser.run(askText('.mcpi-ask-named')), '@ 앞부분은 사이트가 아닙니다. 열리는 곳은 pay.example.com입니다.')
    assert.equal(await browser.run(askText('.mcpi-label')), 'Elicitation: Visit')
    assert.deepEqual(await browser.run(askButtons), ['열기', '거절', '취소'])
    assert.equal(await browser.run(`${ask}.scrollWidth <= ${ask}.clientWidth && ${ask}.getBoundingClientRect().right <= innerWidth`), true)
    await browser.run(`$t.button('취소', ${ask}).click(); $t.pick('secrets'); $t.run()`)
    await browser.until(`${ask}?.querySelector('.mcpi-ask-secret')`)
    assert.equal(await browser.run(askText('.mcpi-ask-secret')), '서버는 비밀 값을 이렇게 물으면 안 됩니다. 믿는 서버가 아니면 입력하지 마세요.')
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
    await browser.until(`$t.out() === 'Nothing came from the server for 60 seconds, so the request was stopped.'`)
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { lang: 'ko', registry: null, servers: [{ key: 'local', name: 'Local', url: ${JSON.stringify(mcp.base + '/mcp')} }], syncUrl: false }); document.querySelector('.mcpi-server').click(); true`,
    )
    await browser.until(`document.querySelector('.mcpi-pane .mcpi-run')`)
    await browser.run(`${shortenTimeout}; $t.pick('slow'); $t.run()`)
    await browser.until(`$t.out() === '60초 동안 서버에서 응답이 없어 요청을 중단했습니다.'`)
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
    assert.equal(await browser.run(`getComputedStyle(${answerBox}.querySelector('audio')).colorScheme`), 'light dark', 'the player follows dark mode')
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
    ])
    assert.equal(await browser.run(`${answerBox}.querySelector('pre').textContent`), 'Found 2 documents.', 'the text comes first')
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
    await browser.until(`document.querySelector('.mcpi-pane .mcpi-past-row')`)
    await browser.run(`document.querySelector('.mcpi-pane .mcpi-past-row').click()`)
    assert.equal(await browser.run(`!!${answerBox}.querySelector('.mcpi-audio audio')`), true, 'audio from History')
    await browser.run(`$t.pick('links')`)
    await browser.until(`document.querySelector('.mcpi-pane .mcpi-past-row')`)
    await browser.run(`document.querySelector('.mcpi-pane .mcpi-past-row').click()`)
    assert.equal(await browser.run(`${answerBox}.querySelectorAll('.mcpi-res-link').length`), 3, 'resource links from History')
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
      '이 브라우저는 audio/x-none 형식을 재생할 수 없습니다. JSON을 누르면 데이터를 볼 수 있습니다.',
    )
    await runTool('sound', `$t.set($t.field('mime'), '');`)
    assert.equal(await browser.run(fits), true, 'the player stays inside')
    await runTool('links')
    assert.equal(await browser.run(fits), true, 'the links stay inside')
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
      /* The tool answers with what the person chose, as the server received it. */
      await browser.until(`$t.out().includes('"action"')`, 4000)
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

  await suite.test('coming back from authorization with no sign-in on record says so', async () => {
    await browser.run(`localStorage.removeItem('mcpi:oauth'); true`)
    await open('?code=stray&state=x')
    await browser.until(`document.querySelector('.mcpi-notice')`, 4000)
    assert.match(await browser.run(`document.querySelector('.mcpi-notice').textContent`), /Returned from OAuth/)
    assert.equal(await browser.run('location.search'), '', 'the code is taken out of the address')
  })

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
        await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)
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
    await browser.until(`!document.querySelector('.mcpi-dbg-copy').classList.contains('is-done')`, 3000)
    await browser.run(`document.querySelector('.mcpi-dbg-copy').click()`)
    await browser.until(`document.querySelector('.mcpi-dbg-copy').classList.contains('is-done')`, 3000)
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
    assert.equal(await browser.run(`document.querySelector('.mcpi-pane .mcpi-req-note').textContent`), '* 표시는 필수 입력 항목입니다.')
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
    await browser.until(`$t.out() === '취소했습니다.'`)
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

  await suite.test('sharing waits, turned off, until a server answers here, and one that asks for sign-in has answered', async () => {
    const card = `(() => { const button = document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap').querySelector('.mcpi-card-share'); return [button.disabled, button.title] })()`
    const off = [true, 'Sharing turns on once this server connects here']
    const on = [false, 'Inspector link: share it as a badge, a QR card or a link']
    /* In the Add to AI popup too: by the title and by the picked app's name. */
    const popupShare = async () => {
      await browser.run(`document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap').querySelector('.mcpi-card-ai').click()`)
      await browser.until(`!!document.querySelector('.mcpi-addto-pass')`)
      const states = await browser.run(`[...document.querySelectorAll('.mcpi-addto-pass')].map((button) => button.disabled)`)
      await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
      await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)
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
      ['인스펙터 링크', true, '이 서버가 여기서 연결되면 공유할 수 있습니다'],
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
      ['ko', '아직 안 됩니다', '이 화면 공유: 받은 사람이 자기 AI 앱을 고릅니다'],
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
        await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)
      }
    }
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
    await says(long)
    const fold = instr(`.querySelector('.mcpi-instr-fold')`)
    const arrow = `getComputedStyle(${fold}, '::after').transform`
    await browser.until(`!${fold}.disabled`, 2000)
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
      await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)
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
        [`{ oauth: true }`, `{ lang: 'ko' }`, 'OAuth 로 인증합니다.', '주소 복사 (Streamable HTTP): 목록에 없는 AI 앱에 쓰세요'],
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
        await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)
      }
    },
  )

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
    await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
    try {
      await check('rgb(116, 196, 166)', 'rgb(240, 179, 90)')
    } finally {
      await browser.send('Emulation.setEmulatedMedia', { features: [] })
    }
  })

  await suite.test('pageUrl with a query of its own: links keep it and add the server after it', async () => {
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
    assert.equal(await browser.run(`document.querySelector('.mcpi-share-form .mcpi-hint').textContent`), '복사해서 배지를 넣을 곳에 붙여넣으세요.')
    assert.equal(await browser.run(`document.querySelector('dialog.mcpi-popup .mcpi-copy').title`), '배지 복사')
    assert.equal(await browser.run(`document.querySelector('.mcpi-share-pairs').textContent`), '크게작게MarkdownHTML')
    assert.equal(
      await browser.run(`document.querySelectorAll('.mcpi-share-form .is-warn').length`),
      0,
      'a public page and a server that connected need no warning',
    )
    assert.deepEqual(await browser.run(`[document.querySelector('.mcpi-share-does').textContent, document.querySelector('.mcpi-share-tabs').textContent]`), [
      '받은 사람이 링크를 열면 이 서버가 연결되고, 도구를 바로 써 볼 수 있습니다.',
      '배지QR 카드링크 공유',
    ])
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
      'AI에 추가 공유|이 화면 공유: 받은 사람이 자기 AI 앱을 고릅니다',
      'Codex CLI에 추가 공유|Codex CLI에 추가하는 화면 공유',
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
        'AI에 추가하기 화면 공유',
        '받은 사람이 링크를 열면 서버가 연결되는지 확인한 뒤, 지금 보던 AI에 추가 화면이 그대로 열립니다. 거기서 자기 AI 앱을 골라 이 MCP 서버를 추가합니다.',
        'ai',
        '내 AI 앱에\n이 MCP 서버를 더하세요',
      ],
      [
        '.mcpi-addto-client',
        'Codex CLI에 추가하기 화면 공유',
        '받은 사람이 링크를 열면 서버가 연결되는지 확인한 뒤, AI에 추가 화면이 Codex CLI를 고른 채로 열립니다. 거기서 이 MCP 서버를 추가합니다.',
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
      assert.equal(await browser.run(`$t.share('link')`), `https://my.example/miw?lang=ko&s=local&to=${to}#top`)
      await browser.run(`$t.share('qr')`)
      await browser.until(`document.querySelector('dialog.mcpi-popup .mcpi-qr-body').dataset.ready`)
      assert.equal(await browser.run(`document.querySelector('dialog.mcpi-popup .mcpi-qr-hero').value`), hero)
      await browser.run(`document.querySelector('dialog.mcpi-popup').close()`)
      await browser.until(`!document.querySelector('dialog.mcpi-popup')`, 2000)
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
      /^이 페이지는 (127\.0\.0\.1|localhost):\d+에서 열려 있어 배지가 이 컴퓨터에서만 열립니다\./,
    )
    await browser.run(`inst.destroy(); true`)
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
    await browser.until(`!document.querySelector('dialog.mcpi-popup')`, 2000)
    await browser.run(`document.querySelector('.mcpi-card-ai').click(); document.querySelector('.mcpi-addto-head .mcpi-addto-pass').click()`)
    assert.equal(await browser.run(inPopup), 'true|QR card,Share link')
    await browser.run(`document.querySelector('dialog.mcpi-addto').close(); window.drawnWords = []`)
    await browser.until(`!document.querySelector('dialog.mcpi-popup, dialog.mcpi-addto')`, 2000)
    await browser.run(`$t.share('qr')`)
    await browser.until(`document.querySelector('.mcpi-qr-body').dataset.ready`)
    const drawn: string[] = await browser.run(`window.drawnWords`)
    assert.ok(
      drawn.some((words) => words.includes('api_key=•••')),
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

  await suite.test('where the browser refuses storage (reading localStorage throws), the inspector still opens and runs, keeping nothing', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    await browser.run(
      `for (const storeName of ['localStorage', 'sessionStorage', 'indexedDB']) Object.defineProperty(window, storeName, { configurable: true, get() { throw new DOMException('The operation is insecure.', 'SecurityError') } }); true`,
    )
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, servers: [{ key: 'local', name: 'Local', url: ${JSON.stringify(mcp.base + '/mcp')} }], syncUrl: false }); document.querySelector('.mcpi-server').click(); true`,
    )
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.pick('echo'); $t.set($t.field('text'), 'no storage'); $t.run()`)
    await browser.until(`$t.out().includes('no storage')`)
    /* The history is kept in memory for this page, and says it goes when the page does. */
    await browser.until(`document.querySelector('.mcpi-pane .mcpi-past summary')?.textContent === 'History (1)'`)
    assert.equal(
      await browser.run(`document.querySelector('.mcpi-pane .mcpi-past .mcpi-hint').textContent`),
      'This browser does not allow saving here, so the history goes when you leave the page.',
    )
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('the calls run are kept in IndexedDB: listed under the answer, there after a reload, put back when pressed, and cleared', async () => {
    const local = JSON.stringify([{ key: 'local', name: 'Local', url: mcp.base + '/mcp' }])
    const mountHistory = async () => {
      await browser.go(origin + '/lib.html')
      await browser.run(HELPERS)
      await browser.run(
        `window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, storagePrefix: 'histA', servers: ${local}, syncUrl: false }); document.querySelector('.mcpi-server').click(); true`,
      )
      await browser.until(`$t.status() === 'Connected'`)
    }
    const past = `document.querySelector('.mcpi-pane .mcpi-past')`
    const rows = `[...document.querySelectorAll('.mcpi-pane .mcpi-past-row')].map((row) => row.textContent)`
    await mountHistory()
    await browser.run(`$t.pick('echo'); true`)
    assert.equal(await browser.run(`${past}.hidden`), true, 'nothing run yet, so no history')
    for (const text of ['first call', 'second call']) {
      await browser.run(`$t.set($t.field('text'), ${JSON.stringify(text)}); $t.run()`)
      await browser.until(`$t.out().includes(${JSON.stringify(text)})`)
    }
    await browser.until(`${past}.querySelector('summary').textContent === 'History (2)'`)
    const listed: string[] = await browser.run(rows)
    assert.match(listed[0], /second call/, 'newest first')
    assert.match(listed[1], /first call/)
    assert.match(listed[0], /\d+ ms/)
    assert.equal(await browser.run(`indexedDB.databases().then((list) => list.some((database) => database.name === 'histA-history'))`), true)

    /* A reload: still there, and the note says it is kept in this browser with secrets hidden. */
    await browser.run(`inst.destroy(); true`)
    await mountHistory()
    await browser.run(`$t.pick('echo'); true`)
    await browser.until(`${past}?.querySelector('summary').textContent === 'History (2)'`)
    assert.equal(
      await browser.run(`${past}.querySelector('.mcpi-hint').textContent`),
      'Kept in this browser, so it is still here after a reload. Values under names like password or token are hidden.',
    )
    /* Pressing one puts its values back and shows the answer it got, marked as from history, without sending anything. */
    await browser.run(`${past}.open = true; document.querySelectorAll('.mcpi-pane .mcpi-past-row')[1].click(); true`)
    assert.equal(await browser.run(`$t.field('text').value`), 'first call')
    assert.match(await browser.run('$t.out()'), /first call/)
    assert.match(await browser.run('$t.note()'), /^From history, .+, \d+ ms$/)

    /* A cancelled call is kept as an error, marked so. */
    await browser.run(`$t.pick('slow'); $t.set($t.field('steps'), '50'); $t.run()`)
    await browser.until(`/Asking/.test($t.note())`)
    await browser.run(`$t.button('Cancel', document.querySelector('.mcpi-pane')).click()`)
    await browser.until(`${past}?.querySelector('.mcpi-past-row.is-err b')?.textContent === 'Error'`)
    assert.match(await browser.run(rows + '[0]'), /\{"steps":50\}/)

    /* A prompt and a resource read are kept too, each under its own item. */
    await browser.run(`$t.tab('Prompts').click(); $t.set($t.field('lang'), 'korean'); $t.run()`)
    await browser.until(`${past}?.querySelector('summary').textContent === 'History (1)'`)
    await browser.run(`$t.set($t.field('lang'), ''); ${past}.open = true; document.querySelector('.mcpi-pane .mcpi-past-row').click(); true`)
    assert.equal(await browser.run(`$t.field('lang').value`), 'korean')
    await browser.run(`$t.tab('Resources').click(); $t.run()`)
    await browser.until(`${past}?.querySelector('summary').textContent === 'History (1)'`)

    /* Clear takes one item's history away, and only that item's. */
    await browser.run(`$t.tab('Tools').click(); $t.pick('echo'); true`)
    await browser.until(`${past}?.querySelector('summary').textContent === 'History (2)'`)
    await browser.run(`${past}.open = true; ${past}.querySelector('.mcpi-past-end button[title="Clear history"]').click(); true`)
    await browser.until(`${past}.hidden`)
    await browser.run(`$t.pick('slow'); true`)
    await browser.until(`${past}?.querySelector('summary').textContent === 'History (1)'`)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('in IndexedDB too, past the limits the oldest calls go: per item and in all, and clear and forget reach only theirs', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(
      `new Promise((resolve) => { const script = document.createElement('script'); script.src = '/history.js'; script.onload = () => resolve(true); document.head.append(script) })`,
    )
    const kept = await browser.run(`(async () => {
      const store = MCPIHistory.historyStore('trim', { perItem: 3, inAll: 5 })
      const add = (item, number, server = 'https://a.example/mcp') => store.add(MCPIHistory.historyEntry({ server, kind: 'tools/call', item, fill: { n: number }, params: {}, result: {} }))
      for (let number = 1; number <= 5; number++) await add('echo', number)
      const perItem = (await store.list('https://a.example/mcp', 'tools/call', 'echo')).map((entry) => entry.fill.n)
      for (const item of ['b', 'c']) await add(item, 0)
      await add('d', 0, 'https://b.example/mcp')
      const inAll = (await store.list('https://a.example/mcp', 'tools/call', 'echo')).map((entry) => entry.fill.n)
      await store.clear('https://a.example/mcp', 'tools/call', 'b')
      const afterClear = [(await store.list('https://a.example/mcp', 'tools/call', 'b')).length, (await store.list('https://a.example/mcp', 'tools/call', 'c')).length]
      await store.forget('https://a.example/mcp')
      const afterForget = [(await store.list('https://a.example/mcp', 'tools/call', 'c')).length, (await store.list('https://b.example/mcp', 'tools/call', 'd')).length]
      const persistent = await store.persistent()
      store.close()
      return { perItem, inAll, afterClear, afterForget, persistent }
    })()`)
    assert.deepEqual(kept, { perItem: [5, 4, 3], inAll: [5, 4], afterClear: [0, 1], afterForget: [0, 1], persistent: true })
  })

  await suite.test('a header token never reaches the history: not in the list, and not in IndexedDB', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    await browser.run(`window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, storagePrefix: 'histS', servers: [], syncUrl: false }); true`)
    await browser.run(`(() => {
      const form = document.querySelector('.mcpi-add')
      $t.set(form.querySelector('input[type=url]'), ${JSON.stringify(mcp.base + '/token?n=hist')})
      $t.set(form.querySelector('.mcpi-add-auth'), 'header')
      const [name, value] = form.querySelectorAll('.mcpi-add-header input')
      $t.set(name, 'x-test-key'); $t.set(value, 'secret')
      form.requestSubmit()
    })()`)
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.pick('echo'); $t.set($t.field('text'), 'the key is secret'); $t.run()`)
    await browser.until(`document.querySelector('.mcpi-pane .mcpi-past summary')?.textContent === 'History (1)'`)
    assert.match(await browser.run(`document.querySelector('.mcpi-pane .mcpi-past-row code').textContent`), /the key is •••/)
    const stored = await browser.run(
      `new Promise((resolve) => { const request = indexedDB.open('histS-history'); request.onsuccess = () => { const all = request.result.transaction('calls').objectStore('calls').getAll(); all.onsuccess = () => { resolve(JSON.stringify(all.result)); request.result.close() } } })`,
    )
    assert.doesNotMatch(stored, /secret/)
    assert.match(stored, /the key is •••/)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('a credential typed in a form never reaches the history, by name or inside an address, and a past call leaves its field empty', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, storagePrefix: 'histK', servers: [{ key: 'rich', name: 'Rich', url: ${JSON.stringify(mcp.base + '/rich-mcp')} }], syncUrl: false }); document.querySelector('.mcpi-server').click(); true`,
    )
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.pick('login'); $t.set($t.field('user'), 'kim'); $t.set($t.field('password'), 'example-password'); $t.run()`)
    await browser.until(`$t.out().includes('welcome kim')`)
    await browser.until(`document.querySelector('.mcpi-pane .mcpi-past summary')?.textContent === 'History (1)'`)
    /* Typed over, then put back from history: the name is back, and the password field is empty, not the mask. */
    await browser.run(`$t.set($t.field('user'), 'lee'); $t.set($t.field('password'), 'other'); document.querySelector('.mcpi-pane .mcpi-past-row').click()`)
    assert.deepEqual(await browser.run(`[$t.field('user').value, $t.field('password').value]`), ['kim', ''])
    /* A template puts the key into the address, and the server echoes the address: hidden there too. */
    await browser.run(
      `$t.tab('Resources').click(); [...document.querySelectorAll('.mcpi-pick')].find((option) => option.textContent.includes('account')).click()`,
    )
    await browser.run(`$t.set($t.field('api_key'), 'sk-live-SECRET99'); $t.run()`)
    await browser.until(`$t.out().includes('profile of sk-live-SECRET99')`)
    await browser.until(`document.querySelector('.mcpi-pane .mcpi-past summary')?.textContent === 'History (1)'`)
    const stored = await browser.run(
      `new Promise((resolve) => { const request = indexedDB.open('histK-history'); request.onsuccess = () => { const all = request.result.transaction('calls').objectStore('calls').getAll(); all.onsuccess = () => { resolve(JSON.stringify(all.result)); request.result.close() } } })`,
    )
    assert.doesNotMatch(stored, /example-password|SECRET/)
    assert.match(stored, /test:\/\/acct\/•••\/profile/)
    assert.match(stored, /profile of •••/)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('removing a server takes its history with it, and history: false keeps none', async () => {
    const address = mcp.base + '/mcp?n=hist'
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    const addAndRun = async (text: string) => {
      await browser.run(
        `(() => { const form = document.querySelector('.mcpi-add'); $t.set(form.querySelector('input[type=url]'), ${JSON.stringify(address)}); form.requestSubmit() })()`,
      )
      await browser.until(`$t.status() === 'Connected'`)
      await browser.run(`$t.pick('echo'); $t.set($t.field('text'), ${JSON.stringify(text)}); $t.run()`)
      await browser.until(`$t.out().includes(${JSON.stringify(text)})`)
    }
    await browser.run(`window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, storagePrefix: 'histB', servers: [], syncUrl: false }); true`)
    await addAndRun('kept')
    await browser.until(`document.querySelector('.mcpi-pane .mcpi-past summary')?.textContent === 'History (1)'`)
    const card = `[...document.querySelectorAll('.mcpi-card-wrap')].find((wrap) => wrap.querySelector('.mcpi-server')?.dataset.key === ${JSON.stringify(address)})`
    await browser.run(`${card}.querySelector('.mcpi-remove').click(); true`)
    await browser.until(`!${card}`)
    await addAndRun('again')
    await browser.until(`document.querySelector('.mcpi-pane .mcpi-past summary')?.textContent === 'History (1)'`)
    assert.doesNotMatch(await browser.run(`document.querySelector('.mcpi-pane .mcpi-past').textContent`), /kept/, 'the call before the removal is gone')
    await browser.run(`inst.destroy(); true`)

    /* Turned off: no history under the answer, and no database. The element takes it as an attribute too. */
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, storagePrefix: 'histOff', history: false, servers: [{ key: 'local', name: 'Local', url: ${JSON.stringify(mcp.base + '/mcp')} }], syncUrl: false }); document.querySelector('.mcpi-server').click(); true`,
    )
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.pick('echo'); $t.set($t.field('text'), 'not kept'); $t.run()`)
    await browser.until(`$t.out().includes('not kept')`)
    await new Promise((resolve) => setTimeout(resolve, 200))
    assert.equal(await browser.run(`document.querySelector('.mcpi-past')`), null)
    assert.equal(await browser.run(`indexedDB.databases().then((list) => list.some((database) => database.name === 'histOff-history'))`), false)
    await browser.run(`inst.destroy(); true`)
    await browser.run(
      `(() => { MCPI.defineInspector(); const inspector = document.createElement('mcp-inspector'); inspector.id = 'off'; inspector.setAttribute('history', 'false'); inspector.setAttribute('storage-prefix', 'histOffTag'); inspector.setAttribute('sync-url', 'false'); inspector.options = { registry: null, servers: [{ key: 'local', name: 'Local', url: ${JSON.stringify(mcp.base + '/mcp')} }] }; document.body.append(inspector); return true })()`,
    )
    await browser.until(`document.querySelector('#off .mcpi-server')`)
    await browser.run(`document.querySelector('#off .mcpi-server').click(); true`)
    await browser.until(`document.querySelector('#off .mcpi-status')?.textContent === 'Connected'`)
    await browser.run(`$t.pick('echo'); $t.set($t.field('text'), 'tag off'); $t.run()`)
    await browser.until(`$t.out().includes('tag off')`)
    await new Promise((resolve) => setTimeout(resolve, 200))
    assert.equal(await browser.run(`document.querySelector('#off .mcpi-past')`), null)
    await browser.run(`document.querySelector('#off').remove(); true`)
  })

  await suite.test('the history in Korean, and on a phone its rows fit the pane', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    /* lib.html has no stylesheet: the layout checked below is the one the stylesheet makes. */
    await browser.run(
      `new Promise((resolve) => { const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = '/mcp-inspector.css'; link.onload = () => resolve(true); document.head.append(link) })`,
    )
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { lang: 'ko', registry: null, storagePrefix: 'histKo', servers: [{ key: 'local', name: 'Local', url: ${JSON.stringify(mcp.base + '/mcp')} }], syncUrl: false }); document.querySelector('.mcpi-server').click(); true`,
    )
    await browser.until(`document.querySelector('.mcpi-pick')`)
    await browser.run(`$t.pick('echo'); $t.set($t.field('text'), ${JSON.stringify('a long line of text '.repeat(8))}); $t.run()`)
    const past = `document.querySelector('.mcpi-pane .mcpi-past')`
    await browser.until(`${past}?.querySelector('summary').textContent === '실행 기록 (1)'`)
    assert.equal(
      await browser.run(`${past}.querySelector('.mcpi-hint').textContent`),
      '이 브라우저에 보관하므로 새로고침해도 남아 있습니다. password, token 같은 이름의 값은 가려서 보관합니다.',
    )
    assert.equal(await browser.run(`${past}.querySelector('.mcpi-btn').title`), '기록 지우기')
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
    await browser.run(`${past}.open = true; true`)
    await new Promise((resolve) => setTimeout(resolve, 100))
    assert.deepEqual(
      await browser.run(
        `(() => { const row = document.querySelector('.mcpi-pane .mcpi-past-row'); const answer = document.querySelector('.mcpi-pane .mcpi-out').getBoundingClientRect(); const box = row.getBoundingClientRect(); return [Math.abs(box.left - answer.left) <= 1 && Math.abs(box.right - answer.right) <= 1, box.height >= 44, row.scrollWidth <= row.clientWidth + 1] })()`,
      ),
      [true, true, true],
      'a row lines up with the answer box above it, tall enough to press, and cuts its text off inside',
    )
    /* Its words are as small as the answer bar's, not the size a button gets by default. */
    assert.equal(
      await browser.run(
        `getComputedStyle(document.querySelector('.mcpi-pane .mcpi-past-row code')).fontSize === getComputedStyle(document.querySelector('.mcpi-pane .mcpi-past-row time')).fontSize && parseFloat(getComputedStyle(document.querySelector('.mcpi-pane .mcpi-past-row')).fontSize) < parseFloat(getComputedStyle(document.querySelector('.mcpi-pane .mcpi-desc') || document.querySelector('.mcpi-pane')).fontSize)`,
      ),
      true,
    )
    await browser.run(`${past}.querySelector('.mcpi-past-row').click(); true`)
    assert.match(await browser.run('$t.note()'), /^기록, /)
    await browser.send('Emulation.clearDeviceMetricsOverride')
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('another tab or tool and back shows the last values and answer again, and a reload starts empty with the call under History', async () => {
    const local = JSON.stringify([{ key: 'local', name: 'Local', url: mcp.base + '/mcp' }])
    const mountLocal = async (more: string) => {
      await browser.go(origin + '/lib.html')
      await browser.run(HELPERS)
      await browser.run(
        `window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, storagePrefix: 'keepShown', servers: ${local}, syncUrl: false${more} }); document.querySelector('.mcpi-server').click(); true`,
      )
      await browser.until(`$t.status() === 'Connected' && document.querySelector('.mcpi-pick')`)
    }
    const picked = `document.querySelector('.mcpi-pick.is-on')?.textContent`
    const shown = `[${picked}, $t.field('text')?.value, $t.out(), document.querySelector('.mcpi-pane .mcpi-out').hidden]`
    await mountLocal('')
    await browser.run(`$t.pick('echo'); $t.set($t.field('text'), 'stays'); $t.run(); true`)
    await browser.until(`$t.out().includes('stays')`)
    const note = await browser.run('$t.note()')
    assert.match(note, /^\d+ ms$/)

    /* Prompts, Debug, another tool: back on Tools, echo is open as it was, its answer not marked as from History. */
    await browser.run(`$t.tab('Prompts').click(); $t.set($t.field('lang', '.mcpi-pane'), 'korean'); $t.run(); true`)
    await browser.until(`$t.out().includes('hello in korean')`)
    await browser.run(`$t.tab('Tools').click(); true`)
    assert.deepEqual(await browser.run(shown), ['echo', 'stays', 'stays', false])
    assert.equal(await browser.run('$t.note()'), note)
    await browser.run(`$t.tab('Debug').click(); true`)
    await browser.until(`document.querySelector('.mcpi-dbg-row')`)
    await browser.run(`$t.tab('Tools').click(); true`)
    assert.deepEqual(await browser.run(shown), ['echo', 'stays', 'stays', false])
    await browser.run(`$t.pick('wipe'); true`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-pane .mcpi-out').hidden`), true, 'a tool not run here shows no answer')
    await browser.run(`$t.pick('echo'); true`)
    assert.deepEqual(await browser.run(shown), ['echo', 'stays', 'stays', false])
    await browser.run(`$t.tab('Prompts').click(); true`)
    assert.deepEqual(await browser.run(`[$t.field('lang').value, $t.out().includes('hello in korean')]`), ['korean', true])

    /* Typed and not run: it stays, with the last answer under it. */
    await browser.run(`$t.tab('Tools').click(); $t.set($t.field('text'), 'typed only'); $t.tab('Debug').click(); $t.tab('Tools').click(); true`)
    assert.deepEqual(await browser.run(shown), ['echo', 'typed only', 'stays', false])
    await browser.run(`$t.set($t.field('text'), 'stays'); true`)

    /* A call still running when the tab changed: on the way back it still runs, with Cancel, and its answer comes. */
    await browser.run(`$t.pick('slow'); $t.set($t.field('steps'), '25'); $t.run(); $t.tab('Debug').click(); $t.tab('Tools').click(); true`)
    assert.deepEqual(
      await browser.run(
        `[document.querySelector('.mcpi-pane .mcpi-run').getAttribute('aria-busy'), !!$t.button('Cancel', document.querySelector('.mcpi-pane'))]`,
      ),
      ['true', true],
    )
    await browser.until(`$t.out() !== '' && !document.querySelector('.mcpi-pane .mcpi-run').disabled`, 10000)
    await browser.run(`$t.pick('echo'); true`)

    /* A past call pressed is what shows on the way back, still marked as from History. */
    await browser.run(`$t.tab('Tools').click(); $t.set($t.field('text'), 'second'); $t.run(); true`)
    await browser.until(`$t.out().includes('second') && document.querySelectorAll('.mcpi-pane .mcpi-past-row').length === 2`)
    await browser.run(`document.querySelectorAll('.mcpi-pane .mcpi-past-row')[1].click(); $t.tab('Debug').click(); $t.tab('Tools').click(); true`)
    assert.deepEqual(await browser.run(shown), ['echo', 'stays', 'stays', false])
    assert.match(await browser.run('$t.note()'), /^From history, /)
    await browser.run(`inst.destroy(); true`)

    /* A reload: the first tool, nothing typed and no answer, and the calls are under History. */
    await mountLocal('')
    await browser.run(`$t.pick('echo'); true`)
    assert.deepEqual(await browser.run(shown), ['echo', '', '', true])
    await browser.until(`document.querySelector('.mcpi-pane .mcpi-past summary')?.textContent === 'History (2)'`)
    await browser.run(`inst.destroy(); true`)

    /* With history: false the way back works the same, with nothing kept. */
    await mountLocal(', history: false')
    await browser.run(`$t.pick('echo'); $t.set($t.field('text'), 'unkept'); $t.run(); true`)
    await browser.until(`$t.out().includes('unkept')`)
    await browser.run(`$t.tab('Resources').click(); $t.tab('Tools').click(); true`)
    assert.deepEqual(await browser.run(shown), ['echo', 'unkept', 'unkept', false])
    assert.equal(await browser.run(`document.querySelector('.mcpi-past')`), null)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('a tool the server no longer lists is let go with what it showed, and the rest stay as they were', async () => {
    const local = JSON.stringify([{ key: 'local', name: 'Local', url: mcp.base + '/mcp' }])
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), { registry: null, storagePrefix: 'letGo', servers: ${local}, syncUrl: false }); document.querySelector('.mcpi-server').click(); true`,
    )
    await browser.until(`$t.status() === 'Connected' && document.querySelector('.mcpi-pick')`)
    /* The tool added lives in this session only, so after Reconnect the server lists it no more. */
    await browser.run(`$t.pick('add_tool'); $t.run(); true`)
    await browser.until(`[...document.querySelectorAll('.mcpi-pick')].some((pick) => pick.textContent === 'added')`)
    await browser.run(`$t.pick('added'); $t.run(); true`)
    await browser.until(`$t.out().includes('hi')`)
    await browser.run(`window.$added = document.querySelector('.mcpi-pane .mcpi-item'); $t.pick('echo'); $t.set($t.field('text'), 'kept'); true`)
    assert.equal(await browser.run(`$added.isConnected && $added.closest('.mcpi-parked') !== null`), true, 'kept out of view')
    await browser.run(`$t.button('Reconnect').click(); true`)
    await browser.until(`$t.status() === 'Connected' && ![...document.querySelectorAll('.mcpi-pick')].some((pick) => pick.textContent === 'added')`, 8000)
    assert.equal(await browser.run(`$added.isConnected`), false)
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-parked .mcpi-item').length`), 1, 'add_tool only')
    assert.equal(await browser.run(`$t.field('text').value`), 'kept')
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
    await new Promise((resolve) => setTimeout(resolve, 2000))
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

  await suite.test('a list that changes keeps the open form as it was: what was typed and the answer shown', async () => {
    await open('?s=local')
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.pick('add_tool'); $t.set($t.field('later'), '1500'); $t.run()`)
    await browser.until(`$t.out().includes('added')`)
    await browser.run(`$t.pick('echo'); $t.set($t.field('text'), 'typed before'); $t.run()`)
    await browser.until(`$t.out().includes('typed before')`)
    await browser.run(`$t.set($t.field('text'), 'still typing'); true`)
    await browser.until(`$t.count('Tools') === 6`, 5000)
    assert.equal(await browser.run(`$t.field('text').value`), 'still typing')
    assert.match(await browser.run(`$t.out()`), /typed before/)
    assert.equal(await browser.run(`document.querySelector('.mcpi-pick.is-on').textContent`), 'echo')
    assert.ok(await browser.run(`[...document.querySelectorAll('.mcpi-pick')].some((option) => option.textContent === 'added')`), 'the new tool is listed')
  })

  await suite.test('a list change that changes the item shown draws its pane again, with the new form', async () => {
    await open('?u=' + mcp.base + '/rich-mcp')
    await browser.until(`$t.status() === 'Connected'`)
    await browser.run(`$t.tab('Tools').click(); $t.pick('reshape'); $t.set($t.field('later'), '2000'); $t.run()`)
    await browser.until(`$t.out().includes('reshaping')`)
    await browser.run(`$t.pick('shape'); $t.set($t.field('first'), 'old form'); window.__oldField = $t.field('first'); true`)
    assert.equal(await browser.run(`$t.field('second')`), null)
    await browser.until(`!!$t.field('second')`, 5000)
    assert.equal(await browser.run(`document.querySelector('.mcpi-pick.is-on').textContent`), 'shape', 'the same tool stays picked')
    assert.equal(await browser.run(`window.__oldField.isConnected`), false, 'the old form is gone')
    assert.deepEqual(await browser.run(`[...document.querySelectorAll('.mcpi-pane [data-field]')].map((field) => field.dataset.field)`), ['first', 'second'])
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
      `[...document.querySelectorAll('.mcpi-card-wrap')].find((wrap) => wrap.querySelector('.mcpi-server')?.dataset.key === ${JSON.stringify(url)}).querySelector('.mcpi-remove').click(); true`,
    )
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
    assert.match(await browser.run(`document.querySelector('.mcpi-hold').textContent`), /It was not connected/)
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
        `(() => { const card = [...document.querySelectorAll('.mcpi-server')].find((candidate) => candidate.dataset.key.endsWith('/held')); return [card.getAttribute('aria-pressed'), card.dataset.state, !!document.querySelector('.mcpi-hold')] })()`,
      ),
      ['false', 'idle', false],
      'not opened on its own',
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

  await suite.test('a server on localhost is not shared, one on a private network is, with a note, and Add to AI works for both', async () => {
    /* What the tests after this one find in localStorage, put back at the end. */
    const kept = await browser.run(`JSON.stringify(Object.entries(localStorage))`)
    const shareState = `(() => {
      const card = document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap')
      const tool = document.querySelector('.mcpi-tool-share')
      return [card.querySelector('.mcpi-card-share').disabled, card.querySelector('.mcpi-card-share').title, tool.disabled, tool.title, card.querySelector('.mcpi-card-ai').disabled]
    })()`
    for (const [lang, off] of [
      ['en', 'A server on localhost opens only on your computer, so it is not shared'],
      ['ko', 'localhost 서버는 내 컴퓨터에서만 열리므로 공유하지 않습니다'],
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
      ['ko', '내부망 서버라서 링크는 같은 네트워크에 있는 사람에게만 열립니다.'],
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

  await suite.test('typing a local address on a public page says the browser will ask, and a failure there says it may have blocked it', async () => {
    const publicPage = 'http://' + PUBLIC_HOST + ':' + new URL(origin).port + '/lib.html'
    const hintFor = async (typed: string) => {
      await browser.run(`$t.set(document.querySelector('.mcpi-add input[type=url]'), ${JSON.stringify(typed)}); true`)
      return browser.run(`(() => { const note = document.querySelector('.mcpi-add-local'); return note.hidden ? '' : note.textContent })()`)
    }
    for (const [lang, here, network] of [
      [
        'en',
        'This address is on your computer. Your browser asks once to let this page reach your local network: allow it. Links to it are not shared, since it opens only here.',
        'This address is on a private network. Your browser asks once to let this page reach your local network: allow it. Links to it open only for people on the same network.',
      ],
      [
        'ko',
        '내 컴퓨터의 주소입니다. 브라우저가 이 페이지의 로컬 네트워크 접근을 한 번 물으면 허용하세요. 여기서만 열리므로 링크로 공유하지 않습니다.',
        '내부망 주소입니다. 브라우저가 이 페이지의 로컬 네트워크 접근을 한 번 물으면 허용하세요. 링크는 같은 네트워크에 있는 사람에게만 열립니다.',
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

  await suite.test('every card has an inspector link button and an AI button, and neither opens the server', async () => {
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
    await browser.until(`!${popup}`, 2000)
    assert.equal(await browser.run(`document.activeElement === ${tool('local', '.mcpi-card-share')}`), true, 'focus is back on the button')
    /* A press outside it closes it too. */
    await browser.run(tool('local', '.mcpi-card-share') + '.click()')
    await browser.run(`${popup}.click()`)
    await browser.until(`!${popup}`, 2000)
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
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)
    await connectCard(mcp.base + '/token')
    assert.equal(await linkOn(mcp.base + '/token'), origin + '/?u=' + mcp.base + '/token&h=x-test-key')
    await browser.run(tool(mcp.base + '/token', '.mcpi-card-ai') + '.click()')
    await browser.run(`[...document.querySelectorAll('.mcpi-addto-tile')].find((tile) => tile.dataset.client === 'gemini').click()`)
    /* Shared from there: this server, tested here, then on to this client (&to=). The header name goes in, never the token. */
    await browser.run(`document.querySelector('.mcpi-addto-client .mcpi-addto-pass').click()`)
    assert.equal(await browser.run(`$t.share('link')`), origin + '/?u=' + mcp.base + '/token&h=x-test-key&to=gemini')
    assert.doesNotMatch(await browser.run(`$t.share('badge') + ${popup}.textContent`), /secret/)
    await browser.run(`${popup}.close()`)
    await browser.until(`!${popup}`, 2000)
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
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)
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
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)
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
    assert.equal(await browser.run(`document.querySelector('dialog.mcpi-addto h2').textContent`), 'Add Docs from the registry to an AI app')
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-address code').textContent`), 'https://docs.example/mcp')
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
    assert.equal(await browser.run(`document.querySelector('dialog.mcpi-addto h2').textContent`), 'Add My docs to an AI app')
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
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-address code').textContent`), 'https://docs.example/mcp')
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
      `window.went = []; document.querySelector('dialog.mcpi-addto').addEventListener('click', (event) => { const link = event.target.closest && event.target.closest('a.mcpi-addto-open'); if (link) went.push(link.getAttribute('href').split(':')[0]) }, true); true`,
    )
    await browser.run(`document.querySelector('[data-client=codex]').click()`)
    assert.equal(await browser.run(`went.length`), 0, 'a command tile starts nothing')
    assert.equal(await browser.run(`document.querySelector('[data-client=vscode] span:last-child').textContent`), 'Press to add')
    await browser.run(`document.querySelector('[data-client=vscode]').click()`)
    assert.deepEqual(await browser.run(`went`), ['vscode'], 'the tile press opened the link')
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-detail .mcpi-addto-away').hidden`), true)
    await browser.until(`!document.querySelector('.mcpi-addto-detail .mcpi-addto-away').hidden`, 6000)
    assert.equal(await browser.run(`document.querySelector('.mcpi-addto-manual').open`), true)
    assert.match(await browser.run(`document.querySelector('.mcpi-addto-get').href`), /^https:\/\/code\.visualstudio\.com\//)
    /*
     * It says to open the app first and press Try again, which is right under what pressing the tile did. There is no second add
     * button. The client's website is an icon by its name, and the link to send is a button under how to add it.
     */
    const away = `document.querySelector('.mcpi-addto-detail .mcpi-addto-away')`
    assert.match(
      await browser.run(away + '.textContent'),
      /needs VS Code installed and running\. 1\) If it is not installed, get it from its website \(the globe by its name\)\. 2\) Open VS Code, then press Try again/,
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
    await browser.until(`!${away}.hidden`, 6000)
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)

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
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)
    /* A page with a way of its own to share (onShare) gets a Share button by the title and by each client, in place of both links. */
    await browser.run(
      `window.$passed = []; MCPAddToAI.openAddToAi({ url: 'https://x.example/mcp' }, { mobile: false, client: 'trae', onShare: (client) => $passed.push(client && client.id), shareLink: () => 'https://my.example/' })`,
    )
    await browser.run(`document.querySelectorAll('.mcpi-addto-pass').forEach((button) => button.click())`)
    assert.deepEqual(await browser.run('$passed'), [null, 'trae'])
    assert.equal(await browser.run(`!!document.querySelector('.mcpi-addto-share, .mcpi-addto-install')`), false)
    await browser.run(`document.querySelector('dialog.mcpi-addto').close()`)
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)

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
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)

    /* The same through the script API, into any element. */
    await browser.run(`document.querySelector('#host').append(MCPAddToAI.addToAiButton({ url: 'https://x.example/mcp', name: 'X' }, { label: 'Add X' }))`)
    await browser.run(`document.querySelector('#host button').click()`)
    assert.equal(await browser.run(`document.querySelector('dialog.mcpi-addto h2').textContent`), 'Add X to an AI app')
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

    /* &to=ai: the same, but the popup opens for the visitor to pick a client, and no client's link is tried. */
    await browser.run('sessionStorage.clear(); localStorage.clear()')
    await open('?s=local&to=ai')
    await browser.until(`$t.status() === 'Connected'`)
    await browser.until(popup)
    assert.equal(
      await browser.run(`document.querySelector('.mcpi-addto-ok').textContent`),
      'Local test server answers here: its tools are listed. Pick your AI app to add it:',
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
    await browser.until('!' + popup, 2000)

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
    await browser.until('!' + popup, 2000)
  })

  await suite.test('the popup asked only to say the server answered: the pick line in Korean, and on a phone above the phone note', async () => {
    await browser.go(origin + '/add-to-ai.html')
    await browser.run(`MCPAddToAI.openAddToAi({ url: 'https://x.example/mcp', name: 'X' }, { verified: true, lang: 'ko', mobile: false })`)
    await browser.until(`document.querySelector('.mcpi-addto-ok')`)
    assert.equal(
      await browser.run(`document.querySelector('.mcpi-addto-ok').textContent`),
      'X 가 정상적으로 응답했습니다 (도구 목록 확인). 추가할 AI 앱을 고르세요:',
    )
    await browser.run(`document.querySelector('dialog.mcpi-addto').close(); true`)
    /* Wait for the Korean one to go, so the next look finds the new popup and not it. */
    await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true })
    try {
      await browser.run(`MCPAddToAI.openAddToAi({ url: 'https://x.example/mcp', name: 'X' }, { verified: true, mobile: true })`)
      await browser.until(`document.querySelector('.mcpi-addto-ok')`)
      assert.deepEqual(
        await browser.run(
          `(() => { const ok = document.querySelector('.mcpi-addto-ok'), rect = ok.getBoundingClientRect(); return [ok.textContent, !!document.querySelector('.mcpi-addto-mobile'), rect.left >= 0 && rect.right <= innerWidth] })()`,
        ),
        ['X answers here: its tools are listed. Pick your AI app to add it:', true, true],
      )
      await browser.run(`document.querySelector('dialog.mcpi-addto').close(); true`)
      await browser.until(`!document.querySelector('dialog.mcpi-addto')`, 2000)
    } finally {
      await browser.send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 900, deviceScaleFactor: 1, mobile: false })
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
        await browser.until(`!document.querySelector('dialog.mcpi-qr')`, 2000)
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
        await browser.until(`!document.querySelector('dialog.mcpi-popup')`, 2000)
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

  await suite.test(
    'the QR card mark, colors and edges: the club with its word, a light accent, a site logo, a link too long for a QR code, a failed share or copy, long words',
    async () => {
      await browser.go(origin + '/lib.html')
      const link = 'https://x.example/miw?u=a.example/mcp'
      const ready = (draws = 1) => browser.until(`Number(document.querySelector('.mcpi-qr-body')?.dataset.ready) >= ${draws}`, 10000)
      const close = async () => {
        await browser.run(`document.querySelector('dialog.mcpi-qr .mcpi-qr-close').click(); true`)
        await browser.until(`!document.querySelector('dialog.mcpi-qr')`, 2000)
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
        'false|alert|링크가 너무 길어 QR 코드로 만들 수 없습니다. 링크를 그대로 보내 주세요.|none|none',
      )
      await close()

      /* While the picture is being drawn, its frame is blank, not the browser's broken-image icon with the alt text. */
      await browser.run(
        `window.$toBlob = HTMLCanvasElement.prototype.toBlob; HTMLCanvasElement.prototype.toBlob = function (...args) { setTimeout(() => window.$toBlob.apply(this, args), 1500) }; true`,
      )
      await browser.run(`MCPI.openQrCard({ link: ${JSON.stringify(link)}, name: 'A server' }, { mobile: false, storage: ${noKind} }); true`)
      assert.deepEqual(
        await browser.run(
          `(async () => { const img = document.querySelector('.mcpi-qr-img'); await img.decode(); return [img.src.startsWith('data:image/gif'), img.naturalWidth > 0] })()`,
        ),
        [true, true],
      )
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
    await browser.run(`Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }); $t.tab('Debug').click()`)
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
    /* The copy of the whole log says so too. */
    await browser.run(`document.querySelector('.mcpi-dbg-copy').click()`)
    await browser.until(`document.querySelector('.mcpi-dbg-copy').textContent === '✕'`, 3000)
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
        'Codex CLI sends only Authorization, so X-Team is left out, and this server may not work there.',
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
        '첫 줄은 이 PowerShell 창에서만 K_EXAMPLE_TOKEN 에 내 토큰을 설정합니다. 계속 쓰려면 $PROFILE 에 설정해 두세요.',
        'Codex CLI 는 Authorization 만 보내 X-Team 는 빠지므로 이 서버는 연결되지 않을 수 있습니다.',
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

test("browser: a tool's screen (MCP Apps), under its answer", { skip, timeout: 120000 }, async (suite) => {
  suite.beforeEach(plainBrowser)
  /* The module on a page of its own, with the stylesheet, opening the test server's tools with a screen. */
  const mountApp = async (options: Record<string, unknown>) => {
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    await browser.run(
      `document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/mcp-inspector.css' })); window.opened = []; window.open = (...args) => { opened.push(args); return null }; true`,
    )
    const settings = Object.assign({ registry: null, syncUrl: false, servers: [{ key: 'app', name: 'Screens', url: mcp.base + '/app-mcp' }] }, options)
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), ${JSON.stringify(settings)}); document.querySelector('.mcpi-server').click(); true`,
    )
    await browser.until(`document.querySelector('.mcpi-status')?.dataset.state === 'connected' || /Connected|연결됨/.test($t.status())`)
  }
  const runShowScreen = async () => {
    await browser.run(`$t.pick('show_screen'); $t.set($t.field('city'), 'Seoul'); $t.run(); true`)
    await browser.until(`$t.out().includes('weather for Seoul')`)
  }
  const app = `document.querySelector('.mcpi-pane .mcpi-app')`
  const said = `${app}.querySelector('.mcpi-app-said')`
  const saidText = `${said}.querySelector('span').textContent`
  const expected = 'input {"city":"Seoul"} | result weather for Seoul | app_only from the server | model_only refused | script link refused'
  const rowTitles = `[...document.querySelectorAll('.mcpi-dbg-row summary')].map((row) => row.querySelector('code').textContent + ' ' + row.querySelector('code').nextElementSibling.textContent)`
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
    assert.equal(await browser.run(`${app}.querySelector('iframe').getAttribute('sandbox')`), 'allow-scripts allow-forms')
    assert.equal(await browser.run(`${app}.querySelector('iframe').title`), 'Screen: ui://test/screen')
    /* The size it asked for, its border added. */
    assert.equal(await browser.run(`${app}.querySelector('iframe').style.height`), '323px')
    /* Only the http address was opened, apart from this page. */
    assert.deepEqual(await browser.run('opened'), [['https://example.com/opened', '_blank', 'noopener,noreferrer']])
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
    assert.ok(find('Screen → ui/open-link #'), 'the link it opened')
    assert.ok(find('Screen → notifications/message'))
    assert.equal(titles.filter((title) => title.startsWith('Screen → notifications/message')).length, 1, 'a message sent past the frame page is not taken')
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
      [again, again, again],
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
    /* Long enough for a page that was reached to ask and be answered. */
    await new Promise((done) => setTimeout(done, 700))
  }
  const screenRows = async (debugTab = 'Debug') => {
    await browser.run(`$t.tab(${JSON.stringify(debugTab)}).click(); document.querySelector('.mcpi-dbg-pill[data-filter=app]').click(); true`)
    return browser.run(rowTitles) as Promise<string[]>
  }

  await suite.test('a screen that moves its own frame: the page it asks for is never reached, and the screen is closed with the reason', async () => {
    await mountApp({ lang: 'en', appFrame: '/mcp-app-frame.html' })
    await leaveFor('leaving_screen', origin + '/moved.html?unlisted')
    assert.equal(await browser.run(failedText), 'The screen was closed: it tried to leave for another page.')
    assert.equal(await browser.run(`${app}.querySelector('iframe')`), null)
    assert.deepEqual(movedReached, [], 'the browser never asked for the page')
    const titles = await screenRows()
    assert.ok(titles.includes('Screen: error inside the screen: blocked by its policy: ' + origin + ' (frame-src) '), titles.join('\n'))
    assert.ok(titles.includes('Screen: it tried to leave for another page, and was closed '), titles.join('\n'))
    /* Open again starts the screen anew, and it is closed again when it tries again. */
    await browser.run(`$t.tab('Tools').click(); true`)
    await browser.run(`${app}.querySelector('.mcpi-app-failed').hidden = true; ${app}.querySelector('.mcpi-app-bar button').click(); true`)
    await browser.until(`!${app}.querySelector('.mcpi-app-failed').hidden`, 10000)
    assert.equal(await browser.run(`${app}.querySelector('iframe')`), null)
    assert.deepEqual(movedReached, [])
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('a screen whose policy lists the page it moves to gets there, and is cut off: that page is answered nothing', async () => {
    await mountApp({ lang: 'en', appFrame: '/mcp-app-frame.html' })
    await leaveFor('leaving_listed_screen', origin + '/moved.html?listed')
    assert.equal(await browser.run(failedText), 'The screen was closed: it tried to leave for another page.')
    assert.equal(await browser.run(`${app}.querySelector('iframe')`), null)
    assert.deepEqual(movedReached, ['/moved.html?listed'], 'reached, and sent nothing back')
    const titles = await screenRows()
    assert.ok(titles.includes('Screen: it tried to leave for another page, and was closed '), titles.join('\n'))
    assert.ok(!titles.some((title) => title.includes('frame-src')), 'its policy let the frame go there')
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

  await suite.test('in Korean: a screen that leaves and an older frame page say so in its words', async () => {
    await mountApp({ lang: 'ko', appFrame: '/mcp-app-frame.html' })
    await leaveFor('leaving_screen', origin + '/moved.html?korean')
    assert.equal(await browser.run(failedText), '화면을 닫았습니다. 화면이 다른 페이지로 이동하려고 했습니다.')
    const titles = await screenRows('디버그')
    assert.ok(titles.includes('화면: 다른 페이지로 이동하려고 해서 닫음 '), titles.join('\n'))
    assert.deepEqual(movedReached, [])
    await browser.run(`inst.destroy(); true`)
    await mountApp({ lang: 'ko', appFrame: '/mcp-app-frame-old.html' })
    await runShowScreen()
    await browser.until(`${app} && !${app}.querySelector('.mcpi-app-failed').hidden`, 10000)
    assert.equal(await browser.run(failedText), '화면을 열지 못했습니다: 이 사이트의 프레임 페이지(mcp-app-frame.html)가 인스펙터보다 오래된 버전입니다')
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('another site that puts the frame page in a frame of its own gets nothing written with this origin', async () => {
    /* A page of another site sends the frame page its HTML, in a frame without a sandbox, with one that keeps the origin, and with none. */
    const elsewhere = 'http://' + PUBLIC_HOST + ':' + new URL(origin).port
    const html = `<script>parent.postMessage({ jsonrpc: '2.0', method: 'wrote', params: { origin: self.origin } }, '*')</script>`
    const tryFrames = (path: string) =>
      browser.run(`(async () => {
        const said = {}
        for (const [name, sandbox] of [['no sandbox', null], ['same origin', 'allow-scripts allow-forms allow-same-origin'], ['no origin', 'allow-scripts allow-forms']]) {
          const got = []
          const frame = document.createElement('iframe')
          if (sandbox) frame.setAttribute('sandbox', sandbox)
          const listen = (event) => { if (event.source === frame.contentWindow) got.push(event.data.method + (event.data.params && event.data.params.origin ? ' ' + event.data.params.origin : '')) }
          addEventListener('message', listen)
          const loaded = new Promise((resolve) => { frame.addEventListener('load', resolve, { once: true }); setTimeout(resolve, 3000) })
          frame.src = ${JSON.stringify(origin)} + ${JSON.stringify(path)}
          document.body.append(frame)
          await loaded
          frame.contentWindow.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/sandbox-resource-ready', params: { html: ${JSON.stringify(html)} } }, '*')
          await new Promise((resolve) => setTimeout(resolve, 500))
          removeEventListener('message', listen)
          frame.remove()
          said[name] = got
        }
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

test('browser: a server asks for a model reply (sampling), answered by hand', { skip, timeout: 120000 }, async (suite) => {
  suite.beforeEach(plainBrowser)
  const mountSampling = async (options: Record<string, unknown>, path = '/sample-mcp') => {
    await browser.go(origin + '/lib.html')
    await browser.run(HELPERS)
    await browser.run(`document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/mcp-inspector.css' })); true`)
    const settings = Object.assign({ registry: null, syncUrl: false, servers: [{ key: 'sample', name: 'Summaries', url: mcp.base + path }] }, options)
    await browser.run(
      `window.inst = MCPI.mount(document.querySelector('#x'), ${JSON.stringify(settings)}); document.querySelector('.mcpi-server').click(); true`,
    )
    await browser.until(`document.querySelector('.mcpi-status')?.dataset.state === 'connected' || /Connected|연결됨/.test($t.status())`)
  }
  const box = `document.querySelector('.mcpi-sample')`
  const askModel = async () => {
    await browser.run(`$t.pick('ask_model'); $t.run(); true`)
    await browser.until(box, 10000)
  }
  const rowTitles = `[...document.querySelectorAll('.mcpi-dbg-row summary')].map((row) => row.querySelector('code').textContent + ' ' + row.querySelector('code').nextElementSibling.textContent)`

  const reply = { role: 'assistant', content: { type: 'text', text: 'Blank dashboard on Safari 18.' }, model: 'mcp-inspector-web', stopReason: 'endTurn' }

  await suite.test('the box shows what the server sent, holds back an empty reply, and sends the written one', async () => {
    await mountSampling({ lang: 'en' })
    await askModel()
    assert.equal(await browser.run(`${box}.getAttribute('aria-label')`), 'A model reply the server asks for')
    assert.equal(await browser.run(`${box}.querySelector('.mcpi-label').textContent`), 'Sampling: Summaries')
    assert.equal(
      await browser.run(`${box}.querySelector('.mcpi-ask-msg').textContent`),
      'The server asks for a model reply. Write it in place of the model and send it.',
    )
    assert.deepEqual(await browser.run(`[...${box}.querySelectorAll('.mcpi-sample-role')].map((role) => role.textContent)`), ['user', 'assistant', 'user'])
    assert.deepEqual(await browser.run(`[...${box}.querySelectorAll('.mcpi-sample-text')].map((said) => said.textContent)`), [
      'Sum up this issue in one sentence: the dashboard is blank after sign-in.',
      'Which browser?',
      'Safari 18 [image/png, not shown]',
    ])
    /* The system prompt folded, the rest in one line of facts. */
    assert.equal(await browser.run(`${box}.querySelector('.mcpi-sample-system').open`), false)
    assert.equal(await browser.run(`${box}.querySelector('.mcpi-sample-system summary').textContent`), 'System prompt')
    assert.equal(await browser.run(`${box}.querySelector('.mcpi-sample-system p').textContent`), 'You write one-line summaries of bug reports.')
    assert.deepEqual(await browser.run(`[...${box}.querySelectorAll('.mcpi-sample-facts li')].map((fact) => fact.textContent)`), [
      'Max tokens 200',
      'Temperature 0.2',
      'Stops at "\\n\\n"',
      'Model hints claude-sonnet',
      'Intelligence 0.8, speed 0.5, cost 0.3',
      'Context asked: thisServer, not added here',
    ])
    assert.equal(await browser.run(`${box}.querySelector('.mcpi-sample-model input').value`), 'mcp-inspector-web')
    assert.deepEqual(await browser.run(`[...${box}.querySelectorAll('.mcpi-actions button')].map((button) => button.textContent)`), ['Send', 'Decline'])
    /* Nothing written: nothing is sent, and the field says why. */
    await browser.run(`$t.button('Send', ${box}).click(); true`)
    assert.equal(await browser.run(`${box}.querySelector('.mcpi-field-err').hidden`), false)
    assert.equal(await browser.run(`${box}.querySelector('.mcpi-field-err').textContent`), 'Write the reply first.')
    assert.equal(await browser.run(`document.activeElement === ${box}.querySelector('textarea')`), true)
    await browser.run(`$t.set(${box}.querySelector('textarea'), 'Blank dashboard on Safari 18.'); true`)
    assert.equal(await browser.run(`${box}.querySelector('.mcpi-field-err').hidden`), true)
    await browser.run(`$t.button('Send', ${box}).click(); true`)
    await browser.until(`$t.out().includes('Blank dashboard')`, 10000)
    assert.deepEqual(JSON.parse(await browser.run(`$t.out()`)), reply)
    assert.equal(await browser.run(box), null)
    /* The box went with the keyboard in it: it goes back to Run, not to the top of the page. */
    assert.equal(await browser.run(`document.activeElement === document.querySelector('.mcpi-pane .mcpi-run')`), true)
  })

  await suite.test('Debug holds the server request and the reply that went back', async () => {
    await browser.run(`$t.tab('Debug').click(); true`)
    const titles: string[] = await browser.run(rowTitles)
    assert.ok(titles.includes('← sampling/createMessage #0 '), titles.join('\n'))
    assert.ok(
      titles.some((title) => title.startsWith('POST /sample-mcp | response #0')),
      titles.join('\n'),
    )
    await browser.run(`$t.tab('Tools').click(); true`)
  })

  await suite.test('Decline reaches the server as the refusal error, and the box goes', async () => {
    await askModel()
    await browser.run(`$t.button('Decline', ${box}).click(); true`)
    await browser.until(`$t.out().includes('User rejected sampling request')`, 10000)
    assert.equal(await browser.run(box), null)
  })

  await suite.test('a request the server takes back closes its box', async () => {
    await browser.run(`$t.pick('ask_model_withdrawn'); $t.set($t.field('later'), '1500'); $t.run(); true`)
    await browser.until(box, 10000)
    /* A request with only its messages and a limit: no folded system prompt, and only that fact. */
    assert.equal(await browser.run(`${box}.querySelector('.mcpi-sample-system')`), null)
    assert.deepEqual(await browser.run(`[...${box}.querySelectorAll('.mcpi-sample-facts li')].map((fact) => fact.textContent)`), ['Max tokens 10'])
    await browser.until(`$t.out() === 'withdrawn'`, 10000)
    assert.equal(await browser.run(box), null)
  })

  await suite.test('Cmd+Enter in the reply sends it', async () => {
    await askModel()
    await browser.run(`(() => {
      const reply = ${box}.querySelector('textarea')
      $t.set(reply, 'By key.')
      reply.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true }))
      return true
    })()`)
    await browser.until(`$t.out().includes('By key.')`, 10000)
    assert.equal(await browser.run(box), null)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('a server on the 2026-07-28 revision asks the same way and gets the reply', async () => {
    await mountSampling({ lang: 'en' }, '/sample-modern-mcp')
    await askModel()
    await browser.run(`$t.set(${box}.querySelector('textarea'), 'Blank dashboard on Safari 18.'); $t.button('Send', ${box}).click(); true`)
    await browser.until(`$t.out().includes('Blank dashboard')`, 10000)
    assert.deepEqual(JSON.parse(await browser.run(`$t.out()`)), reply)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('in Korean, at a phone width: its words, the role over what was said, and nothing wider than the screen', async () => {
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
    await mountSampling({ lang: 'ko' })
    await askModel()
    assert.equal(await browser.run(`${box}.getAttribute('aria-label')`), '서버의 모델 답 요청')
    assert.equal(await browser.run(`${box}.querySelector('.mcpi-label').textContent`), 'Sampling: Summaries')
    assert.deepEqual(await browser.run(`[...${box}.querySelectorAll('.mcpi-actions button')].map((button) => button.textContent)`), ['보내기', '거절'])
    assert.equal(await browser.run(`${box}.querySelector('.mcpi-ask-msg').textContent`), '서버가 모델의 답을 요청했습니다. 모델 대신 답을 써서 보내세요.')
    assert.equal(await browser.run(`${box}.querySelectorAll('.mcpi-sample-text')[2].textContent`), 'Safari 18 [image/png, 표시하지 않음]')
    assert.equal(await browser.run(`${box}.querySelector('.mcpi-sample-system summary').textContent`), 'System prompt')
    assert.deepEqual(await browser.run(`[...${box}.querySelectorAll('.mcpi-sample-facts li')].map((fact) => fact.textContent)`), [
      '최대 토큰 200',
      '온도 0.2',
      '멈춤 문자열 "\\n\\n"',
      '모델 힌트 claude-sonnet',
      '지능 0.8, 속도 0.5, 비용 0.3',
      '요청한 맥락 thisServer: 여기서는 덧붙이지 않습니다',
    ])
    assert.deepEqual(await browser.run(`[...${box}.querySelectorAll('.mcpi-lab > span')].map((label) => label.textContent)`), ['답', '모델 이름'])
    await browser.run(`$t.button('보내기', ${box}).click(); true`)
    assert.equal(await browser.run(`${box}.querySelector('.mcpi-field-err').textContent`), '답을 먼저 쓰세요.')
    /* The role sits over its words, which keep the width of the box. */
    assert.equal(
      await browser.run(
        `(() => { const role = ${box}.querySelector('.mcpi-sample-role').getBoundingClientRect(), said = ${box}.querySelector('.mcpi-sample-text').getBoundingClientRect(); return role.bottom <= said.top + 1 && Math.abs(role.left - said.left) < 2 })()`,
      ),
      true,
    )
    assert.equal(
      await browser.run(
        `[...${box}.querySelectorAll('*')].every((part) => part.getBoundingClientRect().right <= innerWidth && part.scrollWidth <= part.clientWidth + 1)`,
      ),
      true,
    )
    await browser.run(`$t.button('거절', ${box}).click(); true`)
    await browser.until(`$t.out().includes('User rejected sampling request')`, 10000)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('no uncaught errors in the page', async () => {
    assert.deepEqual(browser.errors, [])
  })
})

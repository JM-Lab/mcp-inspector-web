/*
 * What every browser test file starts from: headless Chrome, the bundles built from src/, a page server that serves them,
 * and the local MCP server (test/support/mcp-server.ts) on another origin that allows CORS. No outside network.
 * A test file runs in a process of its own, so each one that calls useBrowser has its own Chrome, servers and ports.
 *
 *   import { test } from 'node:test'
 *   import assert from 'node:assert/strict'
 *   import { browser, mcp, mount, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'
 *
 *   useBrowser({ mcpFixtures: { '/notes-mcp': { add: (mcpServer) => mcpServer.registerTool(...) } } })
 *
 *   test('browser: notes, as a person uses them', { skip, timeout: 120000 }, async (suite) => {
 *     suite.beforeEach(plainBrowser)
 *     await suite.test('the first step', async () => {
 *       await mount({ lang: 'en', servers: [{ key: 'notes', name: 'Notes', url: mcp.base + '/notes-mcp' }] })
 *       assert.equal(await browser.run(`$t.count('Tools')`), 6)
 *     })
 *   })
 *
 * useBrowser(options) starts it all before the file's first test and stops it after the last. What only that file needs
 * goes in by its options, with no change here or to the MCP server:
 *   mcpFixtures   tools, prompts and resources on a path of the MCP server (McpFixture in mcp-server.ts)
 *   mcpRoute      an HTTP path on the MCP server (Route in mcp-server.ts)
 *   pageRoute     a page, a script or a registry answer on the page server (the same Route), asked before the paths below
 * browser, mcp, origin and desktopUserAgent are set by then, not while the file loads: read them inside the tests.
 *
 * The page server (origin) serves:
 *   any path not below        the script tag bundle (src/auto.js) with one pinned server, `local`: open('?server=local')
 *   /lib.html                 the module (src/index.js) as the global MCPI on an empty page: mount(options)
 *   /demo.html                demo/index.html, with no featured list and the registry here
 *   /add-to-ai.html           <mcp-add-to-ai> alone, with no stylesheet
 *   /mcp-inspector.js, /mcp-inspector.css, /lib.js, /history.js (the global MCPIHistory), /mcp-add-to-ai.js
 *   /mcp-app-frame.html       the frame page a tool's screen opens in
 *   /registry/v0/servers      a stand-in for the MCP Registry, with /registry-slow/ and /registry-flaky/ beside it
 *   /featured-slow.json, /servers-slow.json
 * For a bundle of its own a file calls bundle(entry, globalName) and serves it from its pageRoute at a path that ends in .js:
 * with MCPI_COVERAGE (npm run coverage) scripts/chrome.js measures the scripts that come from this origin by such a path.
 *
 * The steps of a suite follow each other on one page: a suite runs whole, by its name, never one step alone.
 * Skipped when no Chrome is found (set CHROME to its path); `MCPI_BROWSER=0` turns it off.
 */
import { before, after } from 'node:test'
import http from 'node:http'
import { readFileSync } from 'node:fs'
import { build } from 'esbuild'
import { WITH_SDK } from '../../scripts/bundle-options.js'
import { findChrome, openChrome } from '../../scripts/chrome.js'
import { startMcpServer } from './mcp-server.ts'
import type { McpFixture, Route } from './mcp-server.ts'
import { FRAME_PAGE } from '../../src/app-screen.js'

const chrome = process.env.MCPI_BROWSER === '0' ? null : findChrome()
export const skip = process.env.MCPI_BROWSER === '0' ? 'MCPI_BROWSER=0' : !chrome && 'no Chrome found (set CHROME)'
/* On CI a missing Chrome is a broken setup, not a reason to pass with the browser tests left out. */
if (process.env.CI && skip && process.env.MCPI_BROWSER !== '0') throw new Error('CI: browser tests cannot run: ' + skip)

export let mcp: Awaited<ReturnType<typeof startMcpServer>>
/* The name the browser reaches the test server by: not localhost, so the page shares links to it (see startMcpServer). */
export const MCP_HOST = 'mcp.test'
/* A private network name and a page that looks public to the inspector: both are this computer too, by the browser's host rules. */
export const NETWORK_HOST = 'office.internal'
export const PUBLIC_HOST = 'inspector.test'
let page: http.Server
export let origin = ''
export let browser: Awaited<ReturnType<typeof openChrome>>
/* What a step changed in the browser itself and has to put back: the scripts it added to every new page. */
const pageScripts = new Set<string>()
export let desktopUserAgent = ''
/*
 * A step that fails stops before it puts the browser back, and every step after it would then fail with it (a phone width, a phone's
 * user agent, a script that breaks storage). Each step starts from the plain browser instead.
 */
export const plainBrowser = async () => {
  await browser.send('Emulation.clearDeviceMetricsOverride')
  await browser.send('Emulation.setUserAgentOverride', { userAgent: desktopUserAgent })
  await browser.send('Emulation.setEmulatedMedia', { features: [] })
  await browser.send('Network.setBlockedURLs', { urls: [] }).catch(() => {})
  for (const identifier of pageScripts) await browser.send('Page.removeScriptToEvaluateOnNewDocument', { identifier })
}

/* Open and Accept count only once the box has been there for a moment, longer on a busy computer: pressed until it is taken. */
export const agree = async (button: string, press = 'click()') => {
  for (let times = 0; times < 10; times++) {
    await new Promise((done) => setTimeout(done, 700))
    await browser.run(`${button}.${press}; true`)
    if (await browser.run(`(() => { try { return !(${button}) } catch (_) { return true } })()`)) return
  }
  throw new Error('Never taken: ' + button)
}

/* Shortcuts the steps call in the page, as $t: open and mount put them there. */
export const HELPERS = `window.$t = {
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
  /*
   * Where to press a part with the mouse, once it stands still in the middle of the window: the page scrolls smoothly to a server that
   * opened, and may begin to only after the part was brought there. The wheel tells it that a person scrolls: it takes them back no more.
   */
  middle: async (part) => {
    dispatchEvent(new Event('wheel'))
    let box = {}
    for (let same = 0; same < 10; ) {
      part.scrollIntoView({ block: 'center', behavior: 'instant' })
      const now = part.getBoundingClientRect()
      same = now.y === box.y ? same + 1 : 0
      box = now
      await new Promise(requestAnimationFrame)
    }
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  },
}; true`
/*
 * A step starts at the first tab with empty forms, whatever tool the one before left open and filled in: only that is let go of. The
 * page that is left writes what still waits first, or it would come back.
 */
export const forgetPlace = () =>
  browser.run(`(() => {
    dispatchEvent(new Event('pagehide'))
    try {
      for (const storage of [localStorage, sessionStorage]) for (const key of Object.keys(storage)) if (/:(last|inputs)$/.test(key)) storage.removeItem(key)
    } catch {}
    return true
  })()`)
/* The script tag page, at this query. */
export const open = async (query = '') => {
  await forgetPlace()
  await browser.go(origin + '/' + query)
  await browser.run(HELPERS)
}

/*
 * The module on a page of its own (/lib.html), with the stylesheet: mounted with these options as window.inst, its first
 * server opened, and connected by the time this returns. No registry and no address kept in step unless the options say so.
 */
export const mount = async (options: Record<string, unknown>, page = '/lib.html') => {
  await forgetPlace()
  await browser.go(origin + page)
  await browser.run(HELPERS)
  /* In place before anything is measured: on a busy computer it can come after the connection. */
  await browser.run(`new Promise((loaded) => {
    document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/mcp-inspector.css', onload: () => loaded() }))
  })`)
  const settings = Object.assign({ registry: null, syncUrl: false }, options)
  await browser.run(`window.inst = MCPI.mount(document.querySelector('#x'), ${JSON.stringify(settings)}); document.querySelector('.mcpi-server').click(); true`)
  await browser.until(`document.querySelector('.mcpi-status')?.dataset.state === 'connected' || /Connected|연결됨/.test($t.status())`)
}

/* A script built from src/ for a page: as a global when globalName is given, to run as it loads otherwise. */
export const bundle = async (entry: string, globalName?: string) =>
  (await build({ ...WITH_SDK, entryPoints: [entry], bundle: true, format: 'iife', globalName, platform: 'browser', write: false, logLevel: 'silent' }))
    .outputFiles[0].text

export function useBrowser({ mcpFixtures, mcpRoute, pageRoute }: { mcpFixtures?: Record<string, McpFixture>; mcpRoute?: Route; pageRoute?: Route } = {}) {
  before(async () => {
    if (skip) return
    mcp = await startMcpServer({ cors: true, host: MCP_HOST, fixtures: mcpFixtures, route: mcpRoute })
    const js = await bundle('src/auto.js')
    const css = (await build({ entryPoints: ['src/style.css'], bundle: true, write: false, logLevel: 'silent' })).outputFiles[0].text
    /* The add-to-AI-client component alone, on a page with nothing else (no stylesheet either). */
    const addTo = await bundle('src/add-to-ai-auto.js')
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
    const lib = await bundle('src/index.js', 'MCPI')
    /* The history store alone, to test its limits against the browser's own IndexedDB. */
    const historyLib = await bundle('src/history.js', 'MCPIHistory')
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
      server: {
        name: 'io.test/' + name,
        title: 'Found ' + name.toUpperCase(),
        remotes: [{ type: 'streamable-http', url: 'https://' + name + '.example/mcp' }],
      },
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
    /* Two addresses: the first asks for sign-in, the second needs nothing, though the registry offers a key for it. */
    const twoWays = {
      server: {
        name: 'io.test/two-ways',
        title: 'Two ways',
        remotes: [
          { type: 'streamable-http', url: mcp.base + '/oauth-mcp?from=two-ways' },
          { type: 'streamable-http', url: mcp.base + '/mcp?from=two-ways', headers: [{ name: 'X-Two-Key', isSecret: true }] },
        ],
      },
    }
    const registry = {
      'io.test/two-ways': twoWays,
      'io.test/local': entry,
      'io.test/locked': locked,
      'io.test/docs': docs,
      'io.test/retired': retired,
      'io.test/sso': sso,
    }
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
    page = http.createServer(async (req, res) => {
      const full = new URL(req.url!, 'http://x')
      const path = full.pathname
      if (pageRoute && (await pageRoute(req, res, full))) return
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
      if (path === '/mcp-app-frame.html') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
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
}

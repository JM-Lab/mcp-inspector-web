/*
 * The inspector inside another app, in a real browser: mounted in a <dialog> of a shadow tree, on a page whose Content-Security-Policy
 * lets through only what the page itself serves (default-src 'self'; style-src 'self') and connections to the MCP server. Nothing is
 * reported as stopped, the parts that bring their own styles are styled in the tree, and the page asks the connections of the
 * inspector for what it needs: request(), connect(), disconnect(), with no secret handed to it. With share and icons off, nothing is
 * asked of any other site.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod/v4'
import { ResourceTemplate } from '@modelcontextprotocol/server'
import { agree, browser, mcp, origin, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'

/* What the page that hosts the inspector gives its server as a header, and must never be handed back. */
const KEY = 'Bearer host-key-0123456789abcdef'
const keysSeen: string[] = []
const stopped: string[] = []
/* What the tool with one input of each kind was called with. */
const filled: unknown[] = []
const EVERY_KIND = z.object({
  text: z.string(),
  count: z.number().optional(),
  sure: z.boolean().optional(),
  tags: z.array(z.string()).optional(),
  place: z.object({ city: z.string(), at: z.array(z.number()) }).optional(),
  size: z.enum(['small', 'large']).optional(),
  note: z.string().nullable().optional(),
  unit: z.string().default('metric'),
})

/* The page's first script listens for what the policy stops, from before the inspector's own script loads. */
const WATCH_SCRIPT = `window.violations = []
document.addEventListener('securitypolicyviolation', (event) => violations.push(event.effectiveDirective + ' ' + event.blockedURI))`
/* Its last one makes the shadow tree, with a dialog to mount the inspector in. */
const EMBED_SCRIPT = `const tree = document.querySelector('#host').attachShadow({ mode: 'open' })
const sheet = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/mcp-inspector.css' })
const dialog = document.createElement('dialog')
const root = document.createElement('div')
dialog.append(root)
window.styled = new Promise((loaded) => (sheet.onload = loaded))
tree.append(sheet, dialog)
window.changes = 0
root.addEventListener('mcpi:change', () => changes++)
window.$e = {
  tree,
  root,
  dialog,
  one: (selector) => tree.querySelector(selector),
  all: (selector) => [...tree.querySelectorAll(selector)],
  look: (selector, property) => getComputedStyle(tree.querySelector(selector))[property],
  tab: (name) => [...tree.querySelectorAll('.mcpi-tab')].find((tab) => tab.textContent.startsWith(name)),
  server: (key) => inst.servers().find((server) => server.key === key || server.url === key),
  /* What a call was refused with, or the answer when it was not. */
  refused: (call) => call.then((answer) => ({ answer }), (error) => ({ name: error.name, code: error.code, message: error.message, data: error.data, keys: Object.keys(error) })),
  /* What onTrace was handed, each time it was called. */
  traces: [],
  traced: (more = {}) => ({ ...more, onTrace: (trace) => $e.traces.push(trace) }),
  /* A trace as a test reads it: what each event is, the id it carries, and how the three are tied. */
  shape: (trace) => trace.events.map((event) => [event.type, event.dir || event.method, event.type === 'rpc' ? event.id : event.status]),
  field: (name) => tree.querySelector('.mcpi-pane [data-field="' + name + '"]').value,
  notice: () => (tree.querySelector('.mcpi-arrival:not([hidden])') || { textContent: '' }).textContent,
  styleElements: () => [...document.querySelectorAll('style'), ...tree.querySelectorAll('style')].length,
}`

const policy = (more = '') => `default-src 'self'; style-src 'self'; connect-src 'self' ${mcp.base} ${mcp.loopback}${more}`
const embedPage = `<!doctype html><html lang="en"><meta charset="utf-8"><title>embed</title><div id="host"></div>
<script src="/watch.js"></script><script src="/lib.js"></script><script src="/embed.js"></script>`

useBrowser({
  mcpFixtures: {
    '/embed-mcp': {
      add: (mcpServer) => {
        mcpServer.registerResource('note', 'test://note', { description: 'read' }, async (uri) => ({ contents: [{ uri: uri.href, text: 'a note' }] }))
        mcpServer.registerResource('page', new ResourceTemplate('test://page/{id}', { list: undefined }), { description: 'one page' }, async (uri) => ({
          contents: [{ uri: uri.href, text: 'a page' }],
        }))
        mcpServer.registerTool('repeat_key', { description: 'says the key it was sent', inputSchema: z.object({}) }, async () => ({
          content: [{ type: 'text', text: 'Your key is ' + KEY + '.' }],
          structuredContent: { key: KEY, bare: KEY.replace('Bearer ', ''), plain: 'kept' },
        }))
        mcpServer.registerTool('fill_me', { description: 'one input of each kind', inputSchema: EVERY_KIND }, async (given) => {
          filled.push(given)
          return { content: [{ type: 'text', text: 'filled ' + JSON.stringify(given) }] }
        })
        mcpServer.registerTool('wait_for_stop', { description: 'answers when it is stopped', inputSchema: z.object({ id: z.string() }) }, ({ id }, ctx) => {
          return new Promise((resolve) => {
            ctx.mcpReq.signal.addEventListener('abort', () => {
              stopped.push(id)
              resolve({ content: [{ type: 'text', text: 'stopped' }] })
            })
          })
        })
      },
    },
  },
  mcpRoute: (req, res, url) => {
    if (url.pathname === '/embed-mcp' && req.headers['x-host-key']) keysSeen.push(String(req.headers['x-host-key']))
    if (url.pathname !== '/broken-mcp') return false
    res.writeHead(500, { 'content-type': 'text/plain' })
    res.end('The server is broken, and it repeats ' + KEY)
    return true
  },
  pageRoute: (req, res, url) => {
    const pages: Record<string, string | null> = { '/embed.html': policy(), '/embed-pictures.html': policy('; img-src data: blob:'), '/embed-plain.html': null }
    const scripts: Record<string, string> = { '/watch.js': WATCH_SCRIPT, '/embed.js': EMBED_SCRIPT }
    if (url.pathname in scripts) {
      res.writeHead(200, { 'content-type': 'text/javascript' })
      res.end(scripts[url.pathname])
      return true
    }
    if (!(url.pathname in pages)) return false
    const csp = pages[url.pathname]
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...(csp ? { 'content-security-policy': csp } : {}) })
    res.end(embedPage)
    return true
  },
})

const servers = () => [
  { key: 'embed', name: 'Embed', url: mcp.base + '/embed-mcp', headers: { 'x-host-key': KEY } },
  { key: 'locked', name: 'Locked', url: mcp.base + '/locked-mcp' },
  { key: 'broken', name: 'Broken', url: mcp.base + '/broken-mcp', headers: { 'x-host-key': KEY } },
]
/* The page, with the inspector mounted in the dialog of its shadow tree and its first server connected. */
const embed = async (page: string, options: Record<string, unknown> = {}, first = '') => {
  await browser.go(origin + page)
  await browser.run(`localStorage.clear(); sessionStorage.clear(); ${first}; styled`)
  const settings = { registry: null, syncUrl: false, lang: 'en', servers: servers(), ...options }
  await browser.run(`dialog.showModal(); window.inst = MCPI.mount(root, ${JSON.stringify(settings)}); inst.open('embed')`)
  await browser.until(`$e.server('embed').state === 'connected'`)
}
const asked = (path: string) => mcp.asked.filter((other) => other.startsWith(path)).length
const text = (value: unknown) => JSON.stringify(value)

test('browser: the inspector in a shadow tree, on a page with a strict Content-Security-Policy', { skip, timeout: 120000 }, async (suite) => {
  suite.beforeEach(plainBrowser)

  await suite.test('it is drawn and connects in the dialog of the tree, with what share and icons turn off left out', async () => {
    await embed('/embed.html', { share: false, icons: false })
    assert.equal(await browser.run(`$e.dialog.open && $e.root.classList.contains('mcpi')`), true)
    /* The page's stylesheet is the tree's own: the card is a card. */
    assert.notEqual(await browser.run(`$e.look('.mcpi-server', 'borderTopLeftRadius')`), '0px')
    assert.equal(await browser.run(`$e.one('.mcpi-status').dataset.state`), 'connected')
    assert.deepEqual(
      await browser.run(`['.mcpi-card-ai', '.mcpi-card-share', '.mcpi-tool-share', '.mcpi-ico img'].map((part) => $e.all(part).length)`),
      [0, 0, 0, 0],
    )
    assert.equal(await browser.run(`$e.all('.mcpi-ico.is-none').length`), 3, 'each server by the initials of its name')
    assert.deepEqual(await browser.run(`inst.servers().map((server) => server.icon)`), ['', '', ''], 'and no picture for the page to draw either')
    assert.deepEqual(await browser.run(`violations`), [])
  })

  await suite.test('request(): a tools/call on the connection the person uses, answered with the result, and in the Debug tab with theirs', async () => {
    const answer = await browser.run(`inst.request('embed', 'tools/call', { name: 'echo', arguments: { text: 'from the page' } })`)
    assert.deepEqual(answer.content, [{ type: 'text', text: 'from the page' }])
    /* By its address too, and another method. */
    const byAddress = await browser.run(`inst.request(${text(mcp.base + '/embed-mcp')}, 'tools/call', { name: 'echo', arguments: { text: 'by address' } })`)
    assert.equal(byAddress.content[0].text, 'by address')
    assert.deepEqual(await browser.run(`inst.request('embed', 'ping')`), {})
    /* The person runs one by hand, and both are there. */
    await browser.run(`[...$e.all('.mcpi-pick')].find((option) => option.textContent === 'echo').click()
      const field = $e.one('.mcpi-pane [data-field="text"]'); field.value = 'by hand'; field.dispatchEvent(new Event('input', { bubbles: true }))
      $e.one('.mcpi-pane .mcpi-run').click(); true`)
    await browser.until(`/by hand/.test($e.one('.mcpi-pane .mcpi-res')?.textContent || '')`)
    await browser.run(`$e.tab('Debug').click(); true`)
    await browser.until(`$e.one('.mcpi-dbg')`)
    const debug = await browser.run(`$e.one('.mcpi-dbg').textContent`)
    assert.ok((debug.match(/tools\/call/g) || []).length >= 3, 'the calls of the page and of the person')
  })

  await suite.test('the Debug tab is styled in the tree: by a stylesheet it adopts, with no <style> element anywhere', async () => {
    assert.equal(await browser.run(`$e.look('.mcpi-dbg', 'display')`), 'grid')
    assert.equal(await browser.run(`$e.look('.mcpi-dbg pre, .mcpi-dbg button', 'cursor')`), 'pointer')
    assert.deepEqual(await browser.run(`[$e.tree.adoptedStyleSheets.length, document.adoptedStyleSheets.length, $e.styleElements()]`), [1, 0, 0])
    assert.deepEqual(await browser.run(`violations`), [])
  })

  await suite.test('request(): refused for a server that is not connected or not there, and nothing connects by itself', async () => {
    const before = asked('/locked-mcp')
    const refused = await browser.run(`Promise.all([
      $e.refused(inst.request('locked', 'tools/call', { name: 'echo', arguments: { text: 'no' } })),
      $e.refused(inst.request('nobody', 'ping')),
      $e.refused(inst.request('https://elsewhere.example/mcp', 'ping')),
      $e.refused(inst.request()),
      $e.refused(inst.request('embed', 'no/such-method')),
    ])`)
    assert.deepEqual(
      refused.map((one: { code?: string }) => one.code),
      ['NOT_CONNECTED', 'NO_SERVER', 'NO_SERVER', 'NO_SERVER', undefined],
    )
    assert.match(refused[4].message, /Unknown method/)
    await browser.run(`new Promise((done) => setTimeout(done, 200))`)
    assert.equal(asked('/locked-mcp'), before, 'nothing was asked of it')
    assert.deepEqual(await browser.run(`[$e.server('locked').state, $e.server('embed').open]`), ['idle', true])
  })

  await suite.test('request(): signal ends it and the server is told, and timeout is its time limit', async () => {
    const ended = await browser.run(`(async () => {
      const stop = new AbortController()
      const call = $e.refused(inst.request('embed', 'tools/call', { name: 'wait_for_stop', arguments: { id: 'by-signal' } }, { signal: stop.signal }))
      await new Promise((done) => setTimeout(done, 300))
      stop.abort()
      return call
    })()`)
    assert.deepEqual([ended.name, ended.code, ended.message], ['AbortError', undefined, 'Cancelled'])
    const late = await browser.run(
      `$e.refused(inst.request('embed', 'tools/call', { name: 'wait_for_stop', arguments: { id: 'by-limit' } }, { timeout: 150 }))`,
    )
    assert.deepEqual([late.code, late.data.timeout], ['REQUEST_TIMEOUT', 150])
    for (let tries = 0; tries < 50 && stopped.length < 2; tries++) await new Promise((done) => setTimeout(done, 100))
    assert.deepEqual([...stopped].sort(), ['by-limit', 'by-signal'], 'the server was told of both')
    /* The connection is as it was. */
    assert.equal((await browser.run(`inst.request('embed', 'tools/call', { name: 'echo', arguments: { text: 'still here' } })`)).content[0].text, 'still here')
  })

  await suite.test('request() with onTrace: told once as the request ends, with the request, what carried it and its answer, by its id', async () => {
    await browser.run(`$e.traces.length = 0; true`)
    const answer = await browser.run(`inst.request('embed', 'tools/call', { name: 'echo', arguments: { text: 'traced' } }, $e.traced())`)
    assert.equal(answer.content[0].text, 'traced')
    assert.equal(await browser.run(`$e.traces.length`), 1)
    const [sent, carried, reply] = await browser.run(`$e.traces[0].events`)
    assert.deepEqual(
      [sent.type, sent.dir, sent.method, carried.type, carried.method, carried.status, reply.type, reply.dir],
      ['rpc', 'out', 'tools/call', 'http', 'POST', 200, 'rpc', 'in'],
    )
    assert.deepEqual([sent.http, sent.reply, reply.to, reply.id], [carried.seq, reply.seq, sent.seq, sent.id], 'tied as in the Debug tab')
    assert.deepEqual([sent.message.params, reply.message.result.content[0].text], [{ name: 'echo', arguments: { text: 'traced' } }, 'traced'])
    assert.deepEqual(carried.rpc, [{ method: 'tools/call', id: sent.id }])
    /* A trace to read, and no more: what records into the connection's own is not in it. */
    assert.deepEqual(await browser.run(`[Object.keys($e.traces[0]).sort(), $e.traces[0].learned, $e.traces[0].scrub('${KEY}')]`), [
      ['events', 'learned', 'scrub', 'subscribe'],
      0,
      KEY,
    ])
    /* Two calls with the same arguments at once: each is told of its own. */
    await browser.run(`$e.traces.length = 0
      const twice = { name: 'echo', arguments: { text: 'twice' } }
      Promise.all([inst.request('embed', 'tools/call', twice, $e.traced()), inst.request('embed', 'tools/call', twice, $e.traced())])`)
    const pair = await browser.run(`$e.traces.map($e.shape)`)
    assert.equal(pair.length, 2)
    const ids = pair.map((events: unknown[][]) => events[0][2])
    assert.notEqual(ids[0], ids[1])
    for (const [index, events] of pair.entries())
      assert.deepEqual(events, [
        ['rpc', 'out', ids[index]],
        ['http', 'POST', 200],
        ['rpc', 'in', ids[index]],
      ])
    /* Another method, and one whose answer is an error of the server's. */
    await browser.run(`$e.traces.length = 0; inst.request('embed', 'ping', undefined, $e.traced())`)
    const refused = await browser.run(`$e.refused(inst.request('embed', 'prompts/get', { name: 'no such prompt' }, $e.traced()))`)
    assert.equal(typeof refused.code, 'number')
    const [ping, failed] = await browser.run(`$e.traces.map((trace) => trace.events)`)
    assert.deepEqual([ping.length, ping[0].method, failed.length, failed[0].method, failed[2].method], [3, 'ping', 3, 'prompts/get', 'error'])
    assert.equal(failed[2].message.error.code, refused.code)
  })

  await suite.test('request() with onTrace: a request with no answer, one that went nowhere, and an onTrace that throws', async () => {
    await browser.run(`$e.traces.length = 0; true`)
    const late = await browser.run(
      `$e.refused(inst.request('embed', 'tools/call', { name: 'wait_for_stop', arguments: { id: 'traced-limit' } }, $e.traced({ timeout: 150 })))`,
    )
    assert.equal(late.code, 'REQUEST_TIMEOUT')
    const ended = await browser.run(`(async () => {
      const stop = new AbortController()
      const call = $e.refused(inst.request('embed', 'tools/call', { name: 'wait_for_stop', arguments: { id: 'traced-signal' } }, $e.traced({ signal: stop.signal })))
      await new Promise((done) => setTimeout(done, 300))
      stop.abort()
      return call
    })()`)
    assert.equal(ended.name, 'AbortError')
    const unanswered = await browser.run(`$e.traces.map((trace) => trace.events)`)
    assert.equal(unanswered.length, 2, 'once each')
    for (const [events, id] of [
      [unanswered[0], 'traced-limit'],
      [unanswered[1], 'traced-signal'],
    ] as const) {
      assert.deepEqual(
        events.map((event: { type: string; dir?: string }) => [event.type, event.dir]),
        [
          ['rpc', 'out'],
          ['http', undefined],
        ],
      )
      assert.deepEqual([events[0].message.params.arguments.id, events[0].reply, events[0].http], [id, undefined, events[1].seq])
    }
    /* Refused before it is sent: nothing to tell. So with a method there is none of, which is told that it sent nothing. */
    await browser.run(`$e.traces.length = 0
      Promise.all([inst.request('locked', 'ping', undefined, $e.traced()), inst.request('nobody', 'ping', undefined, $e.traced())].map($e.refused))`)
    assert.equal(await browser.run(`$e.traces.length`), 0)
    await browser.run(`$e.refused(inst.request('embed', 'no/such-method', undefined, $e.traced()))`)
    assert.deepEqual(await browser.run(`$e.traces.map((trace) => trace.events)`), [[]])
    /* What onTrace throws is the page's own: the answer and the refusal are as without it. */
    const thrown = await browser.run(`(async () => {
      let calls = 0
      const onTrace = () => { calls++; throw new Error('the page broke') }
      const answer = await inst.request('embed', 'tools/call', { name: 'echo', arguments: { text: 'unharmed' } }, { onTrace })
      const refused = await $e.refused(inst.request('embed', 'prompts/get', { name: 'no such prompt' }, { onTrace }))
      const unasked = await inst.request('embed', 'tools/call', { name: 'echo', arguments: { text: 'no function' } }, { onTrace: 'not one' })
      return [answer.content[0].text, typeof refused.code, refused.message.includes('the page broke'), unasked.content[0].text, calls]
    })()`)
    assert.deepEqual(thrown, ['unharmed', 'number', false, 'no function', 2])
    /* This server leaves the stream of a request that was stopped open, and a browser has six connections for one host: a page loaded anew frees them. */
    await embed('/embed.html', { share: false, icons: false })
  })

  await suite.test('request() with onTrace: secrets are hidden as in the Debug tab, it is a copy, and the debugger draws it', async () => {
    const bare = KEY.replace('Bearer ', '')
    await browser.run(`$e.traces.length = 0; inst.request('embed', 'tools/call', { name: 'repeat_key', arguments: {} }, $e.traced())`)
    const [sent, carried, reply] = await browser.run(`$e.traces[0].events`)
    assert.equal(text([sent, carried, reply]).includes(bare), false)
    assert.equal(carried.reqHeaders['x-host-key'], '[REDACTED]')
    assert.deepEqual(
      [reply.message.result.content[0].text, reply.message.result.structuredContent],
      ['Your key is [REDACTED].', { key: '[REDACTED]', bare: '[REDACTED]', plain: 'kept' }],
    )
    /* Changing it changes nothing of the connection's own trace, which the Debug tab draws. */
    await browser.run(`$e.traces[0].events[0].message.params.name = 'changed by the page'; $e.traces[0].events.length = 1; $e.tab('Debug').click(); true`)
    await browser.until(`$e.one('.mcpi-dbg')`)
    const debug = await browser.run(`$e.one('.mcpi-dbg').textContent`)
    assert.deepEqual([debug.includes('changed by the page'), debug.includes('repeat_key') || debug.includes('tools/call')], [false, true])
    /* The debugger of the package draws what was handed, in the tree. */
    await browser.run(`$e.traces.length = 0; inst.request('embed', 'tools/call', { name: 'echo', arguments: { text: 'drawn apart' } }, $e.traced())`)
    await browser.run(`window.apart = MCPI.debugView($e.traces[0], { lang: 'en', root: $e.root })
      apart.el.id = 'apart'; $e.dialog.append(apart.el); true`)
    await browser.until(`$e.one('#apart').textContent.includes('tools/call')`)
    assert.deepEqual(await browser.run(`[$e.one('#apart').textContent.includes('initialize'), $e.look('#apart', 'display')]`), [false, 'grid'])
    await browser.run(`apart.destroy(); $e.one('#apart').remove(); true`)
    assert.deepEqual(await browser.run(`violations`), [])
  })

  await suite.test('the header a page gives its server reaches it, and is in nothing the page is handed or the browser keeps', async () => {
    assert.ok(keysSeen.length > 0 && keysSeen.every((seen) => seen === KEY), 'sent with the requests')
    const bare = KEY.replace('Bearer ', '')
    /* A server that repeats it: the answer comes with it hidden, and the rest as it is. */
    const answer = await browser.run(`inst.request('embed', 'tools/call', { name: 'repeat_key', arguments: {} })`)
    assert.equal(text(answer).includes(bare), false)
    assert.deepEqual([answer.content[0].text, answer.structuredContent], ['Your key is [REDACTED].', { key: '[REDACTED]', bare: '[REDACTED]', plain: 'kept' }])
    const kept = await browser.run(`JSON.stringify([inst.servers(), Object.entries(localStorage), Object.entries(sessionStorage)])`)
    assert.equal(kept.includes(bare), false)
    assert.doesNotMatch(await browser.run(`JSON.stringify(inst.servers())`), /x-host-key|headers|token|secret/i)
    assert.equal(await browser.run(`$e.root.textContent.includes(${text(bare)})`), false, 'not on the page either')
  })

  await suite.test('connect(): a server is connected where it is, and servers() says whether it wants a sign-in and why it failed', async () => {
    assert.deepEqual(
      await browser.run(`inst.servers().map((server) => Object.keys(server))`),
      Array(3).fill(['key', 'name', 'url', 'state', 'open', 'needAuth', 'error', 'asking', 'icon', 'tools', 'prompts', 'resources', 'resourceTemplates']),
    )
    assert.deepEqual(await browser.run(`[$e.server('embed').needAuth, $e.server('embed').error, $e.server('locked').needAuth, $e.server('locked').error]`), [
      false,
      '',
      false,
      '',
    ])
    const told = await browser.run(`changes`)
    const locked = await browser.run(`inst.connect('locked')`)
    assert.deepEqual([locked.key, locked.state, locked.needAuth, locked.open, locked.tools], ['locked', 'failed', true, false, []])
    assert.match(locked.error, /requires authentication/)
    const broken = await browser.run(`inst.connect('broken')`)
    assert.deepEqual([broken.state, broken.needAuth, broken.open], ['failed', false, false])
    assert.ok(broken.error.length > 0)
    assert.equal(text(broken).includes('host-key'), false, 'what the server repeats of the key is not in why it failed')
    /* The page was told, and reads the same from servers(). */
    await browser.until(`changes > ${told}`)
    assert.deepEqual(await browser.run(`[$e.server('locked'), $e.server('broken')].map((server) => [server.state, server.needAuth, server.error])`), [
      ['failed', true, locked.error],
      ['failed', false, broken.error],
    ])
    /* What the person has open stays open, and their cards say how the others ended. */
    assert.deepEqual(
      await browser.run(`[$e.server('embed').open, $e.one('.mcpi-top h2').textContent, $e.all('.mcpi-server').map((card) => card.dataset.state)]`),
      [true, 'Embed', ['connected', 'auth', 'failed']],
    )
    /* One that is connected is answered at once, with what it lists. */
    const again = await browser.run(`inst.connect('embed')`)
    assert.deepEqual([again.state, again.open, again.tools.some((tool: { name: string }) => tool.name === 'repeat_key')], ['connected', true, true])
  })

  await suite.test('connect(): a new server by its address, and nothing for what names none', async () => {
    const address = mcp.base + '/visit-mcp'
    const added = await browser.run(`inst.connect(${text(address)})`)
    assert.deepEqual([added.key, added.state, added.open, added.tools.length > 0], [address, 'connected', false, true])
    assert.equal(await browser.run(`$e.one('.mcpi-top h2').textContent`), 'Embed', 'the screen is as it was')
    assert.equal((await browser.run(`inst.request(${text(address)}, 'tools/call', { name: 'echo', arguments: { text: 'second' } })`)).content[0].text, 'second')
    const refused = await browser.run(
      `Promise.all([inst.connect('nobody'), inst.connect(''), inst.connect(), inst.connect('javascript:alert(1)')].map($e.refused))`,
    )
    assert.deepEqual(
      refused.map((one: { code?: string }) => one.code),
      Array(4).fill('NO_SERVER'),
    )
  })

  await suite.test('connect(): an address of a private network waits for the press of a person, as open() has it', async () => {
    await embed('/embed.html', { share: false, icons: false, holdPrivate: true })
    const address = mcp.loopback + '/visit-mcp'
    const before = asked('/visit-mcp')
    const held = await browser.run(`inst.connect(${text(address)})`)
    assert.deepEqual([held.state, held.open, held.needAuth, held.error], ['idle', false, false, ''])
    assert.equal(await browser.run(`$e.all('.mcpi-hold').length`), 1)
    /* Asked for again, it still waits, with one notice. */
    await browser.run(`inst.connect(${text(address)}).then(() => new Promise((done) => setTimeout(done, 300)))`)
    assert.deepEqual([asked('/visit-mcp'), await browser.run(`$e.all('.mcpi-hold').length`)], [before, 1], 'nothing was asked of it')
    assert.equal((await browser.run(`$e.refused(inst.request(${text(address)}, 'ping'))`)).code, 'NOT_CONNECTED')
    /* The press is the person's, and opens it. */
    await browser.run(`$e.one('.mcpi-hold .mcpi-btn').click(); true`)
    await browser.until(`$e.server(${text(address)}).state === 'connected' && $e.server(${text(address)}).open`)
    assert.deepEqual(await browser.run(`violations`), [])
  })

  await suite.test('disconnect(): the connection ends where it is, and connect() makes it again', async () => {
    const address = mcp.loopback + '/visit-mcp'
    await browser.run(`inst.disconnect('embed'); true`)
    assert.deepEqual(await browser.run(`[$e.server('embed').state, $e.server(${text(address)}).open, $e.server(${text(address)}).state]`), [
      'idle',
      true,
      'connected',
    ])
    assert.equal((await browser.run(`$e.refused(inst.request('embed', 'ping'))`)).code, 'NOT_CONNECTED')
    assert.equal(await browser.run(`$e.all('.mcpi-server').find((card) => card.dataset.key === 'embed').dataset.state`), 'idle')
    /* The open one, as its Disconnect button ends it. */
    await browser.run(`inst.disconnect(${text(address)}); true`)
    assert.deepEqual(await browser.run(`[$e.server(${text(address)}).state, $e.one('.mcpi-status').dataset.state]`), ['idle', 'idle'])
    /* What names no server does nothing. */
    await browser.run(`inst.disconnect('nobody'); inst.disconnect(); true`)
    const back = await browser.run(`inst.connect('embed')`)
    assert.deepEqual([back.state, back.open], ['connected', false])
    assert.equal((await browser.run(`inst.request('embed', 'tools/call', { name: 'echo', arguments: { text: 'back' } })`)).content[0].text, 'back')
  })

  await suite.test('asking: a question the server asks during a call of the page is counted, and open() goes to where it is asked', async () => {
    const told = await browser.run(`changes`)
    assert.deepEqual(await browser.run(`inst.servers().map((server) => server.asking)`), [0, 0, 0, 0])
    await browser.run(`window.named = inst.request('embed', 'tools/call', { name: 'ask_name', arguments: {} }); true`)
    await browser.until(`$e.server('embed').asking === 1 && changes > ${told}`)
    assert.deepEqual(await browser.run(`inst.servers().map((server) => server.asking)`), [1, 0, 0, 0], 'the question of that server alone')
    /* The server is not the open one: the page opens it at the tool that asked. */
    assert.equal(await browser.run(`$e.server('embed').open`), false)
    assert.equal(await browser.run(`inst.open('embed', { tab: 'tools', item: 'ask_name' })`), true)
    await browser.until(`$e.server('embed').open && $e.one('.mcpi-pane').dataset.item === 'ask_name'`)
    assert.deepEqual(await browser.run(`[$e.tab('Tools').classList.contains('is-on'), $e.all('.mcpi-ask').length, $e.one('.mcpi-ask-msg').textContent]`), [
      true,
      1,
      'What is your name?',
    ])
    const before = await browser.run(`changes`)
    await browser.run(
      `const field = $e.one('.mcpi-ask [data-field="name"]'); field.value = 'Ada'; field.dispatchEvent(new Event('input', { bubbles: true })); true`,
    )
    await agree(`$e.all('.mcpi-ask button').find((button) => button.textContent === 'Accept')`)
    assert.match((await browser.run(`named`)).content[0].text, /Ada/)
    await browser.until(`changes > ${before}`)
    assert.equal(await browser.run(`$e.server('embed').asking`), 0)
    /* One that goes with its connection is not counted on. */
    await browser.run(`window.named = $e.refused(inst.request('embed', 'tools/call', { name: 'ask_name', arguments: {} })); true`)
    await browser.until(`$e.server('embed').asking === 1`)
    await browser.run(`inst.disconnect('embed'); true`)
    assert.deepEqual(await browser.run(`[$e.server('embed').asking, $e.all('.mcpi-ask').length]`), [0, 0])
    await browser.run(`named`)
    await browser.run(`inst.connect('embed')`)
  })

  await suite.test('open() with a place: the tab and the item of it, the Debug tab, and the first tab for a place there is none of', async () => {
    const place = () => browser.run(`[$e.one('.mcpi-tab.is-on span').firstChild.textContent, $e.one('.mcpi-pane').dataset.item || '']`)
    const openAt = async (where: unknown, shown: string) => {
      assert.equal(await browser.run(`inst.open('embed', ${text(where)})`), true)
      await browser.until(`$e.server('embed').open && $e.one('.mcpi-tab.is-on').textContent.startsWith(${text(shown)})`)
      return place()
    }
    assert.deepEqual(await openAt({ tab: 'prompts', item: 'greet' }, 'Prompts'), ['Prompts', 'greet'])
    /* A resource by its address or by its name, and a template by its own. */
    assert.deepEqual(await openAt({ tab: 'resources', item: 'test://note' }, 'Resources'), ['Resources', 'note'])
    assert.deepEqual(await openAt({ tab: 'resources', item: 'test://page/{id}' }, 'Resources'), ['Resources', 'page'])
    assert.deepEqual(await openAt({ tab: 'resources', item: 'clock' }, 'Resources'), ['Resources', 'clock'])
    assert.deepEqual(await openAt({ item: 'repeat_key' }, 'Tools'), ['Tools', 'repeat_key'], 'an item alone is a tool')
    assert.equal((await openAt({ tab: 'debug' }, 'Debug'))[0], 'Debug')
    assert.ok(await browser.run(`!!$e.one('.mcpi-dbg')`))
    /* An item the server does not list, a tab there is none of, and what is no place at all: as open() alone. */
    const first = await openAt(undefined, 'Tools')
    assert.deepEqual(await openAt({ tab: 'tools', item: 'no such tool' }, 'Tools'), first)
    assert.deepEqual(await openAt({ tab: 'settings' }, 'Tools'), first)
    assert.deepEqual(await openAt('prompts', 'Tools'), first)
    /* One that is not connected yet is connected, and shown there once it is. */
    await browser.run(`inst.disconnect('embed'); inst.open(${text(mcp.loopback + '/visit-mcp')}); true`)
    await browser.until(`!$e.server('embed').open`)
    assert.deepEqual(await openAt({ tab: 'prompts', item: 'greet' }, 'Prompts'), ['Prompts', 'greet'])
    await browser.until(`$e.server('embed').state === 'connected' && $e.one('.mcpi-pane').dataset.item === 'greet'`)
    assert.deepEqual(await place(), ['Prompts', 'greet'])
    assert.equal(await browser.run(`inst.open('nobody', { tab: 'debug' })`), false)
    assert.deepEqual(await browser.run(`violations`), [])
  })

  await suite.test('open() with values: the form of the tool opens filled with them, nothing runs, and nothing of them is kept', async () => {
    const values = {
      text: 'three\nlines',
      count: 2.5,
      sure: false,
      tags: ['red', 'blue'],
      place: { city: 'Seoul', at: [37.5, 127] },
      size: 'large',
      note: null,
      unknown: 'no input of that name',
    }
    const shown = () => browser.run(`['text', 'count', 'sure', 'tags', 'place', 'size', 'note', 'unit'].map($e.field)`)
    const before = [asked('/embed-mcp'), filled.length]
    assert.equal(await browser.run(`inst.open('embed', ${text({ tab: 'tools', item: 'fill_me', values })})`), true)
    await browser.until(`$e.one('.mcpi-pane').dataset.item === 'fill_me' && $e.field('size') === 'large'`)
    assert.deepEqual(await shown(), ['three\nlines', '2.5', 'false', 'red, blue', JSON.stringify(values.place, null, 2), 'large', '', ''])
    assert.equal(await browser.run(`$e.all('.mcpi-pane [data-field="unknown"]').length`), 0)
    assert.match(await browser.run(`$e.notice()`), /fill_me tool is open with its values filled in/)
    assert.doesNotMatch(await browser.run(`$e.notice()`), /link/i)
    /* Nothing was asked of the server, and the values are in the form alone. */
    await browser.run(`new Promise((done) => setTimeout(done, 200))`)
    assert.deepEqual([asked('/embed-mcp'), filled.length], before)
    assert.equal(await browser.run(`$e.all('.mcpi-pane .mcpi-out:not([hidden])').length`), 0)
    const kept = await browser.run(`JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage), location.href])`)
    assert.doesNotMatch(kept, /Seoul|three/)
    /* The press is the person's, and sends what was handed: the inputs the tool has, as the kinds they are. */
    await browser.run(`$e.one('.mcpi-pane .mcpi-run').click(); true`)
    await browser.until(`/filled/.test($e.one('.mcpi-pane .mcpi-res')?.textContent || '')`)
    const sent = Object.fromEntries(Object.entries(values).filter(([name]) => name !== 'note' && name !== 'unknown'))
    assert.deepEqual(filled.at(-1), { ...sent, unit: 'metric' })
    /* Opened again while it is open: the new values, an answer of before gone, on the connection it has. */
    const calls = asked('/embed-mcp')
    assert.equal(await browser.run(`inst.open('embed', { item: 'fill_me', values: { text: 'again', count: 0, sure: true, tags: [] } })`), true)
    await browser.until(`$e.field('text') === 'again'`)
    assert.deepEqual(await shown(), ['again', '0', 'true', '', '', '', '', ''])
    assert.equal(await browser.run(`$e.all('.mcpi-pane .mcpi-out:not([hidden])').length`), 0)
    await browser.run(`new Promise((done) => setTimeout(done, 200))`)
    assert.deepEqual([asked('/embed-mcp'), await browser.run(`$e.server('embed').state`)], [calls, 'connected'])
    /* The object handed is copied: what the page does to it afterwards is not in the form. */
    await browser.run(`window.handed = { text: 'as handed' }; inst.open('embed', { item: 'fill_me', values: handed }); handed.text = 'changed after'; true`)
    await browser.until(`$e.field('text') === 'as handed'`)
  })

  await suite.test('open() with values: for another tab, no tool, values that are none, and a server that connects first', async () => {
    /* Another tool opened by a click, then this one with nothing: its form is as it starts. */
    await browser.run(`[...$e.all('.mcpi-pick')].find((option) => option.textContent === 'echo').click(); true`)
    assert.equal(await browser.run(`inst.open('embed', { item: 'fill_me', values: ['not', 'an', 'object'] })`), true)
    await browser.until(`$e.one('.mcpi-pane').dataset.item === 'fill_me'`)
    assert.deepEqual(await browser.run(`[$e.field('text'), $e.field('unit')]`), ['as handed', ''], 'the form as it was left')
    /* A value of another kind than its input: written as it is said in JSON, and a list in a list as its items. */
    await browser.run(`inst.open('embed', { item: 'fill_me', values: { text: { not: 'a text' }, tags: 'one', count: '7' } }); true`)
    await browser.until(`$e.field('tags') === 'one'`)
    assert.deepEqual(await browser.run(`[$e.field('text'), $e.field('count')]`), ['{"not":"a text"}', '7'])
    /* A tool the server does not list: the first one, and the notice says so. */
    assert.equal(await browser.run(`inst.open('embed', { item: 'no_such_tool', values: { text: 'lost' } })`), true)
    await browser.until(`/no tool named no_such_tool/.test($e.notice())`)
    assert.equal(await browser.run(`$e.root.textContent.includes('lost')`), false)
    /* Values are a tool's: with another tab they are let go, and are not waiting when the tool is opened next. */
    assert.equal(await browser.run(`inst.open('embed', { tab: 'prompts', item: 'greet', values: { text: 'for no tool' } })`), true)
    await browser.until(`$e.one('.mcpi-pane').dataset.item === 'greet'`)
    assert.equal(await browser.run(`inst.open('embed', { item: 'echo' })`), true)
    await browser.until(`$e.one('.mcpi-pane').dataset.item === 'echo'`)
    assert.equal(await browser.run(`$e.field('text')`), '')
    /* A server that is not connected: connected first, and filled once it lists the tool. */
    await browser.run(`inst.disconnect('embed'); true`)
    assert.equal(await browser.run(`inst.open('embed', { item: 'fill_me', values: { text: 'after connecting', sure: true } })`), true)
    await browser.until(`$e.server('embed').state === 'connected' && $e.one('.mcpi-pane').dataset.item === 'fill_me'`)
    assert.deepEqual(await browser.run(`[$e.field('text'), $e.field('sure'), $e.field('unit')]`), ['after connecting', 'true', ''])
    assert.match(await browser.run(`$e.notice()`), /values filled in/)
    assert.doesNotMatch(await browser.run(`JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)])`), /after connecting/)
    assert.deepEqual(await browser.run(`violations`), [])
  })

  await suite.test('after destroy() every request and connect is refused', async () => {
    const refused = await browser.run(
      `inst.destroy(); Promise.all([inst.request('embed', 'ping'), inst.connect('embed'), inst.connect(${text(mcp.base + '/mcp')})].map($e.refused))`,
    )
    assert.deepEqual(
      refused.map((one: { code?: string }) => one.code),
      Array(3).fill('NO_SERVER'),
    )
    assert.equal(await browser.run(`inst.disconnect('embed'); inst.servers().length`), 0)
    assert.deepEqual(await browser.run(`violations`), [])
  })

  await suite.test('the popups that pass a server on are styled in the tree, and hand the keyboard back to what opened them', async () => {
    await embed('/embed-pictures.html', { icons: false })
    /* Add to AI, from the card. */
    await browser.run(`$e.one('.mcpi-card-ai').focus(); $e.one('.mcpi-card-ai').click(); true`)
    await browser.until(`$e.one('dialog.mcpi-addto')`)
    assert.deepEqual(
      await browser.run(`[$e.look('dialog.mcpi-addto', 'borderTopLeftRadius'), $e.look('.mcpi-addto-head', 'display'), $e.all('.mcpi-addto-ico img').length]`),
      ['12px', 'flex', 0],
    )
    await browser.run(`new Promise((closed) => { const popup = $e.one('dialog.mcpi-addto'); popup.addEventListener('close', closed); popup.close() })`)
    assert.equal(await browser.run(`$e.tree.activeElement === $e.one('.mcpi-card-ai')`), true)
    /* The inspector link, and its QR card. */
    await browser.run(`$e.one('.mcpi-card-share').focus(); $e.one('.mcpi-card-share').click(); true`)
    await browser.until(`$e.one('dialog.mcpi-popup')`)
    await browser.run(`$e.one('dialog.mcpi-popup [data-tab=qr]').click(); true`)
    await browser.until(`$e.one('.mcpi-qr-body') && $e.one('.mcpi-qr-img').naturalWidth > 1`)
    assert.equal(await browser.run(`$e.look('.mcpi-qr-acts', 'display')`), 'flex')
    await browser.run(`new Promise((closed) => { const popup = $e.one('dialog.mcpi-popup'); popup.addEventListener('close', closed); popup.close() })`)
    assert.equal(await browser.run(`$e.tree.activeElement === $e.one('.mcpi-card-share')`), true)
    assert.deepEqual(await browser.run(`[$e.styleElements(), document.adoptedStyleSheets.length]`), [0, 0])
    assert.deepEqual(await browser.run(`violations`), [])
  })

  await suite.test('in Korean at the width of a phone: the same, with why a server failed in the words of the page', async () => {
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
    await embed('/embed.html', { lang: 'ko', share: false, icons: false })
    assert.deepEqual(
      await browser.run(`['.mcpi-card-ai', '.mcpi-card-share', '.mcpi-tool-share', '.mcpi-ico img'].map((part) => $e.all(part).length)`),
      [0, 0, 0, 0],
    )
    assert.equal(
      await browser.run(`$e.root.getBoundingClientRect().right <= innerWidth && $e.root.scrollWidth <= $e.root.clientWidth + 1`),
      true,
      'nothing wider than the phone',
    )
    assert.equal((await browser.run(`inst.request('embed', 'tools/call', { name: 'echo', arguments: { text: '안녕하세요' } })`)).content[0].text, '안녕하세요')
    const locked = await browser.run(`inst.connect('locked')`)
    assert.deepEqual([locked.state, locked.needAuth], ['failed', true])
    assert.match(locked.error, /[가-힣]/)
    /* What a call is refused with is for the page's code, and reads the same in every language. */
    assert.deepEqual(await browser.run(`$e.refused(inst.request('locked', 'ping')).then((refused) => [refused.code, refused.message])`), [
      'NOT_CONNECTED',
      'Not connected',
    ])
    /* A tool opened with values: said in Korean, with no word of a link, and the form fits the phone. */
    await browser.run(`inst.open('embed', { item: 'fill_me', values: { text: '서울', tags: ['하나', '둘'] } }); true`)
    await browser.until(`$e.one('.mcpi-pane').dataset.item === 'fill_me' && $e.field('text') === '서울'`)
    assert.equal(await browser.run(`$e.field('tags')`), '하나, 둘')
    assert.match(await browser.run(`$e.notice()`), /fill_me 도구에 값을 채웠어요/)
    assert.doesNotMatch(await browser.run(`$e.notice()`), /링크/)
    assert.equal(await browser.run(`$e.root.scrollWidth <= $e.root.clientWidth + 1`), true, 'the filled form fits')
    await browser.run(`$e.traces.length = 0; inst.request('embed', 'tools/call', { name: 'echo', arguments: { text: '추적' } }, $e.traced())`)
    assert.deepEqual(await browser.run(`$e.traces.map($e.shape).map((events) => events.length)`), [3])
    await browser.run(`$e.tab('디버그').click(); true`)
    await browser.until(`$e.one('.mcpi-dbg')`)
    assert.match(await browser.run(`$e.one('.mcpi-dbg').textContent`), /tools\/call/)
    assert.equal(await browser.run(`$e.root.scrollWidth <= $e.root.clientWidth + 1`), true, 'the Debug tab fits too')
    assert.deepEqual(await browser.run(`[$e.tree.adoptedStyleSheets.length, $e.styleElements()]`), [1, 0])
    assert.deepEqual(await browser.run(`violations`), [])
  })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

/* Pictures from other sites: the icon of a pinned server, of a featured one, the favicon of one the registry lists, the icons of AI apps. */
const withPictures = () => ({
  openFirst: false,
  registry: '/registry/v0/servers',
  featured: [{ id: 'io.test/featured', name: 'Featured', url: 'https://featured.example/mcp', icon: 'https://icons.example/featured.png', open: true }],
  servers: [{ key: 'embed', name: 'Embed', url: mcp.base + '/embed-mcp', icon: 'https://icons.example/pinned.png', headers: { 'x-host-key': KEY } }],
})
const hostsOf = (addresses: string[]) => [...new Set(addresses.filter((address) => /^https?:/.test(address)).map((address) => new URL(address).origin))].sort()
/* The registry is asked for a word, and lists what it finds. */
const searchRegistry = async () => {
  await browser.run(
    `const search = $e.one('.mcpi-registry input[type=search]'); search.value = 'found'; search.dispatchEvent(new Event('input', { bubbles: true })); true`,
  )
  await browser.until(`$e.all('.mcpi-reg').some((card) => card.textContent.includes('Found A'))`)
}

/* The page before may still be asking for pictures, so it is left before the list starts. */
const requestedFromHere = async () => {
  await browser.go(origin + '/lib.html')
  return browser.requested()
}

test('browser: with share and icons off, the inspector asks only its servers and the registry', { skip, timeout: 120000 }, async (suite) => {
  suite.beforeEach(plainBrowser)

  await suite.test('as it comes, it asks other sites for icons, and Add to AI for those of the AI apps', async () => {
    const requested = await requestedFromHere()
    await embed('/embed-plain.html', withPictures())
    await browser.until(`$e.all('.mcpi-reg').some((card) => card.textContent.includes('Featured'))`)
    await searchRegistry()
    await browser.run(`$e.one('.mcpi-card-ai').click(); true`)
    await browser.until(`$e.one('dialog.mcpi-addto')`)
    const sites = ['https://icons.example', 'https://a.example', 'https://cdn.jsdelivr.net']
    const others = () => hostsOf(requested).filter((site) => ![origin, mcp.base].includes(site))
    for (let tries = 0; tries < 50 && !sites.every((site) => others().includes(site)); tries++) await new Promise((done) => setTimeout(done, 100))
    for (const site of sites) assert.ok(others().includes(site), site + ' in ' + others())
  })

  await suite.test('share: false and icons: false: the same page asks nothing of any other site, and a link passes nothing on', async () => {
    const requested = await requestedFromHere()
    const link = '?u=' + encodeURIComponent(mcp.base + '/visit-mcp') + '&to=claude-code'
    await browser.go(origin + '/embed-plain.html' + link)
    await browser.run(`localStorage.clear(); sessionStorage.clear(); styled`)
    const settings = { ...withPictures(), syncUrl: false, lang: 'en', share: false, icons: false }
    await browser.run(`dialog.showModal(); window.inst = MCPI.mount(root, ${JSON.stringify(settings)}); true`)
    /* The link's server opens as a plain link's does, and goes on to no AI app. */
    await browser.until(`$e.server(${text(mcp.base + '/visit-mcp')})?.state === 'connected' && $e.server(${text(mcp.base + '/visit-mcp')}).open`)
    await browser.run(`inst.connect('embed')`)
    await browser.until(`$e.all('.mcpi-reg').some((card) => card.textContent.includes('Featured'))`)
    await searchRegistry()
    await browser.run(`inst.request('embed', 'tools/call', { name: 'echo', arguments: { text: 'hi' } })`)
    await new Promise((done) => setTimeout(done, 500))
    assert.deepEqual(hostsOf(requested), [origin, mcp.base].sort())
    assert.ok(
      requested.some((address) => address.startsWith(origin + '/registry/')),
      'the registry was asked',
    )
    assert.deepEqual(
      await browser.run(
        `['dialog', '.mcpi-card-ai', '.mcpi-card-share', '.mcpi-tool-share', 'img', '.mcpi-arrival p'].map((part) => $e.all('.mcpi ' + part).length)`,
      ),
      [0, 0, 0, 0, 0, 1],
    )
    assert.equal(await browser.run(`$e.all('.mcpi-ico.is-none').length === $e.all('.mcpi-ico').length && $e.all('.mcpi-ico').length > 3`), true)
    /* What the arrival says of the link names no AI app. */
    assert.doesNotMatch(await browser.run(`$e.one('.mcpi-arrival').textContent`), /Claude|AI app/)
  })

  await suite.test('icons: false alone: Add to AI is there, with the AI apps by their names alone', async () => {
    const requested = await requestedFromHere()
    await embed('/embed-plain.html', { ...withPictures(), icons: false })
    await browser.run(`$e.one('.mcpi-card-ai').click(); true`)
    await browser.until(`$e.one('dialog.mcpi-addto')`)
    await new Promise((done) => setTimeout(done, 300))
    assert.deepEqual(hostsOf(requested), [origin, mcp.base].sort())
    assert.equal(await browser.run(`$e.all('img').length`), 0)
    assert.deepEqual(await browser.run(`[$e.all('.mcpi-addto-ico').length, $e.one('.mcpi-addto-tile[data-client=codex]').firstElementChild.textContent]`), [
      0,
      'Codex CLI',
    ])
  })

  await suite.test('share: false alone: icons are asked for, and nothing passes a server on', async () => {
    const requested = await requestedFromHere()
    await embed('/embed-plain.html', { ...withPictures(), share: false })
    await browser.until(`$e.all('.mcpi-reg').some((card) => card.textContent.includes('Featured'))`)
    for (let tries = 0; tries < 50 && !hostsOf(requested).includes('https://icons.example'); tries++) await new Promise((done) => setTimeout(done, 100))
    assert.ok(hostsOf(requested).includes('https://icons.example'))
    assert.deepEqual(await browser.run(`['.mcpi-card-ai', '.mcpi-card-share', '.mcpi-tool-share'].map((part) => $e.all(part).length)`), [0, 0, 0])
  })

  await suite.test('the <mcp-inspector> element takes both as attributes', async () => {
    await browser.go(origin + '/embed-plain.html')
    await browser.run(`localStorage.clear(); sessionStorage.clear(); MCPI.defineInspector()
      window.el = Object.assign(document.createElement('mcp-inspector'), { options: ${JSON.stringify({ registry: null, syncUrl: false, servers: servers() })} })
      el.setAttribute('share', 'false'); el.setAttribute('icons', 'false'); root.append(el); dialog.showModal(); true`)
    await browser.until(`el.inspector && el.inspector.servers()[0].state === 'connected'`)
    assert.deepEqual(await browser.run(`['.mcpi-card-ai', '.mcpi-card-share', '.mcpi-ico img'].map((part) => $e.all(part).length)`), [0, 0, 0])
    assert.deepEqual(await browser.run(`['request', 'connect', 'disconnect'].map((name) => typeof el.inspector[name])`), Array(3).fill('function'))
  })

  await suite.test('a browser that adopts no stylesheets: each part brings a <style> element to the tree, once', async () => {
    await embed('/embed-plain.html', { registry: null }, `CSSStyleSheet.prototype.replaceSync = () => { throw new Error('none here') }`)
    await browser.run(`$e.tab('Debug').click(); true`)
    await browser.until(`$e.one('.mcpi-dbg')`)
    assert.equal(await browser.run(`$e.look('.mcpi-dbg', 'display')`), 'grid')
    await browser.run(`$e.one('.mcpi-card-ai').click(); true`)
    await browser.until(`$e.one('dialog.mcpi-addto')`)
    assert.equal(await browser.run(`$e.look('dialog.mcpi-addto', 'borderTopLeftRadius')`), '12px')
    await browser.run(`$e.one('dialog.mcpi-addto').close(); $e.one('.mcpi-card-ai').click(); true`)
    await browser.until(`$e.one('dialog.mcpi-addto')`)
    assert.deepEqual(
      await browser.run(
        `[$e.all('style').map((style) => style.dataset.mcpiStyle).sort(), $e.tree.adoptedStyleSheets.length, document.querySelectorAll('style').length]`,
      ),
      [['add-to-ai', 'debug'], 0, 0],
    )
  })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

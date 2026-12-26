/*
 * What the page says when something goes wrong, in a real browser on what test/support/browser-harness.ts starts: why connecting
 * failed (the notice and Debug), an answer that is an error (the panel in the answer box, and in History), what is said while a
 * call runs, and a QR card in a frame that may not download.
 * A server with CORS rules written for an earlier revision is a small server of this file's own (narrow), since the MCP server of
 * the harness allows every header: it answers the preflight with a short list and hands the rest to that server.
 * /errors is a server written by hand, so it can answer each tool with the very error a step is about.
 */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { InMemoryTaskStore, TasksExtension } from '@modelcontextprotocol/server/ext/tasks'
import { agree, browser, HELPERS, mcp, mount, origin, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'

const answers: Record<string, [number, Record<string, string>, string]> = {
  '/web-page': [200, { 'content-type': 'text/html; charset=utf-8' }, '<!doctype html><title>Welcome</title><p>Welcome</p>'],
  '/empty': [200, {}, ''],
  '/nothing-here': [404, { 'content-type': 'text/html' }, '<h1>Not Found</h1>'],
  '/get-only': [405, { 'content-type': 'text/plain' }, 'Method Not Allowed'],
  '/not-yours': [403, { 'content-type': 'application/json' }, '{"message":"no"}'],
  '/not-this-origin': [
    403,
    { 'content-type': 'application/json' },
    '{"jsonrpc":"2.0","error":{"code":-32000,"message":"Invalid Origin: 127.0.0.1"},"id":null}',
  ],
}

/* What each tool of /errors answers: an HTTP status, and a JSON-RPC error, a result, or a body that is neither. */
type ToolAnswer = { status?: number; error?: object; result?: object; body?: string; outputSchema?: object }
const TOTAL = { type: 'object', properties: { total: { type: 'number' } }, required: ['total'] }
const LONG_WORD = 'https://logs.example/' + 'a'.repeat(200)
const errorTools: Record<string, ToolAnswer> = {
  bad_values: { error: { code: -32602, message: 'days must be 1 to 7', data: { field: 'days', given: 9 } } },
  bad_values_400: { status: 400, error: { code: -32602, message: 'days must be 1 to 7' } },
  own_code: { error: { code: -32000, message: 'The kitchen is closed, see ' + LONG_WORD, data: 'closed <img src=x onerror="window.$hit = 1">' } },
  internal: { error: { code: -32603, message: 'upstream fetch failed' } },
  needs_more: { error: { code: -32021, message: 'More is needed', data: { requiredCapabilities: { sampling: { tools: {} }, roots: {} } } } },
  pay_first: {
    error: {
      code: -32042,
      message: 'Pay first',
      data: {
        elicitations: [
          { mode: 'url', elicitationId: 'e1', url: 'https://pay.example/a?b=1', message: 'Pay for the call' },
          { mode: 'url', elicitationId: 'e2', url: 'https://pay.example@evil.example/', message: 'Not what it looks like' },
          { mode: 'url', elicitationId: 'e3', url: 'javascript:window.$hit = 1', message: 'Not an address' },
        ],
      },
    },
  },
  gateway: { status: 502, body: '<h1>Bad gateway</h1>' },
  no_sign_in: { status: 401, body: '' },
  gateway_401: { status: 502, body: '<p>upstream said 401</p>' },
  room_401: { error: { code: -32000, message: 'Room 401 is taken' } },
  web_page: { status: 200, body: '<h1>Welcome</h1>' },
  odd_dialect: { outputSchema: { $schema: 'https://schema.example/my-dialect', type: 'object' }, result: { content: [], structuredContent: {} } },
  does_not_fit: { outputSchema: TOTAL, result: { content: [{ type: 'text', text: 'it is does_not_fit' }], structuredContent: { total: 'many' } } },
  not_structured: { outputSchema: TOTAL, result: { content: [{ type: 'text', text: 'it is not_structured' }] } },
  slow_to_check: {
    outputSchema: { type: 'object', properties: { code: { pattern: '^(a+)+$' } } },
    result: { content: [{ type: 'text', text: 'it is slow_to_check' }], structuredContent: { code: 'a'.repeat(500) + '!' } },
  },
  hostile_names: {
    outputSchema: { type: 'object', additionalProperties: false },
    result: { content: [], structuredContent: { ['<img src=x onerror="window.$hit = 1">' + 'long'.repeat(2000)]: 1 } },
  },
  fits: { outputSchema: TOTAL, result: { content: [], structuredContent: { total: 3 } } },
  not_found: { result: { isError: true, content: [{ type: 'text', text: 'No city is called Seuol' }], structuredContent: { near: ['Seoul'] } } },
  fine: { result: { content: [{ type: 'text', text: 'all is well' }] } },
}
/* These two only a server of 2026-07-28 can answer: it asks for more in place of its answer. */
const askingTools: Record<string, ToolAnswer> = {
  wants_roots: { result: { resultType: 'input_required', inputRequests: { folders: { method: 'roots/list', params: {} } } } },
  asks_forever: { result: { resultType: 'input_required', requestState: 'again' } },
}
const toolCalls: string[] = []
/* /errors speaks 2025-11-25, /errors-modern 2026-07-28. */
const answerErrors = async (req: http.IncomingMessage, res: http.ServerResponse, isModern: boolean) => {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  const send = (status: number, body: string, type = 'application/json') => {
    res.writeHead(status, body ? { 'content-type': type } : {})
    res.end(body)
  }
  if (req.method !== 'POST') return send(405, '')
  const message = JSON.parse(Buffer.concat(chunks).toString())
  if (message.id == null) return send(202, '')
  const complete = isModern ? { resultType: 'complete', ttlMs: 0, cacheScope: 'private' } : {}
  const reply = (status: number, { result, error }: { result?: object; error?: object }) =>
    send(status, JSON.stringify({ jsonrpc: '2.0', id: message.id, ...(error ? { error } : { result: { ...complete, ...result } }) }))
  const server = { capabilities: { tools: {}, resources: { subscribe: true } }, serverInfo: { name: 'errors', version: '1' } }
  if (isModern && message.method === 'server/discover')
    return reply(200, { result: { ...server, supportedVersions: ['2026-07-28'], _meta: { 'io.modelcontextprotocol/serverInfo': server.serverInfo } } })
  if (!isModern && message.method === 'initialize') return reply(200, { result: { ...server, protocolVersion: '2025-11-25' } })
  const tools = isModern ? askingTools : errorTools
  if (message.method === 'tools/list')
    return reply(200, {
      result: {
        tools: Object.entries(tools).map(([name, { outputSchema }]) => ({ name, inputSchema: { type: 'object' }, ...(outputSchema ? { outputSchema } : {}) })),
      },
    })
  if (message.method === 'resources/list') return reply(200, { result: { resources: [{ uri: 'test://gone', name: 'gone' }] } })
  if (message.method === 'resources/read') return reply(200, { error: { code: -32002, message: 'Resource not found', data: { uri: message.params.uri } } })
  if (message.method === 'resources/subscribe') return reply(200, { error: { code: -32603, message: 'No subscriptions today' } })
  if (message.method === 'tools/call') toolCalls.push(message.params.name)
  const answer = message.method === 'tools/call' ? tools[message.params.name] : { error: { code: -32601, message: 'Method not found' } }
  if (answer.body != null) return send(answer.status!, answer.body, 'text/html')
  return reply(answer.status || 200, answer)
}

const taskStore = new InMemoryTaskStore()
/* The tool under /told-mcp answers when the step has read what it said on the way. */
let tellDone = () => {}
useBrowser({
  mcpFixtures: {
    '/told-mcp': {
      add: (mcpServer) =>
        mcpServer.registerTool('read_files', { description: 'says what it does' }, async (ctx) => {
          const progressToken = ctx.mcpReq._meta?.progressToken
          if (progressToken != null)
            await ctx.mcpReq.notify({ method: 'notifications/progress', params: { progressToken, progress: 1, total: 2, message: 'Reading a.txt' } })
          await new Promise<void>((resolve) => (tellDone = resolve))
          return { content: [{ type: 'text', text: 'read' }] }
        }),
    },
    /* A tool that runs only as a task, on the official server's Tasks extension. */
    '/task-mcp': {
      way: 'modern',
      add: (mcpServer) => {
        const tasks = new TasksExtension(taskStore)
        mcpServer.registerTool('count_all', { description: 'runs as a task' }, async (ctx) => (await tasks.create(ctx)) as never)
      },
    },
  },
  /*
   * A page of another site with the QR card in a frame of it: /framed?sandbox=<its limits>&lang=<ko>. localhost and 127.0.0.1 are two sites.
   * With &phone the card is on a phone whose share sheet the frame may not open.
   */
  pageRoute: (req, res, url) => {
    if (url.pathname !== '/framed' && url.pathname !== '/card.html') return false
    const sandbox = url.searchParams.get('sandbox')
    const inner = `http://localhost:${new URL('http://' + req.headers.host).port}/card.html?lang=${url.searchParams.get('lang') || 'en'}${url.searchParams.has('phone') ? '&phone' : ''}`
    const outer = `<body style="margin:0"><iframe ${sandbox == null ? '' : `sandbox="${sandbox}"`} src="${inner}" style="display:block;border:0;width:100%;height:760px"></iframe>
<script>addEventListener('message', (event) => { window.seen = event.data })
window.ask = () => { window.seen = null; document.querySelector('iframe').contentWindow.postMessage('look', '*') }</script>`
    const phoneNavigator = `{ userAgent: 'iPhone', canShare: () => true, share: async () => { throw new DOMException('no', 'NotAllowedError') } }`
    const device = url.searchParams.has('phone') ? 'mobile: true, nav: ' + phoneNavigator : 'mobile: false'
    const card = `<body style="margin:0"><script src="/lib.js"></script><script>
const errors = []
addEventListener('error', (event) => errors.push(event.message))
MCPI.openQrCard({ link: 'https://x.example/miw?u=a.example/mcp', name: 'Framed' }, { lang: '${url.searchParams.get('lang')}', ${device} })
addEventListener('message', (event) => {
  document.querySelector('.mcpi-qr-acts').scrollIntoView({ block: 'nearest' })
  const placeOf = (button) => { const { left, top, width, height } = button.getBoundingClientRect(); return { text: button.textContent, x: left + width / 2, y: top + height / 2 } }
  event.source.postMessage({ ready: !!document.querySelector('.mcpi-qr-body').dataset.ready, buttons: [...document.querySelectorAll('.mcpi-qr-act')].map(placeOf),
    notes: [...document.querySelectorAll('.mcpi-qr-note')].map((line) => line.textContent), errors, fits: document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.mcpi-qr, .mcpi-qr-acts, .mcpi-qr-act')].every((box) => box.scrollWidth <= box.clientWidth + 1) }, '*')
})</script>`
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end('<!doctype html><meta charset="utf-8">' + (url.pathname === '/framed' ? outer : card))
    return true
  },
  mcpRoute: async (req, res, url) => {
    if (url.pathname === '/errors' || url.pathname === '/errors-modern') {
      await answerErrors(req, res, url.pathname === '/errors-modern')
      return true
    }
    const answer = answers[url.pathname]
    if (!answer) return false
    res.writeHead(answer[0], answer[1])
    res.end(answer[2])
    return true
  },
})

const NARROW_CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
  'access-control-allow-headers': 'content-type, authorization, mcp-session-id, mcp-protocol-version, last-event-id',
  'access-control-expose-headers': 'mcp-session-id, www-authenticate',
  'access-control-max-age': '0',
}
let narrow: http.Server
let narrowBase = ''
before(async () => {
  if (skip) return
  narrow = http.createServer(async (req, res) => {
    for (const [name, value] of Object.entries(NARROW_CORS)) res.setHeader(name, value)
    if (req.method !== 'POST') {
      res.writeHead(req.method === 'OPTIONS' ? 204 : 405)
      res.end()
      return
    }
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const sent = Object.entries(req.headers).filter(([name]) => /^(content-type|accept|mcp-)/.test(name)) as [string, string][]
    const answer = await fetch(mcp.loopback + req.url, { method: 'POST', headers: sent, body: Buffer.concat(chunks) })
    const session = answer.headers.get('mcp-session-id')
    res.writeHead(answer.status, { 'content-type': answer.headers.get('content-type') || 'text/plain', ...(session ? { 'mcp-session-id': session } : {}) })
    res.end(await answer.text())
  })
  await new Promise<void>((resolve) => narrow.listen(0, '127.0.0.1', resolve))
  narrowBase = 'http://127.0.0.1:' + (narrow.address() as AddressInfo).port
})
after(() => {
  narrow?.closeAllConnections()
  narrow?.close()
})

const notice = `document.querySelector('.mcpi-dbg-notice')`
const debugRow = `document.querySelector('.mcpi-dbg-row.is-hit')`
const protocolLine = `document.querySelector('.mcpi-dbg-proto').textContent`

/* As mount, for a server that does not connect: it waits for the notice to say this much instead. */
const mountFailing = async (url: string, said: string, options: Record<string, unknown> = {}) => {
  await browser.go(origin + '/lib.html')
  await browser.run(HELPERS)
  const settings = { lang: 'en', registry: null, syncUrl: false, servers: [{ key: 'one', name: 'One', url }], ...options }
  await browser.run(`document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/mcp-inspector.css' })); true`)
  await browser.run(`window.inst = MCPI.mount(document.querySelector('#x'), ${JSON.stringify(settings)}); document.querySelector('.mcpi-server').click(); true`)
  await browser.until(`${notice}?.querySelector('p').innerText.includes(${JSON.stringify(said)})`, 15000)
  return browser.run(`${notice}.querySelector('p').innerText`)
}
/* Not mobile: these pages have no viewport line, and a phone would lay them out 980 px wide and shrink them. */
const phone = () => browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 1, mobile: false })
/* No box in this place is wider than it may be: nothing runs off a phone's screen. */
const fits = (scope: string) =>
  browser.run(
    `innerWidth === 360 && document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll(${JSON.stringify(scope)})].every((box) => box.scrollWidth <= box.clientWidth + 1)`,
  )

test('browser: why connecting failed', { skip, timeout: 180000 }, async (suite) => {
  suite.beforeEach(plainBrowser)

  await suite.test('a 2026-only server whose CORS rules do not allow Mcp-Method: the notice and Debug name the headers, not the 400', async () => {
    const said = await mountFailing(narrowBase + '/modern-mcp', 'Mcp-Method')
    assert.match(said, /^Connecting failed\.\s*127\.0\.0\.1:\d+ speaks only the 2026-07-28 way, .*Add Mcp-Protocol-Version, Mcp-Method and Mcp-Name to/)
    assert.doesNotMatch(said, /answered 400/)
    assert.match(await browser.run(`${notice}.querySelector('.mcpi-dbg-help').href`), /docs\/cors\.md#headers$/)
    await browser.run(`$t.button('Show in Debug').click()`)
    const row = await browser.run(`${debugRow}.textContent`)
    assert.match(row, /initialize/)
    assert.match(row, /speaks only the 2026-07-28 way/)
    assert.match(row, /Unsupported protocol version/, 'what the server answered is still in its row')
    await phone()
    assert.equal(await fits('.mcpi-dbg-notice, .mcpi-dbg-hint'), true)
  })

  await suite.test('the same in Korean', async () => {
    const said = await mountFailing(narrowBase + '/modern-mcp', 'Mcp-Method', { lang: 'ko' })
    assert.match(said, /2026-07-28 방식만 쓰는데, .*Mcp-Protocol-Version, Mcp-Method, Mcp-Name을 추가해 주세요\./)
  })

  await suite.test(
    'a server that works the earlier way behind the same rules: Debug says the first request was blocked, not that it was answered 0',
    async () => {
      for (const path of ['/both-mcp', '/mcp']) {
        await mount({ lang: 'en', servers: [{ key: 'one', name: 'One', url: narrowBase + path }] })
        await browser.run(`$t.tab('Debug').click()`)
        await browser.until(`/blocked it \\(CORS\\)/.test(${protocolLine})`)
        const line = await browser.run(protocolLine)
        assert.match(
          line,
          /^Protocol 2025-11-25 \| .*A server that also speaks 2026-07-28 should allow Mcp-Protocol-Version, Mcp-Method and Mcp-Name\. ?Show the probe$/,
        )
        assert.doesNotMatch(line, /“0|That is fine/)
        await browser.run(`$t.button('Show the probe').click()`)
        await browser.until(`${debugRow}?.querySelector('.mcpi-dbg-hint')`)
        const row = await browser.run(`${debugRow}.textContent`)
        assert.match(row, /blocked it \(CORS\)/)
        assert.doesNotMatch(row, /Nothing is wrong/)
        assert.match(await browser.run(`${debugRow}.querySelector('.mcpi-dbg-help').href`), /#headers$/)
        assert.equal(await browser.run(`${notice}?.hidden !== false`), true, 'it connected, so there is no notice')
      }
      await mount({ lang: 'ko', servers: [{ key: 'one', name: 'One', url: narrowBase + '/both-mcp' }] })
      await browser.run(`$t.tab('디버그').click()`)
      await browser.until(`${protocolLine}.includes('브라우저가 막았어요(CORS)')`)
      assert.doesNotMatch(await browser.run(protocolLine), /“|정상이에요/)
    },
  )

  await suite.test('an address with no MCP server at it says to check the address, and a 403 is not only about sign-in', async () => {
    const at = (path: string) => mcp.base + path
    assert.match(await mountFailing(at('/web-page'), 'web page'), /mcp\.test:\d+ answered, but not with an MCP message.*often ends in \/mcp/)
    assert.match(await mountFailing(at('/empty'), 'not with an MCP message'), /Check that this is the address/)
    assert.match(await mountFailing(at('/nothing-here'), 'answered 404'), /there may be no MCP server at this address\. Check the path/)
    assert.match(await mountFailing(at('/get-only'), 'answered 405'), /there may be no MCP server at this address/)
    assert.match(await mountFailing(at('/nothing-here'), '404', { lang: 'ko' }), /이 주소에는 MCP 서버가 없을 수 있어요/)
    assert.match(await mountFailing(at('/not-yours'), 'answered 403'), /this account or token is not allowed to use it, or it needs a sign-in/)
    const origins = await mountFailing(at('/not-this-origin'), 'answered 403')
    assert.match(origins, /answered 403: Invalid Origin: 127\.0\.0\.1 \(JSON-RPC -32000\)/, 'the words of the server, when it gives a reason')
    assert.doesNotMatch(origins, /sign-in/)
  })

  await suite.test('an address that does not answer: the certificate is a possible cause of an https one only', async () => {
    assert.match(await mountFailing('http://127.0.0.1:9/mcp', 'did not answer'), /The address may be wrong, or the server is down\.$/)
    assert.match(await mountFailing('https://127.0.0.1:9/mcp', 'did not answer'), /the server may be down, or its https certificate/)
    assert.doesNotMatch(await mountFailing('http://127.0.0.1:9/mcp', '주소가 잘못되었', { lang: 'ko' }), /인증서/)
    assert.match(await mountFailing('https://127.0.0.1:9/mcp', '주소가 잘못되었', { lang: 'ko' }), /https 인증서일 수 있어요/)
  })
})

test('browser: an answer that is an error', { skip, timeout: 180000 }, async (suite) => {
  suite.beforeEach(plainBrowser)
  const box = `document.querySelector('.mcpi-pane .mcpi-res')`
  const mountErrors = (options: Record<string, unknown> = {}, path = '/errors') =>
    mount({ lang: 'en', servers: [{ key: 'one', name: 'One', url: mcp.base + path }], ...options })
  /* Runs a tool with no fields, and reads the panel: its title, its tags, the server's words, the sentence, and the folded data. */
  const panel = `(() => {
    const box = ${box}
    const textOf = (name) => [...box.querySelectorAll(name)].map((part) => part.textContent)
    const data = box.querySelector('details.mcpi-structured')
    return { title: textOf('.mcpi-err-head b')[0], tags: textOf('.mcpi-err-head .mcpi-part-tag'), said: textOf(':scope > pre'), needs: textOf('.mcpi-err-needs')[0],
      means: textOf(':scope > .mcpi-hint')[0], data: data && [data.open, data.querySelector('summary').textContent, data.querySelector('pre').textContent] }
  })()`
  const run = async (tool: string) => {
    await browser.run(`$t.pick(${JSON.stringify(tool)}); $t.run(); true`)
    await browser.until(`!document.querySelector('.mcpi-pane .mcpi-run').disabled && ${box}?.childElementCount`)
    return browser.run(panel)
  }

  await suite.test('a refusal: the code with its name, the words of the server, what it means, and its data folded', async () => {
    await mountErrors()
    const refused = await run('bad_values')
    assert.deepEqual([refused.title, refused.tags, refused.said], ['The server refused the request', ['-32602 Invalid params'], ['days must be 1 to 7']])
    assert.match(refused.means, /^The server does not take the values that were sent/)
    assert.deepEqual(refused.data, [false, 'Error data', '{\n  "field": "days",\n  "given": 9\n}'])
    /* The same refusal inside an HTTP error: no "Error POSTing to endpoint" and no JSON to read through. */
    const wrapped = await run('bad_values_400')
    assert.deepEqual([wrapped.tags, wrapped.said, wrapped.data], [['-32602 Invalid params', 'HTTP 400'], ['days must be 1 to 7'], null])
    assert.doesNotMatch(await browser.run('$t.out()'), /POSTing|jsonrpc/)
    /* Words that look like a failure to reach the server are still the server's. */
    const inside = await run('internal')
    assert.deepEqual([inside.tags, inside.said], [['-32603 Internal error'], ['upstream fetch failed']])
    assert.doesNotMatch(await browser.run('$t.out()'), /CORS/)
  })

  await suite.test('only the mark is in the error color, and an answer that is no error has none of it', async () => {
    await run('bad_values')
    const colors = `(() => { const probe = document.querySelector('.mcpi').appendChild(document.createElement('i')); const colorOf = (value) => { probe.style.color = value; return getComputedStyle(probe).color }; const known = [colorOf('var(--mcpi-accent2)'), colorOf('var(--mcpi-ink)')]; probe.remove(); const box = ${box}; return [getComputedStyle(box.querySelector('.mcpi-err-head svg')).color === known[0], [...box.querySelectorAll('b, pre, p')].every((part) => getComputedStyle(part).color !== known[0]), known[0] !== known[1]] })()`
    assert.deepEqual(await browser.run(colors), [true, true, true])
    assert.equal(await browser.run(`${box}.querySelector('.mcpi-err-head svg').getAttribute('aria-hidden')`), 'true', 'the words say it too')
    const fine = await run('fine')
    assert.deepEqual([fine.title, fine.means, fine.said], [undefined, undefined, ['all is well']])
    assert.equal(await browser.run(`${box}.classList.contains('is-err')`), false)
  })

  await suite.test('JSON shows the error as data, and the panel comes back', async () => {
    await run('bad_values')
    const toggle = `document.querySelector('.mcpi-pane .mcpi-json').click(); true`
    await browser.run(toggle)
    assert.deepEqual(JSON.parse(await browser.run('$t.out()')), { code: -32602, message: 'days must be 1 to 7', data: { field: 'days', given: 9 } })
    await browser.run(toggle)
    assert.equal((await browser.run(panel)).title, 'The server refused the request')
  })

  await suite.test('what the server needs, and addresses to open: only an https one that is what it looks like is a link', async () => {
    const needs = await run('needs_more')
    assert.deepEqual([needs.tags, needs.needs], [['-32021 Missing required client capability'], 'It needs: sampling.tools, roots'])
    const pay = await run('pay_first')
    assert.deepEqual(pay.tags, ['-32042 URL elicitation required', 'used until 2025-11-25'])
    assert.match(pay.means, /open an address/)
    assert.deepEqual(
      await browser.run(
        `[...${box}.querySelectorAll('.mcpi-res-link')].map((card) => [card.querySelector('p').textContent, card.querySelector('a')?.href || '', card.querySelector('a')?.rel || ''])`,
      ),
      [
        ['Pay for the call', 'https://pay.example/a?b=1', 'noopener noreferrer'],
        ['Not what it looks like', '', ''],
        ['Not an address', '', ''],
      ],
    )
  })

  await suite.test('an HTTP error with no message, and a sign-in that is missing', async () => {
    const gateway = await run('gateway')
    assert.deepEqual([gateway.title, gateway.tags, gateway.said], ['The request failed on the way', ['HTTP 502'], []])
    assert.match(gateway.means, /such as a proxy/)
    assert.equal(gateway.data[2], '<h1>Bad gateway</h1>', 'as text')
    /* On a server the site lists there is no sign-in on the page to point to: the first line says it all. */
    const ended = await run('no_sign_in')
    assert.deepEqual([ended.title, ended.tags, ended.means], ['This request needs a sign-in.', ['HTTP 401'], undefined])
    /* A 401 in the words of another error is only a number. */
    const inside = await run('gateway_401')
    assert.deepEqual([inside.tags, inside.means], [['HTTP 502'], gateway.means])
    const room = await run('room_401')
    assert.deepEqual([room.tags, room.said], [['-32000'], ['Room 401 is taken']])
    assert.match(room.means, /the server's own code/)
  })

  await suite.test('an answer that does not fit the output schema is shown, with one line over it that says where first', async () => {
    const LINE = `(() => {
      const line = document.querySelector('.mcpi-pane .mcpi-check-slot .mcpi-said')
      return line && [line.textContent, line.querySelector('.mcpi-hint').classList.contains('is-warn'), document.querySelectorAll('.mcpi-pane .mcpi-check-slot > *').length]
    })()`
    const said = {
      en: {
        does_not_fit: [
          'This answer does not match the output schema of the tool. First mismatch at /total: Instance type "string" is invalid. Expected "number".',
          true,
          1,
        ],
        not_structured: ['The tool has an output schema, but no structured content came back.', true, 1],
        slow_to_check: ['This page could not check the answer against the output schema of the tool.', false, 1],
      },
      ko: {
        does_not_fit: ['이 응답은 도구의 출력 스키마와 맞지 않아요. 처음 어긋난 곳은 /total: Instance type "string" is invalid. Expected "number".', true, 1],
        not_structured: ['도구에 출력 스키마가 있는데 Structured content가 오지 않았어요.', true, 1],
        slow_to_check: ['이 응답이 도구의 출력 스키마와 맞는지 확인하지 못했어요.', false, 1],
      },
    }
    for (const [lang, lines] of Object.entries(said)) {
      await mountErrors({ lang })
      for (const [tool, line] of Object.entries(lines)) {
        await run(tool)
        assert.deepEqual(await browser.run(LINE), line)
        assert.match(await browser.run('$t.out()'), new RegExp('it is ' + tool), 'the answer is there')
      }
      /* A schema the SDK would not even have sent the call for. */
      const calls = toolCalls.filter((name) => name === 'odd_dialect').length
      await run('odd_dialect')
      const [unread, isWarning] = await browser.run(LINE)
      assert.ok(unread.startsWith(lines.slow_to_check[0]) && unread.includes('my-dialect') && !isWarning, unread)
      assert.equal(toolCalls.filter((name) => name === 'odd_dialect').length, calls + 1)
    }
    /* It stays over the JSON, is text whatever the server put in it, and goes with an answer that has nothing to say. */
    await mountErrors()
    await run('hostile_names')
    await browser.run(`document.querySelector('.mcpi-pane .mcpi-out .mcpi-json').click(); true`)
    const [hostile] = await browser.run(LINE)
    assert.ok(hostile.includes('<img src=x') && hostile.length < 600, hostile)
    assert.deepEqual(await browser.run(`[document.querySelectorAll('.mcpi-pane img').length, typeof window.$hit]`), [0, 'undefined'])
    for (const tool of ['fits', 'fine', 'not_found']) {
      await run(tool)
      assert.equal(await browser.run(LINE), null, tool)
    }
  })

  await suite.test('a server that answered is not said to have failed on the way: a web page, input this page has none of, input without end', async () => {
    const saidOf = async (tool: string) => {
      const { title, means, needs } = await run(tool)
      return [title, means, needs]
    }
    await mountErrors()
    assert.deepEqual(await saidOf('web_page'), [
      'The answer could not be used',
      'What came back is not an MCP message. Something in front of the server may have answered for it, such as a sign-in page. Reconnect, then try again.',
      undefined,
    ])
    await mountErrors({}, '/errors-modern')
    const roots = await saidOf('wants_roots')
    assert.deepEqual([roots[0], roots[2]], ['The answer could not be used', 'It needs: roots/list'])
    assert.match(roots[1], /something from the client that this page does not have/)
    await mountErrors({ lang: 'ko' }, '/errors-modern')
    const [title, means] = await saidOf('asks_forever')
    assert.equal(title, '받은 응답을 쓸 수 없어요')
    assert.match(means, /^서버가 답하지 않고 계속 더 물어봐서 이 페이지가 멈췄어요/)
    assert.equal(toolCalls.filter((name) => name === 'asks_forever').length, 11)
    assert.match((await saidOf('wants_roots')).join(' '), /이 페이지에 없는 클라이언트 기능.* 필요한 것: roots\/list/)
    await mountErrors()
  })

  await suite.test('a tool that answered with an error shows its parts, and says the call reached it', async () => {
    const answered = await run('not_found')
    assert.deepEqual([answered.title, answered.tags, answered.said], ['The tool answered with an error', [], ['No city is called Seuol']])
    assert.match(answered.means, /^The call reached the tool/)
    assert.equal(answered.data[1], 'Structured content')
  })

  await suite.test('a resource that is not there: the code the server sent, not the one the SDK puts in its place', async () => {
    await browser.run(`$t.tab('Resources').click(); $t.run(); true`)
    await browser.until(`${box}?.querySelector('.mcpi-err-head')`)
    const gone = await browser.run(panel)
    assert.deepEqual([gone.tags, gone.said], [['-32002 Resource not found', 'used until 2025-11-25'], ['Resource not found']])
    assert.match(gone.means, /nothing at this address/)
  })

  await suite.test('a subscription the server refuses is the same panel', async () => {
    await browser.run(`$t.button('Subscribe').click(); true`)
    await browser.until(`/Internal error/.test(${box}.textContent)`)
    const refused = await browser.run(panel)
    assert.deepEqual([refused.title, refused.tags, refused.said], ['The server refused the request', ['-32603 Internal error'], ['No subscriptions today']])
  })

  await suite.test('a tool that runs only as a task says it needs the Tasks extension', async () => {
    await mountErrors({}, '/task-mcp')
    const task = await run('count_all')
    assert.deepEqual(task.tags, ['-32021 Missing required client capability'])
    assert.equal(task.means, 'This tool needs the Tasks extension, which this page does not support. A client that supports it can run the tool.')
    await mountErrors({ lang: 'ko' }, '/task-mcp')
    assert.match((await run('count_all')).means, /Tasks 확장이 필요한데/)
  })

  await suite.test('History shows the same panel, in the language of the page, and a call kept before with only a sentence still shows', async () => {
    await mountErrors({ history: true })
    await run('own_code')
    const past = `document.querySelector('.mcpi-pane .mcpi-past')`
    await browser.until(`${past}?.querySelector('.mcpi-past-row.is-err')`)
    await mountErrors({ history: true, lang: 'ko' })
    await browser.run(`$t.pick('own_code'); true`)
    await browser.until(`${past}?.querySelector('.mcpi-past-row.is-err')`)
    await browser.run(`${past}.querySelector('.mcpi-past-row').click(); true`)
    const kept = await browser.run(panel)
    assert.deepEqual([kept.title, kept.tags], ['서버가 요청을 거절했어요', ['-32000']])
    assert.match(kept.said[0], /^The kitchen is closed/)
    assert.match(kept.means, /이 서버가 정한 코드/)
    assert.equal(kept.data[0], false)
    /* As 0.1.4 kept it: a sentence and nothing else. */
    await browser.run(`(async () => {
      const name = (await indexedDB.databases())[0].name
      const db = await new Promise((done) => { const request = indexedDB.open(name); request.onsuccess = () => done(request.result) })
      const calls = db.transaction('calls', 'readwrite').objectStore('calls')
      await new Promise((done) => { calls.add({ server: ${JSON.stringify(mcp.base + '/errors')}, kind: 'tools/call', item: 'fine', fill: {}, params: {}, ms: null, at: Date.now(), error: 'An older error' }).onsuccess = done })
      db.close()
      return true
    })()`)
    await browser.run(`$t.pick('fine'); true`)
    await browser.until(`${past}?.querySelector('.mcpi-past-row.is-err')`)
    await browser.run(`${past}.querySelector('.mcpi-past-row').click(); true`)
    assert.equal(await browser.run('$t.out().trim()'), 'An older error')
    assert.equal(await browser.run(`!!${box}.querySelector('.mcpi-err-head svg')`), true)
  })

  await suite.test('on a phone nothing runs off the side, and what a server writes stays text', async () => {
    await phone()
    await mountErrors()
    await run('own_code')
    await browser.run(`${box}.querySelector('details').open = true`)
    assert.equal(await fits('.mcpi-res, .mcpi-res pre, .mcpi-err-head, .mcpi-res .mcpi-hint'), true)
    await run('needs_more')
    assert.equal(await fits('.mcpi-res, .mcpi-err-head'), true)
    await run('pay_first')
    assert.equal(await fits('.mcpi-res, .mcpi-res-link'), true)
    assert.equal(await browser.run('window.$hit === undefined'), true)
    assert.equal(await browser.run(`!!${box}.querySelector('img')`), false)
  })
})

test('browser: what is said while a call runs', { skip, timeout: 60000 }, async (suite) => {
  suite.beforeEach(plainBrowser)
  const mountAt = (path: string, lang: string) => mount({ lang, servers: [{ key: 'one', name: 'One', url: mcp.base + path }] })

  await suite.test('a 2026-07-28 server that asks for input: said in the language of the page, and the call goes on', async () => {
    for (const [lang, said] of [
      ['en', 'Asking… The server asked for more before it answers (1)'],
      ['ko', '요청 중… 서버가 답하기 전에 더 물어봤어요 (1번째)'],
    ]) {
      await mountAt('/modern-mcp', lang)
      await browser.run(`$t.pick('ask_name'); $t.run(); true`)
      await browser.until(`document.querySelector('.mcpi-ask')`)
      assert.equal(await browser.run('$t.note()'), said)
      await browser.run(`$t.set($t.field('name', '.mcpi-ask'), 'Ada'); true`)
      await agree(`document.querySelector('.mcpi-ask .mcpi-actions button')`)
      await browser.until(`$t.out().includes('Ada')`)
      assert.match(await browser.run('$t.note()'), /^\d+ ms$/)
    }
  })

  await suite.test("a server's own progress message is shown as it is, in either language", async () => {
    for (const [lang, asking] of [
      ['en', 'Asking…'],
      ['ko', '요청 중…'],
    ]) {
      await mountAt('/told-mcp', lang)
      await browser.run(`$t.pick('read_files'); $t.run(); true`)
      await browser.until(`$t.note() === ${JSON.stringify(asking + ' 1 / 2, Reading a.txt')}`)
      tellDone()
      await browser.until(`$t.out() === 'read'`)
    }
  })
})

test('browser: the QR card inside another site', { skip, timeout: 60000 }, async (suite) => {
  suite.beforeEach(plainBrowser)
  type Seen = { ready: boolean; buttons: { text: string; x: number; y: number }[]; notes: string[]; errors: string[]; fits: boolean }
  const downloads = mkdtempSync(join(tmpdir(), 'mcpi-downloads-'))
  suite.after(() => rmSync(downloads, { recursive: true, force: true }))
  const look = async (): Promise<Seen> => {
    for (let tries = 0; tries < 100; tries++) {
      await browser.run('ask(); true')
      const seen = await browser.until('window.seen', 5000)
      if (seen.ready) return seen
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    throw new Error('the card was not drawn')
  }
  /* Tall enough for the whole frame: a press below the window's edge reaches nothing. */
  const framed = async (query: string, width = 1000) => {
    await browser.send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false })
    await browser.go(origin + '/framed?' + query)
    await browser.until(`document.querySelector('iframe') && window.ask`)
    return look()
  }
  /* A real press: a frame of another site takes no other. */
  const press = async (seen: Seen, text: string) => {
    const { x, y } = seen.buttons.find((button) => button.text === text)!
    for (const type of ['mousePressed', 'mouseReleased']) await browser.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
  }
  const saved = async (ms: number) => {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 50)))
      if (readdirSync(downloads).some((name) => name.endsWith('.png'))) return true
    return false
  }
  const picturesOpen = async () =>
    (await browser.send('Target.getTargets')).targetInfos.filter((target: { type: string; url: string }) => target.type === 'page' && /^blob:/.test(target.url))

  await suite.test('a frame that allows downloads gets the file, and has the other way beside it', async () => {
    await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads })
    const seen = await framed('')
    assert.deepEqual(
      seen.buttons.map((button) => button.text),
      ['Download PNG', 'Copy image', 'Open image'],
    )
    await press(seen, 'Download PNG')
    assert.equal(await saved(5000), true)
    // Chrome renames its .crdownload file to the .png at about this moment, so a name just listed may be gone
    for (const name of readdirSync(downloads)) rmSync(join(downloads, name), { force: true })
  })

  await suite.test('a frame sandboxed without allow-downloads: no file and no error, so the card says so and opens the picture', async () => {
    const seen = await framed('sandbox=allow-scripts allow-same-origin allow-popups')
    assert.deepEqual(seen.notes, ['If no file arrives, the site around this page does not allow it. Use another button here, or take a screenshot.'])
    await press(seen, 'Download PNG')
    assert.equal(await saved(700), false, 'the browser drops it')
    assert.deepEqual((await look()).errors, [], 'and the page is told nothing')
    await press(seen, 'Open image')
    let open: { targetId: string }[] = []
    for (let tries = 0; tries < 60 && !open.length; tries++) {
      open = await picturesOpen()
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    assert.equal(open.length, 1, 'the picture is in a tab of its own')
    for (const { targetId } of open) await browser.send('Target.closeTarget', { targetId })
  })

  await suite.test('on a phone, which shares and does not download, the line is about sharing', async () => {
    const seen = await framed('phone', 360)
    assert.deepEqual(
      seen.buttons.map((button) => button.text),
      ['Share', 'Open image'],
    )
    assert.equal(seen.notes.length, 2)
    assert.equal(seen.notes[1], 'If sharing does not work here, open the image and save it, or take a screenshot.')
    assert.equal(seen.fits, true)
    const korean = await framed('phone&lang=ko&sandbox=allow-scripts allow-same-origin allow-popups', 360)
    assert.equal(korean.notes[1], '여기서 공유가 안 되면 이미지를 열어 저장하거나 화면을 캡처해 주세요.')
    assert.doesNotMatch(korean.notes.join(' '), /파일이 오지 않으면/)
    await press(korean, '공유')
    assert.deepEqual((await look()).errors, [], 'a frame that may not share, nor download in its place, says nothing')
  })

  await suite.test('in Korean at 360 px, and outside a frame nothing is added', async () => {
    const seen = await framed('lang=ko', 360)
    assert.deepEqual(
      seen.buttons.map((button) => button.text),
      ['PNG 내려받기', '이미지 복사', '이미지 열기'],
    )
    assert.match(seen.notes.join(' | '), /^파일이 오지 않으면 이 페이지를 담은 사이트가 내려받기를 막은 거예요/)
    assert.equal(seen.fits, true)
    await browser.go(origin.replace('127.0.0.1', 'localhost') + '/card.html?lang=en')
    await browser.until(`document.querySelector('.mcpi-qr-body')?.dataset.ready`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-qr-open, .mcpi-qr-framed')`), null)
  })
})

/*
 * The Debug tab, and the debugger on a page of its own, in a real browser, on what test/support/browser-harness.ts starts. What the trace records and how it is
 * judged is in test/trace.test.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HELPERS, browser, origin, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'
import { startMcpServer } from './support/mcp-server.ts'

useBrowser()

const run = (js: string) => browser.run(js)
/* The newest row whose line has these words, as an expression of the page. */
const rowWith = (words: string) =>
  `[...document.querySelectorAll('.mcpi-dbg-row')].find((row) => row.querySelector('summary code').textContent.includes('${words}'))`
/* Opens it, and waits until what it opens to is drawn. */
const openRow = async (words: string) => {
  await browser.until(rowWith(words), 5000)
  await run(`${rowWith(words)}.open = true; true`)
  await browser.until(`${rowWith(words)}.querySelector('.mcpi-dbg-part')`, 5000)
}

test('browser: Debug, a request this page ended itself', { skip, timeout: 120000 }, async (suite) => {
  suite.beforeEach(plainBrowser)

  await suite.test('the sign-in steps and its row say it was ended here, and nothing of CORS', async () => {
    /* A saved sign-in to be renewed: the new token is given, and the first request with it is never answered. */
    const server = await startMcpServer({
      cors: true,
      route: (req, res, url) => {
        if (req.headers.authorization === 'Bearer a-new-token') return true
        const [status, body] =
          url.pathname === '/token' ? [200, { access_token: 'a-new-token', token_type: 'Bearer' }] : [url.pathname === '/mcp' ? 401 : 404, {}]
        res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
        return true
      },
    })
    const url = server.base + '/mcp'
    try {
      for (const [lang, tab, step, ended, side] of [
        ['en', 'Debug', 'First MCP request', 'This page ended the request before ', 'Ended here'],
        ['ko', '디버그', '첫 MCP 요청', '이 페이지에서 요청을 끝냈어요', '여기서 끝냄'],
      ]) {
        await browser.go(origin + '/lib.html')
        await run(HELPERS)
        await run(`sessionStorage.setItem('mcpi:tokens:${url}', JSON.stringify({ access_token: 'an-old-token', refresh_token: 'to-renew-it', token_type: 'Bearer' }))
          localStorage.setItem('mcpi:client:${url}', JSON.stringify({ client_id: 'registered-before' }))
          window.inst = MCPI.mount(document.querySelector('#x'), ${JSON.stringify({
            lang,
            registry: null,
            syncUrl: false,
            openFirst: false,
            servers: [{ key: 'ended', name: 'Ended', url, timeouts: { connect: 3000 } }],
          })})
          document.querySelector('.mcpi-server').click(); true`)
        await browser.until(`document.querySelector('.mcpi-status').dataset.state === 'failed'`, 20000)
        await run(`$t.tab('${tab}').click(); true`)
        const eighth: string = await run(`document.querySelector('.mcpi-dbg-steps [data-step=ready]').textContent`)
        assert.ok(eighth.includes(step) && eighth.includes(ended), eighth)
        const row = `[...document.querySelectorAll('.mcpi-dbg-row')].find((row) => row.textContent.includes('${side}'))`
        await run(`${row}.open = true; true`)
        await browser.until(`${row}.querySelector('.mcpi-dbg-hint')`)
        assert.ok((await run(`${row}.querySelector('.mcpi-dbg-hint').textContent`)).includes(ended))
        assert.doesNotMatch(eighth + (await run(`${row}.textContent`)), /CORS/)
        await run(`inst.destroy(); localStorage.clear(); sessionStorage.clear(); true`)
      }
    } finally {
      await server.close()
    }
  })
})

test('browser: the debugger on a page of its own', { skip, timeout: 60000 }, async (suite) => {
  suite.beforeEach(plainBrowser)

  await suite.test('the body of an error answer that came after the rest of it is shown when it is there', async () => {
    await browser.go(origin + '/lib.html')
    await run(`(() => {
      const body = new ReadableStream({ start: (controller) => { window.$finish = () => { controller.enqueue(new TextEncoder().encode('{"why":"came late"}')); controller.close() } } })
      window.$trace = MCPI.createTrace({ url: 'https://alone.example/mcp', fetch: async () => new Response(body, { status: 500, headers: { 'content-type': 'application/json' } }) })
      window.$view = MCPI.debugView($trace, { lang: 'en' })
      document.body.append($view.el)
      $trace.fetch('https://alone.example/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) }) })(); true`)
    await openRow('tools/list')
    await browser.until(`$trace.events[0].status === 500`, 3000)
    /* Something else happens meanwhile, so the list is drawn with what there is of the answer. */
    await run(`$trace.received({ jsonrpc: '2.0', method: 'notifications/message' }); true`)
    await browser.until(`${rowWith('tools/list')}.querySelector('summary').textContent.includes('500')`, 3000)
    assert.doesNotMatch(await run(`${rowWith('tools/list')}.textContent`), /came late/)
    await run(`$finish(); true`)
    await browser.until(`${rowWith('tools/list')}.textContent.includes('came late')`, 3000)
  })

  await suite.test('the log is there in place of the list, with no styles of the inspector on the page', async () => {
    const seen = () => run(`['.mcpi-dbg-rows', '.mcpi-dbg-log'].map((box) => document.querySelector(box).offsetHeight > 0)`)
    assert.deepEqual(await seen(), [true, false])
    await run(`document.querySelector('[data-mode=log]').click(); true`)
    assert.deepEqual(await seen(), [false, true])
  })

  await suite.test('a secret that is sent or comes back as the name of a field, or as a number, is hidden in an open row and its curl command', async () => {
    const [text, digits] = ['header-known-271828', '4815162342']
    await browser.go(origin + '/lib.html')
    await run(`(async () => {
      navigator.clipboard.writeText = async (command) => { window.$command = command }
      window.$trace = MCPI.createTrace({ url: 'https://alone.example/mcp', fetch: async () => new Response('{}', { headers: { 'x-${text}': 'yes' } }) })
      window.$view = MCPI.debugView($trace, { lang: 'en' })
      document.body.append($view.el)
      $trace.learn('${text}'); $trace.learn('${digits}')
      const content = { '${text}': 'ada', count: ${digits}, plain: 42 }
      const message = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { arguments: content } }
      $trace.sent(message)
      await $trace.fetch('https://alone.example/mcp', { method: 'POST', body: JSON.stringify(message) })
      $trace.received({ jsonrpc: '2.0', method: 'notifications/message', params: { data: content } }) })()`)
    for (const words of ['tools/call', 'notifications/message']) {
      await openRow(words)
      const row = await run(`${rowWith(words)}.textContent`)
      assert.match(row, /"•••": "ada",\s+"count": "•••",\s+"plain": 42/)
      assert.ok(!row.includes(text) && !row.includes(digits), row)
    }
    await run(`document.querySelector('.mcpi-dbg-check input').click(); ${rowWith('tools/call')}.querySelector('.mcpi-dbg-curl').click(); true`)
    await browser.until(`window.$command`, 3000)
    assert.match(await run(`$command`), /\{"<hidden>":"ada","count":"<count>","plain":42\}/)
  })
  await suite.test('a value learned to be a secret later is hidden in all that was drawn before, and in the failure notice', async () => {
    const late = 'body-known-141421'
    await browser.go(origin + '/lib.html')
    /* The probe, a call and the token request are answered with it, a message is named after it, and one has it in it. */
    await run(`(async () => {
      const answers = []
      const answer = (status, body) => answers.push(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }))
      window.$trace = MCPI.createTrace({ url: 'https://alone.example/mcp', probe: false, fetch: async () => answers.shift() })
      let id = 0
      const ask = (method, params) => {
        const message = { jsonrpc: '2.0', id: ++id, method, params }
        $trace.sent(message)
        return $trace.fetch('https://alone.example/mcp', { method: 'POST', body: JSON.stringify(message) })
      }
      answer(400, { jsonrpc: '2.0', id: 1, error: { code: -32600, message: 'ask with ${late}' } }); await ask('server/discover')
      answer(200, {}); await ask('initialize', {})
      $trace.received({ jsonrpc: '2.0', id: 2, result: { protocolVersion: '2025-11-25', capabilities: {}, serverInfo: { name: 'n', version: '1' } } })
      answer(200, {}); await ask('tools/call', { name: 'open' })
      $trace.received({ jsonrpc: '2.0', id: 3, error: { code: -32000, message: 'open it with ${late}' } })
      $trace.received({ jsonrpc: '2.0', method: 'notifications/${late}', params: { data: '${late}' } })
      answer(400, { error: 'invalid_grant', error_description: 'not with ${late}' })
      await $trace.fetch('https://alone.example/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code: 'a-code' }) })
      window.$view = MCPI.debugView($trace, { lang: 'en', url: 'https://alone.example/mcp' })
      window.$notice = MCPI.debugNotice($trace, { lang: 'en' })
      window.$said = MCPI.debugNotice($trace, { lang: 'en', reason: () => 'refused: ${late}' })
      document.body.append($view.el, $notice.el, $said.el)
      document.querySelectorAll('.mcpi-dbg-row').forEach((row) => { row.open = true }) })()`)
    await browser.until(`[...document.querySelectorAll('.mcpi-dbg-row')].every((row) => row.querySelector('.mcpi-dbg-part'))`, 5000)
    const places = {
      protocol: `document.querySelector('.mcpi-dbg-proto')`,
      steps: `document.querySelector('.mcpi-dbg-flow')`,
      'failure notice': `$notice.el`,
      'reason of the page': `$said.el`,
      'name of a row': `${rowWith('notifications/')}.querySelector('summary')`,
      'open row': `${rowWith('notifications/')}.querySelector('.mcpi-dbg-part')`,
      'reason of a row': `${rowWith('tools/call')}.querySelector('.mcpi-dbg-hint')`,
    }
    const wordsIn = (place: string): Promise<string> => run(`${place}.textContent`)
    for (const [name, place] of Object.entries(places)) assert.ok((await wordsIn(place)).includes(late), name)
    await run(`$trace.learn('${late}'); $view.refresh(); $notice.refresh(); $said.refresh(); true`)
    for (const [name, place] of Object.entries(places)) assert.match(await wordsIn(place), /•••/, name)
    assert.ok(!(await run(`$view.el.outerHTML + $notice.el.outerHTML + $said.el.outerHTML`)).includes(late))
  })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

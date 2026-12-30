/*
 * What the page does when a server says that its lists changed, in a real browser: the list is the new one, and an answer that is being
 * waited for or read stays where it is, also when it is the call that changed the lists. How the lists are read is in left-out.test.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod/v4'
import type { McpServer } from '@modelcontextprotocol/server'
import type { McpFixture, Route } from './support/mcp-server.ts'
import { browser, mcp, mount, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const said = (text: string) => ({ content: [{ type: 'text' as const, text }] })
const MORE = 40
let left: string[] = []
const choices = () => z.object({ note: z.enum(left as [string, ...string[]]) })

/* A tool whose choices are what is left, which it changes as it is called. */
function deletingTool(mcpServer: McpServer, name: string, answer: (note: string) => Promise<string>) {
  const tool = mcpServer.registerTool(name, { inputSchema: choices() }, async ({ note }) => {
    left = left.filter((other) => other !== note)
    tool.update({ paramsSchema: choices() })
    return said(await answer(note))
  })
}
let finish = () => {}
const mcpFixtures: Record<string, McpFixture> = {
  '/notes-mcp': {
    add(mcpServer) {
      left = ['one', 'two', 'three', 'four']
      deletingTool(mcpServer, 'delete_note', async (note) => 'Deleted ' + note)
      deletingTool(mcpServer, 'delete_slowly', async (note) => {
        await new Promise<void>((resolve) => (finish = resolve))
        return 'Deleted ' + note + ' at last'
      })
      const login = mcpServer.registerTool('login', { inputSchema: z.object({ user: z.string().optional() }) }, async () => {
        login.remove()
        return said('Your code is 4711')
      })
      let size = 100
      const log = mcpServer.registerResource('log', 'log://today', { size }, async () => {
        setTimeout(() => log.update({ metadata: { size: ++size } }), 100)
        return { contents: [{ uri: 'log://today', text: 'line 1 of the log' }] }
      })
    },
  },
  '/toolset-mcp': {
    add(mcpServer) {
      mcpServer.registerTool('enable_toolset', {}, async () => {
        for (let count = 0; count < MORE; count++) mcpServer.registerTool('extra_' + count, {}, async () => said('extra'))
        return said('enabled')
      })
    },
  },
}

/*
 * A server of one tool, written by hand so that it can lose that one too, or change it with nobody calling. At /whole-mcp it has a prompt
 * and a resource as well, and at /few-mcp it has lost them by the second time it is connected to.
 */
let only: object[] = []
let tell = () => {}
let listsAsked = 0
let handshakes = 0
/* The method whose next request is never answered, and what hears that it came. */
let held = ''
let heldCame = () => {}
const mcpRoute: Route = async (req, res, { pathname }) => {
  if (pathname === '/toolset-mcp' && req.method === 'POST') listsAsked++
  if (!['/only-mcp', '/whole-mcp', '/few-mcp'].includes(pathname)) return false
  if (req.method === 'GET') {
    res.writeHead(200, { 'content-type': 'text/event-stream' }).flushHeaders()
    tell = () => void res.write('data: ' + JSON.stringify({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }) + '\n\n')
    return true
  }
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  const { id, method } = req.method === 'POST' ? JSON.parse(Buffer.concat(chunks).toString()) : { id: null, method: '' }
  if (id == null) {
    res.writeHead(202).end()
    return true
  }
  if (method === held) {
    held = ''
    heldCame()
    return true
  }
  if (method === 'initialize') handshakes++
  const isWhole = pathname === '/whole-mcp' || (pathname === '/few-mcp' && handshakes === 1)
  const capabilities = { tools: { listChanged: true }, ...(isWhole ? { prompts: {}, resources: {} } : {}) }
  const results: Record<string, object | undefined> = {
    initialize: { protocolVersion: '2025-11-25', capabilities, serverInfo: { name: 'only', version: '1' } },
    'tools/list': { tools: only },
    'prompts/list': { prompts: [{ name: 'greet', arguments: [{ name: 'who' }] }] },
    'resources/list': { resources: [{ uri: 'test://r', name: 'r' }] },
    'tools/call': said('sunny'),
  }
  const answer = results[method] ? { result: results[method] } : { error: { code: -32601, message: 'Method not found' } }
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, ...answer }))
  return true
}
const forecast = (...fields: string[]) => ({
  name: 'forecast',
  inputSchema: { type: 'object', properties: Object.fromEntries(fields.map((name) => [name, { type: 'string' }])) },
})

useBrowser({ mcpFixtures, mcpRoute })

const show = (path: string, more = {}) => mount({ lang: 'en', servers: [{ key: 's', name: 'Server', url: mcp.base + path }], ...more })
/* The pane: which item it has, its answer, and which one of the list is marked as open. */
const state = () =>
  browser.run(`[
    document.querySelector('.mcpi-pane h3')?.textContent ?? null,
    $t.out(),
    document.querySelector('.mcpi-pick.is-on')?.textContent ?? null,
    document.querySelector('.mcpi-select').selectedOptions[0]?.textContent ?? null,
  ]`)
const choicesShown = () => browser.run(`[...document.querySelectorAll('.mcpi-pane select option')].map((option) => option.value).filter(Boolean).join(' ')`)
const choose = (note: string) => browser.run(`$t.set(document.querySelector('.mcpi-pane select'), ${JSON.stringify(note)}); $t.run(); true`)
const fieldsShown = () => browser.run(`[...document.querySelectorAll('.mcpi-pane [data-field]')].map((field) => field.dataset.field).join(' ')`)

test('browser: a server that changes its lists', { skip, timeout: 120000 }, async (suite) => {
  suite.beforeEach(plainBrowser)

  await suite.test('a call that changes the tool it called: its answer stays, and the form is the new one when the tool is opened again', async () => {
    await show('/notes-mcp')
    await browser.run(`$t.pick('delete_note'); true`)
    assert.equal(await choicesShown(), 'one two three four')
    await choose('two')
    await browser.until(`$t.out() === 'Deleted two'`)
    await pause(400)
    assert.deepEqual(await state(), ['delete_note', 'Deleted two', 'delete_note', 'delete_note'])
    await browser.run(`$t.pick('delete_note'); true`)
    assert.equal(await choicesShown(), 'one three four')
    assert.equal(await browser.run('$t.out()'), '')
  })

  await suite.test('a call that is still running then goes on, and its answer comes', async () => {
    await browser.run(`$t.pick('delete_slowly'); true`)
    const before = await choicesShown()
    await choose('three')
    await pause(500)
    assert.equal(await choicesShown(), before, 'the form it was called with')
    assert.ok(await browser.run(`document.querySelector('.mcpi-pane .mcpi-run').disabled`), 'it is still running')
    finish()
    await browser.until(`$t.out() === 'Deleted three at last'`)
  })

  await suite.test('a tool that takes itself away leaves its answer until another one is opened', async () => {
    await browser.run(`$t.pick('login'); $t.run(); true`)
    await browser.until(`$t.out() === 'Your code is 4711'`)
    await browser.until(`![...document.querySelectorAll('.mcpi-pick')].some((option) => option.textContent === 'login')`)
    assert.deepEqual(await state(), ['login', 'Your code is 4711', null, null])
    /* Also when the person ends the connection. */
    await browser.run(`$t.button('Disconnect').click(); true`)
    await browser.until(`$t.status() === 'Not connected'`)
    assert.deepEqual(await state(), ['login', 'Your code is 4711', null, null])
    await browser.run(`$t.pick('echo'); true`)
    assert.deepEqual(await state(), ['echo', '', 'echo', 'echo'])
    assert.equal(await browser.run(`[...document.querySelectorAll('.mcpi-parked h3')].some((title) => title.textContent === 'login')`), false, 'let go')
  })

  await suite.test('a resource that was read stays when its size changes in the list', async () => {
    await browser.run(`$t.tab('Resources').click(); $t.pick('log'); $t.run(); true`)
    await browser.until(`$t.out().includes('line 1 of the log')`)
    await pause(500)
    assert.match(String(await browser.run('$t.out()')), /line 1 of the log/)
  })

  await suite.test('the only tool there was: gone with its answer still shown, and back', async () => {
    only = [forecast('city')]
    await show('/only-mcp')
    await browser.run(`$t.run(); true`)
    await browser.until(`$t.out() === 'sunny'`)
    only = []
    tell()
    await browser.until(`document.querySelectorAll('.mcpi-pick').length === 0`)
    assert.deepEqual(await state(), ['forecast', 'sunny', null, null])
    await browser.run(`$t.tab('Tools').click(); true`)
    assert.equal(await browser.run(`document.querySelector('.mcpi-pane').textContent`), 'Nothing here.')
    only = [forecast('city')]
    tell()
    await browser.until(`document.querySelectorAll('.mcpi-pick').length === 1`)
    assert.deepEqual(await state(), ['forecast', '', 'forecast', 'forecast'])
  })

  await suite.test('a form nobody called is the new one at once, and so is any form after Reconnect', async () => {
    const sunrise = { ...forecast('day'), name: 'sunrise' }
    only = [sunrise, forecast('city')]
    await show('/only-mcp')
    /* The answer of another tool, which is put away, is no reason to keep the form that is open. */
    await browser.run(`$t.pick('sunrise'); $t.run(); true`)
    await browser.until(`$t.out() === 'sunny'`)
    await browser.run(`$t.pick('forecast'); $t.set($t.field('city'), 'old form'); window.$old = $t.field('city'); true`)
    assert.equal(await fieldsShown(), 'city')
    only = [sunrise, forecast('city', 'days')]
    tell()
    await browser.until(`document.querySelectorAll('.mcpi-pane [data-field]').length === 2`)
    assert.equal(await fieldsShown(), 'city days')
    assert.deepEqual([(await state())[2], await browser.run('$old.isConnected')], ['forecast', false], 'the same tool stays picked, and the old form is gone')
    await browser.run(`$t.run(); true`)
    await browser.until(`$t.out() === 'sunny'`)
    await browser.run(`$t.set($t.field('city'), 'still typing'); true`)
    only = [sunrise, forecast('town')]
    tell()
    await pause(400)
    assert.deepEqual([await fieldsShown(), await browser.run(`[$t.out(), $t.field('city')?.value]`)], ['city days', ['sunny', 'still typing']])
    await browser.run(`$t.button('Reconnect').click(); true`)
    await browser.until(`document.querySelector('.mcpi-pane [data-field=town]')`)
    assert.equal(await fieldsShown(), 'town')
  })

  const tabs = `['Tools', 'Prompts', 'Resources'].map((name) => $t.tab(name) && $t.count(name))`
  const line = `document.querySelector('.mcpi-left-out').textContent`
  /* Has the lists read again, and waits until they are, up to the one that is never answered. */
  const readAgainUpTo = async (method: string) => {
    held = method
    const came = new Promise<void>((resolve) => (heldCame = resolve))
    tell()
    await came
  }

  await suite.test(
    'the connection ended or made again while the lists are read again: what was there and typed stays, and nothing is said to be missing',
    async () => {
      only = [forecast('city')]
      for (const [button, status] of [
        ['Disconnect', 'Not connected'],
        ['Reconnect', 'Connected'],
      ]) {
        await show('/whole-mcp')
        await browser.run(`$t.tab('Prompts').click(); $t.set($t.field('who'), 'Ann'); true`)
        await readAgainUpTo('prompts/list')
        await browser.run(`$t.button('${button}').click(); true`)
        await browser.until(`$t.status() === '${status}'`)
        await pause(300)
        assert.deepEqual(await browser.run(`[${tabs}, ${line}, $t.field('who').value]`), [[1, 1, 1], '', 'Ann'], button)
        await browser.run(`inst.destroy(); true`)
      }
      /* Made again with a server that has no prompts any more, the tab says no more than that. */
      handshakes = 0
      await show('/few-mcp')
      await browser.run(`$t.tab('Prompts').click(); true`)
      await readAgainUpTo('prompts/list')
      await browser.run(`$t.button('Reconnect').click(); true`)
      await browser.until(`$t.status() === 'Connected' && $t.count('Resources') === 0`)
      await pause(300)
      assert.deepEqual(await browser.run(`[${tabs}, ${line}, document.querySelector('.mcpi-pane').textContent]`), [[1, 0, 0], '', 'Nothing here.'])
    },
  )

  await suite.test('lists that changed while there was no connection are the new ones, whichever press connects again', async () => {
    const picks = `[...document.querySelectorAll('.mcpi-pick')].map((option) => option.textContent)`
    for (const [name, press] of [
      ['Run', `$t.run()`],
      ['Ping', `$t.button('Ping').click()`],
      ['the card', `document.querySelector('.mcpi-server').click()`],
    ]) {
      only = [forecast('city')]
      await show('/only-mcp')
      await browser.run(`$t.set($t.field('city'), 'Seoul'); $t.button('Disconnect').click(); true`)
      await browser.until(`$t.status() === 'Not connected'`)
      only = [{ ...forecast('day'), name: 'sunrise' }, forecast('city')]
      await browser.run(press + '; true')
      await browser.until(`$t.status() === 'Connected' && $t.count('Tools') === 2`)
      await browser.until(`${picks}.join(' ') === 'sunrise forecast'`, 3000)
      if (name === 'Run') await browser.until(`$t.out() === 'sunny'`)
      assert.deepEqual(await state(), ['forecast', name === 'Run' ? 'sunny' : '', 'forecast', 'forecast'], name)
      assert.equal(await browser.run(`$t.field('city').value`), 'Seoul', name)
      await browser.run(`inst.destroy(); true`)
    }
    /* The tool that is run has gone meanwhile: what is run is what was open, and its answer comes. */
    only = [forecast('city')]
    await show('/only-mcp')
    await browser.run(`$t.button('Disconnect').click(); true`)
    await browser.until(`$t.status() === 'Not connected'`)
    only = [{ ...forecast('day'), name: 'sunrise' }]
    await browser.run(`$t.run(); true`)
    await browser.until(`$t.out() === 'sunny'`)
    assert.deepEqual(await browser.run(picks), ['sunrise'])
    assert.deepEqual(await state(), ['forecast', 'sunny', null, null])
  })

  await suite.test('a server that tells of many changes at once is asked for its lists a few times, and every item is there', async () => {
    await show('/toolset-mcp')
    listsAsked = 0
    await browser.run(`$t.pick('enable_toolset'); $t.run(); true`)
    await browser.until(`[...document.querySelectorAll('.mcpi-pick')].some((option) => option.textContent === 'extra_${MORE - 1}')`)
    await pause(500)
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-pick').length`), Number(await browser.run(`$t.count('Tools')`)))
    assert.equal(await browser.run('$t.out()'), 'enabled')
    /* The call, and a reading of the lists is four requests. */
    assert.ok(listsAsked <= 1 + 4 * 4, 'asked ' + listsAsked + ' times')
  })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

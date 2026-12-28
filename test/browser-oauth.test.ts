/*
 * Signing in, in a real browser, on what test/support/browser-harness.ts starts: a header the registry gives as a template.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type http from 'node:http'
import { browser, mcp, open, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'

/* What reached /keyed-mcp in its two headers: it answers only to its own keys, with the words the registry gives around them. */
const keysSent: string[] = []
const keyed = {
  server: {
    name: 'io.test/keyed',
    title: 'Keyed',
    get remotes() {
      return [
        {
          type: 'streamable-http',
          url: mcp.base + '/keyed-mcp',
          headers: [
            { name: 'Authorization', value: 'Bearer {agent_key}', isRequired: true, isSecret: true },
            { name: 'X-Key', value: 'Key {api_key}.eu', isRequired: true, isSecret: true },
          ],
        },
      ]
    },
  },
}

useBrowser({
  mcpRoute: (req, res, url) => {
    if (url.pathname !== '/keyed-mcp') return false
    const sent = req.headers.authorization + ', ' + req.headers['x-key']
    keysSent.push(sent)
    if (req.method === 'OPTIONS' || sent === 'Bearer abc123, Key k9.eu') return false
    res.writeHead(401)
    res.end('{}')
    return true
  },
  pageRoute: (_req: http.IncomingMessage, res, url) => {
    if (decodeURIComponent(url.pathname) !== '/registry/v0/servers/io.test/keyed/versions/latest') return false
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(keyed))
    return true
  },
})

test('browser: headers the registry gives as Bearer {key} and Key {key}.eu', { skip, timeout: 60000 }, async (suite) => {
  suite.beforeEach(plainBrowser)

  await suite.test('each field shows the words around its key, and a key typed in goes out with them', async () => {
    await open('?r=io.test/keyed')
    /* Each header has a name and a value. */
    const valueAt = (row: number) => `document.querySelectorAll('.mcpi-token input')[${row * 2 + 1}]`
    await browser.until(`${valueAt(1)} && $t.status() === 'Sign-in needed' && !document.querySelector('.mcpi-auth').hidden`, 10000)
    for (const [row, example, blank, key] of [
      [0, 'Bearer <agent_key>', '<agent_key>', 'abc123'],
      [1, 'Key <api_key>.eu', '<api_key>', 'k9'],
    ] as const) {
      const value = valueAt(row)
      assert.equal(await browser.run(`${value}.placeholder`), example)
      /* A real press, which is what gives the page its focus. */
      const [across, down] = await browser.run(
        `(() => { const input = ${value}; input.scrollIntoView({ block: 'center' }); const rect = input.getBoundingClientRect(); return [rect.x + 20, rect.y + rect.height / 2] })()`,
      )
      for (const type of ['mousePressed', 'mouseReleased'])
        await browser.send('Input.dispatchMouseEvent', { type, x: across, y: down, button: 'left', clickCount: 1 })
      assert.deepEqual(
        await browser.run(`(() => { const input = ${value}; return [input.value, input.value.slice(input.selectionStart, input.selectionEnd)] })()`),
        [example, blank],
      )
      await browser.send('Input.insertText', { text: key })
    }
    await browser.run(`document.querySelector('.mcpi-token').requestSubmit(); true`)
    await browser.until(`$t.status() === 'Connected'`, 10000)
    assert.ok(keysSent.includes('Bearer abc123, Key k9.eu'), String(keysSent))
    assert.ok(!keysSent.some((sent) => /^abc123|, k9/.test(sent)), 'no key went out alone')
  })

  await suite.test('Add to AI puts the keys in with them, and a blank in their place without them', async () => {
    await browser.run(`document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap').querySelector('.mcpi-card-ai').click(); true`)
    const setup = () => browser.run(`document.querySelector('dialog.mcpi-addto').textContent`)
    await browser.run(`document.querySelector('.mcpi-addto-tile[data-client=claude-code]').click(); true`)
    assert.match(await setup(), /--header "Authorization: Bearer abc123" --header "X-Key: Key k9\.eu"/)
    await browser.run(`document.querySelector('dialog.mcpi-addto input[type=checkbox]').click(); true`)
    assert.match(await setup(), /--header "Authorization: Bearer <token>" --header "X-Key: Key <token>\.eu"/)
  })
})

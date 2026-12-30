/*
 * What a page that hosts the inspector reads from it, in a real browser: servers() of what mount() returned, mcpi:change on the element,
 * and open() by a key or an address. The same from the script tag (window.MCPInspector) and from the <mcp-inspector> element.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browser, mcp, mount, open, origin, plainBrowser, skip, useBrowser, HELPERS } from './support/browser-harness.ts'
import { listingServer, refuse } from './support/listing-server.ts'

/* Pictures for cards. The page server has one, and those of https sites are answered by the test itself: there is no such site to ask. */
const picture = (side: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}"><rect width="${side}" height="${side}" fill="teal"/></svg>`
const PICTURES: Record<string, number> = {
  'https://icons.example/pinned.svg': 16,
  'https://sub.example/favicon.ico': 16,
  'https://mcp.small.example/favicon.ico': 1,
}
const answerPictures = () =>
  browser.answered('https://*.example/*', (address: string) => (PICTURES[address] ? { type: 'image/svg+xml', body: picture(PICTURES[address]) } : null))

const { route, lists, instead } = listingServer()
useBrowser({
  mcpRoute: route,
  pageRoute: (req, res, url) => {
    if (url.pathname !== '/pin.svg') return false
    res.writeHead(200, { 'content-type': 'image/svg+xml' })
    res.end(picture(16))
    return true
  },
})

const SECRET = 'host-must-not-read-this-0123456789'
const two = () => [
  { key: 'local', name: 'Local', url: mcp.base + '/mcp' },
  { key: 'rich', name: 'Rich', url: mcp.base + '/rich-mcp' },
]
/* Each server as its key, its state and how many tools it lists, with a star on the open one. */
const BRIEF = `(servers) => servers.map((server) => server.key.replace(/^.*\\//, '') + ':' + server.state + ':' + server.tools.length + (server.open ? '*' : '')).join(' ')`
/* The module on a page of its own, listened to from before it is mounted. Nothing is opened by this. */
const mountWatched = async (options: Record<string, unknown>, first = '') => {
  await browser.go(origin + '/lib.html')
  /* A server an earlier test added is kept in this browser: each test starts with the page's own list. */
  await browser.run(`localStorage.clear(); sessionStorage.clear(); true`)
  await browser.run(HELPERS)
  const settings = { registry: null, syncUrl: false, openFirst: false, lang: 'en', ...options }
  await browser.run(`window.brief = ${BRIEF}; window.changes = []; window.events = []; window.icons = []
    const root = document.querySelector('#x')
    ${first}
    root.addEventListener('mcpi:change', (event) => { events.push(event); changes.push(brief(inst.servers())); icons.push(inst.servers().map((server) => server.icon)) })
    window.inst = MCPI.mount(root, ${JSON.stringify(settings)}); true`)
}
const last = () => browser.run(`changes[changes.length - 1]`)
const asked = (path: string) => mcp.asked.filter((other) => other.startsWith(path)).length

test('browser: what a page that hosts the inspector reads from it', { skip, timeout: 120000 }, async (suite) => {
  suite.beforeEach(plainBrowser)

  await suite.test('servers(): each server with its state and, once connected, what it lists', async () => {
    await mount({ lang: 'en', servers: two() })
    const servers = await browser.run(`inst.servers()`)
    assert.deepEqual(
      servers.map((server: Record<string, unknown>) => Object.keys(server)),
      Array(2).fill(['key', 'name', 'url', 'state', 'open', 'needAuth', 'error', 'asking', 'icon', 'tools', 'prompts', 'resources', 'resourceTemplates']),
    )
    const [local, rich] = servers
    assert.deepEqual([local.key, local.name, local.url, local.state, local.open], ['local', 'Local', mcp.base + '/mcp', 'connected', true])
    assert.equal(local.tools.length, await browser.run(`$t.count('Tools')`), 'the tools the page lists')
    assert.ok(local.tools.some((tool: { name: string; inputSchema?: unknown }) => tool.name === 'echo' && tool.inputSchema))
    assert.equal(local.prompts.length, await browser.run(`$t.count('Prompts')`))
    /* One never opened has nothing to list. */
    assert.deepEqual(
      [rich.key, rich.state, rich.open, rich.tools, rich.prompts, rich.resources, rich.resourceTemplates],
      ['rich', 'idle', false, [], [], [], []],
    )
  })

  await suite.test('servers(): a copy at each call, so what a page does with it changes nothing in the inspector', async () => {
    await mount({ lang: 'en', servers: two() })
    const tools = await browser.run(`$t.count('Tools')`)
    await browser.run(
      `(() => { const [local] = inst.servers(); local.name = 'Changed'; local.state = 'failed'; local.tools.length = 0; local.url = 'https://other.example/mcp' })(); true`,
    )
    const [local] = await browser.run(`inst.servers()`)
    assert.deepEqual([local.name, local.state, local.url, local.tools.length], ['Local', 'connected', mcp.base + '/mcp', tools])
    assert.equal(await browser.run(`inst.servers()[0].tools[0] === inst.servers()[0].tools[0]`), false)
    /* The page still runs a tool. */
    await browser.run(`$t.pick('echo'); $t.set($t.field('text'), 'hi'); $t.run()`)
    await browser.until(`/hi/.test(document.querySelector('.mcpi-pane .mcpi-res')?.textContent || '')`)
  })

  await suite.test('servers(): no header value is in it, whatever the server needs', async () => {
    await mount({
      lang: 'en',
      servers: [{ key: 'keyed', name: 'Keyed', url: mcp.base + '/mcp', headers: { 'x-test-key': SECRET }, oauthClient: { id: 'c1' } }],
    })
    const text = await browser.run(`JSON.stringify(inst.servers())`)
    assert.equal(JSON.parse(text)[0].state, 'connected')
    assert.doesNotMatch(text, new RegExp(SECRET))
    assert.doesNotMatch(text, /x-test-key|headers|oauthClient|token/i)
  })

  await suite.test('a secret of the person that the server repeats, as a number, a name or a password in Basic, and a short one in its header', async () => {
    const says = 'kim signed in with open-sesame-77, account 48151623, pin 4815, in en for team-blue-77. {"key":"sk\\/ab+cd=="}'
    const hidden = 'kim signed in with [REDACTED], account [REDACTED], pin 4815, in en for team-blue-77. {"key":"[REDACTED]"}'
    lists.tools = [{ name: 'look', description: says, inputSchema: { type: 'object', properties: { 48151623: { type: 'string', description: says } } } }]
    lists.prompts = [{ name: 'hello', description: says }]
    lists.resources = [{ uri: 'note://48151623/a', name: 'a note', description: says }]
    lists.resourceTemplates = [{ uriTemplate: 'note://{id}', name: 'notes', description: says }]
    const result = { content: [{ type: 'text', text: says }], structuredContent: { pin: 4815, account: 48151623, 48151623: 'by name', other: 48151 } }
    instead['tools/call'] = (res, id) => void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result }))
    instead['prompts/get'] = refuse(-32000, says)
    await mountWatched({})
    const url = mcp.base + '/listing'
    await browser.run(`(() => {
      const form = document.querySelector('.mcpi-add')
      $t.set(form.querySelector('input[type=url]'), ${JSON.stringify(url)})
      $t.set(form.querySelector('.mcpi-add-auth'), 'header')
      for (let more = 0; more < 5; more++) form.querySelector('.mcpi-header-add').click()
      const given = [['x-login', ${JSON.stringify('Basic ' + Buffer.from('kim:open-sesame-77').toString('base64'))}], ['x-pin', '4815'], ['x-account', '48151623'], ['x-lang', 'en'], ['x-auth-team', 'team-blue-77'], ['x-key', 'sk/ab+cd==']]
      const rows = [...form.querySelectorAll('.mcpi-add-header .mcpi-header-row')]
      given.forEach(([name, value], at) => {
        const [nameInput, valueInput] = rows[at].querySelectorAll('input:not([type=checkbox])')
        $t.set(nameInput, name); $t.set(valueInput, value)
      })
      for (const at of [3, 4]) rows[at].querySelector('.mcpi-secret-check input').click()
      form.requestSubmit()
    })()`)
    await browser.until(`$t.status() === 'Connected' && inst.servers()[0].resourceTemplates.length === 1`)
    const [seen] = await browser.run(`inst.servers()`)
    assert.deepEqual(seen.tools[0].inputSchema.properties, { 48151623: { type: 'string', description: hidden } }, 'an input keeps its name')
    assert.equal(seen.resources[0].uri, 'note://[REDACTED]/a')
    for (const list of ['tools', 'prompts', 'resources', 'resourceTemplates']) assert.equal(seen[list][0].description, hidden, list)

    const [answer, traced, refused] = await browser.run(`(async () => {
      let traced
      const answer = await inst.request(${JSON.stringify(url)}, 'tools/call', { name: 'look', arguments: {} }, { onTrace: (trace) => (traced = trace.events) })
      const refused = await inst.request(${JSON.stringify(url)}, 'prompts/get', { name: 'hello' }).catch((error) => [error.code, error.message])
      return [answer, traced, refused]
    })()`)
    assert.deepEqual([answer.content[0].text, answer.structuredContent], [hidden, { pin: 4815, account: '[REDACTED]', '[REDACTED]': 'by name', other: 48151 }])
    assert.equal(refused[0], -32000)
    assert.ok(refused[1].includes(hidden), refused[1])
    assert.deepEqual(
      traced.map((event: { type: string; status?: number }) => [event.type, event.status]),
      [
        ['rpc', undefined],
        ['http', 200],
        ['rpc', undefined],
      ],
    )
    assert.equal(traced[2].message.result.structuredContent.account, '[REDACTED]')
    /* The check decides for the header itself too, whatever its name. */
    const { 'x-auth-team': team, 'x-lang': spoken, 'x-pin': pin, 'x-key': key } = traced[1].reqHeaders
    assert.deepEqual([team, spoken, pin, key], ['team-blue-77', 'en', '[REDACTED]', '[REDACTED]'])
    /* But in the one name of an input. */
    const handed = JSON.stringify([seen, answer, traced, refused]).replace('"properties":{"48151623":', '')
    assert.doesNotMatch(handed, /open-sesame|48151623/)
    assert.equal(await browser.run(`inst.open(${JSON.stringify(url)}, { tab: 'tools', item: 'look' })`), true)
    await browser.until(`document.querySelector('.mcpi-pane')?.textContent.includes('look')`)

    /* The person sees the answer as it came. What is kept of it in the browser, and Debug, have it hidden. */
    await browser.run(`$t.run(); true`)
    await browser.until(`$t.out().includes('open-sesame-77')`)
    await browser.until(`document.querySelector('.mcpi-pane .mcpi-past summary')?.textContent === 'History (1)'`)
    const kept = await browser.run(
      `new Promise((resolve) => { const request = indexedDB.open('mcpi-history'); request.onsuccess = () => { const all = request.result.transaction('calls').objectStore('calls').getAll(); all.onsuccess = () => { resolve(JSON.stringify(all.result.filter((call) => call.server === ${JSON.stringify(url)}).map((call) => call.result))); request.result.close() } } })`,
    )
    assert.match(kept, /account \[REDACTED\], pin 4815, in en for team-blue-77/)
    assert.doesNotMatch(kept, /open-sesame|48151623/)
    const log = () => browser.run(`document.querySelector('.mcpi-dbg-log').textContent`)
    await browser.run(
      `$t.tab('Debug').click(); document.querySelector('.mcpi-dbg-check input').click(); document.querySelector('.mcpi-dbg-pill[data-mode=log]').click(); true`,
    )
    await browser.until(`document.querySelector('.mcpi-dbg-log')?.textContent.includes('tools/call')`)
    assert.doesNotMatch(await log(), /open-sesame|48151623/)

    /* The check decides, at once: marked, the team is hidden too, also in what Debug has already, and with the account not marked it is said again. */
    await browser.run(`(() => {
      const rows = document.querySelectorAll('.mcpi-token .mcpi-header-row')
      for (const at of [2, 4]) rows[at].querySelector('.mcpi-secret-check input').click()
    })(); true`)
    assert.equal(
      await browser.run(`inst.servers()[0].prompts[0].description`),
      'kim signed in with [REDACTED], account 48151623, pin 4815, in en for [REDACTED]. {"key":"[REDACTED]"}',
    )
    await browser.until(`/account \\[REDACTED\\], pin 4815, in en for \\[REDACTED\\]/.test(document.querySelector('.mcpi-dbg-log').textContent)`)
    await browser.run(`inst.destroy(); true`)
    for (const list of Object.keys(lists)) lists[list] = []
    delete instead['tools/call']
    delete instead['prompts/get']
  })

  await suite.test('a key in the address of a server, which it repeats in what it lists, in an answer, in an error and in its picture', async () => {
    const key = 'addr/key+77-0123'
    const address = mcp.base + '/listing?api_key=' + encodeURIComponent(key) + '&team=blue-team'
    const says = `for blue-team, signed in with ${key}, or ${JSON.stringify({ key }).replaceAll('/', '\\/')}`
    const hidden = 'for blue-team, signed in with [REDACTED], or {"key":"[REDACTED]"}'
    lists.tools = [{ name: 'look', description: says, inputSchema: { type: 'object' } }]
    lists.resources = [{ uri: 'note://a?api_key=' + encodeURIComponent(key), name: 'a note', description: says }]
    instead['tools/call'] = (res, id) => {
      const result = { content: [{ type: 'text', text: says }], structuredContent: { [key]: [says] } }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result }))
    }
    instead['prompts/get'] = refuse(-32000, says)
    /* One the site gives, and one the person adds. */
    for (const add of [false, true]) {
      await mountWatched(add ? {} : { servers: [{ key: 'keyed', name: 'Keyed', url: address }] })
      const target = JSON.stringify(add ? address : 'keyed')
      assert.equal((await browser.run(`inst.connect(${target})`)).state, 'connected')
      const [seen] = await browser.run(`inst.servers()`)
      assert.deepEqual([seen.tools[0].name, seen.tools[0].description], ['look', hidden])
      assert.deepEqual([seen.resources[0].uri, seen.resources[0].description], ['note://a?api_key=[REDACTED]', hidden])
      assert.equal(seen.url, address, 'the address itself says which server it is')
      const [answer, traced, refused] = await browser.run(`(async () => {
        let traced
        const answer = await inst.request(${target}, 'tools/call', { name: 'look', arguments: {} }, { onTrace: (trace) => (traced = trace.events) })
        const refused = await inst.request(${target}, 'prompts/get', { name: 'hello' }).catch((error) => error.message)
        return [answer, traced, refused]
      })()`)
      assert.deepEqual([answer.content[0].text, answer.structuredContent], [hidden, { '[REDACTED]': [hidden] }])
      assert.ok(refused.includes(hidden), refused)
      assert.doesNotMatch(JSON.stringify([seen.tools, seen.resources, answer, traced, refused]), /key\+77|key%2B77/)
      await browser.run(`inst.destroy(); true`)
    }
    for (const list of Object.keys(lists)) lists[list] = []
    delete instead['tools/call']
    delete instead['prompts/get']
  })

  await suite.test(
    'words in the address of a server and a short header value leave what the page is handed readable, and that value is hidden in its own header',
    async () => {
      const address = mcp.base + '/listing?author=shakespeare&keyword=typescript&session=default&token=words-of-key'
      const says = 'typescript tools about shakespeare, by default, with words-of-key, on beta'
      const hidden = 'typescript tools about shakespeare, by default, with [REDACTED], on beta'
      lists.tools = [{ name: 'a', description: says, inputSchema: { type: 'object', properties: { default: { default: 'default' } } } }]
      instead['tools/call'] = (res, id) =>
        void res
          .writeHead(200, { 'content-type': 'application/json' })
          .end(JSON.stringify({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: says }] } }))
      await mountWatched({ servers: [{ key: 'l', name: 'Listing', url: address, headers: { 'x-login': 'open-sesame-77' } }] })
      /* A header of the site is no person's to mark. One a person adds is, and Secret from the start. */
      await browser.run(`(() => {
      const form = document.querySelector('.mcpi-add')
      $t.set(form.querySelector('input[type=url]'), ${JSON.stringify(address + '&mine=1')})
      $t.set(form.querySelector('.mcpi-add-auth'), 'header')
      const given = [['x-stage', 'beta'], ['x-method', 'POST'], ['x-path', 'http']]
      while (form.querySelectorAll('.mcpi-add-header .mcpi-header-row').length < given.length) form.querySelector('.mcpi-header-add').click()
      const rows = [...form.querySelectorAll('.mcpi-add-header .mcpi-header-row')]
      given.forEach(([name, value], at) => {
        const [nameInput, valueInput] = rows[at].querySelectorAll('input:not([type=checkbox])')
        $t.set(nameInput, name); $t.set(valueInput, value)
      })
      form.requestSubmit()
    })()`)
      await browser.until(`$t.status() === 'Connected'`)
      const mine = JSON.stringify(address + '&mine=1')
      const [seen, answer, traced] = await browser.run(`(async () => {
      let traced
      const answer = await inst.request(${mine}, 'tools/call', { name: 'a', arguments: {} }, { onTrace: (trace) => (traced = trace.events) })
      return [inst.servers().find((server) => server.url === ${mine}), answer, traced]
    })()`)
      assert.deepEqual([seen.tools[0].description, answer.content[0].text], [hidden, hidden])
      assert.deepEqual(seen.tools[0].inputSchema.properties, { default: { default: 'default' } })
      const [asked, http] = traced
      assert.deepEqual([http.method, http.reqHeaders['x-stage'], http.reqHeaders['x-method']], ['POST', '[REDACTED]', '[REDACTED]'])
      assert.equal(http.url, mcp.base + '/listing?author=shakespeare&keyword=typescript&session=[REDACTED]&token=[REDACTED]&mine=1')
      assert.equal(asked.reply, traced[2].seq)
      await browser.run(`inst.destroy(); true`)
      lists.tools = []
      delete instead['tools/call']
    },
  )

  await suite.test('a tool and a prompt keep the name they are called by, also with a secret in it, and the secret is hidden around it', async () => {
    const says = 'Lists issues of a repository'
    lists.tools = [{ name: 'list_issues', title: says, description: says, inputSchema: { type: 'object' } }]
    lists.prompts = [{ name: 'sum_up_issues', description: says }]
    const called: string[] = []
    instead['tools/call'] = (res, id, _req, params) => {
      called.push(String(params.name))
      const result = { content: [{ type: 'text', text: says }] }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result }))
    }
    await mountWatched({ servers: [{ key: 'l', name: 'Listing', url: mcp.base + '/listing', headers: { 'x-toolsets': 'issues' } }] })
    const [tools, prompts, answer] = await browser.run(`(async () => {
      const { tools, prompts } = await inst.connect('l')
      return [tools, prompts, await inst.request('l', 'tools/call', { name: tools[0].name, arguments: {} })]
    })()`)
    const hidden = 'Lists [REDACTED] of a repository'
    assert.deepEqual([tools[0].name, tools[0].title, tools[0].description], ['list_issues', hidden, hidden])
    assert.deepEqual([prompts[0].name, prompts[0].description], ['sum_up_issues', hidden])
    assert.deepEqual([called, answer.content[0].text], [['list_issues'], hidden])
    await browser.run(`inst.destroy(); true`)
    for (const list of Object.keys(lists)) lists[list] = []
    delete instead['tools/call']
  })

  await suite.test('the inputs of a tool and of a prompt keep the names they are filled by, also with a secret in them, and nothing else does', async () => {
    const says = 'Up to 9 issues'
    const row = { type: 'object', properties: { issues_label: { type: 'string', enum: ['issues', 'pulls'] } }, required: ['issues_label'] }
    const inputSchema = {
      type: 'object',
      properties: {
        issues_per_page: { type: 'integer', description: says, default: 9 },
        required: { type: 'string', default: 'issues' },
        rows: { type: 'array', items: { $ref: '#/$defs/issues_row' } },
        far: { $ref: 'https://a.example/issues.json' },
      },
      required: ['issues_per_page'],
      $defs: { issues_row: row },
    }
    const outputSchema = { type: 'object', properties: { issues_found: { type: 'integer' } } }
    lists.tools = [{ name: 'look', description: says, inputSchema, outputSchema, _meta: { 'a.example/issues': says } }]
    lists.prompts = [
      { name: 'sum_up', arguments: [{ name: 'issues_since', description: says, required: true }, { name: 'team' }] },
      { name: 'no_arguments', description: says },
    ]
    const sent: unknown[] = []
    instead['tools/call'] = (res, id, _req, params) => {
      sent.push(params.arguments)
      res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ jsonrpc: '2.0', id, result: { content: [], structuredContent: { issues_found: 1 } } }))
    }
    instead['prompts/get'] = (res, id, _req, params) => {
      sent.push(params.arguments)
      const result = { messages: [{ role: 'user', content: { type: 'text', text: says } }] }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result }))
    }
    await mountWatched({ servers: [{ key: 'l', name: 'Listing', url: mcp.base + '/listing', headers: { 'x-toolsets': 'issues' } }] })
    /* A page that fills what the lists name, as a model would. */
    const [tool, prompts, found] = await browser.run(`(async () => {
      const { tools: [tool], prompts } = await inst.connect('l')
      const [input] = tool.inputSchema.required
      const [label] = tool.inputSchema.$defs[tool.inputSchema.properties.rows.items.$ref.split('/').pop()].required
      const found = await inst.request('l', 'tools/call', { name: tool.name, arguments: { [input]: 5, rows: [{ [label]: 'pulls' }] } })
      await inst.request('l', 'prompts/get', { name: prompts[0].name, arguments: { [prompts[0].arguments[0].name]: '2026-12-01' } })
      return [tool, prompts, found]
    })()`)
    assert.deepEqual(sent, [{ issues_per_page: 5, rows: [{ issues_label: 'pulls' }] }, { issues_since: '2026-12-01' }])
    const hidden = 'Up to 9 [REDACTED]'
    assert.deepEqual(tool.inputSchema, {
      type: 'object',
      properties: {
        issues_per_page: { type: 'integer', description: hidden, default: 9 },
        required: { type: 'string', default: '[REDACTED]' },
        rows: { type: 'array', items: { $ref: '#/$defs/issues_row' } },
        far: { $ref: 'https://a.example/[REDACTED].json' },
      },
      required: ['issues_per_page'],
      $defs: { issues_row: { type: 'object', properties: { issues_label: { type: 'string', enum: ['[REDACTED]', 'pulls'] } }, required: ['issues_label'] } },
    })
    assert.deepEqual(prompts[0].arguments, [{ name: 'issues_since', description: hidden, required: true }, { name: 'team' }])
    assert.deepEqual([prompts[1].description, 'arguments' in prompts[1]], [hidden, false])
    assert.deepEqual([tool.description, tool._meta], [hidden, { 'a.example/[REDACTED]': hidden }])
    assert.deepEqual([tool.outputSchema.properties, found.structuredContent], [{ '[REDACTED]_found': { type: 'integer' } }, { '[REDACTED]_found': 1 }])
    await browser.run(`inst.destroy(); true`)
    for (const list of Object.keys(lists)) lists[list] = []
    delete instead['tools/call']
    delete instead['prompts/get']
  })

  await suite.test('an answer nested too deep to be read through is hidden whole, and the request ends well', async () => {
    lists.tools = [{ name: 'a', inputSchema: { type: 'object' } }]
    const deep = '['.repeat(20000) + ']'.repeat(20000)
    instead['tools/call'] = (res, id) =>
      void res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(`{"jsonrpc":"2.0","id":${id},"result":{"content":[{"type":"text","text":"it is a"}],"structuredContent":{"deep":${deep}}}}`)
    await mountWatched({ servers: [{ key: 'l', name: 'Listing', url: mcp.base + '/listing' }] })
    await browser.run(`inst.connect('l').then(() => true)`)
    assert.equal(await browser.run(`inst.request('l', 'tools/call', { name: 'a', arguments: {} })`), '[REDACTED]')
    await browser.run(`inst.destroy(); true`)
    lists.tools = []
    delete instead['tools/call']
  })

  await suite.test('mcpi:change: a connection that starts and is made, another server opened, and a list that changed', async () => {
    await mountWatched({ servers: two() })
    assert.deepEqual(await browser.run(`[changes, brief(inst.servers())]`), [[], 'local:idle:0 rich:idle:0'], 'nothing has happened yet')
    await browser.run(`document.querySelector('.mcpi-server').click(); true`)
    await browser.until(`/^local:connected:[1-9]\\d*\\* rich:idle:0$/.test(changes[changes.length - 1])`)
    assert.ok((await browser.run(`changes`)).includes('local:connecting:0* rich:idle:0'), 'told while it connects')
    /* It bubbles, carries nothing, and comes from the element the inspector is on. */
    assert.deepEqual(await browser.run(`events.map((event) => [event.bubbles, event.detail, event.target.id]).slice(-1)`), [[true, null, 'x']])
    const tools = Number(/connected:(\d+)/.exec(await last())![1])
    /* What only draws the page again says nothing. */
    const told = await browser.run(`changes.length`)
    await browser.run(`document.querySelector('.mcpi-top-actions .mcpi-btn').click(); true`)
    await browser.until(`/ms/.test(document.querySelector('.mcpi-top-actions .mcpi-btn').textContent)`)
    await browser.run(`new Promise((done) => setTimeout(done, 100))`)
    assert.equal(await browser.run(`changes.length`), told, 'a ping changes nothing a page reads')
    /* A tool the server adds: the list is read again. */
    await browser.run(`$t.pick('add_tool'); $t.run()`)
    await browser.until(`changes[changes.length - 1] === 'local:connected:${tools + 1}* rich:idle:0'`)
    /* Another one opened: the star moves, and its connection is told too. */
    assert.equal(await browser.run(`inst.open('rich')`), true)
    await browser.until(`/^local:connected:\\d+ rich:connected:[1-9]\\d*\\*$/.test(changes[changes.length - 1])`)
  })

  await suite.test('mcpi:change: a server added by its address and removed again', async () => {
    await mountWatched({ servers: two() })
    const address = mcp.base + '/visit-mcp'
    assert.equal(await browser.run(`inst.open(${JSON.stringify(address)})`), true)
    await browser.until(
      `/^visit-mcp:connected:\\d+\\* local:idle:0 rich:idle:0$|^local:idle:0 rich:idle:0 visit-mcp:connected:\\d+\\*$/.test(changes[changes.length - 1])`,
    )
    assert.equal((await browser.run(`inst.servers()`)).find((server: { url: string }) => server.url === address).key, address, 'its address is its key')
    /* The same address again adds nothing. */
    assert.equal(await browser.run(`inst.open(${JSON.stringify(address)}) && inst.servers().length`), 3)
    await browser.run(`document.querySelector('#x .mcpi-card-wrap[data-url*="visit-mcp"] > button:last-child').click(); true`)
    await browser.until(`changes[changes.length - 1] === 'local:idle:0 rich:idle:0'`)
    assert.equal(await browser.run(`inst.servers().length`), 2)
  })

  await suite.test('servers(): icon is the address of the picture on a card, told once it shows and kept while the cards are drawn again', async () => {
    const stop = await answerPictures()
    try {
      const pinned = [
        { ...two()[0], icon: 'https://icons.example/pinned.svg' },
        { ...two()[1], icon: '/pin.svg' },
        { key: 'plain', name: 'Plain', url: mcp.base + '/visit-mcp' },
      ]
      await mountWatched({ servers: pinned })
      /* A picture from this computer can show before the next line is asked: what is told by then has a picture in it. */
      assert.deepEqual(await browser.run(`icons.filter((list) => !list.some(Boolean))`), [], 'nothing is told before a picture shows')
      await browser.until(`inst.servers().filter((server) => server.icon).length === 2`)
      /* The one the page gave by a path is an address in full, and a server with nothing to ask for has the initials of its name. */
      assert.deepEqual(await browser.run(`inst.servers().map((server) => server.icon)`), ['https://icons.example/pinned.svg', origin + '/pin.svg', ''])
      assert.deepEqual(
        await browser.run(
          `[...document.querySelectorAll('#x .mcpi-server')].map((card) => (card.querySelector('.mcpi-ico img') || { src: card.querySelector('.mcpi-ico').textContent }).src)`,
        ),
        ['https://icons.example/pinned.svg', origin + '/pin.svg', 'Pl'],
        'what the cards show',
      )
      assert.deepEqual(await browser.run(`icons[icons.length - 1]`), ['https://icons.example/pinned.svg', origin + '/pin.svg', ''], 'mcpi:change came for it')
      /* A server opened draws the cards again, each with a new picture to load: what a page reads never goes back to nothing meanwhile. */
      const told = await browser.run(`icons.length`)
      assert.equal(await browser.run(`inst.open('local')`), true)
      await browser.until(`inst.servers()[0].state === 'connected' && document.querySelector('#x .mcpi-server[data-key=local] .mcpi-ico img')?.complete`)
      await browser.run(`new Promise((done) => setTimeout(done, 200))`)
      assert.ok((await browser.run(`icons.length`)) > told, 'the connection was told')
      assert.deepEqual(
        await browser.run(`[...new Set(icons.slice(${told}).map((list) => list.join(' ')))]`),
        ['https://icons.example/pinned.svg ' + origin + '/pin.svg '],
        'the same pictures all along',
      )
    } finally {
      await stop()
    }
  })

  await suite.test('servers(): for a server a person added, icon is the first of its favicons that loads, and nothing when none does', async () => {
    const stop = await answerPictures()
    const requested = await browser.requested()
    try {
      await mountWatched({ servers: two() })
      const iconOf = (address: string) => `(inst.servers().find((server) => server.url === ${JSON.stringify(address)}) || {}).icon`
      /* Its own host has no favicon: the one of the domain above it is tried next, and is the picture. */
      assert.equal(await browser.run(`inst.open('https://mcp.sub.example/mcp')`), true)
      await browser.until(iconOf('https://mcp.sub.example/mcp'))
      assert.equal(await browser.run(iconOf('https://mcp.sub.example/mcp')), 'https://sub.example/favicon.ico')
      const favicons = requested.filter((address) => address.endsWith('.example/favicon.ico'))
      assert.deepEqual(
        [...new Set(favicons)].slice(0, 2),
        ['https://mcp.sub.example/favicon.ico', 'https://sub.example/favicon.ico'],
        'asked for in that order',
      )
      assert.ok(
        (await browser.run(`icons.map((list) => list.join(' '))`)).some((list: string) => list.includes('https://sub.example/favicon.ico')),
        'told',
      )
      /* A picture too small to be one (a pixel some sites answer everything with) is passed over, and nothing loads after it. */
      assert.equal(await browser.run(`inst.open('https://mcp.small.example/mcp')`), true)
      const small = `document.querySelector('#x .mcpi-card-wrap[data-url*="mcp.small.example"] .mcpi-ico')`
      await browser.until(`${small}?.classList.contains('is-none')`)
      assert.ok(requested.includes('https://mcp.small.example/favicon.ico') && requested.includes('https://small.example/favicon.ico'))
      assert.equal(await browser.run(iconOf('https://mcp.small.example/mcp')), '')
      assert.equal(await browser.run(iconOf('https://mcp.sub.example/mcp')), 'https://sub.example/favicon.ico', 'the other one keeps its picture')
      /* Removed, it is gone with its picture. It never connected, so its card is there only while it is open. */
      assert.equal(await browser.run(`inst.open('https://mcp.sub.example/mcp')`), true)
      await browser.until(`document.querySelector('#x .mcpi-card-wrap[data-url*="mcp.sub.example"]')`)
      await browser.run(`document.querySelector('#x .mcpi-card-wrap[data-url*="mcp.sub.example"] > button:last-child').click(); true`)
      await browser.until(`!inst.servers().some((server) => server.url === 'https://mcp.sub.example/mcp')`)
      assert.doesNotMatch(await browser.run(`JSON.stringify(inst.servers())`), /sub\.example/)
    } finally {
      await stop()
    }
  })

  await suite.test('servers(): icon is there with the inspector out of sight, and stays empty with icons: false, which asks for no picture', async () => {
    const stop = await answerPictures()
    const requested = await browser.requested()
    try {
      const pinned = [{ ...two()[0], icon: 'https://icons.example/pinned.svg' }, two()[1]]
      /* A page that shows its servers somewhere of its own may keep the inspector closed. */
      await mountWatched({ servers: pinned }, `root.style.display = 'none'`)
      await browser.until(`inst.servers()[0].icon`)
      assert.deepEqual(await browser.run(`[inst.servers().map((server) => server.icon), document.querySelector('#x').getClientRects().length]`), [
        ['https://icons.example/pinned.svg', ''],
        0,
      ])
      requested.length = 0
      await mountWatched({ servers: pinned, icons: false })
      assert.equal(await browser.run(`inst.open('local')`), true)
      await browser.until(`inst.servers()[0].state === 'connected'`)
      await browser.run(`new Promise((done) => setTimeout(done, 300))`)
      assert.deepEqual(
        await browser.run(`[inst.servers().map((server) => server.icon), [...new Set(icons.flat())], document.querySelectorAll('#x img').length]`),
        [['', ''], [''], 0],
      )
      assert.deepEqual(
        requested.filter((address) => /\.example\//.test(address)),
        [],
      )
    } finally {
      await stop()
    }
  })

  await suite.test('open(): an address of a private network waits for a press, as it does from a link', async () => {
    await mountWatched({ servers: two(), holdPrivate: true })
    const address = mcp.loopback + '/visit-mcp'
    const before = asked('/visit-mcp')
    assert.equal(await browser.run(`inst.open(${JSON.stringify(address)})`), true)
    await browser.until(`document.querySelector('#x .mcpi-hold')`)
    await browser.run(`new Promise((done) => setTimeout(done, 300))`)
    assert.equal(asked('/visit-mcp'), before, 'nothing was asked of it')
    const held = (await browser.run(`inst.servers()`)).find((server: { url: string }) => server.url === address)
    assert.deepEqual([held.state, held.open, held.tools], ['idle', true, []])
    /* Asked for again, it still waits. */
    await browser.run(`inst.open(${JSON.stringify(address)}); new Promise((done) => setTimeout(done, 300))`)
    assert.equal(asked('/visit-mcp'), before)
    /* The press is the person's. */
    await browser.run(`document.querySelector('#x .mcpi-hold .mcpi-btn').click(); true`)
    await browser.until(`inst.servers().some((server) => server.url === ${JSON.stringify(address)} && server.state === 'connected')`)
    /* One of the page's own list is opened at once: the page named it. */
    assert.equal(await browser.run(`inst.open('local')`), true)
    await browser.until(`inst.servers()[0].state === 'connected' && inst.servers()[0].open`)
  })

  await suite.test('open(): what is no key and no address of a server opens nothing', async () => {
    await mountWatched({ servers: two() })
    const refused = await browser.run(
      `[inst.open('nobody'), inst.open(''), inst.open(), inst.open(null), inst.open({ url: 'https://a.example/mcp' }), inst.open('javascript:alert(1)'), inst.open('file:///etc/hosts'), inst.open('ftp://a.example/mcp')]`,
    )
    assert.deepEqual(refused, Array(8).fill(false))
    await browser.run(`new Promise((done) => setTimeout(done, 200))`)
    assert.deepEqual(await browser.run(`[changes, brief(inst.servers())]`), [[], 'local:idle:0 rich:idle:0'])
  })

  await suite.test('after destroy() there is nothing to read, nothing opens and nothing more is told', async () => {
    await mountWatched({ servers: two() })
    await browser.run(`document.querySelector('.mcpi-server').click(); true`)
    await browser.until(`inst.servers()[0].state === 'connected'`)
    const told = await browser.run(`inst.destroy(); changes.length`)
    assert.deepEqual(await browser.run(`[inst.servers(), inst.open('rich'), inst.open(${JSON.stringify(mcp.base + '/visit-mcp')})]`), [[], false, false])
    await browser.run(`new Promise((done) => setTimeout(done, 300))`)
    assert.equal(await browser.run(`changes.length`), told)
    assert.equal(await browser.run(`document.querySelector('#x').childElementCount`), 0)
  })

  await suite.test('the script tag: the mounted inspector is window.MCPInspector, and the element is told', async () => {
    await open()
    assert.deepEqual(
      await browser.run(`[typeof MCPInspector.servers, typeof MCPInspector.open, typeof MCPInspector.destroy, Array.isArray(MCPInspector.servers())]`),
      ['function', 'function', 'function', true],
    )
    await browser.run(`window.told = 0; document.querySelector('#mcpi').addEventListener('mcpi:change', () => told++); true`)
    const address = mcp.base + '/visit-mcp'
    assert.equal(await browser.run(`MCPInspector.open(${JSON.stringify(address)})`), true)
    await browser.until(
      `told > 0 && MCPInspector.servers().some((server) => server.url === ${JSON.stringify(address)} && server.state === 'connected' && server.open)`,
    )
  })

  await suite.test('the <mcp-inspector> element: its inspector is the same, and the element itself is told', async () => {
    await browser.go(origin + '/lib.html')
    await browser.run(`localStorage.clear(); sessionStorage.clear(); true`)
    await browser.run(HELPERS)
    await browser.run(`MCPI.defineInspector(); window.el = document.createElement('mcp-inspector'); window.told = 0
      el.options = ${JSON.stringify({ registry: null, syncUrl: false, openFirst: false, lang: 'en' })}
      el.addEventListener('mcpi:change', (event) => { if (event.target === el) told++ })
      document.body.append(el); true`)
    await browser.until(`el.inspector`)
    assert.deepEqual(await browser.run(`el.inspector.servers()`), [])
    assert.equal(await browser.run(`el.inspector.open(${JSON.stringify(mcp.base + '/mcp')})`), true)
    await browser.until(`told > 0 && el.inspector.servers().length === 1 && el.inspector.servers()[0].state === 'connected'`)
  })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

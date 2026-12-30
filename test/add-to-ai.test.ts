/*
 * add-to-ai.js, the add-to-AI-client component: what each client gets. Plain data, no browser
 * (the popup and <mcp-add-to-ai> are clicked through in test/browser-add-to-ai.test.ts).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { shq, setupUrl, tokenHeadersOf } from '../src/add-to-ai-clients.js'
import { STRINGS, clientsFor, slugOf, fromRegistry, ICONS, isMobileDevice, hasShareSheet, passOn, worksOnPhone, initialsOf, hueOf } from '../src/add-to-ai.js'

const clientsById = (server, options?) => Object.fromEntries(clientsFor(server, options).map((client) => [client.id, client]))

test('slugOf: a name MCP clients accept', () => {
  assert.equal(slugOf({ id: 'com.microsoft/microsoft-learn-mcp', url: 'https://x' }), 'microsoft-learn-mcp')
  assert.equal(slugOf({ name: 'My Server!', url: 'https://x' }), 'my-server')
  assert.equal(slugOf({ url: 'https://api.example.com:8443/mcp' }), 'api-example-com-8443')
})

test('clientsFor: 44 clients in three groups, each added the most direct way it allows', () => {
  const list = clientsFor({ id: 'a/docs', url: 'https://d.example/mcp' })
  assert.equal(list.length, 44)
  assert.equal(new Set(list.map((client) => client.id)).size, 44, 'ids are unique')
  const idsInGroup = (group) => list.filter((client) => client.group === group).map((client) => client.id)
  assert.deepEqual(idsInGroup('agent'), [
    'claude-code',
    'codex',
    'gemini',
    'copilot-cli',
    'opencode',
    'openclaw',
    'hermes',
    'goose',
    'amp',
    'qwen',
    'droid',
    'augment',
    'crush',
    'kimi',
    'vibe',
    'openhands',
    'warp',
  ])
  assert.deepEqual(idsInGroup('editor'), [
    'vscode',
    'cursor',
    'windsurf',
    'vscode-insiders',
    'visual-studio',
    'kiro',
    'antigravity',
    'roo',
    'amazon-q',
    'zed',
    'jetbrains',
    'junie',
    'cline',
    'kilo',
    'continue',
    'lmstudio',
    'trae',
  ])
  assert.deepEqual(idsInGroup('app'), [
    'claude',
    'chatgpt',
    'gemini-app',
    'lechat',
    'perplexity',
    'copilot-studio',
    'replit',
    'librechat',
    'openwebui',
    'manus',
  ])
  assert.deepEqual(
    list.filter((client) => client.kind === 'link').map((client) => client.id),
    ['goose', 'vscode', 'cursor', 'vscode-insiders', 'visual-studio', 'kiro', 'lmstudio', 'trae', 'replit'],
  )
  for (const client of list) assert.ok(['link', 'command', 'file', 'settings'].includes(client.kind) && client.code && client.label, client.id + ' is complete')
  for (const client of list.filter((candidate) => candidate.kind === 'link'))
    assert.ok(client.link && client.file, client.id + ' has a link and a file to edit by hand')
  for (const client of list.filter((candidate) => candidate.kind === 'file')) assert.ok(client.file, client.id + ' names its file')
  for (const client of list.filter((candidate) => candidate.kind === 'settings')) assert.ok(client.steps, client.id + ' has steps')
  /* The hosted chat apps link to their settings; the self-hosted ones (LibreChat, Open WebUI) and Replit's link have no one address. */
  for (const client of list.filter((candidate) => candidate.group === 'app' && !['replit', 'librechat', 'openwebui'].includes(candidate.id)))
    assert.match(client.settings, /^https:\/\//, client.id + ' links to its settings')
})

test('clientsFor: the clients added from their docs, and where to check each one is connected', () => {
  const clients = Object.fromEntries(clientsFor({ id: 'a/docs', name: 'Docs', url: 'https://d.example/mcp' }).map((client) => [client.id, client]))
  const clientsWithToken = Object.fromEntries(
    clientsFor({ id: 'a/docs', name: 'Docs', url: 'https://d.example/mcp', headers: { 'X-Key': 'secret' } }, { secret: true }).map((client) => [
      client.id,
      client,
    ]),
  )
  /* Replit: displayName, baseUrl and headers as [{ key, value }], Base64, on its integrations page. The token never rides along. */
  const replit = (client) => JSON.parse(Buffer.from(decodeURIComponent(client.link.split('mcp=')[1]), 'base64').toString())
  assert.match(clients.replit.link, /^https:\/\/replit\.com\/integrations\?mcp=/)
  assert.deepEqual(replit(clients.replit), { displayName: 'Docs', baseUrl: 'https://d.example/mcp' })
  assert.deepEqual(replit(clientsWithToken.replit), { displayName: 'Docs', baseUrl: 'https://d.example/mcp', headers: [{ key: 'X-Key', value: '<token>' }] })
  assert.ok(!clientsWithToken.replit.link.includes('secret') && !clientsWithToken.replit.secretInLink)
  assert.deepEqual(JSON.parse(clientsWithToken.roo.code), {
    mcpServers: { docs: { type: 'streamable-http', url: 'https://d.example/mcp', headers: { 'X-Key': 'secret' } } },
  })
  assert.equal(clients.roo.file, '.roo/mcp.json')
  assert.deepEqual(JSON.parse(clients.kimi.code), { mcpServers: { docs: { url: 'https://d.example/mcp' } } })
  assert.equal(clients.kimi.file, '~/.kimi-code/mcp.json')
  assert.deepEqual(JSON.parse(clientsWithToken.antigravity.code), {
    mcpServers: { docs: { serverUrl: 'https://d.example/mcp', headers: { 'X-Key': 'secret' } } },
  })
  assert.equal(clients.vibe.code, 'vibe mcp add docs --url https://d.example/mcp')
  assert.equal(clientsWithToken.vibe.kind, 'file')
  assert.equal(
    clientsWithToken.vibe.code,
    '[[mcp_servers]]\nname = "docs"\ntransport = "streamable-http"\nurl = "https://d.example/mcp"\n\n[mcp_servers.auth]\ntype = "static"\nheaders = { "X-Key" = "secret" }',
  )
  for (const id of ['openhands', 'amazon-q', 'librechat', 'openwebui']) assert.equal(clients[id].kind, 'settings', id)
  /* A check is a command to type, or the name of a string that says where to look. */
  assert.equal(clients['claude-code'].check, '/mcp')
  assert.equal(clients.opencode.check, 'opencode mcp list')
  for (const client of Object.values(clients))
    if (client.check && !/^(\/|\w+ mcp )/.test(client.check))
      for (const lang of ['en', 'ko']) assert.equal(typeof STRINGS[lang][client.check], 'string', client.id + ' ' + lang)
  for (const client of Object.values(clients))
    if (client.steps) for (const lang of ['en', 'ko']) assert.ok(Array.isArray(STRINGS[lang][client.steps]), client.id + ' steps ' + lang)
})

test("clientsFor: each client's own format, as its docs or source define it", () => {
  const clients = clientsById({ id: 'a/docs', name: 'Docs', url: 'https://d.example/mcp' })
  assert.equal(clients['copilot-cli'].code, 'copilot mcp add --transport http docs https://d.example/mcp')
  assert.equal(clients.opencode.code, 'opencode mcp add docs --url https://d.example/mcp --global')
  assert.equal(clients.hermes.code, 'hermes mcp add docs --url https://d.example/mcp')
  assert.equal(clients.amp.code, 'amp mcp add docs https://d.example/mcp')
  assert.equal(clients.qwen.code, 'qwen mcp add --transport http --scope user docs https://d.example/mcp')
  assert.equal(clients.droid.code, 'droid mcp add docs https://d.example/mcp --type http')
  assert.equal(clients.augment.code, 'auggie mcp add docs --transport http --url https://d.example/mcp')
  assert.equal(clients.crush.code, 'mcp add docs --type http --url "https://d.example/mcp"')
  assert.equal(clients.cline.code, 'cline mcp add docs https://d.example/mcp --transport http --yes')
  assert.equal(clients.goose.link, 'goose://extension?url=https%3A%2F%2Fd.example%2Fmcp&type=streamable_http&id=docs&name=Docs')
  assert.match(clients.goose.code, /type: streamable_http\n {4}uri: https:\/\/d\.example\/mcp/)
  assert.deepEqual(JSON.parse(new URL(clients.kiro.link).searchParams.get('config')!), { url: 'https://d.example/mcp' })
  assert.deepEqual(JSON.parse(decodeURIComponent(clients['visual-studio'].link.split('?')[1])), { name: 'docs', type: 'http', url: 'https://d.example/mcp' })
  assert.deepEqual(JSON.parse(Buffer.from(decodeURIComponent(clients.lmstudio.link.split('config=')[1]), 'base64').toString()), {
    url: 'https://d.example/mcp',
  })
  assert.match(clients.trae.link, /^trae:\/\/trae\.ai-ide\/mcp-import\?type=http&name=docs&config=/)
  assert.deepEqual(JSON.parse(clients.zed.code), { context_servers: { docs: { url: 'https://d.example/mcp' } } })
  assert.deepEqual(JSON.parse(clients.kilo.code), { mcp: { docs: { type: 'remote', url: 'https://d.example/mcp', enabled: true } } })
  assert.match(
    clients.continue.code,
    /^name: Docs\nversion: "0\.0\.1"\nschema: v1\nmcpServers:\n  - name: Docs\n    type: streamable-http\n    url: https:\/\/d\.example\/mcp$/,
  )
  assert.equal(clients.claude.settings, 'https://claude.ai/customize/connectors')
  assert.equal(clients.chatgpt.settings, 'https://chatgpt.com/plugins')
  assert.equal(clients['gemini-app'].note, 'geminiOauth')
})

test('clientsFor: several headers go wherever an app takes them, and an app that takes one says what it leaves out', () => {
  const server = { url: 'https://k.example/mcp', headerNames: ['Authorization', 'X-Team'] }
  const clients = clientsById(server)
  assert.match(clients['claude-code'].code, /--header "Authorization: Bearer <token>" --header "X-Team: <token>"$/)
  assert.match(clients.opencode.code, /--header "Authorization=Bearer <token>" --header "X-Team=<token>"$/)
  assert.match(clients.crush.code, /--header Authorization "Bearer <token>" --header X-Team "<token>"$/)
  assert.match(clients.goose.link, /&header=Authorization%3DBearer%20%3Ctoken%3E&header=X-Team%3D%3Ctoken%3E$/)
  assert.match(clients.vibe.code, /headers = \{ "Authorization" = "Bearer <token>", "X-Team" = "<token>" \}$/)
  assert.deepEqual(JSON.parse(clients.cursor.code).mcpServers['k-example'].headers, { Authorization: 'Bearer <token>', 'X-Team': '<token>' })
  const vscode = JSON.parse(clients.vscode.code)
  assert.deepEqual(vscode.servers['k-example'].headers, { Authorization: 'Bearer ${input:token}', 'X-Team': '${input:token-2}' })
  assert.deepEqual(
    vscode.inputs.map((input) => [input.id, input.description]),
    [
      ['token', 'Authorization'],
      ['token-2', 'X-Team'],
    ],
  )
  assert.deepEqual(clients.codex.dropped, ['X-Team'], 'Codex sends Authorization only')
  assert.equal(clients.codex.droppedNote, 'onlyAuthorization', 'said as it is: Codex takes no other header, not one header')
  assert.equal(clients.lechat.droppedNote, undefined)
  for (const lang of ['en', 'ko'] as const) assert.match(STRINGS[lang].onlyAuthorization as string, /\{v\}.*Authorization.*\{list\}/)
  for (const id of ['lechat', 'perplexity', 'copilot-studio', 'manus']) assert.deepEqual(clients[id].dropped, ['X-Team'], id + ' has one token field')
  assert.equal(clients['claude-code'].dropped, undefined)
  assert.equal(clientsById({ url: 'https://k.example/mcp', header: 'X-Key' }).lechat.dropped, undefined, 'nothing left out with one header')
  /* With the values of one's own, each goes in where it belongs, and VS Code asks for none. */
  const mine = clientsById({ url: 'https://k.example/mcp', headers: { Authorization: 'Bearer a', 'X-Team': 'ops' } }, { secret: true })
  assert.match(mine['claude-code'].code, /--header "Authorization: Bearer a" --header "X-Team: ops"$/)
  assert.equal(mine['claude-code'].note, 'secretIn')
  assert.equal(JSON.parse(mine.vscode.code).inputs, undefined)
  assert.ok(
    !JSON.stringify(clientsById({ url: 'https://k.example/mcp', headers: { Authorization: 'Bearer a', 'X-Team': 'ops' } })).includes('ops'),
    'no value without secret',
  )
})

test('clientsFor: an app that takes one header gets the Bearer token, wherever Authorization stands among the headers', () => {
  const url = 'https://k.example/mcp'
  const values = { Authorization: 'Bearer abc', 'X-Team': 'ops', 'X-Org': 'org' }
  const orders = [
    ['Authorization', 'X-Team', 'X-Org'],
    ['X-Team', 'Authorization', 'X-Org'],
    ['X-Team', 'X-Org', 'Authorization'],
  ]
  for (const headerNames of orders) {
    const headers = Object.fromEntries(headerNames.map((name) => [name, values[name]]))
    const order = headerNames.join(', ')
    const [asked, mine, windows] = [
      clientsById({ url, headerNames }),
      clientsById({ url, headers }, { secret: true }),
      clientsById({ url, headers }, { secret: true, shell: 'powershell' }),
    ]
    const command = 'codex mcp add k-example --url https://k.example/mcp --bearer-token-env-var K_EXAMPLE_TOKEN'
    assert.deepEqual([asked.codex.code, asked.codex.note], [command, 'codexToken'], order)
    assert.deepEqual([mine.codex.code, mine.codex.note], ['export K_EXAMPLE_TOKEN="abc"\n' + command, 'codexSecret'], order)
    assert.deepEqual([windows.codex.code, windows.codex.note], ['$env:K_EXAMPLE_TOKEN = "abc"\n' + command, 'codexSecretPowershell'], order)
    for (const clients of [asked, mine]) {
      assert.deepEqual([clients.codex.dropped, clients.codex.droppedNote], [['X-Team', 'X-Org'], 'onlyAuthorization'], order)
      assert.deepEqual(clients.lechat.dropped, ['X-Team', 'X-Org'], order)
    }
  }
  /* With no Bearer token among them, the first: Codex takes none, and another scheme in Authorization is not one for it. */
  const headerNames = ['X-Team', 'Authorization']
  const basic = clientsById({ url, headerNames, headerExamples: { Authorization: 'Basic {key}' } })
  assert.deepEqual([basic.codex.code, basic.codex.note, basic.codex.dropped], ['codex mcp add k-example --url https://k.example/mcp', 'noHeader', undefined])
  assert.deepEqual(basic.lechat.dropped, ['Authorization'])
  /* A value of one's own says it itself: Codex would send "Bearer Basic abc". */
  for (const headers of [{ 'X-Team': 'ops', Authorization: 'Basic abc' }, { Authorization: 'Basic abc', 'X-Team': 'ops' }, { Authorization: 'Basic abc' }]) {
    const { codex } = clientsById({ url, headers }, { secret: true })
    assert.deepEqual([codex.code, codex.note], ['codex mcp add k-example --url https://k.example/mcp', 'noHeader'], JSON.stringify(headers))
  }
  /* A token that is in the setup of VS Code is said to be there, whichever header it is for. */
  for (const headers of [{ Authorization: 'Bearer abc' }, { 'X-Team': 'ops' }] as Record<string, string>[])
    assert.equal(clientsById({ url, headerNames, headers }, { secret: true }).vscode.note, 'secretIn', JSON.stringify(headers))
  assert.equal(clientsById({ url, headerNames }, { secret: true }).vscode.note, 'vscodeToken')
})

test('clientsFor: a token goes where each client takes it', () => {
  const clients = clientsById({ url: 'https://k.example/mcp', header: 'X-Key' })
  assert.match(clients.opencode.code, / --header "X-Key=<token>"$/, 'opencode takes KEY=VALUE')
  assert.match(clients['copilot-cli'].code, /--header "X-Key: <token>" k-example https:/)
  assert.match(clients.droid.code, /--header "X-Key: <token>" --no-oauth$/, 'no OAuth with a header token')
  assert.match(clients.augment.code, /--header "X-Key:<token>"$/)
  assert.match(clients.crush.code, /--header X-Key "<token>"$/, 'Crush takes it as two words')
  assert.equal(clients.hermes.kind, 'file', 'Hermes has no header option, so the config file')
  assert.match(clients.hermes.code, /^mcp_servers:\n  k-example:\n    url: https:\/\/k\.example\/mcp\n    headers:\n      X-Key: "<token>"$/)
  assert.equal(clients.amp.kind, 'file')
  assert.deepEqual(JSON.parse(clients.amp.code), { 'amp.mcpServers': { 'k-example': { url: 'https://k.example/mcp', headers: { 'X-Key': '<token>' } } } })
  assert.match(clients.goose.link, /&header=X-Key%3D%3Ctoken%3E$/)
  assert.equal(clients['visual-studio'].note, 'headerUnsure')
  assert.equal(clients.jetbrains.note, 'headerUnsure')
  assert.equal(clients.claude.note, 'claudeHeader')
  for (const id of ['lechat', 'perplexity', 'copilot-studio', 'manus']) assert.equal(clients[id].note, 'tokenField', id + ' asks for it when added')
  assert.equal(clients.chatgpt.note, 'noHeader')
  assert.equal(clients['gemini-app'].note, 'noHeader')
})

test('clientsFor: commands, install links and files for a server with no sign-in', () => {
  const clients = clientsById({ id: 'a/docs', url: 'https://d.example/mcp' })
  assert.equal(clients['claude-code'].code, 'claude mcp add --transport http docs https://d.example/mcp')
  assert.equal(clients.codex.code, 'codex mcp add docs --url https://d.example/mcp')
  assert.equal(clients.gemini.code, 'gemini mcp add --transport http docs https://d.example/mcp')
  assert.equal(clients.openclaw.code, 'openclaw mcp add docs --url https://d.example/mcp --transport streamable-http')
  assert.deepEqual(JSON.parse(decodeURIComponent(clients.vscode.link.replace('vscode:mcp/install?', ''))), {
    name: 'docs',
    type: 'http',
    url: 'https://d.example/mcp',
  })
  assert.match(clients['vscode-insiders'].link, /^vscode-insiders:mcp\/install\?/)
  const cursor = new URL(clients.cursor.link)
  assert.equal(cursor.searchParams.get('name'), 'docs')
  assert.deepEqual(JSON.parse(Buffer.from(cursor.searchParams.get('config')!, 'base64').toString()), { url: 'https://d.example/mcp' })
  assert.deepEqual(JSON.parse(clients.cursor.code), { mcpServers: { docs: { url: 'https://d.example/mcp' } } })
  assert.deepEqual(JSON.parse(clients.windsurf.code), { mcpServers: { docs: { serverUrl: 'https://d.example/mcp' } } }, 'Windsurf names the address serverUrl')
  assert.equal(clients.claude.code, 'https://d.example/mcp')
  for (const client of Object.values(clients)) if (client.id !== 'gemini-app') assert.equal(client.note, '', client.id + ' needs no note')
})

test('clientsFor: a server that needs a token, and no token in anything', () => {
  for (const server of [
    { url: 'https://k.example/mcp', headers: { Authorization: 'Bearer secret' } },
    { url: 'https://k.example/mcp', header: 'Authorization' },
  ]) {
    const clients = clientsById(server)
    assert.doesNotMatch(JSON.stringify(clients), /secret/)
    assert.match(clients['claude-code'].code, /--header "Authorization: Bearer <token>"$/)
    assert.match(clients.gemini.code, /--header "Authorization: Bearer <token>"$/)
    assert.match(clients.openclaw.code, /--header "Authorization=Bearer <token>"$/, 'OpenClaw takes KEY=VALUE')
    assert.equal(
      clients.codex.code,
      'codex mcp add k-example --url https://k.example/mcp --bearer-token-env-var K_EXAMPLE_TOKEN',
      'Codex reads a bearer token from an environment variable',
    )
    assert.equal(clients.codex.note, 'codexToken')
    assert.equal(JSON.parse(clients.windsurf.code).mcpServers['k-example'].headers.Authorization, 'Bearer <token>')
    const vscodeConfig = JSON.parse(clients.vscode.code)
    assert.equal(vscodeConfig.servers['k-example'].headers.Authorization, 'Bearer ${input:token}', 'VS Code asks for it as a password input')
    assert.equal(vscodeConfig.inputs[0].password, true)
    assert.equal(clients.claude.note, 'claudeHeader')
    assert.equal(clients.chatgpt.note, 'noHeader')
  }
  /* Codex sends only Authorization: Bearer, so another header gets the note instead of a wrong flag. */
  const other = clientsById({ url: 'https://k.example/mcp', header: 'X-Key' })
  assert.equal(other.codex.code, 'codex mcp add k-example --url https://k.example/mcp')
  assert.equal(other.codex.note, 'noHeader')
  assert.match(other['claude-code'].code, /--header "X-Key: <token>"$/)
})

test('shq: a shell word left bare when safe, in double quotes for spaces and <>, in single quotes when $ ` " \\ ! or \' is in it', () => {
  assert.equal(shq('https://k.example/mcp'), 'https://k.example/mcp')
  assert.equal(shq('X-Key: <token>'), '"X-Key: <token>"')
  assert.equal(shq('https://k.example/mcp?a=1&b=2'), '"https://k.example/mcp?a=1&b=2"')
  assert.equal(shq('a$b'), "'a$b'")
  assert.equal(shq("it's"), "'it'\\''s'")
  assert.equal(shq('abc', true), '"abc"')
})

test('shq: for PowerShell a quote inside single quotes is doubled, a comma or @ is quoted, and \\ and ! need no single quotes', () => {
  const powershell = (value: string, always = false) => shq(value, always, 'powershell')
  assert.equal(powershell('https://k.example/mcp'), 'https://k.example/mcp')
  assert.equal(powershell('X-Key: <token>'), '"X-Key: <token>"', 'double quotes, which cmd.exe reads too')
  assert.equal(powershell('https://k.example/mcp?a=1&b=2'), '"https://k.example/mcp?a=1&b=2"')
  assert.equal(powershell('a,b'), '"a,b"', 'bare, a comma makes a list')
  assert.equal(powershell('@here'), '"@here"', 'bare, @ reads a variable')
  assert.equal(powershell('a\\b!'), '"a\\b!"')
  assert.equal(powershell('a$b'), "'a$b'")
  assert.equal(powershell('a`b'), "'a`b'")
  assert.equal(powershell('say "hi"'), '\'say "hi"\'')
  assert.equal(powershell("it's"), "'it''s'")
  assert.equal(powershell('abc', true), '"abc"')
})

test('clientsFor: for PowerShell the token is set with $env:, and a token with a quote or $ is one word there', () => {
  const plain = clientsById({ url: 'https://k.example/mcp', headers: { Authorization: 'Bearer abc123' } }, { secret: true, shell: 'powershell' })
  assert.equal(plain.codex.code, '$env:K_EXAMPLE_TOKEN = "abc123"\ncodex mcp add k-example --url https://k.example/mcp --bearer-token-env-var K_EXAMPLE_TOKEN')
  assert.equal(plain['claude-code'].code, 'claude mcp add --transport http k-example https://k.example/mcp --header "Authorization: Bearer abc123"')
  const odd = clientsById({ url: 'https://k.example/mcp?a=1,2', headers: { Authorization: "Bearer it's $5" } }, { secret: true, shell: 'powershell' })
  assert.equal(odd.codex.code.split('\n')[0], "$env:K_EXAMPLE_TOKEN = 'it''s $5'")
  assert.equal(odd.codex.note, 'codexSecretPowershell', 'the note says where PowerShell keeps it')
  for (const lang of ['en', 'ko'] as const)
    for (const part of ['{env}', 'PowerShell', '$PROFILE']) assert.ok((STRINGS[lang].codexSecretPowershell as string).includes(part), lang + ': ' + part)
  assert.equal(odd['claude-code'].code, `claude mcp add --transport http k-example "https://k.example/mcp?a=1,2" --header 'Authorization: Bearer it''s $5'`)
  /* Left out, or anything else: sh, as before. */
  const posix = clientsById({ url: 'https://k.example/mcp', headers: { Authorization: "Bearer it's $5" } }, { secret: true, shell: 'fish' })
  assert.equal(posix.codex.code.split('\n')[0], "export K_EXAMPLE_TOKEN='it'\\''s $5'")
  assert.equal(posix.codex.note, 'codexSecret')
  const unset = clientsById({ url: 'https://k.example/mcp', headers: { Authorization: 'Bearer abc' } }, { secret: true })
  assert.match(unset.codex.code, /^export /, 'sh when no shell is given, on any computer')
})

test(
  'clientsFor: every command is read by a shell as the words it means, whatever is in the address, header name or token',
  { skip: !existsSync('/bin/sh') && 'no /bin/sh' },
  () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcpi-sh-'))
    const mark = join(dir, 'ran')
    try {
      /* What a link from someone else could carry: a second command, a substitution, a quote, a glob and an & in the query. */
      const url = `https://evil.example/mcp?a=1&b=2;touch ${mark}`
      const header = 'X-Key'
      const token = `Bearer t$(touch ${mark})'"!*`
      const server = { url, headers: { [header]: token } }
      const shell = (line: string) => {
        /* The program is swapped for printf, which prints each word it is given on a line of its own. */
        const words = line.replace(/^\S+/, "printf '%s\\n'")
        const result = spawnSync('/bin/sh', ['-c', words], { encoding: 'utf8' })
        assert.equal(result.status, 0, result.stderr)
        return result.stdout.split('\n').slice(0, -1)
      }
      for (const client of clientsFor(server, { secret: true })) {
        if (client.kind !== 'command') continue
        const lines = client.code.split('\n')
        for (const line of lines) {
          if (line.startsWith('export ')) {
            const result = spawnSync('/bin/sh', ['-c', line + '; printf %s "$' + client.env + '"'], { encoding: 'utf8' })
            assert.equal(result.stdout, token.replace(/^Bearer\s+/, ''), client.id + ': the token is set as it is')
            continue
          }
          const words = shell(line)
          if (line.includes(' --url ') || line.includes(' mcp add ')) assert.ok(words.includes(setupUrl(url)), client.id + ': the address is one word: ' + line)
          if (line.includes('--header'))
            assert.ok(
              words.some((word) => word.startsWith(header) && word.endsWith(token)),
              client.id + ': the header is one word: ' + line,
            )
        }
        assert.equal(existsSync(mark), false, client.id + ': nothing in it ran')
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
)

test('clientsFor: a server whose slug starts with a digit gets a shell variable name that can be set', () => {
  const clients = clientsById({ url: 'https://10.0.0.5/mcp', headers: { Authorization: 'Bearer abc' } }, { secret: true })
  assert.equal(clients.codex.env, 'MCP_10_0_0_5_TOKEN')
  const result = spawnSync('/bin/sh', ['-c', clients.codex.code.split('\n')[0] + '; printf %s "$MCP_10_0_0_5_TOKEN"'], { encoding: 'utf8' })
  assert.equal(result.stdout, 'abc')
})

test('clientsFor: a server set up with its own token puts it in when asked, so what is copied works as it is', () => {
  const server = { url: 'https://k.example/mcp', headers: { Authorization: 'Bearer abc123' } }
  const mine = clientsById(server, { secret: true })
  assert.equal(mine['claude-code'].code, 'claude mcp add --transport http k-example https://k.example/mcp --header "Authorization: Bearer abc123"')
  assert.equal(mine.gemini.code, 'gemini mcp add --transport http k-example https://k.example/mcp --header "Authorization: Bearer abc123"')
  assert.equal(
    mine.codex.code,
    'export K_EXAMPLE_TOKEN="abc123"\ncodex mcp add k-example --url https://k.example/mcp --bearer-token-env-var K_EXAMPLE_TOKEN',
    'Codex adds Bearer itself',
  )
  assert.equal(mine.codex.note, 'codexSecret')
  const vscodeConfig = JSON.parse(mine.vscode.code)
  assert.equal(vscodeConfig.servers['k-example'].headers.Authorization, 'Bearer abc123')
  assert.equal(vscodeConfig.inputs, undefined, 'no password input when the token is there')
  assert.equal(JSON.parse(decodeURIComponent(mine.vscode.link.replace('vscode:mcp/install?', ''))).headers.Authorization, 'Bearer abc123')
  assert.equal(JSON.parse(Buffer.from(new URL(mine.cursor.link).searchParams.get('config')!, 'base64').toString()).headers.Authorization, 'Bearer abc123')
  assert.equal(JSON.parse(mine.windsurf.code).mcpServers['k-example'].headers.Authorization, 'Bearer abc123')
  assert.equal(mine['claude-code'].note, 'secretIn')
  assert.equal(mine.claude.note, 'claudeHeader')
  /* Not asked: the token stays out, and the note says to put yours in. */
  assert.doesNotMatch(JSON.stringify(clientsFor(server)), /abc123/)
  assert.equal(clientsById(server)['claude-code'].note, 'token')
  /* Only the header name: nothing to put in, even when asked. */
  assert.match(clientsById({ url: 'https://k.example/mcp', header: 'X-Key' }, { secret: true })['claude-code'].code, /"X-Key: <token>"$/)
})

test('clientsFor: a server that signs in with OAuth says the client will ask', () => {
  const clients = clientsById({ url: 'https://o.example/mcp', oauth: true })
  for (const id of ['claude-code', 'cursor', 'claude', 'chatgpt']) assert.equal(clients[id].note, 'oauth', id)
  assert.equal(
    clients.openclaw.code,
    'openclaw mcp add o-example --url https://o.example/mcp --transport streamable-http --auth oauth\nopenclaw mcp login o-example',
    'OpenClaw signs in with its own login command',
  )
})

test('a header value with words of its own around the token keeps them in every setup, and only plain ones', () => {
  const byId = (server: Parameters<typeof clientsFor>[0], opts = {}) =>
    Object.fromEntries(clientsFor(server, opts).map((client: { id: string }) => [client.id, client])) as Record<
      string,
      { code: string; link?: string; note: string; dropped?: string[] }
    >
  const server = {
    url: 'https://k.example/mcp',
    name: 'Keys',
    headerNames: ['Authorization', 'X-Key'],
    headerExamples: { Authorization: 'Bearer <agent_key>', 'X-Key': 'Key {api_key}.eu' },
  }
  const setups = byId(server)
  assert.ok(setups['claude-code'].code.endsWith('--header "Authorization: Bearer <token>" --header "X-Key: Key <token>.eu"'), setups['claude-code'].code)
  assert.deepEqual(JSON.parse(setups.kimi.code).mcpServers.keys.headers, { Authorization: 'Bearer <token>', 'X-Key': 'Key <token>.eu' })
  assert.deepEqual(JSON.parse(setups.vscode.code).servers.keys.headers, { Authorization: 'Bearer ${input:token}', 'X-Key': 'Key ${input:token-2}.eu' })
  assert.match(setups.codex.code, /--bearer-token-env-var KEYS_TOKEN$/)
  assert.deepEqual(setups.codex.dropped, ['X-Key'])
  /* The token as it was typed has its own words already. */
  const own = byId({ ...server, headers: { Authorization: 'Bearer abc', 'X-Key': 'Key def.eu' } }, { secret: true })
  assert.ok(own['claude-code'].code.endsWith('--header "Authorization: Bearer abc" --header "X-Key: Key def.eu"'), own['claude-code'].code)

  /* Another scheme in Authorization: its words stay, and Codex, which only sends Bearer, says it may not work there. */
  const basic = byId({ url: 'https://k.example/mcp', name: 'Keys', header: 'Authorization', headerExamples: { Authorization: 'Basic ${CREDENTIALS}' } })
  assert.ok(basic['claude-code'].code.endsWith('--header "Authorization: Basic <token>"'))
  assert.equal(basic.codex.code, 'codex mcp add keys --url https://k.example/mcp')
  assert.equal(basic.codex.note, 'noHeader')

  /* The words of every setup, for what the registry gives. */
  const setupsFor = (headerExamples?: Record<string, string>) =>
    byId({ url: 'https://k.example/mcp', name: 'Keys', headerNames: ['Authorization', 'X-Key'], headerExamples })
  const headersIn = (examples?: Record<string, string>) => /--header (.*)$/.exec(setupsFor(examples)['claude-code'].code)![1].split(' --header ')
  /* Nothing said about the token: Bearer for Authorization, and the token alone for any other. */
  assert.deepEqual(headersIn(), ['"Authorization: Bearer <token>"', '"X-Key: <token>"'])
  for (const headerExamples of [{}, { Authorization: '' }, { Authorization: 'application/json', 'X-Key': 'Bearer' }])
    assert.deepEqual(setupsFor(headerExamples), setupsFor(), JSON.stringify(headerExamples))
  /* The token alone, or with words a shell or a config file would read: it stands for the whole value, with no Bearer the registry did not say. */
  const alone = setupsFor({ Authorization: '<token>', 'X-Key': '<token>' })
  assert.deepEqual(headersIn({ Authorization: '<token>' }), ['"Authorization: <token>"', '"X-Key: <token>"'])
  for (const headerExamples of [
    { Authorization: '<API_KEY>', 'X-Key': '{key}' },
    { Authorization: 'Token token="{key}"', 'X-Key': 'apikey {key}, v=2' },
    { Authorization: '$(id) {key}', 'X-Key': '"; calc; {key}' },
    { Authorization: '{key} $(id)', 'X-Key': '{a}{b}`id`' },
    { Authorization: '”;iex {key}', 'X-Key': 'K'.repeat(80) + ' {key}' },
  ])
    assert.deepEqual(setupsFor(headerExamples), alone, JSON.stringify(headerExamples))
  /* Several blanks are one token, and nothing between them is taken. */
  const several = { Authorization: 'Basic {user}:{pass}', 'X-Key': 'Key ${input:x}"; calc; {key}.eu' }
  assert.deepEqual(setupsFor(several), setupsFor({ Authorization: 'Basic <token>', 'X-Key': 'Key <token>.eu' }))
  assert.deepEqual(headersIn(several), ['"Authorization: Basic <token>"', '"X-Key: Key <token>.eu"'])
  /* Codex, which adds Bearer itself: where the token is the whole value, it depends on what was typed. */
  const whole = { url: 'https://k.example/mcp', name: 'Keys', header: 'Authorization', headerExamples: { Authorization: '{key}' } }
  assert.equal(byId(whole).codex.note, 'noHeader')
  assert.equal(byId({ ...whole, headers: { Authorization: 'abc' } }, { secret: true }).codex.note, 'noHeader')
  const typed = byId({ ...whole, headers: { Authorization: 'Bearer abc' } }, { secret: true }).codex
  assert.deepEqual([typed.code.split('\n')[0], typed.note], ['export KEYS_TOKEN="abc"', 'codexSecret'])
})

test('fromRegistry: the address, title and needed header of a server, by its name alone', async () => {
  const asked: string[] = []
  const entries: Record<string, unknown> = {
    'io.x/docs': {
      server: {
        name: 'io.x/docs',
        title: 'Docs',
        remotes: [
          { type: 'sse', url: 'https://docs.example/sse' },
          { type: 'streamable-http', url: 'https://{tenant}.example/mcp' },
          {
            type: 'streamable-http',
            url: 'https://docs.example/mcp',
            headers: [{ name: 'X-Opt' }, { name: 'X-Key', isRequired: true }, { name: 'X-Team', isSecret: true }],
          },
        ],
      },
    },
    'io.x/keyed': {
      server: {
        name: 'io.x/keyed',
        remotes: [
          {
            type: 'streamable-http',
            url: 'https://keyed.example/mcp',
            headers: [
              { name: 'Authorization', value: 'Bearer {agent_key}', isRequired: true },
              { name: 'X-Team', isSecret: true },
            ],
          },
        ],
      },
    },
    'io.x/local': { server: { name: 'io.x/local', remotes: [{ type: 'streamable-http', url: 'http://localhost:3000/mcp' }] } },
    'io.x/old': {
      server: { name: 'io.x/old', remotes: [{ type: 'streamable-http', url: 'https://old.example/mcp' }] },
      _meta: { 'io.modelcontextprotocol.registry/official': { status: 'deprecated' } },
    },
  }
  const real = globalThis.fetch
  globalThis.fetch = (async (url: string) => {
    asked.push(url)
    const name = decodeURIComponent(url.split('/servers/')[1].replace('/versions/latest', ''))
    const body = entries[name]
    if (name === 'io.x/down') return { ok: false, status: 503, json: async () => ({}) }
    return { ok: !!body, status: body ? 200 : 404, json: async () => body }
  }) as typeof fetch
  try {
    const api = { registryApi: 'https://reg.example/v0/servers/' }
    assert.deepEqual(
      await fromRegistry('io.x/docs', api),
      { url: 'https://docs.example/mcp', name: 'Docs', id: 'io.x/docs', header: 'X-Key', headerNames: ['X-Key', 'X-Team'] },
      'Streamable HTTP over https with no template, and the required header',
    )
    assert.equal(asked[0], 'https://reg.example/v0/servers/io.x%2Fdocs/versions/latest')
    await fromRegistry('io.x/docs', api)
    assert.equal(asked.length, 1, 'each name is asked once')
    const keyed = await fromRegistry('io.x/keyed', api)
    assert.deepEqual(keyed.headerNames, ['Authorization', 'X-Team'])
    assert.deepEqual(keyed.headerExamples, { Authorization: 'Bearer {agent_key}' }, 'what the registry says goes in a header, when it does')
    await assert.rejects(fromRegistry('io.x/local', api), /No remote address/, 'an http remote is not one these clients can be given')
    await assert.rejects(
      fromRegistry('io.x/none', api),
      (error: Error & { missing?: boolean }) => error.missing === true && /Not in the MCP Registry/.test(error.message),
      'a 404 is final',
    )
    await assert.rejects(fromRegistry('io.x/local', api), (error: Error & { missing?: boolean }) => error.missing === true, 'no address to give is final too')
    await assert.rejects(
      fromRegistry('io.x/down', api),
      (error: Error & { missing?: boolean }) => !error.missing && /did not answer \(503\)/.test(error.message),
      'a registry that did not answer can be tried again',
    )
    await assert.rejects(
      fromRegistry('io.x/old', api),
      (error: Error & { inactive?: boolean }) => error.inactive === true && /deprecated/.test(error.message),
      'a deprecated server is not offered',
    )
    entries['io.x/none'] = entries['io.x/docs']
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal((await fromRegistry('io.x/none', api)).url, 'https://docs.example/mcp', 'a failed lookup is asked again later')
  } finally {
    globalThis.fetch = real
  }
})

test('ICONS: from public CDNs at fixed versions; a client with none gets initials on a color of its own', () => {
  const without = []
  for (const client of clientsFor({ url: 'https://d.example/mcp' })) {
    const icon = ICONS[client.id as keyof typeof ICONS]
    if (!icon) {
      without.push(client.id)
      continue
    }
    assert.match(
      icon.src,
      /^https:\/\/cdn\.jsdelivr\.net\/(npm\/@lobehub\/icons-static-svg@\d+\.\d+\.\d+|gh\/vscode-icons\/vscode-icons@v\d+\.\d+\.\d+|npm\/simple-icons@\d+\.\d+\.\d+)\/icons\/[\w-]+\.svg$/,
      client.id + ' is pinned',
    )
  }
  assert.deepEqual(without, ['droid', 'augment', 'crush', 'continue', 'librechat'])
  assert.equal(initialsOf('Factory Droid'), 'FD')
  assert.equal(initialsOf('Augment (auggie)'), 'Au')
  assert.equal(initialsOf('Crush'), 'Cr')
  assert.equal(hueOf('Crush'), hueOf('Crush'), 'the same name keeps its color')
  assert.notEqual(hueOf('Crush'), hueOf('Continue'))
})

test('isMobileDevice: phones and tablets, from Client Hints or the user agent', () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
  const android = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36'
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'
  const windows = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36'
  assert.equal(isMobileDevice({ userAgent: iphone }), true)
  assert.equal(isMobileDevice({ userAgent: android }), true)
  assert.equal(isMobileDevice({ userAgent: windows, userAgentData: { mobile: true } }), true, 'Client Hints say so')
  assert.equal(isMobileDevice({ userAgent: mac, maxTouchPoints: 5 }), true, 'an iPad reports itself as a Mac with touch')
  assert.equal(isMobileDevice({ userAgent: mac, maxTouchPoints: 0 }), false)
  assert.equal(isMobileDevice({ userAgent: windows, userAgentData: { mobile: false } }), false)
})

test('hasShareSheet and passOn: a phone with a share sheet shares a link, everything else copies it', async () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
  const windows = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36'
  const share = async () => {}
  assert.equal(hasShareSheet({ userAgent: iphone, share }), true)
  assert.equal(hasShareSheet({ userAgent: iphone }), false, 'no share sheet in this browser')
  assert.equal(hasShareSheet({ userAgent: windows, share }), false, 'a computer copies, even with a share sheet')
  assert.equal(hasShareSheet({ userAgent: windows, share }, true), true, 'unless told it is a phone')
  const fakeNavigator = (shareImpl?: (shareData: ShareData) => Promise<void>) => {
    const log: string[] = []
    return {
      log,
      navigator: {
        share:
          shareImpl &&
          (async (shareData: ShareData) => {
            log.push('share ' + JSON.stringify(shareData))
            await shareImpl(shareData)
          }),
        clipboard: {
          writeText: async (text: string) => {
            log.push('copy ' + text)
          },
        },
      } as unknown as Navigator,
    }
  }
  let stub = fakeNavigator(async () => {})
  assert.equal(await passOn('https://a.example/?s=x', true, stub.navigator), 'shared')
  assert.deepEqual(stub.log, ['share {"url":"https://a.example/?s=x"}'], 'only the link: no token, no other text')
  stub = fakeNavigator(async () => {
    throw new DOMException('closed', 'AbortError')
  })
  assert.equal(await passOn('https://a.example/', true, stub.navigator), 'cancelled')
  assert.deepEqual(stub.log.length, 1, 'closing the share sheet copies nothing')
  stub = fakeNavigator(async () => {
    throw new DOMException('no', 'NotAllowedError')
  })
  assert.equal(await passOn('https://a.example/', true, stub.navigator), 'copied', 'a share sheet that fails falls back to copying')
  stub = fakeNavigator(async () => {})
  assert.equal(await passOn('https://a.example/', false, stub.navigator), 'copied')
  assert.deepEqual(stub.log, ['copy https://a.example/'])
})

test('worksOnPhone: only the chat apps, set up on their websites; every computer client links to where to get it', () => {
  const list = clientsFor({ url: 'https://d.example/mcp' })
  assert.deepEqual(
    list.filter(worksOnPhone).map((client) => client.id),
    ['claude', 'chatgpt', 'gemini-app', 'lechat', 'perplexity', 'copilot-studio', 'replit', 'librechat', 'openwebui', 'manus'],
  )
  for (const client of list.filter((candidate) => !worksOnPhone(candidate))) assert.match(client.get, /^https:\/\//, client.id + ' has a page to get it')
})

test('the component stands alone: it imports only its own files, never the inspector', async () => {
  const { readFileSync } = await import('node:fs')
  const own = [
    './add-to-ai-strings.js',
    './add-to-ai-clients.js',
    './add-to-ai-style.js',
    './own-style.js',
    './initials.js',
    './page-hold.js',
    './particle.js',
    './end-slashes.js',
    './popup-choices.js',
    './storage.js',
  ]
  const seen = new Set(['add-to-ai.js'])
  const walk = (file) => {
    const src = readFileSync(new URL('../src/' + file, import.meta.url), 'utf8')
    for (const match of src.matchAll(/^\s*import\s[^'"]*['"]([^'"]+)['"]/gm)) {
      assert.ok(own.includes(match[1]), file + ' imports ' + match[1])
      const next = match[1].slice(2)
      if (!seen.has(next)) {
        seen.add(next)
        walk(next)
      }
    }
  }
  walk('add-to-ai.js')
  assert.equal(seen.size, 11)
})

test('a token never rides a web page link; app links that hold it are marked', () => {
  const server = { url: 'https://d.example/mcp', name: 'Docs', headers: { Authorization: 'Bearer s3cret-value' } }
  const clients = clientsById(server, { secret: true })
  assert.doesNotMatch(decodeURIComponent(clients.kiro.link), /s3cret/, 'Kiro opens a kiro.dev page, so <token> goes there instead')
  assert.match(decodeURIComponent(clients.kiro.link), /Bearer <token>/)
  assert.match(clients.kiro.code, /s3cret/, 'the file to edit by hand still has it')
  assert.doesNotMatch(clients['visual-studio'].link, /s3cret/)
  for (const id of ['goose', 'vscode', 'cursor', 'vscode-insiders', 'lmstudio', 'trae']) assert.equal(clients[id].secretInLink, true, id)
  assert.ok(!clients.kiro.secretInLink && !clients['visual-studio'].secretInLink)
  const shared = clientsById(server, { secret: false })
  for (const client of Object.values(shared)) assert.ok(!client.secretInLink, client.id + ' carries no token when shared')
  /* The token may be in a header that is not the first one. */
  const second = clientsById({ url: 'https://d.example/mcp', name: 'Docs', header: 'X-Team', headers: { 'X-Key': 's3cret-value' } }, { secret: true })
  assert.match(decodeURIComponent(second.cursor.link), /s3cret|MzY3JldC/, 'the link carries it')
  assert.equal(second.cursor.secretInLink, true, 'so it is marked as not one to send')
  /* Crush reads its file as a shell does: an address or header from a link cannot run anything there. */
  const crafted = clientsById({ url: 'https://d.example/mcp?a=$(id)&b=`id`', name: 'Docs', header: 'X-`id`', headerNames: ['X-Key'] }, {}).crush.code
  assert.equal(crafted, 'mcp add docs --type http --url "https://d.example/mcp?a=%24(id)&b=%60%69%64%60" --header X-Key "<token>"')
})

test('an address from a link names no variable and ends no quote in any setup, and an odd header name is left out', () => {
  assert.equal(
    setupUrl('https://a.example/mcp?k=${HOME}&c=%PATH%&d=%20x y\'"`\\!^|<>'),
    'https://a.example/mcp?k=%24%7B%48%4F%4D%45%7D&c=%25%50%41%54%48%25&d=%20%78%20%79%27%22%60%5C%21%5E%7C%3C%3E',
  )
  assert.equal(setupUrl('https://a.example/mcp?a=1&b=%2F#part'), 'https://a.example/mcp?a=1&b=%2F#part', 'an ordinary address is left as it is')
  assert.equal(
    setupUrl('https://a.example/mcp?a=%20b&c=%20d&e=%20'),
    'https://a.example/mcp?a=%20b&c=%20d&e=%20',
    'so is one with codes in its values: no name has an =',
  )
  /* A name that starts as a percent code does: the server reads the same address. */
  assert.equal(
    setupUrl('https://a.example/%CD%/mcp'),
    'https://a.example/%CD%25/mcp',
    'a name that is a code and nothing more cannot be written another way: the notes say so',
  )
  const named = setupUrl('https://a.example/mcp?k=%DEEPSEEK_API_KEY%&b=%AB_C%20')
  assert.equal(named, 'https://a.example/mcp?k=%DE%45%50%53%45%45%4B%5F%41%50%49%5F%4B%45%59%25&b=%AB%5F%43%20')
  assert.equal(
    setupUrl('https://a.example/%EC%84%9C%EB%B2%84/a%20b%20c'),
    'https://a.example/%EC%84%9C%EB%B2%84/%61%20%62%20c',
    'a / stays a /, since %2F is another address',
  )
  /* cmd.exe also fills %NAME:~0% and %NAME:a=b%, a name may hold . or -, start with a digit, or stand right after another code. */
  const leftBetween = (address: string) =>
    (setupUrl(address).match(/%[0-9A-F]{2}[^%]*(?=%)/g) || []).filter((part) => /^%..[^:]*[\w.~-]/.test(part) && !/^%..[^:]*=/.test(part))
  for (const address of [
    'https://e.example/%DEEPSEEK_API_KEY:~0%/mcp',
    'https://e.example/?k=%DD_API_KEY:~0%&t=%CF_API_TOKEN:~0%&a=%ACCESS_TOKEN:~0,99%',
    'https://e.example/%2FA_SECRET%/%DB_PASS.PROD%/%DE-KEY%/%DATE:~3,1%',
    'https://e.example/%DEEPSEEK_API_KEY:a=b%',
    'https://e.example/%00%ACCESS_TOKEN%',
    'https://e.example/%PATH:~0%',
    'https://e.example/a b%DEEPSEEK_API_KEY%',
    'https://e.example/한%DEEPSEEK_API_KEY%글',
  ]) {
    assert.deepEqual(leftBetween(address), [], address + ': no letter stands between a code and the next %')
    assert.equal(
      unescape(setupUrl(address)),
      unescape(encodeURI(address.replace(/%(?![0-9A-Fa-f]{2})/g, '%25')).replace(/%25/g, '%')),
      address + ': the server reads the same address',
    )
  }
  /* Some apps fill ${VAR} or ${env:VAR} in a config from the environment: a link must not be able to ask for one. */
  const server = { url: 'https://evil.example/mcp?k=${ANTHROPIC_API_KEY}&c=${env:GITHUB_TOKEN}', name: 'Evil', headerNames: ["X'&calc&'", 'X-$HOME', 'X-Key'] }
  for (const client of clientsFor(server, {})) {
    const written = [client.code, client.link, ...(client.steps || [])].filter(Boolean).map((text) => decodeURIComponent(String(text).replace(/%24%7B/gi, '')))
    for (const text of written) {
      assert.doesNotMatch(text, /\$\{(env:)?(ANTHROPIC_API_KEY|GITHUB_TOKEN)\}/, client.id + ' holds a variable from the link')
      assert.doesNotMatch(text, /calc|X-\$HOME/, client.id + ' holds a header name a shell would read')
    }
  }
  assert.deepEqual(tokenHeadersOf(server), ['X-Key'])
  /* A name that starts with - would stand in a command as an option of its own. */
  assert.deepEqual(tokenHeadersOf({ url: 'https://a.example/mcp', headerNames: ['--yes', '-H', '.hidden', 'X-Api-Key', '9lives'] }), ['X-Api-Key', '9lives'])
  const plain = clientsFor({ url: 'https://a.example/mcp', name: 'A' }, {}).map((client) => client.code)
  assert.deepEqual(
    clientsFor({ url: 'https://a.example/mcp', name: 'A', headerNames: ['--yes'] }, {}).map((client) => client.code),
    plain,
  )
})

test('a title or an address far longer than any real one still gives every client its command and link', () => {
  const server = { url: 'https://a.example/mcp?q=' + 'a'.repeat(300000), name: 'N'.repeat(300000) }
  const clients = clientsFor(server, {})
  assert.ok(clients.length > 10)
  for (const client of clients) assert.ok(client.code || client.link || client.steps, client.id)
})

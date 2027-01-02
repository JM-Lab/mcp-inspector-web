/*
 * share.js: links into the page. Plain functions, no browser.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { openKept } from '../src/kept.js'
import { BADGE_ACCENT, badgeFile, badgeSvg, clientTarget, PICK, TRY } from '../src/badge.js'
import { badgeHtml, sharePrefs } from '../src/share-popup.js'
import { clientsFor } from '../src/add-to-ai-clients.js'
import {
  linkOf,
  readLink,
  isLinkTo,
  mergeQuery,
  OWN_KEYS,
  withoutKeys,
  pageLink,
  placeOf,
  RETURN_KEYS,
  registryEntry,
  handoffStore,
  badgeMarkdown,
  BADGE_BASE,
  PICK_CLIENT,
  toolQuery,
  linkValues,
  toolLinkValues,
  TOOL_LINK_MAX,
} from '../src/share.js'
import { storageOr } from '../src/storage.js'

const custom = (fields) => ({ custom: true, kind: 'recent', ...fields })

test('linkOf: pinned by key, registry by name, anything else by address, kept short', () => {
  assert.equal(linkOf({ custom: false, key: 'docs', url: 'https://d.example/mcp' }), '?s=docs')
  assert.equal(linkOf(custom({ id: 'io.github.x/y', url: 'https://y.example/mcp' })), '?r=io.github.x/y')
  assert.equal(linkOf(custom({ url: 'https://learn.microsoft.com/api/mcp' })), '?u=learn.microsoft.com/api/mcp', 'https:// is left out')
  assert.equal(linkOf(custom({ url: 'http://localhost:3000/mcp' })), '?u=http://localhost:3000/mcp', 'http:// stays')
  assert.equal(linkOf(custom({ url: 'https://a.example/mcp?k=1&j=2' })), '?u=a.example/mcp%3Fk%3D1%26j%3D2')
  assert.equal(linkOf(null), '')
})

test('linkOf: sign-in goes in as &oauth, and a header token only by its name', () => {
  assert.equal(linkOf(custom({ url: 'https://a.example/mcp', wantsAuth: true })), '?u=a.example/mcp&oauth')
  const withToken = linkOf(custom({ url: 'https://a.example/mcp', wantsAuth: true, headers: { 'X-Key': 'secret' } }))
  assert.equal(withToken, '?u=a.example/mcp&h=X-Key')
  assert.doesNotMatch(withToken, /secret/)
  /* A header the registry already names is not repeated in the link. */
  assert.equal(linkOf(custom({ id: 'a/b', url: 'https://a.example/mcp', hint: 'X-Key', headers: { 'X-Key': 's' } })), '?r=a/b')
})

test('links with several headers: each name once, never a value, and not those the registry names', () => {
  const twoHeaderLink = linkOf(custom({ url: 'https://a.example/mcp', headers: { 'X-Key': 'secret', 'X-Team': 'ops' } }))
  assert.equal(twoHeaderLink, '?u=a.example/mcp&h=X-Key&h=X-Team')
  assert.doesNotMatch(twoHeaderLink, /secret|ops/)
  assert.equal(
    linkOf(custom({ url: 'https://a.example/mcp', authHeaders: ['X-Key', 'X-Team'] })),
    '?u=a.example/mcp&h=X-Key&h=X-Team',
    'names kept with no values',
  )
  const registry = custom({ id: 'a/b', url: 'https://a.example/mcp', needs: [{ name: 'X-Key', required: true }], headers: { 'X-Key': 's', 'X-Extra': 'e' } })
  assert.equal(linkOf(registry), '?r=a/b&h=X-Extra', 'a header the registry names is left to the registry')
  const read = (query) => readLink(new URLSearchParams(query))
  assert.deepEqual(read('?u=a.example/mcp&h=X-Key&h=X-Team').headers, ['X-Key', 'X-Team'])
  assert.deepEqual(read('?u=a.example/mcp&h=X-Key&h=x-key&h=bad name').headers, ['X-Key', 'Authorization'], 'once each, and a bad name is Authorization')
  assert.equal(read('?u=a.example/mcp&h=X-Key&h=X-Team').header, 'X-Key', 'header is the first, for what reads one')
  assert.deepEqual(read(twoHeaderLink).headers, ['X-Key', 'X-Team'], 'what linkOf writes reads back')
})

test('links with an OAuth client made beforehand: its client ID and scope, whether it needs a secret, and never the secret', () => {
  const server = custom({
    url: 'https://g.example/mcp',
    wantsAuth: true,
    oauthClient: { id: 'given-1', scope: 'read write', secret: true },
    clientSecret: 's3cret',
  })
  const link = linkOf(server)
  assert.equal(link, '?u=g.example/mcp&oauth&cid=given-1&scope=read%20write&secret')
  assert.doesNotMatch(link, /s3cret/)
  const read = (query) => readLink(new URLSearchParams(query))
  assert.deepEqual(read(link).oauthClient, { id: 'given-1', scope: 'read write', secret: true })
  assert.equal(read(link).auth, 'oauth')
  assert.equal(read('?u=g.example/mcp&cid=given-1').auth, 'oauth', 'a client ID alone means OAuth')
  assert.equal(read('?u=g.example/mcp&cid=given-1&h=X-Key').oauthClient, null, 'a header token wins')
  assert.equal(linkOf(custom({ url: 'https://g.example/mcp', oauthClient: { id: 'given-1' }, headers: { 'X-Key': 'k' } })), '?u=g.example/mcp&h=X-Key')
})

test('readLink: reads back what linkOf writes, and drops what is not valid', () => {
  const read = (query) => readLink(new URLSearchParams(query))
  const back = (server) => read(linkOf(server))
  assert.equal(back(custom({ url: 'https://a.example/mcp?k=1&j=2' })).url, 'https://a.example/mcp?k=1&j=2')
  assert.deepEqual(read('?r=io.github.x/y&oauth'), {
    server: '',
    registry: 'io.github.x/y',
    url: '',
    auth: 'oauth',
    header: '',
    headers: [],
    oauthClient: null,
    to: '',
    add: false,
  })
  assert.deepEqual(read('?u=a.example/mcp&h=X-Key'), {
    server: '',
    registry: '',
    url: 'https://a.example/mcp',
    auth: 'header',
    header: 'X-Key',
    headers: ['X-Key'],
    oauthClient: null,
    to: '',
    add: false,
  })
  assert.equal(read('?u=localhost:3000/mcp').url, 'https://localhost:3000/mcp', 'host:port is not a scheme')
  assert.equal(read('?u=a.example/mcp&h=bad name').header, 'Authorization')
  assert.equal(read('?u=javascript:alert(1)').url, '')
  assert.equal(read('?u=ftp://a.example/mcp').url, '')
  assert.equal(read('?r=../../x').registry, '')
})

test('readLink: the long keys still work, since links with them are already out', () => {
  const read = (query) => readLink(new URLSearchParams(query))
  assert.deepEqual(read('?url=https://a.example/mcp&auth=header&header=X-Key'), {
    server: '',
    registry: '',
    url: 'https://a.example/mcp',
    auth: 'header',
    header: 'X-Key',
    headers: ['X-Key'],
    oauthClient: null,
    to: '',
    add: false,
  })
  assert.equal(read('?url=https://a.example/mcp&auth=header').header, 'Authorization', 'header defaults to Authorization')
  assert.equal(read('?registry=io.github.x/y&auth=oauth').auth, 'oauth')
  assert.equal(read('?server=docs').server, 'docs')
  assert.equal(read('?auth=token').auth, '')
})

test('readLink: &to= names the AI client to hand the server on to', () => {
  const read = (query) => readLink(new URLSearchParams(query))
  assert.equal(read('?u=a.example/mcp&to=vscode').to, 'vscode')
  assert.equal(read('?r=io.x/y&to=claude-code').to, 'claude-code')
  assert.equal(read('?u=a.example/mcp&to=../evil').to, '', 'only a client id')
  assert.equal(read('?u=a.example/mcp').to, '')
  assert.equal(
    mergeQuery('?lang=ko&u=a.example/mcp&to=vscode', '?u=a.example/mcp'),
    '?lang=ko&u=a.example/mcp',
    'to is dropped once read, so a reload does not hand on again',
  )
})

test('mergeQuery: replaces only the keys this page owns', () => {
  assert.equal(mergeQuery('?lang=ko&url=https://old&u=old', '?r=a/b'), '?lang=ko&r=a/b')
  assert.equal(mergeQuery('?lang=ko&r=a/b&oauth', '?u=c.example/mcp'), '?lang=ko&u=c.example/mcp')
  assert.equal(mergeQuery('?code=c&state=s&lang=ko', ''), '?lang=ko')
  assert.equal(mergeQuery('', ''), '')
})

test('registryEntry: one server by name', () => {
  assert.equal(
    registryEntry('https://registry.modelcontextprotocol.io/v0.1/servers', 'io.github.x/y'),
    'https://registry.modelcontextprotocol.io/v0.1/servers/io.github.x%2Fy/versions/latest',
  )
})

test('handoffStore: &to= waits for its own server, once, and survives an OAuth return only when restored', () => {
  const saved = new Map()
  const storage = { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value), removeItem: (key) => saved.delete(key) }
  const handoff = handoffStore(openKept({ prefix: 'p', local: storage, session: storage }).kept.handoff)
  handoff.keep('https://a.example/mcp', 'lmstudio')
  assert.equal(handoff.take('https://b.example/mcp'), null, 'another server does not take it')
  assert.equal(handoff.take('https://a.example/mcp'), 'lmstudio')
  assert.equal(handoff.take('https://a.example/mcp'), null, 'only once')
  assert.equal(saved.size, 0)

  handoffStore(openKept({ prefix: 'p', local: storage, session: storage }).kept.handoff).keep('https://a.example/mcp', 'cursor')
  const later = handoffStore(openKept({ prefix: 'p', local: storage, session: storage }).kept.handoff)
  assert.equal(later.take('https://a.example/mcp'), null, 'a new page load starts clean')
  later.restore()
  assert.equal(later.take('https://a.example/mcp'), 'cursor', 'back from OAuth, it is read again')

  saved.set('p:handoff', JSON.stringify({ url: 'https://a.example/mcp', to: 'vscode' }))
  const fromOlder = handoffStore(openKept({ prefix: 'p', local: storage, session: storage }).kept.handoff)
  fromOlder.restore()
  assert.equal(fromOlder.take('https://a.example/mcp'), 'vscode', 'a sign-in started under 0.1.1, kept as { url, to }, still hands on')
  for (const spoiled of ['5', '"text"', 'true', '[]', '{']) {
    saved.set('p:handoff', spoiled)
    const fromSpoiled = handoffStore(openKept({ prefix: 'p', local: storage, session: storage }).kept.handoff)
    assert.doesNotThrow(() => fromSpoiled.restore(), spoiled)
    assert.equal(fromSpoiled.take('https://a.example/mcp'), null, spoiled)
  }

  const brokenStorage = {
    getItem: () => {
      throw new Error('blocked')
    },
    setItem: () => {
      throw new Error('blocked')
    },
    removeItem: () => {},
  }
  const blocked = handoffStore(openKept({ prefix: 'p', local: brokenStorage, session: brokenStorage }).kept.handoff)
  blocked.keep('https://a.example/mcp', 'vscode')
  blocked.restore()
  assert.equal(blocked.take('https://a.example/mcp'), null, 'blocked storage is not an error')
})

test('tool links: a tool and the texts of its inputs, written and read back as they were typed', () => {
  const values = { city: 'Seoul', note: 'two words & a=b #1\n서울', 'a b': '+', empty: '' }
  const query = '?s=weather' + toolQuery('get forecast', values)
  assert.match(query, /^\?s=weather&tool=get%20forecast&a\.city=Seoul&a\.note=two%20words/)
  const read = readLink(new URLSearchParams(query))
  assert.equal(read.tool, 'get forecast')
  assert.deepEqual(read.values, values)
  assert.equal(toolQuery('ping', {}), '&tool=ping')
  assert.deepEqual(readLink(new URLSearchParams('?s=weather&tool=ping')).values, {})
})

test('tool links: nothing of a tool is read from a link that names none, or one too long to be a name', () => {
  for (const query of ['?s=k', '?s=k&a.city=Seoul', '?s=k&tool=&a.city=Seoul', '?s=k&tool=' + 'x'.repeat(129)]) {
    const read = readLink(new URLSearchParams(query))
    assert.equal('tool' in read, false, query)
    assert.equal('values' in read, false, query)
  }
  /* No name, or a name that would reach the object's own machinery, is no input. */
  assert.deepEqual(readLink(new URLSearchParams('?s=k&tool=t&a.=nameless&a.__proto__=x&other=1')).values, {})
})

test('linkValues: secrets are left out, by name, inside JSON, by what the connection saw, and in an address', () => {
  const scrub = (text: string) => text.replaceAll('tok-123456', '[REDACTED]')
  const typed = {
    password: 'p',
    apiKey: 'k',
    Authorization: 'Bearer x',
    options: '{"client_secret":"s","page":1}',
    memo: 'send tok-123456 along',
    hook: 'https://h.example/x?api_key=abc',
    code: 'print(1)',
    key: 'user-7',
    filter: '{"page":1}',
    site: 'https://h.example/docs?page=2',
  }
  const { carried, leftOut } = linkValues(typed, scrub)
  assert.deepEqual(leftOut, ['password', 'apiKey', 'Authorization', 'options', 'memo', 'hook'])
  assert.deepEqual(Object.keys(carried), ['code', 'key', 'filter', 'site'], 'what only might be a secret is a value like any other')
  assert.deepEqual(readLink(new URLSearchParams('?s=k&tool=login&a.password=p&a.user=ada')).values, { user: 'ada' }, 'nor read from a link')
})

test('placeOf: where a link opens, with no query, which may be long or hold an address of its own', () => {
  for (const [link, place] of [
    ['https://my.example/miw?r=io.test/local', 'my.example/miw'],
    ['https://my.example/miw?lang=ko&u=https://a.example/mcp#top', 'my.example/miw'],
    ['https://my.example/miw#top', 'my.example/miw'],
    ['https://my.example/miw/?s=k', 'my.example/miw'],
    ['http://localhost:8787/?s=k', 'localhost:8787'],
  ])
    assert.equal(placeOf(link), place, link)
})

test('tool links: mergeQuery takes the tool keys off with the rest, and a page keeps its own', () => {
  assert.equal(mergeQuery('?lang=ko&u=a.example/mcp&tool=echo&a.text=hi&a.n=1', '?u=a.example/mcp'), '?lang=ko&u=a.example/mcp')
  assert.equal(pageLink('https://h.example/i?lang=ko&tool=old&a.x=1', '?s=k&tool=new&a.y=2'), 'https://h.example/i?lang=ko&s=k&tool=new&a.y=2')
})

test('the tool links shown in the README fit the limit a link made here has, and read back', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
  const links = readme.match(/https:\/\/[^\s`)"<>]*[?&]tool=[^\s`)"<>]*/g) || []
  assert.ok(links.length > 0)
  for (const link of links) {
    assert.ok(link.length <= TOOL_LINK_MAX, link)
    const read = readLink(new URL(link).searchParams)
    assert.ok(read.tool && Object.keys(read.values).length > 0, link)
  }
})

test('handoffStore: what waits can be looked at without being taken', () => {
  const saved = new Map()
  const storage = { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value), removeItem: (key) => saved.delete(key) }
  const calls = handoffStore(openKept({ prefix: 'p', local: storage, session: storage }).kept.handoff)
  calls.keep('https://a.example/mcp', { name: 'echo', values: { text: 'hi' } })
  assert.equal(calls.peek('https://b.example/mcp'), null)
  assert.deepEqual(calls.peek('https://a.example/mcp'), { name: 'echo', values: { text: 'hi' } })
  assert.deepEqual(calls.take('https://a.example/mcp'), { name: 'echo', values: { text: 'hi' } })
  assert.equal(calls.peek('https://a.example/mcp'), null)
})

test('withoutKeys: takes off only the keys named, the rest kept as they were', () => {
  assert.equal(withoutKeys('?lang=ko&code=c&state=s&u=a.example/mcp', RETURN_KEYS), '?lang=ko&u=a.example/mcp')
  assert.equal(withoutKeys('?code=c&state=s&iss=x', RETURN_KEYS), '')
  assert.equal(withoutKeys('', RETURN_KEYS), '')
  assert.equal(withoutKeys('?session_state=abc&iss=x&lang=ko', RETURN_KEYS), '?lang=ko', 'what Keycloak adds to the return goes too')
})

test("pageLink: a page address with its own query keeps it, and this page's keys replace only their own", () => {
  assert.equal(pageLink('https://h.example/inspector', '?s=local'), 'https://h.example/inspector?s=local')
  assert.equal(pageLink('https://h.example/inspector?lang=ko', '?s=local'), 'https://h.example/inspector?lang=ko&s=local')
  assert.equal(pageLink('https://h.example/inspector?lang=ko&u=old.example/mcp#top', '?r=a/b'), 'https://h.example/inspector?lang=ko&r=a/b#top')
  assert.equal(pageLink('https://h.example/inspector#top', '?s=k'), 'https://h.example/inspector?s=k#top')
})

test('badgeMarkdown: the badge image, opening the link', () => {
  assert.equal(
    badgeMarkdown('https://a.example/miw?r=io.github.x/y', 'https://cdn.example/try.svg', 'Try Y with MCP Inspector Web'),
    '[![Try Y with MCP Inspector Web](https://cdn.example/try.svg)](https://a.example/miw?r=io.github.x/y)',
  )
})

test('badgeMarkdown: brackets in the name, and parentheses or spaces in an address, do not end the Markdown early', () => {
  assert.equal(
    badgeMarkdown('https://a.example/miw?u=b.example/mcp(1) x', 'https://cdn.example/my badge.svg', 'Try [beta] with MCP Inspector Web'),
    '[![Try \\[beta\\] with MCP Inspector Web](https://cdn.example/my%20badge.svg)](https://a.example/miw?u=b.example/mcp%281%29%20x)',
  )
})

test('badgeMarkdown: a name chosen by someone else stays inside the badge: line breaks, backticks, tags and length', () => {
  const markdown = badgeMarkdown(
    'https://a.example/miw?r=x/y',
    'https://cdn.example/try.svg',
    'Try a`b\n\n# Title <img src=x> *bold* _it_ ![pic] with ' + 'long '.repeat(60),
  )
  assert.ok(!markdown.includes('\n'), 'one line')
  assert.ok(markdown.includes('a\\`b # Title \\<img src=x\\> \\*bold\\* \\_it\\_ \\!\\[pic\\]'))
  assert.ok(markdown.length < 400, 'the words are cut')
  assert.ok(markdown.endsWith('](https://cdn.example/try.svg)](https://a.example/miw?r=x/y)'))
})

test('BADGE_BASE holds the badges the package ships, on the major version published', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const match = /^https:\/\/cdn\.jsdelivr\.net\/npm\/mcp-inspector-web@(\d+)\/(badges\/)$/.exec(BADGE_BASE)
  assert.ok(match, 'served by jsDelivr from the npm package')
  assert.equal(match[1], pkg.version.split('.')[0])
  assert.ok(pkg.files.includes('badges'), 'badges/ goes into the package')
  const svg = readFileSync(new URL('../' + match[2] + 'try.svg', import.meta.url), 'utf8')
  assert.match(svg, /<title>Try this MCP server with MCP Inspector Web<\/title>/, 'named for screen readers')
  const connect = readFileSync(new URL('../' + match[2] + 'connect.svg', import.meta.url), 'utf8')
  assert.match(connect, /<title>Add to your AI app with MCP Inspector Web<\/title>/)
  for (const badge of [svg, connect]) assert.doesNotMatch(badge, /aljal\.kr|jmlabdev\.com/, 'no demo address on a badge that any host copies')
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8')
  const accent = /--mcpi-accent: var\(--accent, (#[0-9a-f]{6})\)/.exec(css)
  assert.ok(accent && svg.includes(`fill="${accent[1]}"`), 'the badge is in the accent color of the inspector')
  assert.ok(readFileSync(new URL('../docs/logo.svg', import.meta.url), 'utf8').includes(`fill="${accent[1]}"`), 'and so is the logo')
})

test('the logo and the badges in the project are what scripts/brand.js draws (run npm run brand after changing the color or the drawing)', async () => {
  const { brandFiles, accentColor, iconHref } = await import('../scripts/brand.js')
  const files = brandFiles()
  const pages = ['demo/add-to-ai.html', 'demo/index.html']
  const clients = clientsFor({ url: 'https://x.example/mcp', name: 'X' }).map((client) => 'to/' + client.id)
  const badges = ['try', 'connect', ...clients].flatMap((name) => [`badges/${name}.svg`, `badges/${name}-small.svg`])
  assert.deepEqual(Object.keys(files).sort(), [...badges, ...pages, 'docs/logo-small.svg', 'docs/logo-title.svg', 'docs/logo.svg'].sort())
  for (const [path, drawn] of Object.entries(files)) {
    assert.equal(readFileSync(new URL('../' + path, import.meta.url), 'utf8'), drawn, path)
    if (path.endsWith('.svg')) assert.ok(drawn.includes(`fill="${accentColor()}"`), path + ' is in the accent color')
  }
  /* Each page's icon is the small logo itself, readable back from its link. */
  for (const path of pages) {
    const href = /rel="icon"\s+type="image\/svg\+xml"\s+href="([^"]*)"/.exec(files[path])[1]
    assert.equal(href, iconHref(files['docs/logo-small.svg']), path)
    assert.equal(decodeURIComponent(href.slice('data:image/svg+xml,'.length)), files['docs/logo-small.svg'].trim().replaceAll('"', "'"), path)
  }
  /* The badge carries the flask of the inspector link, drawn from the same file the README shows. */
  const flask = readFileSync(new URL('../docs/icon-inspector-link.svg', import.meta.url), 'utf8')
  assert.ok(files['badges/try.svg'].includes(/<path d="M10 3v6[^"]*"\/>/.exec(flask)[0]))
  /* And the connect badge the plug of the connect link. */
  const plug = readFileSync(new URL('../docs/icon-connect-link.svg', import.meta.url), 'utf8')
  assert.ok(files['badges/connect.svg'].includes(/<path d="M6 7h12[^"]*"\/>/.exec(plug)[0]))
})

test('the README title has the logo level with its capitals: the logo itself, 48px wide, with 6px of nothing under it', () => {
  const read = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
  const title = read('docs/logo-title.svg')
  const [, width, height] = /viewBox="0 0 (\d+) (\d+)"/.exec(title)!.map(Number)
  assert.equal(title.replace(`0 0 ${width} ${height}`, '0 0 120 120'), read('docs/logo.svg'), 'the same drawing')
  const shown = /^# <img src="docs\/logo-title\.svg" alt="" width="(\d+)" height="(\d+)" align="absmiddle"> MCP Inspector Web$/m.exec(read('README.md'))
  assert.ok(shown, 'the title shows it, placed by its middle')
  assert.equal(Number(shown[1]), 48)
  assert.equal(Number(shown[2]), (48 * height) / width, 'in its own shape')
  assert.equal((Number(shown[2]) - 48) / 2, 3, 'lifted by 3px')
})

test('badges: the two sizes, the name of each client, and wide enough for the longest one', () => {
  assert.equal(BADGE_ACCENT, /--mcpi-accent: var\(--accent, (#[0-9a-f]{6})\)/.exec(readFileSync(new URL('../src/style.css', import.meta.url), 'utf8'))[1])
  const size = (svg: string) => {
    const [, width, height] = /width="(\d+)" height="(\d+)"/.exec(svg)
    return [Number(width), Number(height)]
  }
  assert.deepEqual(size(badgeSvg(TRY, 'large')), [340, 52])
  assert.deepEqual(size(badgeSvg(PICK, 'large')), [340, 52])
  assert.equal(size(badgeSvg(TRY, 'small'))[1], 28)
  assert.doesNotMatch(badgeSvg(TRY, 'small'), /nothing to install/, 'one line only')
  /* Both end in an arrow, the small one's drawn smaller. */
  assert.match(badgeSvg(TRY, 'large'), /<path d="M298 26h16"\/><path d="M308 20l6 6-6 6"\/><\/g><\/svg>/)
  assert.match(badgeSvg(TRY, 'small'), /<path d="M\d+ 14h10"\/><path d="M\d+ 10l4 4-4 4"\/><\/g><\/svg>/)
  assert.equal(badgeFile(TRY, 'large'), 'try.svg')
  assert.equal(badgeFile(PICK, 'small'), 'connect-small.svg')
  for (const client of clientsFor({ url: 'https://x.example/mcp', name: 'X' })) {
    const target = clientTarget(client)
    assert.equal(badgeFile(target, 'small'), `to/${client.id}-small.svg`)
    assert.match(client.label, /^[\w ().-]+$/, 'nothing to escape in an SVG')
    const large = badgeSvg(target, 'large')
    assert.ok(large.includes(`<title>Add to ${client.label} with MCP Inspector Web</title>`) && large.includes(`>Add to ${client.label}</text>`), client.label)
    /* Only a client with an install link is added in one click. */
    assert.equal(large.includes('in one click'), client.kind === 'link', client.label)
    assert.equal(large.includes('ready to copy'), client.kind !== 'link', client.label)
    assert.ok(size(large)[0] >= 340 && size(large)[1] === 52)
  }
  const widthFor = (label: string) => size(badgeSvg(clientTarget({ id: 'x', label, kind: 'file' }), 'large'))[0]
  assert.ok(widthFor('JetBrains AI Assistant') > 340)
  assert.equal(widthFor('Cursor'), 340)
})

test('sharePrefs: the size and code picked are kept each on its own, anything else reads as the first, and a storage that refuses is fine', () => {
  const kept = new Map<string, string>()
  const prefs = sharePrefs(
    openKept({
      prefix: 'p',
      local: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: () => {} },
    }).kept,
  )
  assert.deepEqual([prefs.get('size'), prefs.get('code')], ['large', 'markdown'])
  prefs.set('size', 'small')
  prefs.set('code', 'html')
  assert.deepEqual([prefs.get('size'), prefs.get('code')], ['small', 'html'])
  assert.deepEqual([...kept.keys()], ['p:badge-size', 'p:badge-code'])
  kept.set('p:badge-size', 'huge')
  assert.deepEqual([prefs.get('size'), prefs.get('code')], ['large', 'html'])
  const refusing = sharePrefs(
    openKept({
      prefix: 'p',
      local: {
        getItem: () => null,
        setItem: () => {
          throw new Error('full')
        },
        removeItem: () => {},
      },
    }).kept,
  )
  refusing.set('size', 'small')
  assert.equal(refusing.get('size'), 'large')
})

test('badgeHtml: the badge as a link around its picture with its size, and a name chosen by someone else stays inside it', () => {
  assert.equal(
    badgeHtml('https://a.example/miw?r=x/y&to=ai', 'https://cdn.example/connect.svg', 'Add Y', { width: '340', height: '52' }),
    '<a href="https://a.example/miw?r=x/y&amp;to=ai"><img src="https://cdn.example/connect.svg" alt="Add Y" width="340" height="52"></a>',
  )
  assert.equal(
    badgeHtml('https://a.example/', 'https://a.example/my badges/try.svg', 'Try Y', null),
    '<a href="https://a.example/"><img src="https://a.example/my%20badges/try.svg" alt="Try Y"></a>',
    'no size for a badge of the site itself, which may be any',
  )
  const tricky = badgeHtml('https://a.example/?u="><script>', 'https://cdn.example/a.svg', 'A "B"\n\n<img src=x onerror=alert(1)> & more', {
    width: '1',
    height: '1',
  })
  assert.ok(tricky.includes('href="https://a.example/?u=&quot;&gt;&lt;script&gt;"'))
  assert.ok(tricky.includes('alt="A &quot;B&quot; &lt;img src=x onerror=alert(1)&gt; &amp; more"'))
  assert.equal((tricky.match(/</g) || []).length, 3, 'only its own three tags: ' + tricky)
})

test('docs/brand.md gives the colors the stylesheet has, in light and in dark', () => {
  const brand = readFileSync(new URL('../docs/brand.md', import.meta.url), 'utf8')
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8')
  for (const [variable, host] of [
    ['--mcpi-accent', '--accent'],
    ['--mcpi-warn', '--warn'],
    ['--mcpi-accent2', '--accent2'],
    ['--mcpi-mute', '--mute'],
  ]) {
    const values = [...css.matchAll(new RegExp(`${variable}: var\\(${host}, (#[0-9a-f]{6})\\)`, 'g'))].map((match) => match[1])
    assert.equal(values.length, 2, variable + ' is set for light and for dark')
    assert.ok(brand.includes('| `' + values[0] + '` | `' + values[1] + '` |'), `${variable}: ${values.join(' and ')} are in docs/brand.md`)
  }
})

test('readLink: &add says the link only adds, however it is written, and the page takes the key off its address with its other keys', () => {
  const read = (query) => readLink(new URLSearchParams(query))
  for (const query of ['?u=a.example/mcp&to=cursor&add', '?r=io.x/y&to=ai&add=', '?s=docs&add=0', '?u=a.example/mcp&add=false&to=ai', '?add&u=a.example/mcp'])
    assert.equal(read(query).add, true, query)
  for (const query of [
    '?u=a.example/mcp&to=cursor',
    '?u=a.example/mcp&to=add',
    '?u=a.example/mcp&a.add=1&tool=add',
    '?u=a.example/mcp%26add',
    '?r=io.x/y&ADD',
    '',
  ])
    assert.equal(read(query).add, false, query)
  /* The other keys are read as they are without it: they wait for the person's press. */
  const { add, ...rest } = read('?u=a.example/mcp&h=X-Key&to=cursor&tool=echo&a.text=hi&add')
  const { add: without, ...plain } = read('?u=a.example/mcp&h=X-Key&to=cursor&tool=echo&a.text=hi')
  assert.deepEqual([add, without, rest], [true, false, plain])
  assert.equal(read('?u=a.example/mcp&to=../evil&add').to, '', 'a client that is none is still none')
  assert.ok(OWN_KEYS.includes('add'))
  assert.equal(mergeQuery('?lang=ko&u=a.example/mcp&to=vscode&add', '?u=b.example/mcp'), '?lang=ko&u=b.example/mcp')
  assert.equal(mergeQuery('?u=a.example/mcp&to=vscode&add&ref=x', ''), '?ref=x')
})

test('&to=ai: a link can leave the AI client to the visitor, and no client has that id', async () => {
  assert.equal(PICK_CLIENT, 'ai')
  assert.equal(readLink(new URLSearchParams('?r=io.github.x/y&to=ai')).to, 'ai')
  const { clientsFor } = await import('../src/add-to-ai.js')
  assert.ok(!clientsFor({ url: 'https://x.example/mcp' }).some((client) => client.id === PICK_CLIENT))
})

test('toolLinkValues: what is marked Secret is left out whatever its name, and a credential also when it is not marked', () => {
  const typed = { city: 'Seoul', pin: '4938', password: 'p', token: 't' }
  assert.deepEqual(toolLinkValues(typed, ['pin', 'token'], undefined), { carried: { city: 'Seoul' }, leftOut: ['password', 'token'], marked: ['pin'] })
  assert.deepEqual(
    toolLinkValues(typed, [], (text: string) => text.replace('Seoul', '[REDACTED]')),
    { carried: { pin: '4938' }, leftOut: ['city', 'password', 'token'], marked: [] },
  )
  assert.deepEqual(toolLinkValues({}, [], undefined), { carried: {}, leftOut: [], marked: [] })
})

test('linkValues: a secret by a short name, by a known token shape, or inside an address anywhere in the text is left out', () => {
  const typed = {
    pat: 'abc',
    pwd: 'x',
    'api key': 'y',
    query: 'ghp_abcdefgh12345678',
    database: 'postgres://user:pw@db.example/main',
    socket: 'wss://h.example/?token=abc123',
    memo: 'see https://h.example/?token=abc123 for it',
    city: 'Seoul',
    page: 'https://example.com/a?page=2',
    note: 'ask-me later, at docs://guide',
    key: 'row-7',
  }
  const { carried, leftOut } = linkValues(typed)
  assert.deepEqual(leftOut, ['pat', 'pwd', 'api key', 'query', 'database', 'socket', 'memo'])
  assert.deepEqual(Object.keys(carried), ['city', 'page', 'note', 'key'], 'ordinary values, a plain address and a key of a row still travel')
})

test('handoffStore: dropped, it waits for nothing, in this page and after a reload', () => {
  const session = storageOr(() => null)
  const open = () => handoffStore(openKept({ prefix: 'p', local: session, session }).kept.handoff)
  const handoff = open()
  handoff.keep('https://a.example/mcp', 'cursor')
  handoff.drop()
  const later = open()
  later.restore()
  assert.deepEqual([handoff.peek('https://a.example/mcp'), later.peek('https://a.example/mcp'), session.length], [null, null, 0])
})

test('no values to pass on, and a query key that cannot be read', () => {
  assert.equal(toolQuery('find'), '&tool=find')
  assert.deepEqual(linkValues(null), { carried: {}, leftOut: [] })
  assert.equal(withoutKeys('?%E0%A4%A=1&code=2', ['code']), '?%E0%A4%A=1')
})

test('isLinkTo: every link to a server, whatever page it opens and whatever it carries', () => {
  const byUrl = { custom: true, key: 'k1', url: 'https://a.example/mcp?key=x%20y' }
  const byName = { custom: true, key: 'k2', url: 'https://b.example/mcp', id: 'io.github.x/y' }
  const page = 'https://page.example/miw?lang=ko'
  for (const server of [byUrl, byName])
    for (const more of ['', '&to=ai', '&to=cursor&add', toolQuery('find', { query: 'cors' })]) {
      const link = pageLink(page, linkOf(server) + more)
      assert.deepEqual(
        [byUrl, byName].map((other) => isLinkTo(link, other)),
        [server === byUrl, server === byName],
        link,
      )
    }
  const local = { custom: true, url: 'http://localhost:3000/mcp' }
  assert.equal(isLinkTo(pageLink('https://other.example/', linkOf(local)), local), true)
  /* Another path, another key, a server of the site, no server, no address. */
  for (const link of [
    'https://p.example/?u=a.example/mcp',
    'https://p.example/?u=a.example/other?key=x%20y',
    'https://p.example/?s=k1',
    'https://p.example/',
    'junk',
  ])
    assert.equal(isLinkTo(link, byUrl), false, link)
})

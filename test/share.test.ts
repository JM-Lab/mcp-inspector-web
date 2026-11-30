/*
 * share.js: links into the page. Plain functions, no browser.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { linkOf, readLink, mergeQuery, withoutKeys, pageLink, RETURN_KEYS, registryEntry, handoffStore } from '../src/share.js'
import { readFileSync } from 'node:fs'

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

test('readLink: reads back what linkOf writes, and drops what is not valid', () => {
  const read = (query) => readLink(new URLSearchParams(query))
  const back = (server) => read(linkOf(server))
  assert.equal(back(custom({ url: 'https://a.example/mcp?k=1&j=2' })).url, 'https://a.example/mcp?k=1&j=2')
  assert.deepEqual(read('?r=io.github.x/y&oauth'), { server: '', registry: 'io.github.x/y', url: '', auth: 'oauth', header: '', to: '' })
  assert.deepEqual(read('?u=a.example/mcp&h=X-Key'), { server: '', registry: '', url: 'https://a.example/mcp', auth: 'header', header: 'X-Key', to: '' })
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
    to: '',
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
  const handoff = handoffStore(storage, 'k')
  handoff.keep('https://a.example/mcp', 'lmstudio')
  assert.equal(handoff.take('https://b.example/mcp'), null, 'another server does not take it')
  assert.equal(handoff.take('https://a.example/mcp'), 'lmstudio')
  assert.equal(handoff.take('https://a.example/mcp'), null, 'only once')
  assert.equal(saved.size, 0)

  handoffStore(storage, 'k').keep('https://a.example/mcp', 'cursor')
  const later = handoffStore(storage, 'k')
  assert.equal(later.take('https://a.example/mcp'), null, 'a new page load starts clean')
  later.restore()
  assert.equal(later.take('https://a.example/mcp'), 'cursor', 'back from OAuth, it is read again')

  const brokenStorage = {
    getItem: () => {
      throw new Error('blocked')
    },
    setItem: () => {
      throw new Error('blocked')
    },
    removeItem: () => {},
  }
  const blocked = handoffStore(brokenStorage, 'k')
  blocked.keep('https://a.example/mcp', 'vscode')
  blocked.restore()
  assert.equal(blocked.take('https://a.example/mcp'), null, 'blocked storage is not an error')
})

test('withoutKeys: takes off only the keys named, the rest kept as they were', () => {
  assert.equal(withoutKeys('?lang=ko&code=c&state=s&u=a.example/mcp', RETURN_KEYS), '?lang=ko&u=a.example/mcp')
  assert.equal(withoutKeys('?code=c&state=s&iss=x', RETURN_KEYS), '')
  assert.equal(withoutKeys('', RETURN_KEYS), '')
})

test("pageLink: a page address with its own query keeps it, and this page's keys replace only their own", () => {
  assert.equal(pageLink('https://h.example/inspector', '?s=local'), 'https://h.example/inspector?s=local')
  assert.equal(pageLink('https://h.example/inspector?lang=ko', '?s=local'), 'https://h.example/inspector?lang=ko&s=local')
  assert.equal(pageLink('https://h.example/inspector?lang=ko&u=old.example/mcp#top', '?r=a/b'), 'https://h.example/inspector?lang=ko&r=a/b#top')
  assert.equal(pageLink('https://h.example/inspector#top', '?s=k'), 'https://h.example/inspector?s=k#top')
})

test('the logo and the badges in the project are what scripts/brand.js draws (run npm run brand after changing the color or the drawing)', async () => {
  const { brandFiles, accentColor, iconHref } = await import('../scripts/brand.js')
  const files = brandFiles()
  const pages = ['bin/mcp-inspector-web.js', 'demo/add-to-ai.html', 'demo/index.html']
  assert.deepEqual(Object.keys(files).sort(), ['badges/connect.svg', 'badges/try.svg', ...pages, 'docs/logo-small.svg', 'docs/logo.svg'].sort())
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

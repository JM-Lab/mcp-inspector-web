/*
 * A tool's screen (MCP Apps, src/app-screen.js), the parts that need no browser: which tool has a screen and who may call it,
 * the policy put in front of the screen, and reading the screen from the server's answer. The screen itself runs in browser-apps.test.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FRAME_PAGE, FRAME_VERSION, appMayCall, cspOf, frameSources, htmlOf, screenDocument, screenOf, textOf, visibilityOf } from '../src/app-screen.js'

test('screenOf: the ui:// address of a tool, from _meta.ui or the older flat key, and nothing for any other address', () => {
  assert.equal(screenOf({ _meta: { ui: { resourceUri: 'ui://weather/screen' } } }), 'ui://weather/screen')
  assert.equal(screenOf({ _meta: { 'ui/resourceUri': 'ui://weather/old' } }), 'ui://weather/old')
  assert.equal(screenOf({ _meta: { ui: { resourceUri: 'https://weather.example/screen' } } }), '')
  assert.equal(screenOf({ _meta: { ui: { resourceUri: 7 } } }), '')
  assert.equal(screenOf({}), '')
  assert.equal(screenOf(null), '')
})

test('visibility: a tool is for the model and the screen unless it says otherwise, and the screen calls only those it may', () => {
  assert.deepEqual(visibilityOf({}), ['model', 'app'])
  assert.deepEqual(visibilityOf({ _meta: { ui: { visibility: ['app'] } } }), ['app'])
  assert.equal(appMayCall({}), true)
  assert.equal(appMayCall({ _meta: { ui: { visibility: ['app'] } } }), true)
  assert.equal(appMayCall({ _meta: { ui: { visibility: ['model'] } } }), false)
  assert.equal(appMayCall({ _meta: { ui: { visibility: 'model' } } }), true, 'a visibility that is not a list is the default')
})

test('cspOf: nothing reached outside by default, and the domains the server lists where they belong', () => {
  const plain = cspOf(undefined)
  assert.match(plain, /^default-src 'none'; /)
  assert.match(plain, /connect-src 'none'/)
  assert.match(plain, /frame-src 'none'/)
  assert.match(plain, /base-uri 'none'/)
  assert.match(plain, /object-src 'none'/)
  assert.match(plain, /form-action 'none'/)
  assert.doesNotMatch(plain, /'self'/, 'the frame page is on this site, not the server')
  const given = cspOf({
    connectDomains: ['https://api.example'],
    resourceDomains: ['https://cdn.example'],
    frameDomains: ['https://video.example'],
    baseUriDomains: ['https://base.example'],
  })
  assert.match(given, /connect-src https:\/\/api\.example(;|$)/)
  assert.match(given, /script-src 'unsafe-inline' 'unsafe-eval' blob: data: https:\/\/cdn\.example;/)
  assert.match(given, /img-src data: blob: https:\/\/cdn\.example;/)
  assert.match(given, /frame-src https:\/\/video\.example;/)
  assert.match(given, /form-action 'none';/, 'a form is sent nowhere, whatever the server lists')
  assert.match(given, /base-uri https:\/\/base\.example$/)
})

test('cspOf: a domain that would end a directive or add a keyword is dropped', () => {
  const policy = cspOf({
    connectDomains: ["https://a.example; script-src 'unsafe-hashes'", "'unsafe-eval'", 'https://b.example c.example', 'https://ok.example', 5],
  })
  assert.match(policy, /connect-src https:\/\/ok\.example;/)
  assert.doesNotMatch(policy, /a\.example|b\.example|unsafe-hashes/)
})

test('screenDocument: the policy, then the reporter, then the screen, with the policy kept inside its attribute', () => {
  const page = screenDocument('<p>hi</p>', { connectDomains: ['https://x.example'] })
  assert.match(
    page,
    /^<!DOCTYPE html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; [^"]*connect-src https:\/\/x\.example;[^"]*"><script>/,
  )
  assert.ok(page.endsWith('</script><p>hi</p>'))
  assert.match(page, /ui\/notifications\/sandbox-error/)
  assert.match(page, /securitypolicyviolation/)
})

test('htmlOf: the screen from text or base64, and a clear reason when it is not there or not HTML', () => {
  const uri = 'ui://s/screen'
  const read = (item: object) => ({ contents: [Object.assign({ uri }, item)] })
  assert.deepEqual(htmlOf(read({ mimeType: 'text/html;profile=mcp-app', text: '<p>a</p>', _meta: { ui: { csp: { connectDomains: [] } } } }), uri), {
    html: '<p>a</p>',
    meta: { csp: { connectDomains: [] } },
  })
  const korean = Buffer.from('<p>화면</p>').toString('base64')
  assert.equal(htmlOf(read({ mimeType: 'text/html', blob: korean }), uri).html, '<p>화면</p>', 'base64 is read as UTF-8')
  assert.equal(htmlOf(read({ text: '<p>b</p>' }), uri).html, '<p>b</p>', 'no mime type is taken as HTML')
  assert.deepEqual(htmlOf(read({ text: '' }), uri), { html: '', meta: {} })
  const failsWith = (value: unknown, pattern: RegExp) =>
    assert.throws(
      () => htmlOf(value, uri),
      (error: Error & { screen?: boolean }) => pattern.test(error.message) && error.screen === true,
    )
  failsWith({ contents: [] }, /sent no content for ui:\/\/s\/screen/)
  failsWith(null, /sent no content/)
  failsWith(read({ mimeType: 'image/png', blob: 'AA==' }), /is image\/png, not HTML/)
  failsWith(read({ mimeType: 'text/html', blob: '!!' }), /is not base64/)
  failsWith(read({ mimeType: 'text/html' }), /has no text/)
})

test('htmlOf: the content for the address asked, where a server sends more than one', () => {
  const answer = {
    contents: [
      { uri: 'ui://s/other', text: 'other' },
      { uri: 'ui://s/screen', text: 'mine' },
    ],
  }
  assert.equal(htmlOf(answer, 'ui://s/screen').html, 'mine')
  assert.equal(htmlOf(answer, 'ui://s/missing').html, 'other', 'the first, when none is named so')
})

test('textOf: the text parts of what the screen sends, one per line', () => {
  assert.equal(
    textOf([
      { type: 'text', text: 'one' },
      { type: 'image', data: 'x' },
      { type: 'text', text: 'two' },
    ]),
    'one\ntwo',
  )
  assert.equal(textOf({ type: 'text', text: 'alone' }), 'alone')
  assert.equal(textOf(undefined), '')
})

test('frameSources: the frames a server lists, as frame-src takes them, and nothing for none or for a domain that would add to the policy', () => {
  assert.equal(frameSources({ frameDomains: ['https://video.example', 'https://map.example'] }), 'https://video.example https://map.example')
  assert.equal(frameSources({}), '')
  assert.equal(frameSources(undefined), '')
  assert.equal(frameSources({ frameDomains: ["https://a.example; script-src 'unsafe-inline'", "'self'", 'https://ok.example'] }), 'https://ok.example')
})

test('the frame page: the screen goes in a frame inside it that it keeps in place, and it passes on only what its parent and that frame send', () => {
  /* Only with no origin of its own (a sandboxed frame): in another site's frame without a sandbox it does nothing. */
  assert.match(FRAME_PAGE, /if \(window\.parent === window \|\| self\.origin !== 'null'\) return/)
  /* The screen is not written into the frame page's own document, where it could move the frame the page talks to. */
  assert.doesNotMatch(FRAME_PAGE, /document\.(write|open)\(/)
  assert.match(FRAME_PAGE, /screen\.setAttribute\('sandbox', 'allow-scripts allow-forms'\)/)
  assert.match(FRAME_PAGE, /screen\.srcdoc = params\.html/)
  /* Where the frame inside may go: what the page was told, or nowhere. */
  assert.match(FRAME_PAGE, /policy\.content = 'frame-src ' \+ \(typeof params\.frames === 'string' && params\.frames \? params\.frames : "'none'"\)/)
  /* A second load of the frame inside is the screen leaving: it is taken out, and the page is told. */
  assert.match(FRAME_PAGE, /if \(loads < 2 \|\| left\) return\n\s+left = true\n\s+screen\.remove\(\)\n\s+tell\('ui\/notifications\/sandbox-left', \{\}\)/)
  assert.match(FRAME_PAGE, /if \(left\) return/)
  /* From its parent to the screen, and from the screen to its parent: no other window, and never the frame page's own words from the screen. */
  assert.match(FRAME_PAGE, /if \(event\.source === host\) \{/)
  assert.match(
    FRAME_PAGE,
    /if \(!screen \|\| event\.source !== screen\.contentWindow \|\| method === 'ui\/notifications\/sandbox-proxy-ready' \|\| method === 'ui\/notifications\/sandbox-left'\) return/,
  )
  assert.match(FRAME_PAGE, new RegExp("tell\\('ui/notifications/sandbox-proxy-ready', \\{ version: " + FRAME_VERSION + ' \\}\\)'))
  assert.match(FRAME_PAGE, /ui\/notifications\/sandbox-resource-ready/)
  assert.doesNotMatch(FRAME_PAGE, /localStorage|cookie|allow-same-origin|allow-top-navigation|allow-popups/)
})

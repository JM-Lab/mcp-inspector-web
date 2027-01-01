/*
 * A tool's screen (MCP Apps, src/app-screen.js), the parts that need no browser: which tool has a screen and who may call it,
 * the policy put in front of the screen, and reading the screen from the server's answer. And of a link it asks to open (src/app-link.js):
 * when a press counts, and how an address that is not opened is written. The screen itself runs in browser-apps.test.ts and
 * browser-app-asks.test.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inLine, linkAsks, shownAddress } from '../src/app-link.js'
import { pressGuard } from '../src/press-guard.js'
import {
  FRAME_PAGE,
  FRAME_VERSION,
  appMayCall,
  cspOf,
  frameSources,
  htmlOf,
  screenDocument,
  unlessSettled,
  screenOf,
  textOf,
  toolRuns,
  visibilityOf,
} from '../src/app-screen.js'
import { cpuTime } from './support/cpu-time.ts'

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
  /* A browser leaves out all of a directive with one of these in it. The form of such a name that it can hold (xn--) stays. */
  const odd = ['https://caf\u00e9.example', 'https://\u7af9.example', 'https://a\u007f.example', 'https://a\u200b.example', 'https://a\u0001.example']
  assert.equal(frameSources({ frameDomains: [...odd, 'https://xn--caf-dma.example', '*', ''] }), 'https://xn--caf-dma.example *')
  const plain = cspOf({})
  assert.equal(cspOf({ resourceDomains: odd, connectDomains: odd, frameDomains: odd, baseUriDomains: odd }), plain)
})

test('the frame page: it gives its parent a port, and writes what comes by it in its place, only with no origin of its own', () => {
  /* In another site's frame without a sandbox it does nothing. */
  assert.match(FRAME_PAGE, /if \(window\.parent === window \|\| self\.origin !== 'null'\) return/)
  assert.match(FRAME_PAGE, new RegExp("method: 'ui/notifications/sandbox-proxy-ready', params: \\{ version: " + FRAME_VERSION + ' \\} \\}'))
  /* It hears nothing else: no message of a window, and once the screen is written, the port neither. */
  assert.doesNotMatch(FRAME_PAGE, /addEventListener/)
  assert.match(
    FRAME_PAGE,
    /line\.port1\.close\(\)\n\s+window\.mcpAppPorts = event\.ports\n\s+document\.open\(\)\n\s+document\.write\(event\.data\)\n\s+document\.close\(\)/,
  )
  /* The ports that came with it are gone from the window before anything of the screen runs. */
  assert.match(
    screenDocument('<p>x</p>', {}),
    /^<!DOCTYPE html><meta [^>]*><script>\(function \(\) \{\n {2}var line = window\.mcpAppPorts\[0\]\n {2}var words = window\.mcpAppPorts\[1\]\n {2}delete window\.mcpAppPorts\n/,
  )
  assert.doesNotMatch(FRAME_PAGE, /localStorage|cookie|allow-same-origin|allow-top-navigation|allow-popups/)
})

test('unlessSettled: when its time is up, unless it is settled by then. Time in which the page stood still counts as one step of many', () => {
  const real = globalThis.setTimeout
  const timers: { run: () => void; time: number }[] = []
  /* Timers that run when the test says so, as late as it likes. */
  globalThis.setTimeout = ((run: (...rest: unknown[]) => void, time: number, ...rest: unknown[]) =>
    timers.push({ run: () => run(...rest), time })) as unknown as typeof setTimeout
  try {
    const came: string[] = []
    let isSettled = false
    unlessSettled(
      3000,
      () => isSettled,
      () => came.push('up'),
    )
    let passed = 0
    /* The one that is due after the page stood still is only the first of them. */
    for (let step = 1; timers.length; step++) {
      const { run, time } = timers.shift()!
      passed += time
      run()
      assert.deepEqual(came, passed < 3000 ? [] : ['up'], 'step ' + step)
    }
    assert.deepEqual([passed, came], [3000, ['up']])

    unlessSettled(
      3000,
      () => isSettled,
      () => came.push('up again'),
    )
    timers.shift()!.run()
    isSettled = true
    timers.shift()!.run()
    assert.deepEqual([timers.length, came], [0, ['up']], 'settled meanwhile: nothing comes, and nothing waits')
    unlessSettled(
      3000,
      () => isSettled,
      () => came.push('up again'),
    )
    assert.equal(timers.length, 0)
  } finally {
    globalThis.setTimeout = real
  }
})

test('pressGuard: a press counts half a second after the box came, and half a second after each press before that', () => {
  let clock = 1000
  const guard = pressGuard({ now: () => clock })
  assert.equal(guard.ready(), false)
  clock = 1499
  assert.equal(guard.ready(), false)
  guard.hold()
  clock = 1998
  assert.equal(guard.ready(), false, 'the early press started the wait again')
  clock = 1999
  assert.equal(guard.ready(), true)
  clock = 60000
  guard.hold()
  assert.equal(guard.ready(), false, 'moved, long after it came')
  clock = 60500
  assert.equal(guard.ready(), true)
})

test('pressGuard: a box that keeps moving, or is pressed without end, can be answered in the end', () => {
  let clock = 0
  const guard = pressGuard({ now: () => clock })
  while (!guard.ready() && clock < 60000) {
    guard.hold()
    clock += 16
  }
  assert.ok(clock > 10000 && clock < 11000, 'held for ten seconds and no more: ' + clock)
  guard.hold()
  assert.equal(guard.ready(), true)
})

test('pressGuard: started over, a whole wait again and all that can be held, whatever small moves and presses have used up', () => {
  let clock = 0
  const guard = pressGuard({ now: () => clock })
  for (; clock < 20000; clock += 400) guard.hold()
  assert.equal(guard.ready(), true, 'nothing is left to hold')
  guard.restart()
  assert.equal(guard.ready(), false)
  clock += 499
  assert.equal(guard.ready(), false)
  guard.hold()
  clock += 499
  assert.equal(guard.ready(), false, 'a press before that holds it again')
  clock += 1
  assert.equal(guard.ready(), true)
  assert.equal(guard.ready(clock - 1), false, 'a press made earlier counts from when it was made')
})

test('shownAddress: no name or password, no character that hides or turns text around, and no more than 200 letters', () => {
  assert.equal(shownAddress('http://user:hunter2@a.example/x?y=1'), 'http://a.example/x?y=1')
  assert.equal(shownAddress('ftp://user@a.example/'), 'ftp://a.example/')
  assert.equal(shownAddress('app://user:hunter2@a.example/x'), 'app://a.example/x')
  assert.equal(shownAddress('http://user:hunter2@'), 'http://', 'not an address at all')
  assert.equal(shownAddress('//user:hunter2@a.example/x'), '//a.example/x')
  /* One address inside another, and what a browser would still read as https with its slashes missing or turned around. */
  assert.equal(shownAddress('blob:https://user:hunter2@bank.example/x'), 'blob:https://bank.example/x')
  assert.equal(shownAddress('view-source:https://user:hunter2@bank.example/x'), 'view-source:https://bank.example/x')
  assert.equal(shownAddress('filesystem:https://user:hunter2@bank.example/x'), 'filesystem:https://bank.example/x')
  assert.equal(shownAddress('https:user:hunter2@bad host/'), 'https:bad host/')
  assert.equal(shownAddress(' HTTPS:/user:hunter2@bad host/'), 'HTTPS:/bad host/')
  assert.equal(shownAddress('https:\\\\user:hunter2@bad host/'), 'https:\\\\bad host/')
  assert.equal(shownAddress('https://user:hunt er2@bad host/'), 'https://bad host/')
  /* An @ that hides no name: a mail address, and one in a path. */
  assert.equal(shownAddress('mailto:me@a.example'), 'mailto:me@a.example')
  assert.equal(shownAddress('http://a.example//@me/x@y'), 'http://a.example//@me/x@y')
  assert.equal(shownAddress('javascript:alert(1)'), 'javascript:alert(1)')
  assert.equal(shownAddress('a\u202eb\u0000c\u200bd'), 'abcd')
  assert.equal(shownAddress('/' + 'a'.repeat(500)), '/' + 'a'.repeat(199) + '…')
  assert.equal(shownAddress(undefined), 'undefined')
  const long = ['//'.repeat(200000) + 'x', '//' + 'a'.repeat(400000), '//a'.repeat(200000), 'https:'.repeat(100000), '\\\\'.repeat(200000) + 'a'.repeat(200000)]
  assert.ok(cpuTime(() => long.map((address) => shownAddress(address))) < 1000, 'long input takes no time')
})

test('linkAsks: an address that is not opened is told and refused with no question, and a screen on its way out asks nothing', async (context) => {
  const told: string[] = []
  const quiet: boolean[] = []
  let clock = 0
  context.mock.method(performance, 'now', () => clock)
  const strings = { appLinkBlocked: 'Blocked.', appLinkOnlyHttps: 'Only https: {v}', appLinkStopped: 'Stopped.', appLinkStoppedWhy: 'Why.' }
  /* No element is given: an address that is not opened, and a closing screen, draw no box. */
  const links = linkAsks({
    ui: strings,
    connected: () => 1,
    focus() {},
    tell(lead: () => string, text: () => string, noVoice: boolean) {
      told.push(lead() + ' ' + text())
      quiet.push(noVoice)
    },
  })
  for (const url of ['http://a.example/', 'javascript:alert(1)', 'nowhere']) assert.equal(await links.ask(url), 'blocked')
  assert.deepEqual(told, ['Blocked. Only https: http://a.example/', 'Blocked. Only https: javascript:alert(1)', 'Blocked. Only https: nowhere'])
  /* One after another without end, only the first is read out. One that comes by itself is. */
  for (let i = 0; i < 5; i++) {
    clock += 4999
    await links.ask('http://a.example/' + i)
  }
  clock += 5000
  await links.ask('http://a.example/later')
  assert.deepEqual(quiet, [false, true, true, true, true, true, true, true, false])
  links.end(true)
  assert.equal(await links.ask('https://a.example/'), 'gone')
  assert.equal(told.length, 9)
})

test('toolRuns: each tool with how many times, in the order they first ran, and the ones run last kept', () => {
  const runs = toolRuns()
  assert.equal(runs.text(), '')
  assert.equal(runs.add('forecast'), true)
  assert.equal(runs.text(), 'forecast')
  assert.equal(runs.add('forecast'), false)
  runs.add('delete_alert')
  runs.add('forecast')
  assert.equal(runs.text(), 'forecast ×3, delete_alert')
  for (const name of ['c', 'd', 'e']) runs.add(name)
  assert.equal(runs.text(), 'forecast ×3, delete_alert, c, d, e')
  /* forecast ran after delete_alert, so delete_alert is the one that goes. */
  assert.equal(runs.add('f'), true)
  assert.equal(runs.text(), '…, forecast ×3, c, d, e, f')
  for (let i = 0; i < 1000; i++) runs.add('tool ' + i)
  assert.equal(runs.text(), '…, tool 995, tool 996, tool 997, tool 998, tool 999')
})

test('toolRuns: a name of any length and with hidden characters stays a few words', () => {
  const runs = toolRuns()
  runs.add('a'.repeat(5000))
  runs.add('b\u202ec\n')
  assert.equal(runs.text(), 'a'.repeat(60) + '…, bc')
  assert.equal(inLine('x'.repeat(60), 60), 'x'.repeat(60))
  assert.equal(inLine(undefined, 60), 'undefined')
  /* Characters that are letters to Unicode and show nothing, or break the line. */
  assert.equal(inLine('for\u3164e\u115fc\u2800a\u2028s\u2029t\u034f\u{1d159}', 60), 'forecast')
})

test('toolRuns: a name that shows nothing at all is written by its codes, so its call is seen', () => {
  const runs = toolRuns()
  runs.add('forecast')
  for (const name of ['\u3164', '\u3164', '\u200b\u{e0001}', '', ' \u3000']) runs.add(name)
  assert.equal(runs.text(), 'forecast, "\\u{3164}" ×2, "\\u{200b}\\u{e0001}", "", "\\u{20}\\u{3000}"')
  assert.equal(inLine('\u200b'.repeat(500000), 20), '"\\u{200b}\\u{200b}\\u{…')
})

/*
 * The parts that several screens share, each on a page with nothing else, and then as the inspector uses them.
 * What the browser steps use is in test/support/browser-harness.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod/v4'
import { fillWords } from '../src/lib.js'
import { STRINGS } from '../src/strings.js'
import type { McpFixture } from './support/mcp-server.ts'
import { browser, bundle, mcp, mount, origin, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'

/* Seven fields, so three of them are folded. */
const addReport: McpFixture['add'] = (mcpServer) => {
  const words = ['city', 'day', 'hour', 'unit', 'source', 'format', 'note']
  mcpServer.registerTool('place', { description: 'A place.', inputSchema: z.object({ at: z.object({ lat: z.number() }) }) }, async () => ({ content: [] }))
  mcpServer.registerTool(
    'report',
    { description: 'A report.', inputSchema: z.object(Object.fromEntries(words.map((word) => [word, z.string().optional()]))) },
    async () => ({ content: [{ type: 'text', text: 'sunny' }] }),
  )
}

const PIECES = {
  DOM: 'src/dom.js',
  HOLD: 'src/hold.js',
  ROWS: 'src/header-rows.js',
  CLIENT: 'src/oauth-client-fields.js',
  ICONS: 'src/icons.js',
}

useBrowser({
  mcpFixtures: { '/report-mcp': { add: addReport } },
  pageRoute: async (req, res, url) => {
    const [, name] = /^\/pieces\/(\w+)\.js$/.exec(url.pathname) || []
    if (name) {
      res.writeHead(200, { 'content-type': 'text/javascript' })
      res.end(await bundle(PIECES[name as keyof typeof PIECES], name))
      return true
    }
    if (url.pathname !== '/pieces.html') return false
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><title>pieces</title><meta name="viewport" content="width=device-width">
<link rel="stylesheet" href="/mcp-inspector.css"><div class="mcpi" id="x"></div>
${Object.keys(PIECES)
  .map((name) => `<script src="/pieces/${name}.js"></script>`)
  .join('')}`)
    return true
  },
})

const blankPage = () => browser.go(origin + '/pieces.html')
const run = (js: string) => browser.run(js)
/* A finger in place of a mouse: (pointer: coarse) holds, and touches can be sent. */
const touching = async (steps: () => Promise<void>) => {
  await browser.send('Emulation.setTouchEmulationEnabled', { enabled: true })
  try {
    assert.equal(await run(`matchMedia('(pointer: coarse)').matches`), true)
    await steps()
  } finally {
    await browser.send('Emulation.setTouchEmulationEnabled', { enabled: false })
  }
}
const middleOf = async (selector: string) =>
  (await run(
    `(() => { const { left, top, width, height } = document.querySelector('${selector}').getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2 } })()`,
  )) as { x: number; y: number }
/* What a screen reader is told of each field to write in, from the tree that Chrome makes for it: its name, whether it is wrong, and what describes it. */
const told = async () => {
  type Part = { value?: unknown }
  const { nodes } = (await browser.send('Accessibility.getFullAXTree')) as {
    nodes: { ignored: boolean; role?: Part; name?: Part; description?: Part; properties?: { name: string; value: Part }[] }[]
  }
  return nodes
    .filter((node) => !node.ignored && node.role?.value === 'textbox')
    .map((node) => [node.name?.value, node.properties?.find((property) => property.name === 'invalid')?.value.value, node.description?.value ?? ''])
}
/* A move is told with nothing pressed, unless the button that is down is named. */
const mouse = (type: string, at: { x: number; y: number }, button: 'none' | 'left' | 'right' = type === 'mouseMoved' ? 'none' : 'left') =>
  browser.send('Input.dispatchMouseEvent', {
    type,
    ...at,
    button,
    buttons: type === 'mouseReleased' ? 0 : { none: 0, left: 1, right: 2 }[button],
    clickCount: type === 'mouseMoved' ? 0 : 1,
  })
const touch = (type: string, points: { x: number; y: number }[]) => browser.send('Input.dispatchTouchEvent', { type, touchPoints: points })
const KEYS = {
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  Space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
  Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
  KeyA: { key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, text: 'a' },
}
const keyDown = (name: keyof typeof KEYS, more = {}) =>
  browser.send('Input.dispatchKeyEvent', { type: 'text' in KEYS[name] ? 'keyDown' : 'rawKeyDown', ...KEYS[name], ...more })
const keyUp = (name: keyof typeof KEYS) => browser.send('Input.dispatchKeyEvent', { type: 'keyUp', ...KEYS[name], text: undefined })

test('browser: a folded section', { skip, timeout: 120000 }, async (suite) => {
  suite.beforeEach(plainBrowser)

  const summaryOf = `(el) => { const style = getComputedStyle(el), arrow = getComputedStyle(el, '::after')
    return { height: el.getBoundingClientRect().height, size: style.fontSize, weight: style.fontWeight, arrow: arrow.borderBottomWidth, up: new DOMMatrix(arrow.transform).a < 0 } }`

  await suite.test('it draws its words, its state and an arrow, 36px high with a mouse and 44px with a finger', async () => {
    await blankPage()
    await run(
      `window.one = DOM.fold('Sign-in', { state: 'signed in', cls: 'mcpi-more' }); one.body.append('inside'); document.querySelector('#x').append(one.el); true`,
    )
    assert.deepEqual(await run(`[one.el.tagName, one.el.className, one.el.open, one.el.querySelector('summary').textContent]`), [
      'DETAILS',
      'mcpi-fold mcpi-more',
      false,
      'Sign-insigned in',
    ])
    const shut = { height: 36, size: '12.48px', weight: '600', arrow: '2px', up: false }
    assert.deepEqual(await run(`(${summaryOf})(one.el.querySelector('summary'))`), shut)
    await run(`one.el.querySelector('summary').click(); true`)
    assert.deepEqual(await run(`(${summaryOf})(one.el.querySelector('summary'))`), { ...shut, up: true })
    assert.equal(await run(`one.body.getClientRects().length > 0 && one.el.lastElementChild === one.body`), true)
    await touching(async () => {
      assert.equal(await run(`one.el.querySelector('summary').getBoundingClientRect().height`), 44)
    })
  })

  await suite.test('the state is quiet, in ink when it is not the usual one, and takes no room when there is none', async () => {
    await blankPage()
    const stateOf = `(() => { const state = one.el.querySelector('.mcpi-fold-state'), style = getComputedStyle(state)
      return [state.textContent, state.getClientRects().length, style.fontWeight, style.color === getComputedStyle(document.querySelector('#x')).color] })()`
    await run(`window.one = DOM.fold('Connection settings'); document.querySelector('#x').append(one.el); true`)
    const arrowAt = `one.el.querySelector('.mcpi-fold-words').getBoundingClientRect().right`
    assert.deepEqual(await run(stateOf), ['', 0, '400', false])
    const before = await run(arrowAt)
    await run(`one.setState('changed 2', { changed: true }); true`)
    assert.deepEqual(await run(stateOf), ['changed 2', 1, '400', true])
    await run(`one.setState('as it was'); one.setWords('연결 설정'); true`)
    assert.deepEqual(await run(stateOf), ['as it was', 1, '400', false])
    assert.equal(await run(`one.el.querySelector('.mcpi-fold-words').textContent`), '연결 설정')
    await run(`one.setState(''); one.setWords('Connection settings'); true`)
    assert.equal(await run(arrowAt), before)
  })

  await suite.test('beside a state too long for the row the words stay whole, and long words leave the state its room', async () => {
    await blankPage()
    const lines = (words: string, state: string) =>
      run(`(() => { const one = DOM.fold('${words}', { state: '${state}' })
        document.querySelector('#x').style.width = '326px'
        document.querySelector('#x').replaceChildren(one.el)
        return ['.mcpi-fold-words', '.mcpi-fold-state'].map((part) => {
          const range = document.createRange()
          range.selectNodeContents(one.el.querySelector(part))
          return new Set([...range.getClientRects()].map((line) => line.top)).size
        }) })()`) as Promise<number[]>
    for (const words of ['Sign-in', '인증']) {
      const [ofWords, ofState] = await lines(words, 'Authorization, X-Api-Key, X-Team-Id, X-Environment-Name, X-Tenant')
      assert.equal(ofWords, 1, words)
      assert.ok(ofState > 1, 'the state is the one that wraps')
    }
    const [ofWords, ofState] = await lines('A long name for the settings of a connection to a server', 'changed 2')
    assert.ok(ofWords > 1)
    assert.equal(ofState, 1)
  })

  await suite.test('its words can have parts of their own, and as running text they have the arrow after the last one', async () => {
    await blankPage()
    await run(`window.part = (text) => DOM.h('span', { class: 'mcpi-proto', text })
      window.one = DOM.fold(['weather 1.4.0 | ', part('2025-11-25'), null, ' | <b>tools</b>'], { cls: 'mcpi-conn' })
      document.querySelector('#x').append(one.el); true`)
    const drawn = `[one.el.querySelector('summary') === one.summary, one.summary.textContent, [...one.summary.querySelectorAll('.mcpi-fold-words *')].map((child) => child.className)]`
    assert.deepEqual(await run(drawn), [true, 'weather 1.4.0 | 2025-11-25 | <b>tools</b>', ['mcpi-proto']])
    for (const [words, text, parts] of [
      [`[false, part('2026-07-28'), ' (current)']`, '2026-07-28 (current)', ['mcpi-proto']],
      [`part('2026-07-28')`, '2026-07-28', ['mcpi-proto']],
      [`'<b>Connection</b> settings'`, '<b>Connection</b> settings', []],
    ]) {
      await run(`one.setWords(${words}); true`)
      assert.deepEqual(await run(drawn), [true, text, parts])
    }
    /* In a line of text only a box has a size: without one the arrow is a bar as high as the line. */
    const arrow = `one.summary.style.display = 'block'; (({ display, width, height }) => [display, ...[width, height].map((side) => Math.round(parseFloat(side)))])(getComputedStyle(one.summary, '::after'))`
    assert.deepEqual(await run(arrow), ['inline-block', 7, 7])
  })

  await suite.test('a warning fold has the icon before its words, both in the warning color', async () => {
    await blankPage()
    await run(`window.one = DOM.fold('2 tools left out', { cls: 'mcpi-left-out is-warn' })
      document.querySelector('#x').append(one.el, Object.assign(document.createElement('i'), { id: 'warn', style: 'color: var(--mcpi-warn)' })); true`)
    assert.deepEqual(
      await run(`[one.el.className, one.el.querySelector('summary').firstElementChild.tagName, ...['.mcpi-fold-words', 'svg'].map((part) =>
        getComputedStyle(one.el.querySelector(part)).color === getComputedStyle(document.querySelector('#warn')).color)]`),
      ['mcpi-fold mcpi-left-out is-warn', 'svg', true, true],
    )
    assert.equal(await run(`DOM.fold('plain').el.querySelector('svg')`), null)
  })

  await suite.test('words from a server are text, and a very long one stays inside a box of 360px', async () => {
    await blankPage()
    await run(`window.one = DOM.fold('<img src=x onerror="window.hit = 1">', { state: '<b>bold</b>' })
      window.two = DOM.fold('get_'.repeat(400), { state: 'x'.repeat(400) })
      document.querySelector('#x').style.width = '360px'
      document.querySelector('#x').append(one.el, two.el); true`)
    assert.deepEqual(await run(`[one.el.querySelectorAll('img, b').length, one.el.querySelector('.mcpi-fold-state').textContent, 'hit' in window]`), [
      0,
      '<b>bold</b>',
      false,
    ])
    assert.deepEqual(
      await run(
        `[two.el, ...two.el.querySelectorAll('summary, span')].filter((part) => part.getBoundingClientRect().right > document.querySelector('#x').getBoundingClientRect().right + 1).length`,
      ),
      0,
    )
  })

  await suite.test('the keyboard opens and closes it', async () => {
    await blankPage()
    await run(`window.one = DOM.fold('Words'); document.querySelector('#x').append(one.el); one.el.querySelector('summary').focus(); true`)
    for (const [key, isOpen] of [
      ['Enter', true],
      ['Space', false],
    ] as const) {
      await keyDown(key)
      await keyUp(key)
      assert.equal(await run(`one.el.open`), isOpen, key)
    }
  })

  await suite.test('the code closes neither what the person opened nor what holds the focus, until it is about something else', async () => {
    await blankPage()
    const start = (options = '') =>
      run(
        `window.one = DOM.fold('Words'${options}); one.body.append(document.createElement('input')); document.querySelector('#x').replaceChildren(one.el); true`,
      )
    const press = () => run(`one.el.querySelector('summary').click(); one.el.open`)
    const told = (isOpen: boolean, options = '') => run(`one.open(${isOpen}${options}); one.el.open`)
    await start()
    assert.equal(await told(true), true)
    assert.equal(await told(false), false, 'what the code opened it may close')
    assert.equal(await press(), true)
    assert.equal(await told(false), true, 'opened by the person')
    assert.equal(await told(true), true)
    assert.equal(await told(false), true, 'and still theirs after the code asked for it too')
    assert.equal(await told(false, ', { anew: true }'), false, 'another server')
    assert.equal(await told(true), true)
    assert.equal(await told(false), false, 'from then on it is the code that opened it')

    await start(', { open: true }')
    assert.equal(await press(), false)
    assert.equal(await told(false), false)
    assert.equal(await told(true), true, 'closed by the person, and opened when they have to act')
    assert.equal(await press(), false)
    assert.equal(await press(), true)
    assert.equal(await told(false), true, 'closed and opened again by the person')

    await start(', { open: true }')
    await run(`one.el.querySelector('input').focus(); true`)
    assert.equal(await told(false), true, 'it holds the focus')
    await run(`document.activeElement.blur(); true`)
    assert.equal(await told(false), false)
  })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

test('browser: a line that says what happened', { skip, timeout: 120000 }, async (suite) => {
  suite.beforeEach(plainBrowser)

  await suite.test('it is told to a screen reader as text, takes no focus, and a warning has the warning color', async () => {
    await blankPage()
    await run(`window.line = DOM.said('Disconnected.')
      window.warning = DOM.said('<b>Left</b> out', { warn: true })
      document.querySelector('#x').append(line, warning, Object.assign(document.createElement('i'), { className: 'mcpi-hint is-warn' })); true`)
    assert.deepEqual(await run(`[line.className, line.getAttribute('role'), line.innerText.trim()]`), ['mcpi-said', 'status', 'Disconnected.'])
    assert.deepEqual(
      await run(
        `[warning.textContent, warning.querySelectorAll('b').length, getComputedStyle(warning.firstChild).color === getComputedStyle(document.querySelector('i')).color, getComputedStyle(line.firstChild).color === getComputedStyle(warning.firstChild).color]`,
      ),
      ['<b>Left</b> out', 0, true, false],
    )
    assert.equal(await run(`document.activeElement === document.body`), true)
  })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

test('browser: a value shown while its button is held', { skip, timeout: 120000 }, async (suite) => {
  suite.beforeEach(plainBrowser)

  /* The button under its value, on a page long enough to scroll. log has one entry for each show and each hide, watching what looks out for a removal. */
  const start = async (secret = 's3cret') => {
    await blankPage()
    await run(`document.querySelector('#x').innerHTML = '<p>The key: <code id="value">•••</code></p><button type="button" id="eye" style="width: 80px; height: 48px">eye</button><button type="button" id="next">next</button><div style="height: 3000px"></div>'
      window.log = []
      window.eye = document.querySelector('#eye')
      window.value = document.querySelector('#value')
      window.moves = 0
      document.addEventListener('pointermove', () => moves++, true)
      window.watching = new Set()
      window.MutationObserver = class extends MutationObserver {
        observe(...what) { watching.add(this); super.observe(...what) }
        disconnect() { watching.delete(this); super.disconnect() }
      }
      HOLD.holdToShow(eye, { show: () => { log.push('show'); value.textContent = '${secret}' }, hide: () => { log.push('hide'); value.textContent = '•••' } }); true`)
  }
  /* The browser may tell the page of a move a frame after it was made. */
  const move = async (to: { x: number; y: number }, by: 'finger' | 'mouse' | 'mouse with nothing pressed' = 'mouse') => {
    const before = await run(`moves`)
    await (by === 'finger' ? touch('touchMove', [to]) : mouse('mouseMoved', to, by === 'mouse' ? 'left' : 'none'))
    await browser.until(`moves > ${before}`)
  }
  /* A copy as the browser announces it, with a clipboard of its own: the computer's is left alone. What the page put on it, or null when the copy is the browser's own. */
  const copied = () =>
    run(`(() => { const copy = new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: new DataTransfer() })
      return document.body.dispatchEvent(copy) ? null : Object.fromEntries([...copy.clipboardData.types].map((type) => [type, copy.clipboardData.getData(type)])) })()`)
  const shown = () => run(`[value.textContent, log.join(' ')]`)
  const isShown = async (why: string, secret = 's3cret') => assert.deepEqual(await shown(), [secret, 'show'], why)
  const isHidden = async (why: string) => {
    assert.deepEqual(await shown(), ['•••', 'show hide'], why)
    assert.equal(await run(`document.documentElement.outerHTML.includes('s3cret')`), false, why + ': the value is nowhere in the page')
    assert.deepEqual([await copied(), await run(`watching.size`)], [null, 0], why + ": copying is the browser's own again, and nothing is watched")
  }

  await suite.test('a mouse shows it until the button is let go, or left', async () => {
    await start()
    const eye = await middleOf('#eye')
    await mouse('mouseMoved', eye)
    assert.deepEqual(await shown(), ['•••', ''], 'pointing at it is not pressing it')
    await mouse('mousePressed', eye)
    await isShown('pressed')
    await mouse('mouseReleased', eye)
    await isHidden('let go')

    await start()
    await mouse('mousePressed', eye)
    await move({ x: eye.x + 50, y: eye.y })
    await isShown('10 pixels beside it')
    await move({ x: eye.x + 70, y: eye.y })
    await isHidden('moved off, still pressed')
    await move(eye)
    await mouse('mouseReleased', eye)
    await isHidden('and back over it: only a new press shows it')

    await start()
    await mouse('mousePressed', eye, 'right')
    await mouse('mouseReleased', eye, 'right')
    assert.deepEqual(await shown(), ['•••', ''], 'the other button of the mouse')
  })

  await suite.test('a mouse whose letting go the button does not hear leaves nothing shown', async () => {
    await start()
    const eye = await middleOf('#eye')
    await mouse('mousePressed', eye)
    await move({ x: eye.x + 1, y: eye.y }, 'mouse with nothing pressed')
    await isHidden('it comes back with nothing pressed')

    await start()
    await run(`document.addEventListener('pointerdown', (event) => document.body.setPointerCapture(event.pointerId)); true`)
    await mouse('mousePressed', eye)
    await mouse('mouseReleased', eye)
    await isHidden('the page takes every pointer for itself')
  })

  await suite.test('a value that pushes its button away stays until the button is let go', async () => {
    for (const secret of ['s3cret5e-8d0a-4f63-9b1c-7f2f4c0e9a51', 's3cret' + 'a1B2c3D4'.repeat(125)]) {
      /* As the row of a token has them: the value, then its button. */
      const startBeside = async () => {
        await start(secret)
        await run(`value.after(' ', eye); true`)
        return middleOf('#eye')
      }
      const isAway = async ({ x, y }: { x: number; y: number }) =>
        assert.equal(await run(`document.elementFromPoint(${x}, ${y}) === eye`), false, 'pushed away')
      const eye = await startBeside()
      await mouse('mouseMoved', eye)
      await mouse('mousePressed', eye)
      await isAway(eye)
      await move({ x: eye.x + 1, y: eye.y })
      await isShown('a mouse', secret)
      await mouse('mouseReleased', eye)
      await isHidden('a mouse, let go')

      await startBeside()
      await mouse('mousePressed', eye)
      await move(await middleOf('#eye'))
      await isHidden('a mouse, moved away from where it was pressed')
      await mouse('mouseReleased', eye)

      await startBeside()
      await run(`eye.focus(); true`)
      await keyDown('Space')
      await isAway(eye)
      await move(await middleOf('#eye'), 'mouse with nothing pressed')
      await move(eye, 'mouse with nothing pressed')
      await isShown('a key, while a mouse passes over the button', secret)
      await keyUp('Space')
      await isHidden('a key, let go')

      await touching(async () => {
        const eye = await startBeside()
        await touch('touchStart', [eye])
        await isAway(eye)
        await move({ x: eye.x + 1, y: eye.y + 1 }, 'finger')
        await isShown('a finger, which is never still', secret)
        await touch('touchEnd', [])
        await isHidden('a finger, lifted')
      })
    }
  })

  await suite.test('Space and Enter show it while they are down, and no other key', async () => {
    for (const key of ['Space', 'Enter'] as const) {
      await start()
      await run(`eye.focus(); true`)
      await keyDown(key)
      await isShown(key)
      await keyDown(key, { autoRepeat: true })
      await isShown(key + ' repeated by the keyboard')
      await keyUp(key)
      await isHidden(key + ' let go')
    }
    await start()
    await run(`eye.focus(); true`)
    await keyDown('KeyA')
    await keyUp('KeyA')
    assert.deepEqual(await shown(), ['•••', ''])
  })

  await suite.test('leaving the button by Tab, another window or another tab hides it', async () => {
    await start()
    await run(`eye.focus(); true`)
    await keyDown('Enter')
    await keyDown('Tab')
    assert.equal(await run(`document.activeElement.id`), 'next')
    await isHidden('Tab')

    await start()
    await mouse('mousePressed', await middleOf('#eye'))
    await run(`document.activeElement.blur(); true`)
    await isHidden('the focus went')

    /* Neither can be done to a page alone in a headless browser, so it is told what it would hear. */
    await start()
    await run(`eye.dispatchEvent(new PointerEvent('pointerdown', { button: 0 })); dispatchEvent(new Event('blur')); true`)
    await isHidden('another window')

    await start()
    await run(`eye.dispatchEvent(new PointerEvent('pointerdown', { button: 0 })); document.dispatchEvent(new Event('visibilitychange')); true`)
    await isShown('the page is still seen')
    await run(
      `Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); true`,
    )
    await isHidden('another tab')
  })

  await suite.test('a finger shows it until it is lifted, slides off or scrolls, and opens no menu', async () => {
    await touching(async () => {
      await start()
      const eye = await middleOf('#eye')
      await touch('touchStart', [eye])
      await isShown('pressed')
      await touch('touchEnd', [])
      await isHidden('lifted')

      await start()
      await touch('touchStart', [{ x: eye.x + 36, y: eye.y }])
      await move({ x: eye.x + 46, y: eye.y }, 'finger')
      await isShown('at its edge, and a little beside it')
      await move({ x: eye.x + 200, y: eye.y }, 'finger')
      await isHidden('slid off')
      await touch('touchEnd', [])

      await start()
      await touch('touchStart', [eye])
      await isShown('pressed again')
      await touch('touchCancel', [])
      await isHidden('taken by the browser, to scroll')
    })
    /* Chrome says that it left the button too, which would do by itself. */
    await start()
    await run(`for (const type of ['pointerdown', 'pointercancel']) eye.dispatchEvent(new PointerEvent(type, { button: 0 })); true`)
    await isHidden('taken, and nothing else said')
    await start()
    assert.deepEqual(
      await run(
        `[getComputedStyle(eye).userSelect, getComputedStyle(eye).touchAction, eye.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))]`,
      ),
      ['none', 'manipulation', false],
    )
  })

  await suite.test('a copy made meanwhile says [REDACTED], wherever it is made from', async () => {
    await start()
    assert.equal(await copied(), null)
    await mouse('mousePressed', await middleOf('#eye'))
    assert.deepEqual(await copied(), { 'text/plain': '[REDACTED]' })
    await isShown('still held')
    await mouse('mouseReleased', await middleOf('#eye'))
    await isHidden('let go')
  })

  await suite.test('a site that adds a line of its own to what is copied gets [REDACTED] too', async () => {
    for (const [where, listen] of [
      ['its document', `document.addEventListener('copy', addLine)`],
      ['its window', `addEventListener('copy', addLine)`],
      ['its window, before anything else', `addEventListener('copy', addLine, true)`],
      ['its document, which keeps it to itself', `document.addEventListener('copy', (event) => { addLine(event); event.stopImmediatePropagation() }, true)`],
      ['its body', `document.body.oncopy = addLine`],
    ]) {
      await start()
      await run(`window.addLine = (event) => { event.preventDefault()
        for (const type of ['text/plain', 'text/html']) event.clipboardData.setData(type, value.textContent + ' | Read more at blog.example') }
        ${listen}; true`)
      await mouse('mousePressed', await middleOf('#eye'))
      await isShown(where)
      assert.deepEqual(await copied(), { 'text/plain': '[REDACTED]' }, where)
      await mouse('mouseReleased', await middleOf('#eye'))
      const line = '••• | Read more at blog.example'
      assert.deepEqual(await copied(), { 'text/plain': line, 'text/html': line }, where + ': its own again')
    }
  })

  await suite.test('a button taken off the page while held hides it, with what it is in or from a shadow tree', async () => {
    for (const [removal, why] of [
      [`eye.remove()`, 'the button alone'],
      [`document.querySelector('#x').after(value); document.querySelector('#x').replaceChildren()`, 'all that holds it'],
    ]) {
      await start()
      await mouse('mousePressed', await middleOf('#eye'))
      await isShown(why)
      await run(removal + '; true')
      await isHidden(why)
      await mouse('mouseReleased', { x: 1, y: 1 })
    }

    await start()
    await run(
      `const host = document.createElement('div'); host.id = 'host'; document.body.prepend(host); host.attachShadow({ mode: 'open' }).append(eye); true`,
    )
    await run(`eye.dispatchEvent(new PointerEvent('pointerdown', { button: 0 })); true`)
    await isShown('in a shadow tree')
    await run(`document.querySelector('#host').remove(); true`)
    await isHidden('its host is gone')
  })

  await suite.test('pressed in two ways at once, the first let go hides it, once', async () => {
    await start()
    await run(`eye.focus(); true`)
    await keyDown('Space')
    await mouse('mousePressed', await middleOf('#eye'))
    await isShown('both')
    await mouse('mouseReleased', await middleOf('#eye'))
    await isHidden('the mouse')
    await keyDown('Space', { autoRepeat: true })
    await keyUp('Space')
    await isHidden('the key')
  })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

test('browser: the header fields', { skip, timeout: 120000 }, async (suite) => {
  suite.beforeEach(plainBrowser)

  const start = async () => {
    await blankPage()
    await run(`window.rows = ROWS.headerRows({ ui: ${JSON.stringify(STRINGS.en)} })
      document.querySelector('#x').append(rows.el)
      window.write = (at, text) => { const input = rows.el.querySelectorAll('input:not([type=checkbox])')[at]; input.value = text; input.dispatchEvent(new Event('input', { bubbles: true })) }
      rows.set([]); true`)
  }
  const drawn = () =>
    run(`(() => { const add = rows.el.querySelector('.mcpi-header-add'), removes = [...rows.el.querySelectorAll('.mcpi-header-remove')]
      return { labels: [...rows.el.querySelectorAll('.mcpi-lab > span:first-child, .mcpi-lab > label')].map((label) => label.textContent), inputs: [...rows.el.querySelectorAll('input:not([type=checkbox])')].map((input) => [input.getAttribute('aria-label'), input.type, input.value, input.placeholder]), eyes: rows.el.querySelectorAll('.mcpi-eye').length, removes: removes.filter((remove) => !remove.hidden).length, add: add.textContent } })()`)
  const marks = () =>
    run(
      `[...rows.el.querySelectorAll('.mcpi-header-row')].map((row) => [[...row.querySelectorAll('.mcpi-header-empty:not([hidden])')].map((words) => words.textContent).join(), ...[...row.querySelectorAll('input:not([type=checkbox])')].map((input) => input.hasAttribute('aria-invalid'))])`,
    )

  await suite.test('with nothing given there is one Authorization row, which cannot be taken away', async () => {
    await start()
    assert.deepEqual(await drawn(), {
      labels: ['Header name', 'Header value'],
      inputs: [
        ['Header name', 'text', 'Authorization', ''],
        ['Header value', 'password', '', 'Bearer <token>'],
      ],
      eyes: 1,
      removes: 0,
      add: 'Add header',
    })
    await run(`write(0, 'X Key'); write(1, 'abc'); true`)
    assert.deepEqual(await marks(), [['', true, false]], 'marked, with no words of its own')
    assert.equal(await run(`rows.values()`), null)
    await run(`write(0, 'X-Key'); write(1, '한글'); true`)
    assert.deepEqual([await marks(), await run(`rows.values()`)], [[['', false, true]], null], 'a header cannot carry it')
    await run(`write(1, 'abc'); true`)
    assert.deepEqual(await run(`rows.values()`), { 'X-Key': 'abc' })
    await run(`rows.set([{ name: 'X-Team', asked: true }]); true`)
    assert.deepEqual([await marks(), await run(`rows.missing()`)], [[['Enter its value.', false, true]], ['X-Team']])
  })

  await suite.test("pressing the words of a value goes into its field, and the i after them is another button's", async () => {
    await blankPage()
    await run(`window.presses = 0
      const note = DOM.infoNote('Kept for this tab only.', ICONS.lineIcon)
      window.info = note[0]
      info.addEventListener('click', () => presses++)
      window.rows = ROWS.headerRows({ ui: ${JSON.stringify(STRINGS.en)}, tokenNote: note })
      document.querySelector('#x').append(rows.el)
      rows.set([{ name: 'X-One' }, { name: 'Authorization' }]); true`)
    assert.deepEqual(
      await run(
        `[...rows.el.querySelectorAll('.mcpi-lab')].map((lab) => (lab.matches('label') ? lab : lab.querySelector('label')).control === lab.querySelector('input'))`,
      ),
      [true, true, true, true],
    )
    for (const row of [1, 2]) {
      const words = await run(
        `(() => { const { left, top, height } = rows.el.querySelector('.mcpi-header-row:nth-child(${row}) .mcpi-lab:nth-child(2)').getBoundingClientRect(); return { x: left + 5, y: top + 7 } })()`,
      )
      for (const type of ['mousePressed', 'mouseReleased']) await mouse(type, words)
      assert.equal(await run(`document.activeElement === rows.el.querySelectorAll('.mcpi-header-row')[${row - 1}].querySelectorAll('input')[1]`), true)
    }
    assert.equal(await run(`document.activeElement.value`), 'Bearer <token>', 'and there its example waits')
    assert.equal(await run('presses'), 0)
    for (const type of ['mousePressed', 'mouseReleased']) await mouse(type, await middleOf('.mcpi-i'))
    assert.equal(await run('presses'), 1)
    assert.equal(
      await run(`rows.el.querySelector('.mcpi-header-row .mcpi-checked + .mcpi-info-note').hidden`),
      false,
      'its words are with the value it is about',
    )
  })

  await suite.test('on a phone the name of the only row is as wide as its value, and beside another row it makes room for the X', async () => {
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
    await start()
    const widths = () =>
      run(
        `[...rows.el.querySelectorAll('.mcpi-header-row:first-child .mcpi-lab > input, .mcpi-header-row:first-child .mcpi-checked')].map((input) => Math.round(input.getBoundingClientRect().width))`,
      )
    const [name, value] = await widths()
    assert.equal(name, value)
    await run(`rows.el.querySelector('.mcpi-header-add').click(); true`)
    assert.deepEqual(await widths(), [value - 42, value], 'the X is 36 wide, with 6 before it')
    await browser.send('Emulation.clearDeviceMetricsOverride')
  })

  await suite.test('what is wrong is told to a screen reader with the field it is about, until it is put right', async () => {
    await start()
    await run(`rows.set([{ name: 'X-Team', asked: true }, { name: 'X Key', value: 'abc' }]); true`)
    /* A name is one level deeper in the page than a value, so Chrome lists the values first. */
    assert.deepEqual(await told(), [
      ['Header value', 'true', 'Enter its value.'],
      ['Header value', 'false', ''],
      ['Header name', 'false', ''],
      ['Header name', 'true', ''],
    ])
    await run(`write(1, 'ops'); true`)
    assert.deepEqual((await told())[0], ['Header value', 'false', ''])
  })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

test('browser: the fields of an OAuth client', { skip, timeout: 120000 }, async (suite) => {
  suite.beforeEach(plainBrowser)

  for (const [lang, words] of [
    ['en', 'Enter its value.'],
    ['ko', '값을 넣으세요.'],
  ] as const)
    await suite.test(`a secret still to be typed is marked, and told to a screen reader with the words that ask for it (${lang})`, async () => {
      await blankPage()
      /* Two, as on the page: of the open server, and in the form that adds one. */
      await run(`window.fields = ['', 's3cret'].map((secret) => { const one = CLIENT.oauthClientFields({ ui: ${JSON.stringify(STRINGS[lang])}, redirectUrl: origin })
          one.set({ id: 'given', secret: true }, secret)
          document.querySelector('#x').append(one.el)
          return one })
        window.type = (at, text) => { const input = fields[at].el.querySelectorAll('input')[2]; input.value = text; input.dispatchEvent(new Event('input', { bubbles: true })) }; true`)
      const secrets = async () => (await told()).filter(([name]) => name === 'Client secret')
      /* Of each: whether its border has the color of the words, and whether they show. */
      const drawn = () =>
        run(`fields.map(({ el }) => { const reason = el.querySelector('.mcpi-header-empty')
          return [getComputedStyle(el.querySelectorAll('input')[2]).borderTopColor === getComputedStyle(reason).color, !reason.hidden] })`)
      const asked = ['Client secret', 'true', words]
      const typed = ['Client secret', 'false', '']
      const marked = [true, true]
      const plain = [false, false]
      assert.deepEqual(
        [await secrets(), await drawn()],
        [
          [asked, typed],
          [marked, plain],
        ],
      )
      await run(`type(0, 'mine'); type(1, ''); true`)
      assert.deepEqual(
        [await secrets(), await drawn()],
        [
          [typed, asked],
          [plain, marked],
        ],
      )
    })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

test('browser: the icons', { skip, timeout: 120000 }, async (suite) => {
  suite.beforeEach(plainBrowser)

  await suite.test('each is drawn with the same line, whole inside its square, and in the color of the text', async () => {
    await blankPage()
    const drawn = (await run(`Object.keys(ICONS.ICON_PATHS).map((name) => {
      const icon = ICONS.lineIcon(name, 24)
      document.querySelector('#x').append(icon)
      const box = icon.getBBox() /* the middle of the line, which is 1 wide on each side of it */
      const line = getComputedStyle(icon.firstChild)
      return { name, outside: box.x < 1 || box.y < 1 || box.x + box.width > 23 || box.y + box.height > 23, empty: !box.width && !box.height, line: [line.strokeWidth, line.strokeLinecap, line.fill, line.stroke === getComputedStyle(document.querySelector('#x')).color].join(' ') }
    })`)) as { name: string; outside: boolean; empty: boolean; line: string }[]
    assert.ok(drawn.length)
    assert.deepEqual(
      drawn.filter((icon) => icon.outside || icon.empty || icon.line !== '2px round none true'),
      [],
    )
  })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

test('browser: the folds of the inspector', { skip, timeout: 120000 }, async (suite) => {
  suite.beforeEach(plainBrowser)

  const FOLDS = {
    'more fields': '.mcpi-pane .mcpi-more:not(.mcpi-past)',
    history: '.mcpi-pane .mcpi-past',
    'the way to sign in, when adding': '.mcpi-add details',
    'client settings, when adding': '.mcpi-add .mcpi-oauth-client',
    'client settings': '.mcpi-auth .mcpi-oauth-client',
  }
  const pinned = () => [{ key: 'report', name: 'Report', url: mcp.base + '/report-mcp' }]
  const runReport = async () => {
    await run(`$t.pick('report'); $t.set($t.field('city'), 'Seoul'); $t.run(); true`)
    await browser.until(`document.querySelector('.mcpi-pane .mcpi-past')?.hidden === false`)
  }

  for (const lang of ['en', 'ko'] as const) {
    const ui = STRINGS[lang]
    const words = [fillWords(ui.moreParams, { v: 3 }), fillWords(ui.past, { v: 1 }), ui.authLabel, ui.clientSettings, ui.clientSettings]
    await suite.test(`they look the same, with a mouse and with a finger (${lang})`, async () => {
      await mount({ lang, storagePrefix: 'folds-' + lang, servers: pinned() })
      await runReport()
      await run(
        `document.querySelector('.mcpi-auth').hidden = false; $t.set(document.querySelector('.mcpi-add-auth'), 'oauth'); document.querySelector('.mcpi-add details').open = true; true`,
      )
      const summaries = () =>
        run(`${JSON.stringify(Object.values(FOLDS))}.map((fold) => { const summary = document.querySelector(fold + ' > summary'), style = getComputedStyle(summary), arrow = getComputedStyle(summary, '::after')
          return [summary.parentElement.classList.contains('mcpi-fold'), [...summary.querySelectorAll('.mcpi-fold-words, .mcpi-fold-state')].map((part) => part.textContent).join(''), summary.offsetHeight, style.fontSize, style.fontWeight, style.color === getComputedStyle(document.querySelector('.mcpi-lab > span')).color, arrow.borderBottomWidth, new DOMMatrix(arrow.transform).a < 0 === summary.parentElement.open] })`)
      const drawn = (height: number) => words.map((word) => [true, word, height, '12.48px', '600', true, '2px', true])
      assert.deepEqual(await summaries(), drawn(36), 'the arrow of each goes by its own fold, inside an open one too')
      await touching(async () => assert.deepEqual(await summaries(), drawn(44)))
      await run(`inst.destroy(); true`)
    })
  }

  await suite.test('more fields, opened by the person, stay open when an earlier run is put back', async () => {
    await mount({ storagePrefix: 'folds-stay', servers: pinned() })
    await runReport()
    const more = `document.querySelector('${FOLDS['more fields']}')`
    const putBack = () => run(`document.querySelector('.mcpi-past-row').click(); [$t.field('city').value, ${more}.open]`)
    assert.deepEqual(await putBack(), ['Seoul', false])
    await run(`${more}.querySelector('summary').click(); $t.set($t.field('note'), 'for the noon news'); true`)
    assert.deepEqual(await putBack(), ['Seoul', true])
    assert.equal(await run(`$t.field('note').value`), '')
    /* A run with one of them opens it for whoever left it closed. */
    await run(`${more}.querySelector('summary').click(); $t.set($t.field('note'), 'noon'); $t.run(); true`)
    await browser.until(`document.querySelectorAll('.mcpi-past-row').length === 2`)
    assert.equal(await run(`${more}.open`), false)
    assert.deepEqual(await putBack(), ['Seoul', true])
    assert.equal(await run(`$t.field('note').value`), 'noon')
    await run(`inst.destroy(); true`)
  })

  await suite.test("a tool's field for JSON gets no help of a phone either", async () => {
    await mount({ history: false, servers: pinned() })
    await run(`$t.pick('place'); true`)
    assert.deepEqual(await run(`['spellcheck', 'autocapitalize', 'autocorrect'].map((name) => $t.field('at').getAttribute(name))`), ['false', 'off', 'off'])
    await run(`inst.destroy(); true`)
  })

  await suite.test('client settings stay as the person left them, until another server is opened', async () => {
    await blankPage()
    const mine = ['one', 'two'].map((name) => ({ url: mcp.base + '/token?' + name, name, authHeaders: ['x-test-key'] }))
    await run(`localStorage.setItem('folds-mine:v2', ${JSON.stringify(JSON.stringify({ mine, recent: [] }))}); true`)
    await mount({ storagePrefix: 'folds-mine', servers: pinned() })
    const openServer = async (name: string) => {
      await run(`[...document.querySelectorAll('.mcpi-server')].find((card) => card.textContent.includes('${name}')).click(); true`)
      await browser.until(`$t.status() === 'Sign-in needed'`)
    }
    const client = `document.querySelector('${FOLDS['client settings']}')`
    await openServer('one')
    assert.equal(await run(`${client}.open`), false)
    await run(`${client}.querySelector('summary').click(); true`)
    /* Typed and taken out again: the server has another client each time, and is drawn again. */
    for (const clientId of ['made-before', ''])
      await run(
        `(() => { const [field] = ${client}.querySelectorAll('input'); field.focus(); $t.set(field, '${clientId}'); field.blur(); document.querySelector('.mcpi-top-actions .mcpi-btn:last-child').click() })()`,
      )
    await browser.until(`$t.status() === 'Sign-in needed'`)
    assert.equal(await run(`${client}.open`), true, 'the same server')
    await openServer('two')
    assert.equal(await run(`${client}.open`), false, 'another one')
    await run(`inst.destroy(); localStorage.clear(); true`)
  })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

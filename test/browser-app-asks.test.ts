/*
 * What a tool's screen (MCP Apps) asks the page to do, in a real browser, on what test/support/browser-harness.ts starts: to open a link,
 * to run a tool, to have the keyboard, and what is no message at all. The tools with a screen are in test/support/app-screens.ts, and how
 * a screen opens and goes is in browser-apps.test.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { frameAskedWith, linksOpened, screenRows, screenServers, windowIn } from './support/app-screens.ts'
import { browser, mcp, mount, origin, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'

useBrowser(screenServers)

test("browser: what a tool's screen asks the page to do", { skip, timeout: 240000 }, async (suite) => {
  suite.beforeEach(plainBrowser)
  const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
  const app = `document.querySelector('.mcpi-pane .mcpi-app')`
  const frame = `${app}.querySelector('iframe')`
  const box = `${app}.querySelector('.mcpi-app-ask .mcpi-ask')`
  const opener = `${box}.querySelector('.mcpi-ask-open')`
  const boxText = (part: string) => `${box}.querySelector('${part}')?.textContent`
  const warning = `${app}.querySelector('.mcpi-app-said.is-warn')`
  const link = 'https://weather.example/seoul/hourly?day=fri'
  /*
   * In the page: drive() has the screen ask for something and keeps its answer by a tag, and every press on Open is written down as
   * the page left it (where it goes, or 'held back'), and then goes nowhere. clock, when a step sets it, is the page's time, and madeAt
   * the time a press was made, when that is earlier.
   */
  const SPIES = `window.clock = null; window.madeAt = null; const pageNow = performance.now.bind(performance); performance.now = () => (clock == null ? pageNow() : clock)
    Object.defineProperty(Event.prototype, 'timeStamp', { get: () => (madeAt == null ? performance.now() : madeAt) })
    window.answers = {}; window.pressed = []; window.started = 0; window.replies = []; window.widths = []; window.heardFrom = null; window.formSaid = []; window.keysHere = ''; window.keysInScreen = ''; window.isOver = false
    window.drive = (tag, method, params) => { ${windowIn(frame)}.postMessage({ jsonrpc: '2.0', method: 'test/ask', params: { tag, method, params } }, '*'); return true }
    window.addEventListener('message', ({ data }) => { if (data && data.test === 'answer') answers[data.tag] = data.answer.error || data.answer.result; if (data && data.test === 'started') started++; if (data && data.test === 'heard') heardFrom = data.from; if (data && data.test === 'form') formSaid.push(data.said); if (data && data.test === 'reply') replies.push(data.reply); if (data && data.test === 'key') keysInScreen += data.key; if (data && data.test === 'over') isOver = true; if (data && data.test === 'width') widths.push([data.told, data.has]) })
    window.addEventListener('keydown', ({ key }) => { keysHere += key }, true)
    for (const type of ['click', 'auxclick']) window.addEventListener(type, (event) => {
      const link = event.target.closest('a.mcpi-ask-open')
      if (!link || window.letOpen) return
      pressed.push(event.defaultPrevented ? 'held back' : [link.href, link.target, link.rel].join(' '))
      event.preventDefault()
    }); true`
  const openDriven = async (options: Record<string, unknown> = {}, before = 'true') => {
    await mount({ servers: [{ key: 'app', name: 'Screens', url: mcp.base + '/app-mcp' }], lang: 'en', appFrame: '/mcp-app-frame.html', ...options })
    await browser.run(`${before}; ${SPIES}; $t.pick('driven_screen'); $t.run(); true`)
    await browser.until(`started === 1`)
  }
  const askLink = async (tag: string, url: unknown = link) => {
    await browser.run(`drive('${tag}', 'ui/open-link', ${JSON.stringify({ url })})`)
  }
  const answerTo = (tag: string) => browser.until(`answers['${tag}'] && JSON.stringify(answers['${tag}'])`)
  /* The screen in sight is there once it answers. How many have started does not say so: Safari starts one over when it is put away. */
  const untilUp = (tag: string) => browser.until(`answers['${tag}'] || (drive('${tag}', 'ping'), false)`)
  const decline = () => browser.run(`$t.button('Decline', ${box}).click(); true`)
  /* A real press, with what happens in the page between down and up. */
  const mouse = async (selector: string, button = 'left', between = 'true') => {
    const [left, top] = await browser.run(
      `(() => { const at = ${selector}.getBoundingClientRect(); return [at.left + at.width / 2, at.top + at.height / 2] })()`,
    )
    await browser.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: left, y: top, button, clickCount: 1 })
    await browser.run(between)
    await browser.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: left, y: top, button, clickCount: 1 })
  }
  /* Presses on a screen until it has the keyboard. The mouse reaches it only once the browser has drawn it where it is. */
  const pressScreen = async (screen = frame) => {
    await browser.run(`isOver = false; ${screen}.scrollIntoView({ block: 'center' }); true`)
    const at = await browser.run(`(() => { const at = ${screen}.getBoundingClientRect(); return { x: at.left + at.width / 2, y: at.top + at.height / 2 } })()`)
    for (let times = 0; times < 100 && !(await browser.run('isOver')); times++) {
      await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x + (times % 9), y: at.y })
      await pause(100)
    }
    for (let presses = 0; presses < 2; presses++) {
      await mouse(screen)
      await pause(100)
    }
    await browser.until(`${screen}.getRootNode().activeElement === ${screen}`)
  }
  const key = (type: 'keyDown' | 'keyUp', name: string, more: Record<string, unknown> = {}) =>
    browser.send('Input.dispatchKeyEvent', {
      type,
      key: name,
      code: name,
      windowsVirtualKeyCode: name === 'Enter' ? 13 : 9,
      ...(name === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}),
      ...more,
    })
  /* Real keys, one for each letter, and who got them: the page, the screen. */
  const typed = async (letters: string) => {
    await browser.run(`keysHere = ''; keysInScreen = ''; true`)
    for (const letter of letters) {
      const code = { code: 'Key' + letter.toUpperCase(), windowsVirtualKeyCode: letter.toUpperCase().charCodeAt(0) }
      await key('keyDown', letter, { ...code, text: letter })
      await key('keyUp', letter, code)
    }
    await browser.until(`(keysHere + keysInScreen).length >= ${letters.length}`)
    return browser.run('[keysHere, keysInScreen]')
  }
  /*
   * Has a screen take the keyboard, and waits until the page has seen it go and has given it back. Of one that goes from one screen to
   * another the page hears nothing. A browser that refuses a screen the keyboard leaves it where it is.
   */
  const takeKeyboard = async (screen = frame, how = 'test/window') => {
    const holds = `${screen} && ${screen}.getRootNode().activeElement === ${screen}`
    await browser.run(`{
      const went = () => ${holds} && (window.$went = true)
      const looking = setInterval(went, 5)
      window.$went = false
      addEventListener('blur', went)
      setTimeout(() => { clearInterval(looking); removeEventListener('blur', went) }, 3000)
      ${windowIn(screen)}.postMessage({ jsonrpc: '2.0', method: '${how}' }, '*')
    } true`)
    await browser.until('$went', 2500).catch(() => {})
    await browser.until(`!(${holds})`)
  }
  const toScreen = (method: string, params?: unknown) =>
    browser.run(`${windowIn(frame)}.postMessage(${JSON.stringify({ jsonrpc: '2.0', method, params })}, '*'); true`)
  /* The next time the page is drawn, with all that runs then. */
  const drawn = () => browser.run(`new Promise((done) => requestAnimationFrame(() => setTimeout(done, 0, true)))`)
  /* The page is drawn as it is now, and then its time goes on by this much, drawn on the way. A long step at once would be a page that stood still. */
  const later = async (ms: number) => {
    await browser.run('clock ??= pageNow(); true')
    await drawn()
    for (let left = ms; left > 0; left -= 400) {
      await browser.run(`clock += ${Math.min(left, 400)}; true`)
      await drawn()
    }
  }
  /* The wait before a press on Open counts, and a little more. */
  const settle = () => later(600)

  await suite.test('a link: asked in a box above the screen, which is dimmed and out of reach, and nothing opens until Open is pressed', async () => {
    await openDriven()
    /*
     * A screen that was pressed has the keyboard, and can take it again with a focus() of its own, which is what the box has to take
     * back below. Chrome lets a frame do that once it was pressed twice (159), an older one at any time (156).
     */
    await pressScreen()
    assert.deepEqual(await typed('x'), ['', 'x'], 'the screen has the keyboard')
    await askLink('first')
    await browser.until(box)
    assert.equal(await browser.run(`document.activeElement === ${box}`), true, 'the box takes the keyboard from the screen that had it')
    assert.equal(await browser.run(boxText('.mcpi-label')), 'The screen asks')
    assert.equal(await browser.run(boxText('.mcpi-ask-msg')), 'This screen wants to open a link.')
    assert.equal(await browser.run(boxText('.mcpi-ask-url')), link)
    assert.equal(await browser.run(boxText('.mcpi-ask-url b')), 'weather.example')
    assert.equal(await browser.run(boxText('.mcpi-ask-note')), 'Press Open to open it in a new tab.')
    assert.deepEqual(
      await browser.run(`[...${box}.querySelectorAll('.mcpi-actions > *')].map((part) => [part.tagName, part.textContent, !!part.querySelector('svg')])`),
      [
        ['A', 'Open', true],
        ['BUTTON', 'Decline', true],
      ],
    )
    assert.deepEqual(await browser.run(`['href', 'target', 'rel'].map((name) => ${opener}.getAttribute(name))`), [link, '_blank', 'noopener noreferrer'])
    assert.equal(await browser.run(`${box}.querySelectorAll('.is-warn').length`), 0, 'nothing to warn about')
    /* Between the bar and the frame, read out when it comes, and named for a screen reader. */
    assert.equal(await browser.run(`${box}.parentElement.previousElementSibling.className`), 'mcpi-app-bar')
    assert.equal(await browser.run(`${box}.getBoundingClientRect().bottom <= ${frame}.getBoundingClientRect().top`), true)
    assert.equal(await browser.run(`${box}.parentElement.getAttribute('aria-live')`), 'polite')
    assert.deepEqual(await browser.run(`['role', 'aria-label'].map((name) => ${box}.getAttribute(name))`), ['group', 'The screen asks'])
    assert.equal(await browser.run(`getComputedStyle(${frame}.parentElement).opacity`), '0.4')
    assert.equal(await browser.run(`${frame}.closest('[inert]') === ${frame}.parentElement`), true)
    assert.equal(
      await browser.run(`(() => { const at = ${frame}.getBoundingClientRect(); return document.elementFromPoint(at.left + 20, at.top + 10) === ${frame} })()`),
      false,
      'the pointer does not reach the screen',
    )
    /* The screen cannot take the keyboard back while it asks: it tries, as it did above, and the box has it again. */
    await takeKeyboard(frame, 'test/focus')
    assert.equal(await browser.run(`document.activeElement === ${box}`), true)
    /* By real keys as well: a page can name the box as what has the keyboard while they still go to the screen. */
    assert.deepEqual(await typed('abc'), ['abc', ''])
    /* On Decline by keys, it stays there when the screen tries again. */
    await browser.run(`$t.button('Decline', ${box}).focus(); true`)
    await takeKeyboard()
    assert.deepEqual(await typed('d'), ['d', ''])
    assert.equal(await browser.run(`document.activeElement === $t.button('Decline', ${box})`), true)
    /* One question at a time: another one is refused at once, and the first stays. */
    await askLink('second', 'https://other.example/')
    assert.equal(await answerTo('second'), '{"isError":true}')
    assert.equal(await browser.run(boxText('.mcpi-ask-url')), link)
    assert.equal(await browser.run(`${warning}.hidden`), true)
    assert.equal(await browser.run(`answers.first`), undefined)
    assert.equal(await browser.run(`performance.getEntriesByType('resource').some((entry) => entry.name.includes('weather.example'))`), false)
    /* Decline counts at once. */
    await decline()
    assert.equal(await answerTo('first'), '{"isError":true}')
    assert.equal(await browser.run(box), null)
    assert.equal(await browser.run(`!!${frame}.closest('[inert]') || getComputedStyle(${frame}.parentElement).opacity !== '1'`), false)
    assert.equal(await browser.run(`document.activeElement === ${frame}`), true, 'the keyboard is back with the screen that asked')
    assert.deepEqual(await typed('e'), ['', 'e'], 'by real keys too')
    assert.deepEqual(await browser.run('pressed'), [])
  })

  await suite.test('Open: a press within half a second of the box is held back and starts the wait again, and then it opens', async () => {
    await browser.run('window.clock = 1000; true')
    await askLink('early')
    await browser.until(box)
    await mouse(opener)
    assert.deepEqual(await browser.run('pressed'), ['held back'])
    /* 400 ms after the box and again 400 ms after that: each less than half a second from the press before. */
    for (let i = 0; i < 2; i++) {
      await browser.run('clock += 400; true')
      await mouse(opener)
    }
    assert.deepEqual(await browser.run('pressed'), ['held back', 'held back', 'held back'])
    /* Pressed down too early and let go in time: the press began before the box could be read. */
    await browser.run('clock += 499; true')
    await mouse(opener, 'left', 'clock += 10')
    assert.deepEqual(await browser.run('pressed'), ['held back', 'held back', 'held back', 'held back'])
    assert.equal(await browser.run(`!!${box} && answers.early === undefined`), true, 'the question stays open')
    await browser.run('clock += 500; true')
    await mouse(opener)
    assert.equal(await answerTo('early'), '{}')
    assert.deepEqual(await browser.run('pressed.pop()'), link + ' _blank noopener noreferrer')
    assert.equal(await browser.run(box), null)
    /* The middle button opens it as well, and waits as well. */
    await browser.run('pressed.length = 0; true')
    await askLink('middle')
    await browser.until(box)
    await mouse(opener, 'middle')
    assert.deepEqual(await browser.run('pressed'), ['held back'])
    await browser.run('clock += 500; true')
    await mouse(opener, 'middle')
    assert.equal(await answerTo('middle'), '{}')
    assert.deepEqual(await browser.run('pressed'), ['held back', link + ' _blank noopener noreferrer'])
    /* Decline has no wait. */
    await askLink('no')
    await browser.until(box)
    await decline()
    assert.equal(await answerTo('no'), '{"isError":true}')
  })

  await suite.test('a box that moves under the pointer: the wait starts again', async () => {
    const shift = (margin: string, then = 'true') => browser.run(`${app}.style.marginTop = '${margin}'; ${then}; true`)
    for (const [how, margin] of [
      ['far', '60px'],
      ['a little', '3px'],
    ]) {
      await browser.run('pressed.length = 0; answers = {}; true')
      await askLink('moved')
      await browser.until(box)
      await later(2000)
      /* What is above the screen grows, and a press comes with it: in the same turn, before the page is drawn again. */
      await shift(margin, `${opener}.click()`)
      assert.deepEqual(await browser.run('pressed'), ['held back'], how)
      await later(2000)
      /* It moves with no press: the page notices as it is drawn. */
      await shift('')
      await later(499)
      await mouse(opener)
      assert.deepEqual(await browser.run('pressed'), ['held back', 'held back'], how)
      await later(500)
      await mouse(opener)
      assert.equal(await answerTo('moved'), '{}', how)
    }
    /* A box that shakes is held off for ten seconds in all, and no more. One that then goes far has a whole wait again. */
    const shake = async () => {
      /* Each move comes before the wait of the last one is over. A step of more than 500 ms would be a page that stood still. */
      for (let i = 0; i < 24; i++) {
        await shift(i % 2 ? '' : '3px', 'clock += 480')
        await drawn()
      }
    }
    await browser.run('pressed.length = 0; true')
    await askLink('shaken')
    await browser.until(box)
    await shake()
    await shift('3px', `${opener}.click()`)
    assert.equal(await answerTo('shaken'), '{}')
    await browser.run('pressed.length = 0; true')
    await askLink('then far')
    await browser.until(box)
    await shake()
    await shift('60px', `${opener}.click()`)
    assert.deepEqual(await browser.run('pressed'), ['held back'])
    await later(499)
    await browser.run(`${opener}.click(); true`)
    assert.deepEqual(await browser.run('pressed'), ['held back', 'held back'])
    await later(500)
    await browser.run(`${opener}.click(); true`)
    assert.equal(await answerTo('then far'), '{}')
    await shift('')
  })

  await suite.test(
    'a box out of sight: the wait begins once it is seen, in a tab that comes to the front, from under a popup, on a page that was busy',
    async () => {
      /* A real press right now, which has to be held back, and one after the wait, which opens it. */
      const heldBackThenOpens = async (when: string) => {
        await mouse(opener)
        assert.deepEqual(await browser.run('pressed'), ['held back'], when)
        await later(500)
        await mouse(opener)
        assert.deepEqual(await browser.run('pressed'), ['held back', link + ' _blank noopener noreferrer'], when)
        assert.equal(await browser.run(box), null, when)
        await browser.run('pressed.length = 0; true')
      }
      const page = (await browser.send('Target.getTargets')).targetInfos.find(
        (target: { type: string; url: string }) => target.type === 'page' && target.url.includes('/lib.html'),
      )
      const other = await browser.send('Target.createTarget', { url: 'about:blank' })
      const toFront = async (tab: { targetId: string }) => {
        await browser.send('Target.activateTarget', { targetId: tab.targetId })
        await browser.until(`document.hidden === ${tab === other}`, 20000)
      }
      try {
        await browser.run('pressed.length = 0; clock = pageNow(); true')
        await toFront(other)
        /* Asked in the screen's name: behind, its own process can stand still for seconds. */
        await browser.run(
          `${frame}.contentWindow.dispatchEvent(new MessageEvent('message', { source: ${windowIn(frame)}, data: { jsonrpc: '2.0', id: 'behind', method: 'ui/open-link', params: { url: '${link}' } } })); true`,
        )
        await browser.until(box)
        await browser.run('clock += 300; true')
        await toFront(page)
        await browser.run('clock += 300; true')
        await heldBackThenOpens('asked behind')
        await askLink('left and back')
        await browser.until(box)
        await later(2000)
        await toFront(other)
        await browser.run('clock += 5000; true')
        await toFront(page)
        await heldBackThenOpens('left and back')
      } finally {
        /* Behind, the page is not drawn, and every step after this one would wait for that. */
        await browser.send('Target.activateTarget', { targetId: page.targetId })
        await browser.send('Target.closeTarget', { targetId: other.targetId })
      }
      /* Asked while the Share popup is over the page, which then closes. */
      await browser.run(`document.querySelector('.mcpi-card-share').click(); true`)
      await browser.until(`document.querySelector('dialog[open]')`)
      await askLink('under a popup')
      await browser.until(box)
      await later(2000)
      await browser.run(`document.querySelector('dialog[open]').close(); true`)
      await heldBackThenOpens('under a popup')
      /* Pressed 450 ms after the box came. The page was busy, and hears of it only after the half second. */
      await askLink('busy')
      await browser.until(box)
      await later(400)
      await browser.run('madeAt = clock + 50; clock += 300; true')
      await mouse(opener)
      assert.deepEqual(await browser.run('pressed'), ['held back'])
      await browser.run('madeAt = null; true')
      await later(500)
      await mouse(opener)
      assert.equal(await answerTo('busy'), '{}')
    },
  )

  await suite.test('the keyboard: it goes to the box and not to Open, a held Enter opens nothing, and it goes back to the screen', async () => {
    await browser.run(`pressed.length = 0; ${frame}.focus(); true`)
    await askLink('keys')
    await browser.until(box)
    assert.equal(await browser.run(`document.activeElement === ${box}`), true)
    await settle()
    /* Enter held since before Open had the keyboard. Chrome opens nothing on a repeat by itself, other browsers do, so it has to be held back here. */
    await browser.run(
      `${opener}.focus(); window.repeats = []; window.addEventListener('keydown', (event) => event.repeat && repeats.push(event.defaultPrevented)); true`,
    )
    for (let i = 0; i < 5; i++) await key('keyDown', 'Enter', { autoRepeat: true })
    await key('keyUp', 'Enter')
    assert.deepEqual(await browser.run('pressed'), [])
    assert.deepEqual(await browser.run('repeats'), [true, true, true, true, true])
    assert.equal(await browser.run(`!!${box}`), true)
    /* Tab goes from Open to Decline and not into the screen. */
    await key('keyDown', 'Tab')
    await key('keyUp', 'Tab')
    assert.equal(await browser.run(`document.activeElement.textContent`), 'Decline')
    await browser.run(`${opener}.focus(); true`)
    await settle()
    await key('keyDown', 'Enter')
    await key('keyUp', 'Enter')
    assert.equal(await answerTo('keys'), '{}')
    assert.deepEqual(await browser.run('pressed'), [link + ' _blank noopener noreferrer'])
    assert.equal(await browser.run(`document.activeElement === ${frame}`), true)
    /* A question that comes while the keyboard is somewhere else on the page leaves it there. */
    await browser.run(`document.querySelector('.mcpi-pane .mcpi-run').focus(); true`)
    await askLink('elsewhere')
    await browser.until(box)
    assert.equal(await browser.run(`document.activeElement === document.querySelector('.mcpi-pane .mcpi-run')`), true)
    await decline()
    await answerTo('elsewhere')
    assert.equal(await browser.run(`document.activeElement === document.querySelector('.mcpi-pane .mcpi-run')`), true)
    /* Someone typing in the screen looks up late: the Tab and the Enter that would have sent a form there open nothing. */
    await browser.run(`pressed.length = 0; ${frame}.focus(); true`)
    await askLink('typed on')
    await browser.until(box)
    await later(2000)
    for (const name of ['Tab', 'Enter']) {
      await key('keyDown', name)
      await key('keyUp', name)
    }
    assert.equal(await browser.run(`document.activeElement === ${opener}`), true)
    await later(499)
    await key('keyDown', 'Enter')
    await key('keyUp', 'Enter')
    assert.deepEqual(await browser.run('[pressed.length, "typed on" in answers]'), [0, false])
    await later(500)
    await key('keyDown', 'Enter')
    await key('keyUp', 'Enter')
    assert.equal(await answerTo('typed on'), '{}')
    /* Open had the keyboard, and the person has gone on in a field of the page: a screen that takes it there gets it back to that field. */
    await browser.run(`document.body.prepend(Object.assign(document.createElement('input'), { id: 'note' })); true`)
    await pressScreen()
    await askLink('in a field')
    await browser.until(box)
    await browser.run(`${opener}.focus(); document.getElementById('note').focus(); true`)
    await takeKeyboard()
    assert.deepEqual(await typed('ok'), ['ok', ''])
    assert.equal(await browser.run(`document.getElementById('note').value`), 'ok')
    await browser.run(`document.getElementById('note').remove(); true`)
    await decline()
  })

  await suite.test('three declines in a row: the screen is not asked about again until it is opened again', async () => {
    await openDriven()
    const declineOne = async (tag: string) => {
      await askLink(tag)
      await browser.until(box)
      await decline()
      assert.equal(await answerTo(tag), '{"isError":true}')
    }
    await declineOne('no 1')
    await declineOne('no 2')
    /* An Open between them starts the count again. */
    await askLink('yes')
    await browser.until(box)
    await settle()
    await browser.run(`${opener}.click(); true`)
    assert.equal(await answerTo('yes'), '{}')
    await declineOne('no 3')
    await declineOne('no 4')
    assert.equal(await browser.run(`${warning}.hidden`), true)
    await declineOne('no 5')
    const stopped = 'Links from this screen are now blocked without asking. You declined 3 in a row. Open the screen again to be asked again.'
    assert.equal(await browser.run(`!${warning}.hidden && ${warning}.querySelector('span').textContent`), stopped)
    assert.equal(await browser.run(`${warning}.getBoundingClientRect().top >= ${frame}.getBoundingClientRect().bottom`), true, 'under the frame')
    /* Closed by its X, and back when the screen tries again. */
    await browser.run(`${warning}.querySelector('button').click(); true`)
    assert.equal(await browser.run(`${warning}.hidden`), true)
    await askLink('blocked')
    assert.equal(await answerTo('blocked'), '{"isError":true}')
    assert.equal(await browser.run(box), null)
    assert.equal(await browser.run(`!${warning}.hidden && ${warning}.querySelector('span').textContent`), stopped)
    /* Open again: asked again, and the line is gone. */
    await browser.run(`${app}.querySelector('.mcpi-app-bar button').click(); true`)
    await browser.until(`started === 2`)
    assert.equal(await browser.run(`${warning}.hidden`), true)
    await askLink('anew')
    await browser.until(box)
    await decline()
  })

  await suite.test('an address that is not opened: no question, and a line under the frame with the address, without its password and cut short', async () => {
    await openDriven()
    const lead = 'A link the screen tried to open was blocked. Only an https address can be opened: '
    const long = 'http://weather.example/' + 'a'.repeat(500)
    for (const [url, shown] of [
      ['http://weather.example/seoul/hourly', 'http://weather.example/seoul/hourly'],
      ['http://user:hunter2@weather.example/x', 'http://weather.example/x'],
      ['http://user:hunter2@', 'http://'],
      ['http://192.168.0.1/admin', 'http://192.168.0.1/admin'],
      ['http://localhost.weather.example/', 'http://localhost.weather.example/'],
      ['javascript:alert(1)', 'javascript:alert(1)'],
      ['/seoul/hourly', '/seoul/hourly'],
      ['weather.example/\u202ebackwards', 'weather.example/backwards'],
      [long, long.slice(0, 200) + '…'],
    ]) {
      await browser.run(`clock ??= pageNow(); clock += 5000; ${warning}.hidden = true; answers = {}; true`)
      await askLink('bad', url)
      assert.equal(await answerTo('bad'), '{"isError":true}', url)
      assert.equal(await browser.run(box), null)
      assert.equal(await browser.run(`!${warning}.hidden && ${warning}.querySelector('span').textContent`), lead + shown)
      assert.equal(await browser.run(`${warning}.getAttribute('aria-live')`), 'polite')
    }
    assert.equal(await browser.run(`${warning}.querySelector('button').title`), 'Close')
    /* Another one right after it is shown and not read out. */
    await browser.run(`clock += 4999; answers = {}; true`)
    await askLink('bad', 'http://weather.example/again')
    await answerTo('bad')
    assert.equal(await browser.run(`${warning}.querySelector('span').textContent`), lead + 'http://weather.example/again')
    assert.equal(await browser.run(`${warning}.getAttribute('aria-live')`), 'off')
    /* All of its words in the warning color, in light and dark: on a page that goes by the computer, as the inspector goes by its page. */
    await browser.run(`document.documentElement.style.colorScheme = 'light dark'; true`)
    for (const [scheme, warn] of [
      ['light', 'rgb(161, 92, 0)'],
      ['dark', 'rgb(240, 179, 90)'],
    ]) {
      await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] })
      await browser.until(`document.querySelector('.mcpi').dataset.mcpiTheme === '${scheme}'`)
      assert.deepEqual(
        await browser.run(`[${warning}, ${warning}.querySelector('.mcpi-app-said-who')].map((part) => getComputedStyle(part).color)`),
        [warn, warn],
        scheme,
      )
    }
    await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] })
    await browser.run(`document.documentElement.style.colorScheme = ''; true`)
    await browser.until(`document.querySelector('.mcpi').dataset.mcpiTheme === 'light'`)
    /* These do not count as declined: the next good one is asked. A request with no address at all is an error. */
    await askLink('none', '')
    assert.match(await answerTo('none'), /-32602.*The link has no address/)
    await askLink('number', 7)
    assert.match(await answerTo('number'), /-32602/)
    await browser.run('answers = {}; true')
    await askLink('good', 'http://127.0.0.1:8080/here')
    await browser.until(box)
    assert.equal(await browser.run(boxText('.mcpi-ask-url b')), '127.0.0.1:8080', 'http on this computer')
    await decline()
    /* A name before @, and letters from outside a to z: both said in the box. */
    await askLink('odd', 'https://weather.example@аpple.example/login')
    await browser.until(`${box}?.querySelector('.mcpi-ask-named')`)
    assert.equal(await browser.run(boxText('.mcpi-ask-url b')), 'xn--pple-43d.example')
    assert.equal(await browser.run(boxText('.mcpi-ask-named')), 'The part before @ is not the site. This opens xn--pple-43d.example.')
    assert.equal(
      await browser.run(boxText('.mcpi-ask-punycode')),
      "The part with xn-- stands for letters from outside a to z. They can look like another site's name.",
    )
    await decline()
  })

  /* The links a screen asked for, as Debug has them, the oldest first: what became of each, and the reason its row gives once it is open. */
  const linkRows = async (): Promise<[string, string][]> => {
    await browser.run(`document.querySelector('.mcpi-tab:last-child').click(); document.querySelector('.mcpi-dbg-pill[data-filter=app]').click(); true`)
    const rows = `[...document.querySelectorAll('.mcpi-dbg-row')].filter((row) => row.querySelector('code').textContent.includes('ui/open-link')).reverse()`
    await browser.run(`for (const row of ${rows}) if (!row.open) row.querySelector('summary').click(); true`)
    await browser.until(`${rows}.every((row) => row.querySelector('.mcpi-dbg-part'))`)
    return browser.run(
      `${rows}.map((row) => [row.querySelector('code').nextElementSibling.textContent, row.querySelector('.mcpi-dbg-hint')?.textContent.trim()])`,
    )
  }

  await suite.test('Debug says why a link was refused, and the log too, in English and in Korean', async () => {
    for (const [lang, refused, whys] of [
      [
        'en',
        'refused',
        {
          asking: 'Refused without asking: another link was waiting for your answer.',
          declined: 'You declined this link.',
          blocked: 'Blocked without asking: only an https address, or http on this computer, can be opened.',
          stopped: 'Refused without asking: you declined 3 in a row. Open the screen again to be asked again.',
          gone: 'Refused without an answer: the screen was closed or left, or it started over, or its connection ended.',
        },
      ],
      [
        'ko',
        '거절',
        {
          asking: '묻지 않고 거절했어요. 다른 링크가 답을 기다리고 있었어요.',
          declined: '이 링크를 거절했어요.',
          blocked: '묻지 않고 막았어요. https 주소와 이 컴퓨터의 http 주소만 열 수 있어요.',
          stopped: '묻지 않고 거절했어요. 거절이 3번 이어졌어요. 화면을 다시 열면 풀려요.',
          gone: '답하기 전에 화면이 닫혔거나 바뀌었거나, 연결이 끊겨서 거절로 답했어요.',
        },
      ],
    ] as const) {
      await openDriven({ lang })
      const refusedLink = async (tag: string, url = link) => {
        await askLink(tag, url)
        assert.equal(await answerTo(tag), '{"isError":true}', 'the screen is not told why')
      }
      const declineOne = async (tag: string) => {
        if (tag !== 'first') await askLink(tag)
        await browser.until(box)
        await browser.run(`${box}.querySelector('.mcpi-actions button').click(); true`)
        await answerTo(tag)
      }
      await askLink('first')
      await browser.until(box)
      await refusedLink('second')
      await declineOne('first')
      await refusedLink('http', 'http://weather.example/')
      await declineOne('two')
      await declineOne('three')
      await refusedLink('four')
      await browser.run(`${app}.querySelector('.mcpi-app-bar button').click(); true`)
      await browser.until(`started === 2`)
      await askLink('last')
      await browser.until(box)
      await browser.run(`${app}.querySelectorAll('.mcpi-app-bar button')[1].click(); true`)
      await answerTo('last')
      const reasons = ['declined', 'asking', 'blocked', 'declined', 'declined', 'stopped', 'gone'] as const
      assert.deepEqual(
        await linkRows(),
        reasons.map((why) => [refused, whys[why]]),
      )
      const log: string = await browser.run(
        `document.querySelector('.mcpi-dbg-pill[data-mode=log]').click(); document.querySelector('.mcpi-dbg-log').textContent`,
      )
      assert.deepEqual(
        [...log.matchAll(/ui\/open-link #\S+ {2}refused \((\w+)\)$/gm)].map((found) => found[1]),
        reasons,
      )
    }
    /* A page can put one of them in its own words. The others stay. */
    await openDriven({ debugUi: { why: { declined: 'No thanks.' } } })
    await askLink('one')
    await browser.until(box)
    await decline()
    await askLink('two', 'http://weather.example/')
    await answerTo('two')
    assert.deepEqual(await linkRows(), [
      ['refused', 'No thanks.'],
      ['refused', 'Blocked without asking: only an https address, or http on this computer, can be opened.'],
    ])
  })

  await suite.test('the question goes with its screen, pane, page and connection, and is answered as refused', async () => {
    const question = async (tag: string) => {
      await askLink(tag)
      await browser.until(box)
    }
    for (const [how, press] of [
      ['closed', `${app}.querySelectorAll('.mcpi-app-bar button')[1].click()`],
      ['opened again', `${app}.querySelectorAll('.mcpi-app-bar button')[0].click()`],
      ['another run', `$t.run()`],
      ['another tool', `$t.pick('model_only')`],
      ['another tab', `$t.tab('Prompts') ? $t.tab('Prompts').click() : $t.tab('Resources').click()`],
      ['reconnected', `$t.button('Reconnect').click()`],
    ]) {
      await openDriven()
      await question(how)
      await browser.run(`window.$slot = ${app}.querySelector('.mcpi-app-ask'); window.$holder = ${frame}.parentElement; ${press}; true`)
      await browser.until(`!$slot.firstChild`)
      assert.equal(await browser.run(`$holder.inert`), false, how)
      await browser.until(`$t.status() === 'Connected'`)
      assert.deepEqual(
        await linkRows(),
        [['refused', 'Refused without an answer: the screen was closed or left, or it started over, or its connection ended.']],
        how,
      )
      /* A screen that was asked to finish heard the answer first. */
      if (how === 'closed' || how === 'opened again') assert.equal(await answerTo(how), '{"isError":true}')
    }
    /* Back on the tool, the screen can ask again. */
    await openDriven()
    await question('before')
    await browser.run(`$t.pick('model_only'); true`)
    await answerTo('before')
    /* While its pane is away a screen asks nothing. */
    await browser.run(
      `window.$frame = document.querySelector('.mcpi-parked iframe'); ${windowIn('$frame')}.postMessage({ jsonrpc: '2.0', method: 'test/ask', params: { tag: 'away', method: 'ui/open-link', params: { url: '${link}' } } }, '*'); true`,
    )
    assert.equal(await answerTo('away'), '{"isError":true}')
    await browser.run(`$t.pick('driven_screen'); true`)
    await question('after')
    /* Off the page with a question open: nothing is left, and nothing throws. */
    await browser.run(`inst.destroy(); true`)
    await pause(200)
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-ask').length`), 0)
  })

  await suite.test('a screen that starts over where the browser cannot keep a moved frame: what the one before asked is not answered to it', async () => {
    await openDriven({}, 'delete Element.prototype.moveBefore')
    /* Both screens number their requests from 1, so an answer to the first one's tool would pass for an answer to the second one's link. */
    await browser.run(`drive('slow', 'tools/call', { name: 'slow', arguments: { steps: 50 } })`)
    await askLink('kept')
    await browser.until(box)
    await browser.run(`$t.pick('model_only'); $t.pick('driven_screen'); true`)
    await browser.until(`started === 2`)
    assert.equal(await browser.run(box), null)
    await askLink('next')
    await browser.until(box)
    await pause(2500)
    assert.deepEqual(await browser.run(`Object.keys(answers)`), [])
    await decline()
    assert.equal(await answerTo('next'), '{"isError":true}')
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('a screen that loads itself again, by its script or a link, starts over and is told it all again', async () => {
    await openDriven()
    /* Both screens number their requests from 1, so an answer to the first one's link would pass for one to the second one's. */
    await askLink('before')
    await browser.until(box)
    for (const how of ['script', 'link']) {
      const before = await browser.run('started')
      await toScreen('test/load', how)
      await browser.until(`started === ${before + 1}`, 10000)
      assert.equal(await browser.run(`${app}.querySelector('.mcpi-app-failed').hidden`), true, how)
      assert.equal(await browser.run(box), null)
      await browser.run(`drive('after ${how}', 'ping')`)
      assert.equal(await answerTo('after ' + how), '{}')
      assert.equal(await browser.run(`${frame}.style.height`), '182px')
    }
    assert.equal(await browser.run(`answers['before']`), undefined)
    const count = await browser.run('started')
    const titles = await browser.run(
      `$t.tab('Debug').click(); [...document.querySelectorAll('.mcpi-dbg-row summary')].map((row) => row.querySelector('code').textContent + ' ' + row.querySelector('code').nextElementSibling.textContent)`,
    )
    for (const told of ['tool-input', 'tool-result'])
      assert.equal(titles.filter((title: string) => title.startsWith('Screen ← ui/notifications/' + told)).length, count, titles.join('\n'))
    assert.ok(!titles.some((title: string) => title.includes('(frame-src)') || title.includes('leave')), titles.join('\n'))
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('a form that nothing in the screen handles goes nowhere and leaves the screen as it is, and Debug says so', async () => {
    await openDriven()
    frameAskedWith.length = 0
    for (const how of ['form', 'outside', 'handled', 'dialog']) {
      await toScreen('test/load', how)
      /* Longer than a screen that is gone would have to answer. */
      await pause(400)
      await browser.run(`drive('after ${how}', 'ping')`)
      assert.equal(await answerTo('after ' + how), '{}')
      assert.equal(await browser.run(`started === 1 && ${app}.querySelector('.mcpi-app-failed').hidden`), true, how)
    }
    assert.deepEqual(await browser.run('formSaid'), ['handled, stopped before: false', 'dialog open: false'])
    assert.deepEqual(frameAskedWith, [], 'what was typed in the form is not in the address of the frame page')
    const titles = (await screenRows()).filter((title) => title.startsWith('Screen: '))
    assert.deepEqual(
      titles.sort(),
      [origin + '/mcp-app-frame.html', 'https://outside.example/send'].map(
        (address) => `Screen: error inside the screen: blocked by its policy: ${address} (form-action) `,
      ),
    )
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('a screen that saves a file goes on: the browser does not let it, and nothing else happens to it', async () => {
    await openDriven()
    await toScreen('test/load', 'file')
    /* Longer than a screen that is gone would have to answer. */
    await pause(700)
    await browser.run(`drive('after', 'ping')`)
    assert.equal(await answerTo('after'), '{}')
    assert.equal(await browser.run(`started === 1 && ${app}.querySelector('.mcpi-app-failed').hidden`), true)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('what the page says comes to the screen as from its parent, and what another window says to the page is not from the screen', async () => {
    await openDriven()
    /* A screen made with the SDK of MCP Apps hears nothing from any other window, and some answer to the origin it came from. */
    assert.deepEqual(await browser.until('heardFrom'), [true, origin])
    /* A screen of another tool speaks to the frame around this one, as this one would. */
    await browser.run(`$t.pick('domain_screen'); $t.run(); true`)
    await untilUp('there')
    await toScreen('test/forge', { jsonrpc: '2.0', id: 'forged', method: 'tools/call', params: { name: 'app_only', arguments: {} } })
    await browser.run(`drive('after', 'ping', {})`)
    assert.equal(await answerTo('after'), '{}')
    await pause(300)
    const titles = (await browser.run(
      `$t.tab('Debug').click(); document.querySelector('.mcpi-dbg-pill[data-filter=all]').click(); [...document.querySelectorAll('.mcpi-dbg-row summary code')].map((code) => code.textContent)`,
    )) as string[]
    assert.deepEqual(
      titles.filter((title) => title.includes('app_only')),
      [],
      titles.join('\n'),
    )
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('a frame page on another site than the page: the screen hears where the page is, and starts over when it loads itself again', async () => {
    await openDriven({ appFrame: origin.replace('127.0.0.1', 'localhost') + '/mcp-app-frame.html' })
    assert.deepEqual(await browser.until('heardFrom'), [true, origin])
    await toScreen('test/load', 'script')
    await browser.until('started === 2', 10000)
    assert.equal(await browser.run(`${app}.querySelector('.mcpi-app-failed').hidden`), true)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('the width a screen is told is the one it has: at the start, once, and again when the box is narrower', async () => {
    await openDriven()
    /* A browser gives a frame its new size only where it is in sight, and what is above it grows as the box is made narrower. */
    const inSight = `${frame}.scrollIntoView({ block: 'center' }); true`
    await browser.run(inSight)
    await browser.until('widths.length')
    await pause(500)
    await browser.until(`widths.at(-1)[0] === ${frame}.clientWidth`)
    const widths = (await browser.run('widths')) as [number, number][]
    /* A scroll bar that comes with the screen makes it narrower, and that is told. */
    assert.ok(
      widths.every(([told, has], at) => told === has && (!at || told !== widths[at - 1][0])),
      JSON.stringify(widths),
    )
    await browser.run(`document.getElementById('x').style.width = '380px'; ${inSight}`)
    await browser.until(`widths.at(-1)[0] < ${widths.at(-1)![0]} && widths.at(-1)[0] === ${frame}.clientWidth`)
    assert.ok(await browser.run('widths.every(([told, has]) => told === has)'), JSON.stringify(await browser.run('widths')))
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('in Korean at 360px: the words of the box and the lines, and nothing wider than the page', async () => {
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
    await openDriven({ lang: 'ko' })
    const fits = `[...${app}.querySelectorAll('.mcpi-ask, .mcpi-ask *, .mcpi-app-said:not([hidden]), .mcpi-app-said:not([hidden]) *')].every((part) => part.getBoundingClientRect().right <= ${app}.getBoundingClientRect().right && part.getBoundingClientRect().left >= ${app}.getBoundingClientRect().left)`
    await askLink('ko', 'https://weather.example@аpple.example/' + 'b'.repeat(3000))
    await browser.until(box)
    assert.equal(await browser.run(boxText('.mcpi-label')), '화면의 요청')
    assert.equal(await browser.run(boxText('.mcpi-ask-msg')), '이 화면이 링크를 열려고 해요.')
    assert.equal(await browser.run(boxText('.mcpi-ask-note')), '열기를 누르면 새 탭에서 열려요.')
    assert.equal(await browser.run(boxText('.mcpi-ask-punycode')), 'xn-- 부분은 영문이 아닌 글자를 바꿔 적은 거예요. 다른 사이트 이름과 비슷해 보일 수 있어요.')
    assert.deepEqual(await browser.run(`[...${box}.querySelectorAll('.mcpi-actions > *')].map((part) => part.textContent)`), ['열기', '거절'])
    assert.equal(await browser.run(fits), true)
    assert.equal(await browser.run(`${box}.offsetHeight < 560`), true, 'a long address scrolls in its block')
    assert.equal(await browser.run(`${box}.querySelector('.mcpi-ask-url').scrollTop`), 0, 'from its start, where the host is in sight there')
    for (const tag of ['a', 'b', 'c']) {
      if (tag !== 'a') await askLink(tag)
      await browser.until(box)
      await browser.run(`$t.button('거절', ${box}).click(); true`)
    }
    const lineText = `!${warning}.hidden && ${warning}.querySelector('span').textContent`
    await browser.until(lineText)
    assert.equal(await browser.run(lineText), '이 화면이 여는 링크는 더 묻지 않고 막아요. 거절이 3번 이어졌어요. 화면을 다시 열면 풀려요.')
    assert.equal(await browser.run(fits), true)
    await browser.run(`${app}.querySelector('.mcpi-app-bar button').click(); true`)
    await browser.until(`started === 2`)
    await askLink('http', 'http://weather.example/' + 'c'.repeat(500))
    await answerTo('http')
    assert.match(await browser.run(lineText), /^화면이 열려던 링크를 막았어요\. https 주소만 열 수 있어요: http:\/\/weather\.example\/c+…$/)
    assert.equal(await browser.run(fits), true)
    /* A name before the @ that fills the block by itself: the block starts at the host. The rest of the address is still in it. */
    const named = 'https://' + 'a'.repeat(1200) + '@evil.example/' + 'b'.repeat(3000)
    const hostInSight = `(() => { const [block, host] = ['.mcpi-ask-url', '.mcpi-ask-url b'].map((part) => ${box}.querySelector(part).getBoundingClientRect()); return host.top >= block.top && host.bottom <= block.bottom })()`
    await askLink('named', named)
    await browser.until(box)
    assert.equal(await browser.run(boxText('.mcpi-ask-url')), named)
    assert.equal(await browser.run(hostInSight), true)
    assert.equal(await browser.run(`${box}.querySelector('.mcpi-ask-url').scrollTop > 0`), true)
    await browser.run(`${box}.querySelector('.mcpi-actions button').click(); true`)
    await browser.run(`inst.destroy(); true`)
    await browser.send('Emulation.clearDeviceMetricsOverride')
  })

  const toolLine = `[...${app}.querySelectorAll('.mcpi-app-said')].at(-1)`
  const toolText = `!${toolLine}.hidden && ${toolLine}.querySelector('span').textContent`
  const callTool = async (tag: string, name: unknown, args: Record<string, unknown> = {}) => {
    await browser.run(`answers = {}; drive('${tag}', 'tools/call', ${JSON.stringify({ name, arguments: args })})`)
    return answerTo(tag) as Promise<string>
  }

  await suite.test('the tools a screen runs: no question, and one line under the frame with their names and how many times', async () => {
    await openDriven()
    assert.equal(await browser.run(`${toolLine}.hidden`), true, 'nothing before the first one')
    assert.match(await callTool('one', 'app_only'), /from the server/)
    assert.equal(await browser.run(toolText), 'Tools the screen ran: app_only')
    assert.equal(await browser.run(box), null)
    assert.equal(await browser.run(`${toolLine}.getBoundingClientRect().top >= ${frame}.getBoundingClientRect().bottom`), true)
    for (let i = 0; i < 2; i++) await callTool('again ' + i, 'app_only')
    assert.equal(await browser.run(`${toolLine}.getAttribute('aria-live')`), 'off', 'a count that goes up is not read out')
    await callTool('echo', 'echo', { text: 'hi' })
    assert.equal(await browser.run(toolText), 'Tools the screen ran: app_only ×3, echo')
    assert.equal(await browser.run(`${toolLine}.getAttribute('aria-live')`), 'polite')
    /* Closed by its X until the next call. */
    assert.equal(await browser.run(`${toolLine}.querySelector('button').title`), 'Close')
    await browser.run(`${toolLine}.querySelector('button').click(); true`)
    assert.equal(await browser.run(toolText), false)
    /* One that fails on the server ran too. */
    await callTool('bad arguments', 'echo', { text: 7 })
    assert.equal(await browser.run(toolText), 'Tools the screen ran: app_only ×3, echo ×2')
    await browser.run(`${app}.querySelector('.mcpi-app-bar button').click(); true`)
    await browser.until(`started === 2`)
    assert.equal(await browser.run(toolText), false, 'a screen opened again starts its own line')
  })

  await suite.test('a tool the server does not list, or lists for the model only, is refused before anything is sent', async () => {
    const sent = async () => {
      await browser.run(`$t.tab('Debug').click(); document.querySelector('.mcpi-dbg-pill[data-filter=all]').click(); true`)
      const rows: string[] = await browser.run(`[...document.querySelectorAll('.mcpi-dbg-row summary code')].map((code) => code.textContent)`)
      await browser.run(`$t.tab('Tools').click(); true`)
      return rows.filter((row) => row.startsWith('POST') && row.includes('tools/call')).length
    }
    const before = await sent()
    for (const [name, reason] of [
      ['not_there', 'The server lists no tool named not_there.'],
      ['app_only ', 'The server lists no tool named app_only .'],
      ['a'.repeat(500), 'The server lists no tool named ' + 'a'.repeat(60) + '…'],
      ['model_only', 'The tool model_only cannot be called from a screen: its visibility is model.'],
      [undefined, 'The server lists no tool named "".'],
      [['app_only'], 'The server lists no tool named ["app_only"].'],
    ] as const) {
      const answer = JSON.parse(await callTool('refused', name))
      assert.equal(answer.code, -32602, String(name))
      assert.ok(answer.message.startsWith(reason), answer.message)
    }
    assert.equal(await sent(), before)
    assert.equal(await browser.run(toolText), false, 'none of them ran')
  })

  await suite.test('the list counts as it is when the screen calls: a tool the server adds can be run, on a server that is not the open one too', async () => {
    const servers = [
      { key: 'app', name: 'Screens', url: mcp.base + '/app-mcp' },
      { key: 'other', name: 'Other', url: mcp.base + '/mcp' },
    ]
    const openCard = (key: string) => browser.run(`document.querySelector('.mcpi-server[data-key=${key}]').click(); true`)
    for (const away of [false, true]) {
      await openDriven({ servers })
      const count = await browser.run(`$t.count('Tools')`)
      await browser.run(
        `window.$screen = ${frame}; window.drive = (tag, method, params) => { ${windowIn('$screen')}.postMessage({ jsonrpc: '2.0', method: 'test/ask', params: { tag, method, params } }, '*'); return true }; true`,
      )
      if (away) {
        await openCard('other')
        await browser.until(`$t.status() === 'Connected' && $t.count('Tools') < ${count}`)
      }
      assert.match(await callTool('too early', 'added'), /-32602/)
      assert.match(await callTool('add', 'add_tool'), /added/)
      for (const deadline = Date.now() + 8000; Date.now() < deadline && !(await callTool('added', 'added')).includes('"hi"');) await pause(50)
      assert.match(await callTool('added', 'added'), /"hi"/, away ? 'another server open' : 'its own server open')
      if (away) {
        await openCard('app')
        await browser.until(app)
        assert.match(await browser.run(toolText), /^Tools the screen ran: add_tool, added/)
      }
    }
  })

  await suite.test(
    'a screen keeps running while the inspector around it moves: another server opened, added or removed, and the list drawn again',
    async () => {
      /* At this width each card has a row of its own, so the inspector goes under another one each time. */
      await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
      const servers = [
        { key: 'app', name: 'Screens', url: mcp.base + '/app-mcp' },
        { key: 'other', name: 'Other', url: mcp.base + '/mcp' },
      ]
      const card = (key: string) => `[...document.querySelectorAll('.mcpi-server')].find((button) => button.dataset.key === '${key}')`
      const under = `document.querySelector('.mcpi-main').previousElementSibling.querySelector('.mcpi-server, .mcpi-reg')`
      /* Asked by the frame that ran first, wherever it is: one that loaded again would have another window. */
      const keepScreen = `window.$screen = ${frame}; window.$window = ${windowIn('$screen')}; window.drive = (tag, method, params) => { $window.postMessage({ jsonrpc: '2.0', method: 'test/ask', params: { tag, method, params } }, '*'); return true }; true`
      const stillRuns = async (when: string) => {
        assert.match(await callTool(when, 'app_only'), /from the server/, when)
        assert.equal(await browser.run('started'), 1, when)
      }
      await openDriven({ servers })
      await browser.run(keepScreen)
      await browser.run(`${card('other')}.click(); true`)
      await browser.until(`${under} === ${card('other')} && $t.status() === 'Connected'`)
      await stillRuns('another one open')
      const added = mcp.base + '/mcp?added'
      await browser.run(`$t.set(document.querySelector('.mcpi-add input[type=url]'), '${added}'); document.querySelector('.mcpi-add').requestSubmit(); true`)
      await browser.until(`${card(added)} && ${under} === ${card(added)} && $t.status() === 'Connected'`)
      await stillRuns('one added')
      await browser.run(`${card('app')}.click(); true`)
      await browser.until(app)
      assert.equal(await browser.run(`${frame} === $screen && ${under} === ${card('app')}`), true)
      await browser.run(`${card(added)}.closest('.mcpi-card-wrap').querySelector('.mcpi-remove').click(); true`)
      assert.equal(await browser.run(card(added)), undefined)
      await stillRuns('one removed')
      assert.equal(await browser.run(`${frame} === $screen && ${under} === ${card('app')}`), true)
      await browser.run('inst.destroy(); true')
      await browser.send('Emulation.clearDeviceMetricsOverride')

      /* A server opened in the registry list, which another chip then draws again: the inspector goes to the server's own card. */
      const listed = mcp.base + '/app-mcp?listed'
      await mount({
        servers: servers.slice(1),
        lang: 'en',
        appFrame: '/mcp-app-frame.html',
        registry: '/registry/v0/servers',
        featured: [{ name: 'Listed', url: listed }],
      })
      await browser.run(`document.querySelector('.mcpi-reg').click(); true`)
      await browser.until(`${under} === document.querySelector('.mcpi-reg') && $t.status() === 'Connected'`)
      await browser.run(`${SPIES}; $t.pick('driven_screen'); $t.run(); true`)
      await browser.until(`started === 1`)
      await browser.run(keepScreen)
      await browser.run(`document.querySelector('.mcpi-chip[data-filter=recent]').click(); true`)
      await browser.until(`!document.querySelector('.mcpi-reg-list .mcpi-busy')`)
      assert.equal(await browser.run(`${under} === ${card(listed)} && ${frame} === $screen`), true)
      await stillRuns('the list drawn again')
      await browser.run('inst.destroy(); true')
    },
  )

  await suite.test('a screen put away with its pane that takes the keyboard: it is given back, and at the second time the screen is closed', async () => {
    await openDriven()
    const failed = `${app}.querySelector('.mcpi-app-failed')`
    await browser.run(`window.putAway = ${frame}; true`)
    await pressScreen()
    assert.deepEqual(await typed('x'), ['', 'x'], 'pressed, it has the keyboard')
    /* Put away with the keyboard, it has taken nothing: nothing has it then, and it is not counted. */
    await browser.run(`$t.pick('show_screen'); true`)
    await browser.until('document.activeElement !== putAway')
    assert.deepEqual(await typed('a'), ['a', ''])
    await browser.run(`$t.field('city').focus(); true`)
    assert.equal(await browser.run(`putAway.isConnected && !putAway.getClientRects().length`), true, 'out of sight, and still running')
    await takeKeyboard('putAway')
    assert.deepEqual(await typed('seo'), ['seo', ''])
    /* On the page again, it takes the keyboard as any part of the page does, and starts over. */
    await browser.run(`$t.pick('driven_screen'); true`)
    await pressScreen()
    assert.deepEqual(await typed('y'), ['', 'y'])
    await browser.run(`$t.pick('show_screen'); $t.field('city').focus(); true`)
    await takeKeyboard('putAway')
    assert.deepEqual(await typed('ul'), ['ul', ''])
    assert.equal(await browser.run(`putAway.isConnected`), true)
    await takeKeyboard('putAway')
    assert.deepEqual(await typed('s'), ['s', ''])
    assert.deepEqual(await browser.run(`[$t.field('city').value, document.activeElement === $t.field('city'), putAway.isConnected]`), ['seouls', true, false])
    await browser.run(`$t.pick('driven_screen'); true`)
    assert.deepEqual(await browser.run(`[${failed}.hidden, ${failed}.textContent, !!${app}.querySelector('iframe')]`), [
      false,
      'The screen was closed: it kept taking the keyboard while it was out of sight.',
      false,
    ])
    await browser.run(`$t.tab('Debug').click(); document.querySelector('.mcpi-dbg-pill[data-filter=app]').click(); true`)
    assert.ok(
      (await browser.run(`document.querySelector('.mcpi-dbg').textContent.includes('It took the keyboard while it was out of sight')`)) as boolean,
      'a row in Debug',
    )
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test(
    'a screen in sight that takes the keyboard from a field for a secret: it is given back, and at the second time the screen is closed',
    async () => {
      const value = `document.querySelectorAll('.mcpi-add .mcpi-header-row input:not([type=checkbox])')[1]`
      const toField = async () => {
        await browser.run(`${value}.scrollIntoView({ block: 'center' }); true`)
        await mouse(value)
      }
      for (const [lang, words] of [
        ['en', 'The screen was closed: it kept taking the keyboard from a field for a secret.'],
        ['ko', '화면을 닫았어요. 비밀 값을 입력하는 칸에서 키보드 입력을 계속 가져가려고 했어요.'],
      ]) {
        await openDriven({ lang })
        await browser.run(`window.inSight = ${frame}; {
        document.querySelector('.mcpi-add details').open = true
        const kind = document.querySelector('.mcpi-add select')
        kind.value = 'header'
        kind.dispatchEvent(new Event('change', { bubbles: true }))
      } true`)
        await pressScreen()
        assert.deepEqual(await typed('x'), ['', 'x'], 'pressed, it has the keyboard')
        /* From a field that holds no secret it is not taken away: that can be the person's own press. */
        await browser.run(`document.querySelector('.mcpi-add input[type=url]').focus(); true`)
        assert.equal(await browser.run(`!!inSight.closest('[inert]')`), false)
        await pressScreen()
        assert.deepEqual(await typed('y'), ['', 'y'])

        await toField()
        assert.deepEqual(await browser.run(`[document.activeElement === ${value}, inSight.inert]`), [true, true])
        assert.equal(await browser.run(`inSight.getClientRects().length`), 1, 'in sight all the while')
        await takeKeyboard('inSight')
        assert.deepEqual(await typed('key'), ['key', ''])
        assert.deepEqual(await browser.run(`[${value}.value, document.activeElement === ${value}, inSight.isConnected]`), ['Bearer key', true, true])
        /* The person can still go to the screen: the first press leaves the field, the next one is the screen's. */
        await browser.run(`inSight.scrollIntoView({ block: 'center' }); true`)
        await mouse('inSight')
        await browser.until(`document.activeElement !== ${value} && !inSight.inert`)
        await pressScreen()
        assert.deepEqual(await typed('z'), ['', 'z'])

        await toField()
        await takeKeyboard('inSight')
        assert.equal(await browser.run(`inSight.isConnected`), true, 'pressed by the person, it starts over')
        await takeKeyboard('inSight')
        assert.deepEqual(await typed('s'), ['s', ''])
        assert.equal(await browser.run(`${value}.value.includes('s')`), true)
        await browser.until(`!inSight.isConnected`)
        assert.deepEqual(
          await browser.run(`(() => { const failed = ${app}.querySelector('.mcpi-app-failed'); return [failed.hidden, failed.textContent] })()`),
          [false, words],
        )
        await browser.run(`$t.tab('${lang === 'ko' ? '디버그' : 'Debug'}').click(); document.querySelector('.mcpi-dbg-pill[data-filter=app]').click(); true`)
        assert.ok(
          (await browser.run(`document.querySelector('.mcpi-dbg').textContent.includes('It took the keyboard from a field for a secret')`)) as boolean,
          'a row in Debug',
        )
        await browser.run(`inst.destroy(); true`)
      }
    },
  )

  await suite.test('a screen out of sight that takes the keyboard just as the page looks after it: it goes back to the field all the same', async () => {
    await openDriven()
    await pressScreen()
    /* The page looks every 100 ms. Here it does once, after the keyboard was taken and before the page has given it back. */
    await browser.run(`{
      const { setInterval } = window
      window.setInterval = (run, every, ...rest) => (every === 100 ? ((window.look = run), 0) : setInterval(run, every, ...rest))
      window.putAway = ${frame}
      $t.pick('show_screen')
      $t.field('city').focus()
    } true`)
    await browser.until('!!window.look')
    await browser.run(
      `addEventListener('blur', () => setTimeout(() => { window.looked = document.activeElement === putAway; look() }), { capture: true, once: true }); true`,
    )
    await takeKeyboard('putAway')
    assert.equal(await browser.run('looked'), true, 'the screen had it when the page looked')
    assert.deepEqual(await typed('seoul'), ['seoul', ''])
    assert.deepEqual(await browser.run(`[$t.field('city').value, putAway.isConnected]`), ['seoul', true])
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('a screen that takes the keyboard as the page hears that it is out of sight: it goes back to the field, and counts', async () => {
    /* On a slow computer the page hears of the size only now: right before the keyboard is taken, or after it was and before it is given back. */
    for (const when of ['before', 'after']) {
      await openDriven()
      await browser.run(`{
        const { ResizeObserver } = window
        window.sized = []
        window.ResizeObserver = class extends ResizeObserver {
          constructor(run) {
            super(run)
            this.run = run
          }
          observe(el, ...rest) {
            sized.push([el, this.run])
            super.observe(el, ...rest)
          }
        }
        window.before = ${frame}
        $t.run()
      } true`)
      await browser.until(`!!${frame} && ${frame} !== before`)
      await pressScreen()
      await browser.run(`window.putAway = ${frame}; $t.pick('show_screen'); $t.field('city').focus(); true`)
      await drawn()
      /* The field is left first, and the screen has the keyboard then, all before the next timer. */
      await browser.run(`{
        const hear = () => {
          window.hadIt = document.activeElement === putAway
          sized.find(([el]) => el === putAway.parentElement)[1]()
        }
        addEventListener('blur', () => { ${when === 'before' ? 'hear()' : 'setTimeout(hear)'} }, { capture: true, once: true })
      } true`)
      await takeKeyboard('putAway')
      assert.equal(await browser.run('hadIt'), when === 'after', when)
      assert.deepEqual(await typed('seoul'), ['seoul', ''], when)
      assert.deepEqual(await browser.run(`[$t.field('city').value, putAway.isConnected]`), ['seoul', true], when)
      await takeKeyboard('putAway')
      assert.deepEqual(
        await browser.run(`[document.activeElement === $t.field('city'), putAway.isConnected]`),
        [true, false],
        when + ', the second time closes it',
      )
      await browser.run(`inst.destroy(); true`)
    }
  })

  await suite.test(
    'a screen out of sight that takes the keyboard from another screen, or while nothing has it: no button that was left is pressed',
    async () => {
      await openDriven()
      await pressScreen()
      await browser.run(
        `window.putAway = ${frame}; window.heardBy = []; window.lastStarted = null; addEventListener('message', ({ data, source }) => {
          if (data.test === 'key') heardBy.push(data.key + (source === ${windowIn('putAway')} ? ' out of sight' : ' in sight'))
          if (data.test === 'started') lastStarted = source
        }); true`,
      )
      await browser.run(`$t.pick('domain_screen'); $t.run(); true`)
      await browser.until(`!!lastStarted && !!${frame} && lastStarted === ${windowIn(frame)}`)
      await pressScreen()
      await typed('a')
      /* The page hears nothing of a keyboard that goes from one frame to another. */
      await takeKeyboard('putAway')
      await typed('b')
      assert.deepEqual(await browser.run('heardBy'), ['a in sight', 'b in sight'])
      /* Run was pressed, and has let the keyboard go since: it does not get it back, where Space would press it once more. */
      await browser.run(`$t.pick('model_only'); true`)
      const run = `document.querySelector('.mcpi-pane .mcpi-run')`
      await browser.run(`${run}.scrollIntoView({ block: 'center' }); true`)
      await mouse(run)
      await browser.until(`$t.out().includes('ran')`)
      assert.equal(await browser.run(`document.activeElement === document.body`), true)
      await takeKeyboard('putAway')
      assert.deepEqual(await browser.run(`[document.activeElement === document.body, putAway.isConnected]`), [true, false])
      await browser.run(`inst.destroy(); true`)
    },
  )

  await suite.test(
    'a screen in sight that gives the keyboard to what is around it: the person types on where they were, and goes in by Tab or a press',
    async () => {
      await openDriven()
      await browser.run(`document.body.prepend(Object.assign(document.createElement('input'), { id: 'own' })); document.querySelector('#own').focus(); true`)
      assert.deepEqual(await typed('a'), ['a', ''])
      await takeKeyboard(frame, 'test/around')
      assert.deepEqual(await typed('bcd'), ['bcd', ''])
      assert.equal(await browser.run(`document.querySelector('#own').value`), 'abcd')
      await openDriven()
      await pressScreen()
      assert.deepEqual(await typed('x'), ['', 'x'])
      await browser.run(`document.body.prepend(Object.assign(document.createElement('input'), { id: 'own' })); document.querySelector('#own').focus(); true`)
      for (let tabs = 0; tabs < 60 && !(await browser.run(`document.activeElement === ${frame}`)); tabs++) {
        await key('keyDown', 'Tab')
        await key('keyUp', 'Tab')
        await pause(30)
      }
      assert.deepEqual(await typed('y'), ['', 'y'])
      await browser.run(`inst.destroy(); true`)
    },
  )

  await suite.test('inside a shadow tree: the box takes the keyboard from the screen and gives it back, and a header typed there is sent', async () => {
    await openDriven()
    const options = {
      registry: null,
      syncUrl: false,
      lang: 'en',
      appFrame: '/mcp-app-frame.html',
      servers: [{ key: 'app', name: 'Screens', url: mcp.base + '/app-mcp' }],
    }
    await browser.run(`inst.destroy(); started = 0; {
      const host = document.createElement('div')
      document.body.append(host)
      window.tree = host.attachShadow({ mode: 'open' })
      tree.append(document.querySelector('link[rel=stylesheet]').cloneNode(), document.createElement('div'))
      window.inst = MCPI.mount(tree.lastChild, ${JSON.stringify(options)})
      tree.querySelector('.mcpi-server').click()
    } true`)
    await browser.until(`tree.querySelector('.mcpi-status')?.dataset.state === 'connected'`)
    await browser.run(
      `[...tree.querySelectorAll('.mcpi-pick')].find((option) => option.textContent === 'driven_screen').click(); tree.querySelector('.mcpi-pane .mcpi-run').click(); true`,
    )
    await browser.until('started === 1')
    const screen = `tree.querySelector('.mcpi-pane .mcpi-app iframe')`
    const asked = `tree.querySelector('.mcpi-app-ask .mcpi-ask')`
    await pressScreen(screen)
    assert.deepEqual(await typed('x'), ['', 'x'])
    const post = (message: Record<string, unknown>) =>
      browser.run(`${windowIn(screen)}.postMessage(${JSON.stringify({ jsonrpc: '2.0', ...message })}, '*'); true`)
    await post({ method: 'test/ask', params: { tag: 'in a tree', method: 'ui/open-link', params: { url: link } } })
    await browser.until(asked)
    assert.equal(await browser.run(`tree.activeElement === ${asked}`), true)
    await takeKeyboard(screen, 'test/focus')
    assert.deepEqual(await typed('abc'), ['abc', ''])
    await browser.run(`$t.button('Decline', ${asked}).focus(); $t.button('Decline', ${asked}).click(); true`)
    assert.equal(await answerTo('in a tree'), '{"isError":true}')
    assert.equal(await browser.run(`tree.activeElement === ${screen}`), true, 'back with the screen')
    /* From field to field in the tree, the document hears nothing: a field for a secret keeps the screen out here too. */
    const secretField = `tree.querySelectorAll('.mcpi-add .mcpi-header-row input:not([type=checkbox])')[1]`
    await browser.run(`{
      tree.querySelector('.mcpi-add details').open = true
      const kind = tree.querySelector('.mcpi-add select')
      kind.value = 'header'
      kind.dispatchEvent(new Event('change', { bubbles: true }))
      tree.querySelector('.mcpi-add input[type=url]').focus()
    } true`)
    assert.equal(await browser.run(`${screen}.inert`), false)
    await browser.run(`${secretField}.focus(); true`)
    assert.equal(await browser.run(`${screen}.inert`), true)
    await takeKeyboard(screen)
    assert.deepEqual(await typed('abc'), ['abc', ''])
    await browser.run(`{
      const kind = tree.querySelector('.mcpi-add select')
      $t.set(${secretField}, '')
      kind.value = kind.options[0].value
      kind.dispatchEvent(new Event('change', { bubbles: true }))
      tree.querySelector('.mcpi-add input[type=url]').focus()
    } true`)
    assert.equal(await browser.run(`${screen}.inert`), false)
    await browser.run(`{
      const form = tree.querySelector('.mcpi-add')
      $t.set(form.querySelector('input[type=url]'), ${JSON.stringify(mcp.base + '/token')})
      form.requestSubmit()
    } true`)
    const value = `tree.querySelectorAll('.mcpi-token input:not([type=checkbox])')[1]`
    await browser.until(`tree.querySelector('.mcpi-status').dataset.state === 'auth' && ${value}`)
    await browser.run(`$t.set(tree.querySelector('.mcpi-token input:not([type=checkbox])'), 'x-test-key'); ${value}.focus(); true`)
    await browser.send('Input.insertText', { text: 'secret' })
    await key('keyDown', 'Enter')
    await key('keyUp', 'Enter')
    await browser.until(`tree.querySelector('.mcpi-status').dataset.state === 'connected'`)
    assert.equal(await browser.run('tree.activeElement'), null, 'the field is left, and written as it was saved')
    await browser.run(`inst.destroy(); tree.host.remove(); true`)
  })

  await suite.test('a question of the server that a screen scrolls under a press: held back. A page the person scrolls is no such move', async () => {
    const question = `document.querySelector('.mcpi-asks .mcpi-ask-open')`
    const inSight = `(() => { const { top, bottom } = ${question}.getBoundingClientRect(); return top > 0 && bottom < innerHeight })()`
    const room = `document.body.style.paddingBlock = '1500px'; true`
    const pressed = () => browser.run('pressed.splice(0)')
    const opened = ['https://weather.example/prize _blank noopener noreferrer']
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 900, deviceScaleFactor: 1, mobile: false })
    await openDriven({}, room)
    await browser.run(`drive('asked', 'tools/call', { name: 'asks_url', arguments: {} })`)
    await browser.until(question)
    /* Long enough on the page, and above what the window shows of it. */
    await browser.run(`scrollBy(0, ${frame}.getBoundingClientRect().top + 60); true`)
    assert.equal(await browser.run(inSight), false)
    await settle()
    await toScreen('test/scroll')
    await browser.until(inSight)
    await mouse(question)
    assert.deepEqual(await pressed(), ['held back'])
    await settle()
    await mouse(question)
    assert.deepEqual(await pressed(), opened)
    assert.equal(await answerTo('asked').then((answer) => /accept/.test(String(answer))), true)

    await mount({ servers: [{ key: 'app', name: 'Screens', url: mcp.base + '/app-mcp' }], lang: 'en', appFrame: '/mcp-app-frame.html' })
    await browser.run(`${room}; ${SPIES}; $t.pick('asks_url'); $t.run(); true`)
    await browser.until(question)
    await browser.run(`scrollBy(0, ${question}.getBoundingClientRect().bottom + 60); true`)
    assert.equal(await browser.run(inSight), false)
    await settle()
    await browser.run(`${question}.scrollIntoView({ block: 'center' }); true`)
    await mouse(question)
    assert.deepEqual(await pressed(), opened)
    await browser.send('Emulation.clearDeviceMetricsOverride')
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('a message that is no JSON-RPC is answered with an error and a row in Debug, and the rows and the log go on', async () => {
    await openDriven()
    const odd = '{ toString: 1, valueOf: 1 }'
    await browser.run(`{
      const loop = { jsonrpc: '2.0', id: 'loop', method: 'tools/call', params: { name: 'app_only', arguments: {} } }
      loop.params.arguments.self = loop
      for (const params of [
        { jsonrpc: '2.0', id: 'big', method: 'tools/call', params: { name: 'app_only', arguments: { count: 10n } } },
        loop,
        { jsonrpc: '2.0', id: 'method', method: ${odd} },
        { jsonrpc: '2.0', id: ${odd}, method: 'ping' },
        { jsonrpc: '2.0', id: 'name', method: 'tools/call', params: { name: ${odd} } },
        { jsonrpc: '2.0', method: 'ui/notifications/sandbox-error', params: { kind: 'csp', blocked: ${odd}, directive: ${odd} } },
        { jsonrpc: '2.0', method: 'ui/notifications/sandbox-error', params: { kind: 'error', message: ${odd} } },
      ]) ${windowIn(frame)}.postMessage({ jsonrpc: '2.0', method: 'test/send', params }, '*')
    } true`)
    await browser.run(`drive('after', 'ping', {})`)
    assert.equal(await answerTo('after'), '{}')
    const refusals = (await browser.run('replies')) as { id: string; error: { code: number; message: string } }[]
    assert.deepEqual(
      refusals.map(({ id, error }) => [id, error.code]),
      [
        ['big', -32600],
        ['loop', -32600],
        ['method', -32600],
        ['name', -32602],
      ],
    )
    assert.match(refusals[0].error.message, /^The screen sent a message that is not JSON-RPC: .*BigInt/)
    assert.equal(refusals[2].error.message, 'The screen sent a message that is not JSON-RPC: its method is no text')
    assert.equal(refusals[3].error.message, 'The server lists no tool named {"toString":1,"valueOf":1}.')
    await browser.run(`$t.tab('Debug').click(); document.querySelector('.mcpi-dbg-pill[data-filter=app]').click(); true`)
    const titles = (await browser.run(
      `[...document.querySelectorAll('.mcpi-dbg-row summary')].map((row) => row.querySelector('code').textContent)`,
    )) as string[]
    const count = (part: string) => titles.filter((title) => title.includes(part)).length
    assert.deepEqual(
      ['is not JSON-RPC', 'tools/call app_only', 'tools/call {"toString":1,"valueOf":1} #name', 'blocked by its policy: {"toString":1', 'Screen → ping'].map(
        count,
      ),
      [4, 0, 1, 1, 1],
      titles.join('\n'),
    )
    const log = (await browser.run(
      `document.querySelector('.mcpi-dbg-pill[data-mode=log]').click(); document.querySelector('.mcpi-dbg-log').textContent`,
    )) as string
    assert.equal(log.match(/✕ screen error The screen sent a message that is not JSON-RPC: /g)?.length, 4, log)
    assert.match(log, /✕ screen blocked \{"toString":1,"valueOf":1\} \(\{"toString":1,"valueOf":1\}\)/)
    assert.match(log, /▣ screen → ping #/)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('one message that would hold up the page: refused when it has bytes or too many values in it, and a long word is shown cut', async () => {
    await openDriven()
    const started = Date.now()
    for (const odd of ['bytes', 'doubled']) await toScreen('test/odd', odd)
    await browser.until('replies.length === 2')
    assert.deepEqual(await browser.run(`replies.map(({ id, error }) => [id, error.code, error.message.replace(/^.*: /, '')])`), [
      ['bytes', -32600, 'it has bytes in it (Uint8Array)'],
      ['doubled', -32600, 'it has more than a million values in it'],
    ])
    await browser.run(`drive('long', 'ui/message', { role: 'user', content: [{ type: 'text', text: 'a'.repeat(1200000) }] })`)
    assert.equal(await answerTo('long'), '{}')
    const said = `${app}.querySelector('.mcpi-app-said:not(.is-warn)')`
    assert.deepEqual(await browser.run(`[${said}.hidden, ${said}.textContent.match(/a+…$/)[0].length]`), [false, 10001])
    assert.ok(Date.now() - started < 8000, `it took ${Date.now() - started} ms`)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('a screen that is busy for seconds stays open, and all that it sent is answered, in the order it was sent', async () => {
    await openDriven()
    const busy = (ms: number) => `${windowIn(frame)}.postMessage({ jsonrpc: '2.0', method: 'test/busy', params: ${ms} }, '*')`
    /* Longer than a screen may take to say that it is still there after its frame loaded again. */
    await browser.run(`drive('one', 'ping', {}); drive('two', 'tools/call', { name: 'app_only', arguments: {} }); ${busy(3300)}; drive('three', 'ping', {})`)
    assert.equal(await answerTo('three'), '{}')
    await answerTo('two')
    const titles = (await browser.run(
      `$t.tab('Debug').click(); document.querySelector('.mcpi-dbg-pill[data-filter=app]').click(); [...document.querySelectorAll('.mcpi-dbg-row summary code')].map((code) => code.textContent).reverse()`,
    )) as string[]
    const asked = titles.filter((title) => title.startsWith('Screen → ping') || title.startsWith('Screen → tools/call'))
    assert.deepEqual(
      asked.map((title) => title.replace(/ #\d+$/, '')),
      ['Screen → ping', 'Screen → tools/call app_only', 'Screen → ping'],
    )
    assert.equal(await browser.run('started'), 1)
    await browser.run(`$t.tab('Tools').click(); true`)
    assert.equal(await browser.run(`!!${frame} && ${app}.querySelector('.mcpi-app-failed').hidden`), true)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('the tools line in Korean at 360px, with more tools than it names', async () => {
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
    await openDriven({ lang: 'ko' })
    for (const [i, name] of ['app_only', 'echo', 'app_only', 'wipe', 'slow', 'add_tool', 'show_screen'].entries()) await callTool('ko ' + i, name)
    assert.equal(await browser.run(toolText), '화면이 실행한 도구: …, app_only ×2, wipe, slow, add_tool, show_screen')
    assert.equal(await browser.run(`${toolLine}.scrollWidth <= ${toolLine}.clientWidth && ${toolLine}.getBoundingClientRect().right <= innerWidth`), true)
    await browser.run(`inst.destroy(); true`)
    await browser.send('Emulation.clearDeviceMetricsOverride')
  })

  await suite.test('a screen its server wants on an origin of its own: one line says this page has none for it, in English and in Korean', async () => {
    const hint = `${app}.querySelector('.mcpi-app-origin')`
    await openDriven()
    assert.equal(await browser.run(`${hint}.hidden`), true, 'not for a screen that asks for none')
    for (const [tool, says] of [
      ['domain_screen', true],
      ['empty_domain_screen', false],
      ['odd_domain_screen', false],
    ] as const) {
      await browser.run(`$t.pick('${tool}'); $t.run(); true`)
      await untilUp(tool)
      assert.equal(await browser.run(`!${hint}.hidden`), says, tool)
    }
    await browser.run(`$t.pick('domain_screen'); true`)
    assert.equal(
      await browser.run(`${hint}.textContent`),
      'This screen asks for an origin of its own. This page runs screens with none, so parts that need it, such as its API calls, may not work.',
    )
    assert.equal(await browser.run(`${hint}.getBoundingClientRect().top >= ${frame}.getBoundingClientRect().bottom`), true)
    assert.equal(await browser.run(`document.querySelectorAll('.mcpi-pane [src*="claudemcpcontent"], .mcpi-pane [href*="claudemcpcontent"]').length`), 0)
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
    await openDriven({ lang: 'ko' })
    await browser.run(`$t.pick('domain_screen'); $t.run(); true`)
    await untilUp('in Korean')
    assert.equal(
      await browser.run(`${hint}.textContent`),
      '이 화면은 전용 origin을 원해요. 이 페이지는 화면을 origin 없이 열어서, API 요청처럼 origin이 필요한 부분은 안 될 수 있어요.',
    )
    assert.equal(
      await browser.run(`!${hint}.hidden && ${hint}.scrollWidth <= ${hint}.clientWidth && ${hint}.getBoundingClientRect().right <= innerWidth`),
      true,
    )
    await browser.run(`inst.destroy(); true`)
    await browser.send('Emulation.clearDeviceMetricsOverride')
  })

  await suite.test('the browser itself: a click on Open and a middle click each open the page in a tab of its own', async () => {
    await openDriven()
    await browser.run(`window.letOpen = true; true`)
    const tabs = async () =>
      (await browser.send('Target.getTargets')).targetInfos.filter(
        (target: { type: string; url: string }) => target.type === 'page' && target.url.includes('/opened.html'),
      )
    for (const button of ['left', 'middle']) {
      linksOpened.length = 0
      await askLink(button, origin + '/opened.html?' + button)
      await browser.until(box)
      await settle()
      await mouse(opener, button)
      assert.equal(await answerTo(button), '{}')
      for (const deadline = Date.now() + 8000; Date.now() < deadline && !linksOpened.length;) await pause(50)
      assert.deepEqual(linksOpened, [{ path: '/opened.html?' + button, from: undefined }])
      /* The page is asked for before the browser says where the new tab is. */
      let opened = await tabs()
      for (const deadline = Date.now() + 8000; Date.now() < deadline && !opened.length; opened = await tabs()) await pause(50)
      assert.equal(opened.length, 1, button)
      for (const { targetId } of opened) await browser.send('Target.closeTarget', { targetId })
    }
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

/*
 * A subscription that ended by itself, in a real browser: the resource says so, and it can be made again. What the connection does is in
 * stream-ended.test.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { breakingStreams } from './support/breaking-streams.ts'
import { browser, mcp, mount, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'

const { fixtures, route, streams, state, breakOff } = breakingStreams()
useBrowser({ mcpFixtures: fixtures, mcpRoute: route })

const run = (js: string) => browser.run(js + '; true')
const NOTE = `document.querySelector('.mcpi-pane .mcpi-ended')`
const SHOWN = `[...document.querySelectorAll('.mcpi-pane .mcpi-btn')].filter((button) => button.checkVisibility()).map((button) => button.textContent)`
const subscribe = async (path: string, lang: string, words: string[]) => {
  state.isDown = false
  await mount({ lang, servers: [{ key: 'w', name: 'Watch', url: mcp.base + path }] })
  await run(`document.querySelectorAll('.mcpi-tab')[2].click(); $t.pick('clock')`)
  assert.equal(await browser.run(NOTE + '.textContent'), '')
  await run(`$t.button('${words[0]}').click()`)
  await browser.until(`$t.button('${words[1]}')`)
  /* The stream is asked for on its own time. One broken off before the page has it was never open. */
  for (const deadline = Date.now() + 5000; !streams.size && Date.now() < deadline;) await new Promise((resolve) => setTimeout(resolve, 20))
  await new Promise((resolve) => setTimeout(resolve, 100))
}

test('browser: a subscription that ended by itself', { skip, timeout: 180000 }, async (suite) => {
  suite.beforeEach(plainBrowser)

  await suite.test('2026-07-28: the resource says that it ended, and one button subscribes again', async () => {
    await subscribe('/watch-mcp', 'en', ['Subscribe', 'Unsubscribe'])
    breakOff()
    await browser.until(NOTE + '.textContent')
    assert.equal(
      await browser.run(NOTE + `.querySelector('.mcpi-hint').textContent`),
      'The subscription ended. The server no longer tells you when this changes.',
    )
    assert.deepEqual(await browser.run(SHOWN), ['Subscribe again'], 'one button for it, not two')
    /* What it says is still there after another tab was open. */
    await run(`$t.tab('Tools').click(); $t.tab('Resources').click()`)
    assert.deepEqual(await browser.run(SHOWN), ['Subscribe again'])

    state.isDown = true
    await run(NOTE + `.querySelector('button').click()`)
    await browser.until(`$t.out() && !${NOTE}.querySelector('button').disabled`)
    assert.deepEqual(await browser.run(SHOWN), ['Subscribe again'], 'the server refused: it is still ended')
    state.isDown = false
    await run(NOTE + `.querySelector('button').click()`)
    await browser.until(`${NOTE}.textContent === ''`)
    assert.deepEqual(await browser.run(SHOWN), ['Unsubscribe'])
    assert.equal(await browser.run(`document.activeElement.textContent`), 'Unsubscribe', 'the focus is on the button in its place')
  })

  await suite.test('2025, in Korean, on a phone: once the stream could not be opened again', async () => {
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 900, deviceScaleFactor: 1, mobile: false })
    await subscribe('/rich-mcp', 'ko', ['구독', '구독 해제'])
    state.isDown = true
    breakOff()
    await browser.until(NOTE + '.textContent', 15000)
    assert.equal(await browser.run(NOTE + '.textContent'), '구독이 끊겼어요. 이 리소스가 바뀌어도 알림이 오지 않아요.다시 구독')
    assert.equal(await browser.run('document.documentElement.scrollWidth <= 360'), true, 'nothing is wider than a phone')
    state.isDown = false
    await run(NOTE + `.querySelector('button').click()`)
    await browser.until(`$t.button('구독 해제') && ${NOTE}.textContent === ''`)
  })
})

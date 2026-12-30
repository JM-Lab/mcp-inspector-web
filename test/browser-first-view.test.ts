/*
 * What a person sees first, coming by a link to run one tool, stays as calm as 0.1.4 drew it, whatever is added to the inspector:
 * no new row above the tabs or in the tool's pane, nothing pushed down by the height of a row, nothing past the sides, and no request
 * that 0.1.4 did not send.
 * What the browser steps use is in test/support/browser-harness.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { z } from 'zod/v4'
import type { McpFixture } from './support/mcp-server.ts'
import { browser, HELPERS, mcp, origin, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'

/*
 * Measured on the page below with 0.1.4 (commit c8fa83c), on macOS with a mouse, but for `touch`: this file, run in a checkout of that
 * commit with a print in the place of the check. The rows are the same at every width and in both languages.
 *   server   from the top of the inspector to the open server, in pixels
 *   tabs     from the top of the open server to the tabs. Not as 0.1.4 had it (578 to 803): its sign-in box is one row once the server
 *            is connected (sign-in-fold.js), and these are measured with that
 *   run      from the tabs to the Run button
 * They are what is allowed, not what is wanted: where a change makes them smaller they can stay. A row takes the place of another one,
 * or stands in the folded part of one that is here. One that has to have a new name is written here in the place of the old.
 */
const ROWS = {
  above: ['mcpi-top', 'mcpi-arrival', 'mcpi-info', 'mcpi-proto-note', 'mcpi-auth', 'mcpi-instr'],
  /* mcpi-secret-note: under Run, so nothing is lower for it. */
  pane: ['H3', 'mcpi-desc', 'mcpi-form', 'mcpi-actions', 'mcpi-secret-note'],
}
type Heights = { server: number; tabs: number; run: number }
const SHOWN: Record<string, Record<string, Heights>> = {
  en: {
    360: { server: 270, tabs: 327, run: 354 },
    560: { server: 270, tabs: 321, run: 350 },
    760: { server: 270, tabs: 244, run: 350 },
    1200: { server: 270, tabs: 244, run: 262 },
    'touch 360': { server: 278, tabs: 373, run: 354 },
  },
  ko: {
    360: { server: 272, tabs: 308, run: 356 },
    560: { server: 272, tabs: 303, run: 351 },
    760: { server: 272, tabs: 245, run: 351 },
    1200: { server: 272, tabs: 245, run: 263 },
    'touch 360': { server: 280, tabs: 353, run: 356 },
  },
}
/*
 * How much lower something may be. With a mouse a new control has no height of its own here, so it is a line of small text that wraps in
 * another font, and a few pixels (Linux draws the same page up to 5 pixels off). With a finger, a line made into a control is one of 44px.
 */
const ROOM = 24
const ROOM_FOR_A_FINGER = 44

/*
 * What the page asked for until then, sorted: the request, the names of its headers, and the names in its params. Measured the same way,
 * with the MCP SDK that 0.1.4 came with (2.4.0). The first one goes out before the header is put in.
 */
const CAN = '(elicitation(form url) sampling)'
const META = ['clientCapabilities' + CAN, 'clientInfo(name version)', 'protocolVersion'].map((name) => 'io.modelcontextprotocol/' + name).join(' ')
const SESSION = 'mcp-protocol-version mcp-session-id x-test-key'
const ASKED = [
  ['POST server/discover', 'accept content-type mcp-method mcp-protocol-version', `(_meta(${META}))`],
  ['POST server/discover', 'accept content-type mcp-method mcp-protocol-version x-test-key', `(_meta(${META}))`],
  ['POST initialize', 'accept content-type x-test-key', `(capabilities${CAN} clientInfo(name version) protocolVersion)`],
  ['POST notifications/initialized', 'accept content-type ' + SESSION, ''],
  ['GET', 'accept ' + SESSION, ''],
  ...['tools/list', 'prompts/list', 'resources/list', 'resources/templates/list'].map((method) => ['POST ' + method, 'accept content-type ' + SESSION, '']),
].sort()
/* Runs before the inspector: keeps what the page asks for in window.asked. */
const RECORD = `window.asked = []
  const plainFetch = window.fetch
  const namesIn = (part) => {
    const names = part && typeof part === 'object' ? Object.keys(part).sort() : []
    return names.length ? '(' + names.map((name) => name + namesIn(part[name])).join(' ') + ')' : ''
  }
  window.fetch = async (...given) => {
    const request = new Request(...given)
    const { method = '', params } = await request.clone().json().catch(() => ({}))
    asked.push([(request.method + ' ' + method).trim(), [...request.headers.keys()].sort().join(' '), namesIn(params)])
    return plainFetch(...given)
  }`

type View = Heights & { above: string[]; pane: string[]; past: string[] }
const VIEW = `(() => {
  const seen = (part) => part.getClientRects().length > 0 && part.getBoundingClientRect().height > 0
  const topOf = (part) => document.querySelector(part).getBoundingClientRect().top
  /* A row that is folded now is still the row its words were. All folds share a class, which does not say which one it is. */
  const nameOf = (row) => {
    const { classList } = row.querySelector(':scope > summary[class]') || row
    return [...classList].find((name) => name !== 'mcpi-fold') || classList[0] || row.tagName
  }
  const rowsOf = (parts) => parts.filter(seen).map(nameOf)
  const main = [...document.querySelector('.mcpi-main').children]
  const actions = document.querySelector('.mcpi-pane .mcpi-actions')
  return {
    above: rowsOf(main.slice(0, main.indexOf(document.querySelector('.mcpi-tabs')))),
    pane: rowsOf([...actions.parentElement.children]),
    server: Math.round(topOf('.mcpi-main') - topOf('#mcpi')),
    tabs: Math.round(topOf('.mcpi-tabs') - topOf('.mcpi-main')),
    run: Math.round(topOf('.mcpi-pane .mcpi-run') - topOf('.mcpi-tabs')),
    past: [...document.querySelectorAll('#mcpi *')].filter((part) => seen(part) && part.getBoundingClientRect().right > innerWidth + 1 && !part.closest('.is-compact')).map(nameOf)
      .concat(document.documentElement.scrollWidth > innerWidth ? ['the page scrolls sideways'] : []),
  }
})()`

/* What is more than 0.1.4 drew, in words. */
function moreThan(view: View, shown: Heights, room: number) {
  const more = [...new Set(view.past)].map((name) => 'past the side: ' + name)
  for (const part of ['above', 'pane'] as const) {
    const left = [...ROWS[part]]
    for (const row of view[part])
      if (left.includes(row)) left.splice(left.indexOf(row), 1)
      else more.push('a new row: ' + row)
  }
  for (const [part, what] of [
    ['server', 'the open server'],
    ['tabs', 'the tabs'],
    ['run', 'the Run button'],
  ] as const)
    if (view[part] > shown[part] + room) more.push(`${what} at ${view[part]}, ${view[part] - shown[part]} lower`)
  return more
}

const addWeather: McpFixture['add'] = (mcpServer) => {
  mcpServer.registerTool(
    'weather',
    { description: 'The weather of a city.', inputSchema: z.object({ city: z.string().describe('Its name'), days: z.number().optional() }) },
    async () => ({ content: [{ type: 'text', text: 'sunny' }] }),
  )
}

useBrowser({
  /* A path that starts with /token wants a header (mcp-server.ts). */
  mcpFixtures: { '/token-weather': { add: addWeather } },
  /* The inspector as wide as the window. */
  pageRoute: (req, res, url) => {
    if (url.pathname !== '/first.html') return false
    const options = { lang: url.searchParams.get('lang'), registry: null, featured: false }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><title>first view</title><meta name="viewport" content="width=device-width">
<link rel="stylesheet" href="/mcp-inspector.css"><body style="margin: 0"><div id="mcpi"></div>
<script>${RECORD}; window.MCP_INSPECTOR = ${JSON.stringify(options)}</script><script src="/mcp-inspector.js"></script>`)
    return true
  },
})

test('browser: the first view of a tool link is no more than 0.1.4 drew', { skip, timeout: 180000 }, async (suite) => {
  suite.beforeEach(plainBrowser)

  /* A link to one tool of a server that wants a header, with the header put in and the server connected. */
  const arrive = async (lang: string, width: number) => {
    await browser.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false })
    await browser.go(origin + '/first.html')
    await browser.run(`localStorage.clear(); sessionStorage.clear()`)
    await browser.go(`${origin}/first.html?lang=${lang}&u=${mcp.base}/token-weather&h=x-test-key&tool=weather&a.city=Seoul`)
    await browser.run(HELPERS)
    await browser.until(`document.querySelector('.mcpi-token .mcpi-header-row')`)
    await browser.run(
      `$t.set(document.querySelectorAll('.mcpi-token input:not([type=checkbox])')[1], 'secret'); document.querySelector('.mcpi-token').requestSubmit(); true`,
    )
    await browser.until(`document.querySelector('.mcpi-arrival.is-ok') && $t.field('city')?.value === 'Seoul' && $t.tab('Resources').querySelector('i')`)
    await browser.run(`document.fonts.ready.then(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))))`)
  }
  const view = () => browser.run(VIEW) as Promise<View>
  const asked = async () => ((await browser.run(`asked`)) as string[][]).sort()
  /* What is loaded in another way than by fetch(), but for what Chrome asks for by itself. */
  const loaded = async () => {
    const paths = `performance.getEntriesByType('resource').filter((one) => one.initiatorType !== 'fetch').map((one) => new URL(one.name).pathname)`
    return ((await browser.run(paths)) as string[]).filter((path) => path !== '/favicon.ico').sort()
  }
  const OWN_FILES = ['/mcp-inspector.css', '/mcp-inspector.js']

  for (const lang of ['en', 'ko'])
    await suite.test(`at 360, 560, 760 and 1200 pixels, and with a finger (${lang})`, async () => {
      for (const [size, shown] of Object.entries(SHOWN[lang])) {
        const isTouch = size.startsWith('touch')
        await browser.send('Emulation.setTouchEmulationEnabled', { enabled: isTouch })
        try {
          await arrive(lang, Number(size.replace('touch ', '')))
          assert.equal(await browser.run(`matchMedia('(pointer: coarse)').matches`), isTouch)
          assert.deepEqual(moreThan(await view(), shown, isTouch ? ROOM_FOR_A_FINGER : ROOM), [], `${lang} ${size}`)
          /* In both languages the same is asked for. That nothing comes later is the next step. */
          if (size === '360') {
            await browser.until(`asked.length >= ${ASKED.length}`)
            assert.deepEqual([await asked(), await loaded()], [ASKED, OWN_FILES], lang)
          }
        } finally {
          await browser.send('Emulation.setTouchEmulationEnabled', { enabled: false })
        }
      }
    })

  await suite.test('the server is asked for what 0.1.4 asked it for, and for nothing more a second later', async () => {
    await arrive('en', 360)
    await sleep(1000)
    assert.deepEqual([await asked(), await loaded()], [ASKED, OWN_FILES])
  })

  await suite.test('while the server is connected the notice has its words alone, and nothing to close it with (ko, en)', async () => {
    const notice = `document.querySelector('.mcpi-arrival')`
    for (const [lang, words] of [
      ['ko', '공유받은 서버에 연결하고 있어요.'],
      ['en', 'Connecting to the server shared with you.'],
    ]) {
      await browser.go(`${origin}/first.html?lang=${lang}&u=${mcp.base}/slow-mcp`)
      await browser.until(`${notice}?.classList.contains('is-wait')`)
      assert.deepEqual(await browser.run(`[${notice}.textContent, ${notice}.querySelectorAll('button').length]`), [words, 0])
    }
    /* Confirmed in Korean: browser-links.test.ts. */
    await browser.until(`${notice}.classList.contains('is-ok')`)
    assert.deepEqual(await browser.run(`[${notice}.querySelector('b').textContent, ${notice}.querySelectorAll('.mcpi-arrival-close').length]`), [
      'Connection confirmed.',
      1,
    ])
  })

  await suite.test('a row put above the tabs, in the notice, before Run or past the side is told', async () => {
    await arrive('en', 360)
    /* Against what is drawn now: this tells of a row of 44px, and the page has become lower than 0.1.4 by more than that. */
    const { server, tabs, run } = await view()
    const shown = { server, tabs, run }
    const withRow = async (html: string, before: string) => {
      await browser.run(`document.querySelector('${before}').insertAdjacentHTML('beforebegin', ${JSON.stringify(html)}); true`)
      const more = moreThan(await view(), shown, ROOM)
      await browser.run(`document.querySelector('${before}').previousElementSibling.remove(); true`)
      return more
    }
    assert.deepEqual(moreThan(await view(), shown, ROOM), [])
    assert.deepEqual(await withRow('<p class="mcpi-new" style="margin: 0; font-size: 0.72rem">one small line</p>', '.mcpi-tabs'), ['a new row: mcpi-new'])
    const fold = await withRow('<details class="mcpi-fold"><summary>Words</summary></details>', '.mcpi-pane .mcpi-actions')
    assert.equal(fold[0], 'a new row: mcpi-fold')
    for (const [before, what] of [
      ['.mcpi-arrival b', 'the tabs'],
      ['.mcpi-add', 'the open server'],
    ])
      assert.match((await withRow('<div style="height: 44px"></div>', before)).join(), new RegExp('^' + what + ' at \\d+, \\d+ lower$'))
    /* The sign-in is one row by now: what stands in its folded part pushes nothing down. */
    assert.deepEqual(await withRow('<div style="height: 44px"></div>', '.mcpi-token'), [])
    const wide = await withRow('<div class="mcpi-new" style="width: 400px; height: 1px"></div>', '.mcpi-arrival b')
    assert.ok(wide.includes('past the side: mcpi-new'), wide.join())
    assert.deepEqual(moreThan(await view(), shown, ROOM), [])
  })

  await suite.test('a row that is folded now is the row it was, and another fold in its place is told', async () => {
    await arrive('en', 360)
    /* Puts a row into a fold of these classes, closed, under a summary with this one. */
    const foldAs = async (row: string, cls: string, summaryClass = '') => {
      await browser.run(`(() => { const row = document.querySelector('${row}'), fold = document.createElement('details'), summary = document.createElement('summary')
        fold.className = '${cls}'
        if ('${summaryClass}') summary.className = '${summaryClass}'
        summary.textContent = 'Words'
        row.replaceWith(fold)
        fold.append(summary, row) })()`)
      return moreThan(await view(), SHOWN.en[360], ROOM)
    }
    assert.deepEqual(await foldAs('.mcpi-main > .mcpi-auth', 'mcpi-fold mcpi-auth'), [], 'the sign-in box, by its own class')
    /* The line about the server is such a fold by itself (connection-fold.js), told by the class of its words. */
    assert.equal(await browser.run(`document.querySelector('.mcpi-main > details.mcpi-conn > summary').classList.contains('mcpi-info')`), true)
    assert.ok((await view()).above.includes('mcpi-info'))
    assert.deepEqual(await foldAs('.mcpi-main > .mcpi-auth', 'mcpi-fold mcpi-other'), ['a new row: mcpi-other'])
  })

  await suite.test('no uncaught errors in the page', () => {
    assert.deepEqual(browser.errors, [])
  })
})

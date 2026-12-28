/*
 * The page npx mcp-inspector-web opens, in a browser: the command itself (bin/mcp-inspector-web.js) serves it here, with the
 * files of dist/ as they were last built. It is demo/index.html, whose language picker has its own steps in
 * browser-cards.test.ts; these check that the whole page works from the command: its title, picker and link to the source,
 * both languages, a phone's width, and a server opened by a link.
 * What the browser steps use is in test/support/browser-harness.ts.
 */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { browser, mcp, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'

useBrowser()

const built = existsSync(new URL('../dist/mcp-inspector.js', import.meta.url))
let cli: ChildProcess | undefined
let base = ''
before(async () => {
  if (skip || !built) return
  cli = spawn(process.execPath, [new URL('../bin/mcp-inspector-web.js', import.meta.url).pathname, '--no-open', '--port=0'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  base = await new Promise((resolve, reject) => {
    let out = ''
    cli!.stdout!.on('data', (chunk) => {
      out += chunk
      const address = out.match(/http:\/\/localhost:\d+/)
      if (address) resolve(address[0])
    })
    cli!.on('exit', (code) => reject(new Error('exited ' + code + ': ' + out)))
  })
})
after(() => {
  cli?.kill()
})

test('browser: the page of npx mcp-inspector-web', { skip: skip || (!built && 'run npm run build first'), timeout: 120000 }, async (suite) => {
  /* The page asks the registry and the icons of its featured servers: none of that leaves this computer in a test. */
  suite.beforeEach(async () => {
    await plainBrowser()
    await browser.send('Network.setBlockedURLs', { urls: ['https://*'] })
  })
  const asLang = async (language: string, then: () => Promise<void>) => {
    const { identifier } = await browser.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `Object.defineProperty(navigator, 'language', { get: () => '${language}' })`,
    })
    try {
      await then()
    } finally {
      await browser.send('Page.removeScriptToEvaluateOnNewDocument', { identifier })
    }
  }
  const header = `[document.querySelector('header h1').textContent, document.querySelector('header .side .lang + .repo').href, document.title]`
  const picked = `[document.documentElement.lang, document.getElementById('lang').value]`
  const fits = `document.documentElement.scrollWidth <= innerWidth`

  await suite.test('is a whole page: the title, the language picker and the link to the source stand above the inspector', async () => {
    await asLang('en-US', async () => {
      await browser.go(base + '/')
      await browser.run(`localStorage.removeItem('mcpi-demo-lang'); true`)
      await browser.go(base + '/')
      assert.deepEqual(await browser.run(header), ['MCP Inspector Web', 'https://github.com/JM-Lab/mcp-inspector-web', 'MCP Inspector Web'])
      assert.deepEqual(await browser.run(picked), ['en', 'en'])
      assert.match(await browser.run(`document.querySelector('.lede').textContent`), /nothing to install/)
      await browser.until(`document.querySelector('#mcpi').textContent.includes('Connect to a server')`)
      /* The header comes first, then the inspector, in one column of the same width. */
      const order = await browser.run(
        `(() => { const rectOf = (selector) => document.querySelector(selector).getBoundingClientRect(); const top = rectOf('header'), inspector = rectOf('#mcpi'); return [top.bottom <= inspector.top, Math.round(top.left) === Math.round(inspector.left), Math.round(top.right) === Math.round(inspector.right)] })()`,
      )
      assert.deepEqual(order, [true, true, true])
      assert.equal(await browser.run(fits), true)
    })
  })

  await suite.test('is in Korean for a Korean browser, and the picker changes it and is remembered', async () => {
    await asLang('ko-KR', async () => {
      await browser.go(base + '/')
      assert.deepEqual(await browser.run(picked), ['ko', 'ko'])
      assert.match(await browser.run(`document.querySelector('.lede').textContent`), /설치 없이/)
      await browser.until(`document.querySelector('#mcpi').textContent.includes('서버 주소로 연결')`)
      await browser.run(`const langSelect = document.getElementById('lang'); langSelect.value = 'en'; langSelect.dispatchEvent(new Event('change')); true`)
      await browser.until(`document.documentElement.lang === 'en'`)
      await browser.until(`document.querySelector('#mcpi').textContent.includes('Connect to a server')`)
      await browser.go(base + '/')
      assert.deepEqual(await browser.run(picked), ['en', 'en'], 'English stays on the next visit, in a Korean browser')
      /* A link can still name the language. */
      await browser.go(base + '/?lang=ko')
      assert.deepEqual(await browser.run(picked), ['ko', 'ko'])
      await browser.run(`localStorage.removeItem('mcpi-demo-lang'); true`)
    })
  })

  await suite.test('fits a phone: the title, the picker and the GitHub mark on one row, nothing past the sides', async () => {
    for (const language of ['en-US', 'ko-KR']) {
      await asLang(language, async () => {
        await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: true })
        await browser.go(base + '/')
        await browser.until(
          `document.querySelector('#mcpi').textContent.includes(${JSON.stringify(language === 'ko-KR' ? '서버 주소로 연결' : 'Connect to a server')})`,
        )
        const row = await browser.run(
          `(() => { const rectOf = (selector) => document.querySelector(selector).getBoundingClientRect(); const heading = rectOf('header h1'), lang = rectOf('.lang'), repo = rectOf('.repo'); return [Math.abs(lang.top - repo.top) < 4, lang.right <= repo.left, repo.right <= innerWidth, heading.right <= lang.left + 1] })()`,
        )
        assert.deepEqual(row, [true, true, true, true], language)
        assert.equal(await browser.run(fits), true, language)
      })
    }
  })

  await suite.test('opens a server named by a link, as the hosted page does', async () => {
    await asLang('en-US', async () => {
      await browser.go(base + '/?u=' + mcp.base + '/mcp')
      await browser.until(`document.querySelector('.mcpi-arrival.is-ok')`, 15000)
      assert.match(await browser.run(`document.querySelector('.mcpi-arrival').textContent`), /Connection confirmed/)
      assert.equal(await browser.run(`document.querySelector('header h1') !== null && document.getElementById('lang').value`), 'en')
    })
  })

  await suite.test('no uncaught errors in the page', () => assert.deepEqual(browser.errors, []))
})

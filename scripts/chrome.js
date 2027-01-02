/*
 * Drives a headless Chrome over the DevTools protocol, with no extra packages.
 * Used by the browser tests (test/support/browser-harness.ts) and the README screenshots (scripts/screenshots.js).
 *
 *   findChrome()                      the Chrome or Chromium to run (CHROME overrides), or null
 *   const browser = await openChrome({ width, height, scale, args, startMs })   args: more Chrome flags, startMs: how long it may take to start
 *   await browser.go(url)             navigates and waits for the load event
 *   await browser.run(js)             evaluates an expression in the page (promises are awaited) and returns its value
 *   await browser.until(js, ms)       waits until an expression is truthy, and returns it
 *   await browser.shot(clip)          a PNG (Buffer) of the page, or of clip { x, y, width, height }
 *   browser.errors                    uncaught errors and unhandled rejections in the page
 *   await browser.requested()         a list that every address the browser asks for from now on is added to, as it asks
 *   await browser.answered(pattern, answer)   answers what the page asks of the addresses of a pattern ('https://a.example/*') in
 *                                     place of the network: answer(url) gives { status, type, body }, or nothing and the request
 *                                     fails. Resolves to a function that ends it.
 *   await browser.tab()               another tab of the same browser: { run, until, close }. What it keeps for the tab is its own, and gone once closed
 *   await browser.close()
 *
 * With MCPI_COVERAGE=<dir>, it records which code of the page's scripts ran (V8 block coverage), before each navigation
 * and on close, into <dir>/chrome-<pid>.json, for scripts/coverage.js.
 */
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
]
const ON_PATH = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']

export function findChrome() {
  if (process.env.CHROME) return process.env.CHROME
  const local = CANDIDATES.find((candidatePath) => existsSync(candidatePath))
  if (local) return local
  for (const name of ON_PATH) {
    try {
      return execFileSync('which', [name], { encoding: 'utf8' }).trim() || null
    } catch {}
  }
  return null
}

/* Linux CI runners (GitHub's Ubuntu 24.04) block the user namespaces Chrome's sandbox needs. Only there is it turned off. */
const SANDBOX = process.env.CI && process.platform === 'linux' ? ['--no-sandbox'] : []
/*
 * No back-forward cache: on Linux it keeps a page the tests left with its MCP event streams open, and once six of them hold
 * a host's connections, the next page's requests to that host wait for good.
 */
const NO_BFCACHE = ['--disable-features=BackForwardCache']

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function untilTrue(run, expression, ms = 10000) {
  const deadline = Date.now() + ms
  for (;;) {
    const value = await run(expression).catch(() => undefined)
    if (value) return value
    if (Date.now() > deadline) throw new Error('Timed out waiting for: ' + expression)
    await sleep(50)
  }
}

export async function openChrome({ width = 1200, height = 900, scale = 1, args = [], startMs = 20000 } = {}) {
  const chromePath = findChrome()
  if (!chromePath) throw new Error('No Chrome found. Set CHROME to its path.')
  const profile = mkdtempSync(join(tmpdir(), 'mcpi-chrome-'))
  const chrome = spawn(
    chromePath,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      '--user-data-dir=' + profile,
      '--no-first-run',
      '--no-default-browser-check',
      '--hide-scrollbars',
      '--lang=en-US',
      ...NO_BFCACHE,
      ...SANDBOX,
      ...args,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  )
  /* Chrome's crash handler can stay after Chrome is gone, holding the stderr it was started with: left open, that keeps node from ending. */
  const letGo = () => {
    chrome.stderr.destroy()
    /* Chrome's helper processes on Linux can still be writing to the profile; a temp folder left behind is no reason to fail. */
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    } catch {}
  }
  /* Chrome prints the DevTools address on stderr once it listens. */
  const wsBrowser = await new Promise((resolve, reject) => {
    let stderrText = ''
    /* A Chrome that hangs as it starts would keep node waiting for it: a test run then ends only at the limit of its job. */
    const timer = setTimeout(() => {
      chrome.kill('SIGKILL')
      reject(new Error('Chrome did not start: ' + stderrText.slice(-400)))
    }, startMs)
    chrome.stderr.on('data', (chunk) => {
      stderrText += chunk
      const listening = stderrText.match(/DevTools listening on (ws:\/\/\S+)/)
      if (listening) {
        clearTimeout(timer)
        resolve(listening[1])
      }
    })
    chrome.once('exit', () => {
      clearTimeout(timer)
      reject(new Error('Chrome exited: ' + stderrText.slice(-400)))
    })
  }).catch((error) => {
    letGo()
    throw error
  })
  const port = new URL(wsBrowser).port
  let target
  for (let attempt = 0; attempt < 50 && !target; attempt++) {
    target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((candidate) => candidate.type === 'page')
    if (!target) await sleep(100)
  }
  const socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve)
    socket.addEventListener('error', reject)
  })

  let lastRequestId = 0
  const pending = new Map()
  const waiters = []
  const errors = []
  const requestLists = []
  /* The navigations whose page has loaded, by the id Page.navigate gave them, and who waits for one. */
  const loaded = new Set()
  const loadWaiters = new Map()
  socket.addEventListener('message', (message) => {
    const data = JSON.parse(message.data)
    if (data.id && pending.has(data.id)) {
      pending.get(data.id)(data)
      pending.delete(data.id)
      return
    }
    if (data.method === 'Runtime.exceptionThrown') {
      const details = data.params.exceptionDetails
      errors.push((details.exception && details.exception.description) || details.text)
    }
    if (data.method === 'Network.requestWillBeSent') for (const list of requestLists) list.push(data.params.request.url)
    if (data.method === 'Fetch.requestPaused') answerPaused(data.params)
    if (data.method === 'Page.lifecycleEvent' && data.params.name === 'load') {
      loaded.add(data.params.loaderId)
      const tellLoaded = loadWaiters.get(data.params.loaderId)
      if (typeof tellLoaded === 'function') tellLoaded()
    }
    for (const waiter of waiters.splice(0))
      if (waiter.method === data.method) waiter.resolve(data.params)
      else waiters.push(waiter)
  })
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const requestId = ++lastRequestId
      pending.set(requestId, (response) => (response.error ? reject(new Error(method + ': ' + response.error.message)) : resolve(response.result)))
      socket.send(JSON.stringify({ id: requestId, method, params }))
    })
  const event = (method) => new Promise((resolve) => waiters.push({ method, resolve }))
  /* What answers in place of the network (answered()), each for the addresses of its pattern. */
  const answerers = []
  const sameAnswerers = () =>
    answerers.length ? send('Fetch.enable', { patterns: answerers.map(({ urlPattern }) => ({ urlPattern })) }) : send('Fetch.disable')
  function answerPaused({ requestId, request }) {
    const answerer = answerers.find((other) => other.matches.test(request.url))
    const answer = answerer && answerer.answer(request.url)
    const answering = answer
      ? send('Fetch.fulfillRequest', {
          requestId,
          responseCode: answer.status || 200,
          responseHeaders: [{ name: 'content-type', value: answer.type || 'text/plain' }],
          body: Buffer.from(answer.body || '').toString('base64'),
        })
      : send('Fetch.failRequest', { requestId, errorReason: 'Failed' })
    /* The page that asked may be gone by now. */
    answering.catch(() => {})
  }

  await send('Page.enable')
  await send('Page.setLifecycleEventsEnabled', { enabled: true })
  await send('Runtime.enable')
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false })
  await send('Emulation.setLocaleOverride', { locale: 'en-US' })
  await send('Emulation.setTimezoneOverride', { timezoneId: 'America/Los_Angeles' })
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] })
  /* Some sites treat HeadlessChrome differently; look like the browser people use. */
  const userAgent = (await send('Browser.getVersion')).userAgent.replace('HeadlessChrome', 'Chrome')
  await send('Network.setUserAgentOverride', { userAgent, acceptLanguage: 'en-US,en' })

  const coverDir = process.env.MCPI_COVERAGE
  const covered = []
  const sources = new Map()
  if (coverDir) {
    await send('Debugger.enable')
    await send('Profiler.enable')
    await send('Profiler.startPreciseCoverage', { callCount: true, detailed: true })
  }
  async function collectCoverage() {
    if (!coverDir) return
    const { result } = await send('Profiler.takePreciseCoverage').catch(() => ({ result: [] }))
    for (const script of result) {
      if (!/^https?:\/\/127\.0\.0\.1:\d+\/[^?]*\.js/.test(script.url)) continue
      const scriptUrl = script.url.replace(/\?.*$/, '')
      if (!sources.has(scriptUrl))
        sources.set(scriptUrl, (await send('Debugger.getScriptSource', { scriptId: script.scriptId }).catch(() => ({}))).scriptSource || '')
      covered.push({ url: scriptUrl, functions: script.functions })
    }
  }

  const run = async (expression) => {
    const evaluation = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    const { exceptionDetails } = evaluation
    if (exceptionDetails) throw new Error((exceptionDetails.exception && exceptionDetails.exception.description) || exceptionDetails.text)
    return evaluation.result.value
  }
  return {
    errors,
    send,
    run,
    /*
     * Waits for the load of this navigation, by its id. The next load event may belong to a page that was still coming in when go was
     * called (one on its way back from a sign-in), and the step after would then meet a page that is not there yet.
     */
    async go(url) {
      await collectCoverage()
      const anyLoad = event('Page.loadEventFired')
      const { loaderId } = await send('Page.navigate', { url })
      /* Within the same document (only the part after # changed) there is no navigation to wait for by an id. */
      if (!loaderId) return anyLoad
      if (!loaded.has(loaderId)) await new Promise((resolve) => loadWaiters.set(loaderId, resolve))
      loadWaiters.delete(loaderId)
    },
    /* Asked for, not answered: an address nothing answers at is in the list too. */
    async requested() {
      const list = []
      requestLists.push(list)
      await send('Network.enable')
      return list
    },
    async answered(urlPattern, answer) {
      const matches = new RegExp(
        '^' +
          urlPattern
            .split('*')
            .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
            .join('.*') +
          '$',
      )
      const answerer = { urlPattern, matches, answer }
      answerers.push(answerer)
      await sameAnswerers()
      return async () => {
        answerers.splice(answerers.indexOf(answerer), 1)
        await sameAnswerers()
      }
    },
    until: (expression, ms) => untilTrue(run, expression, ms),
    async tab() {
      const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
      const tabSocket = new WebSocket(`ws://127.0.0.1:${port}/devtools/page/${targetId}`)
      await new Promise((resolve, reject) => {
        tabSocket.addEventListener('open', resolve)
        tabSocket.addEventListener('error', reject)
      })
      const answers = new Map()
      tabSocket.addEventListener('message', (message) => {
        const { id, result, error } = JSON.parse(message.data)
        if (answers.has(id)) answers.get(id)(error ? { exceptionDetails: { text: error.message } } : result)
        answers.delete(id)
      })
      let asked = 0
      const runThere = async (expression) => {
        const { exceptionDetails, result } = await new Promise((resolve) => {
          answers.set(++asked, resolve)
          tabSocket.send(JSON.stringify({ id: asked, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }))
        })
        if (exceptionDetails) throw new Error((exceptionDetails.exception && exceptionDetails.exception.description) || exceptionDetails.text)
        return result.value
      }
      return {
        run: runThere,
        until: (expression, ms) => untilTrue(runThere, expression, ms),
        async close() {
          await send('Target.closeTarget', { targetId })
          tabSocket.close()
        },
      }
    },
    async shot(clip) {
      const screenshot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: !!clip, clip: clip ? { ...clip, scale: 1 } : undefined })
      return Buffer.from(screenshot.data, 'base64')
    },
    async close() {
      await collectCoverage()
      if (coverDir) {
        mkdirSync(coverDir, { recursive: true })
        writeFileSync(join(coverDir, `chrome-${process.pid}-${Date.now()}.json`), JSON.stringify({ sources: Object.fromEntries(sources), covered }))
      }
      socket.close()
      const exited = new Promise((resolve) => chrome.once('exit', resolve))
      chrome.kill()
      await exited
      letGo()
    },
  }
}

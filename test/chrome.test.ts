/*
 * scripts/chrome.js itself, for what no page shows: the process that opened Chrome is free to end once Chrome is closed.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { findChrome } from '../scripts/chrome.js'
import { skip } from './support/browser-harness.ts'

/*
 * Chrome's crash handler sometimes stays after Chrome is gone, and it holds the stderr Chrome was started with. A stand-in
 * does the same here for a minute: a wrapper starts it beside Chrome, on the same stderr.
 */
test(
  'chrome.js: a helper that outlives Chrome and holds its stderr does not keep node from ending after close()',
  { skip: skip || (process.platform === 'win32' && 'the wrapper is a shell script'), timeout: 120000 },
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcpi-chrome-test-'))
    const wrapper = join(dir, 'chrome-and-a-helper-that-stays')
    const helperPidFile = join(dir, 'helper.pid')
    writeFileSync(wrapper, `#!/bin/sh\nsleep 60 &\necho $! > "${helperPidFile}"\nexec "${findChrome()}" "$@"\n`)
    chmodSync(wrapper, 0o755)
    const opensAndCloses = `import { openChrome } from ${JSON.stringify(new URL('../scripts/chrome.js', import.meta.url).href)}
const browser = await openChrome()
await browser.close()
console.log('closed')`
    try {
      const node = spawn(process.execPath, ['--input-type=module', '-e', opensAndCloses], {
        env: { ...process.env, CHROME: wrapper, MCPI_COVERAGE: '' },
        stdio: ['ignore', 'pipe', 'inherit'],
      })
      /* From the moment close() has returned, node gets ten seconds to end by itself; the helper holds on for most of a minute. */
      let givenUp: NodeJS.Timeout | undefined
      node.stdout.on('data', () => {
        givenUp ||= setTimeout(() => node.kill('SIGKILL'), 10000)
      })
      const ended = await new Promise((resolve) => node.once('exit', (code, signal) => resolve(signal || code)))
      clearTimeout(givenUp)
      assert.ok(givenUp, 'Chrome was opened and closed')
      assert.equal(ended, 0, 'node ended by itself')
      assert.doesNotThrow(() => process.kill(Number(readFileSync(helperPidFile, 'utf8')), 0), 'the helper was still there, holding the stderr')
    } finally {
      try {
        process.kill(Number(readFileSync(helperPidFile, 'utf8')))
      } catch {}
      rmSync(dir, { recursive: true, force: true })
    }
  },
)

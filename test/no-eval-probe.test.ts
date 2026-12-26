/*
 * The eval probe (src/no-eval-probe.js): zod is told not to compile its checks, so it never tries `new Function`, which a page with a
 * strict Content-Security-Policy reports. A page that chose for itself keeps its choice.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'

const run = promisify(execFile)
const repo = fileURLToPath(new URL('..', import.meta.url))
const probe = new URL('../src/no-eval-probe.js', import.meta.url).href
/* In a process of its own: zod keeps its settings on globalThis, and the choice is made once, when the file loads. */
const inNode = async (code: string) => JSON.parse((await run(process.execPath, ['--input-type=module', '-e', code], { cwd: repo })).stdout)
/* Counts each time code is made from a text, as `new Function('')` does, while an object is checked. */
const COUNTED = `const real = globalThis.Function; let made = 0
globalThis.Function = new Proxy(real, { construct(target, args) { made++; return Reflect.construct(target, args) } })
const { z } = await import('zod/v4')
z.object({ name: z.string() }).parse({ name: 'a' })`

test('zod does not try to compile once the file is loaded, where it would without it', async () => {
  const withIt = await inNode(`await import(${JSON.stringify(probe)})\n${COUNTED}\nconsole.log(JSON.stringify({ made, jitless: z.config().jitless }))`)
  assert.deepEqual(withIt, { made: 0, jitless: true })
  const without = await inNode(`${COUNTED}\nconsole.log(JSON.stringify({ made, jitless: z.config().jitless ?? null }))`)
  assert.equal(without.jitless, null)
  assert.ok(without.made > 0, 'the try this file is for')
})

test('a page that chose for itself keeps its choice, either way', async () => {
  for (const chosen of [false, true]) {
    const code = `const { config } = await import('zod/v4/core'); config({ jitless: ${chosen} })
await import(${JSON.stringify(probe)})
console.log(JSON.stringify(config().jitless))`
    assert.equal(await inNode(code), chosen)
  }
})

test('the SDK is loaded after it in every file that loads the SDK', async () => {
  const { readdirSync, readFileSync } = await import('node:fs')
  const files = readdirSync(new URL('../src/', import.meta.url)).filter((file) => file.endsWith('.js'))
  const loadsSdk = files.filter((file) => /from '@modelcontextprotocol\//.test(readFileSync(new URL('../src/' + file, import.meta.url), 'utf8')))
  assert.ok(loadsSdk.length > 0)
  for (const file of loadsSdk) {
    const source = readFileSync(new URL('../src/' + file, import.meta.url), 'utf8')
    const first = source.indexOf("import './no-eval-probe.js'")
    assert.ok(first >= 0 && first < source.indexOf("from '@modelcontextprotocol/"), file)
  }
})

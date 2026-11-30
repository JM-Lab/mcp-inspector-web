/*
 * The type declarations (src/*.d.ts) name exactly what each module exports, so a TypeScript user sees no missing or stale name.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const declared = (file: string) => {
  const source = readFileSync(new URL('../src/' + file, import.meta.url), 'utf8')
  const names = new Set<string>()
  for (const [, name] of source.matchAll(/^export (?:function|const|class) (\w+)/gm)) names.add(name)
  for (const [, list] of source.matchAll(/^export \{([^}]+)\} from/gm)) for (const name of list.split(',')) names.add(name.trim())
  return names
}

for (const [dts, js, extra] of [
  ['lib.d.ts', 'lib.js', []],
  ['add-to-ai.d.ts', 'add-to-ai.js', []],
  ['debug.d.ts', 'debug.js', []],
  ['index.d.ts', 'index.js', ['lib.js']],
] as const) {
  test(`${dts} declares every export of ${js}, and nothing else`, async () => {
    const mod = await import('../src/' + js)
    const want = new Set(Object.keys(mod))
    const have = declared(dts)
    for (const more of extra) for (const name of declared(more.replace('.js', '.d.ts'))) have.add(name)
    assert.deepEqual([...want].filter((name) => !have.has(name)).sort(), [], 'exported but not declared')
    assert.deepEqual([...have].filter((name) => !want.has(name)).sort(), [], 'declared but not exported')
  })
}

test('index.d.ts: class Conn declares what the class gives callers (its fields and methods), and send takes its options', () => {
  const dts = readFileSync(new URL('../src/index.d.ts', import.meta.url), 'utf8')
  const block = dts.slice(dts.indexOf('export class Conn'), dts.indexOf('\n}', dts.indexOf('export class Conn')))
  const js = readFileSync(new URL('../src/conn.js', import.meta.url), 'utf8')
  const classSource = js.slice(js.indexOf('export class Conn'))
  /* Kept inside: the hooks, the open listen streams, and which connect() is current. */
  const inside = new Set(['hooks', 'listens', 'run', 'pending'])
  const fields = new Set([...classSource.matchAll(/this\.(\w+) = /g)].map(([, name]) => name).filter((name) => !inside.has(name)))
  const methods = [...classSource.matchAll(/^  (?:async )?(\w+)\(/gm)]
    .map(([, name]) => name)
    .filter((name) => name !== 'constructor' && name !== 'transport' && name !== 'listAll')
  for (const name of [...fields, ...methods]) assert.match(block, new RegExp('\\n  ' + name + '[?:(<]'), name)
  /* Read with its line breaks folded, so it holds however the declaration is formatted. */
  assert.match(block.replace(/\s+/g, ' '), /send\( ?method: string, params\?: Record<string, unknown>, opts\?: \{ signal\?: AbortSignal;? onprogress/)
})

test('debug.d.ts: TraceEvent names every field the trace writes on an event', () => {
  const dts = readFileSync(new URL('../src/debug.d.ts', import.meta.url), 'utf8')
  const block = dts.slice(dts.indexOf('export interface TraceEvent'), dts.indexOf('\n}', dts.indexOf('export interface TraceEvent')))
  const js = readFileSync(new URL('../src/trace.js', import.meta.url), 'utf8')
  const written = new Set<string>()
  for (const [, field] of js.matchAll(/\bevent\.(\w+) = /g)) written.add(field)
  for (const [, fieldList] of js.matchAll(/push\(\{\s*type: '(?:note|rpc|http)'([^}]*)\}/g))
    for (const [, field] of fieldList.matchAll(/(?:^|,)\s*(\w+):/g)) written.add(field)
  for (const field of ['held', 'restored', 'clientId', 'content', 'redirected', 'aborted']) written.add(field)
  for (const field of written) assert.match(block, new RegExp('\\n  ' + field + '\\??:'), field)
})

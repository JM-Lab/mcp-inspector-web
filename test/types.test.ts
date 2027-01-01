/*
 * The type declarations (src/*.d.ts) name exactly what each module exports, so a TypeScript user sees no missing or stale name.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'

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
  ['storage.d.ts', 'storage.js', []],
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

test('index.d.ts: class Conn declares what the class gives callers (its fields, getters and methods), and send takes its options', () => {
  const dts = readFileSync(new URL('../src/index.d.ts', import.meta.url), 'utf8')
  const block = dts.slice(dts.indexOf('export class Conn'), dts.indexOf('\n}', dts.indexOf('export class Conn')))
  const js = readFileSync(new URL('../src/conn.js', import.meta.url), 'utf8')
  const classSource = js.slice(js.indexOf('export class Conn'))
  /*
   * Kept inside: the hooks, the open listen streams, whether and when one is opened again, what was listed last, was left out of it or could
   * not be read (lists() gives all three), the time limits, which connect() is current, and what gives its error anew in another language.
   */
  const inside = new Set(['hooks', 'listens', 'isStreamGivenUp', 'reopening', 'listed', 'leftOut', 'unread', 'limits', 'run', 'pending', 'explained'])
  const fields = new Set([...classSource.matchAll(/this\.(\w+) = /g)].map(([, name]) => name).filter((name) => !inside.has(name)))
  const insideMethods = ['constructor', 'transport', 'listAll', 'reasonOf', 'dispatch']
  const methods = [...classSource.matchAll(/^  (?:async )?(\w+)\(/gm)].map(([, name]) => name).filter((name) => !insideMethods.includes(name))
  for (const name of [...fields, ...methods]) assert.match(block, new RegExp('\\n  ' + name + '[?:(<]'), name)
  for (const [, name] of classSource.matchAll(/^  get (\w+)\(/gm)) assert.match(block, new RegExp('\\n  readonly ' + name + ':'), name)
  /* What connect() reads of its options is what the declaration lets a caller give. */
  const connectSource = classSource.slice(classSource.indexOf('\n  async connect('), classSource.indexOf('\n  async send('))
  const [, connectOptions] = /\n {2}connect\(opts\?: \{([^}]*)\}/.exec(block)!
  const read = new Set([...connectSource.matchAll(/\bopts\.(\w+)/g)].map(([, name]) => name))
  assert.deepEqual([...connectOptions.matchAll(/(\w+)\?:/g)].map(([, name]) => name).sort(), [...read].sort())
  /* Read with its line breaks folded, so it holds however the declaration is formatted. */
  assert.match(block.replace(/\s+/g, ' '), /send\( ?method: string, params\?: Record<string, unknown>, opts\?: \{ signal\?: AbortSignal;? onprogress/)
})

test('index.d.ts: a server of options.servers takes the time limits that the server of a Conn does', () => {
  const dts = readFileSync(new URL('../src/index.d.ts', import.meta.url), 'utf8')
  for (const start of ['export interface PinnedServer', 'export type ConnServer']) {
    const block = dts.slice(dts.indexOf(start), dts.indexOf('\n}', dts.indexOf(start)))
    assert.match(block, /\n  timeouts\?: ServerTimeouts/, start)
  }
})

test('index.d.ts: ConnServer names every field of a server that the connection and its sign-in read', () => {
  const dts = readFileSync(new URL('../src/index.d.ts', import.meta.url), 'utf8')
  const block = dts.slice(dts.indexOf('export type ConnServer'), dts.indexOf('\n}', dts.indexOf('export type ConnServer')))
  const read = new Set<string>()
  for (const file of ['conn.js', 'oauth.js'])
    for (const [, field] of readFileSync(new URL('../src/' + file, import.meta.url), 'utf8').matchAll(/\bserver\.(\w+)/g)) read.add(field)
  assert.ok(read.size > 4, String([...read]))
  for (const field of read) assert.match(block, new RegExp('\\n  ' + field + '\\??:'), field)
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

test('a declaration names the file it imports, extension and all: left out, a project that resolves as Node does loses those types without a word', () => {
  const files = readdirSync(new URL('../src/', import.meta.url)).filter((file) => file.endsWith('.d.ts'))
  const imported = files.flatMap((file) =>
    [...readFileSync(new URL('../src/' + file, import.meta.url), 'utf8').matchAll(/(?:from |import\()'(\.[^']+)'/g)].map(([, path]) => path),
  )
  assert.ok(imported.length > 4, String(imported))
  for (const path of imported) assert.ok(path.endsWith('.js') && existsSync(new URL('../src/' + path.replace(/js$/, 'd.ts'), import.meta.url)), path)
})

test('the stylesheet has types beside it, so TypeScript takes the import line of the README', () => {
  const { exports } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.match(readFileSync(new URL('../README.md', import.meta.url), 'utf8'), /^import 'mcp-inspector-web\/style\.css'$/m)
  assert.deepEqual(Object.keys(exports['./style.css']), ['types', 'default'])
  for (const path of Object.values(exports['./style.css']) as string[]) assert.ok(existsSync(new URL('../' + path, import.meta.url)), path)
})

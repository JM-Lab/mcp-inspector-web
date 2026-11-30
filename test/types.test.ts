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

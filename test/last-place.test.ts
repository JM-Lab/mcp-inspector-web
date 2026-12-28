/* Where the person was (src/last-place.js), in the slot the inspector has for it: a tab goes by its own, and a new one by the last. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openKept } from '../src/kept.js'
import { lastPlace } from '../src/last-place.js'
import { storageOr } from '../src/storage.js'

const memory = () => storageOr(() => null)
const open = (local = memory(), session = memory()) => ({ local, session, place: lastPlace(openKept({ prefix: 'p', local, session }).kept.last) })

test('the last place: read as it was kept, by the tab itself first and in a new one as the last tab left it', () => {
  const first = open()
  assert.equal(first.place.read(), null, 'a first visit')
  first.place.keep({ server: 'a', tab: 'tools', item: 'find' })
  const second = open(first.local)
  assert.deepEqual(second.place.read(), { server: 'a', tab: 'tools', item: 'find' })
  second.place.keep({ server: 'b' })
  assert.deepEqual([first.place.read(), second.place.read()], [{ server: 'a', tab: 'tools', item: 'find' }, { server: 'b' }])
})

test('the last place: forgotten with its server and no other, and then it is known that the person emptied it', () => {
  const { place } = open()
  place.keep({ server: 'a', tab: 'debug' })
  place.forget('b')
  assert.deepEqual(place.read(), { server: 'a', tab: 'debug' })
  place.forget('a')
  assert.deepEqual(place.read(), { server: '' })
  const first = open()
  first.place.forget('a')
  assert.deepEqual(first.place.read(), { server: '' }, 'none was kept yet')
})

test('the last place: what is not one is none, and an odd tab or item is left out', () => {
  for (const [text, place] of [
    ['{broken', null],
    ['null', null],
    ['"a"', null],
    ['{"server":5}', null],
    ['{"server":"a","tab":5,"item":{}}', { server: 'a' }],
  ] as const) {
    const local = memory()
    local.setItem('p:last', text)
    assert.deepEqual(open(local).place.read(), place, text)
  }
})

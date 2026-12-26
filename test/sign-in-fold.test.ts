/*
 * The row of the sign-in fold (src/sign-in-fold.js), the parts that need no browser: what it says, and when it is looked at again.
 * The fold itself runs in browser-signin.test.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lookAgainIn, signInWords } from '../src/sign-in-fold.js'
import { STRINGS } from '../src/strings.js'

const NOON = Date.UTC(2026, 0, 5, 12)
const MINUTE = 60000
const clock = (at: number) => 'T' + (at - NOON) / MINUTE
const wordsOf = (lang: 'en' | 'ko', given: object) => signInWords(STRINGS[lang], { held: null, needed: false, names: [], now: NOON, clock, ...given })

test('the row says until when the token is good, that it ended, or only that one is held, in English and Korean', () => {
  const lasts = { endsAt: NOON + 30 * MINUTE }
  assert.deepEqual(wordsOf('en', { held: lasts }), { text: 'signed in, until T30', changed: false, endsAt: lasts.endsAt })
  assert.deepEqual(wordsOf('ko', { held: lasts }), { text: '인증됨, T30까지', changed: false, endsAt: lasts.endsAt })
  const ended = { endsAt: NOON - 5 * MINUTE }
  assert.deepEqual(wordsOf('en', { held: ended }), { text: 'signed in, the token expired T-5', changed: false, endsAt: 0 })
  assert.deepEqual(wordsOf('ko', { held: ended }), { text: '인증됨, 토큰은 T-5에 만료됨', changed: false, endsAt: 0 })
  assert.equal(wordsOf('en', { held: { endsAt: NOON } }).text, 'signed in, the token expired T0', 'at that very moment')
  for (const none of [null, 0, undefined]) {
    assert.deepEqual(wordsOf('en', { held: { endsAt: none } }), { text: 'signed in', changed: false, endsAt: 0 })
    assert.equal(wordsOf('ko', { held: { endsAt: none } }).text, '인증됨')
  }
})

test('the row names the headers that are sent, after the sign-in when there is both, and nothing when there is neither', () => {
  assert.equal(wordsOf('en', { names: ['X-Api-Key'] }).text, 'X-Api-Key')
  assert.equal(wordsOf('en', { names: ['X-Api-Key', 'X-Team'] }).text, 'X-Api-Key, X-Team')
  assert.equal(wordsOf('en', { held: { endsAt: null }, names: ['X-Team'] }).text, 'signed in | X-Team')
  assert.equal(wordsOf('ko', { held: { endsAt: NOON + MINUTE }, names: ['X-Team'] }).text, '인증됨, T1까지 | X-Team')
  assert.deepEqual(wordsOf('en', {}), { text: '', changed: false, endsAt: 0 })
})

test('a server that asks for a sign-in gets that word alone, in ink', () => {
  assert.deepEqual(wordsOf('en', { needed: true, held: { endsAt: NOON + MINUTE }, names: ['X-Team'] }), {
    text: 'needed',
    changed: true,
    endsAt: NOON + MINUTE,
  })
  assert.equal(wordsOf('ko', { needed: true }).text, '필요')
})

test('header names as long as a link likes to make them are cut', () => {
  const { text } = wordsOf('en', { names: ['X-' + 'a'.repeat(500), 'X-Other'] })
  assert.equal(text.length, 80)
  assert.ok(text.endsWith('…'))
  const many = wordsOf('en', { names: Array.from({ length: 200 }, (_, at) => 'X-' + at) }).text
  assert.equal(many.length, 80)
})

test('the row is looked at again when the token ends, a minute later at the earliest, and never while nobody sees it', () => {
  const hour = 60 * MINUTE
  assert.equal(lookAgainIn(NOON + hour, NOON, true), hour)
  assert.equal(lookAgainIn(NOON + MINUTE + 1, NOON, true), MINUTE + 1)
  for (const soon of [1, 1000, MINUTE - 1, MINUTE]) assert.equal(lookAgainIn(NOON + soon, NOON, true), MINUTE, soon + ' ms to go')
  assert.equal(lookAgainIn(NOON - 1, NOON, true), MINUTE, 'one that passed while nobody looked')
  assert.equal(lookAgainIn(NOON + 40 * 24 * hour, NOON, true), 24 * hour, 'no longer than a timer can wait')
  assert.equal(lookAgainIn(0, NOON, true), 0, 'no end, no wait')
  assert.equal(lookAgainIn(NOON + hour, NOON, false), 0, 'closed, or the page is not in front')
})

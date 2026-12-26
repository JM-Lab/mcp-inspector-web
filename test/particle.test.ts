/*
 * Korean particles after a name put in at run time (src/particle.js): the form follows how the name ends, and the Korean strings
 * write no particle apart from the word before it.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { endOf, withParticles } from '../src/particle.js'
import { fillWords } from '../src/lib.js'
import { fill } from '../src/qr-card.js'
import { STRINGS } from '../src/strings.js'
import { STRINGS as ADD_STRINGS } from '../src/add-to-ai-strings.js'
import { STRINGS as DEBUG_STRINGS } from '../src/debug-strings.js'

const all = (name: string) => withParticles(['을(를)', '이(가)', '은(는)', '와(과)', '(으)로'].map((pair) => name + pair).join(' '))

test('particle: Hangul is read from its last syllable, and 로 follows ㄹ', () => {
  assert.equal(all('날씨'), '날씨를 날씨가 날씨는 날씨와 날씨로')
  assert.equal(all('알잘 입시'), '알잘 입시를 알잘 입시가 알잘 입시는 알잘 입시와 알잘 입시로')
  assert.equal(all('검색'), '검색을 검색이 검색은 검색과 검색으로')
  assert.equal(all('서울'), '서울을 서울이 서울은 서울과 서울로')
})

test('particle: a number is read as it is said', () => {
  assert.deepEqual(
    ['401', '403', '404', '500', '429', '200', '410', '0', '1.5'].map((status) => withParticles(status + '(으)로')),
    ['401로', '403으로', '404로', '500으로', '429로', '200으로', '410으로', '0으로', '1.5로'],
  )
  assert.equal(withParticles('7을(를) 8이(가) 2은(는) 6와(과)'), '7을 8이 2는 6과')
})

test('particle: a Latin word is read as it is usually said in Korean', () => {
  const closed = ['Microsoft Learn', 'Cline', 'Replit', 'LibreChat', 'Gemini app', 'Slack', 'Notebook', 'Web', 'Mac', 'Chrome', 'example.com', 'JSON', 'Bing']
  const open = [
    'LM Studio',
    'Claude',
    'Cursor',
    'ChatGPT',
    'VS Code',
    'Codex CLI',
    'Mistral Le Chat',
    'GitHub',
    'Warp',
    'Amp',
    'Zed',
    'Hermes Agent',
    'OAuth',
    'Q',
    'https://x.example/mcp',
  ]
  for (const name of closed) assert.equal(withParticles(name + '을(를) ' + name + '이(가)'), name + '을 ' + name + '이', name)
  for (const name of open) assert.equal(withParticles(name + '을(를) ' + name + '이(가)'), name + '를 ' + name + '가', name)
  /* ㄹ at the end: 을, and 로. */
  assert.equal(all('Google'), 'Google을 Google이 Google은 Google과 Google로')
  assert.equal(all('URL'), 'URL을 URL이 URL은 URL과 URL로')
})

test('particle: a closing bracket or quote is passed over, and what cannot be read keeps the pair', () => {
  assert.equal(withParticles('Augment (auggie)을(를) "Docs"이(가) `검색`은(는)'), 'Augment (auggie)를 "Docs"가 `검색`은')
  assert.equal(withParticles('🚀을(를) テスト이(가) 을(를)'), '🚀을(를) テスト이(가) 을(를)')
  assert.deepEqual([endOf(''), endOf(null), endOf('한 '), endOf('a.')], [null, null, null, null])
  /* Each pair is read from what stands before it, also after one that stayed. */
  assert.equal(withParticles('🚀을(를) 서버이(가)'), '🚀을(를) 서버가')
  assert.equal(withParticles('no pair here, and {v} stays'), 'no pair here, and {v} stays')
})

test('particle: the functions that put a name into a string pick the form', () => {
  assert.equal(fillWords('{v}을(를) 가리켜요', { v: 'localhost:3000' }), 'localhost:3000을 가리켜요')
  assert.equal(fillWords('{a}(으)로 인증하러', { a: 'https://auth.example' }), 'https://auth.example로 인증하러')
  assert.equal(fill('{v}은(는) 여기', { v: 'Cline' }), 'Cline은 여기')
  assert.equal(fillWords(ADD_STRINGS.ko.title, { v: 'Microsoft Learn' }), 'Microsoft Learn을 AI 앱에 추가')
  assert.equal(fillWords(ADD_STRINGS.ko.title, { v: '알잘 입시' }), '알잘 입시를 AI 앱에 추가')
  assert.equal(fillWords(DEBUG_STRINGS.ko.hints.status, { host: 'x.example', status: 500 }), 'x.example 서버가 500으로 응답했어요.')
  assert.equal(fillWords(DEBUG_STRINGS.ko.hints.status, { host: 'x.example', status: 401 }), 'x.example 서버가 401로 응답했어요.')
  /* English has no pair, and is left as it is. */
  assert.equal(fillWords(ADD_STRINGS.en.title, { v: 'Cline' }), withParticles(fillWords(ADD_STRINGS.en.title, { v: 'Cline' })))
})

const texts = (value: unknown): string[] =>
  typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(texts) : []

test('the Korean strings write a particle onto the word before it, and a pair after a name that is put in', () => {
  const PARTICLE = '(으로|을|를|이|가|은|는|와|과|로|에서|에게|에|의|도|만)'
  for (const [file, strings] of Object.entries({ strings: STRINGS.ko, 'add-to-ai-strings': ADD_STRINGS.ko, 'debug-strings': DEBUG_STRINGS.ko })) {
    for (const text of texts(strings)) {
      /* "{v} 를", "OAuth 로": apart from its word. "이" alone also starts a noun phrase (이 서버), so it is not looked for. */
      assert.doesNotMatch(text, new RegExp('(\\}|[A-Za-z0-9>)\\]"`*]) ' + PARTICLE.replace('이|', '') + "(?=[ '`,.)]|$)"), file + ': ' + text)
      /* "{v}를": one form, whatever the name. 에, 에서, 의, 도 and 만 have one form. */
      assert.doesNotMatch(text, /\{\w+\}(으로|을|를|이|가|은|는|와|과|로)(?=[ '`,.)]|$)/, file + ': ' + text)
    }
  }
  /* Nothing of that notation is in the English. */
  for (const strings of [STRINGS.en, ADD_STRINGS.en, DEBUG_STRINGS.en]) for (const text of texts(strings)) assert.doesNotMatch(text, /[가-힣]/, text)
})

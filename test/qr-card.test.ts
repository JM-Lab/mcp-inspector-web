/*
 * qr-card.js: the words on the QR card, how they break into lines, and when a phone can share the picture. No browser.
 * The drawing and the popup are in test/browser-share.test.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cardText, wrapLines, fill, canShareImage, savedWords, saveWords, forgetWords, cardAccent, CARD_STRINGS } from '../src/qr-card.js'

const server = { link: 'https://aljal.kr/miw?u=a.example/mcp', name: 'Docs', url: 'https://a.example/mcp' }

test('cardText: the headline, the server line and the line under the QR, filled in', () => {
  assert.deepEqual(cardText({ ...server, tools: 3 }), { hero: CARD_STRINGS.en.hero, meta: 'Docs, 3 tools', scan: CARD_STRINGS.en.scan })
  assert.equal(cardText({ ...server, tools: 1 }).meta, 'Docs, 1 tool')
  assert.equal(cardText({ ...server, tools: 0 }).meta, 'Docs, 0 tools')
  assert.equal(cardText({ ...server, tools: null }).meta, 'Docs', 'no count when it is not known')
  assert.equal(cardText(server).meta, 'Docs')
})

test('cardText: a connect link names its AI client in the headline', () => {
  assert.equal(cardText({ ...server, client: 'LM Studio' }).hero, 'Add this MCP server\nto LM Studio')
  const ko = cardText({ ...server, client: 'LM Studio', tools: 4 }, { ui: CARD_STRINGS.ko })
  assert.equal(ko.hero, 'LM Studio에\n이 MCP 서버를 더하세요')
  assert.equal(ko.meta, 'Docs, 도구 4개')
})

test('cardText: any string can be replaced, and words typed in win over them', () => {
  const ui = { hero: 'Ask {name} anything', scan: 'Scan me' }
  assert.equal(cardText(server, { ui }).hero, 'Ask Docs anything')
  assert.equal(cardText(server, { ui }).scan, 'Scan me')
  assert.deepEqual(cardText(server, { ui, hero: 'Mine', scan: '' }), { hero: 'Mine', meta: 'Docs', scan: '' }, 'an empty line stays empty')
})

test('fill: known names are filled in, unknown ones are left as they are', () => {
  assert.equal(fill('{a} and {b}', { a: 1 }), '1 and {b}')
  assert.equal(fill('{a}', { a: 0 }), '0')
})

test('wrapLines: breaks at spaces, keeps line breaks, and breaks a word too long for a line', () => {
  const measure = (text: string) => text.length
  assert.deepEqual(wrapLines(measure, 'one two three four', 9), ['one two', 'three', 'four'])
  assert.deepEqual(wrapLines(measure, 'first\nsecond line', 20), ['first', 'second line'])
  assert.deepEqual(wrapLines(measure, 'abcdefghij', 4), ['abcd', 'efgh', 'ij'])
  assert.deepEqual(wrapLines(measure, '이 MCP 서버,\n브라우저에서 바로 써 보세요', 8), ['이 MCP', '서버,', '브라우저에서', '바로 써 보세요'])
  assert.deepEqual(wrapLines(measure, '', 10), [''])
})

test('canShareImage: only a phone whose share sheet takes image files', () => {
  const nav = (files: boolean) => ({ share: async () => {}, canShare: (data: { files?: unknown[] }) => !!data.files && files })
  assert.equal(canShareImage(nav(true), true), true)
  assert.equal(canShareImage(nav(true), false), false, 'a computer downloads or copies instead')
  assert.equal(canShareImage(nav(false), true), false, 'a share sheet that takes links only')
  assert.equal(canShareImage({ share: async () => {} }, true), false, 'no canShare: an older browser')
  assert.equal(
    canShareImage(
      {
        share: async () => {},
        canShare: () => {
          throw new Error('no')
        },
      },
      true,
    ),
    false,
  )
})

function memory() {
  const items = new Map<string, string>()
  return {
    getItem: (key: string) => (items.has(key) ? items.get(key)! : null),
    setItem: (key: string, value: string) => {
      items.set(key, value)
    },
    items,
  }
}

test('savedWords and saveWords: words typed for a link are kept for that link, and forgotten when put back', () => {
  const store = memory()
  const first = { hero: 'Try it', scan: 'Scan' }
  assert.equal(savedWords(store, 'a'), null)
  saveWords(store, 'a', { hero: 'Mine', scan: 'Scan' }, first)
  assert.deepEqual(savedWords(store, 'a'), { hero: 'Mine', scan: 'Scan' })
  assert.equal(savedWords(store, 'b'), null, 'another link has its own words')
  saveWords(store, 'a', first, first)
  assert.equal(savedWords(store, 'a'), null, 'the original words are not kept')
  assert.equal(savedWords(null, 'a'), null, 'no storage: nothing kept')
  saveWords(null, 'a', { hero: 'x', scan: '' }, first)
})

test('saveWords: only the last 50 links are kept, and broken or blocked storage does no harm', () => {
  const store = memory()
  const first = { hero: '', scan: '' }
  for (let number = 0; number < 60; number++) saveWords(store, 'l' + number, { hero: 'h' + number, scan: '' }, first)
  assert.equal(savedWords(store, 'l9'), null)
  assert.deepEqual(savedWords(store, 'l10'), { hero: 'h10', scan: '' })
  assert.deepEqual(savedWords(store, 'l59'), { hero: 'h59', scan: '' })
  store.items.set('mcpi:qr-card:words', 'not json')
  assert.equal(savedWords(store, 'l59'), null)
  const blocked = {
    getItem: () => {
      throw new Error('blocked')
    },
    setItem: () => {
      throw new Error('blocked')
    },
  }
  assert.doesNotThrow(() => saveWords(blocked, 'a', { hero: 'x', scan: '' }, first))
})

test('forgetWords: the words of the links asked for go, the others stay, and with none left the key goes', () => {
  const store = Object.assign(memory(), { removeItem: (key: string) => void store.items.delete(key) })
  for (const link of ['a', 'b', 'ab']) saveWords(store, link, { hero: link, scan: '' }, { hero: '', scan: '' })
  forgetWords(store, (link: string) => link.includes('a'))
  assert.deepEqual(JSON.parse(store.items.get('mcpi:qr-card:words')!), { b: { hero: 'b', scan: '' } })
  forgetWords(store, () => false)
  assert.deepEqual(savedWords(store, 'b'), { hero: 'b', scan: '' })
  forgetWords(store, () => true)
  assert.equal(store.items.size, 0)
  assert.doesNotThrow(() => forgetWords(null, () => true))
})

test('cardAccent: a color dark enough for a camera to find on white is kept, a lighter one gives way to the green', () => {
  assert.equal(cardAccent('#1f6253'), '#1f6253')
  assert.equal(cardAccent('#7a1fa2'), '#7a1fa2')
  assert.equal(cardAccent('#000000'), '#000000')
  assert.equal(cardAccent('#8a8a8a'), '#8a8a8a', 'just over 3 to 1')
  assert.equal(cardAccent('#999999'), '#1f6253', 'just under')
  assert.equal(cardAccent('#ffeb3b'), '#1f6253')
  assert.equal(cardAccent('#74c4a6'), '#1f6253')
  assert.equal(cardAccent('rgba(0, 0, 0, 0.2)'), '#1f6253', 'see-through')
  assert.equal(cardAccent(''), '#1f6253')
  assert.equal(cardAccent(undefined), '#1f6253')
})

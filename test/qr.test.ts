/*
 * qr.js: the QR code drawn on the share card. Every module is checked against qrcode-generator (a dev dependency only),
 * across lengths that cover the small versions, the 16-bit length field from version 10, and the version bits from 7.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import qrcode from 'qrcode-generator'
import { qrMatrix } from '../src/qr.js'

const CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789/-._'
const textOf = (len) => 'https://aljal.kr/miw?u=' + CHARS.repeat(Math.ceil(len / CHARS.length) + 1).slice(0, len)

function reference(text) {
  const code = qrcode(0, 'H')
  code.addData(text)
  code.make()
  const count = code.getModuleCount()
  return Array.from({ length: count }, (_, row) => Array.from({ length: count }, (_, col) => code.isDark(row, col)))
}

test('qrMatrix: the same modules as qrcode-generator, from version 1 up', () => {
  const sizes = new Set()
  for (const len of [0, 1, 5, 12, 20, 33, 47, 60, 80, 101, 130, 160, 200, 260, 400, 700]) {
    const text = textOf(len)
    const mine = qrMatrix(text)
    sizes.add(mine.length)
    assert.deepEqual(mine, reference(text), 'length ' + text.length)
  }
  assert.ok(sizes.size >= 8, 'many versions covered: ' + [...sizes].join(', '))
  assert.ok(
    [...sizes].some((size) => (size - 17) / 4 >= 10),
    'a version with the 16-bit length field',
  )
})

test('qrMatrix: real links, and text that is not ASCII goes in as UTF-8', () => {
  for (const link of [
    'https://aljal.kr/miw?u=learn.microsoft.com/api/mcp',
    'https://aljal.kr/miw?u=learn.microsoft.com/api/mcp&to=lmstudio',
    'https://aljal.kr/miw?r=io.github.upstash/context7',
  ]) {
    assert.deepEqual(qrMatrix(link), reference(link))
  }
  const ko = qrMatrix('알잘')
  assert.equal(ko.length, 21)
  /* The reference takes one byte per character, so compare with the UTF-8 bytes given to it as characters. */
  const bytes = String.fromCharCode(...new TextEncoder().encode('알잘'))
  assert.deepEqual(ko, reference(bytes))
})

test('qrMatrix: the finder patterns are where a camera looks for them', () => {
  const matrix = qrMatrix('https://aljal.kr/miw')
  const count = matrix.length
  for (const [top, left] of [
    [0, 0],
    [0, count - 7],
    [count - 7, 0],
  ]) {
    for (let offset = 0; offset < 7; offset++) {
      assert.equal(matrix[top][left + offset], true)
      assert.equal(matrix[top + 6][left + offset], true)
    }
    assert.equal(matrix[top + 1][left + 1], false)
    assert.equal(matrix[top + 3][left + 3], true)
  }
})

test('qrMatrix: too long for any version says so', () => {
  assert.throws(() => qrMatrix('x'.repeat(1300)), RangeError)
})

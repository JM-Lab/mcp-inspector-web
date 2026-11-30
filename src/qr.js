/*
 * A QR code for a link, at error correction level H (30% of it can be lost), so a mark can sit in its middle.
 * Byte mode, versions 1 to 40, the mask chosen by the usual penalty score. No DOM, and this file imports nothing.
 *
 *   qrMatrix(text)   rows of booleans (true is dark), with no quiet zone around them
 *
 * test/qr.test.ts checks every module against qrcode-generator (MIT), which this follows step by step.
 */

/* Per version, level H: blocks as count, total codewords, data codewords (one or two groups). */
const BLOCKS =
  '1 26 9|1 44 16|2 35 13|4 25 9|2 33 11 2 34 12|4 43 15|4 39 13 1 40 14|4 40 14 2 41 15|4 36 12 4 37 13|6 43 15 2 44 16|3 36 12 8 37 13|7 42 14 4 43 15|12 33 11 4 34 12|11 36 12 5 37 13|11 36 12 7 37 13|3 45 15 13 46 16|2 42 14 17 43 15|2 42 14 19 43 15|9 39 13 16 40 14|15 43 15 10 44 16|19 46 16 6 47 17|34 37 13|16 45 15 14 46 16|30 46 16 2 47 17|22 45 15 13 46 16|33 46 16 4 47 17|12 45 15 28 46 16|11 45 15 31 46 16|19 45 15 26 46 16|23 45 15 25 46 16|23 45 15 28 46 16|19 45 15 35 46 16|11 45 15 46 46 16|59 46 16 1 47 17|22 45 15 41 46 16|2 45 15 64 46 16|24 45 15 46 46 16|42 45 15 32 46 16|10 45 15 67 46 16|20 45 15 61 46 16'
    .split('|')
    .map((entry) => {
      const numbers = entry.split(' ').map(Number)
      const blocks = []
      for (let i = 0; i < numbers.length; i += 3) for (let j = 0; j < numbers[i]; j++) blocks.push([numbers[i + 1], numbers[i + 2]])
      return blocks
    })
/* Per version from 2, where the alignment patterns are centred. */
const ALIGNMENT_CENTRES = [[]].concat(
  '6 18|6 22|6 26|6 30|6 34|6 22 38|6 24 42|6 26 46|6 28 50|6 30 54|6 32 58|6 34 62|6 26 46 66|6 26 48 70|6 26 50 74|6 30 54 78|6 30 56 82|6 30 58 86|6 34 62 90|6 28 50 72 94|6 26 50 74 98|6 30 54 78 102|6 28 54 80 106|6 32 58 84 110|6 30 58 86 114|6 34 62 90 118|6 26 50 74 98 122|6 30 54 78 102 126|6 26 52 78 104 130|6 30 56 82 108 134|6 34 60 86 112 138|6 30 58 86 114 142|6 34 62 90 118 146|6 30 54 78 102 126 150|6 24 50 76 102 128 154|6 28 54 80 106 132 158|6 32 58 84 110 136 162|6 26 54 82 110 138 166|6 30 58 86 114 142 170'
    .split('|')
    .map((entry) => entry.split(' ').map(Number)),
)

/* The numbers the QR standard (ISO/IEC 18004) fixes. */
const LEVEL_H = 2
const FORMAT_GENERATOR = 0x537
const FORMAT_MASK = 0x5412
const VERSION_GENERATOR = 0x1f25
const BYTE_MODE = 4
const PAD_BYTES = [0xec, 0x11]
const PENALTY_SAME_NEIGHBORS = 3
const PENALTY_SQUARE = 3
const PENALTY_FINDER_LIKE = 40
const PENALTY_BALANCE = 10

/* GF(256) with the QR polynomial x^8 + x^4 + x^3 + x^2 + 1. */
const GF_EXP = new Array(256)
const GF_LOG = new Array(256)
for (let i = 0, value = 1; i < 256; i++) {
  GF_EXP[i] = value
  GF_LOG[value] = i
  value <<= 1
  if (value & 256) value ^= 0x11d
}
const multiply = (left, right) => (left && right ? GF_EXP[(GF_LOG[left] + GF_LOG[right]) % 255] : 0)

/* The error correction codewords of one block: the data, times x^count, modulo the generator of degree count. */
function correction(data, count) {
  let generator = [1]
  for (let i = 0; i < count; i++) {
    const next = new Array(generator.length + 1).fill(0)
    for (let j = 0; j < generator.length; j++) {
      next[j] ^= generator[j]
      next[j + 1] ^= multiply(generator[j], GF_EXP[i])
    }
    generator = next
  }
  const remainder = data.concat(new Array(count).fill(0))
  for (let i = 0; i < data.length; i++) {
    const factor = remainder[i]
    if (factor) for (let j = 0; j < generator.length; j++) remainder[i + j] ^= multiply(generator[j], factor)
  }
  return remainder.slice(data.length)
}

const bitLength = (value) => {
  let length = 0
  while (value) {
    length++
    value >>>= 1
  }
  return length
}
function bchCode(data, generator, shift) {
  let remainder = data << shift
  while (bitLength(remainder) - bitLength(generator) >= 0) remainder ^= generator << (bitLength(remainder) - bitLength(generator))
  return (data << shift) | remainder
}
const formatBits = (mask) => bchCode((LEVEL_H << 3) | mask, FORMAT_GENERATOR, 10) ^ FORMAT_MASK
const versionBits = (version) => bchCode(version, VERSION_GENERATOR, 12)

const MASKS = [
  (row, col) => (row + col) % 2 === 0,
  (row) => row % 2 === 0,
  (row, col) => col % 3 === 0,
  (row, col) => (row + col) % 3 === 0,
  (row, col) => (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0,
  (row, col) => ((row * col) % 2) + ((row * col) % 3) === 0,
  (row, col) => (((row * col) % 2) + ((row * col) % 3)) % 2 === 0,
  (row, col) => (((row * col) % 3) + ((row + col) % 2)) % 2 === 0,
]

const dataBits = (version) => BLOCKS[version - 1].reduce((sum, block) => sum + block[1], 0) * 8

/* The codewords to place: the bit stream padded to the version's data size, then each block's error correction, interleaved. */
function codewords(bytes, version) {
  const capacityBits = dataBits(version)
  const dataCodewords = []
  let pending = 0
  let length = 0
  const put = (value, width) => {
    for (let i = width - 1; i >= 0; i--) {
      pending = (pending << 1) | ((value >>> i) & 1)
      if (++length % 8 === 0) {
        dataCodewords.push(pending)
        pending = 0
      }
    }
  }
  put(BYTE_MODE, 4)
  put(bytes.length, version < 10 ? 8 : 16)
  for (const byte of bytes) put(byte, 8)
  if (length + 4 <= capacityBits) put(0, 4)
  while (length % 8) put(0, 1)
  for (let i = 0; dataCodewords.length < capacityBits / 8; i++) dataCodewords.push(PAD_BYTES[i % 2])
  let at = 0
  const blocks = BLOCKS[version - 1].map(([total, count]) => {
    const data = dataCodewords.slice(at, at + count)
    at += count
    return { data, ecc: correction(data, total - count) }
  })
  const words = []
  for (const key of ['data', 'ecc']) {
    const longest = Math.max(...blocks.map((block) => block[key].length))
    for (let i = 0; i < longest; i++) for (const block of blocks) if (i < block[key].length) words.push(block[key][i])
  }
  return words
}

/*
 * The penalty score of a finished matrix. Its first rule counts, for each module, the same-colored ones among the eight around it,
 * not the runs along a row or column the standard describes: qrcode-generator scores it so, and the mask must come out the same as its.
 */
function penalty(matrix) {
  const size = matrix.length
  let score = 0
  let dark = 0
  for (let row = 0; row < size; row++)
    for (let col = 0; col < size; col++) {
      let same = 0
      for (let rowOffset = -1; rowOffset <= 1; rowOffset++)
        for (let colOffset = -1; colOffset <= 1; colOffset++) {
          const nearRow = row + rowOffset
          const nearCol = col + colOffset
          if ((rowOffset || colOffset) && nearRow >= 0 && nearRow < size && nearCol >= 0 && nearCol < size && matrix[nearRow][nearCol] === matrix[row][col])
            same++
        }
      if (same > 5) score += PENALTY_SAME_NEIGHBORS + same - 5
      if (matrix[row][col]) dark++
    }
  for (let row = 0; row < size - 1; row++)
    for (let col = 0; col < size - 1; col++) {
      const darkInSquare = matrix[row][col] + matrix[row + 1][col] + matrix[row][col + 1] + matrix[row + 1][col + 1]
      if (darkInSquare === 0 || darkInSquare === 4) score += PENALTY_SQUARE
    }
  const finderLike = (get) => get(0) && !get(1) && get(2) && get(3) && get(4) && !get(5) && get(6)
  for (let row = 0; row < size; row++) for (let col = 0; col < size - 6; col++) if (finderLike((i) => matrix[row][col + i])) score += PENALTY_FINDER_LIKE
  for (let col = 0; col < size; col++) for (let row = 0; row < size - 6; row++) if (finderLike((i) => matrix[row + i][col])) score += PENALTY_FINDER_LIKE
  return score + (Math.abs((100 * dark) / size / size - 50) / 5) * PENALTY_BALANCE
}

function placeFinders(matrix) {
  const size = matrix.length
  for (const [top, left] of [
    [0, 0],
    [size - 7, 0],
    [0, size - 7],
  ]) {
    for (let row = -1; row <= 7; row++)
      for (let col = -1; col <= 7; col++) {
        if (top + row < 0 || top + row >= size || left + col < 0 || left + col >= size) continue
        matrix[top + row][left + col] =
          (row >= 0 && row <= 6 && (col === 0 || col === 6)) ||
          (col >= 0 && col <= 6 && (row === 0 || row === 6)) ||
          (row >= 2 && row <= 4 && col >= 2 && col <= 4)
      }
  }
}

function placeAlignment(matrix, version) {
  const centres = ALIGNMENT_CENTRES[version - 1]
  for (const row of centres)
    for (const col of centres) {
      if (matrix[row][col] !== null) continue
      for (let rowOffset = -2; rowOffset <= 2; rowOffset++)
        for (let colOffset = -2; colOffset <= 2; colOffset++)
          matrix[row + rowOffset][col + colOffset] =
            rowOffset === -2 || rowOffset === 2 || colOffset === -2 || colOffset === 2 || (rowOffset === 0 && colOffset === 0)
    }
}

function placeTiming(matrix) {
  for (let i = 8; i < matrix.length - 8; i++) {
    if (matrix[i][6] === null) matrix[i][6] = i % 2 === 0
    if (matrix[6][i] === null) matrix[6][i] = i % 2 === 0
  }
}

function placeFormatAndVersion(matrix, version, mask, scoring) {
  const size = matrix.length
  const format = formatBits(mask)
  for (let i = 0; i < 15; i++) {
    const isDark = !scoring && ((format >> i) & 1) === 1
    matrix[i < 6 ? i : i < 8 ? i + 1 : size - 15 + i][8] = isDark
    matrix[8][i < 8 ? size - i - 1 : i < 9 ? 15 - i : 14 - i] = isDark
  }
  matrix[size - 8][8] = !scoring
  if (version >= 7) {
    const bits = versionBits(version)
    for (let i = 0; i < 18; i++) {
      const isDark = !scoring && ((bits >> i) & 1) === 1
      matrix[Math.floor(i / 3)][(i % 3) + size - 11] = isDark
      matrix[(i % 3) + size - 11][Math.floor(i / 3)] = isDark
    }
  }
}

function placeData(matrix, words, mask) {
  const size = matrix.length
  const maskFlips = MASKS[mask]
  let wordIndex = 0
  let bitIndex = 7
  let row = size - 1
  let step = -1
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--
    for (;;) {
      for (const column of [col, col - 1]) {
        if (matrix[row][column] !== null) continue
        let dark = wordIndex < words.length && ((words[wordIndex] >>> bitIndex) & 1) === 1
        if (maskFlips(row, column)) dark = !dark
        matrix[row][column] = dark
        if (--bitIndex < 0) {
          wordIndex++
          bitIndex = 7
        }
      }
      row += step
      if (row < 0 || row >= size) {
        row -= step
        step = -step
        break
      }
    }
  }
}

/* One matrix with this mask. scoring leaves the format and version bits light, the way the mask is scored. */
function build(version, words, mask, scoring) {
  const size = version * 4 + 17
  const matrix = Array.from({ length: size }, () => new Array(size).fill(null))
  placeFinders(matrix)
  placeAlignment(matrix, version)
  placeTiming(matrix)
  placeFormatAndVersion(matrix, version, mask, scoring)
  placeData(matrix, words, mask)
  return matrix
}

export function qrMatrix(text) {
  const bytes = [...new TextEncoder().encode(String(text))]
  let version = 1
  while (version <= 40 && 4 + (version < 10 ? 8 : 16) + bytes.length * 8 > dataBits(version)) version++
  if (version > 40) throw new RangeError('Too long for a QR code')
  const words = codewords(bytes, version)
  let bestMask = 0
  let lowestPenalty = Infinity
  for (let mask = 0; mask < 8; mask++) {
    const score = penalty(build(version, words, mask, true))
    if (score < lowestPenalty) {
      lowestPenalty = score
      bestMask = mask
    }
  }
  return build(version, words, bestMask, false)
}

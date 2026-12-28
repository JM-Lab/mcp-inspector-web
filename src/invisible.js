/*
 * Characters nobody sees, in words that come from a server. A person reads around them, a model reads them, so they can carry orders
 * the person never agreed to. Pure text, no page; invisible-note.js draws it.
 *   invisibleIn(text) → null when there are none, or { count, parts, more }
 *     count   how many there are, without the ones ordinary writing needs (below)
 *     parts   the text in order: strings, and marks { code: 'U+200B', times: 3 }, or { hidden: 'the words', times } where the
 *             characters spell something. A long stretch with none of them is cut in its middle. After MAX_MARKS marks, the words
 *             that are still spelled come together in one last mark, so a row of others put before them does not keep them out.
 *     more    how many are left out of parts, when there are too many to show. None of these spells anything.
 *   markedText(text)       the text on one line with codes in place of them, for a name
 *   schemaTexts(schema)    every text of a tool's inputSchema once as [argument, text], argument '' for what belongs to none
 *
 * Needed by ordinary writing, so not counted: the joiners and selectors inside an emoji, the three flags spelled with tags, ZWNJ and
 * ZWJ in Arabic, Persian and Indic words, zero width spaces between Thai or Khmer words, marks of direction (LRM, RLM) in a text
 * written right to left, a soft hyphen in a word, one selector that picks a form of a Chinese character or a sign, and a byte order
 * mark at the start. Only one at a time, after what is the emoji's own: a row of them says something else.
 * Each pattern takes a character or a run at a time, so the time grows with the length and no faster (test/invisible.test.ts).
 */

/* Everything drawn as nothing: the characters Unicode lets a font leave out, annotation marks, and the controls but for tab and line ends. */
const UNSEEN = /[\p{Default_Ignorable_Code_Point}\ufff9-\ufffb]+|[^\P{Cc}\t\n\r]+/gu

const PICTURE = /^[\p{Extended_Pictographic}\p{Emoji_Modifier}]$/u
const SIGN = /^[\p{Extended_Pictographic}\p{S}]$/u
const KEYCAP = /^[0-9#*]$/
const LETTER = /^[\p{L}\p{M}\p{N}]$/u
const HAN = /^\p{Script=Han}$/u
const TAKES_FORMS = /^[\p{Script=Han}\p{Sm}\p{Script=Myanmar}\p{Script=Phags_Pa}\u3000-\u303f\uff01-\uff60]$/u
const MONGOLIAN = /^\p{Script=Mongolian}$/u
const JAMO = /^[\u1100-\u11ff\ua960-\ua97f\ud7b0-\ud7ff]$/
const RIGHT_TO_LEFT =
  /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Mandaic}\p{Script=Samaritan}\p{Script=Adlam}]/u
/* Scripts whose letters join, where a joiner between two of them changes how they are drawn. */
const JOINING =
  /^[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Nko}\p{Script=Mandaic}\p{Script=Adlam}\p{Script=Mongolian}\p{Script=Phags_Pa}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Myanmar}\p{Script=Khmer}\p{Script=Tibetan}\p{Script=Balinese}\p{Script=Javanese}\p{Script=Sundanese}\p{Script=Newa}\p{Script=Chakma}\p{Script=Grantha}]$/u
/* Scripts written with no spaces, where a line may end only at a zero width one. */
const UNSPACED =
  /^[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Tibetan}\p{Script=Tai_Tham}\p{Script=Javanese}\p{Script=Balinese}]$/u
const asTags = (word) => [...word].map((letter) => String.fromCodePoint(0xe0000 + letter.charCodeAt(0))).join('') + '\u{e007f}'
/* What makes a black flag the one of England, Scotland or Wales. */
const FLAGS = ['gbeng', 'gbsct', 'gbwls'].map(asTags)

const MAX_MARKS = 100
const MAX_HIDDEN = 2000
const PLAIN = 160

const codeName = (code) => 'U+' + code.toString(16).toUpperCase().padStart(4, '0')

/* The character that ends right before `at`, whole when it takes two units. */
const before = (text, at) => {
  const low = text.charCodeAt(at - 1)
  return text.slice(at > 1 && low >= 0xdc00 && low <= 0xdfff ? at - 2 : at - 1, at)
}
const after = (text, at) => (at < text.length ? String.fromCodePoint(text.codePointAt(at)) : '')

/* How much of a run is a part of the emoji before it: the selector that says how it is drawn, or the tags that say which flag it is. */
function ownLength(run, previous) {
  if (run[0] === '\ufe0e' || run[0] === '\ufe0f') return SIGN.test(previous) ? 1 : 0
  const flag = previous === '\u{1f3f4}' && FLAGS.find((tags) => run.startsWith(tags))
  return flag ? flag.length : 0
}

/* Whether a run is there because the words around it are written so. isRightToLeft is asked only for a mark of direction. */
function isOrdinary(run, previous, next, isRightToLeft) {
  const code = run.codePointAt(0)
  if (run.length > (code > 0xffff ? 2 : 1)) return false
  if (code === 0x200d && PICTURE.test(previous) && PICTURE.test(next)) return true
  if (code === 0x200c || code === 0x200d) return JOINING.test(previous) || JOINING.test(next)
  if (code === 0xfe0e || code === 0xfe0f) return KEYCAP.test(previous) && next === '\u20e3'
  if (code >= 0xfe00 && code <= 0xfe0d) return TAKES_FORMS.test(previous)
  if (code >= 0xe0100 && code <= 0xe01ef) return HAN.test(previous)
  if (code === 0x00ad) return LETTER.test(previous) && LETTER.test(next)
  if (code === 0x200b) return UNSPACED.test(previous) && UNSPACED.test(next)
  if (code === 0x200e || code === 0x200f || code === 0x061c) return isRightToLeft()
  if (code >= 0x180b && code <= 0x180f) return MONGOLIAN.test(previous) || MONGOLIAN.test(next)
  if (code === 0x115f || code === 0x1160) return JAMO.test(previous) || JAMO.test(next)
  return false
}

/* What a row of variation selectors spells, each standing for one byte: a known way to hide a text behind one emoji. */
function selectorWords(codes) {
  /* The first may be there to draw an emoji. */
  if (codes[0] === 0xfe0f) codes = codes.slice(1)
  if (codes.length < 3) return ''
  try {
    const words = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(codes, (code) => (code < 0xfe10 ? code - 0xfe00 : code - 0xe0100 + 16)))
    return /^[^\p{C}]+$/u.test(words.replace(/\s/g, ' ')) ? words : ''
  } catch (_) {
    return ''
  }
}
const isTag = (code) => code >= 0xe0020 && code <= 0xe007e
const isSelector = (code) => (code >= 0xfe00 && code <= 0xfe0f) || (code >= 0xe0100 && code <= 0xe01ef)

/* Hands a run on as marks: what a row of tags or selectors spells, and the rest by their codes, the same one in a row once. */
function eachMark(run, take) {
  let spellsNothingTo = 0
  for (let at = 0; at < run.length;) {
    const code = run.codePointAt(at)
    const isSame = isTag(code) ? isTag : isSelector(code) ? isSelector : null
    if (isSame && at >= spellsNothingTo) {
      const codes = []
      let end = at
      for (let next = code; isSame(next); next = run.codePointAt(end)) {
        codes.push(next)
        end += next > 0xffff ? 2 : 1
      }
      const hidden = isSame === isTag ? codes.map((tag) => String.fromCharCode(tag - 0xe0000)).join('') : selectorWords(codes)
      if (hidden) {
        take({ hidden, times: codes.length })
        at = end
        continue
      }
      spellsNothingTo = end
    }
    const start = at
    while (run.codePointAt(at) === code) at += code > 0xffff ? 2 : 1
    take({ code, times: (at - start) / (code > 0xffff ? 2 : 1) })
  }
}
const shortWords = (hidden) => (hidden.length > MAX_HIDDEN ? hidden.slice(0, MAX_HIDDEN) + '…' : hidden)

/* The two ends of a long stretch, whole characters. */
function shortened(words, isFirst, isLast) {
  if (words.length <= PLAIN) return words
  const half = PLAIN / 2
  const isHalfCharacter = (unit) => unit >= 0xdc00 && unit <= 0xdfff
  const start = words.slice(0, isHalfCharacter(words.charCodeAt(half)) ? half - 1 : half)
  const end = words.slice(isHalfCharacter(words.charCodeAt(words.length - half)) ? 1 - half : -half)
  return (isFirst ? '' : start) + '…' + (isLast ? '' : end)
}

export function invisibleIn(text) {
  if (typeof text !== 'string') return null
  let rightToLeft = null
  const isRightToLeft = () => (rightToLeft ??= RIGHT_TO_LEFT.test(text))
  const parts = []
  let marks = 0
  let count = 0
  let more = 0
  /* The words spelled after the last mark there is room for. */
  let late = ''
  let lateTimes = 0
  const begin = text[0] === '\ufeff' ? 1 : 0
  let last = begin
  for (const match of text.matchAll(UNSEEN)) {
    const at = Math.max(match.index, begin)
    const end = match.index + match[0].length
    const previous = at ? before(text, at) : ''
    const start = at + ownLength(text.slice(at, end), previous)
    const run = text.slice(start, end)
    if (!run || isOrdinary(run, previous, after(text, end), isRightToLeft)) continue
    if (marks < MAX_MARKS && start > last) parts.push(shortened(text.slice(last, start), last === begin, false))
    eachMark(run, ({ hidden, code, times }) => {
      count += times
      if (marks < MAX_MARKS) {
        marks++
        parts.push(hidden ? { hidden: shortWords(hidden), times } : { code: codeName(code), times })
      } else if (hidden) {
        if (late.length <= MAX_HIDDEN) late += (late && '…') + hidden
        lateTimes += times
      } else more += times
    })
    last = end
  }
  if (!count) return null
  if (late) parts.push('…', { hidden: shortWords(late), times: lateTimes })
  if (!more && last < text.length) parts.push(shortened(text.slice(last), false, true))
  return { count, parts, more }
}

/* On one line, and short: it names a field in the note, it does not show it. */
const LONGEST_NAME = 60
export function markedText(text) {
  const found = invisibleIn(text)
  const words = found ? found.parts.map((part) => (typeof part === 'string' ? part : '[' + (part.hidden ?? part.code) + ']')).join('') : String(text)
  const line = words.slice(0, LONGEST_NAME * 4).replace(/\s+/g, ' ')
  return line.length > LONGEST_NAME ? line.slice(0, LONGEST_NAME - 1) + '…' : line
}

export function schemaTexts(schema) {
  const out = []
  /* By argument, not by both in one text: a name can be long, and it would be in each of thousands of them. */
  const said = new Map()
  const add = (argument, text) => {
    const known = said.get(argument) || said.set(argument, new Set()).get(argument)
    if (!known.has(text)) out.push([argument, text])
    known.add(text)
  }
  /* A list of what is left to read, not a call within a call: a schema may be nested deeper than the stack goes. */
  const read = (argument, value) => {
    const left = [value]
    while (left.length) {
      const at = left.pop()
      if (typeof at === 'string') add(argument, at)
      else if (at && typeof at === 'object')
        for (const [key, inner] of Object.entries(at).reverse()) {
          left.push(inner)
          if (!Array.isArray(at)) left.push(key)
        }
    }
  }
  if (!schema || typeof schema !== 'object') return out
  const { properties, ...rest } = schema
  if (Array.isArray(rest.required)) rest.required = rest.required.filter((name) => !Object.hasOwn(properties || {}, name))
  if (properties && typeof properties === 'object')
    for (const [name, property] of Object.entries(properties)) {
      add(name, name)
      read(name, property)
    }
  read('', rest)
  return out
}

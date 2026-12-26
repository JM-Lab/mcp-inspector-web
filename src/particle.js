/*
 * Korean particles after a name that is put in at run time. A particle has two forms, by whether the syllable before it ends in a
 * consonant, and Korean text writes the pair as 을(를), 이(가), 은(는), 와(과) or (으)로 where the word is not known. This picks the form
 * that fits what stands before the pair: Hangul by its last syllable, a number by how it is said, a Latin word by how it is usually
 * said in Korean. What it cannot read (another script, nothing at all) keeps the pair as written, which is still correct Korean.
 */
const OPEN = 0
const CLOSED = 1
const RIEUL = 2

/* [after a closed syllable, after an open one]. (으)로 takes 로 after ㄹ as well. */
const PAIRS = { '을(를)': ['을', '를'], '이(가)': ['이', '가'], '은(는)': ['은', '는'], '와(과)': ['과', '와'], '(으)로': ['으로', '로'] }
const PAIR = /을\(를\)|이\(가\)|은\(는\)|와\(과\)|\(으\)로/g

/* Said otherwise than their letters suggest. The longest ending that fits wins. */
const SAID = [
  ['le chat', OPEN],
  ['github', OPEN],
  ['hub', OPEN],
]
/* The names of the letters that end in a consonant: 엘, 엠, 엔, 알. */
const LETTER = { l: RIEUL, m: CLOSED, n: CLOSED, r: RIEUL }
/* 일, 삼, 육, 칠, 팔. */
const DIGIT = { 1: RIEUL, 3: CLOSED, 6: CLOSED, 7: RIEUL, 8: RIEUL }

function endOfNumber(digits) {
  /* 영, and the 십, 백, 천, 만 a number ending in zeros is said with. */
  if (digits.endsWith('0')) return CLOSED
  return DIGIT[digits.slice(-1)] || OPEN
}

function endOfLatin(word, whole) {
  const lower = whole.toLowerCase()
  const known = SAID.find(([ending]) => lower === ending || lower.endsWith(' ' + ending) || (ending.indexOf(' ') < 0 && word.toLowerCase() === ending))
  if (known) return known[1]
  /* Letters said one by one: a single letter, or a word that ends in capitals (URL, JSON, ChatGPT). */
  if (word.length === 1 || /[A-Z]{2}$/.test(word)) return LETTER[word.slice(-1).toLowerCase()] || OPEN
  const said = word.toLowerCase().replace(/(.)\1$/, '$1')
  if (/le?$/.test(said)) return RIEUL
  if (/(ng|[mn]e?)$/.test(said)) return CLOSED
  /* A short vowel before a last t, p, b, c or k closes the syllable (Copilot, app, web, Mac, Slack), and so does 북 in book. */
  if (/(^|[^aeiou])[aeiou](t|p|b|c|ck|k)$/.test(said) || /[aeiou]{2}k$/.test(said)) return CLOSED
  return OPEN
}

/* How what stands before a particle ends: OPEN, CLOSED or RIEUL, or null when it cannot be read. */
export function endOf(text) {
  /* A closing bracket or quote stands between the word and its particle, and is not said. */
  const whole = String(text == null ? '' : text).replace(/[)\]}>"'`’”*_]+$/, '')
  const last = whole.slice(-1)
  if (!last) return null
  if (last >= '\uac00' && last <= '\ud7a3') {
    const final = (last.charCodeAt(0) - 0xac00) % 28
    return final === 0 ? OPEN : final === 8 ? RIEUL : CLOSED
  }
  if (/[0-9]/.test(last)) return endOfNumber(/[0-9]+$/.exec(whole)[0])
  if (/[A-Za-z]/.test(last)) return endOfLatin(/[A-Za-z]+$/.exec(whole)[0], whole)
  return null
}

/* The text with each pair replaced by the form that fits what stands right before it. */
export function withParticles(text) {
  return String(text).replace(PAIR, (pair, at, all) => {
    const end = endOf(all.slice(0, at))
    if (end === null) return pair
    const [closed, open] = PAIRS[pair]
    if (pair === '(으)로') return end === CLOSED ? closed : open
    return end === OPEN ? open : closed
  })
}

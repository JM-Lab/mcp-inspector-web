/*
 * The QR card: a picture of one server with a QR code of its link, drawn in the browser (a canvas), with no server behind it.
 * On a phone it goes out through the share sheet (to a chat app, or saved to photos); on a computer it is downloaded or copied as an image.
 * Inside another page's frame, which may not allow downloads, it also opens in a tab of its own.
 *
 *   openQrCard(server, opts)    the popup: the card, its words to change, and what to do with it
 *   qrCardView(server, opts)    what the popup holds, without the popup: { el, close() }
 *     server   { link, name, url?, tools?, client? }   link is what the QR opens; client names the AI client of a connect link
 *     opts     { lang: 'en' | 'ko', ui: { ...CARD_STRINGS }, root: element for the popup (default document.body),
 *                card: { site, logo, accent, mark }, font, mobile: true or false to override the phone check,
 *                storage: where the words are kept (default localStorage), null to keep none }
 *              site and logo (an image address, same origin or CORS) go at the top; accent colors it (one too light to scan gives way to the
 *              project's green); mark is the word in the stud of the club in the middle of the QR (MIW), and '' leaves the QR plain
 *   drawCard(canvas, server, look)   draws the card on a canvas (1080×1350)
 *   drawQrImage(canvas, link, look)  the QR code alone with its mark, on white (1080×1080), for a poster or slide of one's own
 *   cardAccent(color)                the accent the card uses: the color given, or the project's green when it is too light to scan on white
 *   cardText(server, { ui, hero, scan })   the words on it, filled in: { hero, meta, scan }
 *   wrapLines(measure, text, maxWidth)   text broken into lines that fit, at spaces, or anywhere in a word too long for one line
 *
 *   canShareImage(nav, mobile)           whether this is a phone whose share sheet takes image files
 *   fill(text, values)                   text with each {name} replaced by its value
 *   CARD_STRINGS                         the words of the popup and the card, en and ko
 *
 *   savedWords(storage, link) / saveWords(storage, link, words, originalWords) / forgetWords(storage, isGone)     isGone(link): whose words go
 *                               the words typed for a link, kept in this browser (localStorage) until they are put back or the server's card is removed
 *
 * It brings its own styles, and of the inspector it uses only the element helper (dom.js), icons.js, qr.js and the phone check.
 */
import { openPopupChoices } from './popup-choices.js'
import { qrMatrix } from './qr.js'
import { CLUB_BODY, CLUB_CIRCLES, HEAD_CENTER } from './club.js'
import { lineIcon } from './icons.js'
import { focusedAt, h } from './dom.js'
import { ownStyle } from './own-style.js'
import { isMobileDevice } from './add-to-ai-clients.js'
import { closeByPressOutside, holdPage } from './page-hold.js'
import { withParticles } from './particle.js'

export const CARD_STRINGS = {
  en: {
    title: 'QR card',
    close: 'Close',
    hero: 'Try this MCP server,\nnothing to install',
    heroTo: 'Add this MCP server\nto {client}',
    meta: '{name}, {tools} tools',
    metaOne: '{name}, 1 tool',
    metaNone: '{name}',
    scan: 'Point your phone camera here to open it',
    kindLabel: 'Picture',
    kindCard: 'Card',
    kindQr: 'QR only',
    edit: 'Edit words',
    heroLabel: 'Headline',
    scanLabel: 'Line under the QR',
    reset: 'Back to the original words',
    share: 'Share',
    download: 'Download PNG',
    copyImage: 'Copy image',
    openImage: 'Open image',
    copied: 'Copied',
    failed: 'Could not copy',
    shareNote: 'The picture goes with the link. Some apps send the picture alone; the QR code in it opens the link.',
    framedNote: 'If no file arrives, the site around this page does not allow it. Use another button here, or take a screenshot.',
    framedShareNote: 'If sharing does not work here, open the image and save it, or take a screenshot.',
    alt: 'QR card for {name}',
    tooLong: 'This link is too long for a QR code. Share the link itself instead.',
    notDrawn: 'This browser could not draw the picture. Share the link itself instead.',
  },
  ko: {
    title: 'QR 카드',
    close: '닫기',
    hero: '이 MCP 서버,\n설치 없이 바로 써 보세요',
    heroTo: '{client}에\n이 MCP 서버를 더하세요',
    meta: '{name}, 도구 {tools}개',
    metaOne: '{name}, 도구 1개',
    metaNone: '{name}',
    scan: '휴대폰 카메라로 찍으면 열려요',
    kindLabel: '그림',
    kindCard: '카드',
    kindQr: 'QR만',
    edit: '문구 고치기',
    heroLabel: '큰 문구',
    scanLabel: 'QR 아래 문구',
    reset: '처음 문구로 되돌리기',
    share: '공유',
    download: 'PNG 내려받기',
    copyImage: '이미지 복사',
    openImage: '이미지 열기',
    copied: '복사했어요',
    failed: '복사하지 못했어요',
    shareNote: '그림과 링크를 함께 보내요. 그림만 보내는 앱도 있는데, 그림 속 QR로 링크를 열 수 있어요.',
    framedNote: '파일이 오지 않으면 이 페이지를 담은 사이트가 내려받기를 막은 거예요. 여기의 다른 버튼을 쓰거나 화면을 캡처해 주세요.',
    framedShareNote: '여기서 공유가 안 되면 이미지를 열어 저장하거나 화면을 캡처해 주세요.',
    alt: '{name} QR 카드',
    tooLong: '링크가 너무 길어 QR 코드로 만들 수 없어요. 링크를 그대로 보내 주세요.',
    notDrawn: '이 브라우저에서는 그림을 그릴 수 없어요. 링크를 그대로 보내 주세요.',
  },
}

export const fill = (text, values) => withParticles(String(text).replace(/\{(\w+)\}/g, (whole, name) => (values[name] != null ? String(values[name]) : whole)))

export function cardText(server, { ui, hero, scan } = {}) {
  const strings = Object.assign({}, CARD_STRINGS.en, ui)
  const values = { name: server.name || '', tools: server.tools, client: server.client || '' }
  const meta = server.tools == null ? strings.metaNone : server.tools === 1 ? strings.metaOne : strings.meta
  return {
    hero: hero != null ? hero : fill(server.client ? strings.heroTo : strings.hero, values),
    meta: fill(meta, values),
    scan: scan != null ? scan : fill(strings.scan, values),
  }
}

export function wrapLines(measure, text, maxWidth) {
  const lines = []
  for (const para of String(text).split('\n')) {
    let line = ''
    for (const word of para.split(' ').filter((word, i, all) => word || all.length === 1)) {
      const next = line ? line + ' ' + word : word
      if (measure(next) <= maxWidth) {
        line = next
        continue
      }
      if (line) lines.push(line)
      /* A word wider than the line is broken where it runs out of room. */
      line = ''
      for (const letter of word) {
        if (line && measure(line + letter) > maxWidth) {
          lines.push(line)
          line = ''
        }
        line += letter
      }
    }
    lines.push(line)
  }
  return lines
}

const CARD_WIDTH = 1080
const CARD_HEIGHT = 1350
const PAD = 96
const INK = '#16181d'
const MUTE = '#666c76'
const ACCENT = '#1f6253'
const SANS = "system-ui,-apple-system,'Apple SD Gothic Neo','Malgun Gothic','Segoe UI',sans-serif"
const MONO = "ui-monospace,'SF Mono',Menlo,Consolas,monospace"
const HEADLINE_MAX_LINES = 3
const HEADLINE_MIN_SIZE = 48
const BLANK_PICTURE = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
const DEFAULT_MARK = 'MIW'
const markOf = (look) => (look.mark == null ? DEFAULT_MARK : look.mark)

/* Browsers from before 2023 have no roundRect: there the corners are square, and the code still scans. */
function roundedRect(ctx, left, top, width, height, radius) {
  if (ctx.roundRect) ctx.roundRect(left, top, width, height, radius)
  else ctx.rect(left, top, width, height)
}

function drawQr(ctx, link, left, top, size, accent, mark, font) {
  const matrix = qrMatrix(link)
  const moduleCount = matrix.length
  const cell = size / moduleCount
  /* The hole: about a quarter of the side, so about 6% of the modules. Level H can lose 30%. */
  const hole = mark ? Math.round(moduleCount * 0.24) | 1 : 0
  const holeStart = (moduleCount - hole) / 2
  const holeEnd = holeStart + hole
  const inFinder = (row, col) => (row < 7 && col < 7) || (row < 7 && col >= moduleCount - 7) || (row >= moduleCount - 7 && col < 7)
  const inHole = (row, col) => row >= holeStart && row < holeEnd && col >= holeStart && col < holeEnd
  ctx.fillStyle = INK
  for (let row = 0; row < moduleCount; row++)
    for (let col = 0; col < moduleCount; col++) {
      if (!matrix[row][col] || inFinder(row, col) || inHole(row, col)) continue
      ctx.beginPath()
      roundedRect(ctx, left + col * cell + cell * 0.06, top + row * cell + cell * 0.06, cell * 0.88, cell * 0.88, cell * 0.3)
      ctx.fill()
    }
  for (const [row, col] of [
    [0, 0],
    [0, moduleCount - 7],
    [moduleCount - 7, 0],
  ]) {
    for (const [inset, side, round, color] of [
      [0, 7, 2, accent],
      [1, 5, 1.2, '#fff'],
      [2, 3, 0.9, accent],
    ]) {
      ctx.fillStyle = color
      ctx.beginPath()
      roundedRect(ctx, left + (col + inset) * cell, top + (row + inset) * cell, side * cell, side * cell, round * cell)
      ctx.fill()
    }
  }
  if (!mark) return
  const holeMargin = cell * 0.35
  drawMark(ctx, left + holeStart * cell + holeMargin, top + holeStart * cell + holeMargin, hole * cell - holeMargin * 2, accent, mark, font)
}

const STUD_WORD_MAX_WIDTH = 27

function sparkle(ctx, across, down, size) {
  ctx.beginPath()
  ctx.moveTo(across, down - size)
  ctx.quadraticCurveTo(across, down, across + size, down)
  ctx.quadraticCurveTo(across, down, across, down + size)
  ctx.quadraticCurveTo(across, down, across - size, down)
  ctx.quadraticCurveTo(across, down, across, down - size)
  ctx.fill()
}

/* The logo in the hole, with the word standing upright in the stud's place, the way a badge puts its icon there (docs/brand.md). */
function drawMark(ctx, left, top, side, accent, word, font) {
  ctx.save()
  ctx.translate(left, top)
  ctx.scale(side / 120, side / 120)
  ctx.fillStyle = accent
  ctx.beginPath()
  roundedRect(ctx, 0, 0, 120, 120, 27)
  ctx.fill()
  ctx.fillStyle = '#fff'
  sparkle(ctx, 30, 31, 13)
  sparkle(ctx, 97, 90, 7)
  ctx.translate(57, 64)
  ctx.rotate(Math.PI / 4)
  ctx.scale(0.9, 0.9)
  ctx.fill(new Path2D(CLUB_BODY))
  for (const [across, down, radius] of CLUB_CIRCLES) {
    ctx.beginPath()
    ctx.arc(across, down, radius, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.strokeStyle = accent
  ctx.lineWidth = 3.5
  ctx.beginPath()
  ctx.moveTo(-9, 35)
  ctx.lineTo(9, 35)
  ctx.stroke()
  ctx.fillStyle = accent
  ctx.translate(0, HEAD_CENTER)
  ctx.rotate(-Math.PI / 4)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  let fontSize = 14
  ctx.font = `900 ${fontSize}px ${font}`
  while (ctx.measureText(word).width > STUD_WORD_MAX_WIDTH && fontSize > 5) {
    fontSize -= 0.5
    ctx.font = `900 ${fontSize}px ${font}`
  }
  ctx.fillText(word, 0, fontSize * 0.04)
  ctx.restore()
}

/*
 * The accent colors the finder patterns, which a camera has to find on white: a color too light for that (contrast under 3 to 1) gives way to the
 * project's own. color is what a canvas made of it ('#rrggbb', or 'rgba(...)' with alpha).
 */
export function cardAccent(color) {
  const hex = /^#([0-9a-f]{6})$/i.exec(color || '')
  const rgb = hex ? [0, 2, 4].map((at) => parseInt(hex[1].slice(at, at + 2), 16)) : null
  if (!rgb) return ACCENT
  const [red, green, blue] = rgb.map((value) => {
    const channel = value / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue
  return 1.05 / (luminance + 0.05) >= 3 ? color : ACCENT
}

/* The color as the canvas reads it, so a name like 'navy' or 'rgb()' is checked too. The canvas has just been sized, which sets its color back to black. */
function accentOn(ctx, color) {
  if (!color) return ACCENT
  ctx.fillStyle = color
  return cardAccent(ctx.fillStyle)
}

function clipToWidth(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text
  let kept = text
  while (kept.length > 1 && ctx.measureText(kept + '…').width > maxWidth) kept = kept.slice(0, -1)
  return kept + '…'
}

function drawSiteLine(ctx, look, font) {
  let siteLeft = PAD
  if (look.logo && look.logo.naturalHeight) {
    const logoHeight = 56
    const logoWidth = Math.min(240, (look.logo.naturalWidth / look.logo.naturalHeight) * logoHeight)
    ctx.drawImage(look.logo, siteLeft, 84, logoWidth, logoHeight)
    siteLeft += logoWidth + 18
  }
  if (look.site) {
    ctx.fillStyle = INK
    ctx.font = `800 30px ${font}`
    ctx.fillText(clipToWidth(ctx, look.site, CARD_WIDTH - PAD - siteLeft), siteLeft, 112)
  }
}

/* A headline of more lines than fit is set smaller, down to the smallest size, and then cut. Returns the baseline of the line that would follow. */
function drawHeadline(ctx, headline, font, textWidth) {
  ctx.textBaseline = 'alphabetic'
  let headlineSize = 76
  let lines
  for (;;) {
    ctx.font = `900 ${headlineSize}px ${font}`
    lines = wrapLines((line) => ctx.measureText(line).width, headline, textWidth)
    if (lines.length <= HEADLINE_MAX_LINES || headlineSize <= HEADLINE_MIN_SIZE) break
    headlineSize -= 4
  }
  lines = lines.slice(0, HEADLINE_MAX_LINES)
  ctx.fillStyle = INK
  let baseline = 250 + headlineSize * 0.1
  for (const line of lines) {
    ctx.fillText(line, PAD, baseline)
    baseline += headlineSize * 1.25
  }
  return baseline
}

function drawServerLines(ctx, server, meta, accent, font, textWidth, baseline) {
  ctx.font = `700 32px ${font}`
  ctx.fillStyle = accent
  ctx.fillText(clipToWidth(ctx, meta, textWidth), PAD, baseline + 24)
  if (server.url) {
    ctx.font = `500 26px ${MONO}`
    ctx.fillStyle = MUTE
    ctx.fillText(clipToWidth(ctx, server.url.replace(/^https:\/\//, ''), textWidth), PAD, baseline + 70)
  }
}

function drawQrAndScanLine(ctx, link, scanLine, accent, mark, font, textWidth, baseline) {
  const top = baseline + 130
  const bottom = CARD_HEIGHT - 150
  const qrSize = Math.min(560, bottom - top)
  drawQr(ctx, link, (CARD_WIDTH - qrSize) / 2, top + (bottom - top - qrSize) / 2, qrSize, accent, mark, font)
  if (scanLine) {
    ctx.textAlign = 'center'
    ctx.font = `600 28px ${font}`
    ctx.fillStyle = MUTE
    ctx.fillText(clipToWidth(ctx, scanLine, textWidth), CARD_WIDTH / 2, CARD_HEIGHT - 84)
  }
}

/** look: { ui, hero, scan, accent, site, logo (a loaded image), mark, font } */
export function drawCard(canvas, server, look = {}) {
  const font = look.font || SANS
  const words = cardText(server, look)
  canvas.width = CARD_WIDTH
  canvas.height = CARD_HEIGHT
  const ctx = canvas.getContext('2d')
  const accent = accentOn(ctx, look.accent)
  const textWidth = CARD_WIDTH - PAD * 2
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  drawSiteLine(ctx, look, font)
  const baseline = drawHeadline(ctx, words.hero, font, textWidth)
  drawServerLines(ctx, server, words.meta, accent, font, textWidth, baseline)
  drawQrAndScanLine(ctx, server.link, words.scan, accent, markOf(look), font, textWidth, baseline)
  return canvas
}

/** The QR code alone, with a quiet zone of four modules around it. look: { accent, mark, font } */
export function drawQrImage(canvas, link, look = {}) {
  const moduleCount = qrMatrix(link).length
  canvas.width = CARD_WIDTH
  canvas.height = CARD_WIDTH
  const ctx = canvas.getContext('2d')
  const accent = accentOn(ctx, look.accent)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_WIDTH)
  const qrSize = (CARD_WIDTH * moduleCount) / (moduleCount + 8)
  drawQr(ctx, link, (CARD_WIDTH - qrSize) / 2, (CARD_WIDTH - qrSize) / 2, qrSize, accent, markOf(look), look.font || SANS)
  return canvas
}

/* ---- words kept in this browser ---- */

const LINKS_KEPT = 50

const allSavedWords = (kept) => {
  const all = kept.cardWords.get()
  return all && typeof all === 'object' && !Array.isArray(all) ? all : {}
}

/** The words typed for this link before, or null. */
export function savedWords(storage, link) {
  const words = allSavedWords(openPopupChoices(storage))[link]
  return words && typeof words.hero === 'string' && typeof words.scan === 'string' ? { hero: words.hero, scan: words.scan } : null
}

/** Keeps the words for this link, or forgets them when they are the original ones. */
export function saveWords(storage, link, words, originalWords) {
  const kept = openPopupChoices(storage)
  const all = allSavedWords(kept)
  delete all[link]
  if (words.hero !== originalWords.hero || words.scan !== originalWords.scan) all[link] = { hero: words.hero, scan: words.scan }
  const keys = Object.keys(all)
  for (const oldest of keys.slice(0, Math.max(0, keys.length - LINKS_KEPT))) delete all[oldest]
  kept.cardWords.set(all)
}

/** Forgets the words of every link that isGone(link) is true of. */
export function forgetWords(storage, isGone) {
  const kept = openPopupChoices(storage)
  const all = Object.entries(allSavedWords(kept))
  const left = all.filter(([link]) => !isGone(link))
  if (left.length < all.length) kept.cardWords.set(left.length ? Object.fromEntries(left) : null)
}

/* ---- the popup ---- */

const CSS = `.mcpi-qr,.mcpi-qr-body{--q-ink:var(--mcpi-ink,#16181d);--q-mute:var(--mcpi-mute,#666c76);--q-rule:var(--mcpi-rule,#d3d6dc);--q-card:var(--mcpi-card,#fff);--q-tint:var(--mcpi-tint,#eceef2);--q-inv:var(--mcpi-inv,#fff);--q-ok:var(--mcpi-accent3,#1f6253);--q-bad:var(--mcpi-accent2,#c8102e)}
@media (prefers-color-scheme:dark){.mcpi-qr,.mcpi-qr-body{--q-ink:var(--mcpi-ink,#eceef2);--q-mute:var(--mcpi-mute,#9a9fa8);--q-rule:var(--mcpi-rule,#3a3e46);--q-card:var(--mcpi-card,#1c1e22);--q-tint:var(--mcpi-tint,#2a2d33);--q-inv:var(--mcpi-inv,#141518);--q-ok:var(--mcpi-accent3,#74c4a6);--q-bad:var(--mcpi-accent2,#ff7a85)}}
.mcpi-qr{margin:auto;width:min(24rem,calc(100vw - 2rem));max-height:calc(100vh - 2rem);box-sizing:border-box;padding:.8rem 1.1rem 1.2rem;border:1px solid var(--q-rule);border-radius:14px;background:var(--q-card);color:var(--q-ink);font-family:var(--mcpi-sans,system-ui,-apple-system,'Segoe UI',sans-serif);font-size:.85rem;line-height:1.5}
.mcpi-qr::backdrop{background:rgba(0,0,0,.45)}
.mcpi-qr button,.mcpi-qr-body button,.mcpi-qr-body input,.mcpi-qr-body textarea{font:inherit}
.mcpi-qr-head{display:flex;align-items:center;justify-content:space-between;gap:1rem;margin-bottom:.6rem}
.mcpi-qr-head h2{margin:0;font-size:1rem;font-weight:800}
.mcpi-qr-close{flex:none;width:36px;height:36px;display:grid;place-items:center;margin-right:-.5rem;padding:0;border:0;border-radius:999px;background:none;color:var(--q-mute);cursor:pointer}
.mcpi-qr-close:hover{background:var(--q-tint);color:var(--q-ink)}
.mcpi-qr-body{display:grid;justify-items:center;gap:.9rem}
.mcpi-qr-top{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.5rem;width:100%}
.mcpi-qr-kind{display:inline-flex;padding:3px;border-radius:999px;background:var(--q-tint);gap:2px}
.mcpi-qr-kind button{min-height:30px;padding:0 1rem;border:0;border-radius:999px;background:none;color:var(--q-mute);font-weight:700;cursor:pointer}
.mcpi-qr-kind button[aria-pressed=true]{background:var(--q-card);color:var(--q-ink);box-shadow:0 1px 2px rgba(0,0,0,.15)}
.mcpi-qr-frame{position:relative;display:grid;justify-items:center;width:100%}
.mcpi-qr-frame.is-drawing::after{content:'';position:absolute;top:calc(50% - 14px);left:calc(50% - 14px);width:28px;height:28px;box-sizing:border-box;border:3px solid #1f6253;border-right-color:transparent;border-radius:50%;opacity:0;animation:mcpi-qr-spin .7s linear infinite,mcpi-qr-show 0s .25s forwards}
@keyframes mcpi-qr-spin{to{transform:rotate(360deg)}}
@keyframes mcpi-qr-show{to{opacity:1}}
@media (prefers-reduced-motion:reduce){.mcpi-qr-frame.is-drawing::after{animation-duration:1.6s,0s}}
.mcpi-qr-img{display:block;width:min(100%,17rem);aspect-ratio:4/5;border-radius:12px;border:1px solid var(--q-rule);background:#fff;box-shadow:0 6px 20px rgba(0,0,0,.08)}
.mcpi-qr-img.is-qr{width:min(100%,15rem);aspect-ratio:1}
.mcpi-qr-acts{display:flex;flex-wrap:wrap;justify-content:center;gap:.5rem;width:100%}
.mcpi-qr-act{flex:1 1 0;justify-content:center;display:inline-flex;align-items:center;gap:.4rem;min-height:42px;padding:0 .9rem;border:1px solid var(--q-rule);border-radius:999px;background:var(--q-card);color:var(--q-ink);font-weight:700;white-space:nowrap;cursor:pointer}
.mcpi-qr-act:hover{border-color:var(--q-ink)}
.mcpi-qr-act.is-main{background:var(--q-ink);border-color:var(--q-ink);color:var(--q-inv)}
.mcpi-qr-act:disabled{opacity:.55;cursor:progress}
.mcpi-qr-act.is-done{color:var(--q-ok);border-color:var(--q-ok)}
.mcpi-qr-edit,.mcpi-qr-reset{display:inline-flex;align-items:center;gap:.4rem;min-height:36px;padding:0 .85rem 0 .7rem;border:1px solid var(--q-rule);border-radius:999px;background:var(--q-card);color:var(--q-ink);font-weight:700;cursor:pointer}
.mcpi-qr-edit:hover,.mcpi-qr-reset:hover{border-color:var(--q-ink)}
.mcpi-qr-edit[aria-expanded=true]{border-color:var(--q-ink);background:var(--q-tint)}
.mcpi-qr-edit[hidden]{display:none}
.mcpi-qr-words{display:grid;gap:.7rem;box-sizing:border-box;width:100%;padding:.8rem;border-radius:10px;background:var(--q-tint)}
.mcpi-qr-words[hidden]{display:none}
.mcpi-qr-words label{display:grid;gap:.3rem;font-size:.75rem;font-weight:700;color:var(--q-mute)}
.mcpi-qr-words textarea,.mcpi-qr-words input{box-sizing:border-box;width:100%;padding:.45rem .6rem;border:1px solid var(--q-rule);border-radius:6px;background:var(--q-card);color:var(--q-ink);font-size:16px;resize:vertical}
.mcpi-qr-reset{justify-self:start;min-height:32px;font-size:.78rem!important}
.mcpi-qr-note{margin:0;font-size:.75rem;color:var(--q-mute);text-align:center}
.mcpi-qr-problem{margin:0;padding:.6rem .8rem;border-radius:8px;background:var(--q-tint);color:var(--q-bad);text-align:center;font-weight:600}
.mcpi-qr-problem[hidden],.mcpi-qr-body.is-not-drawn .mcpi-qr-frame,.mcpi-qr-body.is-not-drawn .mcpi-qr-acts,.mcpi-qr-body.is-not-drawn .mcpi-qr-top,.mcpi-qr-body.is-not-drawn .mcpi-qr-words,.mcpi-qr-body.is-not-drawn .mcpi-qr-note{display:none}`
const addStyle = (near) => ownStyle('qr-card', CSS, near)

/* An image for the canvas. Without CORS it would make the canvas unreadable, so then the card goes without it. */
function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
}

const fileName = (name, kind) =>
  (String(name || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '') || 'mcp-server') + (kind === 'qr' ? '-qr.png' : '-qr-card.png')

/* A phone whose share sheet takes image files (iOS 15 Safari, Android Chrome). */
export function canShareImage(nav, mobile) {
  if (!mobile || typeof nav.share !== 'function' || typeof nav.canShare !== 'function' || typeof File !== 'function') return false
  try {
    return nav.canShare({ files: [new File([''], 'card.png', { type: 'image/png' })] })
  } catch {
    return false
  }
}

/* What the popup holds, to show elsewhere too (the inspector's Share). Call close() when it is taken away. */
export function qrCardView(server, opts = {}) {
  addStyle(opts.root)
  const strings = Object.assign({}, CARD_STRINGS.en, CARD_STRINGS[opts.lang] || {}, opts.ui)
  const card = opts.card || {}
  const nav = opts.nav || navigator
  const mobile = typeof opts.mobile === 'boolean' ? opts.mobile : isMobileDevice(nav)
  const canShare = canShareImage(nav, mobile)
  const canCopy = !mobile && typeof ClipboardItem === 'function' && nav.clipboard && typeof nav.clipboard.write === 'function'
  const inFrame = window.top !== window.self
  const root = opts.root || document.body
  const font = opts.font || getComputedStyle(root).fontFamily || SANS
  const originalWords = cardText(server, { ui: strings })
  const kept = openPopupChoices(opts.storage)
  const startingWords = savedWords(opts.storage, server.link) || originalWords
  let kind = kept.cardKind.get() === 'qr' ? 'qr' : 'card'

  const heroInput = h('textarea', { rows: '3', class: 'mcpi-qr-hero' })
  heroInput.value = startingWords.hero
  const scanInput = h('input', { type: 'text', class: 'mcpi-qr-scan' })
  scanInput.value = startingWords.scan
  /* Blank until the picture is drawn: an img with no src shows the browser's broken-image icon and its alt text for that moment. */
  const img = h('img', { class: 'mcpi-qr-img', src: BLANK_PICTURE, alt: fill(strings.alt, { name: server.name || '' }) })
  /* A spinner stands in the blank frame until the first picture, unless that comes at once. */
  const frame = h('div', { class: 'mcpi-qr-frame is-drawing' }, img)
  const problem = h('p', { class: 'mcpi-qr-problem', role: 'alert', text: strings.tooLong, hidden: true })
  const canvas = document.createElement('canvas')
  const logoLoading = card.logo ? loadImage(card.logo) : Promise.resolve(null)
  let file = null
  let objectUrl = ''
  let renderCount = 0
  const actionButtons = []

  /* Says why there is no picture, and leaves nothing to send: the picture, its buttons and the words to change are hidden. */
  function sayNotDrawn(why, thisRender) {
    problem.textContent = why
    problem.hidden = false
    view.classList.add('is-not-drawn')
    view.dataset.ready = String(thisRender)
  }

  async function render() {
    const thisRender = ++renderCount
    for (const button of actionButtons) button.disabled = true
    const [logo] = await Promise.all([logoLoading, document.fonts ? document.fonts.ready : null])
    if (thisRender !== renderCount) return
    try {
      if (kind === 'qr') drawQrImage(canvas, server.link, { accent: card.accent, mark: card.mark, font })
      else
        drawCard(canvas, server, {
          ui: strings,
          hero: heroInput.value,
          scan: scanInput.value,
          accent: card.accent,
          site: card.site,
          logo,
          mark: card.mark,
          font,
        })
    } catch (error) {
      /* No QR code holds a link this long (a RangeError), or this browser could not draw. */
      return sayNotDrawn(error instanceof RangeError ? strings.tooLong : strings.notDrawn, thisRender)
    }
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (thisRender !== renderCount) return
    if (!blob) return sayNotDrawn(strings.notDrawn, thisRender)
    file = new File([blob], fileName(server.name, kind), { type: 'image/png' })
    img.classList.toggle('is-qr', kind === 'qr')
    if (objectUrl) URL.revokeObjectURL(objectUrl)
    objectUrl = URL.createObjectURL(blob)
    img.src = objectUrl
    frame.classList.remove('is-drawing')
    for (const button of actionButtons) button.disabled = false
    view.dataset.ready = String(thisRender)
  }
  let timer = 0
  const redrawSoon = () => {
    clearTimeout(timer)
    for (const button of actionButtons) button.disabled = true
    saveWords(opts.storage, server.link, { hero: heroInput.value, scan: scanInput.value }, originalWords)
    timer = setTimeout(render, 150)
  }
  heroInput.addEventListener('input', redrawSoon)
  scanInput.addEventListener('input', redrawSoon)

  const actionButton = (icon, text, cls, onclick) => {
    const button = h('button', { type: 'button', class: ('mcpi-qr-act ' + cls).trim(), disabled: true, onclick }, lineIcon(icon, 15), h('span', { text }))
    actionButtons.push(button)
    return button
  }
  const download = () => {
    if (!file) return
    const anchor = h('a', { href: objectUrl, download: file.name })
    document.body.append(anchor)
    anchor.click()
    anchor.remove()
  }
  /* Opens the picture in a new tab. Whether a tab opened cannot be told either: Chrome answers null for a blob address opened from a frame. */
  const openPicture = () => {
    const anchor = h('a', { href: objectUrl, target: '_blank', rel: 'noopener' })
    document.body.append(anchor)
    anchor.click()
    anchor.remove()
  }
  /* Pressed again while it still says Copied, the label kept is the first one: the passing words are never taken for the button's own. */
  const ownLabel = new WeakMap()
  const flashLabel = (button, text, icon, ok) => {
    if (!ownLabel.has(button)) ownLabel.set(button, { children: [...button.childNodes], timer: 0 })
    const own = ownLabel.get(button)
    clearTimeout(own.timer)
    button.replaceChildren(lineIcon(icon, 15), h('span', { text }))
    button.classList.toggle('is-done', ok)
    own.timer = setTimeout(() => {
      button.replaceChildren(...own.children)
      button.classList.remove('is-done')
      ownLabel.delete(button)
    }, 1500)
  }
  if (canShare) {
    /*
     * The file is made before the press (render), so the share sheet opens on the press itself: Safari opens it only then.
     * The link goes along where the share sheet takes both.
     */
    actionButton('share', strings.share, 'is-main mcpi-qr-share', async () => {
      if (!file) return
      const both = { files: [file], url: server.link, title: server.name }
      try {
        await nav.share(nav.canShare(both) ? both : { files: [file] })
      } catch (error) {
        if (!error || error.name !== 'AbortError') download()
      }
    })
  } else {
    actionButton('download', strings.download, 'is-main mcpi-qr-download', download)
  }
  if (canCopy) {
    const copyButton = actionButton('copy', strings.copyImage, 'mcpi-qr-copy', async () => {
      if (!file) return
      try {
        await nav.clipboard.write([new ClipboardItem({ 'image/png': file })])
        flashLabel(copyButton, strings.copied, 'check', true)
      } catch {
        flashLabel(copyButton, strings.failed, 'close', false)
      }
    })
  }
  /*
   * A frame sandboxed without allow-downloads drops the download and tells the page nothing, so in any frame there is another way
   * beside it, and a line that says why. Copying needs the frame's allow="clipboard-write" when its site is another one, and sharing
   * its allow="web-share".
   */
  if (inFrame) actionButton('external', strings.openImage, 'mcpi-qr-open', openPicture)

  const reset = h(
    'button',
    {
      type: 'button',
      class: 'mcpi-qr-reset',
      onclick: () => {
        heroInput.value = originalWords.hero
        scanInput.value = originalWords.scan
        redrawSoon()
      },
    },
    lineIcon('refresh', 14),
    h('span', { text: strings.reset }),
  )
  /* The words open under a button, as most people send the card as it is. */
  const words = h(
    'div',
    { class: 'mcpi-qr-words', id: 'mcpi-qr-words-' + Math.random().toString(36).slice(2), hidden: true },
    h('label', null, h('span', { text: strings.heroLabel }), heroInput),
    h('label', null, h('span', { text: strings.scanLabel }), scanInput),
    reset,
  )
  const edit = h(
    'button',
    {
      type: 'button',
      class: 'mcpi-qr-edit',
      'aria-expanded': 'false',
      'aria-controls': words.id,
      hidden: kind === 'qr',
      onclick: () => {
        const opening = words.hidden
        words.hidden = !opening
        edit.setAttribute('aria-expanded', String(opening))
        if (opening) heroInput.focus()
      },
    },
    lineIcon('pencil', 14),
    h('span', { text: strings.edit }),
  )
  /* The card, or the QR code alone for a poster or a slide of one's own. The choice is kept for next time. */
  const kinds = [
    ['card', strings.kindCard],
    ['qr', strings.kindQr],
  ].map(([choice, text]) =>
    h('button', {
      type: 'button',
      class: 'mcpi-qr-kind-' + choice,
      'aria-pressed': String(choice === kind),
      text,
      onclick: (event) => {
        if (kind === choice) return
        kind = choice
        for (const button of kinds) button.setAttribute('aria-pressed', String(button === event.currentTarget))
        edit.hidden = choice === 'qr'
        if (choice === 'qr') {
          words.hidden = true
          edit.setAttribute('aria-expanded', 'false')
        }
        kept.cardKind.set(choice)
        clearTimeout(timer)
        render()
      },
    }),
  )
  const view = h(
    'div',
    { class: 'mcpi-qr-body' },
    /* What changes the picture is above it, and what is done with it below. */
    h('div', { class: 'mcpi-qr-top' }, h('div', { class: 'mcpi-qr-kind', role: 'group', 'aria-label': strings.kindLabel }, kinds), edit),
    words,
    frame,
    problem,
    h('div', { class: 'mcpi-qr-acts' }, actionButtons),
    canShare ? h('p', { class: 'mcpi-qr-note', text: strings.shareNote }) : null,
    inFrame ? h('p', { class: 'mcpi-qr-note mcpi-qr-framed', text: canShare ? strings.framedShareNote : strings.framedNote }) : null,
  )
  render()
  return {
    el: view,
    close() {
      clearTimeout(timer)
      renderCount++
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    },
  }
}

export function openQrCard(server, opts = {}) {
  const strings = Object.assign({}, CARD_STRINGS.en, CARD_STRINGS[opts.lang] || {}, opts.ui)
  const view = qrCardView(server, opts)
  const dialog = h(
    'dialog',
    { class: 'mcpi-qr', 'aria-label': strings.title },
    h(
      'div',
      { class: 'mcpi-qr-head' },
      h('h2', { text: strings.title }),
      h(
        'button',
        { type: 'button', class: 'mcpi-qr-close', title: strings.close, 'aria-label': strings.close, onclick: () => dialog.close() },
        lineIcon('close', 18),
      ),
    ),
    view.el,
  )
  closeByPressOutside(dialog)
  const root = opts.root || document.body
  const opener = focusedAt(root)
  const releasePage = holdPage()
  dialog.addEventListener('close', () => {
    view.close()
    releasePage()
    dialog.remove()
    if (opener && opener.isConnected && opener.focus) opener.focus()
  })
  root.append(dialog)
  dialog.showModal()
  return dialog
}

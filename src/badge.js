/*
 * The badges (docs/brand.md), as SVG text. One drawing for two uses: npm run brand writes the files the package ships,
 * and the page shows the same badge before it is copied, with nothing to fetch.
 *   badgeSvg(target, size, accent)   the badge: size is 'large' (340 by 52, two lines) or 'small' (28 high, one line)
 *   badgeFile(target, size)          its path under badges/: try.svg, connect-small.svg, to/cursor.svg
 *   TRY, PICK                        the targets of the inspector link, and of a connect link that lets the visitor pick (&to=ai)
 *   clientTarget(client)             the target of one AI client's connect link, from clientsFor() (add-to-ai-clients.js): its name is on the badge
 *   clubSvg, smallClubSvg, sparkleSvg   the parts the logo is drawn with too (scripts/brand.js)
 */
import { CLUB_BODY, CLUB_CIRCLES, HEAD_CENTER, bothSides } from './club.js'
import { ICON_PATHS } from './icons.js'

/* A badge is the same wherever it is copied from, so its color is the project's, not the page's: --mcpi-accent in style.css before a page sets its own. */
export const BADGE_ACCENT = '#1f6253'
const WHITE = '#fff'
const SOFT_WHITE = '#d5ebe2'
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif"

export const TRY = { file: 'try', icon: 'flask', words: 'Try this MCP server', under: 'MCP Inspector Web, nothing to install' }
export const PICK = { file: 'connect', icon: 'plug', words: 'Add to your AI app', under: 'MCP Inspector Web, in one click' }
/* Only some clients have an install link. The others get a command, a file or settings to copy, so their badge says that instead. */
export const clientTarget = (client) => ({
  file: 'to/' + client.id,
  icon: 'plug',
  words: 'Add to ' + client.label,
  under: client.kind === 'link' ? 'MCP Inspector Web, in one click' : 'MCP Inspector Web, ready to copy',
})
export const badgeFile = (target, size) => target.file + (size === 'small' ? '-small' : '') + '.svg'

const circleSvg = ([across, down, radius]) => `<circle cx="${across}" cy="${down}" r="${radius}"/>`
export const sparkleSvg = (across, down, size) => {
  const [left, right, top, bottom] = [across - size, across + size, down - size, down + size]
  const center = `${across} ${down}`
  return `<path fill="${WHITE}" d="M${across} ${top}Q${center} ${right} ${down}Q${center} ${across} ${bottom}Q${center} ${left} ${down}Q${center} ${across} ${top}Z"/>`
}

/* inHead: what sits at the head's center (the stud on the logo, a link's icon on its badge). */
export function clubSvg(accent, inHead) {
  const grip = `<path d="M-9 35H9" stroke="${accent}" stroke-width="3.5"/>`
  return `<g transform="translate(57,64) rotate(45) scale(.9)" fill="${WHITE}"><path d="${CLUB_BODY}"/>${CLUB_CIRCLES.map(circleSvg).join('')}${inHead}${grip}</g>`
}

/* At 32px and under the stud and the small bumps turn to noise, so the small club has fewer, larger bumps and no stud. */
export function smallClubSvg(accent) {
  const circles = [
    [0, 49, 8],
    ...bothSides([
      [-28, 5.6],
      [-14, 5.3],
      [0, 5],
      [14, 4.6],
    ]),
    [-6, -44, 5.6],
    [6, -44, 5.6],
    [-15.5, -39.5, 5.4],
    [15.5, -39.5, 5.4],
  ]
  const grip = `<path d="M-10 34H10" stroke="${accent}" stroke-width="5"/>`
  return `<g transform="translate(57,63) rotate(45) scale(.93)" fill="${WHITE}"><path d="${CLUB_BODY}"/>${circles.map(circleSvg).join('')}${grip}</g>`
}

/*
 * The middle of the smallest circle around each icon's own strokes on its 24 grid, not of the grid:
 * a flask is heavier at the bottom and a plug's prongs reach higher than its stem, so centering the grid leaves them off to one side.
 */
const ICON_CENTER = { flask: [12, 13.2], plug: [12, 12.2] }
const iconStrokes = (icon, accent, width) =>
  `fill="none" stroke="${accent}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">${ICON_PATHS[icon].map((path) => `<path d="${path}"/>`).join('')}</g>`

/*
 * How wide bold words come out. An SVG in a README cannot measure its text, and each reader's system font is a little different,
 * so this goes by Helvetica Bold's own widths (in thousandths of the font size) and leaves room to spare.
 */
const CHAR_WIDTHS = [
  [/[ijlI ().,'|]/, 290],
  [/[frt-]/, 360],
  [/[mwMW]/, 890],
  [/[A-HJ-LN-VX-Z]/, 720],
]
const SPARE = 1.04
const widthOf = (words, fontSize) => {
  const thousandths = [...words].reduce((total, char) => total + (CHAR_WIDTHS.find(([pattern]) => pattern.test(char)) || [null, 590])[1], 0)
  return Math.ceil((thousandths * fontSize * SPARE) / 1000)
}

const frame = (width, height, title, inside) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${title}" font-family="${FONT}"><title>${title}</title>${inside}</svg>\n`
const pill = (width, height, accent) => `<rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="${(height - 2) / 2}" fill="${accent}"/>`

/* Both sizes end in an arrow, so a badge is seen to be something to press. */
const arrowSvg = (at, middle, length, head, stroke) =>
  `<g fill="none" stroke="${WHITE}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">` +
  `<path d="M${at} ${middle}h${length}"/><path d="M${at + length - head} ${middle - head}l${head} ${head}-${head} ${head}"/></g>`

const LARGE_WIDTH = 340
const LARGE_TEXT_AT = 62
/* From the end of the words to the end of the badge: a gap, the arrow, and the round end. */
const LARGE_AFTER_WORDS = 56

function largeBadge({ icon, words, under }, title, accent) {
  const width = Math.max(LARGE_WIDTH, LARGE_TEXT_AT + widthOf(words, 16) + LARGE_AFTER_WORDS)
  const [iconAcross, iconDown] = ICON_CENTER[icon]
  /* The icon stands upright in the tilted head, as large as stays inside the head's circle. */
  const iconInHead = `<g transform="translate(0,${HEAD_CENTER}) rotate(-45) scale(1.4) translate(${-iconAcross},${-iconDown})" ${iconStrokes(icon, accent, 2.2)}`
  const mark = `<g transform="translate(6,-1) scale(.45)">${clubSvg(accent, iconInHead)}${sparkleSvg(30, 31, 13)}</g>`
  return frame(
    width,
    52,
    title,
    pill(width, 52, accent) +
      mark +
      `<text x="${LARGE_TEXT_AT}" y="25" font-size="16" font-weight="600" fill="${WHITE}">${words}</text>` +
      `<text x="${LARGE_TEXT_AT}" y="41" font-size="12" fill="${SOFT_WHITE}">${under}</text>` +
      arrowSvg(width - 42, 26, 16, 6, 2),
  )
}

const SMALL_TEXT_AT = 34
/* A gap, the arrow, and the round end, as in the large one. */
const SMALL_AFTER_WORDS = 29
function smallBadge({ words }, title, accent) {
  const width = SMALL_TEXT_AT + widthOf(words, 13) + SMALL_AFTER_WORDS
  const mark = `<g transform="translate(5,1.5) scale(.21)">${smallClubSvg(accent)}${sparkleSvg(29, 31, 14)}</g>`
  return frame(
    width,
    28,
    title,
    pill(width, 28, accent) +
      mark +
      `<text x="${SMALL_TEXT_AT}" y="18.5" font-size="13" font-weight="600" fill="${WHITE}">${words}</text>` +
      arrowSvg(width - 22, 14, 10, 4, 1.8),
  )
}

export function badgeSvg(target, size, accent = BADGE_ACCENT) {
  const title = target.words + ' with MCP Inspector Web'
  return size === 'small' ? smallBadge(target, title, accent) : largeBadge(target, title, accent)
}

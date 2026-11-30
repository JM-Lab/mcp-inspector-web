#!/usr/bin/env node
/*
 * Draws the logo and the README badges (docs/brand.md says what they are and how they are used).
 * The color is read from src/style.css and the badge icons from docs/icon-*.svg, so each is written in one place only.
 *
 *   npm run brand        writes docs/logo.svg, docs/logo-small.svg and badges/*.svg, and puts the small logo in the pages as their icon
 */
import { readFileSync, writeFileSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = new URL('../', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')

const WHITE = '#fff'
const SOFT_WHITE = '#d5ebe2'
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif"

export const accentColor = () => /--mcpi-accent: var\(--accent, (#[0-9a-f]{6})\)/.exec(read('src/style.css'))[1]
const iconPaths = (name) => read(`docs/icon-${name}.svg`).replace(/^<svg[^>]*>|<\/svg>\s*$/g, '')

/* The club is drawn standing up with its head at the top, around (0, 0), then turned 45 degrees into the tile. */
const CLUB_BODY = 'M-5.5 48L-18-30Q-18-43-6-43H6Q18-43 18-30L5.5 48Z'
const round = (value) => Number(value.toFixed(1))
const edgeAt = (down) => round(-18 + ((down + 30) * 12.5) / 78)
const circle = ([across, down, radius]) => `<circle cx="${across}" cy="${down}" r="${radius}"/>`
const bothSides = (bumps) => bumps.flatMap(([down, radius]) => [circle([edgeAt(down), down, radius]), circle([-edgeAt(down), down, radius])])
const sparkle = (across, down, size) => {
  const [left, right, top, bottom] = [across - size, across + size, down - size, down + size]
  const center = `${across} ${down}`
  return `<path fill="${WHITE}" d="M${across} ${top}Q${center} ${right} ${down}Q${center} ${across} ${bottom}Q${center} ${left} ${down}Q${center} ${across} ${top}Z"/>`
}

/* The middle of the largest circle that fits in the head: where the one stud is, and where a badge's icon is centered. */
const HEAD_CENTER = [0, -25.5]

/* inHead: what sits at the head's center (the stud on the logo, a link's icon on its badge). */
function club(accent, inHead) {
  const sideBumps = bothSides([
    [-29, 4.7],
    [-17.5, 4.5],
    [-6, 4.2],
    [5.5, 3.9],
    [17, 3.6],
  ])
  const topBumps = [
    [-5.5, -44, 4.7],
    [5.5, -44, 4.7],
    [-15, -40, 4.7],
    [15, -40, 4.7],
  ].map(circle)
  const grip = `<path d="M-9 35H9" stroke="${accent}" stroke-width="3.5"/>`
  return `<g transform="translate(57,64) rotate(45) scale(.9)" fill="${WHITE}"><path d="${CLUB_BODY}"/><circle cx="0" cy="49" r="7"/>${sideBumps.join('')}${topBumps.join('')}${inHead}${grip}</g>`
}

/* At 32px and under the stud and the small bumps turn to noise, so the small logo has fewer, larger bumps and no stud. */
function smallClub(accent) {
  const sideBumps = bothSides([
    [-28, 5.6],
    [-14, 5.3],
    [0, 5],
    [14, 4.6],
  ])
  const topBumps = [
    [-6, -44, 5.6],
    [6, -44, 5.6],
    [-15.5, -39.5, 5.4],
    [15.5, -39.5, 5.4],
  ].map(circle)
  const grip = `<path d="M-10 34H10" stroke="${accent}" stroke-width="5"/>`
  return `<g transform="translate(57,63) rotate(45) scale(.93)" fill="${WHITE}"><path d="${CLUB_BODY}"/><circle cx="0" cy="49" r="8"/>${sideBumps.join('')}${topBumps.join('')}${grip}</g>`
}

const tile = (accent, drawing) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="27" fill="${accent}"/>${drawing}</svg>\n`

export function logo(accent) {
  const stud = `<circle cx="${HEAD_CENTER[0]}" cy="${HEAD_CENTER[1]}" r="5.2" fill="${accent}"/>`
  return tile(accent, club(accent, stud) + sparkle(30, 31, 13) + sparkle(97, 90, 7))
}

export const smallLogo = (accent) => tile(accent, smallClub(accent) + sparkle(29, 31, 14))

/*
 * The icon stands upright in the tilted head, as large as stays inside the head's circle.
 * iconCenter is the middle of the smallest circle around the icon's own strokes on its 24 grid, not of the grid:
 * a flask is heavier at the bottom and a plug's prongs reach higher than its stem, so centering the grid leaves them off to one side.
 */
function badge(accent, { icon, iconCenter, title, words, under }) {
  const iconInHead = `<g transform="translate(${HEAD_CENTER.join(',')}) rotate(-45) scale(1.4) translate(${-iconCenter[0]},${-iconCenter[1]})" fill="none" stroke="${accent}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${iconPaths(icon)}</g>`
  const mark = `<g transform="translate(6,-1) scale(.45)">${club(accent, iconInHead)}${sparkle(30, 31, 13)}</g>`
  const arrow = `<g fill="none" stroke="${WHITE}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M298 26h16"/><path d="M308 20l6 6-6 6"/></g>`
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 340 52" width="340" height="52" role="img" aria-label="${title}" font-family="${FONT}">` +
    `<title>${title}</title><rect x="1" y="1" width="338" height="50" rx="25" fill="${accent}"/>${mark}` +
    `<text x="62" y="25" font-size="16" font-weight="600" fill="${WHITE}">${words}</text>` +
    `<text x="62" y="41" font-size="12" fill="${SOFT_WHITE}">${under}</text>${arrow}</svg>\n`
  )
}

export const BADGES = {
  try: {
    icon: 'inspector-link',
    iconCenter: [12, 13.2],
    title: 'Try this MCP server with MCP Inspector Web',
    words: 'Try this MCP server',
    under: 'MCP Inspector Web, nothing to install',
  },
  connect: {
    icon: 'connect-link',
    iconCenter: [12, 12.2],
    title: 'Add to your AI app with MCP Inspector Web',
    words: 'Add to your AI app',
    under: 'MCP Inspector Web, in one click',
  },
}

/* The pages carry the icon inside them, not as a file next to them: the npx page is served with nothing else to fetch, and the demo page is copied to wherever it is hosted. */
const PAGES_WITH_ICON = ['demo/index.html', 'demo/add-to-ai.html', 'bin/mcp-inspector-web.js']
export const iconHref = (svg) => 'data:image/svg+xml,' + svg.trim().replaceAll('"', "'").replaceAll('#', '%23').replaceAll('<', '%3C').replaceAll('>', '%3E')
const ICON_LINK = /(<link\s+rel="icon"\s+type="image\/svg\+xml"\s+href=")[^"]*"/

/** Every file this script writes, by its path in the project. */
export function brandFiles(accent = accentColor()) {
  const files = { 'docs/logo.svg': logo(accent), 'docs/logo-small.svg': smallLogo(accent) }
  for (const [name, spec] of Object.entries(BADGES)) files[`badges/${name}.svg`] = badge(accent, spec)
  for (const path of PAGES_WITH_ICON) {
    const page = read(path)
    if (!ICON_LINK.test(page)) throw new Error(path + ': no <link rel="icon" type="image/svg+xml" href="..."> to fill')
    files[path] = page.replace(ICON_LINK, (_, start) => start + iconHref(files['docs/logo-small.svg']) + '"')
  }
  return files
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const [path, content] of Object.entries(brandFiles())) {
    writeFileSync(new URL(path, root), content)
    console.log('wrote', path)
  }
}

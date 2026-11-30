#!/usr/bin/env node
/*
 * Draws the logo and the README badges (docs/brand.md says what they are and how they are used).
 * The color is read from src/style.css, and the badges are drawn by src/badge.js, which the page shows them with too:
 * two for every server, one for each AI client, and each of them large and small.
 *
 *   npm run brand        writes docs/logo.svg, docs/logo-small.svg, docs/logo-title.svg and badges/, and puts the small logo in the pages as their icon
 */
import { mkdirSync, readFileSync, writeFileSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { badgeFile, badgeSvg, clientTarget, clubSvg, PICK, smallClubSvg, sparkleSvg, TRY } from '../src/badge.js'
import { clientsFor } from '../src/add-to-ai-clients.js'
import { HEAD_CENTER } from '../src/club.js'

const root = new URL('../', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')

export const accentColor = () => /--mcpi-accent: var\(--accent, (#[0-9a-f]{6})\)/.exec(read('src/style.css'))[1]

const tile = (accent, drawing) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="27" fill="${accent}"/>${drawing}</svg>\n`

export function logo(accent) {
  const stud = `<circle cx="0" cy="${HEAD_CENTER}" r="5.2" fill="${accent}"/>`
  return tile(accent, clubSvg(accent, stud) + sparkleSvg(30, 31, 13) + sparkleSvg(97, 90, 7))
}

/*
 * The logo beside the README's title. GitHub's align="absmiddle" sets an image's middle at half the height of a small letter, 3px below
 * the middle of the title's capitals, and a README has no CSS to move it. 6px of nothing under a 48px logo lifts it by those 3px.
 */
export const titleLogo = (accent) => logo(accent).replace('viewBox="0 0 120 120"', 'viewBox="0 0 120 135"')

export const smallLogo = (accent) => tile(accent, smallClubSvg(accent) + sparkleSvg(29, 31, 14))

/* Which clients there are, and which take an install link, does not depend on the server: any will do. */
export const badgeTargets = () => [TRY, PICK, ...clientsFor({ url: 'https://example.com/mcp', name: 'Example' }).map(clientTarget)]

/* The pages carry the icon inside them, not as a file next to them: the npx page is served with nothing else to fetch, and the demo page is copied to wherever it is hosted. */
const PAGES_WITH_ICON = ['demo/index.html', 'demo/add-to-ai.html', 'bin/mcp-inspector-web.js']
export const iconHref = (svg) => 'data:image/svg+xml,' + svg.trim().replaceAll('"', "'").replaceAll('#', '%23').replaceAll('<', '%3C').replaceAll('>', '%3E')
const ICON_LINK = /(<link\s+rel="icon"\s+type="image\/svg\+xml"\s+href=")[^"]*"/

/** Every file this script writes, by its path in the project. */
export function brandFiles(accent = accentColor()) {
  const files = { 'docs/logo.svg': logo(accent), 'docs/logo-small.svg': smallLogo(accent), 'docs/logo-title.svg': titleLogo(accent) }
  for (const target of badgeTargets()) for (const size of ['large', 'small']) files['badges/' + badgeFile(target, size)] = badgeSvg(target, size, accent)
  for (const path of PAGES_WITH_ICON) {
    const page = read(path)
    if (!ICON_LINK.test(page)) throw new Error(path + ': no <link rel="icon" type="image/svg+xml" href="..."> to fill')
    files[path] = page.replace(ICON_LINK, (_, start) => start + iconHref(files['docs/logo-small.svg']) + '"')
  }
  return files
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const files = brandFiles()
  /* Nothing is deleted: a README asks for the newest 0.x of a badge, so a file taken away would break every README that has it. */
  mkdirSync(new URL('badges/to/', root), { recursive: true })
  for (const [path, content] of Object.entries(files)) writeFileSync(new URL(path, root), content)
  console.log(Object.keys(files).length + ' files written')
}

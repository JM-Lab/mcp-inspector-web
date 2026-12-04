/*
 * The release notes of one version: its section of CHANGELOG.md, without the "## x.y.z (date)" heading.
 *   node scripts/release-notes.js 0.1.1 > notes.md
 * release.yml runs it before publishing. It stops (exit 1) when the version has no section, the section is empty, or its
 * heading still says "unreleased", so a version never goes out without its notes, nor with notes not yet dated.
 * Links to files of this repository (docs/cors.md) are written out in full, at the version's tag: a release page is not in the
 * repository's folder, so they would lead nowhere there.
 */
import { readFileSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const REPOSITORY = 'https://github.com/JM-Lab/mcp-inspector-web'
export const filesAt = (version) => REPOSITORY + '/blob/v' + version + '/'

/* filesBase: where a link to a file of the repository leads (filesAt(version)); without it the links stay as written. */
export function notesFor(changelog, version, filesBase = '') {
  const lines = changelog.split(/\r?\n/)
  const start = lines.findIndex((line) => {
    const heading = line.match(/^## v?(\S+)/)
    return heading && heading[1] === version
  })
  if (start < 0) throw new Error('CHANGELOG.md has no section for ' + version)
  if (/unreleased/i.test(lines[start])) throw new Error('CHANGELOG.md still marks ' + version + ' as unreleased; put the release date in its heading')
  let end = lines.findIndex((line, i) => i > start && /^## /.test(line))
  if (end < 0) end = lines.length
  const body = lines
    .slice(start + 1, end)
    .join('\n')
    .trim()
  if (!body) throw new Error('CHANGELOG.md has an empty section for ' + version)
  const linked = filesBase ? body.replace(/\]\((?![a-z][a-z0-9+.-]*:|#|\/)([^)\s]+)\)/gi, (whole, path) => '](' + filesBase + path + ')') : body
  return linked + '\n'
}

/* Run as a script: compared as real paths, so a symlinked folder (macOS /var → /private/var) or a space in the path works. */
if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  const version = (process.argv[2] || '').replace(/^v/, '')
  try {
    if (!version) throw new Error('usage: node scripts/release-notes.js <version>')
    process.stdout.write(notesFor(readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8'), version, filesAt(version)))
  } catch (error) {
    console.error(error.message)
    process.exit(1)
  }
}

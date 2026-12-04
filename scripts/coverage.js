/*
 * Which lines of src/ the browser tests ran. The Node tests are measured by node itself; the page code (app.js, panes.js, …)
 * only runs inside Chrome, so this reads the V8 coverage scripts/chrome.js records there.
 *
 *   npm run coverage            Node's coverage report for the tests that run in Node, then the browser tests' coverage of src/
 *   node scripts/coverage.js <dir> [--uncovered]   just the report, from what MCPI_COVERAGE=<dir> recorded
 *
 * The test bundles are not minified, and esbuild marks each source file in them with a `// src/<file>.js` line, so a line of
 * the bundle maps back to its file. A line counts as run when any of its code ran in any page the tests opened.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const coverageDir = process.argv[2]
const showUncovered = process.argv.includes('--uncovered')
if (!coverageDir) {
  console.error('usage: node scripts/coverage.js <dir> [--uncovered]')
  process.exit(2)
}

const sources = {}
/* Per script address, 1 where code ran in any page load. */
const ran = {}
for (const recordFile of readdirSync(coverageDir).filter((fileName) => /^chrome-.*\.json$/.test(fileName))) {
  const data = JSON.parse(readFileSync(join(coverageDir, recordFile), 'utf8'))
  Object.assign(sources, data.sources)
  for (const snap of data.covered) {
    const src = sources[snap.url] || data.sources[snap.url]
    if (!src) continue
    /* Inner ranges come after outer ones, so painting in order leaves the innermost count. */
    const paint = new Uint8Array(src.length)
    for (const snapFunction of snap.functions) for (const range of snapFunction.ranges) paint.fill(range.count > 0 ? 1 : 0, range.startOffset, range.endOffset)
    const ranAnywhere = (ran[snap.url] = ran[snap.url] || new Uint8Array(src.length))
    for (let position = 0; position < paint.length; position++) if (paint[position]) ranAnywhere[position] = 1
  }
}

/* The same file in several bundles counts once, run if run in any. */
const linesRunByFile = {}
const isCode = (trimmedLine) => trimmedLine && !/^(\/\/|\/\*|\*|\*\/)/.test(trimmedLine) && !/^[)\]}]+[,;]?$/.test(trimmedLine)
for (const [url, src] of Object.entries(sources)) {
  const hit = ran[url]
  if (!hit) continue
  let file = null
  let offset = 0
  let index = 0
  for (const line of src.split('\n')) {
    const marker = /^\s*\/\/ ((?:src|node_modules)\/.+)$/.exec(line)
    if (marker) {
      file = marker[1].startsWith('src/') ? marker[1] : null
      index = 0
    } else if (file) {
      const code = line.trim()
      if (isCode(code)) {
        const start = offset + line.indexOf(code)
        let run = false
        for (let position = start; position < start + code.length && !run; position++) run = hit[position] === 1
        const fileLines = (linesRunByFile[file] = linesRunByFile[file] || new Map())
        const key = index + '|' + code
        fileLines.set(key, fileLines.get(key) || false || run)
      }
      index++
    }
    offset += line.length + 1
  }
}

const rows = Object.entries(linesRunByFile).sort(([leftFile], [rightFile]) => leftFile.localeCompare(rightFile))
const width = Math.max(...rows.map(([file]) => file.length))
console.log('browser tests, lines of src/ that ran:')
for (const [file, lines] of rows) {
  const total = lines.size
  const done = [...lines.values()].filter(Boolean).length
  console.log(`  ${file.padEnd(width)}  ${String(Math.round((done / total) * 1000) / 10).padStart(5)}%  ${done}/${total}`)
  if (showUncovered) for (const [key, run] of lines) if (!run) console.log('      ' + key.split('|').slice(1).join('|').slice(0, 140))
}

/*
 * Release notes: scripts/release-notes.js takes a version's section of CHANGELOG.md, and release.yml uses it for the
 * GitHub release, before anything is published.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { notesFor, filesAt } from '../scripts/release-notes.js'

const script = new URL('../scripts/release-notes.js', import.meta.url).pathname
const changelog = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8')
const SAMPLE = `# Changelog

Intro.

## 0.2.0 (unreleased)

- Next.

## 0.1.1 (2026-12-01)

### Inspector

- One.
- Two.

## 0.1.0 (2026-11-27)

- First.

## 0.0.9 (2026-11-01)
`

test('notesFor: the section of one version, without its heading, up to the next version', () => {
  assert.equal(notesFor(SAMPLE, '0.1.1'), '### Inspector\n\n- One.\n- Two.\n')
  assert.equal(notesFor(SAMPLE, '0.1.0'), '- First.\n')
  assert.equal(notesFor(SAMPLE.replace(/\n/g, '\r\n'), '0.1.0'), '- First.\n', 'Windows line ends')
})

test('notesFor: stops on a missing, empty or undated section, and does not match a longer version', () => {
  assert.throws(() => notesFor(SAMPLE, '0.3.0'), /no section for 0\.3\.0/)
  assert.throws(() => notesFor(SAMPLE, '0.1'), /no section for 0\.1$/)
  assert.throws(() => notesFor(SAMPLE, '0.0.9'), /empty section/)
  assert.throws(() => notesFor(SAMPLE, '0.2.0'), /unreleased/)
})

test('CHANGELOG.md: every dated version has notes, the released 0.1.0 among them', () => {
  const versions = [...changelog.matchAll(/^## (\S+) \((\d{4}-\d{2}-\d{2})\)/gm)].map(([, version]) => version)
  assert.ok(versions.includes('0.1.0'))
  for (const version of versions) assert.ok(notesFor(changelog, version).length > 20, version)
  assert.match(notesFor(changelog, '0.1.0'), /^The first public release\./)
})

test('release-notes.js on the command line: prints the notes, takes a v, and fails without notes', () => {
  const ok = spawnSync(process.execPath, [script, 'v0.1.0'], { encoding: 'utf8' })
  assert.equal(ok.status, 0)
  assert.equal(ok.stdout, notesFor(changelog, '0.1.0'))
  const missing = spawnSync(process.execPath, [script, '9.9.9'], { encoding: 'utf8' })
  assert.equal(missing.status, 1)
  assert.equal(missing.stdout, '')
  assert.match(missing.stderr, /no section for 9\.9\.9/)
  assert.equal(spawnSync(process.execPath, [script], { encoding: 'utf8' }).status, 1)
})

test('release.yml: the notes are made before npm publish, and the GitHub release uses them', () => {
  const yml = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8')
  const notes = yml.indexOf('node scripts/release-notes.js')
  assert.ok(notes > 0, 'runs the script')
  assert.ok(notes < yml.indexOf('run: npm publish'), 'before publishing, so missing notes stop the release')
  assert.match(yml, /gh release create [^\n]*--notes-file/)
  assert.match(yml, /gh release edit [^\n]*--notes-file/, 'run again, an existing release gets the notes')
  assert.doesNotMatch(yml, /--generate-notes/)
})

test('release.yml: only a release version tag starts it, and npm is pinned to a major', () => {
  const yml = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8')
  const pattern = /tags: \['([^']+)'\]/.exec(yml)![1]
  /* GitHub's tag filter: + is one or more of what comes before, . is a plain dot here, [0-9] a digit. */
  const tagFilter = new RegExp('^' + pattern.replace(/\./g, '\\.') + '$')
  for (const tag of ['v0.1.1', 'v1.20.300']) assert.ok(tagFilter.test(tag), tag)
  for (const tag of ['v0.2.0-rc.1', 'v1.0', 'latest', 'v1.0.0.1', '0.1.1']) assert.ok(!tagFilter.test(tag), tag)
  assert.match(yml, /npm install -g npm@\d+\n/)
  assert.doesNotMatch(yml, /npm@latest/)
})

test('release-notes.js runs as a script from a folder reached through a symlink, with a space in its name', async () => {
  const { cpSync, mkdtempSync, rmSync, symlinkSync, mkdirSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const base = mkdtempSync(join(tmpdir(), 'mcpi-'))
  try {
    const real = join(base, 'real dir')
    mkdirSync(join(real, 'scripts'), { recursive: true })
    cpSync(script, join(real, 'scripts/release-notes.js'))
    cpSync(new URL('../CHANGELOG.md', import.meta.url), join(real, 'CHANGELOG.md'))
    symlinkSync(real, join(base, 'link dir'))
    const result = spawnSync(process.execPath, [join(base, 'link dir/scripts/release-notes.js'), '0.1.0'], { encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stdout, notesFor(changelog, '0.1.0', filesAt('0.1.0')))
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('links to files of the repository are written in full at the tag, others are left', () => {
  const text =
    '## 1.2.3 (2026-01-01)\n\n- A [guide](docs/cors.md#local), a [policy](SECURITY.md), a [site](https://a.example/x.md), a [part](#usage), and a [root](/x).\n'
  const notes = notesFor(text, '1.2.3', filesAt('1.2.3'))
  const base = 'https://github.com/JM-Lab/mcp-inspector-web/blob/v1.2.3/'
  assert.ok(notes.includes('[guide](' + base + 'docs/cors.md#local)'), notes)
  assert.ok(notes.includes('[policy](' + base + 'SECURITY.md)'))
  assert.ok(notes.includes('[site](https://a.example/x.md)') && notes.includes('[part](#usage)') && notes.includes('[root](/x)'))
  assert.equal(notesFor(text, '1.2.3'), text.split('\n').slice(2).join('\n'), 'as written when no base is given')
  /* The section going out has no link left that a release page cannot follow. */
  const real = notesFor(changelog, '0.1.2', filesAt('0.1.2'))
  assert.deepEqual(real.match(/\]\((?![a-z]+:|#)[^)]*\)/g) || [], [])
})

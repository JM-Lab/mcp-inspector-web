/*
 * The checks a release passes: what npm runs before it publishes, and the workflows that run on GitHub.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

const root = new URL('../', import.meta.url)
const read = (path: string) => readFileSync(new URL(path, root), 'utf8')
const { scripts, devDependencies } = JSON.parse(read('package.json'))
const workflows = readdirSync(new URL('.github/workflows/', root)).map((name) => ({ name, yml: read('.github/workflows/' + name) }))

test('npm publish: every check of CI passes first', () => {
  const ci = read('.github/workflows/ci.yml')
  for (const check of ['npm test', 'npm run typecheck', 'npm run format:check', 'npm run lint', 'npm run build']) {
    assert.ok(ci.includes('- run: ' + check + '\n'), 'ci.yml: ' + check)
    assert.ok(scripts.prepublishOnly.split(' && ').includes(check), 'prepublishOnly: ' + check)
  }
})

test('ci.yml: the parts of the tests add up to all of them', () => {
  const ci = read('.github/workflows/ci.yml')
  const parts = /^ +part: \[([\d, ]+)\]$/m.exec(ci)![1].split(', ').map(Number)
  const [, total] = /NODE_OPTIONS: --test-shard=\$\{\{ matrix\.part \}\}\/(\d+)\n/.exec(ci)!
  assert.deepEqual(
    parts,
    Array.from({ length: Number(total) }, (_, at) => at + 1),
  )
  assert.match(ci, /fail-fast: false/, 'a part that fails stops no other')
  assert.doesNotMatch(scripts.test + scripts.prepublishOnly + read('.github/workflows/release.yml'), /shard/, 'a release runs them all')
})

test('the tools that judge the code have one exact version, and none is fetched as it runs', () => {
  for (const tool of ['eslint', '@eslint/js', 'typescript-eslint', 'globals', 'prettier']) assert.match(devDependencies[tool], /^\d+\.\d+\.\d+$/, tool)
  /* TypeScript 7 checks the types. typescript-eslint reads the tests with the API of TypeScript 6, which 7 does not have, so 6 has the name it looks for. */
  assert.match(devDependencies['@typescript/native'], /^npm:typescript@7\.\d+\.\d+$/)
  assert.match(devDependencies.typescript, /^npm:@typescript\/typescript6@6\.\d+\.\d+$/)
  for (const [name, command] of Object.entries(scripts)) assert.doesNotMatch(command as string, /\bnpx\b/, name)
})

test('workflows: an action is named by its commit, so a moved tag changes nothing', () => {
  for (const { name, yml } of workflows) for (const [, ref] of yml.matchAll(/uses: \S+@(\S+)/g)) assert.match(ref, /^[0-9a-f]{40}$/, name)
})

test('codeql.yml: reads the code and the workflows, on a pull request, on main and every week', () => {
  const yml = read('.github/workflows/codeql.yml')
  assert.match(yml, /language: \[javascript-typescript, actions\]/)
  assert.match(yml, /\n {2}pull_request:\n/)
  assert.match(yml, /branches: \[main\]/)
  assert.match(yml, /cron: '/)
  assert.match(yml, /security-events: write/, 'or its findings are not kept')
  assert.doesNotMatch(yml, /pull_request_target/)
})

test('the version of Node is in one place: CI and the release read .nvmrc, and it is one the package runs on', () => {
  for (const name of ['ci', 'release']) {
    const workflow = read(`.github/workflows/${name}.yml`)
    assert.match(workflow, /node-version-file: \.nvmrc\n/, name)
    assert.doesNotMatch(workflow, /node-version: |matrix\.(?!part\b)/, name)
  }
  assert.match(read('.nvmrc'), /^\d+\n$/)
  const [least] = JSON.parse(read('package.json')).engines.node.match(/\d+/)
  assert.ok(Number(read('.nvmrc')) >= Number(least))
})

test('close-prs.yml: a small pull request stays open, one that needs an accepted issue is closed with the reason', () => {
  const yml = read('.github/workflows/close-prs.yml')
  const [, indented] = yml.split('        run: |\n')
  const dir = mkdtempSync(join(tmpdir(), 'mcpi-gh-'))
  /* Stands in for gh: the changed files, the labels of the pull request (7), and those of issue 12. Any other issue is not there. */
  const gh = `#!/bin/bash
case "$*" in
  *pulls/7/files*) printf '%s' "$FILES" ;;
  *'issues/7 '*) printf '%s' "$OWN_LABELS" ;;
  *'issues/12 '*) printf '%s' "$LABELS" ;;
  *issues/*) exit 1 ;;
  'pr close 7 '*) echo "closed: $*" ;;
  *) exit 2 ;;
esac
`
  writeFileSync(join(dir, 'gh'), gh, { mode: 0o755 })
  type Sent = { files: [number, string, string?][]; body?: string; labels?: string[]; ownLabels?: string[] }
  const answerTo = ({ files, body = '', labels = [], ownLabels = [] }: Sent) => {
    const { status, stdout, stderr } = spawnSync('bash', ['-e', '-c', indented.replace(/^ {10}/gm, '')], {
      encoding: 'utf8',
      env: {
        PATH: dir + delimiter + process.env.PATH,
        PR: '7',
        REPO: 'o/r',
        BODY: body,
        FILES: files.map(([changes, name, before = '']) => [changes, name, before].join('\t') + '\n').join(''),
        LABELS: labels.join('\n'),
        OWN_LABELS: ownLabels.join('\n'),
      },
    })
    assert.equal(status, 0, stderr)
    return stdout
  }
  const large: Sent['files'] = [
    [200, 'src/app.js'],
    [101, 'src/lib.js'],
  ]
  const accepted = ['bug', 'accepted']
  try {
    const open: Sent[] = [
      { files: [[300, 'src/app.js']] },
      {
        files: [
          [5, 'src/app.js'],
          [900, 'test/lib.test.ts'],
          [900, 'docs/cors.md'],
          [900, 'README.md'],
        ],
      },
      { files: [[9, 'src/package.json.js']] },
      {
        files: [
          [380, 'src/strings.js'],
          [122, 'src/debug-strings.js'],
          [29, 'src/qr-card.js'],
        ],
      },
      { files: large, ownLabels: accepted },
      { files: large, body: 'Fixes #5, closes: #12', labels: accepted },
      { files: large, body: 'It works.\n\nCloses #12', labels: accepted },
      { files: [[2, 'package.json']], body: 'fixes #12', labels: accepted },
    ]
    for (const sent of open) assert.equal(answerTo(sent), '', JSON.stringify(sent))
    const closed: [Sent, RegExp][] = [
      [{ files: large }, /because it changes 301 lines \([^)]*\), which/],
      [{ files: large, body: 'Closes #12', labels: ['bug'] }, /301 lines/],
      [{ files: large, body: 'Closes #12' }, /301 lines/],
      [{ files: large, body: 'Closes #13', labels: accepted }, /301 lines/],
      [{ files: large, body: 'See #12', labels: accepted }, /301 lines/],
      [{ files: large, body: '$(exit 0) `exit 0` "; exit 0' }, /301 lines/],
      [{ files: [[1, 'package-lock.json']] }, /because it changes \.github, package\.json or package-lock\.json, which/],
      [{ files: [[1, '.github/workflows/ci.yml']] }, /because it changes \.github/],
      [{ files: [[0, 'docs/ci.yml', '.github/workflows/ci.yml']] }, /because it changes \.github/],
      [{ files: [...large, [1, 'package.json']] }, /302 lines \([^)]*\) and it changes \.github/],
    ]
    for (const [sent, why] of closed) assert.match(answerTo(sent), why, JSON.stringify(sent))
  } finally {
    rmSync(dir, { recursive: true })
  }
  assert.match(read('CONTRIBUTING.md'), /More than 300 changed lines/)
  assert.doesNotMatch(indented.slice(indented.indexOf('--comment')), /<|>/, 'GitHub takes it for a tag and leaves it out')
})

test('close-prs.yml: it has the rights of this repository, so it runs nothing that a pull request brings', () => {
  const yml = read('.github/workflows/close-prs.yml')
  assert.doesNotMatch(yml, /uses:/)
  assert.match(yml, /\npermissions:\n {2}pull-requests: write\n {2}issues: read\n\n/)
  const [before, script] = yml.split('        run: |\n')
  assert.doesNotMatch(script, /\$\{\{/, 'what a person wrote gets to the script as a variable, never as a part of it')
  assert.ok(script.includes(`--jq '.[] | [.changes, .filename, (.previous_filename // "")] | @tsv'`), 'a file moved out of .github counts too')
  assert.ok(script.includes(`--jq 'select(.state == "open") | .labels[].name'`), 'an issue that is closed counts no more')
  assert.match(before, /BODY: \$\{\{ github\.event\.pull_request\.body \}\}/)
})

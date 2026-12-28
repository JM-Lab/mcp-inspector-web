/*
 * The checks a release passes: what npm runs before it publishes, and the workflows that run on GitHub.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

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

test('the tools that judge the code have one exact version, and none is fetched as it runs', () => {
  for (const tool of ['eslint', '@eslint/js', 'typescript-eslint', 'globals', 'prettier', 'typescript'])
    assert.match(devDependencies[tool], /^\d+\.\d+\.\d+$/, tool)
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
    assert.doesNotMatch(workflow, /node-version: |matrix/, name)
  }
  assert.match(read('.nvmrc'), /^\d+\n$/)
  const [least] = JSON.parse(read('package.json')).engines.node.match(/\d+/)
  assert.ok(Number(read('.nvmrc')) >= Number(least))
})

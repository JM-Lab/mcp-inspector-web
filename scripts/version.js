/*
 * Runs on `npm version` (the "version" script): writes the new package.json version into CLIENT_INFO in src/conn.js,
 * so the version a server sees in initialize is the published one. A test checks the two agree.
 */
import { readFileSync, writeFileSync } from 'node:fs'

const root = new URL('..', import.meta.url)
const { version } = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'))
const connFile = new URL('src/conn.js', root)
const source = readFileSync(connFile, 'utf8')
const updated = source.replace(/(CLIENT_INFO = \{ name: 'mcp-inspector-web', version: ')[^']*(' \})/, '$1' + version + '$2')
if (updated === source && !source.includes("version: '" + version + "'")) throw new Error('CLIENT_INFO not found in src/conn.js')
writeFileSync(connFile, updated)

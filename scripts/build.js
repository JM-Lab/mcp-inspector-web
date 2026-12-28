/*
 * Builds the script tag bundle and the stylesheet into dist/, and copies them next to the demo page.
 *   dist/mcp-inspector.js              IIFE, mounts on #mcpi with window.MCP_INSPECTOR (src/auto.js)
 *   dist/mcp-inspector.css             src/style.css, minified
 *   dist/mcp-add-to-ai.js              IIFE, the add-to-AI-client component alone: <mcp-add-to-ai> (src/add-to-ai-auto.js)
 *   dist/THIRD-PARTY-LICENSES.txt      the license of every package bundled into mcp-inspector.js
 *   dist/mcp-app-frame.html            the frame page that opens tools' screens (MCP Apps), for options.appFrame (src/app-screen.js)
 * The bundle carries the MCP SDK and what it depends on, so their license texts ship next to it.
 * Each file starts with this project's copyright and MIT notice.
 */
import { build } from 'esbuild'
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FRAME_PAGE } from '../src/app-screen.js'
import { WITH_SDK } from './bundle-options.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
/* dist/ starts empty, so a file from an older build (a renamed bundle) never ships. */
rmSync(join(root, 'dist'), { recursive: true, force: true })
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
/*
 * MIT asks that the copyright and license notice go with every copy. A bundle is often copied on its own (from a CDN),
 * so each one starts with that notice; the bundled packages' own notices are in THIRD-PARTY-LICENSES.txt next to it.
 */
const notice = `/*! ${pkg.name} ${pkg.version} | MIT License | Copyright (c) 2026 Jemin Huh | https://github.com/JM-Lab/mcp-inspector-web | bundled packages: THIRD-PARTY-LICENSES.txt */`
const common = { bundle: true, minify: true, legalComments: 'none', logLevel: 'info', banner: { js: notice, css: notice } }
const inspectorBuild = await build({
  ...common,
  ...WITH_SDK,
  entryPoints: [join(root, 'src/auto.js')],
  outfile: join(root, 'dist/mcp-inspector.js'),
  format: 'iife',
  platform: 'browser',
  target: ['es2020', 'safari16'],
  metafile: true,
})
await build({ ...common, entryPoints: [join(root, 'src/style.css')], outfile: join(root, 'dist/mcp-inspector.css') })
await build({
  ...common,
  entryPoints: [join(root, 'src/add-to-ai-auto.js')],
  outfile: join(root, 'dist/mcp-add-to-ai.js'),
  format: 'iife',
  platform: 'browser',
  target: ['es2020', 'safari16'],
})

const bundledPackageDirs = new Set()
for (const inputFile of Object.keys(inspectorBuild.metafile.inputs)) {
  const at = inputFile.lastIndexOf('node_modules/')
  if (at < 0) continue
  const pathParts = inputFile.slice(at + 'node_modules/'.length).split('/')
  bundledPackageDirs.add(inputFile.slice(0, at) + 'node_modules/' + pathParts.slice(0, pathParts[0].startsWith('@') ? 2 : 1).join('/'))
}
const licenses = [...bundledPackageDirs]
  .map((dir) => {
    const packageDir = join(root, dir)
    const bundledPkg = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'))
    const licenseFile = readdirSync(packageDir).find((fileName) => /^(licen[sc]e|copying)(\.|$)/i.test(fileName))
    if (!licenseFile) throw new Error('No license file in ' + dir)
    return {
      name: bundledPkg.name,
      text: bundledPkg.name + ' ' + bundledPkg.version + ' (' + bundledPkg.license + ')\n\n' + readFileSync(join(packageDir, licenseFile), 'utf8').trim(),
    }
  })
  .sort((left, right) => (left.name < right.name ? -1 : 1))
writeFileSync(
  join(root, 'dist/THIRD-PARTY-LICENSES.txt'),
  'mcp-inspector.js bundles the packages below. Each is shown with its license.\n\n' +
    licenses.map((license) => '-'.repeat(80) + '\n' + license.text).join('\n\n') +
    '\n',
)
console.log('  dist/THIRD-PARTY-LICENSES.txt  ' + licenses.map((license) => license.name).join(', '))

writeFileSync(join(root, 'dist/mcp-app-frame.html'), FRAME_PAGE)
console.log('  dist/mcp-app-frame.html')

mkdirSync(join(root, 'demo'), { recursive: true })
for (const bundleFile of ['mcp-inspector.js', 'mcp-inspector.css', 'mcp-add-to-ai.js', 'mcp-app-frame.html'])
  copyFileSync(join(root, 'dist', bundleFile), join(root, 'demo', bundleFile))

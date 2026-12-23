/*
 * What a bundle with the MCP SDK in it is built with, by scripts/build.js and by the browser tests. The SDK asks URL.canParse about every
 * address of a sign-in, and a browser without it cannot sign in: its calls go to the same function of ours, and the page's URL stays as it is.
 */
import { fileURLToPath } from 'node:url'

export const WITH_SDK = {
  define: { 'URL.canParse': 'canParse' },
  inject: [fileURLToPath(new URL('../src/can-parse.js', import.meta.url))],
}

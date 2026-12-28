/*
 * The inspector's sign-in (src/oauth.js, src/conn.js, src/oauth-revoke.js) on a page with no UI, for a browser test of signing in
 * and out. Bundled and served by test/browser-oauth.test.ts at /oauth-page.html:
 *
 *   signIn(server)   the press: the page leaves for the authorization page
 *   back             after the return: a promise of { state, error }, with the connection left open
 *   again()          connects anew with the tokens kept, as a reload does: { state, error }
 *   signOut()        clearSignIn on the open connection: { answer, kept, rows }, kept being the names still in storage, and rows what Debug
 *                    shows of it, newest first: [level, title]
 */
import { openKept } from '../../src/kept.js'
import { Conn } from '../../src/conn.js'
import { debugView } from '../../src/debug.js'
import { clearSignIn } from '../../src/oauth-revoke.js'
import { oauthStore } from '../../src/oauth.js'

let pressed = false
let conn: Conn | null = null
type Server = ConstructorParameters<typeof Conn>[0]
const auth = oauthStore({ kept: openKept({ prefix: 't' }).kept, page: location, allowRedirect: () => pressed })
const connect = async (server: Server, options?: object) => {
  if (conn) conn.close()
  conn = new Conn(server, { authProvider: (asked: Server) => auth.provider(asked), hasTokens: (asked: Server) => auth.hasTokens(asked) })
  await conn.connect(options).catch(() => {})
  return { state: conn.state, error: conn.error }
}
const kept = () => JSON.parse(sessionStorage.getItem('server')!)

async function signIn(server: Server) {
  sessionStorage.setItem('server', JSON.stringify(server))
  pressed = true
  auth.startSignIn(server)
  await connect(server, { oauth: true })
}
async function signOut() {
  const { trace } = conn!
  const last = trace.events.at(-1)!.seq
  const answer = await clearSignIn(auth, kept(), { conn })
  sessionStorage.removeItem('server')
  const drawn = [...debugView(trace, { lang: 'en' }).el.querySelectorAll<HTMLElement>('.mcpi-dbg-row')].filter((row) => Number(row.dataset.seq) > last)
  const rows = drawn.map((row) => [row.dataset.level, row.querySelector('code')!.textContent])
  return { answer, kept: [...Object.keys(localStorage), ...Object.keys(sessionStorage)], rows }
}

Object.assign(window, { signIn, signOut, again: () => connect(kept()) })

const query = new URLSearchParams(location.search)
if (query.has('code')) {
  history.replaceState(null, '', location.pathname)
  const pending = auth.takePending(Date.now(), query.get('state'))
  const back = pending
    ? connect(kept(), { oauth: true, callback: query }).finally(() => auth.clearVerifier(kept()))
    : Promise.resolve({ state: 'lost', error: '' })
  Object.assign(window, { back })
}

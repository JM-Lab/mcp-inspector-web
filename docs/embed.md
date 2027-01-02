# MCP Inspector Web in your own page

The inspector you open at [jmlabdev.com/miw](https://jmlabdev.com/miw) can be part of a page of yours: your docs, a catalog of servers, the page of one server. It is the same code, with the same rule: the visitor's browser talks to the server directly.

- [With npm](#with-npm): `mount(element, options)`, and what your page can read and ask of it
- [With a script tag or the element](#with-a-script-tag-or-the-element), from a CDN or your own files
- [Options](#options): every option of `mount()` and the element
- [Show what your page needs](#show-what-your-page-needs): your servers, blocks, chips and tools' screens
- [Theme](#theme)
- [featured.json](#featured-json): the "Well known" list

For a part of it alone (the **Add to AI** button, the debugger, the storage module), see [Parts that work alone](components.md). For what a link can carry, see [Link forms](links.md).

<a id="with-npm"></a>

## With npm

```sh
npm install mcp-inspector-web
```

```js
import { mount } from 'mcp-inspector-web'
import 'mcp-inspector-web/style.css'

const inspector = mount(document.getElementById('inspector'), {
  lang: 'en',
  servers: [{ key: 'mine', name: 'My server', url: 'https://example.com/mcp' }],
})

inspector.destroy() // closes its connections and empties the element, for single-page apps
```

Your page can also read what the inspector holds, open a server in it, and send a request of its own:

```js
inspector.servers() // [{ key, name, url, state, open, needAuth, error, asking, icon, tools, prompts, resources, resourceTemplates }]
inspector.open('mine') // by its key or its address; a new address opens as an inspector link does
inspector.open('mine', { tab: 'tools', item: 'search' }) // at a tab and an item of it
inspector.open('mine', { item: 'search', values: { query: 'cors', limit: 5 } }) // the tool's form, filled in
document.getElementById('inspector').addEventListener('mcpi:change', () => {
  const connected = inspector.servers().filter((server) => server.state === 'connected')
})

await inspector.connect('mine') // connects it where it is: the open server and the screen stay
const result = await inspector.request('mine', 'tools/call', { name: 'search', arguments: { query: 'cors' } })
await inspector.request('mine', 'ping', undefined, { onTrace: (trace) => console.log(trace.events) }) // what that request did
inspector.disconnect('mine')
inspector.setLang('ko') // the words change where they stand: connections, answers and what is typed stay
```

`state` is `idle`, `connecting`, `connected` or `failed`, and the lists are copies of what a connected server lists. `needAuth` says that a server waits for a sign-in, which is the visitor's to do on the page. `error` is why connecting failed, in the words the page shows. `asking` is how many questions of the server wait for the visitor's answer, and `open()` with `{ tab, item }` goes to where one was asked: `tab` is `tools`, `prompts`, `resources` or `debug`, and `item` the name of a tool or a prompt, or the address of a resource. With `values`, the form of that tool opens filled with them, such as the arguments a model called it with: numbers, booleans, lists and objects go into the inputs the tool has, and a name it has no input for is dropped. Nothing runs until the visitor presses **Run**, and until then the values are kept nowhere but in the form. A call run with them stays in **History** (`history: false` keeps none). `icon` is the address of the picture on the server's card, for showing the server in a place of your own with the same one. It is empty while the card shows the initials of the name: when no picture loaded, before one has, and with `icons: false`. `mcpi:change` comes when a server is added or removed, another one is opened, a connection changes, a server asks something or is answered, the picture of a card shows, or a server's lists are read again.

`request()` sends one request on the connection the visitor uses and resolves to its result, so it is in the Debug tab with theirs. It is refused for a server that is not connected, with `error.code` `NOT_CONNECTED`, or `NO_SERVER` for one the page does not have. `connect()` connects one first, by the rules of `open()`: an address on a private network waits for a press, and nothing signs in by itself. `{ signal }` ends a request and tells the server, and `{ timeout }` is its limit in milliseconds. `{ onTrace }` is called once when the request ends, however it ends, with what that request alone left in the Debug tab: its JSON-RPC request, the HTTP request that carried it and the answer. It is a copy with secrets hidden, and `debugView(trace)` of `mcp-inspector-web/debug` draws it on your page.

Tokens, client secrets and the header values a visitor marked **Secret** are never handed to your page. They are in none of this, and where a server repeats one of six characters or more, in what it lists, in an answer or in an error, it comes as `[REDACTED]` ([what is hidden](../README.md#what-is-hidden)). So does a key in a server's address. In `servers()`, the names of tools, prompts and their inputs stay as the server gave them, since your page calls and fills them in by those. The address itself is in `url` as it is, key and all, since it says which server it is (and in `key`, for a server the visitor added): leave both out of what your page logs. A header value the visitor unmarked is no secret: it is in the request `onTrace` gives, and in an answer that repeats it. A request of your page goes out as the visitor, with their sign-in, so send only what they came to your page for. With this, your page also sees which servers its visitors open: say so in your privacy notice if you keep any of it.

Type declarations ship with the package (`mcp-inspector-web`, `/add-to-ai`, `/debug`, `/storage` and `/lib`). To sign in with OAuth in a browser that has no `URL.canParse` (Safari 16, Chrome before 120, Firefox before 115), add a polyfill for it to your bundle; the script tag needs none.

<a id="with-a-script-tag-or-the-element"></a>

## With a script tag or the `<mcp-inspector>` element

```html
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/mcp-inspector-web@0/dist/mcp-inspector.css" />
<div id="mcpi"></div>
<script>
  window.MCP_INSPECTOR = { lang: 'en' }
</script>
<script src="https://cdn.jsdelivr.net/npm/mcp-inspector-web@0/dist/mcp-inspector.js" defer></script>
```

Or write the tag where it should appear; the same bundle defines it. Attributes take the simple options (`lang`, `page-url`, `badge-base`, `registry`, `featured` (an address, or `false`), `filters`, `servers` (the address of a JSON file), `layout`, `app-frame`, `storage-prefix`, `sync-url`, `read-url`, `open-first`, `hold-private`, `history`, `share`, `icons`; write `history="false"` to turn one off), and `el.options = { … }` takes any of them, such as a `servers` list. A changed `lang` changes only the words, and any other changed attribute starts it again. It is taken down, its connections closed, when it is removed from the page.

```html
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/mcp-inspector-web@0/dist/mcp-inspector.css" />
<mcp-inspector lang="ko" page-url="https://example.com/inspector"></mcp-inspector>
<script src="https://cdn.jsdelivr.net/npm/mcp-inspector-web@0/dist/mcp-inspector.js" defer></script>
```

From npm, `import { defineInspector } from 'mcp-inspector-web'` and call `defineInspector()` to register it.

With the script tag, what `mount()` returns is `window.MCPInspector`, and on the `<mcp-inspector>` element it is `element.inspector`. `mcpi:change` comes on the element either way.

From npm, the QR card can also be made for any link of your own, without the inspector on the page: `openQrCard({ link, name, url, tools }, { lang, card })` opens its popup, `drawCard` and `drawQrImage` draw the card or the code alone on a canvas, and `qrMatrix(text)` gives the code as rows of booleans. All are exported from `mcp-inspector-web`.

Pin an exact version (`@0.1.6`) in production. To host the files yourself, copy `mcp-inspector.js`, `mcp-inspector.css` and `THIRD-PARTY-LICENSES.txt` from the package's `dist/`, and `mcp-app-frame.html` to open tools' screens ([`appFrame`](#show-what-your-page-needs), served with the header given there). The page still loads AI app icons from jsDelivr, and reads the registry unless you turn it off.

<a id="options"></a>

## Options

| Option | Default | |
| --- | --- | --- |
| `lang` | `'en'` | Built-in text: `'en'` or `'ko'`. |
| `ui` | `{}` | Replace any string from `src/strings.js`, for example `{ ours: 'Our servers' }`. |
| `servers` | `[]` | Pinned servers, under **Featured servers**: a list of `{ key, name, url, desc?, icon?, counts?, examples?, timeouts?, headers? }`, or the address of a JSON file with that list (or `{ servers: [...] }`). `examples` are `{ tool, args, label }` chips that fill in a tool's form (`label` is a string or `{ en, ko }`), `counts` is `{ tools, prompts?, resources? }`. [`timeouts`](#show-what-your-page-needs) is below. For servers that need no sign-in: a pinned server has no sign-in button or token field. |
| `featured` | built-in list | The servers behind **Well known** and **No auth needed**: the address of a `featured.json`, its object, or the array of servers (see below). Without it, the list that comes with this version. `false` turns them off, leaving **Recently updated** and search. |
| `filters` | `known open recent` | The filter chips of the registry panel, in this order: `known` (Well known), `open` (No auth needed), `recent` (Recently updated), or chips of your own, `{ key, label, tag }` showing the servers of the featured list with that tag, or `{ key, label, ids }` showing those registry names. `label` is text or `{ en, ko }`, and `{ key: 'known', label }` renames a built-in one. The first chip is pressed at the start. An array, or names split by spaces in the attribute (`filters="open recent"`); `[]` leaves search only. |
| `registry` | Official MCP Registry | Registry API base (default `https://registry.modelcontextprotocol.io/v0.1/servers`), or `false` to hide the registry panel, which also turns off `?r=` links and `featured`. Only with the default is the panel titled **Official MCP Registry**, with a link to it. |
| `layout` | `servers add mine recent registry` | Which blocks show, in this order: `servers` (featured servers), `add` (the address form), `mine` (servers added by address), `recent` (recently connected, there from the start with `0 / 10`), `registry`. An array, or names split by spaces in the attribute (`layout="servers registry"`). A block left out does not show; the inspector still opens under the card pressed. **Auto-connect** stands by the title of the first list of servers. Set when it mounts. |
| `storagePrefix` | `'mcpi'` | Prefix of the inspector's keys in localStorage and sessionStorage, and of the IndexedDB database that keeps the calls (`<prefix>-history`). The AI app and the shell picked last and the QR card's choices always use `mcpi`. |
| `history` | `true` | Keep the calls you run (tools, prompts, resource reads) and their answers in this browser, listed under the answer. One made with a value marked **Secret** goes when the tab closes. `false` keeps none. |
| `share` | `true` | The ways to pass a server on: the share buttons with their links, badges and QR card, **Add to AI**, and `&to=` and `&add` in a link. `false` shows none of them and asks no site for their pictures. |
| `icons` | `true` | The pictures of servers and of AI apps. `false` shows a server by its initials and an AI app by its name alone, and asks no site for a picture. |
| `clientInfo` | `{ name: 'mcp-inspector-web', version }` | The client's name and version, sent to the server. |
| `oauth.clientName` | `'MCP Inspector Web'` | `client_name` for dynamic client registration. |
| `oauth.clientMetadataUrl` | `null` | A [client ID metadata document](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization) offered as `client_id`. Either a URL, or a map of page origin to URL, since its `redirect_uris` must match the page. |
| `syncUrl` | `true` | Put the server you open in the address bar (`?s=`, `?r=` or `?u=`, with `&oauth` or `&h=`), so the address is a link to it. One that `openFirst` opened is not put there, nor one that waits for **Connect** while **Auto-connect** is off. The query keys of [Link forms](links.md) and of an OAuth return (`code`, `state`, `error`, `error_description`, `error_uri`, `iss`, `session_state`) are the inspector's, so do not use them for your page, even with `false`. Others are left alone. |
| `readUrl` | `true` | Open what a link in the page's address names: the server, its tool and values, `&to=` and `&add`. `false` reads no link, so nobody can send your visitors a link that opens a server of their choice on your page. No link is written in the address either, and **Share** is left out unless `pageUrl` names a page that opens its links. A sign-in is still finished, but it comes back to your page's address without the query your page had there (`?product=5` is gone). Only the query keys of an OAuth return are the inspector's then, and the rest are free for your page. |
| `pageUrl` | this page | The address that share links start with, when the page is reached under another address. |
| `badgeBase` | the package's `badges/` | A folder with badges of your own, shown and copied in place of the package's. It needs the same files: `try.svg`, `connect.svg` and `to/<client id>.svg`, each with a small one beside it (`try-small.svg`). |
| `addToAiUi` | `{}` | Replace any string of the **Add to AI** popup (see `src/add-to-ai-strings.js`). |
| `debugUi` | `{}` | Replace any string of the debugger (see `src/debug-strings.js`). |
| `debugHelp` | the [CORS guide](cors.md) | Where the debugger's **How to fix it on the server** links go, a section id added (`#blocked`, `#headers`, `#sign-in`, `#session-id`, `#https`, `#local`). `false` shows none. |
| `card` | `{}` | What your site puts on the QR card: `{ site, logo, accent, mark }`. `site` and `logo` (an image on the same origin, or one that allows CORS) go at the top, `accent` colors it (one too light to scan on white gives way to the green), and `mark` is the word on the dokkaebi bangmangi in the middle of the QR code (default `MIW`; `''` leaves the QR plain). |
| `cardUi` | `{}` | Replace any string of the QR card (see `CARD_STRINGS` in `src/qr-card.js`), for example its headline: `{ hero: 'Ask our docs anything' }` (`heroTo` on a connect link's card). `{name}` is filled in, and `{client}` on a connect link's card. |
| `holdPrivate` | auto | A link to an address on this computer or a private network (`?u=http://localhost:3000/mcp`) that is not one of your saved servers waits for a press before connecting. On by default on a public page, off on a page that is itself on this computer or a private network; `true` or `false` sets it. |
| `openFirst` | `true` | Keep one server open, which connects to it unless the visitor turned **Auto-connect** off. On a visit with no link, that is the server the visitor had open last, with its tab and tool. On a first visit, it is the first of your `servers`. With a `featured` list of your own, or no `servers`, it is the first server of the first chip (when it lists the featured servers), or else the first in your lists. After you remove the open one, it is the first one left, and nothing when that was the last. `false` leaves nothing open until a card is pressed. |
| `appFrame` | `null` | Opens tools' screens ([MCP Apps](https://github.com/modelcontextprotocol/ext-apps)) under their answers: the address of `mcp-app-frame.html`, a page in the package's `dist/` that you serve from your own site (not from a CDN, which serves it as text). Left out, a tool with a screen says it has one, and the server is not told the page opens screens. Serve it with the header in [Show what your page needs](#show-what-your-page-needs). The element takes it as the `app-frame` attribute, and `false` turns it off. |
| `root` | `'mcpi'` | Script tag entry only: the id of the element to mount on. |

A page opened with `?u=example.com/mcp` adds and opens that server, unless `readUrl` is `false`. See [Link forms](links.md) for every link form.

<a id="show-what-your-page-needs"></a>

## Show what your page needs

**Only your servers.** `layout` picks the blocks and their order. With `servers` alone, the page has your cards and the inspector, with no address form and no registry:

```js
mount(element, {
  servers: [{ key: 'docs', name: 'Our docs', url: 'https://example.com/mcp' }],
  layout: ['servers'],
})
```

**A server that takes a key from your page.** `headers` on a server of `servers` are sent with every request to it, for a visitor your page already knows. The values go to that server alone. They are not kept in the browser's storage, not put in a link, and not in what `servers()` gives. A setup the visitor makes with **Add to AI** can include them, as it does a token they typed.

```js
mount(element, {
  servers: [{ key: 'docs', name: 'Our docs', url: 'https://example.com/mcp', headers: { 'X-Api-Key': keyOfThisVisitor } }],
})
```

**A page that passes nothing on.** With `share: false` and `icons: false`, the inspector asks only the MCP servers, their authorization servers and the registry (`registry: false` leaves that out too):

```js
mount(element, { share: false, icons: false })
```

**A strict Content-Security-Policy, and a shadow tree.** The inspector needs neither `'unsafe-inline'` nor `'unsafe-eval'`. With `default-src 'self'; style-src 'self'`, list the servers, their authorization servers and the registry in `connect-src`, and give `img-src` `data: blob:` for the QR card. Icons and badges come from other sites, so list those too, or turn them off as above. The Debug tab, **Add to AI** and the QR card bring their styles as stylesheets the page adopts. A browser without those (Safari before 16.4) gets a `<style>` element, which such a policy stops. In a shadow tree, put the `<link>` to `mcp-inspector.css` inside the tree: those styles follow the inspector there. The MCP SDK checks messages with zod, which tries `new Function` once to see whether it may compile its checks. The inspector tells it not to (`jitless`), so nothing is reported. A page that uses zod itself and wants compiled checks calls `z.config({ jitless: false })` before the inspector loads.

**Servers kept in a file.** Give `servers` the address of a JSON file, and change the list without touching the page. A `key` names the server in its link (`?s=docs`):

```json
[
  { "key": "docs", "name": "Our docs", "url": "https://example.com/mcp" },
  { "key": "status", "name": "Status", "url": "https://status.example.com/mcp" }
]
```

```html
<mcp-inspector servers="/servers.json" layout="servers add recent"></mcp-inspector>
```

**A server of yours that takes its time.** `timeouts` gives it other limits, here three minutes for an answer:

```js
mount(element, {
  servers: [{ key: 'reports', name: 'Reports', url: 'https://reports.example.com/mcp', timeouts: { request: 180000 } }],
})
```

`connect` is for the handshake (60000 milliseconds unless set), `request` for a request with no answer or progress (60000), and `total` for a whole request (`0`, no limit). People can change them for themselves under [Time limits](../README.md#connection-details), where **Back to defaults** goes back to yours.

**Chips of your own.** `filters` picks the chips over the registry list. One with a `tag` shows the servers of your `featured` list with that tag:

```js
mount(element, {
  featured: '/featured.json',
  filters: [{ key: 'docs', label: 'Docs', tag: 'docs' }, 'open', 'recent'],
})
```

**Tools with a screen.** Copy `mcp-app-frame.html` from the package's `dist/` to your site, and give its address:

```js
mount(element, { appFrame: '/mcp-app-frame.html' })
```

The frame page runs only in a frame with no origin of its own (`sandbox` without `allow-same-origin`), which is how the inspector opens it. As a second layer, serve it with this header. Then the page has no origin even in a frame another site makes, and only your own pages can put it in a frame (`npx mcp-inspector-web` sends it):

```text
Content-Security-Policy: sandbox allow-scripts allow-forms; frame-ancestors 'self'
```

On Cloudflare Pages, a `_headers` file does it, and Netlify reads the same file. The `*` also covers `/mcp-app-frame`, where Cloudflare Pages serves the page once it drops `.html`:

```text
/mcp-app-frame*
  Content-Security-Policy: sandbox allow-scripts allow-forms; frame-ancestors 'self'
```

On any host, `curl -sIL https://example.com/mcp-app-frame.html` should show the header in its last answer. If the page with the inspector has a `Content-Security-Policy` of its own, its `frame-src` has to let the frame page in (`'self'` does). Your copy of the frame page does not change when you update the package: copy it again each time. With a copy older than the inspector, no screen opens, and the box under the answer says so.

<a id="theme"></a>

## Theme

Styles are scoped under `.mcpi`. Colors and fonts are custom properties (`--mcpi-ink`, `--mcpi-mute`, `--mcpi-rule`, `--mcpi-card`, `--mcpi-accent` and so on, see the top of `src/style.css`). Light and dark defaults are built in, and a host page that already defines `--ink`, `--rule`, `--accent` and the like is followed automatically. To set them yourself, set them on `:root .mcpi`, since the inspector does not take `--mcpi-*` from `:root` alone.

Light or dark goes by the page the inspector is on: on a dark page it is dark, whatever the visitor's computer is set to, and it follows a theme switch that changes a class or an attribute on an element around it. To choose yourself, put `data-mcpi-theme="light"` or `data-mcpi-theme="dark"` on the element you mount it in, or on the `<mcp-inspector>` tag. Take it off, and the page decides again.

<a id="featured-json"></a>

## featured.json: the "Well known" list

The registry has no popularity order, so **Well known** and **No auth needed** come from a prepared list. One comes with each version, so these work with no setup. To keep your own, give `featured` a file like this:

```json
{
  "asOf": "2026-12-13",
  "servers": [
    { "id": "com.microsoft/microsoft-learn-mcp", "name": "Microsoft Learn", "url": "https://learn.microsoft.com/api/mcp", "open": true, "tags": ["docs"] },
    { "name": "My team's server", "url": "https://mcp.example.com/mcp" }
  ]
}
```

`url` is the only field needed. `id` is the server's registry name; leave it out for a server that is not in the registry. `open: true` lists it under **No auth needed**, and `tags` are what your own chips pick by. `asOf` is for you: it is not shown.

To make one from registry names, as the built-in list is made, edit the `FEATURED` list in `scripts/featured.js` in a clone and run:

```sh
node scripts/featured.js --out featured.json --origin https://your.site
```

It looks up each name in the registry and asks each server as a browser on your origin would, with no auth, to see which ones open.

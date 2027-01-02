# Changelog

From 0.1.1 on, the format follows [Keep a Changelog](https://keepachangelog.com). Versions follow [semver](https://semver.org). While the version starts with 0, a minor release may change options or exports.

## 0.1.7 (2027-01-02)

### Added

- `inspector.setLang('ko')` changes the language of an inspector in use, and so does `setLang()` of the debugger's view and notice.
- The share popup says which page a link opens at: the page you share it from.

### Changed

- Picking another language changes the words and nothing else: connections, answers, the Debug log and what you typed stay. A changed `lang` of `<mcp-inspector>` no longer starts it again.
- The live demo is at [jmlabdev.com/miw](https://jmlabdev.com/miw). A link to `aljal.kr/miw` leads to a page with a button that opens the same link there. Servers and history you saved at the old address do not move with it: add your servers again.
- On a wide page, **Connect to a server** is as wide as the lists under it, so a long address or token has room. An **i** says when the client settings are needed, and the words of each **i** are now beside it.
- The README is shorter: what is for a page of your own is in [docs/embed.md](docs/embed.md), [docs/components.md](docs/components.md) and [docs/links.md](docs/links.md).

### Fixed

- In Chrome 159 the tab no longer crashes now and then as a page with rows of server cards opens, most often on the way back from a sign-in. The cards look as they did.

## 0.1.6 (2026-12-30)

### Security

- **History** and Debug also hide a credential in an answer that is JSON written as text (`{"password": "…"}`), as many tools send it, and a password in an address (`postgres://user:…@host`). The answer itself is shown as it came. Calls kept by an earlier version stay as they were: **Clear history** takes them out.
- A header value or client secret of six characters or more that a server repeats is hidden from the page that hosts the inspector in more places: in what `servers()` lists (a tool's description, say), as a number or the name of a field, and as the password of a `Basic` header said by itself. So is a key in a server's address (`?api_key=…`). `url` of `servers()` still has the address as it is, and tools, prompts and their inputs keep their names, since they are called and filled in by those.
- In a server's address, `?pat=`, `?passphrase=` and names in camelCase (`?githubPat=`) are hidden, and so is a value that looks like a token under a name of one letter (`?k=`).
- A tool's screen that left for another site the moment it started could get one request there before it was closed. The browser stops that request too now.
- A sign-in that never came back no longer leaves its PKCE verifier and state in `localStorage`: they go the next time the page opens, once the 30 minutes it is waited for are over.

### Added

- `readUrl: false` (`read-url="false"`) reads no link from the page's address and writes none there, for a page that has its own servers. A sign-in that comes back is still finished.

### Changed

- The **Secret** check beside a header value decides whether it is hidden, in every open tab at once: one you unmark is shown in Debug, and the page that hosts the inspector gets it too. Before, it was hidden all the same. **A header value you unmarked in an earlier version is shown from now on: check Secret again to hide it.** The README says [what is hidden](README.md#what-is-hidden).
- A hidden value is `[REDACTED]` in place of `•••` in Debug, in **History**, in a log you copy, and in what a page that hosts the inspector is handed. **A page that looks for `•••` in an answer has to look for `[REDACTED]` now.** The dots stay where an eye button shows the value.
- A tool link leaves out every value marked **Secret**, which is on from the start, and says which. Uncheck **Secret** beside a value to put it in the link. One that looks like a credential stays out either way, as before.
- Pull requests are welcome, also those written with AI. [CONTRIBUTING.md](CONTRIBUTING.md) says what to send right away, and what to ask about first.

### Fixed

- The page no longer stands still longer with each answer that holds many secrets, such as a list of a thousand users with a token each.
- An answer nested thousands of levels deep is shown, where the call failed with "Maximum call stack size exceeded". In Debug, in **History** and for the page that hosts the inspector it is `[REDACTED]`.
- Under **Sign-in**, a press on the lower edge of the eye of the access token shows that token, not the refresh token under it.
- An author or a keyword in a server's address (`?author=`, `?keyword=`) is not hidden as a secret any more.
- The values a tool link brings are still in the form after a reload.
- **Add to AI**: with several headers, the Codex command sets the token wherever `Authorization` stands among them. Before, it did so only when `Authorization` was the first. An app that takes one header gets that one too, and a `Basic` value is no longer set up in Codex as a Bearer token.
- The initials in place of a logo read on every color, on a server's card and in **Add to AI**: white on yellow or green was faint.
- **History** hides a password of under six characters only where it stands by itself: `cat`, not the start of `category`.
- Removing a server's card also removes the words you changed on its QR card, and the values of a tool link or of a call that still waited for it to connect or sign in. A call that was running is not kept in **History**.
- Debug no longer calls a good answer wrong when a header value such as `application/json` is marked **Secret**, or shows the first question to an earlier server as an error after a sign-in.
- A curl command copied from a token request names each place to fill as it stands in the command (`<hidden>`, not `%3Chidden%3E`).

## 0.1.5 (2026-12-28)

### Security

- A tool's screen can no longer move its own frame to another page or send a form to another site. In 0.1.3 and 0.1.4 such a page could still call the server's tools and send their answers anywhere. **A site that serves its own copy of `mcp-app-frame.html` has to copy it again from this version's `dist/`**, or no screen opens. That includes a page that loads the bundle from a CDN at `@0`.
- A tool's screen can no longer open a page without your press on **Open**, take what you type elsewhere, or call a tool its server does not list.
- An OAuth client made beforehand (its client ID and secret) is sent only to the authorization server it was first used with. From 0.1.2 it went to whichever one the MCP server named. The secret of a client registered for you no longer stays in `localStorage`: it goes with the tab.
- A link no longer opens an AI app's install link by itself for a server the site does not list, and an address on a private network is asked for nothing until you press **Connect**.
- The page leaves to sign in only for an `https` address, or an `http` one on this computer or the MCP server's own host. An address that passes for another site's (`https://github.com@other.example`) is not shown as a link.
- Debug, its copies and **History** hide more secrets: tokens under other names, and keys in the path or query of a server's address.
- An SVG picture that draws itself over and over, or a very long run of slashes, digits or spaces, no longer freezes the page.

### Added

- Every header value, and every value you write for a tool, a prompt or a resource, has a **Secret** check, on by default. Marked, the value and the calls made with it go when the tab closes. Unmarked, they stay until you remove the server. Tabs open at the same time keep in step. [What is kept, and for how long](docs/storage.md) says it all, and the module that does it, `mcp-inspector-web/storage`, works on its own too.
- A page that hosts the inspector can read and drive it: `mount()` returns `servers()`, `open()`, `connect()`, `disconnect()` and `request()`, and the element gets `mcpi:change`. No header value, token or client secret is in what it reads.
- `share: false` leaves out everything that passes a server on, and `icons: false` shows initials in place of pictures from other sites.
- The inspector works under a strict Content-Security-Policy (`style-src 'self'`, no `'unsafe-eval'`) and inside a shadow tree.
- The line about the open server opens to the details of its connection, with **Disconnect** and **Time limits** for that server.
- The server, tab and tool you had open are open again at your next visit. **Auto-connect** is a setting, on by default. Turned off, nothing connects as the page opens, and a card shows its server first, with **Connect** to connect it. An inspector link connects either way.
- Sign-in is one row that shows what this tab holds, with **Sign out**. A sign-in can also start where a request needs one: when a tool asks for it, for a missing permission, or when a token has expired.
- An error is shown as a panel with its code, the server's own message, and what to do. Characters nobody sees in a server's words are pointed out and can be shown.
- A link with `&to=ai&add` opens **Add to AI** without connecting first. It is also offered when a server does not allow the page (CORS), since an AI app may still work.

### Changed

- The package asks for `@modelcontextprotocol/client` 2.6.0 or later, and `zod` (4.2 or later) is now a dependency of its own. The bundle is 239 KB gzipped, was 186 KB.
- `npx mcp-inspector-web` opens a whole page with a language picker. `--version` prints the version, and an unknown option is an error.
- **Recently viewed** is now **Recently connected**: a server joins it once it connects. One that fails takes none of the ten places. On a phone the cards are one row to swipe, and the registry shows how many servers a chip or a search finds.
- The inspector follows the page's light or dark ground, not the computer's setting. `data-mcpi-theme` chooses one. Notes in **Add to AI** take `--mcpi-warn`, not `--mcpi-accent2`.
- For a client of your own, `Conn` has `disconnect()`, `sessionId`, `stream` and `failure`. A request refused for its scope rejects with `InsufficientScopeError`, and does not sign in again by itself.

### Fixed

- The inspector connects while the page still hides it (a closed dialog, another tab of the site). It stopped with an error before.
- In a narrow column the inspector is arranged as on a phone, and on a phone **Run** works at the first press.
- Signing in with OAuth works in Safari 16, Chrome before 120 and Firefox before 115, and the Back button in Safari keeps the sign-in.
- A sign-in no longer fails because another tab has the same server open, two started at once, or the page is at another address of the site.
- A link by registry name opens the same address as the card it was made from, when the registry gives several (Hugging Face asked for a sign-in it does not need).
- More servers connect: one that answers the first request with an error is asked again with `initialize`, and one broken tool, prompt or resource no longer stops the rest.
- Your time to answer a server's question no longer counts toward the time limit, connecting to a server that never answers ends, and an answer stays when the server's lists change.
- A tool's screen keeps running when another server is opened, and its box says why when it cannot open.
- **Add to AI** keeps the words around a key in a header, such as `Bearer {key}`.

## 0.1.4 (2026-12-16)

### Security

- The frame page that opens tools' screens (`dist/mcp-app-frame.html`) does nothing unless it runs with no origin, as it does when the inspector opens it (`sandbox="allow-scripts allow-forms"`). In 0.1.3 any other site could put it in a frame of its own without a sandbox and send it a page, which then ran with the origin of the site that serves the frame page: after one click it could read and change that site's storage. A site that serves its own copy should copy it again from this version, and can also send the header the README gives (`Content-Security-Policy: sandbox allow-scripts allow-forms; frame-ancestors 'self'`) as a second layer.
- `npx mcp-inspector-web` sends that header with the frame page.
- A PowerShell setup from **Add to AI** ends no quote on a curly quote. PowerShell reads `“ ” „` and `‘ ’ ‚ ‛` as quotes, and from 0.1.2 an address from a registry entry went into the setup as it was, so an entry could close the address and run a script of its own once pasted. Every character outside printable ASCII in an address is now written as its percent codes, a word with a curly quote goes in single quotes, and the registry panel's **Add to AI** and **Share** take the address as the inspector cleans it.
- Text from a server can no longer stop the page with patterns that take seconds on it: a `Location` header or an address of many `?` (hiding secrets in Debug), a long run of dots after an address (making links), and many `{` in a resource template, `${` in a registry header, `(` in a name or `a.` in a tool link's value.
- `Conn.log` keeps the latest 500 messages, as Debug does, so a server that sends without end does not fill the page's memory.

### Fixed

- A YAML setup (Goose, Continue) quotes a server name that YAML would read as something else or refuse: one that starts with `@`, `-` or `.`, or a number such as `-1`.

## 0.1.3 (2026-12-16)

### Added

- `layout`: which blocks show, in which order, set when it mounts: `servers` (featured servers), `add` (the address form), `mine` (servers added by address), `recent` (recently viewed) and `registry`. A block left out does not show, and the inspector still opens under the card pressed. The element takes it as the `layout` attribute, names split by spaces. `LAYOUT` and `layoutOf` are exported.
- `servers` also takes the address of a JSON file with the list (an array, or `{ servers: [...] }`), and so does the element's `servers` attribute. A link (`?s=`, `?u=`, `?r=`) opens once the file has been read, and a server viewed earlier that the file lists shows as a featured one. An entry with no http(s) address is left out, and a file that does not load leaves the featured servers out. `pinnedServers` is exported.
- A featured list comes with the package, so **Well known** and **No auth needed** show with no setup: 36 servers. **Well known** starts with the best known: Microsoft Learn and Hugging Face, which open with no auth, then GitHub, Notion, Linear, Figma and more that a browser page can sign in to. **No auth needed** adds Context7, Exa, Svelte and Wolfram. `featured` still replaces it (an address, its object, or the array of servers), and `false` turns it off.
- `filters` (`filters` attribute): which chips the registry panel shows, in which order, and chips of your own that pick servers of the featured list by tag or by registry name. A server in your own list needs only `url`; one not in the registry is shown by its host.
- Tools with a screen ([MCP Apps](https://github.com/modelcontextprotocol/ext-apps), `io.modelcontextprotocol/ui`): with `appFrame` (the `app-frame` attribute) set to the address of `dist/mcp-app-frame.html` on your site, a tool's screen opens under its answer. The demo and `npx mcp-inspector-web` open screens.
  - It runs with no origin of its own and the policy its server lists, and gets the input and the answer.
  - It can call the server's tools (not those for the model only), read resources, open http(s) links in a new tab, write to the log, and send a message, shown as **The screen said**.
  - It is told the width of its box and grows to the height it asks for. **Open again** and close are on its bar.
  - Without `appFrame`, a tool with a screen says it has one, and `initialize` does not declare the extension. Fullscreen and picture in picture are not offered yet.
- Sampling, answered by hand: a server's request for a model reply (`sampling/createMessage`) opens a box above the tabs, like a question it asks, with its messages (a part that is not text is named, not shown), its system prompt folded, and the limits and model preferences it sent. The reply written there goes back with the model name given (`mcp-inspector-web` unless changed), and **Decline** sends the error the specification gives for a refusal. The box goes when the server takes the request back. Cmd+Enter or Ctrl+Enter sends. `initialize` declares `sampling`, and `Conn` has `onSample`.
- Debug: a **Screen** filter, shown once a screen has said something, with every message between the page and the screen, a call the inspector refused, and an error or a blocked address inside the screen. The log and **Errors** have them too.

### Changed

- The address form has its own title, **Connect to a server**, in a box of its own under the featured servers, and its button says **Connect** (in Korean too, where it said Add). The cards added by it are under **Added by you**, a title shown once there is one.
- `featured` left out now means the built-in list, not none. Give `featured: false` for the earlier panel with **Recently updated** and search only. A page that pins `servers` still opens its first one; a page with neither opens the first of the built-in list. The demo and `npx mcp-inspector-web` use the built-in list, and `demo/featured.json` is gone.
- Going to another tab or another tool and back keeps what you had: the tool, prompt or resource open in each tab, what was typed, a call still running, the last answer, and a tool's screen as it was. Before, the tab opened its first item, empty. A reload still starts empty, with the calls under **History**.
- In Korean, the buttons, the connection status and the Debug tab are in Korean too: **실행**, **다시 연결**, **연결됨**, **디버그** and the rest. Names from the MCP specification stay in English, as do OAuth and format names: **Tools**, **Prompts**, **Resources**, **Elicitation**, **Sampling**, **Ping**, a log level, JSON. English keeps its words. Each is a string of its own (`tabTools`, `btnRun`, `statusConnected` and more), so `ui` can change it.
- `scripts/featured.js` asks each server as a browser would: the CORS preflight, then `initialize`, then `tools/list`. A server that answers `initialize` but refuses the preflight, or asks for a key only for its tools, is no longer listed under **No auth needed**. With `--out` ending in `.js` it writes the built-in list (`npm run featured`).

### Fixed

- A text with line breaks keeps them. A default, an example, a call put back from History, a tool link or a paste with more than one line turns its field into one with room for lines. Before, the breaks were dropped, so a tool that takes code or a score got it as one line.
- Cards of servers on the same host show the path under the name, so they can be told apart. A secret in the address stays hidden.
- What follows `#` in a server's address is left off: it is never sent, and it made a second card for the same server. `serverUrl` and `hostLines` are exported.

## 0.1.2 (2026-12-04)

### Added

- Answers show an audio part in a player (or say when the browser cannot play its type), a resource link with its name, description and address, opening in a new tab only for an `http(s)` one, and structured content under the text parts, folded when over 20 lines. The same goes for an answer pressed in History.
- Elicitation in URL mode: a server's request to open an address shows its message and the whole address, and only an `https` one opens, in a new tab, when **Open** is pressed. A name before `@` is said not to be the site. The box closes when the server says it is done, and the keyboard goes back to **Run**. `Conn` declares the mode and has `onElicitComplete`.
- A warning on a form field a server asks for that is named like a password or token.
- Debug: each request, opened, copies as a `curl` command. What is hidden becomes a place to fill (`<token>`, `<session-id>`), never its value, and message content is included only with **Include message content**.
- A tool link: **Share** beside a tool's **Run** makes a link that opens that tool with the values typed, filled in once the server connects and never run by itself. The popup lists the values first, and leaves out any that look like a secret: by name, inside JSON or an address, or a token this connection uses. It refuses a link over 500 characters. `&tool=` and `&a.<input>=` can be written by hand.
- Cmd+Enter or Ctrl+Enter in a field runs the tool or gets the prompt.
- Debug says when the browser may be hiding `Mcp-Session-Id`: a server with sessions has to list it in `Access-Control-Expose-Headers`.
- A [CORS guide](docs/cors.md), linked from the failures Debug can name. `debugHelp` points the links elsewhere or turns them off.
- `shareOff` for the Add to AI component, which turns its Share buttons off and says why.
- A shell picker over each command in Add to AI: **bash, zsh** on any computer, or **PowerShell**, where the Codex token is set with `$env:` and a token with a quote or a `$` is quoted the way PowerShell reads it. The pick is kept for the next popup, and the `shell` option sets the first one.
- What the MCP Registry says about a server besides its address. Its card marks a website, a repository, and a key it needs or takes. Opened, it links its website and repository, shows its description under **About**, and under the token field what the registry says about that header, all folded like the instructions. A repository on GitHub or GitLab has that site's mark, and a server kept in a folder of a larger repository links to that folder. A website on a code host is shown as the repository. The registry cards and `featured.json` carry `repo`, and `serverLinks`, `repositoryOf` and `repositoryIcon` are exported.
- Several header tokens for one server: rows added and removed in the add form and in the opened server, a row for each header the registry names, and `&h=` once for each header in a link. A header named by a link or the registry with no value yet is asked for. Add to AI puts every header in, and says when an app takes only one. The registry cards and `featured.json` carry `needs`, every header the registry names with what it says of each, and `headerNamesOf` and `needOf` are exported.
- A notice for whoever arrives by a link: connecting, then connection confirmed with what there is to try (and the AI app it goes on to), or that it was shared for OAuth or header tokens, with what to put in.
- A server on your computer or a private network, from a page on the internet: typing its address says the browser will ask for local network access, and when it does not answer, the notice says the browser may have blocked it and how to allow it, with a [guide](docs/cors.md#local). `isLoopbackAddress` is exported.
- An OAuth client made beforehand, for an authorization server that does not register clients by itself. Its client ID and scope go under **Client settings**, and links carry them (`&cid=`, `&scope=`). Its client secret is typed in by each person and kept for the tab only; a link says only that one is needed (`&secret`). The redirect address to register is shown with a copy button. The scope given is the one asked for. Debug shows the registration step as a client given here. `oauthClientOf` is exported.

### Changed

- Sharing a server turns on once it connects here, or asks for sign-in: **Inspector link** on its card and the Share buttons in Add to AI are off until then.
- A link now uses the query keys `cid`, `scope`, `secret`, `tool` and `a.<input>`. A host page that had its own key of one of these names sees the inspector read it and take it off the address.
- A server waiting for sign-in has `data-state="auth"` on its card, as its status already had, where it had `failed`.
- A header whose name or value a request cannot carry is marked in its row and left out, where connecting used to fail as if the network had.
- A server on `localhost` is not shared, since its link would open on the computer of whoever gets it: its Share buttons stay off and say why. **Add to AI** still works. A server on a private network is shared, and the popup says the link opens only for people on that network.

### Fixed

- A server waiting for sign-in is no longer shown as failed.
- The AI app a link hands on to (`&to=`) is still there after a reload while the server waits for a token or a sign-in.
- **Run** pressed while **Reconnect** is still connecting waits for that connection and is answered, where it used to fail as if CORS had refused it. **Ping** waits the same way. Reconnect keeps what is typed in the open tool.
- An address typed with its port and no scheme (`localhost:3000/mcp`) is added, as `http` on this computer or a private network and `https` elsewhere. It used to do nothing.
- The notice of a link that waits for **Connect** goes when the server is connected by another button, or removed.
- An address with a `$` in it is written as it is in the words that name it.
- The pickers and the address field are named in Korean for a screen reader.
- `session_state`, which some authorization servers add on the way back, is taken off the address with the rest.
- Release notes link to the files they name at the version's tag.
- A popup (Add to AI, Share, the QR card) holds the page still behind it. With nothing of its own left to scroll, the wheel used to move the page.
- The Debug row that **Show in Debug** marks keeps its words and buttons inside its red line. The hint and the link to the fix used to run under it.
- A request stopped by the timeout (60 seconds without an answer or progress) says so in words, in English and Korean, instead of `Request timed out`.

### Security

- A link to a server on your computer or a private network waits for **Connect** every time until it is pressed. It used to wait only the first time the link was opened.
- Sign-in sends a `state` value and takes the code only when the same value comes back, so a code from a sign-in this page did not start is not exchanged.
- A link that waits for **Connect** asks nothing of its address until then, not even the icon on its card. More addresses count as a private network: a name with no dot (`intranet`), `.lan`, `.home.arpa` and `100.64.0.0/10`.
- The setups Add to AI writes take an address from a link safely. `$`, `{ }`, quotes and the like are written as percent codes, so the address names no environment variable and ends no quote in a shell or a config file, and a header name with such characters is left out. The Crush setup quotes its address.
- A value under a longer name that ends as a credential's does (`api_token`, `signing_secret`, `secret_access_key`) is hidden in Debug and History, as `password` or `api_key` already were.
- Sign-in opens only an `http(s)` authorization address.
- A [security policy](SECURITY.md): report a problem privately, not in a public issue.
- The lock file takes `cross-spawn` 7.1.2, for a security advisory ([GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m)).

## 0.1.1 (2026-11-30)

### Added

- One share popup for the inspector link and connect links, with a badge, a QR card and the link itself.
- Badges for a server and for each AI app, large or small, as Markdown or HTML. `badgeBase` points to your own.
- QR cards drawn in the browser, with words you can edit. `card` and `cardUi` customize them, and `openQrCard`, `drawCard`, `drawQrImage` and `qrMatrix` are exported.
- `&to=ai` in a link, to let the visitor pick their AI app.
- **History**: the calls you run and their answers, kept in this browser. `history: false` turns it off.
- An example such as `Bearer <token>` in an empty header value, with the token selected to write over.
- A `*` after the name of each required parameter.
- A spinner on the card of a server that is connecting.
- `onShare` for the Add to AI component, for a page that shares in its own way.
- `--mcpi-warn`, the color of warnings.
- A logo and a tab icon, and an English and Korean language picker on the demo page.

### Changed

- The accent color is green (`#1f6253`, or `#74c4a6` in dark), no longer blue. Connecting is gray, and **Sign-in needed** is in the warning color.
- **Inspector link** on a card opens the share popup instead of copying the link. The popup replaces the **Share** box.
- The Add to AI popup says AI app instead of AI client, shows the server address once, and folds an open app when it is pressed again.
- The first lines of a server's instructions are shown, and the rest unfold.

### Removed

- The strings `share`, `shareIt`, `shareLinkTip`, `copyLink`, `testLink`, `connectNote`, `addAi` and `addAiBtn` of the inspector, and `anyTitle` and `anyHint` of the Add to AI popup.

### Fixed

- Form values are sent as their own types, in lists and choices too, and numbers such as `.5` and `1e3` are accepted.
- Answers keep big integers, decimals and quoted strings as they came.
- Reconnecting, or removing a server while it connects, leaves no connection open.
- `destroy()` no longer lets a late answer open a server.
- A list that changes keeps the open form, and a form's labels always point to its own fields.
- A server's question closes when the server reconnects, is removed or takes it back.
- OAuth registers again when the authorization server no longer knows the saved client, and removing a server removes its sign-in.
- `syncUrl: false` leaves the page address alone, apart from what OAuth adds, and `pageUrl` keeps its own query and `#part`.
- The inspector works when the browser blocks storage.
- Debug ties each answer to the right request, and keeps error codes and OAuth scopes readable.
- Add to AI can retry when the registry does not answer, an old lookup no longer replaces a newer button, and Codex gets a valid variable name.
- `npx mcp-inspector-web` and `npm run demo` answer an unreadable address with 404 instead of stopping, and stop with a message when the port is not valid.
- The type declarations match the code.

### Security

- Add to AI commands quote addresses, header names and tokens, so a shell runs nothing hidden in them.
- Debug also hides credentials with camelCase names, such as `accessToken`.
- Links to more forms of a local address, such as `localhost.` and IPv6 ones, wait for a press before connecting.
- `npm run demo` is reachable only from your own computer.
- A link made from a server's address (`?u=`) and its QR code include any key in that address. The share popup warns about a key it finds, and offers no badge.

## 0.1.0 (2026-11-27)

The first public release.

### Inspector

- Connects from the browser to remote MCP servers over Streamable HTTP, through the official SDK. No backend and no proxy.
- Speaks protocol revision 2026-07-28 (`server/discover`, no `initialize`, no session, notifications on `subscriptions/listen`) and the 2025 revisions: it asks the server first and falls back to `initialize`. The revision in use is shown next to the server's name: the current one plainly, 2025-11-25 with a note that the earlier way is fine, an older one with what came later. Debug says how it was found. On 2026-07-28, Ping sends `server/discover` and the logging level is not offered, since that revision has neither request.
- Tools, prompts with completion, resources and templates, subscriptions, elicitation, cancelling, Ping, and logging level.
- A Debug tab: every HTTP request with the JSON-RPC messages it carried, as a list or a plain log, with filters and copy. The OAuth sign-in is shown as eight steps, each done or failed with the reason (CORS, an address that does not answer, no dynamic registration, the server's OAuth error). When connecting fails, a notice says where, with **Show in Debug**. Secrets are replaced before anything is recorded.
- OAuth leaves the page only from a button press, also when the SDK would start it again on its own (a refused code, an expired token).
- A header token goes only to the MCP server's own address, never with the OAuth requests to an authorization server.
- A header token is kept for the tab only (sessionStorage), no longer in localStorage: the server stays listed with its header name and asks for the token again. One saved by an earlier version is taken out on the next visit. The field shows dots until its eye is pressed, and an **i** says how long the token is kept.
- On return from OAuth, the code is exchanged only with the authorization server found before leaving (SEP-2352), kept for the round trip like the PKCE verifier.
- Header tokens and OAuth 2.1 with PKCE (dynamic client registration, or a client ID metadata document).
- Search of the official MCP Registry, with deprecated entries left out, and a featured list (`featured.json`).
- Servers you add or open are kept in this browser.
- English and Korean text (`lang`, `ui`).
- `mount()` returns `{ destroy() }`.
- A server that needs sign-in shows **Sign-in needed**, not **Failed**.
- `<mcp-inspector>`: the inspector as an HTML element (`defineInspector()`; the script tag bundle defines it).
- A tool its server marks destructive runs on the second press.
- A link to an address on this computer or a private network waits for a press before connecting (`holdPrivate`).
- Pressing a server card opens the inspector right under that card's row, in the registry list too. One server is always open (`openFirst`).
- Type declarations for `mcp-inspector-web`, `/add-to-ai`, `/debug` and `/lib`.
- `mcp-inspector-web/debug`: the debugger on its own, for any client built on the MCP SDK (`createTrace`, `debugView`, `debugNotice`).

### Links

- Two links to pass on, each with its own sign: the inspector link (flask) opens a server here to try, and the connect link (plug, under each AI client) tests it and goes on to that client.
- Every server card copies a link that opens that server: `?s=`, `?r=` (MCP Registry name) or `?u=` (address), with `&oauth` or `&h=<header name>`. A token never goes into a link.
- `&to=<client>` hands the server on to an AI client once it connects here.

### Add to an AI client

- A component of its own (`mcp-inspector-web/add-to-ai`, or `dist/mcp-add-to-ai.js` with `<mcp-add-to-ai>`), by MCP Registry name or by address.
- 44 clients with a search box. The ones with a one-click install link lead the list, and pressing one starts adding at once; the rest give a command, a config file, or the steps in their settings.
- Says where to check, in the client, that the server is connected.
- A one-click client is added by pressing its tile; under it, icon buttons try the link again, go to the client's site, and copy one link to pass on: the page's own (`shareLink`) or else the install link.
- The server address, for adding it by hand in any client, is always shown under the picked client.
- Carries the token of a server you set up, with a checkbox to take it out for sharing.
- Says on a phone or tablet which clients need a computer.
- When a one-click link opens nothing, says to open the app and try again, and where to get it.
- Keyboard: arrow keys move through the clients, and focus returns to the button that opened the popup.

### Command line

- `npx mcp-inspector-web` serves the same page on localhost (`--port`, `--no-open`).

<div align="center">

# <img src="docs/logo-title.svg" alt="" width="48" height="54" align="absmiddle"> MCP Inspector Web

**The MCP inspector that is a link.**<br>
Open a remote MCP server in a browser tab, run its tools, see every request and the OAuth sign-in step by step, then hand it on in one link: to try it, or to add it to an AI app.

No install, no backend, no proxy: the page talks to the server directly, on desktop and mobile.

**Try it now** with Korea Basics, an MCP server of travel info for South Korea:

<a href="https://aljal.kr/miw?r=kr.aljal.basics/korea-travel"><img src="badges/try.svg" alt="Try Korea Basics with MCP Inspector Web" width="340" height="52"></a> <a href="https://aljal.kr/miw?r=kr.aljal.basics/korea-travel&to=ai"><img src="badges/connect.svg" alt="Add Korea Basics to your AI app with MCP Inspector Web" width="340" height="52"></a>

<sub>Any MCP server that opens here can carry these two badges on its README. <a href="#for-server-authors-put-the-badges-on-your-readme">Put them on yours</a>.</sub>

[![npm](https://img.shields.io/npm/v/mcp-inspector-web)](https://www.npmjs.com/package/mcp-inspector-web)
[![CI](https://github.com/JM-Lab/mcp-inspector-web/actions/workflows/ci.yml/badge.svg)](https://github.com/JM-Lab/mcp-inspector-web/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

<p><img src="docs/share.gif" alt="Sharing an MCP server from a phone, in three ways: a QR code, a URL link or a badge. A QR code to try it: another phone scans it, and MCP Inspector Web opens in the browser with nothing to install, connected to Korea Basics, where its tool search_korea_basics is run and answers. A link to add it to an AI app: once the connection test passes, the other phone lists many AI apps, and pressing Claude shows how to add the server there. A badge for your page: its code, as Markdown or HTML, is copied and pasted into a README, and a reader who presses the badge opens the server, connected." width="860"></p>

<img src="docs/icon-inspector-link.svg" alt="" width="16" height="16"> **Inspector link**: [open Korea Basics, ready to try its tools](https://aljal.kr/miw?r=kr.aljal.basics/korea-travel)<br>
<img src="docs/icon-connect-link.svg" alt="" width="16" height="16"> **Connect link**: [test Microsoft Learn, then add it to VS Code in one click](https://aljal.kr/miw?r=com.microsoft/microsoft-learn-mcp&to=vscode)

[Live demo](https://aljal.kr/miw) ([한국어](https://aljal.kr/ko/miw)) | [Share](#share-it-in-one-link) | [Badges](#for-server-authors-put-the-badges-on-your-readme) | [Debug](#debug) | [Privacy](#tokens-and-privacy) | [Use it](#use-it) | [Options](#options) | [Limits](#where-it-works) | [Changelog](CHANGELOG.md) | [Report a bug](https://github.com/JM-Lab/mcp-inspector-web/issues/new/choose)

</div>

## Four things it does

<p align="center"><a href="https://aljal.kr/miw?r=com.microsoft/microsoft-learn-mcp"><img src="docs/hero.png" alt="MCP Inspector Web on desktop and mobile. On the desktop: the servers you added and the Official MCP Registry as cards, each with its repository link and Add to AI and Inspector link buttons, and Microsoft Learn open under its card, Connected. On the phone: the same server with a notice that the connection is confirmed, its About and Instructions, and a tool ready to run." width="860"></a></p>

### 1. Inspect, online

Connect to a remote server from the page itself and run its tools, get its prompts (Cmd+Enter or Ctrl+Enter in a field does either) and read its resources. Nothing to install, and nothing in between: your browser talks to the server. It works on mobile too, so a link someone sends you opens wherever you read it. The calls you run stay in your browser under **History**, even after a reload: press one to see its answer again and put its values back in the form. Going to another tab or tool and back keeps what you were doing: the values typed, a call still running, its answer and its screen.

<p align="center"><img src="docs/feature-inspect.png" alt="Running a tool of the Microsoft Learn MCP server: its input, Run with Share beside it, and the answer with its timing and a JSON button" width="440"></p>

<details>
<summary><b>Answers with sound, links and data</b></summary>
<br>

An answer shows each of its parts as what it is: text, an image, a sound to play, a link to a page the server points to (with its title and description), and the structured content the tool returns, folded under its own heading. An answer that is an error says where it went wrong (on the way, at the server or in the tool), its code by name, and what to do. The pictures here come from a weather server made for them, running on this computer.

<p align="center"><img src="docs/answer-parts.png" alt="The answer of a forecast tool for Seoul: a line of text with the sky and temperatures of two days, an audio player, a link titled Seoul, hour by hour with its description, and the structured content open below as JSON" width="440"></p>

</details>

<details>
<summary><b>When a server asks you to open an address</b></summary>
<br>

A server may ask you to finish something on its own page, such as signing in to another service. The address is shown whole, with its host in bold, and nothing is loaded from it until you press **Open**, which opens it in a new tab. Only an `https` address can be opened (or `http` on your own computer). When it has a name before `@`, which can look like a site, you are told the site it really opens, and a site name with letters from outside a to z, which can look like another one, has a warning. When the server says you are done there, the box closes by itself; a server that cannot say so leaves it for you to close. **Decline** and **Cancel** answer the server without opening anything.

<p align="center"><img src="docs/diagram-open-address.svg" alt="A server asks to open an address: the server asks, you see the whole address with nothing loaded yet, you press Open and it opens in a new tab, and you finish there while the box closes by itself." width="820"></p>

<p align="center"><img src="docs/open-address.png" alt="A request from the Weather server to sign in to a calendar: its message, the address https://calendar.example/connect with the host in bold, a line saying the server sent it and Open opens it in a new tab, and the buttons Open, Decline and Cancel" width="440"></p>

</details>

<a id="tools-with-a-screen-mcp-apps"></a>
<details>
<summary><b>Tools with a screen (MCP Apps)</b></summary>
<br>

A tool that comes with its own screen ([MCP Apps](https://github.com/modelcontextprotocol/ext-apps)) shows it under its answer, the way an AI app would: a chart, a map, a form, a viewer. The screen gets the input and the answer, and what it does from there works here too: it calls the server's tools (a line under it names the ones it ran), asks to open links, writes to the log and sends a message, shown under it as **The screen said**. A link opens only when you press **Open** in the box that shows its address. **Open again** starts it over, and the close button takes it down. Debug has a **Screen** filter with every message between the page and the screen, a call the screen may not make, why a link was refused, and what went wrong inside it.

<p align="center"><img src="docs/app-screen.png" alt="The answer of a week chart tool for Seoul, and under it the tool's own screen, ui://weather/week: a chart of five days with their highs and lows, and buttons to open it again and to close it" width="440"></p>

The screen runs on its own, with no access to the page, your tokens or this site's storage, and loads and fetches only from the addresses its server lists. Browsers leave ways around such a list (WebRTC for one), so type into a screen only what you would tell its server. A screen that needs to remember things between visits, or a site of its own, may not work fully here; when its server asks for a site of its own, a line under it says so.

Screens open with `npx mcp-inspector-web`. In a page of your own, serve `mcp-app-frame.html` with one header and name it with `appFrame`, as [Show what your page needs](#show-what-your-page-needs) explains.

</details>

<a id="connection-details"></a>
<details>
<summary><b>Connection details and time limits</b></summary>
<br>

Press the line with the server's name and protocol to see what the connection is: the session ID (hold the eye to see it), when it connected and how long that took, what the server and this page told each other they can do, and whether the stream that brings list changes is open. **Disconnect** ends the connection and leaves everything on the page; running a tool connects again.

**Time limits** under it are for this one server: how long connecting may take, how long a request may go with no answer, and how long it may take in total. Press **Save & reconnect** to try them and **Back to defaults** to undo them. When a limit runs out, **Change the limit** beside the reason takes you to it. No link carries them.

</details>

<a id="when-a-server-asks-for-a-model-reply"></a>
<details>
<summary><b>When a server asks for a model's reply (sampling)</b></summary>
<br>

Some tools ask the AI app's model to write something for them. Here you are the model: the request opens above the tabs, like a question from the server, with its messages, its system prompt, and the limits and model it would like. Write the reply, press **Send**, and see what the tool does with it, with no model and no API key. **Decline** answers the way an AI app does when its user says no. Change **Model name** to see how the server takes a reply from another model.

<p align="center"><img src="docs/sampling.png" alt="A request from the Weather server for a model reply: the message asking what to pack for three days in Seoul, the system prompt folded, max tokens, model hints and priorities, a reply written by hand, the model name, and the buttons Send and Decline" width="440"></p>

</details>

### 2. Debug

Every HTTP request with the JSON-RPC message it carried, the OAuth sign-in as eight steps, and in words why a connection failed. Copy any request as a `curl` command to run it again in a shell. Sign-in tokens and codes are hidden.

<p align="center"><img src="docs/feature-debug.png" alt="The Debug tab: the protocol revision in use and how it was found, the filters, and the tools/call request open with a curl button, its headers with the session id hidden, and the message sent" width="440"></p>

### 3. <img src="docs/icon-inspector-link.svg" alt="" width="20" height="20"> Inspector link

One link opens a server here and connects to it, ready to try. If it needs a token or a sign-in, whoever opens the link is asked for it. Send it to a teammate, or put it in your server's README. To show one call, send a [tool link](#tool-link-share-a-call-with-its-values): the tool opens with your values filled in, and they press Run.

<p align="center"><img src="docs/diagram-inspector-link.svg" alt="Inspector link: you send a link, they open it in any browser, the server opens connected, and they run its tools." width="820"></p>

```text
https://aljal.kr/miw?r=kr.aljal.basics/korea-travel
```

<p align="center"><img src="docs/feature-inspector-link.png" alt="Sharing an inspector link: what it does, tabs for the badge, the QR card and the link, and the badge with its size, its code as Markdown or HTML, and the copy button" width="440"></p>

### 4. <img src="docs/icon-connect-link.svg" alt="" width="20" height="20"> Connect link

The same link, going one step further: it tests the server, then opens **Add to AI** on the AI app you named, or lets whoever opens it pick theirs. 44 AI apps, in one click where the app allows, and with the command, file or steps to copy where it does not.

<p align="center"><img src="docs/diagram-connect-link.svg" alt="Connect link: you send a link that names an AI app, the server opens and connects first, the Add to AI popup opens on that app, and the server is added to it." width="820"></p>

```text
https://aljal.kr/miw?r=com.microsoft/microsoft-learn-mcp&to=vscode
```

<p align="center"><img src="docs/feature-connect-link.png" alt="The Add to AI popup: the one-click apps and, under the picked Claude Code, its name with its website and Share Add to Claude Code, the command to run with its choice of bash, zsh or PowerShell, and where to check it is connected" width="440"></p>

## Share it in one link

There are two links, and each has its own button, which turns on once the server connects here or asks for sign-in:

| Link               | Button                                                                                                                                                                                 | What it does for whoever gets it                                                   |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| **Inspector link** | **Inspector link** on a server's card                                                                                                                                                  | opens the server, ready to try                                                     |
| **Connect link**   | **Add to AI** on the card, then **Share Add to AI** by the popup's title, for them to pick their AI app. For one app, open it there and press its own, such as **Share Add to Cursor** | tests the server, then opens the same **Add to AI** screen to add it to the AI app |

Each opens a popup that says which screen the link opens, and gives the same three forms: a **badge** to put on a README, a blog post or your website, a **QR card**, and the **link** itself. On a computer the badge is open first, on a phone the QR card. The button for the link copies it on a computer, and opens the share menu on a phone that has one.

Before you send one:

- **A server on `localhost` is not shared**, since the link would open on the computer of whoever gets it. One on a private network is, and the popup says it opens only there.
- **A link never carries a header or OAuth token**, only the header name.
- **A server that does not allow web pages (CORS) can still be passed on.** When connecting fails for that reason, the notice has **Add to AI**, and **Share** in that popup gives a link that opens the Add to AI screen without testing the server (`&add`). An AI app is not a browser, so it may still work there.
- **A key written in the address goes with the link, and into its QR code.** A server opened by its address (`?u=`) is linked by that whole address. When the address seems to have a key, you are told so and there is no badge, but check it yourself too.
- **A link alone never starts an OAuth sign-in.**

A **badge** lets whoever reads your page try your server, or add it to the AI app they use. It comes large or small, as Markdown or as HTML:

<img src="badges/try.svg" alt="Try this MCP server with MCP Inspector Web" width="340" height="52"> <img src="badges/connect.svg" alt="Add to your AI app with MCP Inspector Web" width="340" height="52"><br>
<img src="badges/try-small.svg" alt="The small one: Try this MCP server" height="28"> <img src="badges/connect-small.svg" alt="The small one: Add to your AI app" height="28"> <img src="badges/to/cursor-small.svg" alt="One AI app's own, small: Add to Cursor" height="28"> <img src="badges/to/claude-code-small.svg" alt="One AI app's own, small: Add to Claude Code" height="28">

A **QR card** is a picture with the server's name, its address and the link's QR code. In the middle of the code is our logo, a dokkaebi bangmangi (the magic club of Korean folktales), with **MIW** on it. Change its words if you like; this browser keeps them for that link. Pick **QR only** for just the code, to put on a poster or a slide of your own. On a phone, **Share** opens the share menu with the picture. On a computer, or where pictures cannot be shared, download it as a PNG, or copy it as an image if the browser can. The card is drawn in your browser, so nothing is uploaded.

### Tool link: share a call with its values

A tool link shows someone one call, not just the server: it opens the tool with your values already in its form. A README or an answer to "how do I call this?" can offer an example to press, with no setup on your side.

<p align="center"><img src="docs/diagram-tool-link.svg" alt="Tool link: you fill the form and press Share, they open the link, the form is filled after their key if the server needs one, and they press Run, since nothing runs before." width="820"></p>

1. Open the server, pick the tool and fill in its form.
2. Press **Share** beside **Run**. The popup first lists the values the link will hold.
3. Take the badge, the QR card or the link.

Whoever gets it sees the form filled in once the server connects (after their own token or sign-in, if it asks for one), and **nothing runs until they press Run**.

<details>
<summary><b>Pictures: sharing a call, and opening it</b></summary>
<br>

From a weather server made for these pictures, running on this computer. Sharing a call to its forecast tool:

<p align="center"><img src="docs/tool-link-share.png" alt="The Share a tool link popup for the forecast tool of Weather: it says nothing runs until they press Run, lists the values in the link, city Seoul and days 2, and under the Share link tab has Copy link and the link starting with https://aljal.kr/miw?r=com.example/weather" width="440"></p>

Opening the link, once the key is in: the notice says the connection is confirmed and the values are filled in on the forecast tool, and the form waits for **Run**.

<p align="center"><img src="docs/tool-link-open.png" alt="The Weather server opened by a tool link: Connected, a notice saying Connection confirmed and that the values of the link are filled in on the forecast tool, then the forecast form with city Seoul and days 2, and Run and Share below" width="440"></p>

</details>

You can also write one by hand, adding `&tool=<name>` and one `&a.<input>=<value>` for each value to an inspector link. Encode the values as in any address (`%20` for a space, `%26` for `&`, `%23` for `#`):

```text
https://aljal.kr/miw?r=com.microsoft/microsoft-learn-mcp&tool=microsoft_docs_search&a.query=azure%20functions
```

- A link stays in browser history, server logs and chat previews. A value under a credential's name, such as `password` or `api_key`, is left out and said so, but check the rest yourself.
- A tool link can be up to 500 characters, so that its QR code can still be scanned. A letter outside English takes several of them.
- If the server no longer has the tool, it opens as the inspector link would, and says the tool was not found.

A page of your own can also offer values as chips inside a tool, with the `examples` option in [Options](#options).

### For server authors: publish to the Official MCP Registry first

Any server that opens here can be linked by its address. One listed in the [Official MCP Registry](https://registry.modelcontextprotocol.io) with a Streamable HTTP address over `https` (and no `{variables}` in it) also gets a short link by its name, and more.

<details>
<summary><b>What a listing gives you, and how to list your server</b></summary>
<br>

|                            | Listed in the Official MCP Registry                | Not listed                                             |
| -------------------------- | -------------------------------------------------- | ------------------------------------------------------ |
| Inspector link             | `…/miw?r=io.github.you/weather`                    | `…/miw?u=mcp.example.com/v2/mcp&h=X-API-Key`           |
| Connect link               | `…/miw?r=io.github.you/weather&to=vscode`          | `…/miw?u=mcp.example.com/v2/mcp&h=X-API-Key&to=vscode` |
| Title, description, icon   | read from the registry                             | its host name, and its site's icon if there is one     |
| Website and repository     | read from the registry, shown as links             | none                                                   |
| The header tokens it needs | read from the registry, their fields shown at once | named in the link with `&h=`, once for each            |
| How to get the token       | the header's description, under its field          | none                                                   |
| When the address changes   | update the registry, and the same link works       | links to the old address stop working                  |
| Found by search here       | yes                                                | no                                                     |

To list it, publish its `server.json` with the registry's `mcp-publisher` tool: see the registry's [quickstart](https://github.com/modelcontextprotocol/registry/blob/main/docs/modelcontextprotocol-io/quickstart.mdx) and [remote servers](https://github.com/modelcontextprotocol/registry/blob/main/docs/modelcontextprotocol-io/remote-servers.mdx) guides. Then open it here and press **Inspector link** on its card, or write `?r=<its name>` yourself. A private or local server that should not be listed keeps working with `?u=`.

Whoever opens its link sees what the listing says: the website and repository under the address, the description under **About**, a field for each header token it needs, and that header's description right under the field, so they know where to get a key. Here is a weather server made for these pictures, listed in a registry run on this computer:

<p align="center"><img src="docs/registry-link.png" alt="The Weather server opened by its registry name: its address, links to weather.example and github.com/example/weather-mcp, Sign-in needed, a notice that it was shared as a server that needs header tokens with a button to the header fields, About with its description, and the X-Api-Key field waiting for a value, with About this header saying where to create a key" width="440"></p>

</details>

### For server authors: put the badges on your README

1. Open your server here and wait for **Connected**, or for **Sign-in needed** if it asks for sign-in. A server that does not answer here will not answer whoever presses its badge either.
2. Open the badge you want:

| Badge                                                           | Where it is                                                                    | When it is pressed                                               |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| **Try this MCP server**                                         | **Inspector link** on its card                                                 | your server opens here, ready to try                             |
| **Add to your AI app**                                          | **Add to AI**, then **Share Add to AI** by the title                           | your server is tested here, then they pick their AI app          |
| **Add to Cursor**, **Add to Claude Code** and so on, 44 of them | **Add to AI**, search for Cursor and press Enter, then **Share Add to Cursor** | your server is tested here, then **Add to AI** opens on that app |

Pressing a one-click app's tile on a computer also starts adding your server to it. Search and Enter only open it.

3. Pick **Large** or **Small**, then **Markdown** for a README or **HTML** for a web page. Copy it, and paste it where the badge should be.

To offer an example call instead, make the badge from a tool's **Share** button: it is a [tool link](#tool-link-share-a-call-with-its-values).

Copied from a page that runs on your computer, the links start with `localhost` and work only there, and the page says so.

<details>
<summary><b>The badges as Markdown, and writing them by hand</b></summary>
<br>

The first two, side by side in a README:

```markdown
[![Try weather with MCP Inspector Web](https://cdn.jsdelivr.net/npm/mcp-inspector-web@0/badges/try.svg)](https://aljal.kr/miw?r=io.github.you/weather) [![Add weather to your AI app with MCP Inspector Web](https://cdn.jsdelivr.net/npm/mcp-inspector-web@0/badges/connect.svg)](https://aljal.kr/miw?r=io.github.you/weather&to=ai)
```

You can also write them by hand. The link is any inspector link, with `&to=ai` after it for **Add to your AI app**, or `&to=` and the app's id for one app. The picture is in `https://cdn.jsdelivr.net/npm/mcp-inspector-web@0/badges/`: `try.svg`, `connect.svg` or `to/<id>.svg` (`to/cursor.svg`), with `-small` before `.svg` for the small one. An app's id comes after `&to=` in the link its own **Share Add to …** gives. If the server's address has a `?` or `&` of its own, copy the link from **Inspector link** instead of writing it.

</details>

<details>
<summary><b>Add to AI: the app list, phones and tokens</b></summary>
<br>

**Add to AI** on a card opens the list of AI apps.

- **One-click apps come first.** Pressing one of their tiles on a computer starts adding at once: its link opens the app, or first a web page for Kiro, Visual Studio and Replit. **Try again** is under it (**Open Cursor**, say, before the first press). Pressing an open tile folds it up; a one-click app that is open but not added yet is added by that press.
- **Every other app shows its way right under its tile**: one command, a config file, or the steps in its settings with what to paste.
- **Commands for your shell.** A command is written for bash and zsh, on any computer. Press **PowerShell** above it for Windows PowerShell, and it stays picked next time.
- **In each opened app**: a title row with its name and **Share Add to …**, which passes on the screen for that app, and for apps you install, its website (the globe). Then how to add the server and, for some apps, where to check that it is connected (`/mcp`, for example).
- **Under the title, always**: the server address with its copy button, for adding it by hand in any app not listed.

The popup remembers the app you picked last. When you open a server, the address bar holds its inspector link.

**On a phone or tablet**, the popup says so at the top and lists the chat apps first, since they are set up on their websites. Replit, also on its website, stays with the one-click apps. The rest are marked **Computer only**: pressing one starts no app, and shows its setup to copy and send to your computer.

**On a computer**, adding in one click needs the app installed. When an app's link opens nothing for a few seconds, the popup says to open the app first and press **Try again**, and opens the setup to add by hand.

**Tokens.** A server you set up and tested here with a header token can go to your AI app the same way.

- **Your token goes into the setup.** **Add to AI** puts it in the command, install link or config of the apps whose setup takes one, so what you copy there works as it is. The others get a note on what to do about the token.
- **An install link that holds your token** opens the app on your computer only, and the popup says not to send that link on. The links of Kiro, Replit and Visual Studio go through websites, so they never hold it: the first two get `<token>` instead, and Visual Studio's has no header.
- **Passing the setup on.** A checkbox takes the token out again. Then `<token>` (or the app's own secret input, in VS Code) stands where it goes, and a note says to put theirs in.
- **Links.** An inspector or connect link never carries your header token, only the header name.
- **OAuth.** A server that signs in with OAuth gets a note that the app asks you to sign in.
- **Apps that may not take it.** The popup says when a server may not work in an app: Claude takes a header token only in some organizations (beta), ChatGPT and the Gemini app take none, and Codex CLI sends one only as `Authorization: Bearer` (from an environment variable the setup names).
- **Several header tokens.** An app that takes only one gets the first, and the popup names the headers it leaves out.

</details>

<details>
<summary><b>The 44 AI apps, and what each gets</b></summary>
<br>

| Group                        | AI apps                                                                                                                                                                                        |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Added in one click           | VS Code, VS Code Insiders, Cursor, Visual Studio, Kiro, LM Studio, Trae, Replit, Goose                                                                                                         |
| Terminal agents              | Claude Code, Codex CLI, Gemini CLI, GitHub Copilot CLI, opencode, OpenClaw, Hermes Agent, Amp, Qwen Code, Factory Droid, Augment (auggie), Crush, Kimi Code CLI, Mistral Vibe, OpenHands, Warp |
| Editors and IDEs             | Windsurf, Google Antigravity, Roo Code, Amazon Q Developer, Zed, JetBrains AI Assistant, Junie, Cline, Kilo Code, Continue                                                                     |
| Chat apps, on their websites | Claude, ChatGPT, Gemini app, Mistral Le Chat, Perplexity, Copilot Studio, LibreChat, Open WebUI, Manus                                                                                         |

Install links are each app's own (`vscode:mcp/install`, `cursor://…/mcp/install`, `goose://extension`, `lmstudio://add_mcp`, `trae://…/mcp-import`, and web pages for Kiro, Visual Studio and Replit), not part of MCP, so only apps that publish one get a one-click button.

A few examples of what it gives for `https://mcp.example.com/mcp` with an `X-API-Key` header:

| AI app       | What you copy or press                                                                                           |
| ------------ | ---------------------------------------------------------------------------------------------------------------- |
| Claude Code  | `claude mcp add --transport http mcp-example-com https://mcp.example.com/mcp --header "X-API-Key: <token>"`      |
| opencode     | `opencode mcp add mcp-example-com --url https://mcp.example.com/mcp --global --header "X-API-Key=<token>"`       |
| VS Code      | its tile opens VS Code (`vscode:mcp/install?…`); by hand, `.vscode/mcp.json` with a password input for the token |
| Hermes Agent | `~/.hermes/config.yaml` (its add command takes no header, so the token goes in the file)                         |
| Perplexity   | the steps in its Plugins page, the address to paste, and a note to pick API key and give the token               |

</details>

<a id="the-add-to-ai-button-in-your-own-page"></a>
<details>
<summary><b>The Add to AI button in your own page</b></summary>
<br>

The popup is a UI component of its own. It knows nothing about the inspector and brings its own styles, so any page that lists MCP servers (a catalog, docs, a README site) can offer the same button.

So it has no link to the inspector either. With `shareLink`, a function of yours gets the app picked and returns a link, which the popup shows as a **… connect link** button. With `onShare`, the popup calls your function and your page does the sharing, as the inspector does. To send people to an inspector page, see [Link forms](#link-forms).

Give it a server in either of two ways: by its [MCP Registry](https://registry.modelcontextprotocol.io) name alone, or by its address directly (any server, registered or not, public or private).

```html
<script src="https://cdn.jsdelivr.net/npm/mcp-inspector-web@0/dist/mcp-add-to-ai.js"></script>

<!-- By registry name alone: the address, title and needed header are read from the registry -->
<mcp-add-to-ai registry="com.microsoft/microsoft-learn-mcp"></mcp-add-to-ai>

<!-- Directly: any server, with the name of the header token it needs -->
<mcp-add-to-ai url="https://mcp.example.com/mcp" name="Our server" header="X-API-Key" lang="ko"></mcp-add-to-ai>
```

```js
import { addToAiButton, openAddToAi, fromRegistry, clientsFor } from 'mcp-inspector-web/add-to-ai'

card.append(addToAiButton({ id: 'com.microsoft/microsoft-learn-mcp' })) // registry name alone
card.append(addToAiButton({ url: 'https://mcp.example.com/mcp', name: 'Our server' })) // directly
openAddToAi({ url: 'https://mcp.example.com/mcp', header: 'X-API-Key' }, { lang: 'ko' })
await fromRegistry('com.microsoft/microsoft-learn-mcp') // { url, name, id, header, headerNames }
clientsFor({ url: 'https://mcp.example.com/mcp' }) // as plain data: [{ id, label, kind, link?, file?, code, steps?, note }]
```

| `<mcp-add-to-ai>` attribute, server field or option |                                                                                                                                                                                                                                                                                                          |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `registry` (`id` in JS)                             | Its MCP Registry name. Alone, it is enough: the button reads the rest from the registry, and says so when the name is not there or has no remote address.                                                                                                                                                |
| `url`                                               | The server address (Streamable HTTP). Give it for any server not in the registry.                                                                                                                                                                                                                        |
| `name`                                              | Shown in the popup, in place of the registry title when given with `registry`. Without `registry`, it is also the base of the name each app keeps the server under; with it, that comes from the registry name.                                                                                          |
| `header`                                            | The name of the header token it needs. The setup gets `<token>` there and a note to put yours in.                                                                                                                                                                                                        |
| `headerNames` (JS only)                             | The names of every header token it needs, when it needs more than one. `header` is then the first.                                                                                                                                                                                                       |
| `headerExamples` (JS only)                          | What goes in a header when it is not the token alone, `{ name: 'Key <token>' }`. With `registry` it comes from the registry. Without one, `Authorization` gets `Bearer <token>` and any other header the token.                                                                                          |
| `headers` (JS only)                                 | The token itself, `{ name: value }`, for a server you set up: it is put in (`opts.secret: false` keeps it out), with a checkbox in the popup to take it out.                                                                                                                                             |
| `oauth` (JS only)                                   | `true` when it signs in with OAuth, for the note that the app will ask.                                                                                                                                                                                                                                  |
| `lang`, `label`                                     | `'en'` or `'ko'`, and the button text. In JS, `opts.ui` replaces any string.                                                                                                                                                                                                                             |
| `registry-api` (`registryApi` in JS)                | Another registry API. Default: the official one.                                                                                                                                                                                                                                                         |
| `shareLink` (JS only)                               | `(client) => url`: a link of your page, drawn as a **… connect link** button under each app, in place of the app's own install link. It can also return several, each `{ url, label, hint, icon }`. Without it or `onShare`, one-click apps show their install link to copy, unless it holds your token. |
| `onShare` (JS only)                                 | `(client) => …`: your page shares the server its own way. **Share Add to AI** then stands by the title (called with `null`: whoever gets it picks their AI app) and **Share Add to …** beside each app's name (called with that app), in place of `shareLink`'s links and the install link.              |
| `shareOff` (JS only)                                | With `onShare`, why sharing is not possible yet: its buttons then stand turned off, with this as their tooltip.                                                                                                                                                                                          |
| `shell` (JS only)                                   | `'sh'` (bash, zsh) or `'powershell'`: the shell the commands are written for at first. Without it, bash, on any computer. A shell picked in the popup is kept and comes first.                                                                                                                           |

**Styling.** The button and popup take their colors, and the popup its fonts, from CSS custom properties with the names the inspector uses. The button keeps the font of the page around it. Set them on the page, and on the inspector's `.mcpi` too for one theme over both. The popup opens at the end of the page, so set on an element around the button alone, they do not reach it (in JS, `opts.root` opens it inside that element):

```css
:root,
:root .mcpi {
  --mcpi-ink: #0b1f3a; /* text, the selected tile, the main button */
  --mcpi-mute: #5b6b80; /* secondary text */
  --mcpi-rule: #d5dde8; /* borders */
  --mcpi-card: #ffffff; /* popup and tile background */
  --mcpi-tint: #eef3f9; /* hover, banners */
  --mcpi-inv: #ffffff; /* text on the main button */
  --mcpi-accent: #1f5fbf; /* links, and what is picked */
  --mcpi-accent3: #1f5fbf; /* Connected, Copied, and that the server answered */
  --mcpi-warn: #a15c00; /* notes to read first, and in the inspector sign-in needed */
  --mcpi-accent2: #c8102e; /* errors */
  --mcpi-sans: 'Inter', system-ui, sans-serif;
  --mcpi-mono: 'JetBrains Mono', monospace;
}
```

Every part has a class to style further: `.mcpi-addto-trigger` (the button), `.mcpi-addto` (the popup), `.mcpi-addto-tile`, `.mcpi-addto-detail`, `.mcpi-addto-go`, `.mcpi-addto-copy` and so on. `addToAiButton(server, { class: 'my-button', label: 'Install' })` uses your own button class and text, `opts.ui` replaces any text, and the element has no shadow DOM, so page styles reach it.

App icons load from jsDelivr at fixed versions: [LobeHub Icons](https://github.com/lobehub/lobe-icons) (MIT) for most apps, [vscode-icons](https://github.com/vscode-icons/vscode-icons) (MIT) for VS Code and Visual Studio, and [Simple Icons](https://simpleicons.org) (CC0) for Zed, JetBrains and Warp. They belong to their owners and are shown only to name each app; an app without one shows its initials. `opts.icons: false` leaves them out, and `{ clientId: url }` replaces some, for a page that must not reach a CDN.

In this repository, `demo/add-to-ai.html` is a page that uses only this component (`npm run demo`, then open `/add-to-ai.html`).

</details>

<a id="link-forms"></a>
<details>
<summary><b>Link forms: every query a link can carry</b></summary>
<br>

```text
https://aljal.kr/miw?r=com.microsoft/microsoft-learn-mcp
https://aljal.kr/miw?u=learn.microsoft.com/api/mcp
https://aljal.kr/miw?u=example.com/mcp&oauth
https://aljal.kr/miw?u=example.com/mcp&h=X-API-Key
https://aljal.kr/miw?r=kr.aljal.ipsi/admissions&to=lmstudio
https://aljal.kr/miw?u=example.com/mcp&to=ai&add
```

| Query              | Opens                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `?r=<name>`        | A server from the [MCP Registry](https://registry.modelcontextprotocol.io) by its name, with its title and icon, as if picked from the registry panel. When the registry lists required or secret headers, a token field is shown for each, with its name. You type the values.                                                                                                                                                                                                                         |
| `?u=<address>`     | Any server by address. Without a scheme it is `https://`; write `http://` only for a local server.                                                                                                                                                                                                                                                                                                                                                                                                      |
| `&oauth`           | Shows the OAuth (PKCE) sign-in button. Sign-in starts when you press it, never from the link alone.                                                                                                                                                                                                                                                                                                                                                                                                     |
| `&cid=<client ID>` | With `&oauth`: the client ID of an OAuth client made beforehand, for an authorization server that does not register clients by itself. `&scope=` gives the scope to ask for, and `&secret` says it needs a client secret, which you type in. A secret is never put in a link.                                                                                                                                                                                                                           |
| `&h=<name>`        | Shows a header token field with that header name, one for each `&h=`. You type the values; an empty one is asked for.                                                                                                                                                                                                                                                                                                                                                                                   |
| `&tool=<name>`     | Opens that tool once the server connects. `&a.<input>=<value>` fills one of its inputs. Nothing runs by itself ([tool link](#tool-link-share-a-call-with-its-values)).                                                                                                                                                                                                                                                                                                                                  |
| `?s=<key>`         | A server the page pins (the `servers` option), by its `key`. It works only on a page that pins it.                                                                                                                                                                                                                                                                                                                                                                                                      |
| `&to=<client>`     | Once the server connects here, opens the **Add to AI** popup on that app, by its id (`vscode`, `claude-code`, …, as in the link of its **Share Add to …**). On a computer, for a server your page lists (in `servers`, or in the featured list it shows), it also tries the install link of VS Code, VS Code Insiders, Cursor, LM Studio, Trae and Goose at once. For any other server, one in the registry (`&r=`) too, the popup says that your page does not list it, and the visitor presses. Kiro, Visual Studio and Replit wait for a press, and the others show how to add the server. `&to=ai` opens the popup without picking one, for the visitor to choose. A server that does not connect is not handed on. |
| `&add`             | With `&to=`: opens the **Add to AI** popup without connecting here first, and your page sends that server nothing. It is for a server that a browser cannot open (it does not allow web pages, CORS) and an AI app can. The popup says that the server was not tried here and opens no app by itself. **Try it here**, on the page behind it, connects.                                                                                                                                                 |

Whoever opens a link is told where it stands: connected, with what there is to try, or what to put in when it was shared for OAuth or header tokens.

A link never carries a header or OAuth token, only the header name: links stay in browser history, server logs and chat previews. A `?u=` link carries the server's whole address, so a key written in that address goes with it.

OAuth needs nothing more in the link: when the sign-in button is pressed, the inspector finds the sign-in addresses starting from the server.

An authorization server that does not register clients by itself needs a client made there first: see [Signing in](#signing-in-header-tokens-and-oauth).

The longer forms `?url=`, `?registry=`, `?server=`, `&auth=oauth` and `&auth=header&header=<name>` are read too.

</details>

## Debug

**When connecting works**, no notice appears. The **Debug** tab has the protocol in use, the OAuth sign-in as eight steps if there was one, and the requests, newest first.

**When connecting fails**, a notice says why in words and, for OAuth, at which step. **Show in Debug** opens the request behind it.

Tokens, codes and verifiers are replaced with `•••` before anything is recorded.

<details>
<summary><b>Pictures: a sign-in that worked, and one that failed</b></summary>
<br>

From a local test server. A sign-in that worked:

<p align="center"><img src="docs/debug-worked.png" alt="The Debug tab after a sign-in that worked: the protocol revision, the OAuth flow as eight steps all done, and the newest requests below" width="440"></p>

One that failed:

<p align="center"><img src="docs/debug-failed.png" alt="A sign-in that failed: a notice under the server name that OAuth stopped at step 7, Token exchange, because of CORS, with a link on how to fix it on the server and Show in Debug, and the flow with step 7 marked failed and step 8 not reached" width="440"></p>

</details>

<details>
<summary><b>What Debug shows, and what it hides</b></summary>
<br>

- **OAuth flow**: the sign-in as eight steps, each done, done with a warning, failed, waiting, not needed or not reached: the MCP request refused with 401, protected resource metadata, authorization server metadata, client registration (or the client given in **Client settings**), the authorization page (PKCE), the return, the token exchange, and the first MCP request after it. Press a step that was recorded to see it.
- **Requests**: method, address, status and time, newest first, with what the server sends on its own. The latest ones are kept until a reload, and very large bodies are not shown. Open one to see its headers, its body, and the JSON-RPC message it carried with its answer. Filter by JSON-RPC, HTTP or errors only, or switch to the plain log.
- **Which protocol**: the revision the connection settled on and how it was found: the server answered `server/discover` (2026-07-28), or it did not and `initialize` was used. That first request is marked as expected, not as an error.
- **Why it failed**, in words: the server is there but does not allow this page (CORS) or the headers of a 2026-07-28 request, there is no MCP server at the address, a session id the browser may not be able to read, the address does not answer, an http address from an https page, a server on your computer or network that the browser may keep a page on the internet from reaching, no dynamic client registration, or the server's own OAuth error. It also warns when the 401 has no `WWW-Authenticate` header the browser can read (missing, or not exposed).
- **curl**: each request, opened, has a button that copies it as one `curl` command for a macOS or Linux shell. Whatever Debug hides is a place to fill, such as `<token>` or `<session-id>`, and tool arguments and other message content are places too unless you tick **Include message content**.
- **Copy** takes the plain log of what the filter shows, for an issue report. Message content (tool arguments and results) is left out unless you tick **Include message content**. Error messages are always in it, so read it before you post it.

**Hidden.** Tokens, authorization codes, PKCE verifiers, client secrets, session ids and the values of headers that could carry one are replaced with `•••` before Debug records anything, so it does not show or copy them. The same goes for what looks like a credential in an address (a query value named like one, a password before the host, a long piece of the path that mixes letters and digits) and, inside a message, for a value under a name that can only be a credential (`password`, `access_token`, `api_key`, …). A short key in a path, or a secret under an ordinary name, can be missed. What sign-in itself keeps in your browser is in [Use it](#use-it), under **What it covers**.

</details>

<a id="the-debugger-in-your-own-client"></a>
<details>
<summary><b>The debugger in your own client</b></summary>
<br>

The debugger is a component of its own, like the Add to AI button. Give its trace's `fetch` to the SDK's transport, and draw it anywhere:

```js
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { createTrace, debugView, debugNotice } from 'mcp-inspector-web/debug'

const trace = createTrace({ url })
const transport = new StreamableHTTPClientTransport(new URL(url), { fetch: trace.fetch, authProvider })
trace.tap(transport)

const view = debugView(trace, { lang: 'en' })
page.append(debugNotice(trace, { onShow: (seq) => view.show(seq) }).el, view.el)
```

`url`, `authProvider` and `page` (the element to draw in) are yours. When an OAuth sign-in leaves your page, call `trace.redirect(url)` before leaving and keep `trace.export()`. Back on the page, pass it to the new trace's `trace.restore()`, then call `trace.returned(params)`.

`createTrace`, `judge` and `toLog` have no UI, so they run in Node too.

</details>

## Tokens and privacy

- **No relay.** Your browser talks to the MCP server directly, with no proxy or backend in between. The browser's Network tab shows it.
- **Tokens stay in your browser.** Header and OAuth tokens, and an OAuth client secret, are kept until the tab closes, and a header token is sent only to its server (an app setup you copy or open can include it).
- **Links carry no token.** An inspector or connect link can name the header, never its value, and never carries a client secret. A key written into a server's address does go with the link.
- **Debug hides secrets.** Tokens, codes and session ids are replaced with `•••` before anything is recorded.
- **Other requests carry no token.** Searching the Official MCP Registry and loading server icons go to those sites, without your tokens.

## Use it

|                      |                                                                                                                                                                                                                      |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Just open it**     | **[aljal.kr/miw](https://aljal.kr/miw)** ([한국어](https://aljal.kr/ko/miw)), on desktop and mobile. Paste a server address, or pick one from the [Official MCP Registry](https://registry.modelcontextprotocol.io). |
| **In your own page** | `npm install mcp-inspector-web`, then `mount(element, options)`                                                                                                                                                      |
| **With a tag**       | `<mcp-inspector>` from a CDN script                                                                                                                                                                                  |
| **On your computer** | `npx mcp-inspector-web`                                                                                                                                                                                              |

Built on the official TypeScript SDK (`@modelcontextprotocol/client`). Where your tokens stay is in [Tokens and privacy](#tokens-and-privacy).

<details>
<summary><b>In your own page (npm)</b></summary>
<br>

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

Type declarations ship with the package (`mcp-inspector-web`, `/add-to-ai`, `/debug` and `/lib`). To sign in with OAuth in a browser that has no `URL.canParse` (Safari 16, Chrome before 120, Firefox before 115), add a polyfill for it to your bundle; the script tag needs none.

</details>

<details>
<summary><b>With a script tag or the &lt;mcp-inspector&gt; element (CDN)</b></summary>
<br>

```html
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/mcp-inspector-web@0/dist/mcp-inspector.css" />
<div id="mcpi"></div>
<script>
  window.MCP_INSPECTOR = { lang: 'en' }
</script>
<script src="https://cdn.jsdelivr.net/npm/mcp-inspector-web@0/dist/mcp-inspector.js" defer></script>
```

Or write the tag where it should appear; the same bundle defines it. Attributes take the simple options (`lang`, `page-url`, `badge-base`, `registry`, `featured` (an address, or `false`), `filters`, `servers` (the address of a JSON file), `layout`, `app-frame`, `storage-prefix`, `sync-url`, `open-first`, `hold-private`, `history`; write `history="false"` to turn one off), and `el.options = { … }` takes any of them, such as a `servers` list. It is taken down, its connections closed, when it is removed from the page.

```html
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/mcp-inspector-web@0/dist/mcp-inspector.css" />
<mcp-inspector lang="ko" page-url="https://example.com/inspector"></mcp-inspector>
<script src="https://cdn.jsdelivr.net/npm/mcp-inspector-web@0/dist/mcp-inspector.js" defer></script>
```

From npm, `import { defineInspector } from 'mcp-inspector-web'` and call `defineInspector()` to register it.

From npm, the QR card can also be made for any link of your own, without the inspector on the page: `openQrCard({ link, name, url, tools }, { lang, card })` opens its popup, `drawCard` and `drawQrImage` draw the card or the code alone on a canvas, and `qrMatrix(text)` gives the code as rows of booleans. All are exported from `mcp-inspector-web`.

Pin an exact version (`@0.1.4`) in production. To host the files yourself, copy `mcp-inspector.js`, `mcp-inspector.css` and `THIRD-PARTY-LICENSES.txt` from the package's `dist/`, and `mcp-app-frame.html` to open tools' screens ([`appFrame`](#show-what-your-page-needs), served with the header given there). The page still loads AI app icons from jsDelivr, and reads the registry unless you turn it off.

</details>

<details>
<summary><b>On your own computer (npx)</b></summary>
<br>

If you would rather not use the hosted demo, run the same inspector locally (Node.js 22.18 or newer):

```sh
npx mcp-inspector-web              # or: npx github:JM-Lab/mcp-inspector-web
```

It serves the page on `http://localhost:8787`, to this computer only, and opens it in your browser. If that port is taken, it uses the next free one. `--port` sets the port, and stops if it is taken; `--no-open` does not open the browser. The page is in English, or in Korean for a Korean browser, and the picker at its top changes that. There is no proxy, so [what a server needs to be reachable](#what-a-server-needs-to-be-reachable) still applies, and the server must allow the address it prints as the origin. For stdio servers, or servers that block browsers, see [when you hit one of these](#when-you-hit-one-of-these).

</details>

<a id="a-server-on-your-own-computer"></a>
<details>
<summary><b>A server on your own computer</b></summary>
<br>

A server you run on your computer (`http://localhost:3000/mcp`), or one on your company network over `https` (`https://mcp.corp.internal/mcp`), can be tested here too. From an `https` page such as aljal.kr/miw, `http` works only for `localhost`.

- **On [aljal.kr/miw](https://aljal.kr/miw)**: put its address in the add form. The page tells you the browser will ask, and Chrome asks once to let this site reach your local network: allow it. If it was blocked, the notice says so; allow it in the site settings, left of the address bar, and connect again.
- **With `npx mcp-inspector-web`**: the page runs on your computer too, so nothing is asked.
- **Sharing**: a link to `localhost` would open on the computer of whoever gets it, not yours, so a server on `localhost` is not shared: its share buttons stay off and say why. **Add to AI** still works, to add it to an AI app on the same computer. A server on a private network can be shared, and the popup says the link opens only for people on that network.

</details>

<a id="signing-in-header-tokens-and-oauth"></a>
<details>
<summary><b>Signing in: header tokens and OAuth</b></summary>
<br>

The pictures here come from a weather server made for them, running on this computer.

**Header tokens.** Pick **Header token** under **Authentication** when you add a server, then put in the header's name and value. A server that needs more than one, such as a key and a team, gets a row for each with **Add header**. The values stay in this tab until it closes, and an inspector link names the headers without their values, so whoever opens it is asked for each.

<p align="center"><img src="docs/several-headers.png" alt="Adding https://weather.example/mcp with Header token picked under Authentication: two rows, X-Api-Key and X-Team, each with its value hidden and a button to remove it, and Add header below" width="440"></p>

**OAuth.** Most servers need nothing more than **Connect with OAuth (PKCE)**: the inspector finds the sign-in addresses from the server, registers itself as a client where the authorization server allows it, and sends you to sign in.

**An OAuth client made beforehand.** Some authorization servers do not register clients by themselves. The inspector says so, and **Open client settings** opens the fields for one you make there:

<p align="center"><img src="docs/diagram-oauth-client.svg" alt="OAuth client made beforehand: make a client on the authorization server, register the redirect address shown here, put in the client ID and scope in Client settings, then sign in and share, the secret staying out of links." width="820"></p>

1. Make a client on the authorization server, and register the redirect address shown under **Client settings** (it has a copy button) as its redirect.
2. Put in its client ID, and its scope and client secret if it has them.
3. Press **Connect with OAuth (PKCE)** again.

<p align="center"><img src="docs/oauth-client.png" alt="The OAuth part of Authentication: a note that this authorization server does not register clients by itself and to put in the client ID made there, Open client settings, the Client ID, Scope and Client secret fields, a line that the client ID and scope go in links and the secret never does, and the redirect address http://localhost:8787/ with its copy button" width="440"></p>

The client ID and scope are kept with the server and go into its inspector link, so whoever opens it uses the same client. A client secret is kept only until the tab closes and never goes into a link: whoever opens the link is asked for it. The client is used only with the authorization server it first signed in with: if the server later names another one, the sign-in stops and says so, and clearing the client ID and typing it again lets it go to the new one.

**Once it works.** Sign-in is one row under the server's line: **Sign-in**, with `signed in, until 2:32 PM` or the names of the headers you send. Open it to see which client the sign-in was made with, its scope and issuer, and the tokens, each shown only while you hold its eye. The row opens by itself when the server asks for a sign-in. **Sign out** clears the sign-in from this tab and asks the authorization server to revoke the tokens, then says whether it did: some servers cannot, and then a token works until it ends. When a tool needs a permission your sign-in lacks, or the sign-in ends while you work, the answer says so with a button to sign in, and what you typed in the tool is back afterwards (values under secret names are typed again). Nothing runs or signs in by itself.

</details>

<details>
<summary><b>What it covers: protocol, features, sign-in, discovery</b></summary>
<br>

- **Connection**: Streamable HTTP, both ways of speaking the protocol (revision 2026-07-28 with `server/discover` and no session, or the 2025 revisions with `initialize` and a session), found out by asking the server. The revision in use is shown, with a note when it is an earlier or older one. Ping, Reconnect, Disconnect, and [time limits](#connection-details) for each server
- **Features**: Tools, Prompts, Resources and resource templates, suggestions for prompt arguments and resource templates, paging, cancelling a running request (one with no answer or progress for 60 seconds, unless you set another limit, stops by itself, and says so; the time you take to answer a server's question does not count), answers with their text, images, audio, resource links and structured content, a tool's own screen under its answer ([MCP Apps](#tools-with-a-screen-mcp-apps)), [tool links](#tool-link-share-a-call-with-its-values) that open a tool with its values. Required fields are marked `*`, and a server's instructions show their first lines, with the rest a press away
- **Server to client**: notifications (list changes, progress, and logs on the 2025 revisions), resource subscriptions, elicitation (a form, or an `https` address, or `http` on your own computer, that the server asks you to open: it is shown whole first, and nothing is loaded from it until you press **Open**; a form field named like a password or token is flagged), sampling (a server's request for a model reply: you read its messages, system prompt and preferences, then write the reply or decline, [how](#when-a-server-asks-for-a-model-reply))
- **Authentication**: OAuth 2.1 with PKCE (dynamic client registration, a client ID metadata document when the page has one, or a client made beforehand with its client ID, scope and secret), or header tokens, as many as the server needs ([how](#signing-in-header-tokens-and-oauth)). An empty `Authorization` field starts as `Bearer <token>` when you enter it, with `<token>` selected to write over
- **Discovery**: search the [Official MCP Registry](https://registry.modelcontextprotocol.io), or pick from a prepared "Well known" list
- **Invisible characters**: when a tool, prompt or resource, or the server's instructions, hold characters nobody sees, a line says how many and where. Press it to see them, with hidden text spelled out.
- **Debug**: every HTTP request with the JSON-RPC messages it carried, as a list or a plain log, and the OAuth sign-in step by step (401, metadata, registration, PKCE, token, first request). When connecting fails, a notice says why, and **Show in Debug** opens the request behind it. Sign-in tokens, codes and verifiers are hidden ([more](#debug))
- **Kept in your browser**:
  - In localStorage: up to 10 servers you added and 10 you viewed, the OAuth clients registered for them or given beforehand (client ID and scope, never the secret) and what a sign-in under way needs to come back, the time limits you changed for a server, the words and kind of QR card you chose, the badge size and code (Markdown or HTML), and the AI app you picked last
  - In sessionStorage, until the tab closes: header and OAuth tokens, an OAuth client secret, and the app a connect link or the tool a tool link is waiting to open
  - In IndexedDB: the calls you ran with their answers, up to 50 per tool, prompt or resource. A very large answer is not kept. Values under names like `password` or `token` are hidden before a call is kept. **Clear history** removes the calls listed there, and removing a server removes all of its calls
- **Care**: a header or OAuth token, a client secret or a time limit never goes into an inspector or connect link, a link alone never starts an OAuth sign-in, a tool its server marks destructive runs on the second press, on a public page a link to a new address on your own computer or network waits for a press before connecting, and a server on `localhost` is never shared
- **Share and add to AI apps**: an **inspector link** that opens a server here ready to try, a **connect link** that tests it and then opens **Add to AI** on the app you name or the one they pick, each as a badge, a QR card or the link itself, and an **Add to AI** button for 44 AI apps (Claude Code, Codex CLI, Gemini CLI, VS Code, Cursor, LM Studio, Claude, ChatGPT and more), in one click where the app allows. The button is a standalone component for your own pages too ([more](#the-add-to-ai-button-in-your-own-page))

</details>

## Options

<details>
<summary><b>All options of mount() and the element</b></summary>
<br>

| Option                    | Default                                  |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `lang`                    | `'en'`                                   | Built-in text: `'en'` or `'ko'`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `ui`                      | `{}`                                     | Replace any string from `src/strings.js`, for example `{ ours: 'Our servers' }`.                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `servers`                 | `[]`                                     | Pinned servers, under **Featured servers**: a list of `{ key, name, url, desc?, icon?, counts?, examples?, timeouts? }`, or the address of a JSON file with that list (or `{ servers: [...] }`). `examples` are `{ tool, args, label }` chips that fill in a tool's form (`label` is a string or `{ en, ko }`), `counts` is `{ tools, prompts?, resources? }`. [`timeouts`](#show-what-your-page-needs) is below. For servers that need no sign-in: a pinned server has no sign-in button or token field.                            |
| `featured`                | built-in list                            | The servers behind **Well known** and **No auth needed**: the address of a `featured.json`, its object, or the array of servers (see below). Without it, the list that comes with this version. `false` turns them off, leaving **Recently updated** and search.                                                                                                                                                                                                                                                                     |
| `filters`                 | `known open recent`                      | The filter chips of the registry panel, in this order: `known` (Well known), `open` (No auth needed), `recent` (Recently updated), or chips of your own, `{ key, label, tag }` showing the servers of the featured list with that tag, or `{ key, label, ids }` showing those registry names. `label` is text or `{ en, ko }`, and `{ key: 'known', label }` renames a built-in one. The first chip is pressed at the start. An array, or names split by spaces in the attribute (`filters="open recent"`); `[]` leaves search only. |
| `registry`                | Official MCP Registry                    | Registry API base (default `https://registry.modelcontextprotocol.io/v0.1/servers`), or `false` to hide the registry panel, which also turns off `?r=` links and `featured`. Only with the default does the panel say **From the Official MCP Registry**, linked to it.                                                                                                                                                                                                                                                              |
| `layout`                  | `servers add mine recent registry`       | Which blocks show, in this order: `servers` (featured servers), `add` (the address form), `mine` (servers added by address), `recent` (recently viewed), `registry`. An array, or names split by spaces in the attribute (`layout="servers registry"`). A block left out does not show; the inspector still opens under the card pressed. Set when it mounts.                                                                                                                                                                        |
| `storagePrefix`           | `'mcpi'`                                 | Prefix of the inspector's keys in localStorage and sessionStorage, and of the IndexedDB database that keeps the calls (`<prefix>-history`). The AI app picked last and the QR card's choices always use `mcpi`.                                                                                                                                                                                                                                                                                                                      |
| `history`                 | `true`                                   | Keep the calls you run (tools, prompts, resource reads) and their answers in this browser, listed under the answer. `false` keeps none.                                                                                                                                                                                                                                                                                                                                                                                              |
| `clientInfo`              | `{ name: 'mcp-inspector-web', version }` | The client's name and version, sent to the server.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `oauth.clientName`        | `'MCP Inspector Web'`                    | `client_name` for dynamic client registration.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `oauth.clientMetadataUrl` | `null`                                   | A [client ID metadata document](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization) offered as `client_id`. Either a URL, or a map of page origin to URL, since its `redirect_uris` must match the page.                                                                                                                                                                                                                                                                                                   |
| `syncUrl`                 | `true`                                   | Put the server you open in the address bar (`?s=`, `?r=` or `?u=`, with `&oauth` or `&h=`), so the address is a link to it. One that `openFirst` opened is not put there. The query keys of [Link forms](#link-forms) and of an OAuth return (`code`, `state`, `error`, `error_description`, `error_uri`, `iss`) are the inspector's, so do not use them for your page, even with `false`. Others are left alone.                                                                                                                    |
| `pageUrl`                 | this page                                | The address that share links start with, when the page is reached under another address.                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `badgeBase`               | the package's `badges/`                  | A folder with badges of your own, shown and copied in place of the package's. It needs the same files: `try.svg`, `connect.svg` and `to/<client id>.svg`, each with a small one beside it (`try-small.svg`).                                                                                                                                                                                                                                                                                                                         |
| `addToAiUi`               | `{}`                                     | Replace any string of the **Add to AI** popup (see `src/add-to-ai-strings.js`).                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `debugUi`                 | `{}`                                     | Replace any string of the debugger (see `src/debug-strings.js`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `debugHelp`               | the [CORS guide](docs/cors.md)           | Where the debugger's **How to fix it on the server** links go, a section id added (`#blocked`, `#headers`, `#sign-in`, `#session-id`, `#https`, `#local`). `false` shows none.                                                                                                                                                                                                                                                                                                                                                       |
| `card`                    | `{}`                                     | What your site puts on the QR card: `{ site, logo, accent, mark }`. `site` and `logo` (an image on the same origin, or one that allows CORS) go at the top, `accent` colors it (one too light to scan on white gives way to the green), and `mark` is the word on the dokkaebi bangmangi in the middle of the QR code (default `MIW`; `''` leaves the QR plain).                                                                                                                                                                     |
| `cardUi`                  | `{}`                                     | Replace any string of the QR card (see `CARD_STRINGS` in `src/qr-card.js`), for example its headline: `{ hero: 'Ask our docs anything' }`. (`heroTo` on a connect link's card). `{name}` is filled in, and `{client}` on a connect link's card.                                                                                                                                                                                                                                                                                      |
| `holdPrivate`             | auto                                     | A link to an address on this computer or a private network (`?u=http://localhost:3000/mcp`) that is not one of your saved servers waits for a press before connecting. On by default on a public page, off on a page that is itself on this computer or a private network; `true` or `false` sets it.                                                                                                                                                                                                                                |
| `openFirst`               | `true`                                   | Keep one server open, which connects to it. On a visit with no link, that is the first of your `servers`. With a `featured` list of your own, or no `servers`, it is the first server of the first chip (when it lists the featured servers), or else the first in your lists. After you remove the open one, it is the first one left, or else that first featured server. `false` leaves nothing open until a card is pressed.                                                                                                     |
| `appFrame`                | `null`                                   | Opens tools' screens ([MCP Apps](https://github.com/modelcontextprotocol/ext-apps)) under their answers: the address of `mcp-app-frame.html`, a page in the package's `dist/` that you serve from your own site (not from a CDN, which serves it as text). Left out, a tool with a screen says it has one, and the server is not told the page opens screens. Serve it with the header in [Show what your page needs](#show-what-your-page-needs). The element takes it as the `app-frame` attribute, and `false` turns it off.      |
| `root`                    | `'mcpi'`                                 | Script tag entry only: the id of the element to mount on.                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

A page opened with `?u=example.com/mcp` adds and opens that server. See [Link forms](#link-forms) for every link form.

</details>

<a id="show-what-your-page-needs"></a>
<details>
<summary><b>Show what your page needs: your servers, blocks, chips and tools' screens</b></summary>
<br>

**Only your servers.** `layout` picks the blocks and their order. With `servers` alone, the page has your cards and the inspector, with no address form and no registry:

```js
mount(element, {
  servers: [{ key: 'docs', name: 'Our docs', url: 'https://example.com/mcp' }],
  layout: ['servers'],
})
```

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

`connect` is for the handshake (60000 milliseconds unless set), `request` for a request with no answer or progress (60000), and `total` for a whole request (`0`, no limit). People can change them for themselves under [Time limits](#connection-details), where **Back to defaults** goes back to yours.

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

</details>

<details>
<summary><b>Theme</b></summary>
<br>

Styles are scoped under `.mcpi`. Colors and fonts are custom properties (`--mcpi-ink`, `--mcpi-mute`, `--mcpi-rule`, `--mcpi-card`, `--mcpi-accent` and so on, see the top of `src/style.css`). Light and dark defaults are built in, and a host page that already defines `--ink`, `--rule`, `--accent` and the like is followed automatically. To set them yourself, set them on `:root .mcpi`, since the inspector does not take `--mcpi-*` from `:root` alone.

Light or dark goes by the page the inspector is on: on a dark page it is dark, whatever the visitor's computer is set to, and it follows a theme switch that changes a class or an attribute on an element around it. To choose yourself, put `data-mcpi-theme="light"` or `data-mcpi-theme="dark"` on the element you mount it in, or on the `<mcp-inspector>` tag. Take it off, and the page decides again.

</details>

<details>
<summary><b>featured.json: the "Well known" list</b></summary>
<br>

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

</details>

<a id="what-mcp-inspector-web-cannot-do"></a>

## Where it works

<p align="center"><img src="docs/diagram-which.svg" alt="If your MCP server is remote, speaks Streamable HTTP and allows browsers, use MCP Inspector Web: open the page or send a link. Otherwise (stdio, blocks browsers, or HTTP+SSE) use an inspector on your computer: Spring AI Playground or the official MCP Inspector." width="820"></p>

It runs in a browser tab with no proxy, so it reaches remote servers that allow browsers. For the rest, use an inspector you install.

<a id="when-you-hit-one-of-these"></a>

#### [Spring AI Playground](https://github.com/spring-ai-community/spring-ai-playground)

An open-source desktop app (Apache-2.0) for building and running MCP tools on your own computer, by the same author.

- **Inspect** any server with its own [MCP Inspector](https://spring-ai-community.github.io/spring-ai-playground/features/mcp-server/inspector/): Streamable HTTP, stdio or SSE, OAuth 2.1, roots, sampling and elicitation.
- **Build** tools in JavaScript, or start from bundled presets, and serve them from its own MCP server.
- **No pass, no run**: a tool reaches MCP clients only after it passes a test run, in a sandbox with a risk level and a person's approval for risky calls.
- **Try** them in chat with a local model (Ollama), or ship them as a standalone server in Docker.

#### [MCP Inspector](https://github.com/modelcontextprotocol/inspector) (official)

The reference tool, run with `npx @modelcontextprotocol/inspector`: a local page with a proxy, for stdio, HTTP+SSE and Streamable HTTP servers.

<details>
<summary><b>Not possible here, and why</b></summary>
<br>

The first three hold for any web page, and no setting can turn them off. The rest are features this inspector does not implement.

| Not possible here                                    | Why                                                                                                       |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| **stdio servers** (`npx …`, `uvx …`, a local binary) | A web page cannot start a process on your computer.                                                       |
| **Servers that do not allow CORS**                   | The browser blocks the request, or keeps the answer from the page. See below for what a server must send. |
| **Most `http://` servers**, from an `https` page     | Browsers block mixed content. Some allow an address on this computer (`localhost`).                       |
| **The older HTTP+SSE transport**                     | Not implemented: only Streamable HTTP.                                                                    |
| **Roots**                                            | Not declared, so a server that asks for them sees a client without them.                                  |

WebMCP (`navigator.modelContext`) is a different protocol and is not supported.

</details>

<a id="what-a-server-needs-to-be-reachable"></a>
<details>
<summary><b>What a server needs to be reachable</b></summary>
<br>

- Streamable HTTP over `https`. From an `https` page, `http` works at most for this computer (`http://localhost`). A server on your computer or a private network is reached from a page on the internet only once you allow it: Chrome asks once ([more](#a-server-on-your-own-computer))
- CORS: `Access-Control-Allow-Origin` for the page's origin, and `Access-Control-Allow-Headers` for the headers the browser sends:
  - always `Content-Type` and `Mcp-Protocol-Version`
  - `Authorization` for OAuth, or the name of your token header. Name it: `*` does not cover `Authorization`
  - on revision 2026-07-28, `Mcp-Method` and `Mcp-Name`
  - on a 2025 revision, `Mcp-Session-Id` and `Last-Event-ID`
- `Access-Control-Expose-Headers`: `Mcp-Session-Id` when a server on a 2025 revision uses sessions, and `WWW-Authenticate` for OAuth. The 401 answer needs the CORS headers too
- For OAuth, the metadata, registration and token endpoints must allow CORS too

[How to fix each failure, with an example](docs/cors.md).

When one is missing, the inspector says what the browser lets it know: that the address did not answer or does not allow this page, and at which OAuth step. The Debug tab shows the request.

</details>

## Feedback

Bug reports and ideas are what help most.

- **Bugs**: open an [issue](https://github.com/JM-Lab/mcp-inspector-web/issues/new/choose) with the server address (if public), what you did and what you saw.
- **Security problems**: not in a public issue; [SECURITY.md](SECURITY.md) says how to report them privately.
- **Ideas and questions**: start a thread in [Discussions](https://github.com/JM-Lab/mcp-inspector-web/discussions).
- **Pull requests are not accepted.** Send the idea or the bug itself and it is built from there; [CONTRIBUTING.md](CONTRIBUTING.md) says why. If you need a change now, fork it under the MIT license.

## License

[MIT](LICENSE) © 2026 Jemin Huh

The script tag bundle (`dist/mcp-inspector.js`) includes the MCP SDK and the packages it depends on. Their licenses are in `dist/THIRD-PARTY-LICENSES.txt`, written by `npm run build`.

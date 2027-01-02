# Contributing

Contributions are welcome. You may use AI to write them, as this project does, as long as you have read the change, understand it, and answer for it yourself. One person maintains it and decides what goes in. A change gets in most easily when it fits what the project is for, is small, and comes with its proof.

## What this project is for

MCP Inspector Web opens a remote MCP server in a browser tab, lets people run its tools and see every request, and hands the server on in one link. A change fits when it helps whoever opens such a link, or whoever builds a server. These stay as they are:

- **No install, no backend, no proxy, no tracking.** The page talks to the MCP server directly.
- **A token stays in the browser of the person who typed it.** No share link carries one, and Debug hides it unless they uncheck **Secret**.
- **Only what is final in MCP**: the core protocol and stable extensions. Drafts and experiments wait.
- **Small.** No new runtime dependency, and no feature only because another inspector has it.

## What you can send

| What | How |
| --- | --- |
| A bug fix, also for one server or one browser | Open a pull request, with a test that fails before the fix and passes after it |
| A new AI app in **Add to AI**, or a setup that changed | Open a pull request, with a link to the app's own documentation. Say that you added a server to the app that way yourself |
| Safer code: a stricter check, a secret that is not hidden yet | Open a pull request, with a test. **If someone could use the problem today, report it privately first** ([SECURITY.md](SECURITY.md)): no public issue or pull request |
| A translation, also into a new language, or a mistake in the documentation | Open a pull request |
| A new feature, option or dependency, a changed screen, or a change that stores, sends or shows more than now | Ask first, in [Discussions](https://github.com/JM-Lab/mcp-inspector-web/discussions/categories/ideas). When it fits, it gets an issue labeled `accepted`, and then a pull request with `Closes #` and its number in the text is welcome |
| More than 300 changed lines (tests, translations and documentation not counted), or a change in `.github`, `package.json` or `package-lock.json` | Ask first, the same way |
| Reformatting, renaming or rewriting that changes nothing for a user, the version, and `CHANGELOG.md`, which the maintainer writes | Not taken |

An idea or a bug report alone helps as much as code: it is often built here from your words.

## What every pull request needs

1. **One change**, sent to `main`, and one open pull request at a time. The maintainer may move it to the branch of the next version.
2. **All checks pass** on Node.js 26 with Chrome installed: `npm test`, `npm run typecheck`, `npm run format:check`, `npm run lint` and `npm run build`.
3. **A test** when code changes: a unit test, and a browser test when the page shows the change.
4. **A picture** when the screen changes. New words on the screen go in `src/strings.js`, or in the table that the part you change uses (`*-strings.js`, `qr-card.js`). If you do not write Korean, put the English in its place and say so.
5. **Your own words**: what changed, why, and how you checked it.

## Code written with AI

- You have read the change, you understand it, and you answer the review yourself.
- Point your agent at [AGENTS.md](AGENTS.md) before it writes anything.
- A pull request that an agent opened and no person checked is closed.
- In a bug report, write what you did and saw. What the AI thinks is the cause goes apart from that.

## What happens then

- A check closes a pull request that has to ask first for its size or for the files it changes, when it names no `accepted` issue. It says which, and you can send it again once that is settled.
- The maintainer has the last word: it may be merged, changed, rebuilt another way, or declined. When your work is rebuilt, the commit names you with `Co-authored-by`. A no is about what the project is for, not about you.
- This is one person's spare time, so an answer can take a while.

By opening a pull request you confirm that you may submit the change under the [MIT license](LICENSE), and that you are responsible for it, whoever or whatever wrote it.

## Bugs: open an issue

Use the [bug report form](https://github.com/JM-Lab/mcp-inspector-web/issues/new/choose). The most useful reports have:

- The server address, if it is public (otherwise, what kind of server and transport it is)
- What you did, what you expected, and what you saw
- The browser and version
- What the **Debug** tab shows: press its copy button, and read it before you post it (tokens are hidden, but not a header value you unchecked **Secret** for). Also any errors in the browser console

If a server cannot be reached, check [what a server needs to be reachable](README.md#what-a-server-needs-to-be-reachable) first. A server that does not allow CORS cannot be reached from any web page, and that is not a bug here.

## Ideas and questions: use Discussions

Feature ideas, questions and "how do I" go to [Discussions](https://github.com/JM-Lab/mcp-inspector-web/discussions), not issues: **Q&A** for questions, **Ideas** for features, **Show and tell** for a server or page you opened or shared with it.

## Code style

- Node.js 26 (`.nvmrc`) runs the build and the tests, here and in CI. `npx mcp-inspector-web` itself needs only 22.18.
- Layout is Prettier's (160 columns, no semicolons, single quotes): `npm run format` applies it, and CI checks it.
- ESLint catches mistakes the layout cannot show (unused names, `==`, `var`, undefined globals) and one-letter names (only `i` and `j` for loops, `_` for an unused value, and `h`, the element helper): `npm run lint`, also checked in CI.
- CodeQL looks for security mistakes in every change, and once a week.
- Names say what a thing is or does, so the code reads without comments. A comment is kept only for why something is done a way that is not obvious.
- No em dash, en dash or middle dot anywhere, in code, strings or docs: a test keeps them out.
- Every change comes with its tests: unit tests, and a browser test when the page shows it.

## Security

[SECURITY.md](SECURITY.md) says how to report a security problem.

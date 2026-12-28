# Contributing

Thanks for taking a look. This project is kept small and is maintained by one person, so it works a little differently from most open source projects.

## Bugs: open an issue

Use the [bug report form](https://github.com/JM-Lab/mcp-inspector-web/issues/new/choose). The most useful reports have:

- The server address, if it is public (otherwise, what kind of server and transport it is)
- What you did, what you expected, and what you saw
- The browser and version
- What the **Debug** tab shows: press its copy button (tokens are already hidden), and any errors in the browser console

If a server cannot be reached, check [what a server needs to be reachable](README.md#what-a-server-needs-to-be-reachable) first. A server that does not allow CORS cannot be reached from any web page, and that is not a bug here.

## Ideas and questions: use Discussions

Feature ideas, questions and "how do I" go to [Discussions](https://github.com/JM-Lab/mcp-inspector-web/discussions), not issues: **Q&A** for questions, **Ideas** for features, **Show and tell** for a server or page you opened or shared with it.

## Pull requests are not accepted

Pull requests are closed automatically. This is not about the quality of anyone's work. This project is built with AI tools by its maintainer, so a good idea is quicker to build here than to review, merge and keep someone else's code, and keeping every change in one hand keeps the code small and its direction consistent.

So the most useful thing you can send is the idea or the bug itself: it will be built from there. If you need a change now, the MIT license lets you fork it and change anything.

## Code style

For forks, and for reading the code:

- Node.js 26 (`.nvmrc`) runs the build and the tests, here and in CI. `npx mcp-inspector-web` itself needs only 22.18.
- Layout is Prettier's (160 columns, no semicolons, single quotes): `npm run format` applies it, and CI checks it.
- ESLint catches mistakes the layout cannot show (unused names, `==`, `var`, undefined globals) and one-letter names (only `i` and `j` for loops, `_` for an unused value, and `h`, the element helper): `npm run lint`, also checked in CI.
- CodeQL looks for security mistakes in every change, and once a week.
- Names say what a thing is or does, so the code reads without comments. A comment is kept only for why something is done a way that is not obvious.
- No em dash, en dash or middle dot anywhere, in code, strings or docs: a test keeps them out.
- Every change comes with its tests: unit tests, and a browser test when the page shows it.

## Security

[SECURITY.md](SECURITY.md) says how to report a security problem.

# AGENTS.md

Rules for AI agents that work in this repository. People: see [CONTRIBUTING.md](CONTRIBUTING.md).

## Before you write

- Read CONTRIBUTING.md: what the project is for, what can be sent right away, and what needs an issue labeled `accepted` first. When the task needs one and has none, stop and tell your user.
- A security problem that someone could use today is reported privately ([SECURITY.md](SECURITY.md)). Do not write it into an issue, a pull request or a commit.
- Do not open an issue or a pull request by yourself. A person reads the change and sends it.

## What stays as it is

- No install, no backend, no proxy, no tracking: everything runs in the browser tab.
- No token in a share link, and none shown in Debug unless the person unchecked **Secret** for it. Do not weaken a check that keeps it so, nor its test.
- A server that does not allow CORS cannot be reached from a web page. Do not work around it.
- Do not add options, dependencies or abstractions that the task does not ask for.

## Code

- Follow the code style in CONTRIBUTING.md. Copy the way the file around your change does it.
- Every change of the code comes with its tests: a unit test, and a browser test when the page shows it. A bug fix has a test that fails without the fix.
- Words on the screen live in `src/strings.js`, `src/debug-strings.js`, `src/add-to-ai-strings.js` and, for the QR card, `src/qr-card.js`, in English and in Korean.
- A new AI app goes in `src/add-to-ai-clients.js`. Then `npm run brand` draws its badges, and the README lists it.
- Unless the maintainer asks for it, do not touch the version, `CHANGELOG.md`, `dist/`, or `src/featured-list.js` (`npm run featured` writes it).

## Checks

On Node.js 26 (`.nvmrc`), with Chrome installed: `npm test`, `npm run typecheck`, `npm run format:check`, `npm run lint` and `npm run build`. All must pass.

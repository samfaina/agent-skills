# kitbag

A tiny library of string, number and date helpers, with a command line. No dependencies.

## Commands

- `npm test` runs every test with `node --test`. Needs Node 22 or later. There is nothing to install.
- `node --test test/<module>.test.js` runs one test file.

## Layout

- `src/strings.js`, `src/numbers.js` and `src/dates.js` hold the helpers, one module per kind.
- `src/index.js` re-exports every helper. Every public function is a named export there.
- `src/cli.js` is the `kitbag` command line.
- One test file per module, `test/<module>.test.js`, using `node:test` and `node:assert/strict`.

## Agent docs

- Issue tracker: `docs/agents/issue-tracker.md`
- Triage labels: `docs/agents/triage-labels.md`
- Releases: `docs/releasing.md`

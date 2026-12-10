# Contributing

safebump is a Node 18+ TypeScript project. The test suite does not use the network. It feeds fixture declaration files straight into `analyzePackage`.

## Setup

```bash
npm ci
npm test
```

`npm test` compiles `src/` to `build/` with `tsc`, bundles `dist/safebump.cjs`, then runs `node --test test/*.test.mjs`.

Run a single test by name:

```bash
npm run build
node --test --test-name-pattern "differential" test/api.test.mjs
```

The CLI against a real package needs network access and is not part of `npm test`:

```bash
node dist/safebump.cjs --help
node dist/safebump.cjs api-diff chalk 4.1.2 5.4.1
```

## Layout

```
src/            TypeScript source. This is what you edit.
build/          tsc output. Gitignored. The tests import it.
dist/           esbuild bundle and TypeScript lib.*.d.ts. Committed.
scripts/bundle.mjs
test/api.test.mjs
test/fixtures/  acme-lib v1, acme-lib v2, and a tiny project that uses both
action.yml      composite action, calls dist/safebump.cjs
```

`build/` is an ES module emit (`NodeNext`). `dist/safebump.cjs` is CommonJS. Keep both working: the tests never load the bundle, and the Action never loads `build/`.

After a change to `src/`, run `npm test` and commit the resulting `dist/` when it changes. CI on Ubuntu with Node 22 runs `git diff --exit-code -- dist` and fails when the bundle is stale.

## Fixtures

`test/fixtures/lib-v1` and `lib-v2` are declaration-only packages named `acme-lib`. v2 removes `legacyHelper`, `Store#flush`, `Client#close`, and `untouchedRemoved`. It makes the `Store` constructor and `connect` require one more argument. It adds `brandNew`. `format` gains an optional parameter, which must not be reported.

`test/fixtures/project/src/app.ts` hits every breaking change except `untouchedRemoved`. `src/safe.js` must produce no finding. The type-check test expects `client.close()` at `src/app.ts:5` to come from `source: "typecheck"`, because the usage scanner cannot follow a value returned from `connect()`.

Add a case by extending those declarations and `app.ts`, then assert the `file:line` list in `test/api.test.mjs`. Pass `typecheck: false` when the assertion is about the API scan alone. The two scans disagree on purpose: the API scan names symbols, the type-check catches uses the scanner cannot attribute.

## Conventions

- TypeScript is strict. Do not add `any` to silence a checker error unless the value really is unstructured JSON from `npm` or a lockfile. Those spots in `src/fetch.ts` and `src/pr.ts` are already annotated.
- Public report fields are part of the JSON output the Action parses. Renaming `verdict` or `packages` breaks `action.yml`.
- The Markdown report must keep the `<!-- safebump-report -->` marker on the first line. The Action finds its previous comment with that string.
- Exit codes stay `0`, `1`, and `2` as documented in `docs/cli.md`. Do not use exit code 1 for a breaking upgrade. Exit code 1 means safebump failed.
- Shell out through `run` / `tryRun` in `src/util.ts`. On Windows those calls go through `cmd.exe`, which `npm` needs there.

## CI

`.github/workflows/ci.yml` runs on push and pull request:

| OS | Node |
|---|---|
| `ubuntu-latest`, `macos-latest`, `windows-latest` | 18, 20, 22 |

The dist freshness check runs once, on Ubuntu with Node 22.

## Docs

User-facing behavior is described in `README.md`. The reference is `docs/architecture.md`, `docs/cli.md`, and `docs/github-action.md`. Update those when a flag, a verdict, a change kind, or an action input changes.

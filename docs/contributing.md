# Contributing

Contributions are welcome: bug reports, fixes, new fixtures, and documentation. safebump is developed and maintained by [Ismail Mouyahada](https://github.com/ghostland-dev).

## How to contribute

1. Open an [issue](https://github.com/ghostland-dev/safebump/issues) for a bug or a proposal. For a wrong verdict, include the package name, both versions, and the line of your code that was misjudged.
2. Fork the repository and create a branch from `master`.
3. Make the change, add or extend a fixture test that covers it, and run `npm test`.
4. Commit the regenerated `dist/` when `src/` changed.
5. Open a [pull request](https://github.com/ghostland-dev/safebump/pulls). CI runs the suite on Ubuntu, macOS, and Windows.

safebump is a Node 18+ TypeScript project. The test suite does not use the network. It feeds fixture declaration files straight into `analyzePackage`.

## Setup

```bash
npm ci
npm test
```

`npm test` compiles `src/` to `build/` with `tsc`, bundles `dist/safebump.cjs`, then runs `node --test test/api.test.mjs`. The test file is named explicitly: Node 18 and 20 do not expand a glob themselves, and `npm` on Windows does not either. Add a new test file to the `test` script in `package.json`.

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

Preview this documentation site:

```bash
pip install -r requirements-docs.txt
mkdocs serve
```

## Layout

```text
src/                  TypeScript source. This is what you edit.
build/                tsc output. Gitignored. The tests import it.
dist/                 esbuild bundle and TypeScript lib.*.d.ts. Committed.
docs/                 Markdown source for the GitHub Pages site.
mkdocs.yml            Site configuration.
scripts/bundle.mjs
test/api.test.mjs
test/fixtures/        acme-lib v1, acme-lib v2, and a tiny project that uses both
action.yml            composite action, calls dist/safebump.cjs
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
- Exit codes stay `0`, `1`, and `2` as documented in the [CLI](cli.md) page. Do not use exit code 1 for a breaking upgrade. Exit code 1 means safebump failed.
- Shell out through `run` / `tryRun` in `src/util.ts`. On Windows those calls go through `cmd.exe`, which `npm` needs there.

## CI

`.github/workflows/ci.yml` runs on push and pull request:

| OS | Node |
|---|---|
| `ubuntu-latest`, `macos-latest`, `windows-latest` | 18, 20, 22 |

The dist freshness check runs once, on Ubuntu with Node 22. The same workflow builds this site with `mkdocs build --strict`.

`.github/workflows/pages.yml` publishes the site to GitHub Pages on pushes to `master` that touch `docs/`, `mkdocs.yml`, or `requirements-docs.txt`. The repository setting **Settings → Pages → Build and deployment → Source: GitHub Actions** has to be selected once. The published URL is `https://ghostland-dev.github.io/safebump/`.

## Docs

User-facing behavior is the home page. The reference is [Architecture](architecture.md), [CLI](cli.md), and [GitHub Action](github-action.md). Update those pages when a flag, a verdict, a change kind, or an action input changes. `mkdocs build --strict` fails the build on a broken link.

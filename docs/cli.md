# CLI

The bin is `safebump`, resolved to `dist/safebump.cjs`. Node 18.17 or newer is required, because that is the engine declared in `package.json` and the bundle target.

```bash
npx safebump <package> [--to <version>] [--from <version>]
npx safebump pr [--base <git-ref>]
npx safebump api-diff <package> <from> <to>
```

`safebump --help` prints the usage and exits 0. `safebump --version` prints `0.1.0`. Invoking the bin with no arguments prints the usage and exits 1.

## Check one package

```bash
npx safebump chalk --to 5
npx safebump uuid --from 8.3.2 --to 11.1.1 --dir packages/app
```

`--from` defaults to the installed version, then the lockfile version, then the declared range. `--to` defaults to `latest`. Both accept an exact version, a range, or a dist-tag. The command needs network access unless both versions are already in the on-disk cache.

`--dir` is the directory that contains the `package.json` of the project being scanned. It defaults to the current directory. Paths passed to `--src` are resolved from that directory. Repeat `--src` to scan a subset of the tree:

```bash
npx safebump chalk --to 5 --src src --src scripts
```

`--no-typecheck` skips the second compile. Removals and arity breaks are still reported. Signature and type changes that only the compiler would see are not.

`--strict` makes a `review` verdict exit 2, same as `breaking`. Without it, `review` exits 0.

## Check the current branch

```bash
npx safebump pr
npx safebump pr --base origin/main --format markdown
```

This reads `package.json` and `package-lock.json` from the base ref and from the working tree. The base ref defaults to `$GITHUB_BASE_REF` (as `origin/<ref>`), then `origin/main`, `origin/master`, `main`, `master`. The ref must already exist locally. In GitHub Actions the workflow fetches it before invoking the CLI. See [GitHub Action](github-action.md).

When no dependency version changed, the text report is `safebump: no dependency upgrade to check.` and the exit code is 0.

## API diff only

```bash
npx safebump api-diff chalk 4.1.2 5.4.1
npx safebump api-diff chalk 4.1.2 5.4.1 --format json
```

This prints the API changes and does not read your source. JSON output is `{ name, from, to, changes, added }`. Each change is `{ key, kind, severity, message, before?, after? }`. The command exits 0 after a successful diff. It exits 1 when an argument is missing, a version does not resolve, or either side has no typings.

## Output

| Flag | Effect |
|---|---|
| `--format text` | Default. Human-readable, colored on a TTY. |
| `--format markdown` | PR comment body, including the `<!-- safebump-report -->` marker. |
| `--format json` | `{ verdict, packages }` as described in [Architecture](architecture.md#report-formats). |
| `--output <file>` | Also write a file. With `--format text`, the file is Markdown. With the other formats, the file matches stdout. |
| `--json-output <file>` | Also write the JSON report, whatever `--format` is. |
| `-v`, `--verbose` | Trace version resolution, fetches, and the type-check on stderr. |

While `--format` is `text`, progress lines (`checking <name> <from> → <to>…`) go to stderr so they do not mix with a redirected report.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | Nothing to check, `safe`, `review` without `--strict`, or `unknown` |
| 2 | At least one package is `breaking`, or `review` with `--strict` |
| 1 | safebump failed before it could judge the upgrade |

`unknown` does not change the exit code. A run whose every package is `unknown` still exits 0, and so does a run that mixes `unknown` with `safe`. In that mixed case the top-level verdict is `safe`; the per-package verdict stays `unknown` and the note is still in the report. Read `packages[].verdict` in the JSON when a caller has to tell those apart. The top-level `verdict` is `unknown` only when every package is `unknown`.

## Examples

Fixture-equivalent scan, the case covered by `test/api.test.mjs`. Given a project that imports `legacyHelper`, calls `connect` with one argument, constructs `Store` with no name, and calls `store.flush()`:

```text
acme-lib 1.0.0 → 2.0.0  ❌ Breaking: your code will break
  2 file(s) scanned · N usage(s) · M API change(s), 1 addition(s) · type-checked with tsconfig.json
  BREAKS  src/app.ts:1   legacyHelper was removed
  BREAKS  src/app.ts:3   called with 1 argument(s): connect() now requires at least 2 argument(s)
  BREAKS  src/app.ts:5   new type error TS… 
  BREAKS  src/app.ts:7   legacyHelper was removed
  BREAKS  src/app.ts:9   called with 0 argument(s): new Store() now requires at least 1 argument(s)
  BREAKS  src/app.ts:11  Store#flush was removed
```

`src/safe.js` imports nothing that changed, so it does not appear. `client.close()` is the line the API scan cannot attribute, because `client` is a return value. The differential type-check reports it.

A package whose public API moved but whose used surface did not:

```text
uuid 8.3.2 → 11.1.1  ✅ Safe: no change touches your code
```

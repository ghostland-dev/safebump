# Architecture

safebump is a local static analyzer. It compares the public TypeScript API of two versions of one npm package, finds the call sites in your project that touch a changed symbol, then type-checks the project twice and keeps only the diagnostics that the upgrade introduces.

Nothing is uploaded. There is no account and no hosted service. The GitHub Action is a thin wrapper around the same CLI.

## Pipeline

```
package.json / lockfile
        │
        ▼
  resolve versions          exact version, range, dist-tag, or "latest"
        │
        ▼
  fetch both tarballs       npm pack, cached on disk
        │
        ▼
  locate typings            bundled .d.ts, otherwise @types/*
        │
        ├──────────────────────────────┐
        ▼                              ▼
  extract API surface            scan your sources
  (typescript compiler API)      imports, require, new, calls
        │                              │
        ▼                              │
  diff the two surfaces                │
        │                              │
        └──────────► match call sites ◄┘
                          │
                          ▼
              differential type-check
              (old typings, then new typings)
                          │
                          ▼
                    verdict + report
```

`analyzePackage` in `src/analyze.ts` owns this sequence. The CLI (`src/cli.ts`) only parses arguments, resolves which upgrades to check, prints the report, and maps the verdict to an exit code.

## Modules

| Module | Responsibility |
|---|---|
| `src/cli.ts` | Argument parsing, the three commands, exit codes |
| `src/pr.ts` | Diff `package.json` and `package-lock.json` against a git ref |
| `src/fetch.ts` | Version resolution, `npm pack`, typings discovery, on-disk cache |
| `src/api.ts` | Turn a `.d.ts` entry into a flat API surface |
| `src/diff.ts` | Classify what changed between two surfaces |
| `src/usage.ts` | Find imports and call sites in `.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs` |
| `src/typecheck.ts` | Type-check the project twice and keep new diagnostics |
| `src/analyze.ts` | Join the API diff, the call sites, and the type-check into one report |
| `src/report.ts` | Text, Markdown, and JSON renderers |
| `src/util.ts` | `npm` / `git` / `tar` subprocesses, JSON helpers, verbose logging |
| `scripts/bundle.mjs` | esbuild bundle plus the TypeScript `lib.*.d.ts` files the compiler needs at runtime |

Tests import the `tsc` emit in `build/`. The published bin and the Action use `dist/safebump.cjs`, a single CommonJS file with no runtime dependencies. `build/` is gitignored. `dist/` is committed so the Action can run without an install step of its own.

## Version resolution

`resolveVersion` (`src/fetch.ts`) returns the string unchanged when it is already an exact `major.minor.patch` version, including a prerelease or build metadata. Anything else (`^4.0.0`, `latest`, `next`) is sent to `npm view <name>@<range> version --json`. When npm returns an array, the last entry is used.

`currentVersion` (`src/pr.ts`) looks up the starting version in this order:

1. `node_modules/<name>/package.json`
2. `package-lock.json` (`packages["node_modules/<name>"].version`, then the lockfile v1 `dependencies` map)
3. the range declared in `package.json`, resolved with `npm view`

## Fetching typings

Tarballs are cached under `node_modules/.cache/safebump/` when `node_modules` exists, and under the OS temp directory otherwise. A cache hit is a directory that already contains `package.json`.

`npm pack --json` writes the tarball into a temporary directory. The archive is extracted with `tar` and renamed to `<encoded-name>@<version>`. Scoped names are encoded by replacing `/` with `__`.

Typings are resolved in this order:

1. The `types` condition inside `package.json` `"exports"` (the `"."` entry, then `types`, `import`, `require`, `node`, `default`).
2. `types`, `typings`, then `main`, then `index`.
3. A JavaScript path is rewritten to the sibling declaration (`foo.js` → `foo.d.ts`, `foo.cjs` → `foo.d.cts`, `foo.mjs` → `foo.d.mts`). A directory is accepted when it contains `index.d.ts`.
4. If the package ships no declarations and its name does not already start with `@types/`, DefinitelyTyped is tried. `@foo/bar` maps to `@types/foo__bar`. The lookup tries `~<major>.<minor>.0` first, then `^<major>.0.0`.

If either side has no typings, the package verdict is `unknown` and the report explains why. The rest of the run continues.

## API surface

`extractApi` builds a TypeScript program from the declaration entry and walks `checker.getExportsOfModule`. An `export =` binding is recorded as `default`. Each export becomes one `ApiEntry`:

| Field | Meaning |
|---|---|
| `kind` | `function`, `class`, `interface`, `type`, `variable`, `enum`, `namespace`, `member`, or `unknown` |
| `isValue` | The symbol exists at runtime. A type-only export is `false`. |
| `type` | `typeToString` of the value, or of the declared type for a type alias |
| `call` | Call signatures: parameter name, optional, rest, type, and the return type |
| `construct` | Construct signatures, same shape |
| `optional` | Set on members declared with `?` |

Keys are flat strings:

| Key | What it names |
|---|---|
| `connect` | A top-level export |
| `connect.options` | A property of a value export |
| `Store#flush` | An instance member (`#` separates the type from the member) |
| `default` | `export default` or `export =` |
| `default.keyword` | A property of the default / `export =` value |

Members that come only from the TypeScript default library (`String.prototype` and the rest) are dropped, and so are compiler-internal names starting with `__@`. `prototype` itself is not recorded. Properties are walked one level down from each export; nested objects beyond that are not separate keys.

## API diff

`diffApi` walks every key of the old surface. A key that exists only under the other module style is treated as the same symbol: `foo` matches `default.foo`, and the reverse. That is what keeps `require("x").foo` and `import { foo } from "x"` equivalent across a CommonJS / ESM packaging change.

| Kind | Severity | When |
|---|---|---|
| `removed` | breaking | The key is absent from the new surface, including the `default.` alias |
| `no-longer-value` | breaking | A runtime value became type-only |
| `no-longer-callable` | breaking | The old call signatures disappeared |
| `no-longer-constructable` | breaking | The old construct signatures disappeared |
| `arity` | breaking | Some argument count that the old signatures accepted is rejected by the new ones |
| `signature` | warning | Parameter or return types changed and the old signature is not covered by a wider new one |
| `type` | warning | A non-callable value's type string changed |
| `became-required` | warning | An optional member is now required |
| `kind` | warning | The export kind changed, except `function` ↔ `variable` |

Adding an optional parameter does not change the set of accepted argument counts, so it is not reported. A new signature covers an old one when it has at least as many parameters, its minimum arity is not higher, each parameter type is the same or wider, and the return type is unchanged. A parameter type is wider when the new type is `any` or `unknown`, or when it is a union that contains the old type. A changed return type still counts as covered when the old return type was already `any` or `unknown`.

Keys present only on the new surface are listed in `added`. They do not affect the verdict. A removed parent suppresses the removed children in the "untouched" list, so a deleted class is not also reported as dozens of deleted methods.

## Call sites

`listSourceFiles` walks the project, or the paths passed to `--src`. It skips `node_modules`, `dist`, `build`, `out`, `coverage`, `.git`, and other dot-directories, and it skips `.d.ts` files.

`scanFile` returns immediately when the package name does not appear in the file text. The first pass records bindings:

- `import x from "pkg"`, `import { a as b } from "pkg"`, `import * as ns from "pkg"`
- `import x = require("pkg")`
- `const x = require("pkg")`, `const { a } = require("pkg")`, `const a = require("pkg").a`
- dynamic `import("pkg")` and `await import("pkg")` in the same positions

The specifier must be exactly the package name. Deep imports (`"pkg/path"`) are not tracked.

The second pass resolves identifiers back to those bindings and classifies each use:

| `via` | Meaning |
|---|---|
| `import` | The binding itself |
| `ref` | A mention that is not a call or a construction |
| `call` | A call. `args` is the argument count, or omitted when the call uses a spread |
| `new` | A construction. A `const x = new Foo()` also records `x` as an instance of `Foo`, so `x.flush()` maps to `Foo#flush` |
| `type` | A type position (`Foo` in `: Foo` or `implements Foo`) |

Property access is followed two segments deep (`ns.foo.bar`). Further segments are ignored. Instance tracking follows a direct `const` binding of a `new` expression only; a value returned from a function is not tracked that way. The differential type-check is what reports `client.close()` when `client` comes from `connect()`.

## Matching

For each usage, `matchUsages` picks the first candidate key that exists on the old surface and applies every change recorded for that key.

- `removed` is reported on the highest removed ancestor, so a call to `Foo.bar` says `` `Foo` was removed `` when `Foo` itself is gone.
- `arity` is breaking only when this call's argument count was accepted before and is rejected now. A spread becomes a warning, because the count is unknown. A change to call signatures is ignored for a `new` expression, and the reverse.
- `no-longer-callable` applies only to calls. `no-longer-constructable` applies only to `new`. `no-longer-value` does not apply in type position. A `signature` change is not attached to the import line itself.

Findings are deduplicated on `file:line:message`.

## Differential type-check

`differentialTypecheck` reads `tsconfig.json`, or `jsconfig.json` if there is no `tsconfig.json`. It compiles the project twice. Both programs get `paths` entries that point the package name, and `<name>/*`, at the typings under test. `baseUrl` is set to the config directory when the project did not already have one, because `paths` is ignored without it. `skipLibCheck` is forced on. Emit, incremental build, and composite build are turned off.

Diagnostics are kept only when the file sits inside the project and outside `node_modules`. A diagnostic is reported when the same `file:line:code` triple is present with the new typings and absent with the old ones. Projects that already fail type-checking still get a signal: pre-existing errors show up on both sides and are discarded.

When the type-check runs, heuristic warnings of kind `signature`, `type`, `became-required`, and `kind` are dropped. The compiler result replaces them. Removals and arity breaks from the API scan stay, because they name the symbol in plain language. A type-check diagnostic on a line that already has a breaking API finding is not added a second time.

There is no `tsconfig` and nothing to type-check when the project is plain JavaScript without a `jsconfig.json`. The API scan still runs.

## Verdicts

| Verdict | Condition |
|---|---|
| `breaking` | At least one finding has severity `breaking` |
| `review` | Findings exist and none of them are breaking |
| `safe` | Typings were read, and no finding was produced |
| `unknown` | Typings are missing, the export surface was empty, or that package threw |

`overall` reduces a list of package reports in the same order: any `breaking` wins, then any `review`, then `unknown` when every package is `unknown`, otherwise `safe`.

Exit codes, printed by the CLI after the report:

| Code | Meaning |
|---|---|
| `0` | `safe`, or `review` without `--strict`, or `unknown` |
| `2` | `breaking`, or `review` when `--strict` is set |
| `1` | safebump itself failed (bad arguments, git ref missing, npm failure that escapes a per-package `try`) |

A per-package exception becomes an `unknown` report with the error message in `notes`. It does not abort the other packages and it does not exit `1`.

## Pull request mode

`safebump pr` asks git for the base `package.json` and `package-lock.json`, then compares them with the working tree.

`resolveBaseRef` tries, in order: the `--base` argument, `origin/<--base>`, then `$GITHUB_BASE_REF` as `origin/<ref>`, `origin/main`, `origin/master`, `main`, and `master`. The first ref that `git rev-parse --verify` accepts is used.

A dependency is a bump when it exists on both sides, the range is not a `file:`, `link:`, `workspace:`, `git:`, `github:`, or `http(s):` specifier, and the resolved versions differ. Lockfile versions win over ranges. When both lockfiles name the same version, the dependency is skipped even if the written range changed. A dependency that exists only on the head side is ignored: safebump checks upgrades, not newly added packages.

Only the npm lockfile is read. pnpm and Yarn projects fall back to the ranges in `package.json`.

## Report formats

`toText` is the default. Colors are emitted only when stdout is a TTY. Breaking findings are tagged `BREAKS`, warnings `REVIEW`. Untouched breaking API changes are counted, not listed.

`toMarkdown` starts with the HTML comment `<!-- safebump-report -->`. The Action uses that marker to update the existing comment instead of posting a new one. The body is a summary table, then per-package sections. Untouched breaks are inside a `<details>` block, capped at 50 entries. `--output` writes Markdown when the stdout format is `text`, and writes the stdout format otherwise.

`toJson` is one object:

```json
{
  "verdict": "breaking",
  "packages": [
    {
      "name": "acme-lib",
      "from": "1.0.0",
      "to": "2.0.0",
      "verdict": "breaking",
      "typesFrom": "bundled",
      "typesTo": "bundled",
      "findings": [],
      "untouched": [],
      "apiChanges": 0,
      "added": 0,
      "filesScanned": 0,
      "usagesFound": 0,
      "typechecked": "tsconfig.json",
      "notes": []
    }
  ]
}
```

Each finding is `{ severity, file, line, message, code, detail, source, kind }`. `source` is `api` or `typecheck`. `code` is the source line. `detail` is the before / after signature when the diff recorded one.

## Bundle

`scripts/bundle.mjs` deletes `dist/`, bundles `src/cli.ts` with esbuild to `dist/safebump.cjs` (CommonJS, target Node 18, shebang, no legal comments), then copies every `lib.*.d.ts` from the installed TypeScript package next to the bundle. The compiler looks for those libs beside the `typescript` implementation, which is inside the bundle, so they have to ship in `dist/`. The file is marked executable.

`npm test` runs `tsc` and the bundle, then `node --test test/api.test.mjs`. The tests call `analyzePackage` with fixture typings and never touch the network. CI runs that on Ubuntu, macOS, and Windows, for Node 18, 20, and 22, and on Ubuntu + Node 22 it fails if `dist/` drifted from the committed bundle.

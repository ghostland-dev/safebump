![safebump logo](assets/logo.svg){ .sb-logo width="88" height="88" }

<p class="sb-kicker">Dependency upgrades</p>

# safebump

**Will this dependency upgrade break *your* code?** safebump answers before you merge, line by line.

Dependabot and Renovate open the pull requests. safebump tells you which ones are safe to merge, and for the others it shows the lines of your code that the upgrade breaks.

<div class="grid cards" markdown>

-   :material-shield-check:{ .lg .middle } __Safe to merge__

    ---

    A major bump can carry dozens of breaking changes. Most of them never touch your code. Those upgrades come back as safe.

-   :material-source-branch:{ .lg .middle } __The lines that break__

    ---

    Removed exports, changed arity, and new type errors are reported on the file and line that use them.

-   :material-server-off:{ .lg .middle } __Local only__

    ---

    No account and no hosted service. The CLI and the GitHub Action run the same analysis on your machine or in CI.

</div>

```text
$ npx safebump chalk --to 5

chalk 4.1.2 → 5.4.1  ❌ Breaking: your code will break
  2 file(s) scanned · 3 usage(s) · 144 API change(s), 124 addition(s) · type-checked with tsconfig.json
  BREAKS  src/cli.ts:9      chalk.keyword was removed
          console.log(chalk.keyword('orange')('id: ' + id));
  BREAKS  src/legacy.js:5   chalk.hsl was removed
          console.log(chalk.hsl(30, 100, 50)('hi'));
  85 other breaking API change(s) do not touch your code
```

```text
$ npx safebump uuid --to 11
uuid 8.3.2 → 11.1.1  ✅ Safe: no change touches your code
```

## Why

A major version bump can carry dozens of breaking changes, and most of them don't touch your code. Reading changelogs to find the ones that do takes time. So update PRs pile up, and security fixes wait with them.

safebump does that reading for you:

1. **Downloads both versions** of the package (bundled typings, or `@types/*` from DefinitelyTyped).
2. **Diffs their public API**: removed exports, removed members, constructors and functions that now need more (or fewer) arguments, values that became type-only, changed signatures.
3. **Finds every place your code uses the package**: ESM imports, `require`, destructuring, namespaces, `new` and instance methods. Works on `.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`.
4. **Runs a differential type-check** of your project, once against the old typings and once against the new ones. Only the *new* errors are reported, so a project that already has type errors still gets a clean signal.
5. **Reports only what affects you.** Breaking changes that don't touch your code are folded away.

The [architecture](architecture.md) page describes each of those steps, the API keys, and the JSON report.

## GitHub Action

This is the recommended way to run it. On every dependency pull request, safebump comments and fails the check when the upgrade breaks your code.

```yaml
name: safebump
on:
  pull_request:
    paths: ['**/package.json', '**/package-lock.json']

permissions:
  contents: read
  pull-requests: write

jobs:
  safebump:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: npm }
      - run: npm ci --ignore-scripts
      - uses: ghostland-dev/safebump@v0
        id: safebump
```

Inputs, outputs, how the comment is updated, and the optional Dependabot auto-merge step are documented on the [GitHub Action](github-action.md) page.

## CLI

```bash
npx safebump <package> [--to <version>] [--from <version>]   # one upgrade (default: installed → latest)
npx safebump pr [--base origin/main]                         # every upgrade on this branch
npx safebump api-diff <package> <from> <to>                  # API changes only
```

Exit codes: `0` safe · `2` breaking · `1` safebump itself failed. Flags, formats, and the meaning of `review` and `unknown` are on the [CLI](cli.md) page.

## What it catches, and what it doesn't

| Catches | Does not catch |
|---|---|
| Removed exports, functions, classes, methods, properties | Pure runtime behaviour changes with identical types |
| Changed number of required arguments | Packages that ship no typings at all |
| Constructors that changed | |
| Values that became type-only | |
| Any new TypeScript error caused by the upgrade | |
| CommonJS and ESM interop (`require('x').foo` and `import { foo }`) | |

It is static analysis, so it does not replace your tests. It tells you where to look, and which pull requests don't need a look at all.

## Roadmap

- [ ] pnpm and Yarn lockfiles (the npm lockfile is supported; other projects fall back to `package.json` ranges)
- [ ] Suggested fixes posted as pull request suggestions
- [ ] Python (PyPI) and Go modules
- [ ] Monorepos: check every workspace in one run

## Development

```bash
npm ci
npm test
```

`npm test` builds, then runs the suite on fixtures. It does not use the network. `dist/safebump.cjs` is a single dependency-free bundle, TypeScript compiler included, so the Action needs no install step of its own.

Build this site locally with `pip install -r requirements-docs.txt` and `mkdocs serve`.

## Contributing

Contributions are welcome: bug reports, fixes, new fixtures, and documentation. Open an [issue](https://github.com/ghostland-dev/safebump/issues) or a [pull request](https://github.com/ghostland-dev/safebump/pulls). The [contributor guide](contributing.md) covers the setup, fixtures, conventions, and CI.

## Author

safebump is developed and maintained by [Ismail Mouyahada](https://github.com/ghostland-dev). You can reach him on [LinkedIn](https://www.linkedin.com/in/ismail-mouyahada/). The project is released under the MIT License.

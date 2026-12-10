<p align="center">
  <img src="docs/assets/logo.svg" alt="safebump logo" width="96" height="96">
</p>

<h1 align="center">safebump</h1>

<p align="center">
  <a href="https://ghostland-dev.github.io/safebump/">Documentation</a> ·
  <a href="docs/contributing.md">Contributing</a> ·
  Developed by <a href="https://github.com/ghostland-dev">Ismail Mouyahada</a> ·
  <a href="https://www.linkedin.com/in/ismail-mouyahada/">LinkedIn</a>
</p>

**Will this dependency upgrade break *your* code?** safebump answers before you merge, line by line.

Dependabot and Renovate open the pull requests. safebump tells you which ones are safe to merge, and for the others it shows the lines of your code that the upgrade breaks.

```
$ npx safebump chalk --to 5

chalk 4.1.2 → 5.4.1  ❌ Breaking: your code will break
  2 file(s) scanned · 3 usage(s) · 144 API change(s), 124 addition(s) · type-checked with tsconfig.json
  BREAKS  src/cli.ts:9      `chalk.keyword` was removed
          console.log(chalk.keyword('orange')('id: ' + id));
  BREAKS  src/legacy.js:5   `chalk.hsl` was removed
          console.log(chalk.hsl(30, 100, 50)('hi'));
  85 other breaking API change(s) do not touch your code
```

```
$ npx safebump uuid --to 11
uuid 8.3.2 → 11.1.1  ✅ Safe: no change touches your code
```

## Why

A major version bump can carry dozens of breaking changes, and most of them don't touch your code. Reading changelogs to find the ones that do takes time. So update PRs pile up, and security fixes wait with them.

safebump does that reading for you:

1. **Downloads both versions** of the package (bundled typings, or `@types/*` from DefinitelyTyped).
2. **Diffs their public API**: removed exports, removed members, constructors and functions that now need more (or fewer) arguments, values that became type-only, changed signatures.
3. **Finds every place your code uses the package**: ESM imports, `require`, destructuring, namespaces, `new` + instance methods. Works on `.ts .tsx .js .jsx .mjs .cjs`.
4. **Runs a differential type-check** of your project, once against the old typings and once against the new ones. Only the *new* errors are reported, so a project that already has type errors still gets a clean signal.
5. **Reports only what affects you.** Breaking changes that don't touch your code are folded away.

No AI, no account, no server. Everything runs locally or in your CI.

## GitHub Action (recommended)

`.github/workflows/safebump.yml`:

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

      # Optional: auto-merge Dependabot PRs that don't touch your code
      - if: steps.safebump.outputs.safe == 'true' && github.actor == 'dependabot[bot]'
        run: gh pr merge --auto --squash "$PR"
        env:
          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          PR: ${{ github.event.pull_request.html_url }}
```

Every dependency PR then gets a comment, updated on each push:

> ## ❌ safebump: this upgrade breaks your code
> | Package | Upgrade | Verdict | Details |
> |---|---|---|---|
> | `chalk` | 4.1.2 → 5.4.1 | ❌ breaking | 2 breaking |
> | `uuid` | 8.3.2 → 11.1.0 | ✅ safe | 2 usage(s) checked, none affected |

| Input | Default | |
|---|---|---|
| `working-directory` | `.` | folder containing `package.json` |
| `base-ref` | PR base branch | branch to compare against |
| `comment` | `true` | post / update a PR comment |
| `fail-on-breaking` | `true` | make the check fail on breaking upgrades |
| `typecheck` | `true` | run the differential type-check |

| Output | |
|---|---|
| `verdict` | `safe`, `review`, `breaking` or `unknown` |
| `safe` | `"true"` when nothing touches your code |

## CLI

```bash
npx safebump <package> [--to <version>] [--from <version>]   # one upgrade (default: installed → latest)
npx safebump pr [--base origin/main]                         # every upgrade on this branch
npx safebump api-diff <package> <from> <to>                  # API changes only
```

| Option | |
|---|---|
| `--format text\|markdown\|json` | output format |
| `--output <file>` / `--json-output <file>` | also write the report to a file |
| `--src <path>` | restrict the scan (repeatable) |
| `--dir <path>` | project directory |
| `--no-typecheck` | faster, API scan only |
| `--strict` | exit 2 on "review" too |

Exit codes: `0` safe · `2` breaking · `1` safebump itself failed. Use them as a pre-merge gate in any CI.

## What it catches, and what it doesn't

| | |
|---|---|
| ✅ removed exports, functions, classes, methods, properties | ✅ changed number of required arguments |
| ✅ constructors that changed | ✅ values that became type-only |
| ✅ any new TypeScript error in your project caused by the upgrade | ✅ CommonJS ↔ ESM interop (`require('x').foo` vs `import { foo }`) |
| ❌ pure runtime behaviour changes with identical types | ❌ packages that ship no typings at all |

It is static analysis, so it does not replace your tests. It tells you where to look, and which PRs don't need a look at all.

## Roadmap

- [ ] pnpm and Yarn lockfiles (npm lockfile is supported; other projects fall back to `package.json` ranges)
- [ ] Suggested fixes (codemods / local LLM) posted as PR suggestions
- [ ] Python (PyPI) and Go modules
- [ ] Monorepos: check every workspace in one run

## Documentation

The reference is a GitHub Pages site, built from `docs/` with [MkDocs Material](https://squidfunk.github.io/mkdocs-material/). Once the repository is on GitHub, set **Settings → Pages → Source** to **GitHub Actions**. Pushes to `master` that change the docs publish to <https://ghostland-dev.github.io/safebump/>.

```bash
pip install -r requirements-docs.txt
mkdocs serve          # http://127.0.0.1:8000
```

| Page | |
|---|---|
| [Home](docs/index.md) | what safebump does, and the recommended workflow |
| [Architecture](docs/architecture.md) | pipeline, API surface, diff kinds, call-site matching, differential type-check, verdicts, JSON report |
| [CLI](docs/cli.md) | commands, flags, exit codes |
| [GitHub Action](docs/github-action.md) | inputs, outputs, comment updates, how a breaking upgrade fails the job |
| [Contributing](docs/contributing.md) | build, fixtures, what CI checks |

## Development

```bash
npm ci
npm test        # builds, then runs the test suite on fixtures (no network)
```

`dist/safebump.cjs` is a single dependency-free bundle (TypeScript compiler included), so the Action needs no install step.

## Contributing

Contributions are welcome: bug reports, fixes, new fixtures, and documentation. Open an [issue](https://github.com/ghostland-dev/safebump/issues) or a pull request. The [contributor guide](docs/contributing.md) covers the setup, fixtures, conventions, and CI.

## Author

safebump is developed and maintained by [Ismail Mouyahada](https://github.com/ghostland-dev). You can reach him on [LinkedIn](https://www.linkedin.com/in/ismail-mouyahada/).

## License

MIT

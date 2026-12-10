# GitHub Action

`action.yml` is a composite action. It does not install safebump. It runs `dist/safebump.cjs` from the action checkout, so the job does not need the package on npm for the check itself.

The project under test does need its own dependencies installed when you want the differential type-check to see types from packages other than the one being upgraded. The example workflow runs `npm ci --ignore-scripts` before the action for that reason.

## Workflow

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

      - if: steps.safebump.outputs.safe == 'true' && github.actor == 'dependabot[bot]'
        run: gh pr merge --auto --squash "$PR"
        env:
          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          PR: ${{ github.event.pull_request.html_url }}
```

`contents: read` is enough to fetch the base branch. `pull-requests: write` is required for the comment. The auto-merge step is optional. `outputs.safe` is the string `true` only when the verdict is `safe`.

`pull_request` from a fork does not receive a token that can post comments. The comment step warns and exits 0 in that case. The verdict and the job summary are still produced.

## What the action runs

1. **Fetch the base branch.** `base-ref` if it is set, otherwise `github.base_ref`. The fetch is `git fetch --no-tags --depth=1 origin +refs/heads/<base>:refs/remotes/origin/<base>`. A fetch failure is ignored so a missing remote does not hide a later, clearer CLI error.
2. **Run `safebump pr`.** Arguments are `pr --format markdown --output $RUNNER_TEMP/safebump.md --json-output $RUNNER_TEMP/safebump.json`, plus `--base origin/<base>` when a base ref is known, plus `--no-typecheck` when the `typecheck` input is not `true`. Stdout is discarded. Exit code 1 fails the step with `safebump failed`. Exit code 0 and exit code 2 both continue, so a breaking upgrade can still comment before the last step fails the job.
3. **Read the JSON report** with `node -e` and `require()`. `verdict` and `packages.length` are written to the step outputs. `safe` is `true` only for verdict `safe`.
4. **Append the Markdown file to `$GITHUB_STEP_SUMMARY`.**
5. **Comment**, when `comment` is `true`, the event has a pull request number, and at least one package was analyzed. Existing comments whose body contains `<!-- safebump-report -->` are listed. The last one is patched. Otherwise a new comment is posted. A GitHub API failure prints a warning and does not fail the job.
6. **Fail the job** when `fail-on-breaking` is `true` and `verdict` is `breaking`.

`review` and `unknown` do not fail the job. They do set `safe` to `false`, so the optional auto-merge step does not run.

## Inputs

| Input | Default | Effect |
|---|---|---|
| `working-directory` | `.` | Directory of the `package.json` to inspect. Also the working directory of the fetch step and the safebump step. |
| `base-ref` | empty | Branch name to diff against. Empty means `github.base_ref`. |
| `comment` | `true` | Post or update the pull request comment. |
| `fail-on-breaking` | `true` | Exit 1 after the report when the verdict is `breaking`. |
| `typecheck` | `true` | Pass `--no-typecheck` to the CLI when this is anything other than `true`. |
| `github-token` | `${{ github.token }}` | Token for the comment API. |

## Outputs

| Output | Values |
|---|---|
| `verdict` | `safe`, `review`, `breaking`, or `unknown` |
| `safe` | `true` when `verdict` is `safe`, otherwise `false` |

Both are strings, which is how composite action outputs work. Compare them to `'true'` in an `if:`.

The step also sets `count` to the number of packages in the JSON report. That value is not declared as an action output. It only gates the comment step, so a pull request whose lockfile changed for another reason does not get an empty safebump comment.

## Comment shape

The comment is the Markdown renderer. The first line is the marker. The title is one of:

- `✅ safebump: no change touches your code`
- `🟡 safebump: changes touch your code, worth a quick review`
- `❌ safebump: this upgrade breaks your code`
- `❔ safebump: could not analyze this upgrade`

Then a table of every package, then a section per package that is not a clean `safe` with no notes. Breaking findings are listed with `file:line`, the source line in a fence, and a collapsed before / after signature when the API diff recorded one. The footer states that the result is static analysis of the project against the package typings.

Pushing to the same pull request updates that comment in place, because the marker is stable.

## Local equivalent

```bash
git fetch origin main
npx safebump pr --base origin/main --format markdown --json-output /tmp/safebump.json
echo "exit=$?"
node -e "const r=require('/tmp/safebump.json'); console.log(r.verdict, r.packages.length)"
```

Exit code 2 here corresponds to the action's failing last step, not to a crash.

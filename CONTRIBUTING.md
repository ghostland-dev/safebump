# Contributing

Contributions are welcome: bug reports, fixes, new fixtures, and documentation. safebump is developed and maintained by [Ismail Mouyahada](https://github.com/ghostland-dev).

1. Open an [issue](https://github.com/ghostland-dev/safebump/issues) for a bug or a proposal.
2. Fork the repository and create a branch from `master`.
3. Make the change, cover it with a fixture test, and run `npm test`.
4. Commit the regenerated `dist/` when `src/` changed.
5. Open a pull request.

```bash
npm ci
npm test
```

`npm test` builds, then runs the fixture suite. It does not use the network. Preview the docs with `pip install -r requirements-docs.txt` and `mkdocs serve`.

The full contributor guide is published at <https://ghostland-dev.github.io/safebump/contributing/> and maintained in [`docs/contributing.md`](docs/contributing.md).

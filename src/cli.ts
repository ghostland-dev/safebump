import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { analyzePackage, PackageReport } from './analyze.js';
import { extractApi } from './api.js';
import { diffApi, display } from './diff.js';
import { cacheRoot, getTypes, resolveVersion } from './fetch.js';
import { Bump, changedDependencies, currentVersion, resolveBaseRef } from './pr.js';
import { overall, toJson, toMarkdown, toText } from './report.js';
import { setVerbose } from './util.js';

const VERSION = '0.1.0';

const HELP = `safebump ${VERSION}: will this dependency upgrade break YOUR code?

Usage
  safebump <package> [--to <version>] [--from <version>]   check one upgrade
  safebump pr [--base <git-ref>]                           check every upgrade in the current branch / PR
  safebump api-diff <package> <from> <to>                  list API changes, without looking at your code

Options
  --to <v>          target version or range (default: latest)
  --from <v>        current version (default: installed / locked version)
  --base <ref>      git ref to compare against in "pr" mode (default: $GITHUB_BASE_REF, origin/main, main)
  --dir <path>      project directory containing package.json (default: .)
  --src <path>      restrict the scan to these paths (repeatable, default: whole project)
  --format <f>      text | markdown | json (default: text)
  --output <file>   also write the report to a file (markdown when --format is text)
  --json-output <f> also write the JSON report to a file
  --no-typecheck    skip the differential type-check (faster, less thorough)
  --strict          exit 2 also when changes only need review
  -v, --verbose     debug logs
  -h, --help        show this help

Exit codes
  0  safe (or only review items without --strict)
  2  the upgrade breaks your code
  1  safebump itself failed
`;

function main(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      to: { type: 'string' },
      from: { type: 'string' },
      base: { type: 'string' },
      dir: { type: 'string', default: '.' },
      src: { type: 'string', multiple: true },
      format: { type: 'string', default: 'text' },
      output: { type: 'string' },
      'json-output': { type: 'string' },
      'no-typecheck': { type: 'boolean', default: false },
      strict: { type: 'boolean', default: false },
      verbose: { type: 'boolean', short: 'v', default: false },
      help: { type: 'boolean', short: 'h', default: false },
      version: { type: 'boolean', default: false },
    },
  });
  if (values.version) {
    console.log(VERSION);
    return 0;
  }
  if (values.help || !positionals.length) {
    console.log(HELP);
    return values.help ? 0 : 1;
  }
  setVerbose(!!values.verbose);
  const dir = path.resolve(values.dir!);
  const [cmd, ...rest] = positionals;

  if (cmd === 'api-diff') {
    const [name, from, to] = rest;
    if (!name || !from || !to) throw new Error('usage: safebump api-diff <package> <from> <to>');
    const root = cacheRoot(dir);
    const vf = resolveVersion(name, from);
    const vt = resolveVersion(name, to);
    if (!vf || !vt) throw new Error(`cannot resolve ${name}@${!vf ? from : to}`);
    const a = getTypes(name, vf, root);
    const b = getTypes(name, vt, root);
    if (!a || !b) throw new Error(`no typings found for ${name}`);
    const d = diffApi(extractApi(a.entry, name), extractApi(b.entry, name));
    if (values.format === 'json') console.log(JSON.stringify({ name, from: vf, to: vt, ...d }, null, 2));
    else {
      console.log(`${name} ${vf} → ${vt}: ${d.changes.length} change(s), ${d.added.length} addition(s)\n`);
      for (const ch of d.changes) console.log(`${ch.severity === 'breaking' ? 'BREAKING' : 'changed '}  ${ch.message.replace(/`/g, '')}`);
      if (d.added.length) console.log(`\nadded: ${d.added.slice(0, 40).map(display).join(', ')}${d.added.length > 40 ? ', …' : ''}`);
    }
    return 0;
  }

  let bumps: Bump[];
  if (cmd === 'pr') {
    const base = resolveBaseRef(dir, values.base);
    if (!base) throw new Error('could not find the base git ref. Pass --base <ref> (in CI, fetch it first).');
    bumps = changedDependencies(dir, base);
  } else {
    const name = cmd;
    const from = values.from ? resolveVersion(name, values.from) : currentVersion(dir, name);
    if (!from) throw new Error(`cannot determine the current version of ${name}. Pass --from <version>.`);
    const to = resolveVersion(name, values.to ?? 'latest');
    if (!to) throw new Error(`cannot resolve ${name}@${values.to ?? 'latest'}`);
    bumps = [{ name, from, to }];
  }

  const reports: PackageReport[] = [];
  for (const b of bumps) {
    if (values.format === 'text') process.stderr.write(`checking ${b.name} ${b.from} → ${b.to}…\n`);
    try {
      reports.push(
        analyzePackage({ projectDir: dir, name: b.name, from: b.from, to: b.to, targets: values.src, typecheck: !values['no-typecheck'] }),
      );
    } catch (e) {
      reports.push({
        ...b,
        verdict: 'unknown',
        findings: [],
        untouched: [],
        apiChanges: 0,
        added: 0,
        filesScanned: 0,
        usagesFound: 0,
        notes: [`analysis failed: ${(e as Error).message.split('\n')[0]}`],
      });
    }
  }

  const fmt = values.format === 'markdown' ? toMarkdown : values.format === 'json' ? toJson : toText;
  const text = fmt(reports);
  process.stdout.write(text);
  if (values.output) fs.writeFileSync(values.output, values.format === 'text' ? toMarkdown(reports) : text);
  if (values['json-output']) fs.writeFileSync(values['json-output'], toJson(reports));

  const v = overall(reports);
  if (v === 'breaking' || (values.strict && v === 'review')) return 2;
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  console.error(`safebump: ${(e as Error).message}`);
  process.exitCode = 1;
}

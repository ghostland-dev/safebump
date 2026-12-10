import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzePackage } from '../build/analyze.js';
import { extractApi } from '../build/api.js';
import { diffApi } from '../build/diff.js';
import { toMarkdown } from '../build/report.js';

const fx = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const types = (v) => ({ dir: path.join(fx, `lib-${v}`), entry: path.join(fx, `lib-${v}`, 'index.d.ts'), source: 'bundled' });
const run = (typecheck) =>
  analyzePackage({ projectDir: path.join(fx, 'project'), name: 'acme-lib', from: '1.0.0', to: '2.0.0', oldTypes: types('v1'), newTypes: types('v2'), typecheck });

test('extracts exports, members and signatures', () => {
  const api = extractApi(types('v1').entry, 'acme-lib');
  for (const k of ['connect', 'format', 'Store', 'Store#flush', 'Client#close', 'VERSION']) assert.ok(api.has(k), k);
  assert.equal(api.get('connect').call[0].params.length, 2);
  assert.equal(api.get('connect').call[0].params[1].optional, true);
});

test('diffs the API', () => {
  const d = diffApi(extractApi(types('v1').entry, 'acme-lib'), extractApi(types('v2').entry, 'acme-lib'));
  const by = Object.fromEntries(d.changes.map((c) => [c.key, c]));
  assert.equal(by.legacyHelper.kind, 'removed');
  assert.equal(by['Store#flush'].kind, 'removed');
  assert.equal(by['Client#close'].kind, 'removed');
  assert.equal(by.Store.kind, 'arity'); // constructor now requires a name
  assert.equal(by.connect.kind, 'arity');
  assert.equal(by.format, undefined, 'adding an optional parameter is not a change');
  assert.deepEqual(d.added, ['brandNew']);
});

test('API scan finds the breaking call sites (no type-check)', () => {
  const r = run(false);
  assert.equal(r.verdict, 'breaking');
  const lines = r.findings.filter((f) => f.severity === 'breaking').map((f) => `${f.file}:${f.line}`);
  assert.ok(lines.includes('src/app.ts:1'), 'import of removed legacyHelper');
  assert.ok(lines.includes('src/app.ts:3'), 'connect() called with 1 arg');
  assert.ok(lines.includes('src/app.ts:7'), 'legacyHelper() call');
  assert.ok(lines.includes('src/app.ts:9'), 'new Store() without name');
  assert.ok(lines.includes('src/app.ts:11'), 'store.flush() via instance tracking');
  assert.ok(!lines.some((l) => l.startsWith('src/safe.js')), 'safe.js is untouched');
  assert.ok(r.untouched.some((c) => c.key === 'untouchedRemoved'));
});

test('differential type-check catches what syntax cannot (client.close())', () => {
  const r = run(true);
  assert.equal(r.typechecked, 'tsconfig.json');
  const close = r.findings.find((f) => f.file === 'src/app.ts' && f.line === 5);
  assert.ok(close, 'client.close() on a returned object is reported');
  assert.equal(close.source, 'typecheck');
});

test('markdown report', () => {
  const md = toMarkdown([run(false)]);
  assert.match(md, /safebump-report/);
  assert.match(md, /`acme-lib` \| 1\.0\.0 → 2\.0\.0 \| ❌ breaking/);
  assert.match(md, /src\/app\.ts:7/);
});

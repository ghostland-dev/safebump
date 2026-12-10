import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { debug, isExactVersion, parseJson, readJson, run, tryRun } from './util.js';

export interface TypesLocation {
  /** directory of the package that provides the typings */
  dir: string;
  /** absolute path of the entry .d.ts */
  entry: string;
  /** "bundled" or "@types/x@1.2.3" */
  source: string;
}

/**
 * Downloads are cached inside the project's node_modules/.cache when possible,
 * so the extracted typings can resolve their own transitive dependencies
 * from the user's install. Falls back to the OS temp dir.
 */
export function cacheRoot(projectDir: string): string {
  const nm = path.join(projectDir, 'node_modules');
  const base = fs.existsSync(nm)
    ? path.join(nm, '.cache', 'safebump')
    : path.join(os.tmpdir(), 'safebump-cache');
  fs.mkdirSync(base, { recursive: true });
  return base;
}

/** Resolves a range / tag / exact version to the highest matching published version. */
export function resolveVersion(name: string, range: string): string | undefined {
  if (isExactVersion(range)) return range;
  const out = tryRun('npm', ['view', `${name}@${range}`, 'version', '--json']);
  const parsed = parseJson<string | string[]>(out?.trim());
  if (!parsed) return undefined;
  return Array.isArray(parsed) ? parsed[parsed.length - 1] : parsed;
}

/** Downloads and extracts name@version, returns the package directory. */
export function fetchPackage(name: string, version: string, root: string): string {
  const dir = path.join(root, `${name.replace('/', '__')}@${version}`);
  if (fs.existsSync(path.join(dir, 'package.json'))) return dir;

  const tmp = fs.mkdtempSync(path.join(root, '.dl-'));
  try {
    debug('npm pack', `${name}@${version}`);
    const out = run('npm', ['pack', `${name}@${version}`, '--json', '--silent', '--pack-destination', tmp]);
    const info = parseJson<{ filename: string }[]>(out.slice(out.indexOf('[')));
    const tgz = info?.[0]?.filename
      ? path.join(tmp, path.basename(info[0].filename))
      : fs.readdirSync(tmp).map((f) => path.join(tmp, f)).find((f) => f.endsWith('.tgz'));
    if (!tgz || !fs.existsSync(tgz)) throw new Error(`npm pack produced no tarball for ${name}@${version}`);
    run('tar', ['-xzf', tgz, '-C', tmp]);
    fs.rmSync(tgz);
    const extracted = fs
      .readdirSync(tmp, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => path.join(tmp, d.name));
    if (extracted.length !== 1) throw new Error(`unexpected tarball layout for ${name}@${version}`);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.renameSync(extracted[0], dir);
    return dir;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const DTS = /\.d\.(c|m)?ts$/;

function dtsFor(dir: string, rel: string): string | undefined {
  const abs = path.resolve(dir, rel);
  const candidates: string[] = [];
  if (DTS.test(abs)) candidates.push(abs);
  else if (/\.(c|m)?js$/.test(abs)) candidates.push(abs.replace(/\.(c|m)?js$/, (_m, x) => `.d.${x ?? ''}ts`));
  else candidates.push(abs + '.d.ts', path.join(abs, 'index.d.ts'));
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
    if (fs.existsSync(c) && fs.statSync(c).isDirectory() && fs.existsSync(path.join(c, 'index.d.ts')))
      return path.join(c, 'index.d.ts');
  }
  return undefined;
}

function typesFromExports(dir: string, exp: unknown): string | undefined {
  const pick = (e: unknown): string | undefined => {
    if (typeof e === 'string') return dtsFor(dir, e);
    if (Array.isArray(e)) {
      for (const x of e) {
        const r = pick(x);
        if (r) return r;
      }
      return undefined;
    }
    if (e && typeof e === 'object') {
      const o = e as Record<string, unknown>;
      const keys = Object.keys(o);
      if (keys.some((k) => k.startsWith('.'))) return o['.'] !== undefined ? pick(o['.']) : undefined;
      for (const k of ['types', 'import', 'require', 'node', 'default']) {
        if (o[k] !== undefined) {
          const r = pick(o[k]);
          if (r) return r;
        }
      }
    }
    return undefined;
  };
  return pick(exp);
}

/** Finds the root typings entry of an extracted package. */
export function findTypesEntry(dir: string): string | undefined {
  const pj = readJson<Record<string, any>>(path.join(dir, 'package.json')) ?? {};
  if (pj.exports !== undefined) {
    const r = typesFromExports(dir, pj.exports);
    if (r) return r;
  }
  for (const field of [pj.types, pj.typings, pj.main, 'index']) {
    if (typeof field === 'string') {
      const r = dtsFor(dir, field);
      if (r) return r;
    }
  }
  return undefined;
}

export function typesPackageName(name: string): string {
  return name.startsWith('@') ? `@types/${name.slice(1).replace('/', '__')}` : `@types/${name}`;
}

/** Locates typings for name@version: bundled ones first, then DefinitelyTyped. */
export function getTypes(name: string, version: string, root: string): TypesLocation | undefined {
  const dir = fetchPackage(name, version, root);
  const entry = findTypesEntry(dir);
  if (entry) return { dir, entry, source: 'bundled' };
  if (name.startsWith('@types/')) return undefined;

  const typesName = typesPackageName(name);
  const [major, minor] = version.split('.');
  for (const range of [`~${major}.${minor}.0`, `^${major}.0.0`]) {
    const v = resolveVersion(typesName, range);
    if (!v) continue;
    const tdir = fetchPackage(typesName, v, root);
    const tentry = findTypesEntry(tdir);
    if (tentry) return { dir: tdir, entry: tentry, source: `${typesName}@${v}` };
  }
  return undefined;
}

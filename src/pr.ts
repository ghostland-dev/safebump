import fs from 'node:fs';
import path from 'node:path';
import { resolveVersion } from './fetch.js';
import { debug, parseJson, readJson, tryRun } from './util.js';

export interface Bump {
  name: string;
  from: string;
  to: string;
}

type Pkg = Record<string, Record<string, string> | undefined>;
const SECTIONS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];

function deps(pj: Pkg | undefined): Map<string, string> {
  const m = new Map<string, string>();
  for (const s of SECTIONS) for (const [k, v] of Object.entries(pj?.[s] ?? {})) if (!m.has(k)) m.set(k, v);
  return m;
}

/** Exact version of `name` from an npm lockfile (v1, v2 or v3). */
export function lockVersion(lock: any, name: string): string | undefined {
  return lock?.packages?.[`node_modules/${name}`]?.version ?? lock?.dependencies?.[name]?.version;
}

export function resolveBaseRef(dir: string, explicit?: string): string | undefined {
  const candidates = explicit
    ? [explicit, `origin/${explicit}`]
    : [process.env.GITHUB_BASE_REF && `origin/${process.env.GITHUB_BASE_REF}`, 'origin/main', 'origin/master', 'main', 'master'];
  for (const ref of candidates) {
    if (ref && tryRun('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], dir)) return ref;
  }
  return undefined;
}

const gitShow = (dir: string, ref: string, file: string) => tryRun('git', ['show', `${ref}:./${file}`], dir);

/** Dependencies whose resolved version differs between `baseRef` and the working tree. */
export function changedDependencies(dir: string, baseRef: string): Bump[] {
  const basePj = parseJson<Pkg>(gitShow(dir, baseRef, 'package.json'));
  const headPj = readJson<Pkg>(path.join(dir, 'package.json'));
  if (!basePj || !headPj) throw new Error(`could not read package.json at ${baseRef} and in the working tree`);
  const baseLock = parseJson(gitShow(dir, baseRef, 'package-lock.json'));
  const headLock = fs.existsSync(path.join(dir, 'package-lock.json')) ? readJson(path.join(dir, 'package-lock.json')) : undefined;

  const before = deps(basePj);
  const after = deps(headPj);
  const bumps: Bump[] = [];
  for (const [name, toRange] of after) {
    const fromRange = before.get(name);
    if (!fromRange) continue; // newly added dependency
    if (/^(file|link|workspace|git|github|https?):/.test(toRange)) continue;
    const lf = lockVersion(baseLock, name);
    const lt = lockVersion(headLock, name);
    let from: string | undefined;
    let to: string | undefined;
    if (lf && lt) {
      if (lf === lt) continue;
      from = lf;
      to = lt;
    } else {
      if (fromRange === toRange) continue;
      from = lf ?? resolveVersion(name, fromRange);
      to = lt ?? resolveVersion(name, toRange);
    }
    debug('bump', name, from, '->', to);
    if (from && to && from !== to) bumps.push({ name, from, to });
  }
  return bumps;
}

/** Currently installed / locked / declared version of a dependency. */
export function currentVersion(dir: string, name: string): string | undefined {
  const installed = readJson<{ version?: string }>(path.join(dir, 'node_modules', name, 'package.json'))?.version;
  if (installed) return installed;
  const locked = lockVersion(readJson(path.join(dir, 'package-lock.json')), name);
  if (locked) return locked;
  const range = deps(readJson<Pkg>(path.join(dir, 'package.json'))).get(name);
  return range ? resolveVersion(name, range) : undefined;
}

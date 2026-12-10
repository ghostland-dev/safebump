import { accepts, ApiEntry, ApiSurface, maxArgs, minArgs, Sig, sigText } from './api.js';
import { truncate } from './util.js';

export type ChangeKind =
  | 'removed'
  | 'no-longer-value'
  | 'no-longer-callable'
  | 'no-longer-constructable'
  | 'arity'
  | 'signature'
  | 'type'
  | 'became-required'
  | 'kind';

export interface Change {
  key: string;
  kind: ChangeKind;
  severity: 'breaking' | 'warning';
  message: string;
  before?: string;
  after?: string;
}

export interface ApiDiff {
  changes: Change[];
  added: string[];
}

export function parentKey(key: string): string | undefined {
  const i = Math.max(key.lastIndexOf('.'), key.lastIndexOf('#'));
  return i > 0 ? key.slice(0, i) : undefined;
}

export function display(key: string): string {
  return key === 'default' ? 'default export' : key.replace(/^default([.#])/, 'default$1');
}

function arityProblem(label: string, oldS: Sig[], newS: Sig[]): string | undefined {
  const oldMax = Math.max(...oldS.map(maxArgs));
  const limit = Number.isFinite(oldMax) ? oldMax : Math.max(...oldS.map((s) => s.params.length)) + 1;
  const lost: number[] = [];
  for (let n = 0; n <= limit; n++) if (accepts(oldS, n) && !accepts(newS, n)) lost.push(n);
  if (!lost.length) return undefined;
  const newMin = Math.min(...newS.map(minArgs));
  const newMax = Math.max(...newS.map(maxArgs));
  if (lost.every((n) => n < newMin)) return `${label} now requires at least ${newMin} argument(s)`;
  if (lost.every((n) => n > newMax)) return `${label} now accepts at most ${newMax} argument(s)`;
  return `${label} no longer accepts ${lost.join(', ')} argument(s)`;
}

function compareSigs(key: string, label: string, o: Sig[] | undefined, n: Sig[] | undefined, out: Change[]) {
  if (!o?.length) return;
  if (!n?.length) {
    out.push({
      key,
      kind: label === 'call' ? 'no-longer-callable' : 'no-longer-constructable',
      severity: 'breaking',
      message: `\`${display(key)}\` can no longer be ${label === 'call' ? 'called' : 'constructed with `new`'}`,
    });
    return;
  }
  const arity = arityProblem(label === 'call' ? `\`${display(key)}()\`` : `\`new ${display(key)}()\``, o, n);
  if (arity) {
    out.push({
      key,
      kind: 'arity',
      severity: 'breaking',
      message: arity,
      before: o.map(sigText).join(' | '),
      after: n.map(sigText).join(' | '),
    });
    return;
  }
  const ot = o.map(sigText).sort().join(' | ');
  const nt = n.map(sigText).sort().join(' | ');
  if (ot !== nt && !o.every((s) => covered(s, n))) {
    out.push({
      key,
      kind: 'signature',
      severity: 'warning',
      message: `signature of \`${display(key)}\` changed`,
      before: truncate(ot, 400),
      after: truncate(nt, 400),
    });
  }
}

const LOOSE = new Set(['any', 'unknown']);
const widens = (before: string, after: string) =>
  before === after || LOOSE.has(after) || after.split(' | ').includes(before) || (after.includes(before) && after.includes('|'));

/** an old signature is "covered" if some new signature accepts the same (or wider) parameters and returns the same type */
function covered(o: Sig, news: Sig[]): boolean {
  return news.some(
    (n) =>
      n.params.length >= o.params.length &&
      minArgs(n) <= minArgs(o) &&
      o.params.every((p, i) => widens(p.type, n.params[i].type)) &&
      (o.returns === n.returns || LOOSE.has(o.returns)),
  );
}

export function diffApi(oldS: ApiSurface, newS: ApiSurface): ApiDiff {
  const changes: Change[] = [];
  for (const [key, o] of oldS) {
    // CommonJS `export =` <-> ESM named exports are interchangeable for consumers
    // (require('x').foo and import { foo } from 'x' keep working).
    const n = newS.get(key) ?? (key.startsWith('default.') ? newS.get(key.slice(8)) : newS.get(`default.${key}`));
    if (!n) {
      changes.push({ key, kind: 'removed', severity: 'breaking', message: `\`${display(key)}\` was removed` });
      continue;
    }
    compareEntries(key, o, n, changes);
  }
  const added = [...newS.keys()].filter(
    (k) => !oldS.has(k) && !(k.startsWith('default.') ? oldS.has(k.slice(8)) : oldS.has(`default.${k}`)),
  );
  return { changes, added };
}

function compareEntries(key: string, o: ApiEntry, n: ApiEntry, out: Change[]) {
  if (o.isValue && !n.isValue) {
    out.push({
      key,
      kind: 'no-longer-value',
      severity: 'breaking',
      message: `\`${display(key)}\` is now type-only (no runtime value)`,
    });
    return;
  }
  if (o.kind !== n.kind && o.kind !== 'member' && n.kind !== 'member') {
    const compatible = new Set(['function', 'variable']);
    if (!(compatible.has(o.kind) && compatible.has(n.kind))) {
      out.push({
        key,
        kind: 'kind',
        severity: 'warning',
        message: `\`${display(key)}\` changed from ${o.kind} to ${n.kind}`,
      });
    }
  }
  if (o.optional && n.optional === false && n.kind === 'member') {
    out.push({
      key,
      kind: 'became-required',
      severity: 'warning',
      message: `\`${display(key)}\` is now required`,
    });
  }
  const before = out.length;
  compareSigs(key, 'call', o.call, n.call, out);
  compareSigs(key, 'new', o.construct, n.construct, out);
  const sigChanged = out.length > before;
  if (!sigChanged && !o.call && !o.construct && o.type !== n.type && !['class', 'interface', 'namespace'].includes(o.kind)) {
    out.push({
      key,
      kind: 'type',
      severity: 'warning',
      message: `type of \`${display(key)}\` changed`,
      before: truncate(o.type, 400),
      after: truncate(n.type, 400),
    });
  }
}

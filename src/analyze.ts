import { accepts, ApiSurface, extractApi } from './api.js';
import { ApiDiff, Change, diffApi, display, parentKey } from './diff.js';
import { cacheRoot, getTypes, TypesLocation } from './fetch.js';
import { differentialTypecheck, TsError } from './typecheck.js';
import { listSourceFiles, scanUsages, Usage } from './usage.js';

export type Verdict = 'safe' | 'review' | 'breaking' | 'unknown';

export interface Finding {
  severity: 'breaking' | 'warning';
  file: string;
  line: number;
  message: string;
  code?: string;
  detail?: string;
  source: 'api' | 'typecheck';
  kind?: string;
}

export interface PackageReport {
  name: string;
  from: string;
  to: string;
  verdict: Verdict;
  typesFrom?: string;
  typesTo?: string;
  findings: Finding[];
  /** breaking API changes that do not touch the user's code */
  untouched: Change[];
  apiChanges: number;
  added: number;
  filesScanned: number;
  usagesFound: number;
  typechecked?: string;
  notes: string[];
}

export interface AnalyzeOptions {
  projectDir: string;
  name: string;
  from: string;
  to: string;
  targets?: string[];
  typecheck?: boolean;
  /** for tests: skip npm and use these typings */
  oldTypes?: TypesLocation;
  newTypes?: TypesLocation;
}

export function matchUsages(usages: Usage[], diff: ApiDiff, oldS: ApiSurface, newS: ApiSurface): Finding[] {
  const byKey = new Map<string, Change[]>();
  for (const c of diff.changes) byKey.set(c.key, [...(byKey.get(c.key) ?? []), c]);

  const findings: Finding[] = [];
  for (const u of usages) {
    const key = u.keys.find((k) => oldS.has(k));
    if (!key) continue;
    const changes = byKey.get(key) ?? [];
    for (const c of changes) {
      let { message, severity } = c;
      if (c.kind === 'removed') {
        // report the highest removed ancestor ("Foo was removed" instead of "Foo.bar was removed")
        let top = key;
        for (let p = parentKey(top); p && byKey.get(p)?.some((x) => x.kind === 'removed'); p = parentKey(p)) top = p;
        message = `\`${display(top)}\` was removed`;
      } else if (c.kind === 'arity') {
        const nk = newS.get(key) ?? (key.startsWith('default.') ? newS.get(key.slice(8)) : newS.get(`default.${key}`));
        const sigs = u.via === 'new' ? [oldS.get(key)?.construct, nk?.construct] : [oldS.get(key)?.call, nk?.call];
        const relevant = (u.via === 'call' && !!oldS.get(key)?.call) || (u.via === 'new' && !!oldS.get(key)?.construct);
        if (!relevant) continue;
        if (u.args === undefined) {
          severity = 'warning';
          message = `${c.message} (call uses a spread, check manually)`;
        } else if (accepts(sigs[0], u.args) && !accepts(sigs[1], u.args)) {
          message = `called with ${u.args} argument(s): ${c.message}`;
        } else continue; // this particular call is still valid
      } else if (c.kind === 'no-longer-callable' && u.via !== 'call') continue;
      else if (c.kind === 'no-longer-constructable' && u.via !== 'new') continue;
      else if (c.kind === 'no-longer-value' && u.via === 'type') continue;
      else if (c.kind === 'signature' && u.via === 'import') continue;

      findings.push({
        severity,
        file: u.file,
        line: u.line,
        message,
        code: u.text,
        detail: c.before && c.after ? `before: ${c.before}\nafter:  ${c.after}` : undefined,
        source: 'api',
        kind: c.kind,
      });
    }
  }
  return dedupe(findings);
}

function dedupe(fs: Finding[]): Finding[] {
  const seen = new Set<string>();
  return fs.filter((f) => {
    const k = `${f.file}:${f.line}:${f.message}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export function analyzePackage(o: AnalyzeOptions): PackageReport {
  const report: PackageReport = {
    name: o.name,
    from: o.from,
    to: o.to,
    verdict: 'unknown',
    findings: [],
    untouched: [],
    apiChanges: 0,
    added: 0,
    filesScanned: 0,
    usagesFound: 0,
    notes: [],
  };
  const root = o.oldTypes && o.newTypes ? '' : cacheRoot(o.projectDir);
  const oldTypes = o.oldTypes ?? getTypes(o.name, o.from, root);
  const newTypes = o.newTypes ?? getTypes(o.name, o.to, root);
  report.typesFrom = oldTypes?.source;
  report.typesTo = newTypes?.source;
  if (!oldTypes || !newTypes) {
    report.notes.push(`No TypeScript typings found for ${o.name}${!oldTypes ? '@' + o.from : ''}${!newTypes ? '@' + o.to : ''} (bundled or @types). Cannot analyze.`);
    return report;
  }

  const oldS = extractApi(oldTypes.entry, o.name);
  const newS = extractApi(newTypes.entry, o.name);
  if (!oldS.size && !newS.size) {
    report.notes.push(`Could not read the exported API of ${o.name}.`);
    return report;
  }
  const diff = diffApi(oldS, newS);
  report.apiChanges = diff.changes.length;
  report.added = diff.added.length;

  const files = listSourceFiles(o.projectDir, o.targets);
  report.filesScanned = files.length;
  const usages = scanUsages(files, o.projectDir, o.name, oldS);
  report.usagesFound = usages.length;
  const findings = matchUsages(usages, diff, oldS, newS);

  if (o.typecheck !== false) {
    try {
      const tc = differentialTypecheck(o.projectDir, o.name, oldTypes, newTypes);
      if (tc.config) {
        report.typechecked = tc.config;
        // the real type-check is authoritative for type-level changes: drop the heuristic warnings
        const SOFT = new Set(['signature', 'type', 'became-required', 'kind']);
        for (let i = findings.length - 1; i >= 0; i--) if (findings[i].severity === 'warning' && SOFT.has(findings[i].kind ?? '')) findings.splice(i, 1);
      }
      const located = new Set(findings.filter((f) => f.severity === 'breaking').map((f) => `${f.file}:${f.line}`));
      for (const e of tc.errors) {
        if (located.has(`${e.file}:${e.line}`)) continue;
        findings.push(tcFinding(e));
      }
    } catch (err) {
      report.notes.push(`Type-check skipped: ${(err as Error).message}`);
    }
  }

  report.findings = findings.sort((a, b) =>
    a.severity !== b.severity ? (a.severity === 'breaking' ? -1 : 1) : a.file.localeCompare(b.file) || a.line - b.line,
  );
  const touched = new Set(usages.flatMap((u) => u.keys.filter((k) => oldS.has(k)).slice(0, 1)));
  const removed = new Set(diff.changes.filter((c) => c.kind === 'removed').map((c) => c.key));
  const hasRemovedAncestor = (k: string) => {
    for (let p = parentKey(k); p; p = parentKey(p)) if (removed.has(p)) return true;
    return false;
  };
  report.untouched = diff.changes.filter((c) => c.severity === 'breaking' && !touched.has(c.key) && !hasRemovedAncestor(c.key));
  // readable names: `default.keyword` -> `chalk.keyword`
  const alias = o.name.split('/').pop()!;
  const pretty = (m: string) => m.replace(/`default export`/g, `\`${alias}\` (default export)`).replace(/`default([.#])/g, `\`${alias}$1`);
  for (const f of report.findings) f.message = pretty(f.message);
  report.untouched = report.untouched.map((c) => ({ ...c, message: pretty(c.message) }));

  if (!usages.length && !report.findings.length) report.notes.push(`${o.name} is not imported by the scanned files.`);
  report.verdict = report.findings.some((f) => f.severity === 'breaking')
    ? 'breaking'
    : report.findings.length
      ? 'review'
      : 'safe';
  return report;
}

function tcFinding(e: TsError): Finding {
  return {
    severity: 'breaking',
    file: e.file,
    line: e.line,
    message: `new type error TS${e.code}: ${e.message}`,
    source: 'typecheck',
  };
}

import type { PackageReport, Verdict } from './analyze.js';

import { truncate } from './util.js';

export const MARKER = '<!-- safebump-report -->';
const REPO = 'https://github.com/ghostland-dev/safebump';

const ICON: Record<Verdict, string> = { safe: '✅', review: '🟡', breaking: '❌', unknown: '❔' };
const LABEL: Record<Verdict, string> = {
  safe: 'Safe: no change touches your code',
  review: 'Review: changes touch your code',
  breaking: 'Breaking: your code will break',
  unknown: 'Unknown: could not analyze',
};

export function overall(reports: PackageReport[]): Verdict {
  if (reports.some((r) => r.verdict === 'breaking')) return 'breaking';
  if (reports.some((r) => r.verdict === 'review')) return 'review';
  if (reports.length && reports.every((r) => r.verdict === 'unknown')) return 'unknown';
  return 'safe';
}

const count = (r: PackageReport, s: 'breaking' | 'warning') => r.findings.filter((f) => f.severity === s).length;

function summary(r: PackageReport): string {
  const b = count(r, 'breaking');
  const w = count(r, 'warning');
  if (r.verdict === 'unknown') return 'not analyzed';
  if (r.verdict === 'safe') return `${r.usagesFound} usage(s) checked, none affected`;
  return [b && `${b} breaking`, w && `${w} to review`].filter(Boolean).join(', ');
}

// ---------------- text ----------------
const c = {
  red: (s: string) => (process.stdout.isTTY ? `\x1b[31m${s}\x1b[0m` : s),
  yellow: (s: string) => (process.stdout.isTTY ? `\x1b[33m${s}\x1b[0m` : s),
  green: (s: string) => (process.stdout.isTTY ? `\x1b[32m${s}\x1b[0m` : s),
  dim: (s: string) => (process.stdout.isTTY ? `\x1b[2m${s}\x1b[0m` : s),
  bold: (s: string) => (process.stdout.isTTY ? `\x1b[1m${s}\x1b[0m` : s),
};

export function toText(reports: PackageReport[]): string {
  if (!reports.length) return 'safebump: no dependency upgrade to check.\n';
  const out: string[] = [];
  for (const r of reports) {
    const color = r.verdict === 'breaking' ? c.red : r.verdict === 'review' ? c.yellow : r.verdict === 'safe' ? c.green : c.dim;
    out.push('');
    out.push(c.bold(`${r.name} ${r.from} → ${r.to}`) + '  ' + color(`${ICON[r.verdict]} ${LABEL[r.verdict]}`));
    out.push(
      c.dim(
        `  ${r.filesScanned} file(s) scanned · ${r.usagesFound} usage(s) · ${r.apiChanges} API change(s), ${r.added} addition(s)` +
          (r.typechecked ? ` · type-checked with ${r.typechecked}` : ''),
      ),
    );
    for (const f of r.findings) {
      const tag = f.severity === 'breaking' ? c.red('BREAKS') : c.yellow('REVIEW');
      out.push(`  ${tag}  ${f.file}:${f.line}  ${f.message.replace(/`/g, '')}`);
      if (f.code) out.push(c.dim(`          ${truncate(f.code, 110)}`));
      if (f.detail) for (const l of f.detail.split('\n')) out.push(c.dim(`          ${truncate(l, 140)}`));
    }
    if (r.untouched.length)
      out.push(c.dim(`  ${r.untouched.length} other breaking API change(s) do not touch your code (use --format markdown or json to list them)`));
    for (const n of r.notes) out.push(c.dim(`  note: ${n}`));
  }
  out.push('');
  return out.join('\n') + '\n';
}

// ---------------- markdown ----------------


export function toMarkdown(reports: PackageReport[]): string {
  const o = overall(reports);
  const TITLE: Record<Verdict, string> = {
    safe: 'no change touches your code',
    review: 'changes touch your code, worth a quick review',
    breaking: 'this upgrade breaks your code',
    unknown: 'could not analyze this upgrade',
  };
  const out: string[] = [MARKER, `## ${ICON[o]} safebump: ${TITLE[o]}`, ''];
  if (!reports.length) {
    out.push('No dependency upgrade detected in this pull request.');
    return out.join('\n') + '\n';
  }
  out.push('| Package | Upgrade | Verdict | Details |', '|---|---|---|---|');
  for (const r of reports) out.push(`| \`${r.name}\` | ${r.from} → ${r.to} | ${ICON[r.verdict]} ${r.verdict} | ${summary(r)} |`);
  out.push('');

  for (const r of reports) {
    if (r.verdict === 'safe' && !r.untouched.length && !r.notes.length) continue;
    out.push(`### ${ICON[r.verdict]} \`${r.name}\` ${r.from} → ${r.to}`, '');
    const breaking = r.findings.filter((f) => f.severity === 'breaking');
    const warnings = r.findings.filter((f) => f.severity === 'warning');
    if (breaking.length) {
      out.push('**Breaks your code:**', '');
      for (const f of breaking) out.push(...mdFinding(f));
      out.push('');
    }
    if (warnings.length) {
      out.push('**Worth a look:**', '');
      for (const f of warnings) out.push(...mdFinding(f));
      out.push('');
    }
    if (r.untouched.length) {
      out.push(`<details><summary>${r.untouched.length} breaking API change(s) that do <b>not</b> touch your code</summary>`, '');
      for (const ch of r.untouched.slice(0, 50)) out.push(`- ${ch.message}`);
      if (r.untouched.length > 50) out.push(`- …and ${r.untouched.length - 50} more`);
      out.push('', '</details>', '');
    }
    for (const n of r.notes) out.push(`> ${n}`, '');
    const meta = [`${r.filesScanned} files scanned`, `${r.usagesFound} usages`, `types: ${r.typesFrom ?? '?'} → ${r.typesTo ?? '?'}`];
    if (r.typechecked) meta.push(`type-checked with \`${r.typechecked}\``);
    out.push(`<sub>${meta.join(' · ')}</sub>`, '');
  }
  out.push(`<sub>Generated by [safebump](${REPO}). Static analysis of your code against the package typings. It cannot catch pure runtime behaviour changes.</sub>`);
  return out.join('\n') + '\n';
}

function mdFinding(f: { file: string; line: number; message: string; code?: string; detail?: string }): string[] {
  const lines = [`- \`${f.file}:${f.line}\`: ${f.message}`];
  if (f.code) lines.push(`  \`\`\`ts`, `  ${truncate(f.code, 200)}`, `  \`\`\``);
  if (f.detail) lines.push(`  <details><summary>signature</summary>`, '', '  ```', ...f.detail.split('\n').map((l) => '  ' + l), '  ```', '  </details>');
  return lines;
}

export function toJson(reports: PackageReport[]): string {
  return JSON.stringify({ verdict: overall(reports), packages: reports }, null, 2) + '\n';
}



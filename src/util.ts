import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

export function run(cmd: string, args: string[], cwd?: string): string {
  return execFileSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
    shell: process.platform === 'win32',
  });
}

export function tryRun(cmd: string, args: string[], cwd?: string): string | undefined {
  try {
    return run(cmd, args, cwd);
  } catch {
    return undefined;
  }
}

export function readJson<T = any>(file: string): T | undefined {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return undefined;
  }
}

export function parseJson<T = any>(text: string | undefined): T | undefined {
  if (!text) return undefined;
  try {
    return JSON.parse(text) as T;
  } catch {
    return undefined;
  }
}

const EXACT = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;
export const isExactVersion = (v: string) => EXACT.test(v);

export function truncate(s: string, n = 160): string {
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

let verbose = false;
export const setVerbose = (v: boolean) => {
  verbose = v;
};
export const debug = (...a: unknown[]) => {
  if (verbose) console.error('[safebump]', ...a);
};

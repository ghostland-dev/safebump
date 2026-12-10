import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import type { TypesLocation } from './fetch.js';
import { debug } from './util.js';

export interface TsError {
  file: string;
  line: number;
  code: number;
  message: string;
}

export function findProjectConfig(projectDir: string): string | undefined {
  for (const name of ['tsconfig.json', 'jsconfig.json']) {
    const p = path.join(projectDir, name);
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

/**
 * Type-checks the user's project with `pkg` resolved to the given typings
 * and returns diagnostics located in the user's own files.
 */
function diagnosticsWith(configPath: string, projectDir: string, pkg: string, types: TypesLocation): Map<string, TsError> {
  const cfg = ts.readConfigFile(configPath, ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(cfg.config ?? {}, ts.sys, path.dirname(configPath));
  const options: ts.CompilerOptions = {
    ...parsed.options,
    noEmit: true,
    incremental: false,
    composite: false,
    skipLibCheck: true,
  };
  options.paths = {
    ...(options.paths ?? {}),
    [pkg]: [types.entry],
    [`${pkg}/*`]: [path.join(types.dir, '*')],
  };
  if (!options.baseUrl && !options.pathsBasePath) options.baseUrl = path.dirname(configPath);

  const program = ts.createProgram({ rootNames: parsed.fileNames, options, projectReferences: parsed.projectReferences });
  const out = new Map<string, TsError>();
  const root = path.resolve(projectDir);
  for (const d of ts.getPreEmitDiagnostics(program)) {
    if (!d.file || d.start === undefined) continue;
    const abs = path.resolve(d.file.fileName);
    if (!abs.startsWith(root + path.sep) || abs.includes(`${path.sep}node_modules${path.sep}`)) continue;
    const { line } = d.file.getLineAndCharacterOfPosition(d.start);
    const file = path.relative(root, abs).split(path.sep).join('/');
    const err = { file, line: line + 1, code: d.code, message: ts.flattenDiagnosticMessageText(d.messageText, ' ') };
    out.set(`${file}:${err.line}:${d.code}`, err);
  }
  return out;
}

/** Errors that appear with the new typings but not with the old ones. */
export function differentialTypecheck(
  projectDir: string,
  pkg: string,
  oldTypes: TypesLocation,
  newTypes: TypesLocation,
): { errors: TsError[]; config?: string } {
  const config = findProjectConfig(projectDir);
  if (!config) return { errors: [] };
  debug('type-checking project with', oldTypes.source, 'then', newTypes.source);
  const before = diagnosticsWith(config, projectDir, pkg, oldTypes);
  const after = diagnosticsWith(config, projectDir, pkg, newTypes);
  const errors = [...after.entries()].filter(([k]) => !before.has(k)).map(([, v]) => v);
  return { errors, config: path.basename(config) };
}

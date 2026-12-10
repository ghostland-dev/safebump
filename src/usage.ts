import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import type { ApiSurface } from './api.js';

export type Via = 'import' | 'ref' | 'call' | 'new' | 'type';

export interface Usage {
  file: string; // relative to project root, posix
  line: number; // 1-based
  col: number;
  /** candidate API keys, most specific first */
  keys: string[];
  via: Via;
  /** argument count for calls (undefined when a spread is used) */
  args?: number;
  text: string;
}

const EXT = /\.(c|m)?(t|j)sx?$/;
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'out', 'coverage', '.git', '.next', '.nuxt', '.turbo', '.cache', 'vendor']);

export function listSourceFiles(root: string, targets: string[] = ['.']): string[] {
  const files: string[] = [];
  const walk = (p: string) => {
    let st: fs.Stats;
    try {
      st = fs.statSync(p);
    } catch {
      return;
    }
    if (st.isDirectory()) {
      const base = path.basename(p);
      if (p !== root && (SKIP_DIRS.has(base) || base.startsWith('.'))) return;
      for (const e of fs.readdirSync(p)) walk(path.join(p, e));
    } else if (EXT.test(p) && !/\.d\.(c|m)?ts$/.test(p)) {
      files.push(p);
    }
  };
  for (const t of targets) walk(path.resolve(root, t));
  return files;
}

function scriptKind(file: string): ts.ScriptKind {
  if (/\.tsx$/.test(file)) return ts.ScriptKind.TSX;
  if (/\.jsx$/.test(file)) return ts.ScriptKind.JSX;
  if (/\.(c|m)?ts$/.test(file)) return ts.ScriptKind.TS;
  return ts.ScriptKind.JS;
}

type Mode = 'named' | 'default' | 'namespace' | 'module';
interface Binding {
  key: string;
  mode: Mode;
}

const isPkg = (spec: string, pkg: string) => spec === pkg;

function requiredModule(e: ts.Expression | undefined): string | undefined {
  if (!e) return undefined;
  if (ts.isAwaitExpression(e)) e = e.expression;
  if (
    ts.isCallExpression(e) &&
    e.arguments.length === 1 &&
    ts.isStringLiteralLike(e.arguments[0]) &&
    ((ts.isIdentifier(e.expression) && e.expression.text === 'require') ||
      e.expression.kind === ts.SyntaxKind.ImportKeyword)
  ) {
    return e.arguments[0].text;
  }
  return undefined;
}

export function scanFile(file: string, root: string, pkg: string, surface: ApiSurface): Usage[] {
  const text = fs.readFileSync(file, 'utf8');
  if (!text.includes(pkg)) return [];
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(file));
  const rel = path.relative(root, file).split(path.sep).join('/');
  const lines = text.split(/\r?\n/);
  const locals = new Map<string, Binding>();
  const instances = new Map<string, string>();
  const usages: Usage[] = [];

  const resolve = (keys: string[]) => {
    const hit = keys.find((k) => surface.has(k));
    return hit ? [hit, ...keys.filter((k) => k !== hit)] : keys;
  };
  const push = (node: ts.Node, keys: string[], via: Via, args?: number) => {
    const { line, character } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    usages.push({ file: rel, line: line + 1, col: character + 1, keys: resolve(keys), via, args, text: (lines[line] ?? '').trim() });
  };

  // ---- pass 1: bindings ----
  const collect = (n: ts.Node) => {
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier) && isPkg(n.moduleSpecifier.text, pkg)) {
      const c = n.importClause;
      if (c?.name) locals.set(c.name.text, { key: 'default', mode: 'default' });
      const nb = c?.namedBindings;
      if (nb && ts.isNamespaceImport(nb)) locals.set(nb.name.text, { key: '', mode: 'namespace' });
      if (nb && ts.isNamedImports(nb)) {
        for (const el of nb.elements) {
          const imported = (el.propertyName ?? el.name).text;
          locals.set(el.name.text, { key: imported, mode: imported === 'default' ? 'default' : 'named' });
          if (imported !== 'default') push(el, [imported, `default.${imported}`], 'import');
        }
      }
    } else if (
      ts.isImportEqualsDeclaration(n) &&
      ts.isExternalModuleReference(n.moduleReference) &&
      ts.isStringLiteral(n.moduleReference.expression) &&
      isPkg(n.moduleReference.expression.text, pkg)
    ) {
      locals.set(n.name.text, { key: 'default', mode: 'module' });
    } else if (ts.isVariableDeclaration(n) && n.initializer) {
      let init = n.initializer;
      let member: string | undefined;
      if (ts.isPropertyAccessExpression(init) && requiredModule(init.expression) !== undefined) {
        member = init.name.text;
        init = init.expression;
      }
      const mod = requiredModule(init);
      if (mod !== undefined && isPkg(mod, pkg)) {
        if (member) {
          if (ts.isIdentifier(n.name)) locals.set(n.name.text, { key: member, mode: 'named' });
          push(n.initializer, [member, `default.${member}`], 'import');
        } else if (ts.isIdentifier(n.name)) {
          locals.set(n.name.text, { key: 'default', mode: 'module' });
        } else if (ts.isObjectBindingPattern(n.name)) {
          for (const el of n.name.elements) {
            if (!ts.isIdentifier(el.name)) continue;
            const prop = el.propertyName && ts.isIdentifier(el.propertyName) ? el.propertyName.text : el.name.text;
            locals.set(el.name.text, { key: prop, mode: 'named' });
            push(el, [prop, `default.${prop}`], 'import');
          }
        }
      }
    }
    ts.forEachChild(n, collect);
  };
  collect(sf);
  if (!locals.size) return usages;

  // ---- pass 2: references ----
  const isDeclarationName = (id: ts.Identifier): boolean => {
    const p = id.parent;
    if (!p) return true;
    if (
      ts.isImportSpecifier(p) ||
      ts.isImportClause(p) ||
      ts.isNamespaceImport(p) ||
      ts.isImportEqualsDeclaration(p) ||
      ts.isBindingElement(p)
    )
      return true;
    if (ts.isPropertyAccessExpression(p) && p.name === id) return true;
    if (ts.isQualifiedName(p) && p.right === id) return true;
    if (ts.isShorthandPropertyAssignment(p)) return false;
    if ((p as { name?: ts.Node }).name === id) return true;
    return false;
  };

  const visit = (n: ts.Node) => {
    if (ts.isIdentifier(n) && !isDeclarationName(n)) handle(n);
    ts.forEachChild(n, visit);
  };

  const handle = (id: ts.Identifier) => {
    const b = locals.get(id.text);
    const inst = b ? undefined : instances.get(id.text);
    if (!b && !inst) return;

    const segs: string[] = [];
    let cur: ts.Node = id;
    while (segs.length < 2) {
      const p: ts.Node = cur.parent;
      if (ts.isPropertyAccessExpression(p) && p.expression === cur) {
        segs.push(p.name.text);
        cur = p;
      } else if (ts.isQualifiedName(p) && p.left === cur) {
        segs.push(p.right.text);
        cur = p;
      } else break;
    }

    let keys: string[];
    if (inst) {
      if (!segs.length) return;
      keys = [`${inst}#${segs[0]}`];
    } else if (b!.mode === 'namespace') {
      if (!segs.length) return;
      keys = segs.length > 1 ? [`${segs[0]}.${segs[1]}`, segs[0]] : [segs[0]];
    } else if (b!.mode === 'module') {
      if (!segs.length) keys = ['default'];
      else
        keys = segs.length > 1
          ? [`default.${segs[0]}.${segs[1]}`, `${segs[0]}.${segs[1]}`, `default.${segs[0]}`, segs[0]]
          : [`default.${segs[0]}`, segs[0]];
    } else {
      const k = b!.key;
      const alt = k === 'default' ? k : `default.${k}`;
      keys = segs.length ? [`${k}.${segs[0]}`, `${alt}.${segs[0]}`, k, alt] : [k, alt];
    }

    const p = cur.parent;
    let via: Via = 'ref';
    let args: number | undefined;
    if (ts.isCallExpression(p) && p.expression === cur) {
      via = 'call';
      args = p.arguments.some(ts.isSpreadElement) ? undefined : p.arguments.length;
    } else if (ts.isNewExpression(p) && p.expression === cur) {
      via = 'new';
      args = p.arguments?.some(ts.isSpreadElement) ? undefined : (p.arguments?.length ?? 0);
      const decl = p.parent;
      if (ts.isVariableDeclaration(decl) && ts.isIdentifier(decl.name)) {
        const resolved = keys.find((k) => surface.has(k)) ?? keys[0];
        instances.set(decl.name.text, resolved);
      }
    } else if (ts.isTypeReferenceNode(p) || ts.isExpressionWithTypeArguments(p) || ts.isTypeQueryNode(p)) {
      via = 'type';
    }
    push(id, keys, via, args);
  };
  visit(sf);
  return usages;
}

export function scanUsages(files: string[], root: string, pkg: string, surface: ApiSurface): Usage[] {
  return files.flatMap((f) => {
    try {
      return scanFile(f, root, pkg, surface);
    } catch {
      return [];
    }
  });
}

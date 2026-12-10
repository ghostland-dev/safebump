import ts from 'typescript';

export interface Param {
  name: string;
  optional: boolean;
  rest: boolean;
  type: string;
}
export interface Sig {
  params: Param[];
  returns: string;
}
export type EntryKind =
  | 'function'
  | 'class'
  | 'interface'
  | 'type'
  | 'variable'
  | 'enum'
  | 'namespace'
  | 'member'
  | 'unknown';

export interface ApiEntry {
  kind: EntryKind;
  /** exists at runtime (not type-only) */
  isValue: boolean;
  type: string;
  optional?: boolean;
  call?: Sig[];
  construct?: Sig[];
}

/**
 * Keys:  "foo"            top-level export
 *        "foo.bar"        static / value property of an export
 *        "Foo#bar"        instance member of a class or interface
 *        "default"        default export (or `export =` value)
 */
export type ApiSurface = Map<string, ApiEntry>;

const FLAGS = ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.UseSingleQuotesForStringLiteralType;

export function compilerOptionsForTypings(): ts.CompilerOptions {
  return {
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
    moduleResolution: ts.ModuleResolutionKind.Node10,
    esModuleInterop: true,
    allowSyntheticDefaultImports: true,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
    types: [],
  };
}

export function extractApi(entryFile: string, pkgName: string): ApiSurface {
  const program = ts.createProgram([entryFile], compilerOptionsForTypings());
  const checker = program.getTypeChecker();
  const sf = program.getSourceFile(entryFile);
  const surface: ApiSurface = new Map();
  if (!sf) return surface;

  let moduleSym = checker.getSymbolAtLocation(sf);
  if (!moduleSym) {
    moduleSym = checker
      .getAmbientModules()
      .find((m) => m.getName().replace(/^["']|["']$/g, '') === pkgName);
  }
  if (!moduleSym) return surface;

  const str = (t: ts.Type) =>
    checker.typeToString(t, undefined, FLAGS).replace(/import\("[^"]*"\)\./g, '');

  const sigOf = (sig: ts.Signature, ctx: ts.Node): Sig => ({
    params: sig.getParameters().map((p) => {
      const d = p.valueDeclaration && ts.isParameter(p.valueDeclaration) ? p.valueDeclaration : undefined;
      return {
        name: p.getName(),
        optional: d ? checker.isOptionalParameter(d) || !!d.questionToken || !!d.initializer : false,
        rest: !!d?.dotDotDotToken,
        type: str(checker.getTypeOfSymbolAtLocation(p, d ?? ctx)),
      };
    }),
    returns: str(sig.getReturnType()),
  });

  /** properties declared by the package itself (not String.prototype & co, no symbol-keyed members) */
  const ownProps = (t: ts.Type): ts.Symbol[] => {
    if (t.flags & (ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike | ts.TypeFlags.BooleanLike | ts.TypeFlags.BigIntLike | ts.TypeFlags.ESSymbolLike | ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void)) return [];
    return checker.getPropertiesOfType(t).filter((p) => {
      if (p.getName().startsWith('__@')) return false;
      const decls = p.declarations ?? [];
      return !decls.length || !decls.every((d) => program.isSourceFileDefaultLibrary(d.getSourceFile()));
    });
  };

  const addMember = (key: string, p: ts.Symbol, ctx: ts.Node) => {
    const d = p.valueDeclaration ?? p.declarations?.[0] ?? ctx;
    const t = checker.getTypeOfSymbolAtLocation(p, d);
    const e: ApiEntry = {
      kind: 'member',
      isValue: true,
      type: str(t),
      optional: (p.flags & ts.SymbolFlags.Optional) !== 0,
    };
    const calls = t.getCallSignatures();
    if (calls.length) e.call = calls.map((s) => sigOf(s, d));
    const cons = t.getConstructSignatures();
    if (cons.length) e.construct = cons.map((s) => sigOf(s, d));
    surface.set(key, e);
  };

  const addSymbol = (key: string, s: ts.Symbol) => {
    let sym = s;
    if (sym.flags & ts.SymbolFlags.Alias) sym = checker.getAliasedSymbol(sym);
    const decl = sym.valueDeclaration ?? sym.declarations?.[0];
    const f = sym.flags;
    const kind: EntryKind =
      f & ts.SymbolFlags.Class
        ? 'class'
        : f & ts.SymbolFlags.Function
          ? 'function'
          : f & ts.SymbolFlags.Enum
            ? 'enum'
            : f & ts.SymbolFlags.Variable
              ? 'variable'
              : f & ts.SymbolFlags.Interface
                ? 'interface'
                : f & ts.SymbolFlags.TypeAlias
                  ? 'type'
                  : f & (ts.SymbolFlags.ValueModule | ts.SymbolFlags.NamespaceModule)
                    ? 'namespace'
                    : 'unknown';
    const isValue = (f & ts.SymbolFlags.Value) !== 0;
    const entry: ApiEntry = { kind, isValue, type: kind };
    const ctx = decl ?? sf;

    if (isValue && decl) {
      const vt = checker.getTypeOfSymbolAtLocation(sym, decl);
      entry.type = str(vt);
      const calls = vt.getCallSignatures();
      if (calls.length) entry.call = calls.map((x) => sigOf(x, ctx));
      const cons = vt.getConstructSignatures();
      if (cons.length) entry.construct = cons.map((x) => sigOf(x, ctx));
      for (const p of ownProps(vt)) {
        if (p.getName() === 'prototype') continue;
        addMember(`${key}.${p.getName()}`, p, ctx);
      }
    }
    if (f & (ts.SymbolFlags.Class | ts.SymbolFlags.Interface)) {
      const dt = checker.getDeclaredTypeOfSymbol(sym);
      for (const p of ownProps(dt)) addMember(`${key}#${p.getName()}`, p, ctx);
    }
    if (!isValue && f & ts.SymbolFlags.TypeAlias) {
      entry.type = checker
        .typeToString(checker.getDeclaredTypeOfSymbol(sym), undefined, FLAGS | ts.TypeFormatFlags.InTypeAlias)
        .replace(/import\("[^"]*"\)\./g, '');
    }
    surface.set(key, entry);
  };

  const exportEq = moduleSym.exports?.get(ts.escapeLeadingUnderscores('export='));
  if (exportEq) addSymbol('default', exportEq);
  for (const s of checker.getExportsOfModule(moduleSym)) {
    if (s.getName() === 'export=') continue;
    addSymbol(s.getName(), s);
  }
  return surface;
}

// ---------- arity helpers ----------

export function minArgs(sig: Sig): number {
  let min = 0;
  sig.params.forEach((p, i) => {
    if (!p.optional && !p.rest) min = i + 1;
  });
  return min;
}
export function maxArgs(sig: Sig): number {
  return sig.params.some((p) => p.rest) ? Infinity : sig.params.length;
}
export function accepts(sigs: Sig[] | undefined, n: number): boolean {
  return !!sigs?.some((s) => n >= minArgs(s) && n <= maxArgs(s));
}
export function sigText(s: Sig): string {
  const ps = s.params.map((p) => `${p.rest ? '...' : ''}${p.name}${p.optional ? '?' : ''}: ${p.type}`);
  return `(${ps.join(', ')}) => ${s.returns}`;
}

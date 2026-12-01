import { createHash } from 'node:crypto';
import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import { extname, join, posix, relative, resolve, sep } from 'node:path';
import ts from 'typescript';

export interface SourceSymbol { id: string; name: string; qualified_name: string; kind: string; line: number; end_line: number; signature: string; hash: string }
export interface SourceFile { path: string; hash: string; size: number; language: string; parse_status: 'parsed' | 'syntax_error' | 'unsupported' | 'too_large'; symbols: SourceSymbol[]; imports: string[]; resolved_imports: string[]; diagnostics: string[] }
export interface ScanConfig { include?: string[]; exclude?: string[]; language_adapters?: string[] }
const ignoredDirectories = new Set(['.git', '.clt', 'node_modules', 'dist', 'build', 'coverage', '.next', '.vite', '.pnpm-store', 'vendor', '__pycache__', '.venv']);
const secret = /(^|\/)(\.env(?:\..*)?|.*\.(?:pem|key|p12|pfx)|id_rsa|id_ed25519|credentials|\.npmrc|\.aws)(\/|$)/i;
const binaryExtensions = new Set(['.docx', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.zip', '.gz', '.woff', '.woff2', '.ttf', '.mp4', '.sqlite', '.db', '.DS_Store']);
const hash = (value: string | Buffer) => 'sha256:' + createHash('sha256').update(value).digest('hex');
const slash = (path: string) => path.split(sep).join('/');

function globMatch(path: string, glob: string) {
  if (glob.endsWith('/**') && (path === glob.slice(0, -3) || path.startsWith(glob.slice(0, -2)))) return true;
  let pattern = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === '*' && glob[i + 1] === '*') { i++; if (glob[i + 1] === '/') { i++; pattern += '(?:.*/)?'; } else pattern += '.*'; }
    else if (c === '*') pattern += '[^/]*';
    else if (c === '?') pattern += '[^/]';
    else pattern += c.replace(/[|\\{}()[\]^$+?.]/g, '\\$&');
  }
  return new RegExp('^' + pattern + '$').test(path);
}

function analyze(path: string, content: string, bytes: Buffer): SourceFile {
  const extension = extname(path).toLowerCase();
  const language = /\.[cm]?tsx?$/.test(path) ? 'typescript' : /\.[cm]?jsx?$/.test(path) ? 'javascript' : ({ '.py': 'python', '.rs': 'rust', '.go': 'go', '.java': 'java', '.swift': 'swift', '.c': 'c', '.cpp': 'cpp', '.css': 'css', '.html': 'html', '.json': 'json', '.yaml': 'yaml', '.yml': 'yaml', '.md': 'markdown' }[extension] ?? 'unknown');
  const result: SourceFile = { path, hash: hash(bytes), size: bytes.length, language, parse_status: 'unsupported', symbols: [], imports: [], resolved_imports: [], diagnostics: [] };
  if (language !== 'typescript' && language !== 'javascript') return result;
  const source = ts.createSourceFile(path, content, ts.ScriptTarget.Latest, true, /x$/.test(extension) ? ts.ScriptKind.TSX : language === 'javascript' ? ts.ScriptKind.JS : ts.ScriptKind.TS);
  const parseDiagnostics = (source as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] }).parseDiagnostics;
  result.diagnostics = parseDiagnostics.map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
  result.parse_status = parseDiagnostics.length ? 'syntax_error' : 'parsed';
  function visit(node: ts.Node, parent: string[] = []) {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) result.imports.push(node.moduleSpecifier.text);
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) result.diagnostics.push('Dynamic import: dependency coverage is incomplete.');
    const declaration = ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node) || ts.isVariableDeclaration(node) || ts.isMethodDeclaration(node);
    const named = node as ts.NamedDeclaration;
    const name = declaration && named.name ? named.name.getText(source) : '';
    let childrenParent = parent;
    if (name) {
      const qualified = [...parent, name].join('.');
      const text = node.getText(source);
      const signature = text.split('{')[0]!.split('=>')[0]!.replace(/\s+/g, ' ').slice(0, 1000);
      result.symbols.push({ id: hash(`${path}:${qualified}:${ts.SyntaxKind[node.kind]}:${signature}`), name, qualified_name: qualified, kind: ts.SyntaxKind[node.kind], line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, end_line: source.getLineAndCharacterOfPosition(node.getEnd()).line + 1, signature, hash: hash(text) });
      childrenParent = [...parent, name];
    }
    ts.forEachChild(node, child => visit(child, childrenParent));
  }
  visit(source);
  return result;
}

/** Structural scan only. Unsupported languages and unresolved imports stay explicit. */
export async function scanProject(root: string, config: ScanConfig = {}): Promise<SourceFile[]> {
  const canonicalRoot = await realpath(root);
  const files: SourceFile[] = [];
  async function walk(directory: string) {
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const absolute = join(directory, entry.name);
      const path = slash(relative(canonicalRoot, absolute));
      if (secret.test(path) || (config.exclude ?? []).some(glob => globMatch(path, glob))) continue;
      const stat = await lstat(absolute).catch(() => null);
      if (!stat || stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) { if (!ignoredDirectories.has(entry.name)) await walk(absolute); continue; }
      if (!stat.isFile() || binaryExtensions.has(extname(entry.name).toLowerCase()) || entry.name.startsWith('.')) continue;
      if (!(config.include ?? ['**/*']).some(glob => globMatch(path, glob))) continue;
      if (files.length >= 10000) throw new Error('SCAN_BUDGET_EXCEEDED: maximum 10000 files; narrow include paths');
      if (stat.size > 2 * 1024 * 1024) { files.push({ path, hash: '', size: stat.size, language: 'unknown', parse_status: 'too_large', symbols: [], imports: [], resolved_imports: [], diagnostics: ['File exceeds the 2 MiB analysis budget.'] }); continue; }
      const resolved = await realpath(absolute).catch(() => null);
      if (!resolved || !resolved.startsWith(canonicalRoot + sep)) continue;
      const bytes = await readFile(absolute).catch(() => null);
      if (!bytes || bytes.subarray(0, 8192).includes(0)) continue;
      const file = analyze(path, bytes.toString('utf8'), bytes);
      if (config.language_adapters && !config.language_adapters.includes('typescript') && ['typescript', 'javascript'].includes(file.language)) { file.parse_status = 'unsupported'; file.symbols = []; file.diagnostics.push('TypeScript adapter disabled.'); }
      files.push(file);
    }
  }
  await walk(canonicalRoot);
  const known = new Set(files.map(file => file.path));
  for (const file of files) {
    for (const specifier of file.imports) {
      if (!specifier.startsWith('.')) continue;
      const base = posix.normalize(posix.join(posix.dirname(file.path), specifier));
      const candidates = [base, base.replace(/\.js$/, '.ts'), base + '.ts', base + '.tsx', base + '.js', base + '/index.ts', base + '/index.tsx', base + '/index.js'];
      const found = candidates.find(path => known.has(path));
      if (found) file.resolved_imports.push(found);
      else file.diagnostics.push(`Unresolved relative import: ${specifier}`);
    }
  }
  return files;
}

export function diffSources(before: SourceFile[], after: SourceFile[]) {
  const old = new Map(before.map(file => [file.path, file]));
  const current = new Map(after.map(file => [file.path, file]));
  return {
    added: after.filter(file => !old.has(file.path)).map(file => file.path),
    changed: after.filter(file => old.has(file.path) && old.get(file.path)!.hash !== file.hash).map(file => file.path),
    deleted: before.filter(file => !current.has(file.path)).map(file => file.path),
    limitations: ['Renames are conservatively reported as add/delete; identity is not inferred from line numbers.', 'Static imports are structural evidence; dynamic runtime dependencies may be unknown.'],
  };
}

import { existsSync, lstatSync, mkdirSync, renameSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { canonicalHash, type CltObject } from '@clt/spec';
import type { SourceFile } from '@clt/analyzer';
import type { CltEvent } from '@clt/events';

export interface SearchMatch { id: string; kind: string; name: string; revision: number; hash: string; description: string; score: number }
export interface IndexedReference { source: string; target: string; revision?: number; hash?: string; type: string }

export function objectReferences(object: CltObject): IndexedReference[] {
  const refs: IndexedReference[] = [];
  function visit(value: unknown, field: string) {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) { for (const item of value) visit(item, field); return; }
    const record = value as Record<string, unknown>;
    if (typeof record.id === 'string' && record !== object && (typeof record.revision === 'number' || Object.keys(record).every(key => ['id', 'revision', 'hash', 'namespace', 'package_version'].includes(key)))) {
      const type = field === 'subject_refs' ? 'evidence_for' : field === 'subject_ref' ? 'implements' : field === 'parent_refs' ? 'derived_from' : field === 'evidence_refs' || field === 'verification_refs' ? 'validates' : 'depends_on';
      refs.push({ source: object.id, target: record.id, ...(typeof record.revision === 'number' ? { revision: record.revision } : {}), ...(typeof record.hash === 'string' ? { hash: record.hash } : {}), type });
      return;
    }
    for (const [key, item] of Object.entries(record)) visit(item, key);
  }
  for (const [field, value] of Object.entries(object)) if (field !== 'provenance') visit(value, field);
  return refs;
}

/** Disposable per-worktree materialized view. All authoritative data lives elsewhere. */
export class DerivedIndex {
  private db: DatabaseSync;
  readonly warnings: string[] = [];
  constructor(readonly path: string) {
    mkdirSync(dirname(path), { recursive: true });
    if (existsSync(path) && lstatSync(path).isSymbolicLink()) throw new Error('PATH_ESCAPE: index cannot be a symlink');
    let db: DatabaseSync | undefined;
    try { db = new DatabaseSync(path); const check = db.prepare('PRAGMA quick_check').get(); if (check?.quick_check !== 'ok') throw new Error('INDEX_CORRUPT'); }
    catch (error) { db?.close(); if (existsSync(path)) { const suffix = `.corrupt-${Date.now()}`; renameSync(path, path + suffix); for (const sidecar of ['-wal', '-shm']) if (existsSync(path + sidecar)) renameSync(path + sidecar, path + sidecar + suffix); this.warnings.push('Corrupt derived database preserved; rebuild required.'); } db = new DatabaseSync(path); }
    this.db = db;
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA foreign_keys=ON;
      PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS metadata(key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT OR IGNORE INTO metadata VALUES('schema_version','1');
      CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS objects(id TEXT NOT NULL, revision INTEGER NOT NULL, kind TEXT NOT NULL, hash TEXT NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL, status TEXT, json TEXT NOT NULL, PRIMARY KEY(id,revision));
      CREATE VIEW IF NOT EXISTS latest_objects AS SELECT o.* FROM objects o WHERE revision=(SELECT MAX(revision) FROM objects WHERE id=o.id);
      CREATE TABLE IF NOT EXISTS refs(source TEXT NOT NULL,target TEXT NOT NULL,revision INTEGER,hash TEXT,type TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS graph_nodes(id TEXT PRIMARY KEY, kind TEXT NOT NULL, json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS graph_edges(source TEXT NOT NULL,target TEXT NOT NULL,type TEXT NOT NULL,provenance TEXT NOT NULL,confidence TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS files(path TEXT PRIMARY KEY,hash TEXT NOT NULL,parse_status TEXT NOT NULL,json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS symbols(id TEXT PRIMARY KEY,path TEXT NOT NULL REFERENCES files(path) ON DELETE CASCADE,json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS bindings(id TEXT PRIMARY KEY,json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS evidence_index(id TEXT PRIMARY KEY,json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS evolution_index(id TEXT PRIMARY KEY,json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS git_refs(id TEXT PRIMARY KEY,json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS event_index(seq INTEGER PRIMARY KEY,event_id TEXT NOT NULL UNIQUE,json TEXT NOT NULL);
      CREATE VIRTUAL TABLE IF NOT EXISTS search_index USING fts5(id UNINDEXED,name,description,body,tokenize='unicode61');
    `);
  }

  rebuild(objects: CltObject[], files: SourceFile[] = [], events: CltEvent[] = []): void {
    const db = this.db;
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const table of ['symbols', 'files', 'objects', 'refs', 'graph_nodes', 'graph_edges', 'bindings', 'evidence_index', 'evolution_index', 'event_index', 'search_index']) db.exec(`DELETE FROM ${table}`);
      const objectStmt = db.prepare('INSERT INTO objects VALUES(?,?,?,?,?,?,?,?)');
      const searchStmt = db.prepare('INSERT INTO search_index VALUES(?,?,?,?)');
      const nodeStmt = db.prepare('INSERT OR REPLACE INTO graph_nodes VALUES(?,?,?)');
      const edgeStmt = db.prepare('INSERT INTO graph_edges VALUES(?,?,?,?,?)');
      const refStmt = db.prepare('INSERT INTO refs VALUES(?,?,?,?,?)');
      const latest = new Map<string, CltObject>();
      for (const object of objects) {
        objectStmt.run(object.id, object.revision, object.kind, canonicalHash(object), object.name, object.description ?? '', JSON.stringify(object.status ?? {}), JSON.stringify(object));
        if ((latest.get(object.id)?.revision ?? 0) < object.revision) latest.set(object.id, object);
      }
      for (const object of latest.values()) {
        searchStmt.run(object.id, object.name, object.description ?? '', JSON.stringify(object));
        nodeStmt.run(object.id, object.kind, JSON.stringify({ id: object.id, kind: object.kind, name: object.name }));
        for (const ref of objectReferences(object)) { refStmt.run(ref.source, ref.target, ref.revision ?? null, ref.hash ?? null, ref.type); edgeStmt.run(ref.source, ref.target, ref.type, 'canonical_reference', 'declared'); }
        const table = object.kind === 'binding' ? 'bindings' : object.kind === 'proof' ? 'evidence_index' : object.kind === 'evolution' ? 'evolution_index' : null;
        if (table) db.prepare(`INSERT INTO ${table} VALUES(?,?)`).run(object.id, JSON.stringify(object));
        if (object.kind === 'binding') edgeStmt.run(object.id, 'file:' + object.relative_path, String(object.binding_kind), 'canonical_binding', String(object.confidence));
      }
      const fileStmt = db.prepare('INSERT INTO files VALUES(?,?,?,?)');
      const symbolStmt = db.prepare('INSERT OR REPLACE INTO symbols VALUES(?,?,?)');
      for (const file of files) {
        fileStmt.run(file.path, file.hash, file.parse_status, JSON.stringify(file));
        nodeStmt.run('file:' + file.path, 'file', JSON.stringify({ id: 'file:' + file.path, kind: 'file', name: file.path }));
        for (const symbol of file.symbols) symbolStmt.run(symbol.id, file.path, JSON.stringify(symbol));
        for (const target of file.resolved_imports) edgeStmt.run('file:' + file.path, 'file:' + target, 'depends_on', 'typescript_static_import', 'structural');
      }
      const eventStmt = db.prepare('INSERT INTO event_index VALUES(?,?,?)');
      for (const event of events) eventStmt.run(event.seq, event.event_id, JSON.stringify(event));
      const metadata = db.prepare('INSERT OR REPLACE INTO metadata VALUES(?,?)');
      metadata.run('generation', String(Number(this.metadata().generation ?? 0) + 1));
      metadata.run('source_fingerprint', canonicalHash({ objects: [...latest.values()].map(object => [object.id, canonicalHash(object)]).sort(), files: files.map(file => [file.path, file.hash]).sort() }));
      metadata.run('rebuilt_at', new Date().toISOString());
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }

  search(query: string, limit = 20): SearchMatch[] {
    const cap = Math.max(1, Math.min(100, Math.floor(limit)));
    const words = query.match(/[\p{L}\p{N}_-]+/gu)?.slice(0, 20) ?? [];
    if (!words.length) return [];
    // User text is data; FTS operators and quote injection never become query syntax.
    const safe = words.map(word => '"' + word.replace(/"/g, '""') + '"*').join(' OR ');
    return this.db.prepare(`SELECT o.id,o.kind,o.name,o.revision,o.hash,o.description,bm25(search_index) AS score FROM search_index JOIN latest_objects o ON o.id=search_index.id WHERE search_index MATCH ? ORDER BY score,o.id LIMIT ?`).all(safe, cap) as unknown as SearchMatch[];
  }
  getObject(id: string): CltObject | undefined {
    const row = this.db.prepare('SELECT json FROM latest_objects WHERE id=?').get(id) as { json: string } | undefined;
    return row ? JSON.parse(row.json) as CltObject : undefined;
  }
  graph() {
    return { nodes: this.db.prepare('SELECT json FROM graph_nodes ORDER BY id').all().map(row => JSON.parse(String(row.json))), edges: this.db.prepare('SELECT source,target,type,provenance,confidence FROM graph_edges ORDER BY source,target').all() };
  }
  metadata(): Record<string, string> { return Object.fromEntries(this.db.prepare('SELECT key,value FROM metadata').all().map(row => [String(row.key), String(row.value)])); }
  close() { this.db.close(); }
}

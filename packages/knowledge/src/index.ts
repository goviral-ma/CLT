import { z } from 'zod';
import { canonicalHash, validateObject, validateReferences, type CltObject, type Dna, type Ref } from '@clt/spec';
import { validate } from '@clt/verification';
export { createSeedKnowledge, intervalVariables, positiveIntervals, disjointIntervals, intervalTheorem } from './seeds.js';

const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const identifier = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/);
const version = z.string().regex(/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/);
const lockedRef = z.object({ id: identifier, revision: z.number().int().positive(), hash: digest }).strict();
export const knowledgeManifestSchema = z.object({
  schema_version: z.literal('0.1'), namespace: identifier, package_id: identifier, version,
  content_hashes: z.record(digest), dependency_lock: z.array(lockedRef),
  license: z.string().min(1).max(200), authors: z.array(z.string().min(1).max(200)).min(1).max(100),
  review_status: z.enum(['unreviewed','reviewed']), visibility: z.enum(['local','public']),
  created_at: z.string().datetime(),
}).strict();
export interface KnowledgePackage { manifest: z.infer<typeof knowledgeManifestSchema>; entries: CltObject[] }
export class KnowledgeError extends Error {
  constructor(public readonly code: string, message: string) { super(message); }
}
export interface ExportOptions {
  namespace: string; package_id: string; version: string; license: string; authors: string[];
  include_local?: boolean; created_at?: string;
}
export interface ExportPreview {
  package: KnowledgePackage; manifest_hash: string; included: string[];
  excluded: { id: string; reason: string }[]; warnings: string[];
}
/** Only the methods needed by offline imports; no engine, filesystem or network access. */
export interface KnowledgeStore {
  listObjects(): Promise<CltObject[]>;
  upsertObject(value: unknown, expected?: {expectedRevision?: number}): Promise<CltObject>;
  readDna(): Promise<Dna>;
  writeDna(value: unknown, expected: {expectedRevision: number}): Promise<Dna>;
  putArtifact(bytes: string): Promise<{hash: string; path: string}>;
}

function refs(object: unknown): Ref[] {
  const found: Ref[] = [];
  function walk(value: unknown): void {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) { value.forEach(walk); return; }
    const record = value as Record<string,unknown>;
    if (typeof record.id === 'string' && typeof record.revision === 'number' && !('kind' in record) && Object.keys(record).every(key => ['id','revision','hash','namespace','package_version'].includes(key))) {
      found.push(record as unknown as Ref); return;
    }
    for (const [key,child] of Object.entries(record)) if (!['extensions','provenance','source_provenance','examples'].includes(key)) walk(child);
  }
  walk(object); return found;
}
function sanitizePublicMetadata(object: CltObject): CltObject {
  const cleaned = structuredClone(object);
  delete cleaned.extensions;
  cleaned.provenance = {
    actor_type: 'import', actor_id: 'knowledge-package', created_at: object.provenance.created_at, source_refs: [],
  };
  // Local source paths and account identities do not belong in an abstract package.
  cleaned.source_provenance = (Array.isArray(object.source_provenance) ? object.source_provenance : [])
    .filter((source: unknown) => typeof source === 'string' && /^https:\/\/[^\s]+$/.test(source));
  return validateObject(cleaned);
}

/** A preview is pure: no files are read or exported, and private records are always excluded. */
export function previewExport(objects: CltObject[], options: ExportOptions): ExportPreview {
  const excluded: ExportPreview['excluded'] = [];
  let entries: CltObject[] = [];
  const seen = new Set<string>();
  for (const candidate of objects) {
    const object = validateObject(candidate);
    if(seen.has(object.id))throw new KnowledgeError('DUPLICATE_ID',`Duplicate export ID: ${object.id}`);
    seen.add(object.id);
    let reason: string | undefined;
    if (object.kind !== 'knowledge') reason = 'Only abstract knowledge records can be exported; bindings, source, runtime and audit records are excluded';
    else if (object.visibility === 'private') reason = 'Private knowledge is excluded';
    else if (object.visibility !== 'public' && !options.include_local) reason = 'Local knowledge requires explicit include_local approval';
    else if (object.visibility === 'public' && object.license === 'UNLICENSED') reason = 'Public knowledge needs an explicit redistribution license';
    if (reason) excluded.push({id:object.id,reason});
    else entries.push(sanitizePublicMetadata(object));
  }
  // Preserve complete dependency closure rather than exporting dangling project references.
  let changed = true;
  while (changed) {
    changed = false;
    const ids = new Set(entries.map(entry => entry.id));
    entries = entries.filter(entry => {
      const missing = refs(entry).find(reference => reference.namespace || !ids.has(reference.id));
      if (!missing) return true;
      excluded.push({id:entry.id,reason:`Dependency/evidence ${missing.id} is outside the selected abstract package`});
      changed = true; return false;
    });
  }
  const byId = new Map(entries.map(entry => [entry.id,entry]));
  function pin(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(pin);
    if (!value || typeof value !== 'object') return value;
    const record = value as Record<string,unknown>;
    if (typeof record.id === 'string' && typeof record.revision === 'number' && !('kind' in record) && Object.keys(record).every(key => ['id','revision','hash'].includes(key))) {
      const target = byId.get(record.id);
      if (!target || target.revision !== record.revision) throw new KnowledgeError('DEPENDENCY_MISMATCH', `Cannot pin ${record.id}@${record.revision}`);
      return {...record,hash:canonicalHash(target)};
    }
    return Object.fromEntries(Object.entries(record).map(([key,child]) => [key, ['extensions','examples','source_provenance'].includes(key) ? child : pin(child)]));
  }
  // Cyclic package dependencies are rejected. Pin in dependency order so hashes stay stable.
  const pending = new Map(entries.map(entry => [entry.id,entry]));
  const pinned = new Map<string,CltObject>();
  while (pending.size) {
    let progress = false;
    for (const [id,entry] of pending) {
      if (refs(entry).some(reference => !pinned.has(reference.id))) continue;
      for (const [key,value] of pinned) byId.set(key,value);
      pinned.set(id, validateObject(pin(entry)));
      pending.delete(id); progress = true;
    }
    if (!progress) throw new KnowledgeError('DEPENDENCY_CYCLE', 'Cyclic knowledge packages are unsupported');
  }
  entries = [...pinned.values()].sort((a,b) => a.id.localeCompare(b.id));
  const manifest = knowledgeManifestSchema.parse({
    schema_version:'0.1',namespace:options.namespace,package_id:options.package_id,version:options.version,
    content_hashes:Object.fromEntries(entries.map(entry => [entry.id,canonicalHash(entry)])),
    dependency_lock:entries.map(entry => ({id:entry.id,revision:entry.revision,hash:canonicalHash(entry)})),
    license:options.license,authors:options.authors,review_status:'unreviewed',
    visibility:entries.some(entry => entry.visibility !== 'public') ? 'local' : 'public',created_at:options.created_at ?? new Date().toISOString(),
  });
  const pkg = validateKnowledgePackage({manifest,entries});
  return {package:pkg,manifest_hash:canonicalHash(manifest),included:entries.map(entry=>entry.id),excluded,warnings:[
    'Preview contains abstract records only; review definitions, examples and assumptions before sharing. Nothing has been uploaded.',
    ...(manifest.visibility === 'local' ? ['This package includes local material. Review and explicitly authorize sharing; visibility and copyright permission are separate.'] : []),
    'Package review status is unreviewed. A matching hash establishes integrity, not trust or mathematical truth.',
  ]};
}

export function validateKnowledgePackage(value: unknown): KnowledgePackage {
  if (JSON.stringify(value).length > 2*1024*1024) throw new KnowledgeError('PACKAGE_BUDGET', 'Knowledge package exceeds 2 MiB');
  const raw = z.object({manifest:knowledgeManifestSchema,entries:z.array(z.unknown()).max(1000)}).strict().parse(value);
  const entries = raw.entries.map(validateObject);
  const seen = new Set<string>();
  for (const entry of entries) {
    if (entry.kind !== 'knowledge') throw new KnowledgeError('INVALID_KIND', 'Knowledge packages contain only abstract knowledge, never source, bindings or runtime records');
    if (seen.has(entry.id)) throw new KnowledgeError('DUPLICATE_ID', `Duplicate package ID: ${entry.id}`);
    seen.add(entry.id);
    if (entry.visibility === 'private') throw new KnowledgeError('PRIVATE_ENTRY', 'Private records cannot be packaged');
    if (raw.manifest.visibility === 'public' && (entry.visibility !== 'public' || entry.license === 'UNLICENSED')) throw new KnowledgeError('VISIBILITY_MISMATCH', 'Public packages require public entries with explicit licenses');
    if (canonicalHash(entry) !== raw.manifest.content_hashes[entry.id]) throw new KnowledgeError('HASH_MISMATCH', `Entry was modified: ${entry.id}`);
    {
      const checked = validate((entry.expression ?? {op:'literal',type:'Bool',value:true}) as Parameters<typeof validate>[0], (entry.variables ?? {}) as Parameters<typeof validate>[1]);
      if (!checked.valid && !checked.errors.every(error => error.code === 'UNSUPPORTED')) throw new KnowledgeError('INVALID_EXPRESSION', `${entry.id}: ${checked.errors[0]!.message}`);
    }
  }
  if (Object.keys(raw.manifest.content_hashes).length !== entries.length || raw.manifest.dependency_lock.length !== entries.length) throw new KnowledgeError('MANIFEST_MISMATCH', 'Manifest entries and lock must match the exact package contents');
  for (const entry of entries) {
    const lock = raw.manifest.dependency_lock.filter(reference => reference.id === entry.id);
    if (lock.length !== 1 || lock[0]!.revision !== entry.revision || lock[0]!.hash !== canonicalHash(entry)) throw new KnowledgeError('LOCK_MISMATCH', `Wrong pinned revision for ${entry.id}`);
    for (const reference of refs(entry)) {
      if (!reference.hash || reference.namespace) throw new KnowledgeError('UNPINNED_REFERENCE', `Knowledge dependency must be internally hash-pinned: ${reference.id}`);
    }
  }
  const issues = validateReferences(entries);
  if (issues.length) throw new KnowledgeError(issues[0]!.code,issues[0]!.message);
  return {manifest:raw.manifest,entries};
}

export async function previewImport(store: KnowledgeStore, value: unknown) {
  const pkg = validateKnowledgePackage(value);
  const current = new Map((await store.listObjects()).map(object=>[object.id,object]));
  const additions: string[] = [], existing: string[] = [], conflicts: string[] = [];
  for (const entry of pkg.entries) {
    const previous = current.get(entry.id);
    if (!previous) additions.push(entry.id);
    else if (canonicalHash(previous) === canonicalHash(entry)) existing.push(entry.id);
    else conflicts.push(entry.id);
  }
  return {manifest_hash:canonicalHash(pkg.manifest),additions,existing,conflicts,requires_local_ack:pkg.manifest.visibility==='local',assumptions:pkg.entries.map(entry=>({id:entry.id,assumptions:entry.assumptions,limitations:entry.limitations})),warnings:['Import never silently upgrades existing knowledge. Check every model assumption against the receiving domain.']};
}

/** The preview hash is an optimistic review token, not authentication or an approval identity. */
export async function importKnowledgePackage(store: KnowledgeStore, value: unknown, options: {expected_manifest_hash:string;acknowledge_local?:boolean;actor_id?:string}) {
  const pkg = validateKnowledgePackage(value);
  const preview = await previewImport(store,pkg);
  if (options.expected_manifest_hash !== preview.manifest_hash) throw new KnowledgeError('PREVIEW_CHANGED', 'The package differs from the reviewed preview');
  if (preview.requires_local_ack && !options.acknowledge_local) throw new KnowledgeError('LOCAL_ACK_REQUIRED', 'Local/UNLICENSED package requires explicit local-use acknowledgement');
  if (preview.conflicts.length) throw new KnowledgeError('IMPORT_CONFLICT', `Existing records differ: ${preview.conflicts.join(', ')}. Review an explicit upgrade evolution.`);
  for (const entry of pkg.entries) if (preview.additions.includes(entry.id) && entry.revision !== 1) throw new KnowledgeError('UNSUPPORTED_REVISION_IMPORT', 'A new local record must start at revision 1; historical package import needs a migration adapter');
  const receipt = {schema_version:'0.1',type:'knowledge.import',manifest_hash:preview.manifest_hash,package:pkg.manifest,actor:{type:'import',id:options.actor_id??'unknown-importer'},timestamp:new Date().toISOString(),entries:pkg.manifest.dependency_lock};
  // Persist the full validated input first. Re-running an interrupted import is idempotent.
  const prepared = await store.putArtifact(JSON.stringify({...receipt,state:'prepared',input:pkg}));
  for (const entry of pkg.entries) if (preview.additions.includes(entry.id)) await store.upsertObject(entry,{expectedRevision:0});
  const dna = await store.readDna();
  const references = [...dna.knowledge_refs];
  for (const entry of pkg.entries) if (!references.some(reference=>reference.id===entry.id)) references.push({id:entry.id,revision:entry.revision,hash:canonicalHash(entry)});
  if (references.length !== dna.knowledge_refs.length) await store.writeDna({...dna,revision:dna.revision+1,knowledge_refs:references},{expectedRevision:dna.revision});
  const completed = await store.putArtifact(JSON.stringify({...receipt,state:'completed',prepared_artifact:prepared.hash}));
  return {imported:preview.additions,skipped:preview.existing,manifest_hash:preview.manifest_hash,receipt_hash:completed.hash,pins:pkg.manifest.dependency_lock};
}
export { laboratoryModels, diffusion } from './models.js';

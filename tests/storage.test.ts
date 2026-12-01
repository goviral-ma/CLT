import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, symlink, writeFile, appendFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProjectStore } from '../packages/core/src/storage';
import { DerivedIndex } from '@clt/database';
import { EventJournal } from '@clt/events';
import { scanProject, diffSources } from '@clt/analyzer';
import { gitSnapshot } from '@clt/git';
import { canonicalHash, type CltObject } from '@clt/spec';

const roots: string[] = [];
async function project() { const root = await mkdtemp(join(tmpdir(), 'clt-storage-')); roots.push(root); const store = new ProjectStore(root); await store.initialize({ name: 'Storage fixture' }); return { root, store }; }
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
function law(revision = 1): CltObject {
  return { schema_version: '0.1', kind: 'law', id: 'LAW-capacity', revision, name: 'Capacity bound', provenance: { actor_type: 'human', actor_id: 'fixture', created_at: '2026-11-29T12:00:00Z', source_refs: [] }, dependencies: [], law_type: 'invariant', scope: ['capacity'], variables: { quantity: { type: 'Int', minimum: 0 } }, expression: { op: 'ge', args: [{ op: 'var', name: 'quantity' }, { op: 'literal', type: 'Int', value: 0 }] }, assumption_refs: [], binding_refs: [], intended_status: 'confirmed', verification_refs: [], enforcement_mode: 'check', effective_revision: revision };
}

describe('canonical project storage', () => {
  it('initializes idempotently and preserves human source/config', async () => {
    const { root, store } = await project();
    await writeFile(join(root, 'AGENTS.md'), 'User rules\n');
    const first = await readFile(join(root, '.clt/config.yaml'), 'utf8');
    const dna = await store.initialize({ name: 'Ignored second init' });
    expect(dna.identity.name).toBe('Storage fixture');
    expect(await readFile(join(root, '.clt/config.yaml'), 'utf8')).toBe(first);
    expect(await readFile(join(root, 'AGENTS.md'), 'utf8')).toBe('User rules\n');
  });
  it('serializes writers, rejects conflicts, retains immutable revisions and tombstones', async () => {
    const { store } = await project();
    await store.upsertObject(law(), { expectedRevision: 0 });
    const results = await Promise.allSettled([
      store.upsertObject({ ...law(2), name: 'Writer A' }, { expectedRevision: 1 }),
      store.upsertObject({ ...law(2), name: 'Writer B' }, { expectedRevision: 1 }),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);
    expect((await store.getObject('LAW-capacity', 1))?.name).toBe('Capacity bound');
    expect(await store.listRevisions('LAW-capacity')).toEqual([1, 2]);
    await expect(store.upsertObject(law(3))).rejects.toMatchObject({ code: 'EXPECTED_REVISION_REQUIRED' });
    await store.removeObject('LAW-capacity', { expectedRevision: 2 });
    expect(await store.getObject('LAW-capacity')).toBeUndefined();
    expect((await store.getObject('LAW-capacity', 2))?.revision).toBe(2);
    await expect(store.upsertObject(law())).rejects.toMatchObject({ code: 'RETIRED_ID' });
  });
  it('detects human edits using expected hashes and confines symlinks and artifact paths', async () => {
    const { root, store } = await project();
    const original = await store.upsertObject(law());
    const path = join(root, '.clt/laws/LAW-capacity.yaml');
    await writeFile(path, (await readFile(path, 'utf8')).replace('Capacity bound', 'Human edit'));
    await expect(store.upsertObject(law(2), { expectedHash: canonicalHash(original) })).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
    await symlink(tmpdir(), join(root, '.clt/escape'));
    await expect(store.safePath('.clt/escape/payload')).rejects.toMatchObject({ code: 'PATH_ESCAPE' });
    await expect(store.safePath('../payload')).rejects.toMatchObject({ code: 'PATH_ESCAPE' });
    const artifact = await store.putArtifact('durable evidence');
    expect((await store.readArtifact(artifact.hash)).toString()).toBe('durable evidence');
    await expect(store.readArtifact('../../etc/passwd')).rejects.toMatchObject({ code: 'INVALID_HASH' });
  });
});

describe('durable events and disposable index', () => {
  it('survives restart, recovers interrupted tails and rejects edited history', async () => {
    const { root, store } = await project();
    const id = (await store.readDna()).identity.project_id;
    const journal = new EventJournal(root, id, 'worktree-test');
    const first = journal.append('law.changed', { object_id: 'LAW-capacity' });
    expect(first.seq).toBe(1);
    expect(first.actor.type).toBe('unknown');
    await appendFile(journal.path, '{"incomplete":');
    const restarted = new EventJournal(root, id, 'worktree-test');
    expect(restarted.lastSeq).toBe(1);
    expect(restarted.warnings).toHaveLength(1);
    restarted.append('graph.updated', {});
    expect(new EventJournal(root, id, 'worktree-test').replay(1)[0]?.seq).toBe(2);
    await writeFile(journal.path, (await readFile(journal.path, 'utf8')).replace('law.changed', 'law.deleted'));
    expect(() => new EventJournal(root, id, 'worktree-test')).toThrow('JOURNAL_CORRUPT');
  });
  it('rebuilds SQLite FTS and history from authoritative objects/events', async () => {
    const { root, store } = await project();
    const object = await store.upsertObject(law());
    const journal = new EventJournal(root, (await store.readDna()).identity.project_id, 'test');
    journal.append('law.changed', { object_id: object.id });
    const path = join(root, '.clt/.local/index.sqlite');
    let index = new DerivedIndex(path);
    index.rebuild([object], [], journal.replay());
    expect(index.search('capacity')[0]?.id).toBe(object.id);
    expect(index.search('" OR * DROP TABLE objects')[0]?.id).toBeUndefined();
    const fingerprint = index.metadata().source_fingerprint;
    index.close();
    await rm(path, { force: true });
    index = new DerivedIndex(path);
    index.rebuild(await store.listObjects(), [], new EventJournal(root, (await store.readDna()).identity.project_id, 'test').replay());
    expect(index.getObject(object.id)).toEqual(object);
    expect(index.metadata().source_fingerprint).toBe(fingerprint);
    index.close();
  });
});

describe('structural source observation', () => {
  it('parses declarations/imports, reports syntax errors and detects ordinary source edits', async () => {
    const { root, store } = await project();
    await mkdir(join(root, 'src'));
    await writeFile(join(root, 'src/a.ts'), 'export function capacity(n: number) { return n; }\n');
    await writeFile(join(root, 'src/b.ts'), "import { capacity } from './a.js';\nexport const total = capacity(2);\n");
    await writeFile(join(root, '.env'), 'SECRET=never-index');
    await symlink('/etc/passwd', join(root, 'src/outside.ts'));
    const first = await scanProject(root, await store.readConfig());
    expect(first.find(file => file.path === 'src/a.ts')?.symbols.some(symbol => symbol.name === 'capacity')).toBe(true);
    expect(first.find(file => file.path === 'src/b.ts')?.resolved_imports).toContain('src/a.ts');
    expect(first.some(file => file.path.includes('.env') || file.path.includes('outside'))).toBe(false);
    await writeFile(join(root, 'src/a.ts'), 'export function capacity( {');
    const second = await scanProject(root);
    expect(second.find(file => file.path === 'src/a.ts')?.parse_status).toBe('syntax_error');
    expect(diffSources(first, second).changed).toEqual(['src/a.ts']);
    expect(await gitSnapshot(root)).toMatchObject({ available: false, head: null, recovery: 'artifact_snapshots_only_no_git_history' });
  });
});

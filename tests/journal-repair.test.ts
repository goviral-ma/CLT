import { afterEach, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventJournal, repairInterleavedJournal } from '@clt/events';
import { Engine, ProjectStore, repairProjectJournal } from '@clt/core';
import { acquireProjectLock } from '../packages/core/src/lock.js';

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'clt-journal-repair-'))); roots.push(root);
  const store = new ProjectStore(root), dna = await store.initialize();
  const worktree = createHash('sha256').update(root).digest('hex').slice(0, 24);
  const first = new EventJournal(root, dna.identity.project_id, worktree);
  first.append('law.changed', { object_id: 'LAW-before' });
  const second = new EventJournal(root, dna.identity.project_id, worktree);
  const events = [first.replay()[0]!, first.append('git.changed', { writer: 'first' }), second.append('git.changed', { writer: 'second' }), first.append('analysis.completed', { writer: 'first' }), second.append('analysis.completed', { writer: 'second' })];
  return { root, projectId: dna.identity.project_id, worktree, path: first.path, events };
}

it('previews and repairs interleaved branches, preserving every event and original byte in a backup', async () => {
  const f = await fixture(), original = await readFile(f.path);
  expect(() => new EventJournal(f.root, f.projectId, f.worktree)).toThrow('JOURNAL_CORRUPT');
  const preview = await repairProjectJournal(f.root);
  expect(preview).toMatchObject({ applied: false, events: 5, forks: 1, resequenced: 3 });
  expect(await readFile(f.path)).toEqual(original);
  await expect(repairProjectJournal(f.root, '0'.repeat(64))).rejects.toThrow('JOURNAL_CHANGED');
  const applied = await repairProjectJournal(f.root, preview.journal_hash);
  expect(applied.applied).toBe(true);
  expect(await readFile(applied.backup!)).toEqual(original);
  const recovered = new EventJournal(f.root, f.projectId, f.worktree);
  expect(recovered.replay()).toEqual(f.events.map((event, index) => ({ ...event, seq: index + 1 })));
  expect(recovered.append('engine.health', {}).seq).toBe(6);
  const engine = await Engine.open(f.root, { watch: false });
  try {
    expect(engine.journal.lastSeq).toBeGreaterThan(6);
    await expect(repairProjectJournal(f.root, preview.journal_hash)).rejects.toThrow('ENGINE_RUNNING');
  } finally { await Promise.all([engine.close(), engine.close()]); }
  expect((await repairProjectJournal(f.root)).forks).toBe(0);
});

it('refuses tampering, missing parents, foreign identity, duplicates and incomplete records without modifying history', async () => {
  const f = await fixture(), original = await readFile(f.path, 'utf8');
  const lines = original.trimEnd().split('\n');
  const inputs = [
    original.replace('LAW-before', 'LAW-edited'),
    lines.slice(1).join('\n') + '\n',
    original + lines[0] + '\n',
    original + '{"incomplete":',
    original + 'not-json\n',
  ];
  for (const bytes of inputs) {
    await writeFile(f.path, bytes);
    await expect(repairProjectJournal(f.root)).rejects.toThrow('JOURNAL_CORRUPT');
    expect(await readFile(f.path, 'utf8')).toBe(bytes);
  }
  expect(() => repairInterleavedJournal(Buffer.from(original), 'foreign-project', f.worktree)).toThrow('JOURNAL_CORRUPT');
  // A corrupt complete prefix must not cause the normal reader to truncate its tail.
  const corruptWithTail = original.replace('LAW-before', 'LAW-edited') + '{"incomplete":';
  await writeFile(f.path, corruptWithTail);
  expect(() => new EventJournal(f.root, f.projectId, f.worktree)).toThrow('JOURNAL_CORRUPT');
  expect(await readFile(f.path, 'utf8')).toBe(corruptWithTail);
  expect((await readdir(join(f.root, '.clt/artifacts/events'))).filter(name => name.includes('before-repair'))).toEqual([]);
});

it('allows only one owner when concurrent starters reclaim a stale lock', async () => {
  const f = await fixture();
  const deadPid = Number(spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout);
  expect(deadPid).toBeGreaterThan(0);
  for (let round = 0; round < 8; round++) {
    await writeFile(join(f.root, '.clt/.local/engine.lock'), JSON.stringify({ pid: deadPid, root: f.root }));
    const results = await Promise.allSettled(Array.from({ length: 8 }, () => acquireProjectLock(f.root)));
    const owners = results.filter(result => result.status === 'fulfilled');
    expect(owners).toHaveLength(1);
    await expect(acquireProjectLock(f.root)).rejects.toThrow('ENGINE_RUNNING');
    for (const owner of owners) if (owner.status === 'fulfilled') await owner.value();
  }
});

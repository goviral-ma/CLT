import { createHash, randomUUID } from 'node:crypto';
import { open, readFile, realpath, rename, unlink } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { repairInterleavedJournal } from '@clt/events';
import { ProjectStore } from './storage.js';
import { acquireProjectLock } from './lock.js';

const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
async function syncDirectory(path: string) {
  const handle = await open(dirname(path), 'r');
  try { await handle.sync(); } finally { await handle.close(); }
}

/** Offline maintenance: original bytes remain in a durable backup before replacement. */
export async function repairProjectJournal(root: string, expectedHash?: string) {
  root = await realpath(resolve(root));
  const store = new ProjectStore(root);
  const dna = await store.readDna();
  const release = await acquireProjectLock(root);
  try {
    const worktree = createHash('sha256').update(root).digest('hex').slice(0, 24);
    const name = createHash('sha256').update(worktree).digest('hex').slice(0, 24);
    const path = await store.safePath(`.clt/artifacts/events/${name}.jsonl`);
    const original = await readFile(path);
    const hash = sha(original);
    if (expectedHash !== undefined && expectedHash !== hash) throw new Error('JOURNAL_CHANGED: journal differs from the reviewed hash; preview again');
    const repair = repairInterleavedJournal(original, dna.identity.project_id, worktree);
    const backup = path + '.before-repair-' + hash;
    const report = { applied: false, path, journal_hash: hash, repaired_hash: sha(repair.bytes), events: repair.events, forks: repair.forks, resequenced: repair.resequenced, backup: repair.forks ? backup : null };
    if (!expectedHash || !repair.forks) return report;
    const saved = await open(backup, 'wx', 0o600).catch((error: NodeJS.ErrnoException) => { if (error.code === 'EEXIST') return null; throw error; });
    if (saved) {
      try { await saved.writeFile(original); await saved.sync(); } finally { await saved.close(); }
    }
    const backupPath = await store.safePath(`.clt/artifacts/events/${name}.jsonl.before-repair-${hash}`);
    if (sha(await readFile(backupPath)) !== hash) throw new Error('JOURNAL_BACKUP_MISMATCH: original journal was not replaced');
    await syncDirectory(backup);
    const temporary = path + '.tmp-' + randomUUID();
    try {
      const handle = await open(temporary, 'wx', 0o600);
      try { await handle.writeFile(repair.bytes); await handle.sync(); } finally { await handle.close(); }
      if (sha(await readFile(path)) !== hash) throw new Error('JOURNAL_CHANGED: journal changed during repair; original journal was not replaced');
      await rename(temporary, path);
      await syncDirectory(path);
    } finally { await unlink(temporary).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; }); }
    return { ...report, applied: true };
  } finally { await release(); }
}

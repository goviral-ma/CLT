import { randomUUID } from 'node:crypto';
import { lstat, open, readFile, unlink } from 'node:fs/promises';
import { ProjectStore } from './storage.js';

/** Serialize stale-lock reclamation so a second starter cannot unlink a new owner. */
export async function acquireProjectLock(root: string): Promise<() => Promise<void>> {
  const store = new ProjectStore(root);
  const path = await store.safePath('.clt/.local/engine.lock', true);
  const token = randomUUID();
  const attempt = async () => {
    const handle = await open(path, 'wx', 0o600);
    try { await handle.writeFile(JSON.stringify({ pid: process.pid, root, token })); }
    catch (error) { await unlink(path); throw error; }
    finally { await handle.close(); }
  };
  try { await attempt(); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const recoveryPath = path + '.recovery';
    const guard = await open(recoveryPath, 'wx', 0o600).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'EEXIST') throw new Error(`ENGINE_LOCK_RECOVERY_BUSY: another startup is recovering the lock; retry after it finishes. If this persists, inspect ${recoveryPath} before removing it`);
      throw error;
    });
    try {
      await guard.writeFile(JSON.stringify({ pid: process.pid, root }));
      const stat = await lstat(path).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
      if (stat) {
        if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('PATH_ESCAPE: engine lock must be a regular file');
        const lock = JSON.parse(await readFile(path, 'utf8')) as { pid: number; root: string };
        if (!Number.isSafeInteger(lock.pid) || lock.pid <= 0 || lock.root !== root) throw new Error('INVALID_ENGINE_LOCK: inspect the existing lock before recovery');
        let alive = true;
        try { process.kill(lock.pid, 0); }
        catch (error) { if ((error as NodeJS.ErrnoException).code === 'ESRCH') alive = false; }
        if (alive) throw new Error('ENGINE_RUNNING: a local engine already owns this project; connect to it');
        await unlink(path);
      }
      try { await attempt(); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('ENGINE_RUNNING: another local engine acquired this project; connect to it');
        throw error;
      }
    } finally { await guard.close(); await unlink(recoveryPath); }
  }
  let released = false;
  return async () => {
    if (released) return;
    released = true;
    const current = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
    if (current && (JSON.parse(current) as { token?: string }).token === token) await unlink(path);
  };
}

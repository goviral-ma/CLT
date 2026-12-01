import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const run = promisify(execFile);
export interface GitSnapshot { available: boolean; head: string | null; branch: string | null; dirty: boolean; status: string[]; recovery: string }
/** Read-only Git inspection. No repository initialization or history writes. */
export async function gitSnapshot(root: string): Promise<GitSnapshot> {
  const git = (args: string[]) => run('git', ['-C', root, ...args], { timeout: 5000, maxBuffer: 1024 * 1024, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });
  try {
    await git(['rev-parse', '--show-toplevel']);
    const [head, branch, status] = await Promise.all([
      git(['rev-parse', '--verify', 'HEAD']).then(r => r.stdout.trim()).catch(() => null),
      git(['symbolic-ref', '--quiet', '--short', 'HEAD']).then(r => r.stdout.trim()).catch(() => null),
      git(['status', '--porcelain=v1', '-z', '--untracked-files=normal']),
    ]);
    const entries = status.stdout.split('\0').filter(Boolean);
    return { available: true, head, branch, dirty: entries.length > 0, status: entries, recovery: head ? 'git_and_artifact_snapshots' : 'unborn_git_repository_with_artifact_snapshots' };
  } catch {
    return { available: false, head: null, branch: null, dirty: false, status: [], recovery: 'artifact_snapshots_only_no_git_history' };
  }
}

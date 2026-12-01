import { afterEach, describe, expect, it } from 'vitest';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { EventJournal } from '@clt/events';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';

const exec = promisify(execFile);
const workspace = resolve('.');
const script = join(workspace, 'apps/cli/src/index.ts');
const roots: string[] = [];
const children: ChildProcess[] = [];
async function temp() { const root = await mkdtemp(join(tmpdir(), 'clt-cli-')); roots.push(root); return root; }
async function cli(...args: string[]) {
  const result = await exec(process.execPath, ['--import', 'tsx', script, ...args, '--json'], { cwd: workspace, timeout: 30000, maxBuffer: 2 * 1024 * 1024 });
  return JSON.parse(result.stdout.trim());
}
afterEach(async () => { for (const child of children.splice(0)) if (child.exitCode === null) child.kill('SIGTERM'); await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

describe('CLI project lifecycle', () => {
  it('previews journal repair and applies only the reviewed hash while retaining all events', async () => {
    const root = await realpath(await temp()), initialized = await cli('init', root);
    const worktree = createHash('sha256').update(root).digest('hex').slice(0, 24);
    const first = new EventJournal(root, initialized.project.project_id, worktree);
    first.append('engine.health', {});
    const second = new EventJournal(root, initialized.project.project_id, worktree);
    first.append('git.changed', {}); second.append('git.changed', {});
    const original = await readFile(first.path);
    const preview = await cli('repair-journal', '--path', root);
    expect(preview).toMatchObject({ applied: false, forks: 1, events: 3 });
    expect(await readFile(first.path)).toEqual(original);
    await expect(cli('repair-journal', '--path', root, '--apply')).rejects.toThrow('PREVIEW_REQUIRED');
    const repaired = await cli('repair-journal', '--path', root, '--apply', '--expected-journal-hash', preview.journal_hash);
    expect(repaired.applied).toBe(true);
    expect(await readFile(repaired.backup)).toEqual(original);
    expect(new EventJournal(root, initialized.project.project_id, worktree).lastSeq).toBe(3);
  });
  it('initializes twice without replacing source, validates and diagnoses offline', async () => {
    const root = await temp();
    await writeFile(join(root, 'AGENTS.md'), 'Human project rules\n');
    const first = await cli('init', root);
    const second = await cli('init', root);
    expect(first.project.project_id).toBe(second.project.project_id);
    expect(first.git_history_modified).toBe(false);
    expect(await readFile(join(root, 'AGENTS.md'), 'utf8')).toBe('Human project rules\n');
    expect(await cli('validate', '--path', root)).toMatchObject({ valid: true, object_count: 0 });
    expect(await cli('doctor', '--path', root)).toMatchObject({ initialized: true, engine: 'stopped', runtime: { supported: true } });
    expect(await cli('agent', 'setup', 'example-client', '--path', root)).toMatchObject({ applied: false, client: 'example-client' });
  });

  it('starts one shared engine, reuses it for commands and stops gracefully without exposing credentials', async () => {
    const root = await temp(); await cli('init', root);
    const child = spawn(process.execPath, ['--import', 'tsx', script, 'start', root, '--no-open', '--json'], { cwd: workspace, stdio: ['ignore', 'pipe', 'pipe'] }); children.push(child);
    let stderr = ''; child.stderr?.on('data', chunk => { stderr += String(chunk); });
    const started = await new Promise<Record<string, any>>((resolve, reject) => {
      let output = ''; const timeout = setTimeout(() => reject(new Error('CLI start timed out: ' + stderr)), 15000);
      child.stdout?.on('data', chunk => { output += String(chunk); if (output.includes('\n')) { clearTimeout(timeout); try { resolve(JSON.parse(output.split('\n')[0]!)); } catch (error) { reject(error); } } });
      child.once('exit', code => { clearTimeout(timeout); reject(new Error(`CLI exited ${code}: ${stderr}`)); });
    });
    expect(started.state).toBe('running'); expect(started.token).toBeUndefined();
    const status = await cli('status', '--path', root);
    expect(status.engine).toBe('running'); expect(status.health.pid).toBe(child.pid);
    expect((await cli('context', 'capacity', '--path', root)).task).toBe('capacity');
    expect((await cli('status', '--path', root)).health.pid).toBe(child.pid);
    const exited = new Promise<number | null>((resolve, reject) => { const timeout = setTimeout(() => reject(new Error('Graceful stop timed out')), 10000); child.once('exit', code => { clearTimeout(timeout); resolve(code); }); });
    expect(await cli('stop', '--path', root)).toEqual({ stopping: true });
    expect(await exited).toBe(0);
    expect((await cli('status', '--path', root)).engine).toBe('stopped');
  });
});

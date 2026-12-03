import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import { canonicalHash, refSchema } from '@clt/spec';
import { projectIdentitySchema } from './rule-capture.js';

const relativePath = z.string().min(1).max(2000).refine(path => !isAbsolute(path) && !/[\\\0]/.test(path) && !path.split('/').some(part => part === '..' || part === '' || ['.git', '.clt', 'node_modules'].includes(part)), 'Use a confined relative source path');
const profileSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/),
  name: z.string().min(1).max(200),
  executable: z.object({ path: z.string().min(1).refine(isAbsolute), hash: z.string().regex(/^sha256:[a-f0-9]{64}$/) }).strict(),
  args: z.array(z.string().max(10000).refine(value => !value.includes('\0'))).max(100),
  cwd: relativePath,
  environment: z.record(z.string().max(10000).refine(value => !value.includes('\0'))).refine(env => Object.keys(env).every(key => /^[A-Za-z_][A-Za-z0-9_]*$/.test(key))),
  timeout_ms: z.number().int().min(50).max(120000),
  output_limit_bytes: z.number().int().min(128).max(2 * 1024 * 1024),
  source_paths: z.array(relativePath).min(1).max(1000),
  subject_ids: z.array(z.string().min(1).max(200)).min(1).max(100),
  requirement_refs: z.array(refSchema.extend({ hash: z.string().regex(/^sha256:[a-f0-9]{64}$/) })).min(1).max(100),
  required: z.boolean(),
}).strict();
export const implementationTestPolicySchema = z.object({
  version: z.literal(1), project: projectIdentitySchema,
  profiles: z.array(profileSchema).min(1).max(50),
}).strict().refine(policy => new Set(policy.profiles.map(profile => profile.id)).size === policy.profiles.length, 'Profile IDs must be unique');
export type ImplementationTestPolicy = z.infer<typeof implementationTestPolicySchema>;
export type ImplementationTestProfile = z.infer<typeof profileSchema>;
export const implementationTestReceiptSchema = z.object({
  adapter_version: z.literal(1), profile_id: z.string().min(1),
  profile_hash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  outcome: z.enum(['passed', 'failed', 'timeout', 'output_limit', 'missing_runner', 'launch_failed', 'input_changed', 'unsupported']),
  exit_code: z.number().int().nullable(), signal: z.string().nullable(),
  duration_ms: z.number().finite().nonnegative(), artifact_hash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
}).strict();
export type TestOutcome = 'passed' | 'failed' | 'timeout' | 'output_limit' | 'missing_runner' | 'launch_failed' | 'input_changed' | 'unsupported';
export interface TestExecution {
  adapter_version: 1; outcome: TestOutcome; exit_code: number | null; signal: string | null;
  stdout: string; stderr: string; duration_ms: number; started_at: string; limitations: string[];
  backend: { node: string; platform: string; arch: string }; profile_hash: string;
  command: { executable: string; executable_hash: string; args: string[]; cwd: string; environment_hash: string; environment_keys: string[] };
}
const within = (root: string, path: string) => { const diff = relative(root, path); return !isAbsolute(diff) && diff !== '..' && !diff.startsWith('..' + sep); };
export async function readTestPolicy(path: string, projectRoot: string) {
  const [file, root] = await Promise.all([realpath(path), realpath(projectRoot)]);
  if (within(root, file)) throw new Error('UNTRUSTED_TEST_POLICY: repository content cannot authorize its own execution; select a reviewed policy outside this project');
  const bytes = await readFile(file);
  if (bytes.length > 1024 * 1024) throw new Error('INVALID_TEST_POLICY: maximum 1 MiB');
  const policy = implementationTestPolicySchema.parse(JSON.parse(bytes.toString('utf8')));
  if (policy.project.root !== root) throw new Error('PROJECT_MISMATCH: policy belongs to another project');
  return { policy, hash: canonicalHash(policy) };
}

/** Host-selected executable only; never accepts a repository-provided command string. */
export async function executeTestProfile(root: string, profile: ImplementationTestProfile): Promise<TestExecution> {
  const started = performance.now();
  const result: TestExecution = {
    adapter_version: 1, outcome: 'launch_failed', exit_code: null, signal: null,
    stdout: '', stderr: '', duration_ms: 0, started_at: new Date().toISOString(),
    limitations: ['Trusted process with host permissions; not an OS sandbox.', 'Only declared input files and exercised cases are covered. Passing tests do not establish universal source equivalence.'],
    backend: { node: process.version, platform: process.platform, arch: process.arch }, profile_hash: canonicalHash(profile),
    command: { executable: profile.executable.path, executable_hash: profile.executable.hash, args: profile.args, cwd: profile.cwd, environment_hash: canonicalHash(profile.environment), environment_keys: Object.keys(profile.environment).sort() },
  };
  const finish = () => { result.duration_ms = performance.now() - started; return result; };
  if (process.platform === 'win32') { result.outcome = 'unsupported'; result.limitations.push('Windows process-group termination is not implemented.'); return finish(); }
  let executable: string, cwd: string;
  try {
    executable = await realpath(profile.executable.path);
    const bytes = await readFile(executable);
    if ('sha256:' + createHash('sha256').update(bytes).digest('hex') !== profile.executable.hash) throw new Error('Reviewed executable hash changed');
    const canonicalRoot = await realpath(root);
    cwd = await realpath(resolve(canonicalRoot, profile.cwd));
    if (!within(canonicalRoot, cwd)) throw new Error('Working directory escaped the project');
  } catch (error) {
    result.outcome = (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing_runner' : 'launch_failed';
    result.stderr = String((error as Error).message); return finish();
  }
  await new Promise<void>(done => {
    const child = spawn(executable, profile.args, { cwd, env: { ...profile.environment }, shell: false, detached: true, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let count = 0, stopped = false, settled = false;
    let kill: ReturnType<typeof setTimeout> | undefined;
    let deadline: ReturnType<typeof setTimeout>;
    const terminateGroup = () => { if (child.pid) { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* Already exited. */ } } };
    const complete = () => { if (settled) return; settled = true; clearTimeout(deadline); clearTimeout(kill); done(); };
    const stop = (outcome: TestOutcome) => {
      if (stopped) return; stopped = true; result.outcome = outcome;
      terminateGroup();
      // Descendants retaining pipes must not hold the engine queue forever.
      kill = setTimeout(() => { child.stdout.destroy(); child.stderr.destroy(); complete(); }, 1000);
    };
    const capture = (field: 'stdout' | 'stderr', bytes: Buffer) => {
      const remaining = Math.max(0, profile.output_limit_bytes - count);
      result[field] += bytes.subarray(0, remaining).toString('utf8'); count += bytes.length;
      if (count > profile.output_limit_bytes) stop('output_limit');
    };
    child.stdout.on('data', (bytes: Buffer) => capture('stdout', bytes));
    child.stderr.on('data', (bytes: Buffer) => capture('stderr', bytes));
    deadline = setTimeout(() => stop('timeout'), profile.timeout_ms);
    child.on('error', error => { if (!stopped) { result.outcome = (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing_runner' : 'launch_failed'; result.stderr = error.message; } complete(); });
    child.on('close', (code, signal) => { result.exit_code = code; result.signal = signal; if (!stopped) result.outcome = code === 0 ? 'passed' : 'failed'; terminateGroup(); complete(); });
  });
  return finish();
}

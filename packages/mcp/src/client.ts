import { lstat, readFile, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createServer, Engine, ProjectStore } from '@clt/core';
import { shutdownKernel } from '@clt/verification';

export interface EngineConnection {
  address: string; token: string; root: string; owned: boolean;
  request<T = unknown>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T>;
  close(): Promise<void>;
}

function remoteConnection(info: { address: string; token: string; root: string }): EngineConnection {
  return {
    ...info, owned: false,
    async request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
      if (!path.startsWith('/v1/') || path.startsWith('//')) throw new Error('INVALID_API_PATH');
      const response = await fetch(info.address + path, { method, headers: { Authorization: `Bearer ${info.token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(30000) });
      const value = await response.json() as Record<string, unknown>;
      if (!response.ok) throw Object.assign(new Error(String(value.message ?? `HTTP ${response.status}`)), { code: value.code ?? 'ENGINE_REQUEST_FAILED', details: value.details, status: response.status });
      return value as T;
    },
    async close() {},
  };
}

export async function runningEngine(root: string): Promise<EngineConnection | undefined> {
  const canonical = await realpath(resolve(root));
  const store = new ProjectStore(canonical);
  const infoPath = await store.safePath('.clt/.local/engine.json');
  const stat = await lstat(infoPath).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
  if (!stat) return undefined;
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('INVALID_ENGINE_SESSION: session file must be regular');
  if (process.platform !== 'win32' && (stat.mode & 0o077)) throw new Error('SESSION_PERMISSIONS: engine.json must be readable only by its owner');
  const info = JSON.parse(await readFile(infoPath, 'utf8')) as { address: string; token: string; root: string; schema_version: string };
  const url = new URL(info.address);
  if (info.root !== canonical || info.schema_version !== '0.1' || url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.pathname !== '/' || url.username || url.password || url.search || url.hash || !/^[a-f0-9]{64}$/.test(info.token)) throw new Error('INVALID_ENGINE_SESSION: session scope or address is invalid');
  const connection = remoteConnection(info);
  try {
    const health = await connection.request<{project_id:string;project?:{id:string;root:string}}>('GET', '/v1/health');
    const dna = await store.readDna();
    if (health.project_id !== dna.identity.project_id) throw Object.assign(new Error('PROJECT_MISMATCH: connected engine belongs to another project; reconnect to the selected project/worktree'), {status:409});
    // Older 0.1 engines expose the exact root through the identity-only projects route.
    // Keeping this fallback permits a verified graceful stop during an app upgrade.
    const identity = health.project ?? (await connection.request<{id:string;root:string}[]>('GET', '/v1/projects')).find(project => project.root === canonical && project.id === dna.identity.project_id);
    if (!identity || identity.root !== canonical || identity.id !== dna.identity.project_id) throw Object.assign(new Error('PROJECT_MISMATCH: connected engine identity is missing or differs from the selected project/worktree; reconnect to the correct engine'), {status:409});
    return connection;
  }
  catch (error) { if ((error as { status?: number }).status) throw error; return undefined; }
}

/** Reuse the project broker. A standalone MCP process owns a broker only when none exists. */
export async function connectProject(root: string, options: { watch?: boolean; explorerDir?: string } = {}): Promise<EngineConnection> {
  const existing = await runningEngine(root);
  if (existing) return existing;
  const canonical = await realpath(resolve(root));
  const engine = await Engine.open(canonical, { watch: options.watch ?? false });
  try {
    const server = await createServer(engine, { explorerDir: options.explorerDir });
    const info = await server.listen();
    const connection = remoteConnection({ ...info, root: canonical });
    return { ...connection, owned: true, close: async () => { await server.close(); await shutdownKernel(); } };
  } catch (error) { await engine.close(); throw error; }
}

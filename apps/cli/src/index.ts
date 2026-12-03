import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, open } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { canonicalHash } from '@clt/spec';
import { validateProjectReferences, createServer, Engine, ProjectStore, repairProjectJournal, readTestPolicy } from '@clt/core';
import { connectProject, runningEngine, serveMcp, type EngineConnection } from '@clt/mcp';
import { previewExport, previewImport, importKnowledgePackage } from '@clt/knowledge';
import { shutdownKernel } from '@clt/verification';

const help = `CLT 0.1 — local-first formal knowledge for software projects

Usage: clt <command> [arguments] [--path <project>] [--json]

  init [path]              Create canonical .clt files without changing Git
  start [path]             Run the shared engine and local Explorer
  stop                    Gracefully stop the project's engine
  status                  Show project and engine health
  scan [--full]           Reconcile saved source and formal records
  validate                Check schemas and pinned references
  rebuild-index           Rebuild disposable SQLite from durable sources
  repair-journal          Preview recovery of valid interleaved event branches
  context <query>         Retrieve compact relevant formal knowledge
  law list|show <id>      Browse mathematical laws
  evolution list|show <id> Browse semantic history (--diff)
  verify [id|all]         Run supported model checks (--inputs <JSON>)
  test-policy <file>      Preview a host test policy outside the project
  implementation-check <id> Run a registered host-authorized test profile
  mcp                     Serve the full agent protocol over stdio
  agent setup <client>    Preview a local MCP configuration
  knowledge import|export Manage offline knowledge packages
  session-token           Print the local credential explicitly
  doctor                  Diagnose local setup and adapter coverage

Options: --no-open, --port <0..65535>, --max-tokens <64..32000>, --help
Example: pnpm clt init ./my-project && pnpm clt start ./my-project
`;

function parse(argv: string[]) {
  const values: Record<string, string | boolean> = {};
  const positional: string[] = [];
  const boolean = new Set(['json', 'no-open', 'full', 'diff', 'help', 'include-local', 'acknowledge-local', 'apply']);
  const valued = new Set(['path', 'port', 'max-tokens', 'inputs', 'evolution', 'output', 'namespace', 'package-id', 'version', 'license', 'author', 'expected-manifest-hash', 'expected-journal-hash', 'test-policy', 'expected-test-policy-hash', 'scope', 'include']);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '-h') { values.help = true; continue; }
    if (!arg.startsWith('--')) { positional.push(arg); continue; }
    const key = arg.slice(2);
    if (boolean.has(key)) { values[key] = true; continue; }
    if (!valued.has(key)) throw new Error(`UNKNOWN_OPTION: ${arg}`);
    const next = argv[++i];
    if (!next || next.startsWith('--')) throw new Error(`MISSING_OPTION_VALUE: ${arg}`);
    values[key] = next;
  }
  return { positional, values };
}
const encoded = (value: string) => encodeURIComponent(value);
function explorerDirectory() {
  const candidates = [process.env.CLT_EXPLORER_DIR, resolve(dirname(fileURLToPath(import.meta.url)), '../explorer/dist'), resolve(dirname(fileURLToPath(import.meta.url)), '../../explorer/dist'), resolve(dirname(fileURLToPath(import.meta.url)), '../../apps/explorer/dist'), resolve(process.cwd(), 'apps/explorer/dist')].filter((value): value is string => Boolean(value));
  return candidates.find(path => existsSync(join(path, 'index.html')));
}
function openBrowser(address: string) {
  const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'rundll32' : 'xdg-open';
  const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', address] : [address];
  const child = spawn(command, args, { detached: true, stdio: 'ignore' });
  child.on('error', () => {}); child.unref();
}

export async function main(argv = process.argv.slice(2)): Promise<void> {
  const { positional, values } = parse(argv);
  const command = positional.shift();
  if (!command || values.help || command === 'help') { process.stdout.write(help); return; }
  const root = resolve(String(values.path ?? ((command === 'init' || command === 'start') ? positional[0] ?? '.' : '.')));
  const emit = (value: unknown) => process.stdout.write(JSON.stringify(value, null, values.json ? 0 : 2) + '\n');
  const store = new ProjectStore(root);
  if (command === 'repair-journal') {
    if (values.apply && !values['expected-journal-hash']) throw new Error('PREVIEW_REQUIRED: run repair-journal without --apply, then pass --apply --expected-journal-hash <journal_hash>');
    emit(await repairProjectJournal(root, values.apply ? String(values['expected-journal-hash']) : undefined));
    return;
  }
  if (command === 'init') {
    const dna = await store.initialize();
    emit({ initialized: true, project: dna.identity, dna_revision: dna.revision, canonical_directory: join(root, '.clt'), next: `clt start ${JSON.stringify(root)}`, git_history_modified: false });
    return;
  }
  if (command === 'test-policy') {
    if (!positional[0]) throw new Error('MISSING_TEST_POLICY: supply an operator-selected policy outside this project');
    const reviewed = await readTestPolicy(resolve(positional[0]), root);
    emit({ ...reviewed, applied: false, warning: 'Tests execute with the launching host permissions. Review all executable project content and profile inputs. This is not an OS sandbox.' }); return;
  }
  if (command === 'start') {
    const existing = await runningEngine(root);
    if (existing && values['test-policy']) throw new Error('ENGINE_RUNNING: stop the current engine before changing its host execution policy');
    if (existing) { emit({ state: 'running', address: existing.address, reused: true, credential_file: join(root, '.clt/.local/engine.json') }); if (!values['no-open']) openBrowser(existing.address); return; }
    const port = values.port === undefined ? 0 : Number(values.port);
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('INVALID_PORT');
    const reviewed = values['test-policy'] ? await readTestPolicy(resolve(String(values['test-policy'])), root) : undefined;
    if (reviewed && values['expected-test-policy-hash'] !== reviewed.hash) throw new Error('PREVIEW_REQUIRED: preview test-policy and supply its exact --expected-test-policy-hash before enabling execution');
    const engine = await Engine.open(root, { watch: true, testPolicy: reviewed?.policy });
    let server;
    try { server = await createServer(engine, { explorerDir: explorerDirectory(), port }); await server.listen(); }
    catch (error) { await engine.close(); throw error; }
    const address = server.app.server.address();
    const url = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : port}`;
    emit({ state: 'running', address: url, project: engine.dna.identity.name, credential_file: join(root, '.clt/.local/engine.json'), authentication: 'Use clt session-token to connect the Explorer.', explorer_built: Boolean(explorerDirectory()) });
    if (!values['no-open']) openBrowser(url);
    let closing = false;
    const close = async () => { if (closing) return; closing = true; await server.close(); await shutdownKernel(); };
    process.once('SIGINT', () => { void close(); }); process.once('SIGTERM', () => { void close(); });
    return;
  }
  if (command === 'mcp') { await serveMcp(root); return; }
  if (command === 'session-token') {
    const session = await runningEngine(root); if (!session) throw new Error('ENGINE_NOT_RUNNING');
    process.stdout.write(session.token + '\n'); return;
  }
  if (command === 'stop') {
    const session = await runningEngine(root);
    emit(session ? await session.request('POST', '/v1/shutdown', {}) : { state: 'stopped', already_stopped: true }); return;
  }
  if (command === 'status' || command === 'doctor') {
    const initialized = existsSync(join(root, '.clt/dna.yaml'));
    const dna = initialized ? await store.readDna() : undefined;
    const session = initialized ? await runningEngine(root) : undefined;
    const health = session ? await session.request('GET', '/v1/health') : null;
    emit({ initialized, engine: session ? 'running' : 'stopped', address: session?.address ?? null, project: dna?.identity ?? null, health, ...(command === 'doctor' ? { runtime: { node: process.version, platform: process.platform, sqlite: 'node:sqlite; experimental in Node 22', supported: Number(process.versions.node.split('.')[0]) >= 22 }, adapters: ['TypeScript/JavaScript structural analysis', 'Z3 Boolean/linear arithmetic', 'Exact rational evaluation'], limitations: ['No external AI calls or API key required.', 'Remote IDE and production execution adapters are unavailable.'], canonical_files_readable: initialized } : {}) });
    if (!initialized) process.exitCode = 1; return;
  }
  if (command === 'validate') {
    const [dna, config, objects, history] = await Promise.all([store.readDna(), store.readConfig(), store.listObjects(), store.historicalObjects()]);
    const validation = await validateProjectReferences(store, [...new Map([...history, ...objects].map(object => [`${object.id}@${object.revision}`, object])).values()], dna);
    const issues = validation.issues;
    if (config.project_id !== dna.identity.project_id) issues.push({ code: 'PROJECT_ID_MISMATCH', message: 'DNA/config project identities differ' });
    emit({ valid: issues.length === 0, object_count: objects.length, dna_hash: canonicalHash(dna), issues, reference_resolutions: validation.resolutions });
    if (issues.length) process.exitCode = 1; return;
  }
  if (command === 'agent' && positional[0] === 'setup') {
    const client = positional[1]; if (!client) throw new Error('MISSING_CLIENT');
    const workspace = resolve(dirname(fileURLToPath(import.meta.url)), import.meta.url.endsWith('.ts') ? '../../..' : '../..');
    const launch=import.meta.url.endsWith('.ts')?{command:'pnpm',args:['--dir',workspace,'clt','mcp','--path',root]}:{command:process.execPath,args:[fileURLToPath(import.meta.url),'mcp','--path',root]};
    emit({ client, applied: false, preview: { mcpServers: { clt: launch } }, protocol: ['Retrieve context', 'Formalize behavior changes', 'Begin evolution and inspect impact', 'Edit normal source and propose matching records', 'Record rationale and actual evidence', 'Verify supported checks', 'Finalize with unresolved uncertainty'], limitations: ['Client configuration formats vary. Preview only; no external configuration or AGENTS.md changed.'] }); return;
  }
  if (command === 'knowledge') {
    if (positional[0] === 'export') {
      const objects = await store.listObjects();
      const preview = previewExport(objects, { namespace: String(values.namespace ?? 'local'), package_id: String(values['package-id'] ?? basename(root).replace(/[^A-Za-z0-9._:-]/g, '-')), version: String(values.version ?? '0.1.0'), license: String(values.license ?? 'UNLICENSED'), authors: [String(values.author ?? 'local-user')], include_local: Boolean(values['include-local']), created_at: objects.map(object => object.provenance.created_at).sort().at(-1) ?? '1970-01-01T00:00:00Z' });
      if (!values.output) { emit({ applied: false, ...preview }); return; }
      if (values['expected-manifest-hash'] !== preview.manifest_hash) throw new Error(`PREVIEW_REQUIRED: review export without --output, then pass --expected-manifest-hash ${preview.manifest_hash}`);
      const output = await store.safePath(String(values.output), true);
      const handle = await open(output, 'wx', 0o600);
      try { await handle.writeFile(JSON.stringify(preview.package, null, 2) + '\n'); await handle.sync(); } finally { await handle.close(); }
      emit({ exported: true, path: output, manifest_hash: preview.manifest_hash, included: preview.included, excluded: preview.excluded, warnings: preview.warnings }); return;
    }
    if (positional[0] === 'import' && positional[1]) {
      const input = await readFile(resolve(root, positional[1]), 'utf8');
      if (Buffer.byteLength(input) > 2 * 1024 * 1024) throw new Error('PACKAGE_BUDGET: knowledge input exceeds 2 MiB');
      const pkg: unknown = JSON.parse(input);
      const preview = await previewImport(store, pkg);
      if (!values['expected-manifest-hash']) { emit({ applied: false, ...preview }); return; }
      const connection = await connectProject(root, { watch: false });
      try {
        const adapter = { listObjects: () => store.listObjects(), readDna: () => store.readDna(), writeDna: store.writeDna.bind(store), putArtifact: store.putArtifact.bind(store), upsertObject: async (object: unknown, expected: { expectedRevision?: number } = {}) => connection.request<any>('POST', '/v1/objects/propose', { object, expected_revision: expected.expectedRevision ?? 0 }) };
        emit(await importKnowledgePackage(adapter, pkg, { expected_manifest_hash: String(values['expected-manifest-hash']), acknowledge_local: Boolean(values['acknowledge-local']), actor_id: 'declared-cli-user' }));
      } finally { await connection.close(); }
      return;
    }
    throw new Error('USAGE: clt knowledge export [--include-local] [--output <relative-file> --expected-manifest-hash <hash>] | clt knowledge import <file> [--expected-manifest-hash <hash> --acknowledge-local]');
  }

  const connection: EngineConnection = await connectProject(root, { watch: false });
  try {
    if (command === 'scan') emit(await connection.request('POST', '/v1/scan', {}));
    else if (command === 'rebuild-index') emit(await connection.request('POST', '/v1/rebuild-index', {}));
    else if (command === 'context') {
      const query = positional.join(' '); if (!query) throw new Error('MISSING_QUERY');
      const filters = new URLSearchParams({ q: query, max_tokens: String(values['max-tokens'] ?? 3000) });
      if (values.scope) filters.set('scope', JSON.stringify(String(values.scope).split(',')));
      if (values.include) filters.set('include', JSON.stringify(String(values.include).split(',')));
      emit(await connection.request('GET', '/v1/context?' + filters));
    } else if (command === 'law') {
      if (positional[0] === 'list') emit(await connection.request('GET', '/v1/objects?kind=law&limit=500'));
      else if (positional[0] === 'show' && positional[1]) emit(await connection.request('GET', `/v1/objects/${encoded(positional[1])}`));
      else throw new Error('USAGE: clt law list | clt law show <id>');
    } else if (command === 'evolution') {
      if (positional[0] === 'list') emit(await connection.request('GET', '/v1/evolutions?limit=500'));
      else if (positional[0] === 'show' && positional[1]) emit(await connection.request('GET', `/v1/evolutions/${encoded(positional[1])}${values.diff ? '/diff' : ''}`));
      else throw new Error('USAGE: clt evolution list | clt evolution show <id> [--diff]');
    } else if (command === 'implementation-check') {
      const registered = await connection.request<{ project: {id:string;root:string;worktree_id:string}; profiles:{id:string;hash:string}[] }>('GET', '/v1/implementation-profiles');
      const profile = registered.profiles.find(profile => profile.id === positional[0]);
      if (!profile) throw new Error('TEST_ADAPTER_REQUIRED: this engine has no matching reviewed host profile; preview a policy and explicitly restart with it');
      emit(await connection.request('POST', '/v1/implementation-check', { project: registered.project, profile_id: profile.id, expected_profile_hash: profile.hash, evolution_id: values.evolution }));
    } else if (command === 'verify') {
      const ids = positional[0] && positional[0] !== 'all' ? [positional[0]] : [];
      const input = values.inputs ? JSON.parse(String(values.inputs)) : undefined;
      emit(await connection.request('POST', '/v1/verify', { subject_refs: ids, inputs: input, evolution_id: values.evolution }));
    } else throw new Error(`UNKNOWN_COMMAND: ${command}`);
  } finally { await connection.close(); }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => { process.stderr.write(JSON.stringify({ code: error?.code ?? String(error?.message ?? error).split(':')[0], message: String(error?.message ?? error), retryable: false }) + '\n'); process.exitCode = 1; });
}

import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonicalHash, createObject } from '@clt/spec';
import { Engine, ProjectStore, createServer } from '@clt/core';
import { callCltTool, runningEngine, type EngineConnection } from '@clt/mcp';

let root: string, engine: Engine;
afterEach(async () => { vi.unstubAllGlobals(); await engine?.close(); if (root) await rm(root, { recursive: true, force: true }); });
async function fixture() {
  root = await mkdtemp(join(tmpdir(), 'clt-context-'));
  await writeFile(join(root, 'pricing.ts'), 'export const price = 100;\n');
  await new ProjectStore(root).initialize(); engine = await Engine.open(root, { watch: false });
  const assumption = createObject('axiom', 'AXI-domain', 'Duration is measured in whole days', { statement: 'Duration is measured in whole days.' });
  await engine.upsert(assumption, 0);
  const law = createObject('law', 'LAW-pricing', 'Pricing boundary', { scope: ['pricing.ts'], assumption_refs: [{ id: assumption.id, revision: 1, hash: canonicalHash(assumption) }] });
  await engine.upsert(law, 0);
  await engine.upsert(createObject('decision', 'DEC-rounding', 'Settlement policy', { question: 'When to round?', selected_option: 'Keep an exact unrounded quote; settle separately.', uncertainties: ['Tax interactions remain unknown.'], applied_laws: [{ id: law.id, revision: 1, hash: canonicalHash(law) }] }), 0);
  await engine.upsert(createObject('law', 'LAW-unrelated', 'Inventory ceiling', { scope: ['inventory.ts'] }), 0);
  return { law, assumption };
}

it('retrieves linked assumptions and rationale even without lexical overlap, with exact retrieval paths and identity', async () => {
  const { assumption } = await fixture();
  const packet = engine.context('pricing', 8000);
  expect(packet.records.find(record => record.id === assumption.id)!.statement).toBe('Duration is measured in whole days.');
  expect(packet.records.find(record => record.id === 'DEC-rounding')!.selected_option).toContain('unrounded quote');
  expect(packet.project).toEqual(engine.projectIdentity());
  expect(packet.index.source_fingerprint).toMatch(/^sha256:/);
  for (const record of packet.records) {
    const ref = record.full_record as { id: string; revision: number; hash: string; http: string };
    expect(canonicalHash(await engine.store.getObject(ref.id, ref.revision))).toBe(ref.hash);
    expect(ref.http).toContain('?revision=');
  }
  const bounded = engine.context('pricing', 64);
  expect(bounded.omitted_records.length).toBeGreaterThan(0);
  expect(bounded.requires_more_context).toBe(true);
  expect(bounded.total_estimated_tokens).toBeGreaterThan(bounded.estimated_tokens);
  expect(bounded.packet_over_budget).toBe(true);
  expect(bounded.token_count_method).toBe('characters_divided_by_four_estimate');
});

it('applies kind and path scope filters, keeps mandatory laws visible and explicitly rejects unsupported filters', async () => {
  await fixture();
  const filtered = engine.context('pricing inventory', 8000, { scope: ['pricing.ts'], include: ['law'] });
  expect(filtered.records.map(record => record.id)).toEqual(['LAW-pricing']);
  expect(filtered.applied_scope.scope).toEqual(['pricing.ts']);
  expect(() => engine.context('pricing', 3000, { include: ['imaginary'] })).toThrow('UNSUPPORTED_FILTER');
  expect(() => engine.context('pricing', 3000, { scope: ['../other'] })).toThrow('UNSUPPORTED_FILTER');
  await engine.upsert(createObject('law', 'LAW-mandatory', 'Global mandatory constraint', { enforcement_mode: 'enforced', description: 'x'.repeat(3000) }), 0);
  const overflow = engine.context('pricing', 64, { scope: ['pricing.ts'], include: ['decision'] });
  expect(overflow.mandatory_constraints_overflow).toBe(true);
  expect(overflow.omitted_records.some(ref => ref.id === 'LAW-mandatory')).toBe(true);
});

it('carries scope/include through MCP to the engine instead of silently ignoring them', async () => {
  await fixture(); const server = await createServer(engine, { token: 'test-token' }); server.allowTestOrigin('http://localhost:80');
  const connection: EngineConnection = {
    root, address: 'http://localhost', token: 'test-token', owned: false, close: async () => {},
    request: async <T>(method: 'GET' | 'POST', path: string, body?: unknown) => {
      const response = await server.app.inject({ method, url: path, headers: { authorization: 'Bearer test-token' }, ...(body ? { payload: body as Record<string, unknown> } : {}) });
      if (response.statusCode >= 400) throw new Error(response.json().message);
      return response.json() as T;
    },
  };
  try {
    const packet = await callCltTool(connection, 'clt_context', { task: 'pricing inventory', scope: ['pricing.ts'], include: ['law'], max_tokens: 8000 }) as { records: { id: string }[]; applied_scope: { include: string[] } };
    expect(packet.records.map(record => record.id)).toEqual(['LAW-pricing']); expect(packet.applied_scope.include).toEqual(['law']);
    await expect(callCltTool(connection, 'clt_context', { task: 'pricing', include: ['unsupported'] })).rejects.toThrow('UNSUPPORTED_FILTER');
  } finally { await server.app.close(); }
});

it('rejects foreign engines and verifies legacy identity endpoints without loading project records', async () => {
  await fixture();
  await writeFile(join(root,'.clt/.local/engine.json'),JSON.stringify({schema_version:'0.1',root:engine.root,pid:process.pid,address:'http://127.0.0.1:12345',token:'a'.repeat(64)}),{mode:0o600});
  const request=vi.fn(async(_url:string)=>new Response(JSON.stringify({project_id:'other',project:{id:'other',root:'/another/project'}}),{status:200}));
  vi.stubGlobal('fetch',request);
  await expect(runningEngine(root)).rejects.toThrow('PROJECT_MISMATCH');
  expect(request).toHaveBeenCalledTimes(1);
  expect(String(request.mock.calls[0]?.[0])).toContain('/v1/health');
  const legacy=vi.fn(async(url:string)=>new Response(JSON.stringify(url.endsWith('/v1/health')?{project_id:engine.dna.identity.project_id}:[{id:engine.dna.identity.project_id,root:engine.root}]),{status:200}));
  vi.stubGlobal('fetch',legacy);
  expect((await runningEngine(root))?.root).toBe(engine.root);
  expect(legacy).toHaveBeenCalledTimes(2);
  expect(String(legacy.mock.calls[1]?.[0])).toContain('/v1/projects');
});

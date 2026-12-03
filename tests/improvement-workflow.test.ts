import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonicalHash, createObject } from '@clt/spec';
import { Engine, ProjectStore, createServer, type RuleCaptureInput } from '@clt/core';
import { shutdownKernel } from '@clt/verification';

const roots: string[] = [], engines: Engine[] = [];
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'clt-first-rule-')); roots.push(root);
  await writeFile(join(root, 'price.ts'), 'export const price = (days: number) => days * 100;\n');
  await new ProjectStore(root).initialize();
  const engine = await Engine.open(root, { watch: false }); engines.push(engine);
  const input: RuleCaptureInput = {
    project: engine.projectIdentity(), expected_dna_hash: canonicalHash(engine.dna), name: 'Nonnegative quote',
    requirement: 'Positive durations produce a nonnegative quote.', origin: 'human_declared', adoption: 'proposed',
    assumptions: [], unknowns: ['Settlement rounding is outside this scope.'],
    source: { path: 'price.ts', hash: engine.files[0]!.hash },
    model: { variables: { days: { type: 'Int', minimum: 1 } }, expression: { op: 'ge', args: [{ op: 'var', name: 'days' }, { op: 'literal', type: 'Int', value: 0 }] } },
  };
  return { root, engine, input };
}
afterEach(async () => { vi.restoreAllMocks(); for (const engine of engines.splice(0)) await engine.close(); await shutdownKernel(); for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

describe('manual first-rule workflow', () => {
  it('saves connected ordinary records together, preserves source, and runs an actual scoped model check', async () => {
    const { root, engine, input } = await fixture();
    const before = await readFile(join(root, 'price.ts'));
    const result = await engine.captureRule(input);
    expect(result.records.map(record => record.kind)).toEqual(['law', 'problem', 'binding']);
    const law = result.records.find(record => record.kind === 'law')!;
    expect(law.status).toMatchObject({ adoption: 'proposed', evidence: 'unverified', implementation_conformance: 'unknown' });
    expect(result.records.find(record => record.kind === 'binding')).toMatchObject({ binding_kind: 'observes', resolution_status: 'ambiguous', source_hash: input.source!.hash });
    expect(engine.graph.edges.some(edge => edge.source === law.id && edge.target === result.records[2]!.id)).toBe(true);
    const proof = (await engine.verify([law.id], undefined, undefined, [{ id: law.id, revision: law.revision, hash: canonicalHash(law) }]))[0]!;
    expect(proof.result).toBe('proven_in_model');
    expect(engine.evidenceStatus(proof).implementation_conformance).toBe('unknown');
    expect(await readFile(join(root, 'price.ts'))).toEqual(before);
    expect(engine.diagnostics).toEqual([]);
  });
  it('captures missing interpretation and text assumptions honestly instead of inventing a theorem', async () => {
    const { engine, input } = await fixture();
    const saved = await engine.captureRule({ ...input, model: undefined, source: undefined, assumptions: ['Tax policy needs owner confirmation.'] });
    expect(saved.records.map(record => record.kind)).toEqual(['axiom', 'problem']);
    expect(saved.records.find(record => record.kind === 'problem')!.unknowns).toContain('No interpretation adapter or formal model was supplied. This record cannot be proved.');
    const next = await engine.captureRule({ ...input, name: 'Conditional quote', expected_dna_hash: canonicalHash(engine.dna), assumptions: ['The external rate is current.'] });
    await expect(engine.verify([next.records.find(record => record.kind === 'law')!.id])).rejects.toThrow('UNSUPPORTED_ASSUMPTION');
  });
  it('blocks a mismatched project before any scan and rejects stale reviews and duplicate knowledge', async () => {
    const { engine, input, root } = await fixture();
    const spy = vi.spyOn(engine.store, 'readConfig');
    await expect(engine.captureRule({ ...input, project: { ...input.project, root: '/another/worktree' } })).rejects.toThrow('PROJECT_MISMATCH');
    expect(spy).not.toHaveBeenCalled();
    const before = engine.objects.filter(record => ['law', 'binding', 'problem'].includes(record.kind)).map(record => record.id);
    await writeFile(join(root, 'price.ts'), 'export const price = () => 0;\n');
    await expect(engine.captureRule(input)).rejects.toThrow('CONFLICT: inspected source changed');
    expect(engine.objects.filter(record => ['law', 'binding', 'problem'].includes(record.kind)).map(record => record.id)).toEqual(before);
    input.source!.hash = engine.files[0]!.hash;
    input.expected_dna_hash = canonicalHash(engine.dna);
    await engine.captureRule(input);
    await expect(engine.captureRule({ ...input, expected_dna_hash: canonicalHash(engine.dna) })).rejects.toThrow('DUPLICATE_KNOWLEDGE');
  });
  it('revalidates bound source on acceptance and requires separate reproposal after rejection', async () => {
    const { engine, input, root } = await fixture();
    const law = (await engine.captureRule(input)).records.find(record => record.kind === 'law')!;
    const accepted = { ...law, revision: 2, intended_status: 'confirmed', status: { ...law.status, adoption: 'confirmed' as const } };
    await writeFile(join(root, 'price.ts'), 'export const price = () => -1;\n');
    await expect(engine.upsert(accepted, 1, undefined, undefined, canonicalHash(law))).rejects.toThrow('CONFLICT: inspected source changed');
    const rejected = { ...law, revision: 2, intended_status: 'rejected', status: { ...law.status, adoption: 'rejected' as const } };
    await engine.upsert(rejected, 1, undefined, undefined, canonicalHash(law));
    await expect(engine.upsert({ ...accepted, revision: 3 }, 2, undefined, undefined, canonicalHash(rejected))).rejects.toThrow('re-propose a rejected rule');
  });
  it('refreshes source pins before verification and blocks reviewed law revisions that changed', async () => {
    const { engine, input, root } = await fixture();
    const law = (await engine.captureRule(input)).records.find(record => record.kind === 'law')!;
    const old = (await engine.verify([law.id]))[0]!;
    await writeFile(join(root, 'price.ts'), 'export const price = () => 100;\n');
    const next = (await engine.verify([law.id]))[0]!;
    expect(engine.evidenceStatus(old).evidence).toBe('stale');
    expect(next.extensions!.source_inputs).toEqual({ 'price.ts': engine.files[0]!.hash });
    await expect(engine.verify([law.id], undefined, undefined, [{ id: law.id, revision: 99 }])).rejects.toThrow('CONFLICT');
    await expect(engine.verify(['LAW-missing'])).rejects.toThrow('NOT_FOUND');
  });
  it('marks cached evidence stale after a failed scan and recovers without replacing corrupt human edits', async () => {
    const { engine, input, root } = await fixture();
    const law = (await engine.captureRule(input)).records.find(record => record.kind === 'law')!;
    const proof = (await engine.verify([law.id]))[0]!;
    const path = join(root, '.clt/config.yaml'), original = await readFile(path);
    await writeFile(path, 'schema_version: future\n');
    await expect(engine.scan()).rejects.toThrow();
    expect(engine.snapshot().analysis.complete).toBe(false);
    expect(engine.evidenceStatus(proof).evidence).toBe('stale');
    await expect(engine.upsert(createObject('problem', 'PRO-blocked', 'Do not write'), 0)).rejects.toThrow('RECONCILIATION_REQUIRED');
    expect(await readFile(path, 'utf8')).toBe('schema_version: future\n');
    await writeFile(path, original); await engine.scan();
    expect(engine.snapshot().analysis.complete).toBe(true);
    expect(engine.evidenceStatus(proof).evidence).toBe('proven_in_model');
  });
  it('validates identity and rejects command injection through the new API', async () => {
    const { engine, input } = await fixture(); const server = await createServer(engine, { token: 'test-token' }); server.allowTestOrigin('http://localhost:80');
    const headers = { authorization: 'Bearer test-token' };
    try {
      expect((await server.app.inject({ method: 'POST', url: '/v1/rules/capture', headers, payload: { ...input, command: 'touch /tmp/no' } })).statusCode).toBe(400);
      expect((await server.app.inject({ method: 'POST', url: '/v1/rules/capture', headers, payload: { ...input, project: { ...input.project, id: 'other' } } })).statusCode).toBe(409);
      const first = await server.app.inject({ method: 'POST', url: '/v1/rules/capture', headers: { ...headers, 'idempotency-key': 'first-rule' }, payload: input });
      const replay = await server.app.inject({ method: 'POST', url: '/v1/rules/capture', headers: { ...headers, 'idempotency-key': 'first-rule' }, payload: input });
      expect(first.statusCode).toBe(200); expect(replay.json()).toEqual(first.json());
    } finally { await server.app.close(); }
  });
});

it('exports only diagnostic metadata without project paths, contents, credentials or record names',async()=>{
  const {engine,input,root}=await fixture();await engine.captureRule(input);
  const summary=engine.diagnosticSummary(),json=JSON.stringify(summary);
  expect(summary.counts.files).toBe(1);expect(summary.analysis.complete).toBe(true);
  for(const privateValue of [root,engine.root,input.name,input.requirement,'price.ts','declared-local-reviewer'])expect(json).not.toContain(privateValue);
  expect(summary).not.toHaveProperty('objects');expect(summary).not.toHaveProperty('events');
});

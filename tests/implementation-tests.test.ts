import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonicalHash, createObject, type CltObject } from '@clt/spec';
import { Engine, ProjectStore, executeTestProfile, readTestPolicy, createServer, type ImplementationTestPolicy } from '@clt/core';
import { shutdownKernel } from '@clt/verification';

const roots: string[] = [], engines: Engine[] = [];
const nodeExecutable = realpath(process.execPath).then(async path => ({ path, hash: 'sha256:' + createHash('sha256').update(await readFile(path)).digest('hex') }));
const pricing = (comparison = '>') => `export const price = (days, rate) => days ${comparison} 7 ? days * rate * 0.9 : days * rate;\n`;
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); for (const engine of engines.splice(0)) await engine.close(); await shutdownKernel(); for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'clt-implementation-')); roots.push(root);
  await writeFile(join(root, 'pricing.mjs'), pricing());
  await writeFile(join(root, 'oracle.mjs'), `import assert from 'node:assert/strict';
import {price} from './pricing.mjs';
assert.equal(price(7,100),700,'Independent requirement: day 7 has no discount');
assert.equal(price(8,100),720,'Independent requirement: day 8 has 10% discount');
assert.equal(process.env.CLT_UNDECLARED_TEST_SECRET,undefined,'No inherited environment');
console.log('Independent boundaries: day 7 = 700; day 8 = 720');\n`);
  await new ProjectStore(root).initialize();
  const initial = await Engine.open(root, { watch: false });
  const requirement = createObject('problem', 'PRO-reviewed-boundary', 'Independent duration discount requirement', { original_request: 'Apply 10% only for durations strictly more than seven days.', acceptance_criteria: ['At rate 100: day 7 = 700; day 8 = 720.'], status: { origin: 'human_declared', adoption: 'confirmed', evidence: 'unverified', implementation_conformance: 'unknown' } });
  const law = createObject('law', 'LAW-price-bounds', 'Discounted quote remains within its nonnegative base', { variables: { base: { type: 'Rational', minimum: 0 }, days: { type: 'Int', minimum: 1 } }, expression: { op: 'and', args: [{ op: 'ge', args: [{ op: 'if', args: [{ op: 'gt', args: [{ op: 'var', name: 'days' }, { op: 'literal', type: 'Int', value: 7 }] }, { op: 'mul', args: [{ op: 'var', name: 'base' }, { op: 'literal', type: 'Rational', value: '9/10' }] }, { op: 'var', name: 'base' }] }, { op: 'literal', type: 'Int', value: 0 }] }, { op: 'le', args: [{ op: 'mul', args: [{ op: 'var', name: 'base' }, { op: 'literal', type: 'Rational', value: '9/10' }] }, { op: 'var', name: 'base' }] }] } });
  await initial.upsert(requirement, 0); await initial.upsert(law, 0);
  await initial.upsert(createObject('binding', 'BND-price', 'Pricing source', { subject_ref: { id: law.id, revision: 1, hash: canonicalHash(law) }, relative_path: 'pricing.mjs', source_hash: initial.files.find(file => file.path === 'pricing.mjs')!.hash }), 0);
  const policy: ImplementationTestPolicy = { version: 1, project: initial.projectIdentity(), profiles: [{ id: 'pricing-boundary', name: 'Independent pricing boundaries', executable: await nodeExecutable, args: [join(root, 'oracle.mjs')], cwd: '.', environment: {}, timeout_ms: 3000, output_limit_bytes: 16384, source_paths: ['pricing.mjs', 'oracle.mjs'], subject_ids: [law.id], requirement_refs: [{ id: requirement.id, revision: 1, hash: canonicalHash(requirement) }], required: true }] };
  await initial.close();
  const engine = await Engine.open(root, { watch: false, testPolicy: policy }); engines.push(engine);
  const request = { project: engine.projectIdentity(), profile_id: policy.profiles[0]!.id, expected_profile_hash: canonicalHash(policy.profiles[0]!) };
  return { root, engine, policy, request, law, requirement };
}

describe('separate host-authorized implementation adapter', () => {
  it('detects an injected day-7 boundary regression with real implementation tests, retains evidence, and detects it after a model change', async () => {
    vi.stubEnv('CLT_UNDECLARED_TEST_SECRET', 'test-only-private-value');
    const { root, engine, request, law } = await fixture();
    const model = (await engine.verify([law.id]))[0]!; expect(model.result).toBe('proven_in_model');
    const pass = await engine.implementationCheck(request); expect(pass.result).toBe('passed');
    expect(engine.evidenceStatus(pass)).toMatchObject({ evidence: 'tested', implementation_conformance: 'supported_by_tests' });
    await writeFile(join(root, 'pricing.mjs'), pricing('>=')); await engine.scan();
    expect(engine.evidenceStatus(pass).evidence).toBe('stale');
    const fail = await engine.implementationCheck(request); expect(fail.result).toBe('failed');
    const artifact = JSON.parse((await engine.store.readArtifact((fail.artifact_hashes as string[])[0]!)).toString());
    expect(artifact.stderr).toContain('day 7 has no discount'); expect(artifact.exit_code).not.toBe(0);
    expect(artifact.command.environment_hash).toBe(canonicalHash({})); expect(artifact.command.environment).toBeUndefined();
    // Changing the model to allow the implementation defect cannot change the independent oracle.
    const changed = JSON.parse(JSON.stringify(law)) as CltObject; changed.revision = 2;
    const expression = JSON.stringify(changed.expression).replace('"gt"', '"ge"'); changed.expression = JSON.parse(expression);
    await engine.upsert(changed, 1, undefined, undefined, canonicalHash(law));
    expect((await engine.implementationCheck(request)).result).toBe('failed');
    expect((await engine.store.getObject(pass.id))!.result).toBe('passed');
    expect((await engine.store.getObject(fail.id))!.result).toBe('failed');
    expect(engine.evidenceStatus(fail).implementation_conformance).toBe('unknown');
  });
  it('blocks required missing/failing tests and permits completion after repair while retaining the failed history', async () => {
    const { root, engine, request } = await fixture();
    const evolution = await engine.beginEvolution('Exercise a pricing boundary repair', canonicalHash(engine.dna));
    await writeFile(join(root, 'pricing.mjs'), pricing('>=')); await engine.scan();
    expect((await engine.evolutionReadiness(evolution.id)).blockers.map(blocker => blocker.code)).toContain('IMPLEMENTATION_TEST_REQUIRED');
    const failed = await engine.implementationCheck({ ...request, evolution_id: evolution.id }); expect(failed.result).toBe('failed');
    expect((await engine.evolutionReadiness(evolution.id)).can_finalize).toBe(false);
    await writeFile(join(root, 'pricing.mjs'), pricing() + '// repaired and reviewed\n'); await engine.scan();
    expect((await engine.implementationCheck({ ...request, evolution_id: evolution.id })).result).toBe('passed');
    const ready = await engine.evolutionReadiness(evolution.id); expect(ready.blockers).toEqual([]);
    const finalized = await engine.finalizeEvolution(evolution.id, ready.revision, ['Passing tests cover the declared examples only.']);
    expect(finalized.state).toBe('finalized'); expect((finalized.evidence as unknown[]).length).toBe(2);
  });
  it('rejects wrong identities before project reads, stale policies and executable commands sent through the API', async () => {
    const { engine, request } = await fixture(); const read = vi.spyOn(engine.store, 'readConfig');
    await expect(engine.implementationCheck({ ...request, project: { ...request.project, id: 'wrong' } })).rejects.toThrow('PROJECT_MISMATCH'); expect(read).not.toHaveBeenCalled();
    await expect(engine.implementationCheck({ ...request, expected_profile_hash: canonicalHash({}) })).rejects.toThrow('CONFLICT');
    const server = await createServer(engine, { token: 'test-token' }); server.allowTestOrigin('http://localhost:80');
    try { expect((await server.app.inject({ method: 'POST', url: '/v1/implementation-check', headers: { authorization: 'Bearer test-token' }, payload: { ...request, command: 'echo pretend-pass' } })).statusCode).toBe(400); }
    finally { await server.app.close(); }
  });
  it('reports timeout, excess output, missing executable and failed executable pins as distinct nonpassing outcomes', async () => {
    const { root, policy } = await fixture(); const profile = policy.profiles[0]!;
    expect((await executeTestProfile(root, { ...profile, args: ['-e', 'setInterval(()=>{},1000)'], timeout_ms: 100 })).outcome).toBe('timeout');
    expect((await executeTestProfile(root, { ...profile, args: ['-e', 'console.log("x".repeat(10000))'], output_limit_bytes: 128 })).outcome).toBe('output_limit');
    expect((await executeTestProfile(root, { ...profile, executable: { ...profile.executable, path: join(root, 'absent-runner') } })).outcome).toBe('missing_runner');
    expect((await executeTestProfile(root, { ...profile, executable: { ...profile.executable, hash: canonicalHash({}) } })).outcome).toBe('launch_failed');
  });
  it('cannot record passing evidence when a declared input changes during execution',async()=>{
    const {root,engine,request}=await fixture();
    await writeFile(join(root,'oracle.mjs'),`import {writeFileSync} from 'node:fs';writeFileSync(new URL('./pricing.mjs',import.meta.url),'export const price = () => 0;');console.log('not a valid pass');`);
    const result=await engine.implementationCheck(request);
    expect(result.result).toBe('input_changed');expect(engine.evidenceStatus(result).evidence).toBe('stale');
    expect(engine.evidenceStatus(result).implementation_conformance).toBe('unknown');
  });
  it('invalidates earlier test evidence when the host adapter is unavailable after restart', async () => {
    const { root, engine, request } = await fixture(); const proof = await engine.implementationCheck(request);
    await engine.close(); const restarted = await Engine.open(root, { watch: false }); engines.push(restarted);
    expect(restarted.evidenceStatus(proof).evidence).toBe('stale');
    expect(restarted.evidenceStatus(proof).stale_reasons.join(' ')).toContain('profile changed or is unavailable');
    await expect(restarted.implementationCheck(request)).rejects.toThrow('TEST_ADAPTER_REQUIRED');
  });
  it('rejects a repository-hosted policy and an unreviewed or changed independent requirement', async () => {
    const { root, engine, policy, request, requirement } = await fixture();
    const path = join(root, 'test-policy.json'); await writeFile(path, JSON.stringify(policy));
    await expect(readTestPolicy(path, root)).rejects.toThrow('UNTRUSTED_TEST_POLICY');
    await engine.upsert({ ...requirement, revision: 2, goal: 'A changed requirement needs review.' }, 1, undefined, undefined, canonicalHash(requirement));
    await expect(engine.implementationCheck(request)).rejects.toThrow('REQUIREMENT_REVIEW_REQUIRED');
  });
});

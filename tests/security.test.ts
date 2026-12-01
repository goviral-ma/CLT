import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonicalHash, createObject, stringifyYaml } from '@clt/spec';
import { createServer, Engine, ProjectStore } from '@clt/core';
import { shutdownKernel } from '@clt/verification';

const roots: string[] = [];
const engines: Engine[] = [];
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'clt-security-')); roots.push(root);
  await new ProjectStore(root).initialize();
  const engine = await Engine.open(root, { watch: false }); engines.push(engine);
  return { root, engine };
}
afterEach(async () => { for (const engine of engines.splice(0)) await engine.close(); await shutdownKernel(); await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
const variable = { op: 'var' as const, name: 'x' };
const zero = { op: 'literal' as const, type: 'Int' as const, value: 0 };

describe('security and proof provenance regressions', () => {
  it('does not present caller-declared or externally edited proof claims as engine verification',async()=>{
    const {root,engine}=await fixture();const proof=createObject('proof','PRF-asserted','Unvalidated assertion',{result:'proven_in_model',backend:'claimed-z3'});
    await expect(engine.upsert(proof,0)).rejects.toThrow('USE_VERIFICATION_API');
    await engine.store.upsertObject(proof,{expectedRevision:0});await engine.scan();
    expect(engine.evidenceStatus(proof).evidence).toBe('unverified');
    expect(engine.snapshot().objects.find(o=>o.id===proof.id)?.effective_status?.evidence).toBe('unverified');
  });
  it('preserves same-revision human edits when a client submits a stale expected hash',async()=>{
    const {root,engine}=await fixture();const original=createObject('law','LAW-edit','Original description');await engine.upsert(original,0);
    const server=await createServer(engine,{token:'test-token'});server.allowTestOrigin('http://localhost:80');
    try{
      const changed={...original,description:'Human knowledge added without incrementing the revision'};
      await writeFile(join(root,'.clt/laws/LAW-edit.yaml'),stringifyYaml(changed));
      const response=await server.app.inject({method:'POST',url:'/v1/objects/propose',headers:{authorization:'Bearer test-token'},payload:{object:{...original,revision:2,name:'Stale client proposal'},expected_revision:1,expected_hash:canonicalHash(original)}});
      expect(response.statusCode).toBe(409);expect((await engine.store.getObject(original.id))?.description).toBe(changed.description);
    }finally{await server.app.close();}
  });
  it('never proves a law using a newer assumption than the law pins', async () => {
    const { engine } = await fixture();
    const assumption = createObject('axiom', 'AXM-domain', 'Original nonnegative domain', { formal_expression: { op: 'ge', args: [variable, zero] } });
    await engine.upsert(assumption, 0);
    const law = createObject('law', 'LAW-negative', 'Negative quantity claim', { variables: { x: { type: 'Int' } }, expression: { op: 'lt', args: [variable, zero] }, assumption_refs: [{ id: assumption.id, revision: 1, hash: canonicalHash(assumption) }], enforcement_mode: 'check' });
    await engine.upsert(law, 0);
    await engine.upsert({ ...assumption, revision: 2, formal_expression: { op: 'lt', args: [variable, zero] } }, 1);
    const proof = (await engine.verify([law.id]))[0]!;
    expect(proof.result).not.toBe('proven_in_model');
  });

  it('requires review before downgrading an existing enforced law', async () => {
    const { engine } = await fixture();
    const law = createObject('law', 'LAW-mandatory', 'Mandatory invariant', { variables: { x: { type: 'Int' } }, expression: { op: 'eq', args: [variable, variable] }, enforcement_mode: 'enforced' });
    await engine.upsert(law, 0);
    const evolution = await engine.beginEvolution('Downgrade mandatory law', canonicalHash(engine.dna));
    await expect(engine.upsert({ ...law, revision: 2, enforcement_mode: 'documented' }, 1, evolution.id)).rejects.toThrow();
    expect((await engine.store.getObject(law.id))?.enforcement_mode).toBe('enforced');
  });

  it('refuses a symlink session file without overwriting an outside file', async () => {
    const { root, engine } = await fixture();
    const outside = await mkdtemp(join(tmpdir(), 'clt-outside-')); roots.push(outside);
    const target = join(outside, 'keep.txt'); await writeFile(target, 'Keep user content\n');
    await symlink(target, join(root, '.clt/.local/engine.json'));
    const server = await createServer(engine);
    try {
      let refused = false;
      try { await server.listen(); } catch { refused = true; }
      // Compare a Boolean so a regression never prints a session credential in test output.
      expect((await readFile(target, 'utf8')) === 'Keep user content\n').toBe(true);
      expect(refused).toBe(true);
    } finally { await server.close(); }
  });

  it('never overwrites a different stable ID when a human renamed its YAML file', async () => {
    const { root, engine } = await fixture();
    const first = createObject('law', 'LAW-first', 'Keep this law', { expression: { op: 'literal', type: 'Bool', value: true }, enforcement_mode: 'check' });
    await engine.upsert(first, 0);
    await rename(join(root, '.clt/laws/LAW-first.yaml'), join(root, '.clt/laws/LAW-second.yaml'));
    const second = { ...first, id: 'LAW-second', name: 'New law' };
    try { await engine.upsert(second, 0); } catch { /* A safe path conflict is an acceptable outcome. */ }
    expect((await engine.store.getObject(first.id))?.name).toBe('Keep this law');
  });

  it('records an exact reproducible result-DNA snapshot without circular evolution hashes', async () => {
    const { engine } = await fixture();
    const evolution = await engine.beginEvolution('Snapshot hash reproduction', canonicalHash(engine.dna));
    const finalized = await engine.finalizeEvolution(evolution.id, evolution.revision);
    const ext = finalized.extensions as Record<string, unknown>;
    expect(typeof ext.result_dna_hash_scope).toBe('string');
    const snapshotHash = (ext.result_dna_snapshot as { hash?: string } | undefined)?.hash;
    expect(typeof snapshotHash).toBe('string');
    const bytes = await engine.store.readArtifact(String(snapshotHash));
    expect(canonicalHash(JSON.parse(bytes.toString('utf8')))).toBe(finalized.result_dna_hash);
    expect(engine.dna.current_evolution_ref?.hash).toBe(canonicalHash(finalized));
  });
});

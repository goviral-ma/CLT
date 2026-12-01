import {afterEach,expect,it} from 'vitest';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {Engine,ProjectStore} from '@clt/core';
import {canonicalHash,createObject,type CltObject} from '@clt/spec';
import {shutdownKernel} from '@clt/verification';

const roots:string[]=[],engines:Engine[]=[];
afterEach(async()=>{for(const engine of engines.splice(0))await engine.close();await shutdownKernel();for(const root of roots.splice(0))await rm(root,{recursive:true,force:true});});
async function fixture(open=true){
  const root=await mkdtemp(join(tmpdir(),'clt-finalization-'));roots.push(root);
  await mkdir(join(root,'src'));await writeFile(join(root,'src/calculation.ts'),'export const total = 12 * 3;\n');
  const store=new ProjectStore(root);await store.initialize({name:'Finalization test'});
  const engine=open?await Engine.open(root,{watch:false}):undefined;if(engine)engines.push(engine);
  return {root,store,engine};
}
async function legacy(mode:'valid'|'missing'|'wrong'|'corrupt'){
  const {root,store}=await fixture(false),problem=createObject('problem','PRO-original','Original request');
  await store.upsertObject(problem,{expectedRevision:0});
  const file=await readFile(join(root,'src/calculation.ts'));
  const manifest={files:[{path:'src/calculation.ts',hash:'sha256:'+createHash('sha256').update(file).digest('hex')}],objects:[{id:problem.id,revision:problem.revision,hash:mode==='wrong'?'sha256:'+'0'.repeat(64):canonicalHash(problem)}]};
  const artifact=await store.putArtifact(JSON.stringify(manifest));
  if(mode==='corrupt')await writeFile(join(root,artifact.path),'corrupt snapshot');
  const sourceHash=mode==='missing'?'sha256:'+'1'.repeat(64):artifact.hash,dna=await store.readDna();
  const old=createObject('evolution','EVO-old','Legacy finalized task',{state:'finalized',problem_ref:{id:problem.id,revision:1},base_dna_hash:canonicalHash(dna),result_dna_hash:canonicalHash(dna),base_source_ref:{hash:sourceHash},result_source_ref:{hash:sourceHash},extensions:{base_manifest:{...manifest,objects:[{id:problem.id,revision:1,hash:canonicalHash(problem)}]},result_manifest:manifest}});
  await store.applyBatch([{object:old,expected:{expectedRevision:0}}],{dna:{...dna,revision:dna.revision+1,current_evolution_ref:{id:old.id,revision:old.revision,hash:canonicalHash(old)}},expected:{expectedRevision:dna.revision}});
  const engine=await Engine.open(root,{watch:false});engines.push(engine);return{root,store,engine,old,problem};
}
it('pins an unpinned problem at begin and leaves a finalized record with valid historical references',async()=>{
  const{engine}=await fixture(),e=engine!;const problem=await e.formalize('Explain the price');
  const task=await e.beginEvolution('Add an explanation',canonicalHash(e.dna),undefined,{id:problem.id,revision:problem.revision});
  expect(task.problem_ref).toEqual({id:problem.id,revision:problem.revision,hash:canonicalHash(problem)});
  const done=await e.finalizeEvolution(task.id,task.revision);expect(done.state).toBe('finalized');expect(done.problem_ref).toEqual(task.problem_ref);expect(e.diagnostics).toEqual([]);
});
it('rejects missing or mismatched problem references before creating an evolution',async()=>{
  const{engine}=await fixture(),e=engine!;const problem=await e.formalize('A task');
  await expect(e.beginEvolution('Wrong hash',canonicalHash(e.dna),undefined,{id:problem.id,revision:1,hash:'sha256:'+'0'.repeat(64)})).rejects.toThrow('INVALID_PROBLEM_REFERENCE');
  await expect(e.beginEvolution('Missing target',canonicalHash(e.dna),undefined,{id:'PRO-missing',revision:1})).rejects.toThrow('INVALID_PROBLEM_REFERENCE');
  expect(e.objects.filter(object=>object.kind==='evolution')).toHaveLength(0);
});
it('resolves only the legacy problem pin from a verified artifact while preserving old canonical/archive bytes and hashes',async()=>{
  const{root,store,engine,old}=await legacy('valid');
  const canonicalPath=join(root,'.clt/evolution',old.id+'.yaml'),archivePath=join(root,'.clt/artifacts/revisions',old.id,'1.yaml');
  const before=await readFile(canonicalPath,'utf8'),archived=await readFile(archivePath,'utf8');
  expect(engine.diagnostics).toEqual([]);
  const task=await engine.beginEvolution('Finish another task',canonicalHash(engine.dna));
  await engine.upsert(createObject('knowledge','KNW-next','A justified explanation'),0,task.id);
  const current=(await store.getObject(task.id))!,readiness=await engine.evolutionReadiness(task.id);
  expect(readiness.can_finalize).toBe(true);expect(readiness.reference_resolutions).toHaveLength(1);expect(readiness.reference_resolutions[0]?.evolution_hash).toBe(canonicalHash(old));
  const done=await engine.finalizeEvolution(task.id,current.revision);expect(done.state).toBe('finalized');expect(done.extensions?.legacy_reference_resolutions).toHaveLength(1);
  expect(await readFile(canonicalPath,'utf8')).toBe(before);expect(await readFile(archivePath,'utf8')).toBe(archived);expect(canonicalHash((await store.getObject(old.id))!)).toBe(canonicalHash(old));expect(engine.diagnostics).toEqual([]);
});
it.each(['missing','wrong','corrupt'] as const)('keeps the legacy reference blocked when its source artifact is %s',async mode=>{
  const{engine}=await legacy(mode);expect(engine.diagnostics.some(message=>message.includes('Historical reference PRO-original needs a content hash'))).toBe(true);
  const task=await engine.beginEvolution('Cannot hide invalid history',canonicalHash(engine.dna));const readiness=await engine.evolutionReadiness(task.id);
  expect(readiness.can_finalize).toBe(false);expect(readiness.reference_resolutions).toEqual([]);expect(readiness.blockers.some(blocker=>blocker.code==='VALIDATION_REQUIRED')).toBe(true);
  await expect(engine.finalizeEvolution(task.id,task.revision)).rejects.toThrow('VALIDATION_REQUIRED');expect((await engine.store.getObject(task.id))?.state).toBe('in_progress');
});
it('shows source changes before finalization without writing an evolution or adding journal events',async()=>{
  const{root,engine}=await fixture(),e=engine!;const task=await e.beginEvolution('Change the calculation',canonicalHash(e.dna));
  await writeFile(join(root,'src/calculation.ts'),'export const total = 12 * 4;\n');await e.scan();
  const sequence=e.journal.lastSeq,before=await readFile(join(root,'.clt/evolution',task.id+'.yaml'),'utf8');
  const diff=await e.evolutionDiff(task.id),readiness=await e.evolutionReadiness(task.id);
  expect(diff.source_changes_preview).toBe(true);expect(diff.code_changes).toHaveLength(1);expect(readiness.source_changes).toEqual(diff.code_changes);expect(e.journal.lastSeq).toBe(sequence);expect(await readFile(join(root,'.clt/evolution',task.id+'.yaml'),'utf8')).toBe(before);
  await expect(e.finalizeEvolution(task.id,task.revision+1)).rejects.toThrow('CONFLICT');
  const done=await e.finalizeEvolution(task.id,task.revision);expect(done.code_changes).toEqual(diff.code_changes);expect(done.unresolved).toContain('Source changed without implementation verification.');expect((await e.evolutionDiff(task.id)).source_changes_preview).toBe(false);
});
it('validates all final candidate references before saving a new finalized record',async()=>{
  const{engine}=await fixture(),e=engine!;const law=createObject('law','LAW-true','A tautology',{variables:{},expression:{op:'literal',type:'Bool',value:true},enforcement_mode:'check'});await e.upsert(law,0);
  const task=await e.beginEvolution('Check it',canonicalHash(e.dna)),proof=(await e.verify([law.id],undefined,task.id))[0]!;
  const latest=(await e.store.getObject(task.id))!;const edited={...latest,revision:latest.revision+1,evidence:[{id:proof.id,revision:proof.revision}]} as CltObject;
  await e.store.upsertObject(edited,{expectedRevision:latest.revision});await e.scan();
  const readiness=await e.evolutionReadiness(task.id);expect(readiness.can_finalize).toBe(false);expect(readiness.blockers.some(blocker=>blocker.message.includes('needs a content hash'))).toBe(true);
  await expect(e.finalizeEvolution(task.id,edited.revision)).rejects.toThrow('VALIDATION_REQUIRED');expect((await e.store.getObject(task.id))?.revision).toBe(edited.revision);expect((await e.store.getObject(task.id))?.state).toBe('in_progress');
});
it('preserves unknown checks and existing unresolved items when the task is finalized',async()=>{
  const{engine}=await fixture(),e=engine!;const law=createObject('law','LAW-numeric','A numeric calculation',{variables:{x:{type:'Int'}},expression:{op:'var',name:'x'},enforcement_mode:'check'});await e.upsert(law,0);
  const task=await e.beginEvolution('Document known limitations',canonicalHash(e.dna)),proof=(await e.verify([law.id],undefined,task.id))[0]!;expect(proof.result).toBe('unknown');
  const latest=(await e.store.getObject(task.id))!;await e.store.upsertObject({...latest,revision:latest.revision+1,unresolved:['Implementation tests remain unrun.']},{expectedRevision:latest.revision});await e.scan();
  const readiness=await e.evolutionReadiness(task.id);expect(readiness.can_finalize).toBe(true);expect(readiness.unresolved).toContain('Implementation tests remain unrun.');expect(readiness.unresolved).toContain(`Unresolved check ${proof.id}: unknown`);
  const done=await e.finalizeEvolution(task.id,latest.revision+1,['Review empirical accuracy separately.']);expect(done.unresolved).toContain('Implementation tests remain unrun.');expect(done.unresolved).toContain(`Unresolved check ${proof.id}: unknown`);expect(done.unresolved).toContain('Review empirical accuracy separately.');expect((await e.store.getObject(proof.id))?.result).toBe('unknown');
});
it('keeps stale evidence blocked in both readiness and finalization',async()=>{
  const{engine}=await fixture(),e=engine!;const law=createObject('law','LAW-stale','A numeric calculation',{variables:{x:{type:'Int'}},expression:{op:'var',name:'x'},enforcement_mode:'check'});await e.upsert(law,0);
  const task=await e.beginEvolution('Check then change',canonicalHash(e.dna));await e.verify([law.id],undefined,task.id);await e.upsert({...law,revision:2,description:'Changed after evidence'},1,task.id);
  const readiness=await e.evolutionReadiness(task.id);expect(readiness.can_finalize).toBe(false);expect(readiness.blockers.some(blocker=>blocker.code==='VERIFICATION_REQUIRED'&&blocker.message==='evidence is failed or stale')).toBe(true);
  const latest=(await e.store.getObject(task.id))!;await expect(e.finalizeEvolution(task.id,latest.revision)).rejects.toThrow('VERIFICATION_REQUIRED: evidence is failed or stale');expect((await e.store.getObject(task.id))?.state).toBe('in_progress');
});

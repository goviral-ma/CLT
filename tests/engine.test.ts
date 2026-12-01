import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createObject, canonicalHash, type CltObject } from '@clt/spec';
import { Engine, ProjectStore, createServer } from '@clt/core';
import { shutdownKernel } from '@clt/verification';

const roots:string[]=[];const engines:Engine[]=[];
async function fixture(){const root=await mkdtemp(join(tmpdir(),'clt-engine-'));roots.push(root);await mkdir(join(root,'src'));await writeFile(join(root,'src','policy.ts'),'export const allowed = (b: boolean, p: boolean) => b && p;\n');const store=new ProjectStore(root);await store.initialize({name:'Policy project'});const engine=await Engine.open(root,{watch:false});engines.push(engine);return {root,store,engine};}
const variable=(name:string)=>({op:'var' as const,name});
function law(){return createObject('law','LAW-policy','Authorization cannot expand',{variables:{b:{type:'Bool'},p:{type:'Bool'}},expression:{op:'implies',args:[{op:'and',args:[variable('b'),variable('p')]},variable('b')]},enforcement_mode:'check'});}
afterEach(async()=>{for(const e of engines.splice(0))await e.close();await shutdownKernel();for(const r of roots.splice(0))await rm(r,{recursive:true,force:true});});

describe('integrated local engine',()=>{
  it('records a real model result, finalizes immutable history, invalidates source-bound evidence and rebuilds after restart',async()=>{
    const {root,engine}=await fixture();
    const original=await readFile(join(root,'src/policy.ts'),'utf8');
    const evolution=await engine.beginEvolution('Add a restrictive authorization law',canonicalHash(engine.dna));
    const object=law();await engine.upsert(object,0,evolution.id);
    const binding=createObject('binding','BND-policy','Authorization implementation',{subject_ref:{id:object.id,revision:1,hash:canonicalHash(object)},relative_path:'src/policy.ts',qualified_symbol:'allowed',source_hash:'sha256:'+createHash('sha256').update(original).digest('hex'),binding_kind:'implements',resolution_status:'resolved'});
    await engine.upsert(binding,0,evolution.id);
    const proofs=await engine.verify([object.id],undefined,evolution.id);
    expect(proofs[0]?.result).toBe('proven_in_model');
    expect(engine.staleReasons(proofs[0]!)).toEqual([]);
    const current=await engine.store.getObject(evolution.id);
    const finalized=await engine.finalizeEvolution(evolution.id,current!.revision,['Implementation equivalence has not been proven.']);
    expect(finalized.state).toBe('finalized');
    await expect(engine.upsert({...finalized,revision:finalized.revision+1},finalized.revision)).rejects.toThrow(/USE_EVOLUTION_API/);
    await writeFile(join(root,'src/policy.ts'),original.replace('b && p','b || p'));
    await engine.scan();
    expect(engine.staleReasons(proofs[0]!)).toContain('Source changed: src/policy.ts');
    expect(engine.analyzeImpact([],['src/policy.ts']).transitive).toContain(object.id);
    const seq=engine.journal.lastSeq;
    await engine.close();await rm(join(root,'.clt/.local/index.sqlite'),{force:true});
    const restarted=await Engine.open(root,{watch:false});engines.push(restarted);
    expect(restarted.journal.lastSeq).toBeGreaterThan(seq);
    expect(restarted.objects.find(o=>o.id===finalized.id)?.state).toBe('finalized');
    expect(restarted.staleReasons(proofs[0]!)).toHaveLength(1);
    expect(restarted.index.search('Authorization').length).toBeGreaterThan(0);
    expect(restarted.diagnostics).toEqual([]);
  });
  it('rejects multiple engines and outdated mutations without changing saved source',async()=>{
    const {root,engine}=await fixture();
    await expect(Engine.open(root,{watch:false})).rejects.toThrow('ENGINE_RUNNING');
    await engine.upsert(law(),0);
    await expect(engine.upsert({...law(),revision:2},0)).rejects.toThrow();
    const contents=await readFile(join(root,'src/policy.ts'),'utf8');expect(contents).toContain('b && p');
    await expect(engine.sourcePath('../outside.ts')).rejects.toThrow();
    await symlink(join(root,'src/policy.ts'),join(root,'escape.ts'));
    await expect(engine.sourcePath('escape.ts')).rejects.toThrow('SOURCE_NOT_INDEXED');
  });
  it('honors bounded context and explicitly reports mandatory-constraint overflow',async()=>{
    const {engine}=await fixture();
    await engine.upsert({...law(),description:'x'.repeat(2000),enforcement_mode:'enforced'} as CltObject,0);
    const context=engine.context('Authorization',64);
    expect(context.truncated).toBe(true);expect(context.mandatory_constraints_overflow).toBe(true);expect(context.estimated_tokens).toBeLessThanOrEqual(64);
  });
  it('authenticates API/session access, rejects hostile origins and malformed writes, and preserves idempotency',async()=>{
    const {engine}=await fixture();const server=await createServer(engine,{token:'test-token'});
    server.allowTestOrigin('http://localhost:80');
    try {
      expect((await server.app.inject({url:'/v1/snapshot'})).statusCode).toBe(401);
      expect((await server.app.inject({url:'/v1/snapshot',headers:{authorization:'Bearer test-token',origin:'https://evil.example'}})).statusCode).toBe(403);
      const session=await server.app.inject({method:'POST',url:'/v1/session',headers:{authorization:'Bearer test-token'}});
      expect(session.statusCode).toBe(200);expect(session.headers['set-cookie']).toContain('HttpOnly');
      const cookie=String(session.headers['set-cookie']).split(';')[0]!;
      expect((await server.app.inject({url:'/v1/snapshot',headers:{cookie}})).statusCode).toBe(200);
      expect((await server.app.inject({method:'POST',url:'/v1/objects/propose',headers:{cookie},payload:{object:law()}})).statusCode).toBe(400);
      const request={method:'POST' as const,url:'/v1/problems',headers:{cookie,'idempotency-key':'problem-1'},payload:{request:'Restrict authorization'}};
      const first=await server.app.inject(request),again=await server.app.inject(request);
      expect(first.statusCode).toBe(200);expect(again.json().id).toBe(first.json().id);
      expect((await server.app.inject({...request,payload:{request:'Different request'}})).statusCode).toBe(409);
      expect(engine.objects.filter(o=>o.kind==='problem')).toHaveLength(1);
    } finally {await server.app.close();}
  });
});

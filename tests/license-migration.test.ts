import {afterEach,describe,expect,it} from 'vitest';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {canonicalHash,validateReferences} from '@clt/spec';
import {ProjectStore} from '../packages/core/src/storage.js';
import {validateKnowledgePackage} from '../packages/knowledge/src/index.js';
import {loadBundledLibrary,migrateAuthoredKnowledgeLicense,seedExample} from '../scripts/create-example.js';

const roots:string[]=[];
afterEach(async()=>{for(const root of roots.splice(0))await rm(root,{recursive:true,force:true});});
const temporary=async()=>{const path=await mkdtemp(join(tmpdir(),'clt-license-'));roots.push(path);return path;};
const original=async()=>validateKnowledgePackage(JSON.parse(await readFile('knowledge-library/foundations-0.1.0.clt.json','utf8')));

describe('explicit Apache-2.0 knowledge migration',()=>{
  it('creates new revisions and durable receipts while preserving source, historical pins and an idempotent repeat',async()=>{
    const root=await temporary(),previous=await original(),next=await loadBundledLibrary();
    await seedExample(root,'rental',previous);const store=new ProjectStore(root);
    await writeFile(join(root,'src/pricing.ts'),'// Human implementation remains unchanged\n');
    const before=await store.getObject('KNW-interval-overlap',1);
    const result=await migrateAuthoredKnowledgeLicense(root,previous,next);
    expect(result.updated).toHaveLength(8);
    const current=await store.getObject('KNW-interval-overlap');
    expect(current?.license).toBe('Apache-2.0');expect(current?.revision).toBe(2);
    expect(canonicalHash(await store.getObject('KNW-interval-overlap',1))).toBe(canonicalHash(before));
    expect((await store.getObject('KNW-interval-overlap',1))?.license).toBe('UNLICENSED');
    expect(await readFile(join(root,'src/pricing.ts'),'utf8')).toBe('// Human implementation remains unchanged\n');
    const dna=await store.readDna();expect(dna.knowledge_refs.find(ref=>ref.id===current!.id)?.hash).toBe(canonicalHash(current));
    const all=new Map([...(await store.historicalObjects()),...(await store.listObjects())].map(object=>[`${object.id}@${object.revision}`,object]));
    expect(validateReferences([...all.values()],dna)).toEqual([]);
    expect((await migrateAuthoredKnowledgeLicense(root,previous,next)).updated).toEqual([]);
    await seedExample(root,'rental',next);expect((await store.readDna()).revision).toBe(dna.revision);
  });
  it('refuses a local override before changing any other canonical record',async()=>{
    const root=await temporary(),previous=await original(),next=await loadBundledLibrary();await seedExample(root,'hospital',previous);
    const store=new ProjectStore(root),entry=(await store.getObject('KNW-capacity-bound'))!;
    await store.upsertObject({...entry,revision:2,name:'Project-specific reviewed capacity model'},{expectedRevision:1});
    const before=canonicalHash(await store.listObjects());
    await expect(migrateAuthoredKnowledgeLicense(root,previous,next)).rejects.toThrow('LICENSE_MIGRATION_CONFLICT');
    expect(canonicalHash(await store.listObjects())).toBe(before);
  });
  it('seeds new projects with the Apache release without silently changing the historical release file',async()=>{
    const historicalBytes=await readFile('knowledge-library/foundations-0.1.0.clt.json','utf8');const next=await loadBundledLibrary();
    expect(next.manifest.license).toBe('Apache-2.0');expect(next.manifest.version).toBe('0.2.0');expect(next.entries.every(entry=>entry.license==='Apache-2.0')).toBe(true);
    const root=await temporary();await seedExample(root,'hospital',next);const store=new ProjectStore(root);
    expect((await store.getObject('KNW-interval-overlap'))?.revision).toBe(1);
    expect((await store.getObject('KNW-interval-overlap'))?.license).toBe('Apache-2.0');
    expect(await readFile('knowledge-library/foundations-0.1.0.clt.json','utf8')).toBe(historicalBytes);
    expect((await store.listObjects()).some(object=>object.kind==='proof')).toBe(false);
  });
});

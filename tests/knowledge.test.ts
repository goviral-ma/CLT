import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { canonicalHash, createObject, validateReferences } from '@clt/spec';
import { ProjectStore } from '../packages/core/src/storage.js';
import { createSeedKnowledge, importKnowledgePackage, previewExport, previewImport, validateKnowledgePackage, type KnowledgePackage } from '../packages/knowledge/src/index.js';
import { seedExample } from '../scripts/create-example.js';

const roots:string[]=[];
const root = async()=>{const directory=await mkdtemp(join(tmpdir(),'clt-knowledge-'));roots.push(directory);return directory;};
afterEach(async()=>{await Promise.all(roots.splice(0).map(path=>rm(path,{recursive:true,force:true})));});
const options={namespace:'test.local',package_id:'foundations',version:'0.1.0',license:'UNLICENSED',authors:['test-author'],include_local:true};
const bundle=():KnowledgePackage=>previewExport(createSeedKnowledge(),options).package;

describe('offline knowledge package integrity and governance',()=>{
  it('bundles eight inspectable definitions with no invented proof status',()=>{
    const pkg=bundle();
    expect(validateKnowledgePackage(pkg).entries).toHaveLength(8);
    expect(pkg.manifest.visibility).toBe('local');
    expect(pkg.manifest.review_status).toBe('unreviewed');
    expect(pkg.entries.every(entry=>entry.status?.evidence==='unverified')).toBe(true);
    expect(pkg.entries.every(entry=>(entry.proof_refs as unknown[]).length===0)).toBe(true);
  });
  it('previews private, local, binding and source exclusions before export',()=>{
    const seeds=createSeedKnowledge();
    const privateEntry={...seeds[0]!,id:'KNW-private',visibility:'private'};
    const sourceBinding=createObject('binding','BND-private','Private source binding');
    const preview=previewExport([...seeds,privateEntry,sourceBinding],{...options,include_local:false});
    expect(preview.included).toEqual([]);
    expect(preview.excluded).toHaveLength(10);
    expect(preview.excluded.find(item=>item.id==='KNW-private')?.reason).toContain('Private');
    const approved=previewExport([...seeds,privateEntry,sourceBinding],options);
    expect(approved.included).toHaveLength(8);
    expect(JSON.stringify(approved.package)).not.toContain('Private source binding');
    expect(JSON.stringify(approved.package)).not.toContain('KNW-private');
  });
  it('drops local account metadata and extension fields from a reviewed export',()=>{
    const entry={...createSeedKnowledge()[0]!,extensions:{secret:'do-not-export'},source_provenance:['/private/internal/source.ts','https://example.org/math'],provenance:{...createSeedKnowledge()[0]!.provenance,actor_id:'local-user-account',authenticated_principal:'sensitive-account'}};
    const preview=previewExport([entry],options);
    const output=JSON.stringify(preview.package);
    expect(output).not.toContain('do-not-export');
    expect(output).not.toContain('local-user-account');
    expect(output).not.toContain('/private/internal');
    expect(output).toContain('https://example.org/math');
  });
  it('rejects tampering, invalid expressions, duplicate IDs and fake signature fields',()=>{
    const tampered=bundle();tampered.entries[0]!.name='tampered';
    expect(()=>validateKnowledgePackage(tampered)).toThrow(/modified/);
    const invalid=bundle();
    invalid.entries[0]!.expression={op:'add',args:[{op:'literal',type:'Int',value:1,unit:'day'},{op:'literal',type:'Int',value:1,unit:'MAD'}]};
    invalid.manifest.content_hashes[invalid.entries[0]!.id]=canonicalHash(invalid.entries[0]);
    expect(()=>validateKnowledgePackage(invalid)).toThrow(/Units differ/);
    expect(()=>validateKnowledgePackage({...bundle(),signature:'not-a-signature'})).toThrow();
    const entry=createSeedKnowledge()[0]!;
    expect(()=>previewExport([entry,entry],options)).toThrow(/Duplicate/);
  });
  it('excludes dependencies outside the package and rejects license mislabeling',()=>{
    const entry={...createSeedKnowledge()[0]!,dependencies:[{id:'PRIVATE-PROJECT',revision:1}]};
    const preview=previewExport([entry],options);
    expect(preview.included).toEqual([]);
    expect(preview.excluded[0]!.reason).toContain('outside');
    const pkg=bundle();pkg.manifest.visibility='public';
    expect(()=>validateKnowledgePackage(pkg)).toThrow(/public entries/);
  });
  it('requires preview identity and explicit acknowledgement before local import',async()=>{
    const store=new ProjectStore(await root());await store.initialize();
    const pkg=bundle();const preview=await previewImport(store,pkg);
    expect(await store.listObjects()).toHaveLength(0);
    await expect(importKnowledgePackage(store,pkg,{expected_manifest_hash:'sha256:'+'0'.repeat(64),acknowledge_local:true})).rejects.toThrow(/differs/);
    await expect(importKnowledgePackage(store,pkg,{expected_manifest_hash:preview.manifest_hash})).rejects.toThrow(/acknowledgement/);
    expect(await store.listObjects()).toHaveLength(0);
  });
  it('imports once, preserves exact pins and resumes idempotently without overwriting conflicts',async()=>{
    const store=new ProjectStore(await root());await store.initialize();
    const pkg=bundle();const config={expected_manifest_hash:canonicalHash(pkg.manifest),acknowledge_local:true};
    const imported=await importKnowledgePackage(store,pkg,config);
    expect(imported.imported).toHaveLength(8);
    expect(imported.receipt_hash).toMatch(/^sha256:/);
    expect((await store.readDna()).knowledge_refs).toHaveLength(8);
    const repeat=await importKnowledgePackage(store,pkg,config);
    expect(repeat.imported).toEqual([]);expect(repeat.skipped).toHaveLength(8);
    const entry=(await store.listObjects())[0]!;
    await store.upsertObject({...entry,revision:2,name:'Local reviewed override'},{expectedRevision:1});
    await expect(importKnowledgePackage(store,pkg,config)).rejects.toThrow(/Existing records differ/);
    expect((await store.getObject(entry.id))!.name).toBe('Local reviewed override');
  });
  it('reuses the same interval knowledge across rental and hospital without claiming implementation proof',async()=>{
    const pkg=bundle();const rental=await root();const hospital=await root();
    await seedExample(rental,'rental',pkg);await seedExample(hospital,'hospital',pkg);
    const first=new ProjectStore(rental),second=new ProjectStore(hospital);
    const interval=await first.getObject('KNW-interval-overlap');
    expect(canonicalHash(interval)).toBe(canonicalHash(await second.getObject('KNW-interval-overlap')));
    expect(validateReferences(await first.listObjects(),await first.readDna())).toEqual([]);
    expect(validateReferences(await second.listObjects(),await second.readDna())).toEqual([]);
    expect((await first.listObjects()).filter(object=>object.kind==='proof')).toHaveLength(0);
    const sourcePath=join(rental,'src/pricing.ts');await writeFile(sourcePath,'// human edit preserved\n');
    const revision=(await first.readDna()).revision;
    await seedExample(rental,'rental',pkg);
    expect(await readFile(sourcePath,'utf8')).toBe('// human edit preserved\n');
    expect((await first.readDna()).revision).toBe(revision);
  });
});

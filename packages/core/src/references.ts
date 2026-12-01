import {canonicalHash,validateReferences,type CltObject,type Dna,type Ref,type ValidationIssue} from '@clt/spec';
import type {ProjectStore} from './storage.js';
export interface ReferenceResolution {evolution_id:string;revision:number;evolution_hash:string;problem_ref:Ref;artifact_hash:string}

/** Resolve only the old finalizer's missing problem_ref pin using independent,
 * checksum-verified source snapshots. Canonical/history bytes and their hashes
 * stay untouched; all other strict reference diagnostics remain in force. */
export async function validateProjectReferences(store:ProjectStore,objects:CltObject[],dna:Dna):Promise<{issues:ValidationIssue[];resolutions:ReferenceResolution[]}>{
    const issues=validateReferences(objects,dna),resolutions:ReferenceResolution[]=[];
    const affected=new Set(issues.filter(issue=>issue.code==='UNPINNED_REFERENCE'&&issue.path==='problem_ref').map(issue=>issue.object_id));
    const safe=new Set<string>();
    for(const id of affected){
      const sources=objects.filter(object=>object.id===id&&object.kind==='evolution'&&object.state==='finalized'&&object.problem_ref&&!(object.problem_ref as Ref).hash);
      let allResolved=sources.length>0;
      const resolved:ReferenceResolution[]=[];
      for(const source of sources){
        const ref=source.problem_ref as Ref,target=objects.find(object=>object.id===ref.id&&object.revision===ref.revision&&object.kind==='problem');
        let artifactHash:string|undefined;
        if(target&&!ref.namespace){
          for(const sourceRef of [source.base_source_ref,source.result_source_ref]){
            const hash=(sourceRef as {hash?:string}|null)?.hash;if(!hash)continue;
            try{
              const bytes=await store.readArtifact(hash);if(bytes.length>32*1024*1024)continue;
              const manifest=JSON.parse(bytes.toString('utf8')) as {objects?:Ref[]};
              if(Array.isArray(manifest.objects)&&manifest.objects.some(pin=>pin.id===ref.id&&pin.revision===ref.revision&&pin.hash===canonicalHash(target))){artifactHash=hash;break;}
            }catch{/* Missing, corrupt or malformed artifacts never authorize resolution. */}
          }
        }
        if(!target||!artifactHash){allResolved=false;break;}
        resolved.push({evolution_id:source.id,revision:source.revision,evolution_hash:canonicalHash(source),problem_ref:{...ref,hash:canonicalHash(target)},artifact_hash:artifactHash});
      }
      if(allResolved&&id){safe.add(id);resolutions.push(...resolved);}
    }
    return {issues:issues.filter(issue=>!(issue.code==='UNPINNED_REFERENCE'&&issue.path==='problem_ref'&&issue.object_id&&safe.has(issue.object_id))),resolutions};
}

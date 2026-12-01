import { EventEmitter } from 'node:events';
import { randomUUID, createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import chokidar, { type FSWatcher } from 'chokidar';
import { canonicalHash, stableStringify, createObject, refSchema, type CltObject, type Dna, type Expression, type VariableSpec, type Ref } from '@clt/spec';
import { EventJournal, type Actor } from '@clt/events';
import { DerivedIndex } from '@clt/database';
import { scanProject, type SourceFile } from '@clt/analyzer';
import { gitSnapshot, type GitSnapshot } from '@clt/git';
import { validate, prove, evaluate } from '@clt/verification';
import { ProjectStore } from './storage.js';
import { buildGraph, impact, type Graph } from './graph.js';
import { validateProjectReferences, type ReferenceResolution } from './references.js';
import { acquireProjectLock } from './lock.js';

const engineActor: Actor = {type:'engine',id:'local-engine'};
export function envelope(kind: string, name: string, actor: Actor = engineActor) {
  return {schema_version:'0.1' as const, kind, id:`${kind.slice(0,3).toUpperCase()}-${randomUUID()}`,revision:1,name,
    provenance:{actor_type:actor.type,actor_id:actor.id,created_at:new Date().toISOString(),source_refs:[]}, dependencies:[]};
}
const sections: Record<string, keyof Dna> = {entity:'ontology_refs',axiom:'axiom_refs',law:'law_refs',state:'state_refs',transformation:'transformation_refs',objective:'objective_refs',proof:'proof_refs',knowledge:'knowledge_refs',binding:'binding_refs'};
interface SourceChange {path:string;before_hash:string|null;after_hash:string|null}
export interface EvolutionReadiness {evolution_id:string;revision:number;state:string;can_finalize:boolean;blockers:{code:string;message:string}[];warnings:string[];unresolved:string[];source_changes:SourceChange[];reference_resolutions:ReferenceResolution[]}
export class Engine extends EventEmitter {
  readonly store: ProjectStore;
  index!: DerivedIndex;
  journal!: EventJournal;
  objects: CltObject[] = [];
  files: SourceFile[] = [];
  dna!: Dna;
  git!: GitSnapshot;
  graph: Graph = {nodes:[],edges:[]};
  diagnostics: string[] = [];
  readonly root: string;
  private watcher?: FSWatcher;
  private timer?: ReturnType<typeof setTimeout>;
  private reconciliation?: ReturnType<typeof setInterval>;
  private queue: Promise<unknown> = Promise.resolve();
  private closed = false;
  private releaseLock?: () => Promise<void>;
  private closing?: Promise<void>;
  private verifiedRecords=new Map<string,string>();
  private constructor(root: string) {super(); this.root=root;this.store=new ProjectStore(root);}

  static async open(root: string, options: {watch?:boolean;initialize?:boolean} = {}) {
    const engine = new Engine(await realpath(resolve(root)));
    try {
      if (options.initialize) await engine.store.initialize();
      engine.dna=await engine.store.readDna();
      engine.releaseLock=await acquireProjectLock(engine.root);
      await engine.store.recoverTransactions();
      engine.dna=await engine.store.readDna();
      const worktreeId=createHash('sha256').update(engine.root).digest('hex').slice(0,24);
      engine.journal=new EventJournal(engine.root,engine.dna.identity.project_id,worktreeId);
      for(let after=0;after<engine.journal.lastSeq;){const batch=engine.journal.replay(after,10000);for(const event of batch)if(event.type==='verification.completed'&&typeof event.payload.evidence_id==='string'&&typeof event.payload.evidence_hash==='string')engine.verifiedRecords.set(event.payload.evidence_id,event.payload.evidence_hash);after=batch.at(-1)?.seq??engine.journal.lastSeq;}
      const indexPath=await engine.store.safePath('.clt/.local/index.sqlite');
      engine.index=new DerivedIndex(indexPath);
      await engine.scanInternal(true);
      engine.event('engine.health',{state:'ready',limitations:engine.capabilities().limitations},engineActor);
      if (options.watch !== false) engine.watch();
      return engine;
    } catch(error) {await engine.close();throw error;}
  }
  private serialized<T>(task:()=>Promise<T>):Promise<T> {
    const result=this.queue.then(()=>{if(this.closed)throw new Error('ENGINE_CLOSED');return task();});
    this.queue=result.catch(()=>{});return result;
  }
  event(type:string,payload:Record<string,unknown>,actor:Actor=engineActor,correlation:string|null=null) {
    const event=this.journal.append(type,payload,actor,correlation);if(type==='verification.completed'&&typeof payload.evidence_id==='string'&&typeof payload.evidence_hash==='string')this.verifiedRecords.set(payload.evidence_id,payload.evidence_hash);this.emit('event',event);return event;
  }
  capabilities() {return {schema:'0.1',languages:['TypeScript','JavaScript'],verification:['exact rational evaluation','typed dimensional validation','Z3 Boolean and linear arithmetic'],limitations:['Static analysis is incomplete for dynamic behavior.','A model result does not prove implementation conformance.','Only declared bindings connect mathematical laws to source.','No external commands or production execution are enabled.','Registry, Lean and temporal verification adapters are unavailable.']};}
  private watch() {
    this.watcher=chokidar.watch(this.root,{ignoreInitial:true,followSymlinks:false,ignored:(path)=>/(^|[/\\])(node_modules|\.local|\.pnpm-store|dist|build|coverage|\.next)([/\\]|$)/.test(path)||/(^|[/\\])\.git[/\\](objects|logs)([/\\]|$)/.test(path),awaitWriteFinish:{stabilityThreshold:120,pollInterval:40}});
    const schedule=()=>{clearTimeout(this.timer);this.timer=setTimeout(()=>void this.scan().catch(e=>{this.diagnostics=[String(e)];this.event('analysis.failed',{message:String(e)});}),150);};
    this.watcher.on('all',(_event,path)=>{if(!path.includes(`${sep}.clt${sep}artifacts${sep}`))schedule();});
    this.watcher.on('error',error=>{this.diagnostics=[String(error)];this.event('analysis.failed',{message:String(error)});});
    this.reconciliation=setInterval(schedule,15000);this.reconciliation.unref();
  }
  scan() {return this.serialized(()=>this.scanInternal(false));}
  private async scanInternal(initial: boolean) {
    const [dna,objects,config,git]=await Promise.all([this.store.readDna(),this.store.listObjects(),this.store.readConfig(),gitSnapshot(this.root)]);
    const files=await scanProject(this.root,config);
    const previous=new Map(this.files.map(f=>[f.path,f.hash]));
    if(initial) {
      // Last saved observation survives engine restart and SQLite deletion.
      const history=this.journal.replay(Math.max(0,this.journal.lastSeq-10000),10000);
      const last=[...history].reverse().find(e=>e.type==='analysis.completed'&&Array.isArray(e.payload.files));
      if(last)for(const f of last.payload.files as {path:string;hash:string}[])previous.set(f.path,f.hash);
    }
    const changed=files.filter(f=>previous.get(f.path)!==f.hash);
    const deleted=[...previous.keys()].filter(p=>!files.some(f=>f.path===p));
    const formalChanged=initial||canonicalHash(objects)!==canonicalHash(this.objects)||canonicalHash(dna)!==canonicalHash(this.dna);
    const gitChanged=!this.git||this.git.head!==git.head||this.git.branch!==git.branch||JSON.stringify(this.git.status)!==JSON.stringify(git.status);
    this.dna=dna;this.objects=objects;this.files=files;this.git=git;
    this.graph=buildGraph(objects,files);
    const history=await this.store.historicalObjects();
    const revisions=new Map([...history,...objects].map(o=>[`${o.id}@${o.revision}`,o]));
    this.diagnostics=(await this.referenceIssues([...revisions.values()],dna)).issues.map(i=>i.message);
    if(changed.length||deleted.length||formalChanged||gitChanged) {
      for(const f of changed) {
        if(f.parse_status==='too_large'){this.event('file.changed',{path:f.path,parse_status:f.parse_status,limitations:f.diagnostics},{type:'unknown',id:'unattributed-editor'});continue;}
        const artifact=await this.store.putArtifact(await readFile(await this.sourcePath(f.path)));
        if(artifact.hash!==f.hash){this.diagnostics.push(`Source changed during scan: ${f.path}; awaiting reconciliation`);this.event('analysis.failed',{path:f.path,reason:'source_changed_during_snapshot'});continue;}
        this.event('file.changed',{path:f.path,hash:f.hash,artifact_hash:artifact.hash,parse_status:f.parse_status}, {type:'unknown',id:'unattributed-editor'});
      }
      for(const path of deleted)this.event('file.deleted',{path},{type:'unknown',id:'unattributed-editor'});
      if(gitChanged)this.event('git.changed',{...git});
      if(formalChanged&&!initial)this.event('dna.changed',{hash:canonicalHash(dna),revision:dna.revision,origin:'saved-records'});
      const affected=impact(this.graph,[...changed.map(f=>`file:${f.path}`),...deleted.map(p=>`file:${p}`)]);
      if(affected.direct.length||affected.transitive.length)this.event('graph.updated',{impact:affected});
      for(const proof of this.objects.filter(o=>o.kind==='proof')) {
        const reasons=this.staleReasons(proof);
        if(reasons.length)this.event('evidence.invalidated',{object_id:proof.id,reasons});
      }
      this.event('analysis.completed',{files:files.map(f=>({path:f.path,hash:f.hash})),changed:changed.map(f=>f.path),deleted,formal_hash:canonicalHash(objects),diagnostics:this.diagnostics});
      if(!initial&&(changed.length||deleted.length)&&!objects.some(o=>o.kind==='evolution'&&['proposed','in_progress','validating','ready','review_required'].includes(String(o.state)))) {
        const actor:Actor={type:'unknown',id:'unattributed-editor'};const now=new Date().toISOString();
        const baseManifest={files:[...previous].map(([path,hash])=>({path,hash}))};const resultManifest={files:files.map(f=>({path:f.path,hash:f.hash})),git};
        const base=await this.store.putArtifact(JSON.stringify(baseManifest)),result=await this.store.putArtifact(JSON.stringify(resultManifest));
        const observed=createObject('evolution',`EVO-${randomUUID()}`,'Observed saved source changes',{actor,intent:'Unclassified saved source changes; author and intent unknown',state:'finalized',base_source_ref:{hash:base.hash},result_source_ref:{hash:result.hash},base_dna_hash:canonicalHash(dna),result_dna_hash:canonicalHash(dna),code_changes:[...changed.map(f=>({path:f.path,before_hash:previous.get(f.path)??null,after_hash:f.hash})),...deleted.map(path=>({path,before_hash:previous.get(path)??null,after_hash:null}))],unresolved:['Observed checkpoint; no semantic intent or implementation verification has been established.'],timestamps:{created_at:now,updated_at:now,finalized_at:now},extensions:{base_manifest:baseManifest,result_manifest:resultManifest}},actor);
        await this.store.upsertObject(observed,{expectedRevision:0});this.objects.push(observed);this.graph=buildGraph(this.objects,files);this.event('evolution.finalized',{object_id:observed.id,classification:'observed_unclassified'},actor,observed.id);
      }
    }
    this.rebuildIndex();
    return {files:files.length,changed:changed.map(f=>f.path),deleted,diagnostics:this.diagnostics};
  }
  rebuildIndex(){this.index.rebuild(this.objects,this.files,this.journal.replay(Math.max(0,this.journal.lastSeq-10000),10000));return this.index.metadata();}
  async sourcePath(path:string) {
    if(path.includes('\0')||resolve(this.root,path)===this.root)throw new Error('PATH_ESCAPE');
    const full=await realpath(resolve(this.root,path));const rel=relative(this.root,full);
    if(rel.startsWith(`..${sep}`)||rel==='..'||rel.startsWith(sep)||rel.split(sep).some(p=>['.git','.clt','node_modules'].includes(p)))throw new Error('PATH_ESCAPE');
    if(!this.files.some(f=>f.path===path))throw new Error('SOURCE_NOT_INDEXED');return full;
  }
  staleReasons(proof:CltObject):string[] {
    const reasons:string[]=[];
    const recorded=this.verifiedRecords.get(proof.id);
    if(recorded&&recorded!==canonicalHash(proof))reasons.push('Evidence record changed since engine verification');
    const ext=proof.extensions as Record<string,unknown>|undefined;
    const sourceInputs=ext?.source_inputs as Record<string,string>|undefined;
    for(const [path,hash]of Object.entries(sourceInputs??{}))if(this.files.find(f=>f.path===path)?.hash!==hash)reasons.push(`Source changed: ${path}`);
    const objectInputs=ext?.object_inputs as Record<string,string>|undefined;
    for(const [id,hash]of Object.entries(objectInputs??{}))if(canonicalHash(this.objects.find(o=>o.id===id)??null)!==hash)reasons.push(`Formal input changed: ${id}`);
    return reasons;
  }
  evidenceStatus(proof:CltObject){const trusted=this.verifiedRecords.get(proof.id)===canonicalHash(proof);return {evidence:this.staleReasons(proof).length?'stale':trusted?String(proof.result):'unverified',implementation_conformance:'unknown',stale_reasons:this.staleReasons(proof),authority:trusted?'engine_recorded_check':'unvalidated_declared_record'};}
  snapshot() {return {schema_version:'0.1',project:{root:this.root,id:this.dna.identity.project_id,name:this.dna.identity.name},dna:this.dna,dna_hash:canonicalHash(this.dna),objects:this.objects.map(o=>({...o,record_hash:canonicalHash(o),effective_status:o.kind==='proof'?this.evidenceStatus(o):o.status})),files:this.files,graph:this.graph,git:this.git,diagnostics:this.diagnostics,last_seq:this.journal.lastSeq,capabilities:this.capabilities()};}
  context(query:string,maxTokens=3000) {
    if(!Number.isSafeInteger(maxTokens)||maxTokens<64||maxTokens>32000)throw new Error('INVALID_BUDGET: max_tokens must be 64..32000');
    const matches=this.index.search(query,50);
    const mandatory=this.objects.filter(o=>o.kind==='law'&&o.enforcement_mode==='enforced');
    const selected:unknown[]=[];let size=0;
    const seen=new Set<string>();let overflow=false;
    for(const object of [...mandatory,...matches.map(m=>this.objects.find(o=>o.id===m.id)).filter((x):x is CltObject=>Boolean(x))]) {
      if(seen.has(object.id))continue;seen.add(object.id);
      const compact={id:object.id,revision:object.revision,kind:object.kind,name:object.name,description:object.description,expression:object.expression,dependencies:object.dependencies,status:object.status};
      const cost=Math.ceil(JSON.stringify(compact).length/4);
      if(size+cost>maxTokens){overflow=true;continue;}size+=cost;selected.push(compact);
    }
    return {task:query,records:selected,estimated_tokens:size,token_count_method:'characters_divided_by_four_estimate',truncated:overflow,mandatory_constraints_overflow:mandatory.some(o=>!selected.some(x=>(x as {id:string}).id===o.id)),dna_hash:canonicalHash(this.dna),unknowns:this.capabilities().limitations,cursor:null};
  }
  analyzeImpact(ids:string[]=[],paths:string[]=[],maxDepth=12){return impact(this.graph,[...ids,...paths.map(p=>`file:${p}`)],maxDepth);}
  upsert(object:CltObject,expectedRevision:number,evolutionId?:string,actor:Actor={type:'agent',id:'declared-local-agent'},expectedHash?:string) {return this.serialized(async()=>{
    if(object.kind==='evolution')throw new Error('USE_EVOLUTION_API: evolution lifecycle is managed by the engine');
    if(object.kind==='proof')throw new Error('USE_VERIFICATION_API: externally declared proof claims require a validation adapter');
    if(object.kind==='law'){
      const check=validate(object.expression as Expression,object.variables as Record<string,VariableSpec>);
      if(!check.valid&&check.errors.some(e=>e.code!=='UNSUPPORTED'))throw new Error(`INVALID_EXPRESSION: ${check.errors.map(e=>e.message).join('; ')}`);
    }
    if(evolutionId)await this.requireEvolution(evolutionId);
    const before=await this.store.getObject(object.id);
    if(expectedHash&&(!before||canonicalHash(before)!==expectedHash))throw new Error('CONFLICT: canonical content changed; reload the record before writing');
    if(before?.kind==='law'&&before.enforcement_mode==='enforced')throw new Error('REVIEW_REQUIRED: modifying an existing enforced law requires a human approval adapter');
    const mutations=[{object,expected:{expectedRevision,expectedHash:before?canonicalHash(before):undefined}}];
    const dna=await this.store.readDna();const section=sections[object.kind];
    const nextDna=section?{...dna,revision:dna.revision+1,[section]:[...(dna[section] as {id:string}[]).filter(r=>r.id!==object.id),{id:object.id,revision:object.revision,hash:canonicalHash(object)}]}:undefined;
    if(evolutionId){const evolution=await this.requireEvolution(evolutionId);mutations.push({object:{...evolution,revision:evolution.revision+1,...(object.kind==='decision'?{decisions:[...(evolution.decisions as Ref[]),{id:object.id,revision:object.revision,hash:canonicalHash(object)}]}:{}),semantic_changes:[...(evolution.semantic_changes as unknown[]),{object_ref:{id:object.id,revision:object.revision,hash:canonicalHash(object)},operation:before?'modify':'add',before_hash:before?canonicalHash(before):null,after_hash:canonicalHash(object)}]} as CltObject,expected:{expectedRevision:evolution.revision,expectedHash:canonicalHash(evolution)}});}
    const history=await this.store.historicalObjects();const proposed=new Map([...history,...this.objects,...mutations.map(m=>m.object)].map(o=>[`${o.id}@${o.revision}`,o]));
    const issues=(await this.referenceIssues([...proposed.values()],nextDna??dna)).issues;if(issues.length)throw new Error(`INVALID_REFERENCES: ${issues.map(i=>i.message).join('; ')}`);
    await this.store.applyBatch(mutations,nextDna?{dna:nextDna,expected:{expectedRevision:dna.revision,expectedHash:canonicalHash(dna)}}:undefined);
    this.event(object.kind==='law'?'law.changed':`${object.kind}.updated`,{object_id:object.id,revision:object.revision,declared_actor:actor},actor,evolutionId??null);
    await this.scanInternal(false);return object;
  });}
  private async refreshDnaRef(object:CltObject) {
    const section=sections[object.kind];if(!section)return;
    const dna=await this.store.readDna();const refs=(dna[section] as {id:string;revision:number;hash?:string}[]).filter(r=>r.id!==object.id);
    refs.push({id:object.id,revision:object.revision,hash:canonicalHash(object)});
    await this.store.writeDna({...dna,revision:dna.revision+1,[section]:refs},{expectedRevision:dna.revision});
  }
  formalize(request:string,actor?:Actor) {const object={...envelope('problem',request.slice(0,100),actor),original_request:request,goal:request,scope:[],known_entities:[],inputs:{},outputs:{},assumptions:[],unknowns:['Acceptance criteria and domain assumptions require confirmation.'],relevant_knowledge_refs:[],proposed_law_refs:[],acceptance_criteria:[],owner:actor?.id??'unknown',problem_status:'proposed'} as unknown as CltObject;return this.upsert(object,0,undefined,actor);}
  private manifest() {return {git:this.git,files:this.files.map(f=>({path:f.path,hash:f.hash})),objects:this.objects.filter(o=>o.kind!=='evolution').map(o=>({id:o.id,revision:o.revision,hash:canonicalHash(o)}))};}
  beginEvolution(intent:string,expectedDnaHash:string,actor:Actor={type:'agent',id:'declared-local-agent'},problemRef?:unknown) {return this.serialized(async()=>{
    if(expectedDnaHash!==canonicalHash(await this.store.readDna()))throw new Error('CONFLICT: DNA changed');
    const pinnedProblem=await this.pinProblem(problemRef);
    const manifest=this.manifest();const artifact=await this.store.putArtifact(JSON.stringify(manifest));
    const evolution={...envelope('evolution',intent,actor),parent_refs:this.dna.current_evolution_ref?[this.dna.current_evolution_ref]:[],actor,intent,problem_ref:pinnedProblem,state:'in_progress',base_source_ref:{hash:artifact.hash},result_source_ref:null,base_dna_hash:expectedDnaHash,result_dna_hash:null,semantic_changes:[],code_changes:[],affected_refs:[],decisions:[],evidence:[],unresolved:[],approval_refs:[],timestamps:{created_at:new Date().toISOString(),updated_at:new Date().toISOString()},extensions:{base_manifest:manifest}} as unknown as CltObject;
    await this.store.upsertObject(evolution,{expectedRevision:0});this.event('evolution.started',{object_id:evolution.id,intent},actor,evolution.id);await this.scanInternal(false);return evolution;
  });}
  private async requireEvolution(id:string){const e=await this.store.getObject(id);if(!e||e.kind!=='evolution')throw new Error('NOT_FOUND: evolution');if(['finalized','aborted','rejected'].includes(String(e.state)))throw new Error('IMMUTABLE: evolution is closed');return e;}
  private async pinProblem(value:unknown):Promise<Ref|null>{
    if(value===undefined||value===null)return null;
    const parsed=refSchema.safeParse(value);
    if(!parsed.success||parsed.data.namespace)throw new Error('INVALID_PROBLEM_REFERENCE: expected an exact local problem revision');
    const reference=parsed.data,target=await this.store.getObject(reference.id,reference.revision);
    if(!target||target.kind!=='problem')throw new Error(`INVALID_PROBLEM_REFERENCE: missing problem ${reference.id}@${reference.revision}`);
    const hash=canonicalHash(target);
    if(reference.hash&&reference.hash!==hash)throw new Error(`INVALID_PROBLEM_REFERENCE: hash mismatch for ${reference.id}@${reference.revision}`);
    return {...reference,hash};
  }
  private referenceIssues(objects:CltObject[],dna:Dna){return validateProjectReferences(this.store,objects,dna);}
  private async evolutionSourceChanges(e:CltObject):Promise<SourceChange[]>{
    const ref=e.base_source_ref as {hash?:string}|null;
    if(!ref?.hash)throw new Error('BASE_SNAPSHOT_REQUIRED: evolution has no recorded source snapshot');
    const manifest=JSON.parse((await this.store.readArtifact(ref.hash)).toString('utf8')) as {files?:{path:string;hash:string}[]};
    if(!Array.isArray(manifest.files)||manifest.files.some(file=>!file||typeof file.path!=='string'||typeof file.hash!=='string'))throw new Error('BASE_SNAPSHOT_REQUIRED: invalid source snapshot');
    const before=new Map(manifest.files.map(file=>[file.path,file.hash])),after=new Map(this.files.map(file=>[file.path,file.hash]));
    return [...new Set([...before.keys(),...after.keys()])].filter(path=>before.get(path)!==after.get(path)).map(path=>({path,before_hash:before.get(path)??null,after_hash:after.get(path)??null}));
  }
  evolutionReadiness(id:string){return this.serialized(async()=>{const e=await this.store.getObject(id);if(!e||e.kind!=='evolution')throw new Error('NOT_FOUND: evolution');return this.readinessFor(e);});}
  private async readinessFor(e:CltObject):Promise<EvolutionReadiness>{
    const result:EvolutionReadiness={evolution_id:e.id,revision:e.revision,state:String(e.state),can_finalize:false,blockers:[],warnings:[],unresolved:[],source_changes:[],reference_resolutions:[]};
    const block=(code:string,message:string)=>result.blockers.push({code,message});
    if(['finalized','aborted','rejected'].includes(String(e.state))){block('IMMUTABLE','evolution is closed');return result;}
    const checks:CltObject[]=[];
    for(const reference of e.evidence as Ref[]){const proof=this.objects.find(object=>object.id===reference.id&&object.revision===reference.revision&&object.kind==='proof');if(!proof){block('VERIFICATION_REQUIRED',`missing evidence ${reference.id}@${reference.revision}`);continue;}checks.push(proof);}
    if(checks.some(proof=>this.staleReasons(proof).length||['failed','invalid','counterexample','inconsistent_assumptions'].includes(String(proof.result))))block('VERIFICATION_REQUIRED','evidence is failed or stale');
    if(checks.some(proof=>this.verifiedRecords.get(proof.id)!==canonicalHash(proof)))block('VERIFICATION_REQUIRED','evidence was not verified by the engine');
    const changed=(e.semantic_changes as {object_ref:Ref}[]).map(change=>this.objects.find(object=>object.id===change.object_ref.id)).filter((object):object is CltObject=>Boolean(object));
    const mandatory=changed.filter(object=>object.kind==='law'&&object.enforcement_mode==='enforced');
    if(mandatory.some(object=>!checks.some(proof=>proof.result==='proven_in_model'&&(proof.subject_refs as Ref[]).some(ref=>ref.id===object.id))))block('VERIFICATION_REQUIRED','changed enforced laws require current model evidence');
    if(mandatory.length)block('REVIEW_REQUIRED','finalizing changes to enforced laws requires a human approval adapter, which is not yet implemented');
    const history=await this.store.historicalObjects(),dna=await this.store.readDna();
    const candidates=new Map([...history,...this.objects].map(object=>[`${object.id}@${object.revision}`,object]));
    const validation=await this.referenceIssues([...candidates.values()],dna);result.reference_resolutions=validation.resolutions;
    for(const issue of validation.issues)block('VALIDATION_REQUIRED',issue.message);
    for(const message of this.diagnostics)if(!result.blockers.some(blocker=>blocker.message===message))block('VALIDATION_REQUIRED',message);
    // Validate the exact final record's reference policy before it can be saved.
    try{
      const problem=await this.pinProblem(e.problem_ref);
      const candidate={...e,revision:e.revision+1,state:'finalized',problem_ref:problem} as CltObject;
      candidates.set(`${candidate.id}@${candidate.revision}`,candidate);
      const finalIssues=(await this.referenceIssues([...candidates.values()],dna)).issues;
      for(const issue of finalIssues)if(!validation.issues.some(previous=>previous.code===issue.code&&previous.object_id===issue.object_id&&previous.path===issue.path&&previous.message===issue.message))block('VALIDATION_REQUIRED',issue.message);
    }catch(error){const message=error instanceof Error?error.message:String(error);const split=message.indexOf(': ');block(split>0?message.slice(0,split):'VALIDATION_REQUIRED',split>0?message.slice(split+2):message);}
    try{result.source_changes=await this.evolutionSourceChanges(e);}catch(error){block('BASE_SNAPSHOT_REQUIRED',error instanceof Error?error.message:String(error));}
    result.unresolved=[...new Set([...(e.unresolved as string[]??[]),...checks.filter(proof=>['unknown','unsupported','timeout'].includes(String(proof.result))).map(proof=>`Unresolved check ${proof.id}: ${proof.result}`)])];
    if(result.source_changes.length&&!checks.length)result.unresolved.push('Source changed without implementation verification.');
    if(result.unresolved.length)result.warnings.push('Finalizing records completion; unresolved checks remain recorded and do not become proven.');
    if(validation.resolutions.length)result.warnings.push('An older finalized evolution has an unpinned problem reference resolved from its checksum-verified source snapshot. Its saved history is unchanged.');
    result.can_finalize=result.blockers.length===0;return result;
  }
  verify(ids:string[],inputs?:Record<string,string|number|boolean>,evolutionId?:string) {return this.serialized(async()=>{
    if(evolutionId)await this.requireEvolution(evolutionId);
    const laws=this.objects.filter(o=>o.kind==='law'&&(!ids.length||ids.includes(o.id)));const results:CltObject[]=[];
    for(const law of laws){
      this.event('verification.started',{object_id:law.id},engineActor,evolutionId??null);
      const expression=law.expression as Expression;const variables=law.variables as Record<string,VariableSpec>;
      const assumptions:CltObject[]=[];
      for(const ref of law.assumption_refs as Ref[]??[]){const assumption=await this.store.getObject(ref.id,ref.revision);if(!assumption||(ref.hash&&canonicalHash(assumption)!==ref.hash))throw new Error(`STALE_INPUT: cannot resolve exact assumption ${ref.id}@${ref.revision}`);if(assumption.kind!=='axiom'||!assumption.formal_expression)throw new Error(`UNSUPPORTED_ASSUMPTION: ${ref.id} has no typed axiom expression`);assumptions.push(assumption);}
      const checked=validate(expression,variables);let result:unknown;
      if(!checked.valid)result={result:checked.errors.some(e=>e.code==='UNSUPPORTED')?'unsupported':'invalid',errors:checked.errors,backend:'clt-typechecker',backend_version:'0.1',limitations:checked.errors.map(e=>e.message)};
      else if(inputs)result=evaluate(expression,inputs,variables);
      else if(checked.type?.type==='Bool')result=await prove(assumptions.map(o=>o.formal_expression as Expression).filter(Boolean),expression,variables);
      else result={result:'unknown',backend:'clt-typechecker',backend_version:'0.1',limitations:['Expression is well typed. Numeric equations need explicit inputs or a Boolean property to verify.']};
      const r=result as Record<string,unknown>;
      const artifact=await this.store.putArtifact(JSON.stringify(result));
      const affectedBindings=this.objects.filter(o=>o.kind==='binding'&&(o.subject_ref as {id:string})?.id===law.id);
      const sourceInputs=Object.fromEntries(affectedBindings.map(b=>{const path=String(b.relative_path);return[path,this.files.find(f=>f.path===path)?.hash??'missing'];}));
      const objectInputs=Object.fromEntries([law,...assumptions,...affectedBindings].map(o=>[o.id,canonicalHash(o)]));
      const proof={...envelope('proof',`Check: ${law.name}`),claim:law.name,subject_refs:[{id:law.id,revision:law.revision,hash:canonicalHash(law)}],assumptions:assumptions.map(o=>({id:o.id,revision:o.revision,hash:canonicalHash(o)})),method:inputs?'evaluation':'solver_result',backend:String(r.backend),backend_version:String(r.backend_version),input_hashes:objectInputs,artifact_hashes:[artifact.hash],result:String(r.result),checked_at:new Date().toISOString(),limitations:[...((r.limitations as string[])??[]),'Implementation conformance is unknown; source bindings are provenance, not an equivalence proof.'],implementation_scope:[],replay_instructions:'Use the pinned law, assumptions and artifact inputs with the same backend version.',extensions:{source_inputs:sourceInputs,object_inputs:objectInputs,result,inputs:inputs??null}} as unknown as CltObject;
      results.push(proof);
    }
    const mutations=results.map(object=>({object,expected:{expectedRevision:0,expectedHash:undefined as string|undefined}}));
    if(evolutionId){const e=await this.requireEvolution(evolutionId);mutations.push({object:{...e,revision:e.revision+1,evidence:[...(e.evidence as unknown[]),...results.map(p=>({id:p.id,revision:p.revision,hash:canonicalHash(p)}))]} as CltObject,expected:{expectedRevision:e.revision,expectedHash:canonicalHash(e)}});}
    const dna=await this.store.readDna();
    if(mutations.length)await this.store.applyBatch(mutations,results.length?{dna:{...dna,revision:dna.revision+1,proof_refs:[...dna.proof_refs,...results.map(p=>({id:p.id,revision:p.revision,hash:canonicalHash(p)}))]},expected:{expectedRevision:dna.revision,expectedHash:canonicalHash(dna)}}:undefined);
    for(const proof of results)this.event('verification.completed',{object_id:(proof.subject_refs as {id:string}[])[0]?.id,evidence_id:proof.id,result:proof.result,evidence_hash:canonicalHash(proof)},engineActor,evolutionId??null);
    await this.scanInternal(false);return results;
  });}
  finalizeEvolution(id:string,expectedRevision:number,unresolved:string[]=[]) {return this.serialized(async()=>{
    await this.scanInternal(false);const e=await this.requireEvolution(id);if(e.revision!==expectedRevision)throw new Error('CONFLICT: evolution revision changed');
    const readiness=await this.readinessFor(e);
    if(readiness.blockers.length){const blocker=readiness.blockers[0]!;throw new Error(`${blocker.code}: ${blocker.message}`);}
    const pinnedProblem=await this.pinProblem(e.problem_ref);
    const manifest=this.manifest();const artifact=await this.store.putArtifact(JSON.stringify(manifest));
    const codeChanges=readiness.source_changes;
    const allUnresolved=[...new Set([...(e.unresolved as string[]??[]),...unresolved,...readiness.unresolved])];
    const dna=await this.store.readDna();
    const dnaSnapshot=await this.store.putArtifact(stableStringify(dna));
    const finalized={...e,revision:e.revision+1,state:'finalized',problem_ref:pinnedProblem,result_source_ref:{hash:artifact.hash},result_dna_hash:canonicalHash(dna),code_changes:codeChanges,unresolved:allUnresolved,timestamps:{...(e.timestamps as object),updated_at:new Date().toISOString(),finalized_at:new Date().toISOString()},extensions:{...(e.extensions as object),...(readiness.reference_resolutions.length?{legacy_reference_resolutions:readiness.reference_resolutions}:{}),result_manifest:manifest,result_dna_hash_scope:'exact_normalized_dna_snapshot_before_evolution_linkage',result_dna_snapshot:{hash:dnaSnapshot.hash,revision:dna.revision}}} as CltObject;
    const history=await this.store.historicalObjects();
    const candidates=new Map([...history,...this.objects,finalized].map(object=>[`${object.id}@${object.revision}`,object]));
    const candidateIssues=(await this.referenceIssues([...candidates.values()],dna)).issues;
    if(candidateIssues.length)throw new Error(`VALIDATION_REQUIRED: ${candidateIssues.map(issue=>issue.message).join('; ')}`);
    await this.store.applyBatch([{object:finalized,expected:{expectedRevision,expectedHash:canonicalHash(e)}}],{dna:{...dna,revision:dna.revision+1,current_evolution_ref:{id:finalized.id,revision:finalized.revision,hash:canonicalHash(finalized)}},expected:{expectedRevision:dna.revision,expectedHash:canonicalHash(dna)}});
    this.event('evolution.finalized',{object_id:id,code_changes:codeChanges,unresolved:allUnresolved,result_dna_hash:finalized.result_dna_hash,linkage_dna_hash:canonicalHash(await this.store.readDna()),hash_scope:'result snapshot precedes the current_evolution_ref metadata linkage'},engineActor,id);await this.scanInternal(false);return finalized;
  });}
  async evolutionDiff(id:string){
    const e=this.objects.find(o=>o.id===id&&o.kind==='evolution');if(!e)throw new Error('NOT_FOUND');
    const changes=e.semantic_changes as {object_ref:Ref;before_hash:string|null;after_hash:string|null}[];
    const summarize=(o:CltObject|undefined)=>o?{id:o.id,revision:o.revision,name:o.name,kind:o.kind,...(o.expression?{expression:o.expression}:{}),...(o.description?{description:o.description}:{})}:null;
    const semantic=await Promise.all(changes.slice(0,100).map(async change=>{const after=await this.store.getObject(change.object_ref.id,change.object_ref.revision);const previous=change.before_hash&&change.object_ref.revision>1?await this.store.getObject(change.object_ref.id,change.object_ref.revision-1):undefined;return {...change,before:previous&&canonicalHash(previous)===change.before_hash?summarize(previous):null,after:after&&canonicalHash(after)===change.after_hash?summarize(after):null};}));
    const preview=!['finalized','aborted','rejected'].includes(String(e.state));
    return {id,semantic_changes:semantic,semantic_total:changes.length,truncated:changes.length>100,code_changes:preview?await this.evolutionSourceChanges(e):e.code_changes,source_changes_preview:preview,base_source_ref:e.base_source_ref,result_source_ref:e.result_source_ref,unresolved:e.unresolved};
  }
  rollbackPreview(id:string){const e=this.objects.find(o=>o.id===id&&o.kind==='evolution');if(!e)throw new Error('NOT_FOUND');return {evolution_id:id,applied:false,requires_approval:true,semantic_changes:e.semantic_changes,code_changes:e.code_changes,limitations:['Preview only. Restore is not implemented; use reviewed source patches or Git in an isolated worktree.'],descendants:this.objects.filter(o=>o.kind==='evolution'&&(o.parent_refs as {id:string}[]).some(r=>r.id===id)).map(o=>o.id)};}
  close(){return this.closing??=this.closeInternal();}
  private async closeInternal(){if(this.closed)return;clearTimeout(this.timer);clearInterval(this.reconciliation);await this.watcher?.close();await this.queue;this.closed=true;this.index?.close();await this.releaseLock?.();this.releaseLock=undefined;this.removeAllListeners();}
}

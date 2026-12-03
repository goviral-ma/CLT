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
import { buildContext, type ContextOptions } from './context.js';
import { executeTestProfile, implementationTestPolicySchema, implementationTestReceiptSchema, type ImplementationTestPolicy } from './implementation-tests.js';
import { capturedRecords, ruleCaptureSchema, type RuleCaptureInput } from './rule-capture.js';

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
  analysisState: { complete: boolean; generation: number; last_success_at: string | null; reason: string | null } = { complete: false, generation: 0, last_success_at: null, reason: 'Initial scan pending' };
  private watcher?: FSWatcher;
  private timer?: ReturnType<typeof setTimeout>;
  private reconciliation?: ReturnType<typeof setInterval>;
  private queue: Promise<unknown> = Promise.resolve();
  private closed = false;
  private releaseLock?: () => Promise<void>;
  private closing?: Promise<void>;
  private testPolicy?: ImplementationTestPolicy;
  private verifiedRecords=new Map<string,string>();
  private constructor(root: string) {super(); this.root=root;this.store=new ProjectStore(root);}

  static async open(root: string, options: {watch?:boolean;initialize?:boolean;testPolicy?:ImplementationTestPolicy} = {}) {
    const engine = new Engine(await realpath(resolve(root)));
    try {
      if (options.initialize) await engine.store.initialize();
      engine.dna=await engine.store.readDna();
      if(options.testPolicy){engine.testPolicy=implementationTestPolicySchema.parse(options.testPolicy);if(canonicalHash(engine.testPolicy.project)!==canonicalHash(engine.projectIdentity()))throw new Error('PROJECT_MISMATCH: test policy does not match this project/worktree');}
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
  capabilities() {return {schema:'0.1',languages:['TypeScript','JavaScript'],verification:['exact rational evaluation','typed dimensional validation','Z3 Boolean and linear arithmetic'],limitations:['Static analysis is incomplete for dynamic behavior.','A model result does not prove implementation conformance.','Only declared bindings connect mathematical laws to source.',this.testPolicy?'Only explicitly host-authorized implementation test profiles are enabled; production execution is unavailable.':'No external commands or production execution are enabled.','Registry, Lean and temporal verification adapters are unavailable.']};}
  projectIdentity() { return { id: this.dna.identity.project_id, root: this.root, worktree_id: createHash('sha256').update(this.root).digest('hex').slice(0,24) }; }
  private analysisFailed(error: unknown) {
    const reason = error instanceof Error ? error.message : String(error);
    this.analysisState = { ...this.analysisState, complete: false, reason };
    this.diagnostics = [...new Set([...this.diagnostics, reason])];
    this.event('analysis.failed', { message: reason, reconciliation_pending: true });
  }
  private watch() {
    this.watcher=chokidar.watch(this.root,{ignoreInitial:true,followSymlinks:false,ignored:(path)=>/(^|[/\\])(node_modules|\.local|\.pnpm-store|dist|build|coverage|\.next)([/\\]|$)/.test(path)||/(^|[/\\])\.git[/\\](objects|logs)([/\\]|$)/.test(path),awaitWriteFinish:{stabilityThreshold:120,pollInterval:40}});
    const schedule=()=>{clearTimeout(this.timer);this.timer=setTimeout(()=>void this.scan().catch(()=>{}),150);};
    this.watcher.on('all',(_event,path)=>{if(!path.includes(`${sep}.clt${sep}artifacts${sep}`))schedule();});
    this.watcher.on('error',error=>{this.analysisFailed(error);schedule();});
    this.reconciliation=setInterval(schedule,15000);this.reconciliation.unref();
  }
  scan() {return this.serialized(()=>this.scanInternal(false));}
  private async scanInternal(initial: boolean) {
    try { return await this.scanAuthoritative(initial); } catch(error) { this.analysisFailed(error); throw error; }
  }
  private async scanAuthoritative(initial: boolean) {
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
      this.analysisState={...this.analysisState,complete:!files.some(file=>file.parse_status==='too_large')&&!this.diagnostics.some(message=>message.includes('awaiting reconciliation')),reason:null};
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
    const incomplete = this.files.some(file=>file.parse_status==='too_large') || this.diagnostics.some(message=>message.includes('awaiting reconciliation'));
    this.analysisState = { complete: !incomplete, generation: Number(this.index.metadata().generation), last_success_at: new Date().toISOString(), reason: incomplete ? 'Some inputs exceeded scan limits or changed during scanning. Narrow scope or rescan before relying on this snapshot.' : null };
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
    if(!this.analysisState.complete)reasons.push('Analysis incomplete: ' + this.analysisState.reason);
    const recorded=this.verifiedRecords.get(proof.id);
    if(recorded&&recorded!==canonicalHash(Object.fromEntries(Object.entries(proof).filter(([key])=>key!=='effective_status'&&key!=='record_hash'))))reasons.push('Evidence record changed since engine verification');
    const ext=proof.extensions as Record<string,unknown>|undefined;
    const sourceInputs=ext?.source_inputs as Record<string,string>|undefined;
    for(const [path,hash]of Object.entries(sourceInputs??{}))if(this.files.find(f=>f.path===path)?.hash!==hash)reasons.push(`Source changed: ${path}`);
    const objectInputs=ext?.object_inputs as Record<string,string>|undefined;
    for(const [id,hash]of Object.entries(objectInputs??{}))if(canonicalHash(this.objects.find(o=>o.id===id)??null)!==hash)reasons.push(`Formal input changed: ${id}`);
    const receipt=implementationTestReceiptSchema.safeParse(ext?.implementation_test);
    if(ext?.implementation_test&&!receipt.success)reasons.push('Implementation test receipt is invalid or requires a newer adapter');
    const implementation=receipt.success?receipt.data:undefined;
    if(implementation){const profile=this.testPolicy?.profiles.find(profile=>profile.id===implementation.profile_id);if(!profile||canonicalHash(profile)!==implementation.profile_hash)reasons.push('Implementation test profile changed or is unavailable; replay needs the reviewed host policy');}
    return reasons;
  }
  evidenceStatus(proof:CltObject){
    const trusted=this.verifiedRecords.get(proof.id)===canonicalHash(Object.fromEntries(Object.entries(proof).filter(([key])=>key!=='effective_status'&&key!=='record_hash'))), reasons=this.staleReasons(proof);
    const implementation=proof.method==='test'&&implementationTestReceiptSchema.safeParse(proof.extensions?.implementation_test).success;
    return {evidence:reasons.length?'stale':trusted?(implementation&&proof.result==='passed'?'tested':String(proof.result)):'unverified',implementation_conformance:trusted&&!reasons.length&&implementation&&proof.result==='passed'?'supported_by_tests':'unknown',stale_reasons:reasons,authority:trusted?'engine_recorded_check':'unvalidated_declared_record'};
  }
  implementationProfiles(){return (this.testPolicy?.profiles??[]).map(profile=>({id:profile.id,name:profile.name,hash:canonicalHash(profile),subject_ids:profile.subject_ids,source_paths:profile.source_paths,required:profile.required}));}
  implementationCheck(input:{project:ReturnType<Engine['projectIdentity']>;profile_id:string;expected_profile_hash:string;evolution_id?:string}) {return this.serialized(async()=>{
    if(canonicalHash(input.project)!==canonicalHash(this.projectIdentity()))throw new Error('PROJECT_MISMATCH: reconnect to the correct project/worktree before running tests');
    const profile=this.testPolicy?.profiles.find(profile=>profile.id===input.profile_id);
    if(!profile)throw new Error('TEST_ADAPTER_REQUIRED: no such host-authorized implementation test profile; repository configuration cannot enable commands');
    if(canonicalHash(profile)!==input.expected_profile_hash)throw new Error('CONFLICT: implementation test profile changed; review it again');
    await this.scanInternal(false);
    if(!this.analysisState.complete)throw new Error('RECONCILIATION_REQUIRED: tests need a complete input snapshot');
    if(input.evolution_id)await this.requireEvolution(input.evolution_id);
    const requirements:CltObject[]=[];
    for(const ref of profile.requirement_refs){const current=this.objects.find(object=>object.id===ref.id);if(!current||current.revision!==ref.revision||canonicalHash(current)!==ref.hash||current.status?.adoption!=='confirmed'||profile.subject_ids.includes(ref.id))throw new Error('REQUIREMENT_REVIEW_REQUIRED: independent requirement '+ref.id+' is changed, missing or not confirmed');requirements.push(current);}
    const subjects=profile.subject_ids.map(id=>{const object=this.objects.find(object=>object.id===id);if(!object||object.kind!=='law')throw new Error('NOT_FOUND: test subject '+id);return object;});
    const sourceInputs=Object.fromEntries(profile.source_paths.map(path=>{const file=this.files.find(file=>file.path===path);if(!file?.hash)throw new Error('REPLAY_INPUT_REQUIRED: declared test input is unavailable: '+path);return[path,file.hash];}));
    const objectInputs=Object.fromEntries([...subjects,...requirements].map(object=>[object.id,canonicalHash(object)]));
    this.event('verification.started',{profile_id:profile.id,method:'test'},engineActor,input.evolution_id??null);
    const execution=await executeTestProfile(this.root,profile);
    await this.scanInternal(false);
    const changed=Object.entries(sourceInputs).some(([path,hash])=>this.files.find(file=>file.path===path)?.hash!==hash)||Object.entries(objectInputs).some(([id,hash])=>canonicalHash(this.objects.find(object=>object.id===id)??null)!==hash);
    if(changed){execution.outcome='input_changed';execution.limitations.push('Declared source or canonical inputs changed during execution. Review and rerun.');}
    const artifact=await this.store.putArtifact(JSON.stringify({...execution,project:this.projectIdentity(),source_inputs:sourceInputs,object_inputs:objectInputs,requirement_refs:profile.requirement_refs}));
    const proof=createObject('proof',`PRO-${randomUUID()}`,`Implementation check: ${profile.name}`,{
      claim:'Outcome of declared implementation tests against the pinned independent requirement. No universal equivalence claim.',
      subject_refs:subjects.map(object=>({id:object.id,revision:object.revision,hash:canonicalHash(object)})),
      assumptions:profile.requirement_refs,method:'test',backend:'clt-host-test-adapter',backend_version:'1',input_hashes:objectInputs,
      artifact_hashes:[artifact.hash],result:execution.outcome,checked_at:new Date().toISOString(),limitations:execution.limitations,
      implementation_scope:profile.source_paths,replay_instructions:'Restore the exact recorded source/model/requirement hashes, executable and reviewed host profile; run implementation-check with the recorded profile ID/hash. Dependencies outside declared scope are not captured.',
      extensions:{source_inputs:sourceInputs,object_inputs:objectInputs,implementation_test:implementationTestReceiptSchema.parse({adapter_version:1,profile_id:profile.id,profile_hash:canonicalHash(profile),outcome:execution.outcome,exit_code:execution.exit_code,signal:execution.signal,duration_ms:execution.duration_ms,artifact_hash:artifact.hash})},
    },engineActor);
    // Retain the original pins when a manual edit changed inputs during execution.
    proof.subject_refs=subjects.map(object=>({id:object.id,revision:object.revision,hash:canonicalHash(object)}));
    const dna=await this.store.readDna();
    const mutations:{object:CltObject;expected:{expectedRevision:number;expectedHash?:string}}[]=[{object:proof,expected:{expectedRevision:0}}];
    if(input.evolution_id){const evolution=await this.requireEvolution(input.evolution_id);mutations.push({object:{...evolution,revision:evolution.revision+1,evidence:[...(evolution.evidence as Ref[]),{id:proof.id,revision:proof.revision,hash:canonicalHash(proof)}]},expected:{expectedRevision:evolution.revision,expectedHash:canonicalHash(evolution)}});}
    await this.store.applyBatch(mutations,{dna:{...dna,revision:dna.revision+1,proof_refs:[...dna.proof_refs,{id:proof.id,revision:proof.revision,hash:canonicalHash(proof)}]},expected:{expectedRevision:dna.revision,expectedHash:canonicalHash(dna)}});
    this.event('verification.completed',{evidence_id:proof.id,evidence_hash:canonicalHash(proof),profile_id:profile.id,result:execution.outcome,method:'test'},engineActor,input.evolution_id??null);
    await this.scanInternal(false);return {...proof,effective_status:this.evidenceStatus(proof)} as CltObject & {effective_status:ReturnType<Engine['evidenceStatus']>};
  });}

  diagnosticSummary(){return {format:'clt-diagnostics-v1',runtime:{node:process.version,platform:process.platform,arch:process.arch},project_fingerprint:canonicalHash(this.projectIdentity()),dna_hash:canonicalHash(this.dna),analysis:{complete:this.analysisState.complete,generation:this.analysisState.generation,last_success_at:this.analysisState.last_success_at},counts:{records:this.objects.length,files:this.files.length,diagnostics:this.diagnostics.length,stale_evidence:this.objects.filter(object=>object.kind==='proof'&&this.staleReasons(object).length>0).length,implementation_profiles:this.implementationProfiles().length},file_statuses:Object.fromEntries(['parsed','unsupported','syntax_error','too_large'].map(status=>[status,this.files.filter(file=>file.parse_status===status).length])),last_seq:this.journal.lastSeq,redaction:'Names, paths, source contents, record contents, event payloads, command arguments, environment values and session credentials are excluded. No upload or telemetry occurs.'};}
  snapshot() {return {schema_version:'0.1',project:{...this.projectIdentity(),name:this.dna.identity.name},analysis:this.analysisState,implementation_profiles:this.implementationProfiles(),index:this.index.metadata(),dna:this.dna,dna_hash:canonicalHash(this.dna),objects:this.objects.map(o=>({...o,record_hash:canonicalHash(o),effective_status:o.kind==='proof'?this.evidenceStatus(o):o.status})),files:this.files,graph:this.graph,git:this.git,diagnostics:this.diagnostics,last_seq:this.journal.lastSeq,capabilities:this.capabilities()};}
  context(query:string,maxTokens=3000,options:ContextOptions={}) { return buildContext(this,query,maxTokens,options); }
  analyzeImpact(ids:string[]=[],paths:string[]=[],maxDepth=12){return impact(this.graph,[...ids,...paths.map(p=>`file:${p}`)],maxDepth);}
  upsert(object:CltObject,expectedRevision:number,evolutionId?:string,actor:Actor={type:'agent',id:'declared-local-agent'},expectedHash?:string) {return this.serialized(async()=>{
    if(!this.analysisState.complete)throw new Error('RECONCILIATION_REQUIRED: complete a successful scan before changing records');
    await this.scanInternal(false);
    if(!this.analysisState.complete)throw new Error('RECONCILIATION_REQUIRED: complete a successful scan before changing records');
    if(object.kind==='evolution')throw new Error('USE_EVOLUTION_API: evolution lifecycle is managed by the engine');
    if(object.kind==='proof')throw new Error('USE_VERIFICATION_API: externally declared proof claims require a validation adapter');
    if(object.kind==='law'){
      const check=validate(object.expression as Expression,object.variables as Record<string,VariableSpec>);
      if(!check.valid&&check.errors.some(e=>e.code!=='UNSUPPORTED'))throw new Error(`INVALID_EXPRESSION: ${check.errors.map(e=>e.message).join('; ')}`);
    }
    if(evolutionId)await this.requireEvolution(evolutionId);
    const before=await this.store.getObject(object.id);
    if(expectedHash&&(!before||canonicalHash(before)!==expectedHash))throw new Error('CONFLICT: canonical content changed; reload the record before writing');
    if(object.kind==='law'&&object.status?.adoption&&object.status.adoption!==object.intended_status)throw new Error('INVALID_ADOPTION: law adoption and intended status must agree');
    if(before?.kind==='law'&&before.intended_status==='rejected'&&object.intended_status==='confirmed')throw new Error('REVIEW_REQUIRED: re-propose a rejected rule before confirming it in a separate review');
    if(before?.kind==='law'&&before.intended_status!=='confirmed'&&object.intended_status==='confirmed'){
      for(const binding of this.objects.filter(candidate=>candidate.kind==='binding'&&(candidate.subject_ref as Ref)?.id===object.id)){const path=String(binding.relative_path);const current=await readFile(await this.sourcePath(path)).then(bytes=>'sha256:'+createHash('sha256').update(bytes).digest('hex'));if(current!==binding.source_hash)throw new Error('CONFLICT: inspected source changed: '+path+'; refresh the source binding and review again');}
    }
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
  captureRule(value: RuleCaptureInput) {return this.serialized(async()=>{
    const input=ruleCaptureSchema.parse(value);
    // Check identity before reading any further project data or performing a scan.
    if(canonicalHash(input.project)!==canonicalHash(this.projectIdentity()))throw new Error('PROJECT_MISMATCH: reconnect to the selected project and worktree before saving');
    await this.scanInternal(false);
    if(!this.analysisState.complete)throw new Error('RECONCILIATION_REQUIRED: complete a successful scan before saving a rule');
    const dna=await this.store.readDna();
    if(input.expected_dna_hash!==canonicalHash(dna))throw new Error('CONFLICT: project knowledge changed; refresh and review again');
    const source=input.source?this.files.find(file=>file.path===input.source!.path):undefined;
    if(input.source&&(!source||source.hash!==input.source.hash))throw new Error('CONFLICT: inspected source changed; refresh the source hash and review again');
    if(input.model){const checked=validate(input.model.expression,input.model.variables);if(!checked.valid)throw new Error('INVALID_MODEL: '+checked.errors.map(error=>error.message).join('; '));}
    const duplicates=this.objects.filter(object=>(object.kind==='law'||object.kind==='problem')&&(object.name.toLocaleLowerCase()===input.name.toLocaleLowerCase()||object.kind==='law'&&input.model&&canonicalHash({expression:object.expression,variables:object.variables,scope:object.scope})===canonicalHash({expression:input.model.expression,variables:input.model.variables,scope:input.source?[input.source.path]:[]})));
    if(duplicates.length)throw new Error('DUPLICATE_KNOWLEDGE: inspect existing records before creating another: '+duplicates.map(object=>object.id).join(', '));
    const records=capturedRecords(input,source);
    let nextDna={...dna,revision:dna.revision+1};
    for(const record of records){const section=sections[record.kind];if(section)nextDna={...nextDna,[section]:[...(nextDna[section] as Ref[]),{id:record.id,revision:record.revision,hash:canonicalHash(record)}]};}
    const history=await this.store.historicalObjects();
    const issues=(await this.referenceIssues([...new Map([...history,...this.objects,...records].map(object=>[`${object.id}@${object.revision}`,object])).values()],nextDna)).issues;
    if(issues.length)throw new Error('INVALID_REFERENCES: '+issues.map(issue=>issue.message).join('; '));
    await this.store.applyBatch(records.map(object=>({object,expected:{expectedRevision:0}})),{dna:nextDna,expected:{expectedRevision:dna.revision,expectedHash:canonicalHash(dna)}});
    this.event('rule.captured',{object_ids:records.map(object=>object.id),origin:input.origin,adoption:input.adoption,implementation_conformance:'unknown'});
    await this.scanInternal(false);
    return {records,project:this.projectIdentity(),dna_hash:canonicalHash(this.dna)};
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
    if(!this.analysisState.complete)throw new Error('RECONCILIATION_REQUIRED: complete a successful scan before starting an evolution');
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
    if(!this.analysisState.complete)block('RECONCILIATION_REQUIRED','Analysis is incomplete; rescan before finalizing.');
    let checks:CltObject[]=[];
    for(const reference of e.evidence as Ref[]){const proof=this.objects.find(object=>object.id===reference.id&&object.revision===reference.revision&&object.kind==='proof');if(!proof){block('VERIFICATION_REQUIRED',`missing evidence ${reference.id}@${reference.revision}`);continue;}checks.push(proof);}
    const latest=new Map<string,CltObject>();
    for(const proof of checks){const test=proof.extensions?.implementation_test as {profile_id?:string}|undefined;const key=test?'test:'+test.profile_id:canonicalHash({method:proof.method,subjects:(proof.subject_refs as Ref[]).map(ref=>ref.id).sort(),inputs:proof.extensions?.inputs??null});latest.set(key,proof);}
    if(latest.size<checks.length)result.warnings.push(`${checks.length-latest.size} earlier checks are retained in history; readiness uses the latest check for each subject/input or implementation profile.`);
    checks=[...latest.values()];
    if(checks.some(proof=>this.staleReasons(proof).length||['failed','invalid','counterexample','inconsistent_assumptions','timeout','output_limit','missing_runner','launch_failed','input_changed'].includes(String(proof.result))))block('VERIFICATION_REQUIRED','evidence is failed or stale');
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
    for(const profile of this.testPolicy?.profiles.filter(profile=>profile.required)??[]){
      const relevant=(e.semantic_changes as {object_ref:Ref}[]).some(change=>profile.subject_ids.includes(change.object_ref.id))||result.source_changes.some(change=>profile.source_paths.includes(change.path));
      if(relevant&&!checks.some(proof=>proof.method==='test'&&proof.result==='passed'&&(proof.extensions?.implementation_test as {profile_id?:string}|undefined)?.profile_id===profile.id&&!this.staleReasons(proof).length))block('IMPLEMENTATION_TEST_REQUIRED','Current passing implementation evidence required: '+profile.name);
    }
    result.unresolved=[...new Set([...(e.unresolved as string[]??[]),...checks.filter(proof=>['unknown','unsupported','timeout'].includes(String(proof.result))).map(proof=>`Unresolved check ${proof.id}: ${proof.result}`)])];
    if(result.source_changes.length&&!checks.length)result.unresolved.push('Source changed without implementation verification.');
    if(result.unresolved.length)result.warnings.push('Finalizing records completion; unresolved checks remain recorded and do not become proven.');
    if(validation.resolutions.length)result.warnings.push('An older finalized evolution has an unpinned problem reference resolved from its checksum-verified source snapshot. Its saved history is unchanged.');
    result.can_finalize=result.blockers.length===0;return result;
  }
  verify(ids:string[],inputs?:Record<string,string|number|boolean>,evolutionId?:string,expectedSubjects?:{id:string;revision?:number;hash?:string}[]) {return this.serialized(async()=>{
    await this.scanInternal(false);
    if(!this.analysisState.complete)throw new Error('RECONCILIATION_REQUIRED: verification needs a complete input snapshot');
    if(evolutionId)await this.requireEvolution(evolutionId);
    for(const id of ids)if(!this.objects.some(object=>object.id===id&&object.kind==='law'))throw new Error('NOT_FOUND: law '+id);
    for(const ref of expectedSubjects??[]){const current=this.objects.find(object=>object.id===ref.id&&object.kind==='law');if(!current||ref.revision!==undefined&&ref.revision!==current.revision||ref.hash!==undefined&&ref.hash!==canonicalHash(current))throw new Error('CONFLICT: reviewed law changed; reload before checking');}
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

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalHash, createObject, validateObject, type CltObject, type Dna, type Expression, type Ref } from '@clt/spec';
import { ProjectStore } from '../packages/core/src/storage.js';
import { createSeedKnowledge, importKnowledgePackage, intervalTheorem, intervalVariables, positiveIntervals, previewExport, validateKnowledgePackage, type KnowledgePackage } from '../packages/knowledge/src/index.js';

const workspace = resolve(dirname(fileURLToPath(import.meta.url)),'..');
const actor = {type:'agent' as const,id:'clt-example-author'};
const ref = (object:CltObject):Ref => ({id:object.id,revision:object.revision,hash:canonicalHash(object)});
const variable = (name:string):Expression => ({op:'var',name});
const literal = (value:number|string,type:'Int'|'Rational'='Int',unit?:string):Expression => ({op:'literal',type,value,...(unit?{unit}:{})});
const expression = (op:Expression['op'],...args:Expression[]):Expression => ({op,args});

export async function loadBundledLibrary():Promise<KnowledgePackage> {
  const path = resolve(workspace,'knowledge-library/foundations-0.2.0.clt.json');
  const existing = await readFile(path,'utf8').catch((error:NodeJS.ErrnoException)=>{if(error.code==='ENOENT')return null;throw error;});
  if (existing) return validateKnowledgePackage(JSON.parse(existing));
  // Preserve the previous release byte-for-byte. The owner's license grant is a new package version.
  const previous = await readFile(resolve(workspace,'knowledge-library/foundations-0.1.0.clt.json'),'utf8').then(text=>validateKnowledgePackage(JSON.parse(text))).catch((error:NodeJS.ErrnoException)=>{if(error.code==='ENOENT')return null;throw error;});
  const entries = previous ? previous.entries.map(entry=>validateObject({...entry,license:'Apache-2.0',version:'0.2.0'})) : createSeedKnowledge();
  const preview = previewExport(entries,{namespace:'clt.local',package_id:'foundations',version:'0.2.0',license:'Apache-2.0',authors:['CLT contributors'],include_local:true,created_at:previous?.manifest.created_at});
  await mkdir(dirname(path),{recursive:true});
  await writeFile(path,JSON.stringify(preview.package,null,2)+'\n',{flag:'wx'});
  return preview.package;
}

/** Explicit first-party license migration; local overrides and every historical revision are preserved. */
export async function migrateAuthoredKnowledgeLicense(root:string,previous:KnowledgePackage,next:KnowledgePackage):Promise<{updated:string[];alreadyCurrent:string[]}> {
  if(previous.manifest.package_id!=='foundations'||next.manifest.package_id!=='foundations'||next.manifest.license!=='Apache-2.0')throw new Error('LICENSE_MIGRATION_SCOPE: expected the CLT foundations grant');
  validateKnowledgePackage(previous);validateKnowledgePackage(next);
  const store=new ProjectStore(root);await store.recoverTransactions();
  const objects=await store.listObjects(),updates:CltObject[]=[],alreadyCurrent:string[]=[];
  for(const entry of next.entries){
    const current=objects.find(object=>object.id===entry.id);if(!current)continue;
    if(canonicalHash({...entry,revision:current.revision})===canonicalHash(current)){alreadyCurrent.push(current.id);continue;}
    const old=previous.entries.find(object=>object.id===entry.id);
    if(!old||canonicalHash(current)!==canonicalHash(old))throw new Error(`LICENSE_MIGRATION_CONFLICT: ${entry.id} is a local override; no records were changed`);
    updates.push(validateObject({...entry,revision:current.revision+1}));
  }
  if(!updates.length)return {updated:[],alreadyCurrent};
  const dna=await store.readDna(),replacements=new Map(updates.map(object=>[object.id,ref(object)]));
  const nextDna={...dna,revision:dna.revision+1,knowledge_refs:dna.knowledge_refs.map(reference=>replacements.get(reference.id)??reference)};
  const receipt={schema_version:'0.1',type:'knowledge.license_migration',authority:'Owner explicitly selected Apache-2.0 for CLT-authored work',from_package:{version:previous.manifest.version,hash:canonicalHash(previous.manifest)},to_package:{version:next.manifest.version,hash:canonicalHash(next.manifest)},changes:updates.map(object=>({id:object.id,before_revision:object.revision-1,after_revision:object.revision,after_hash:canonicalHash(object)}))};
  await store.putArtifact(JSON.stringify({...receipt,state:'prepared'}));
  await store.applyBatch(updates.map(object=>({object,expected:{expectedRevision:object.revision-1,expectedHash:canonicalHash(objects.find(old=>old.id===object.id)!)} })),{dna:nextDna,expected:{expectedRevision:dna.revision,expectedHash:canonicalHash(dna)}});
  await store.putArtifact(JSON.stringify({...receipt,state:'completed'}));
  return {updated:updates.map(object=>object.id),alreadyCurrent};
}

/** Fixture creation is additive: existing source and canonical records are preserved. */
export async function seedExample(root:string,domain:'rental'|'hospital',pkg:KnowledgePackage):Promise<void> {
  const store = new ProjectStore(root);
  await store.initialize({name:domain==='rental'?'Atlas Rentals':'Hospital Scheduling',purpose:domain==='rental'?'Inspect rental pricing and reusable interval constraints.':'Reuse interval constraints for operating-room scheduling.',scope:[domain],boundaries:['Local hypothetical example; no production actions or personal data.']});
  const currentKnowledge=new Map((await store.listObjects()).filter(object=>object.kind==='knowledge').map(object=>[object.id,object]));
  const exactContentAlreadyPresent=pkg.entries.every(entry=>{const current=currentKnowledge.get(entry.id);return current&&canonicalHash({...entry,revision:current.revision})===canonicalHash(current);});
  if(!exactContentAlreadyPresent)await importKnowledgePackage(store,pkg,{expected_manifest_hash:canonicalHash(pkg.manifest),acknowledge_local:true,actor_id:actor.id});
  const objects = new Map((await store.listObjects()).map(object=>[object.id,object]));
  const add = async (kind:CltObject['kind'],id:string,name:string,fields:Record<string,unknown>):Promise<CltObject> => {
    const existing = objects.get(id); if(existing)return existing;
    const object = createObject(kind,id,name,fields,actor);
    await store.upsertObject(object,{expectedRevision:0});objects.set(id,object);return object;
  };
  const intervalKnowledge = objects.get('KNW-interval-overlap')!;
  const intervalAxiom = await add('axiom','AXM-positive-intervals','Positive half-open intervals',{
    statement:'Allocation endpoints use integer seconds and positive half-open intervals [start,end).',
    formal_expression:positiveIntervals,scope:['allocation'],assumption_kind:'mathematical',
    validity_conditions:['Both allocations use the same explicit instant convention.'],adoption_status:'proposed',
  });
  await add('law','LAW-interval-separation','Half-open interval separation',{
    law_type:'definition',scope:['allocation'],variables:intervalVariables,expression:intervalTheorem,
    assumption_refs:[ref(intervalAxiom)],dependencies:[ref(intervalKnowledge)],intended_status:'proposed',
    enforcement_mode:'check',description:'A shared mathematical equivalence. This is not an implementation-concurrency guarantee.',
  });
  const entity = await add('entity',domain==='rental'?'ENT-rental':'ENT-operating-room',domain==='rental'?'Rental':'Operating room',{
    type_name:domain==='rental'?'Rental':'OperatingRoom',attributes:[{name:'resource_id',type:'String'},{name:'start',type:'Int',unit:'second'},{name:'end',type:'Int',unit:'second'}],identity_keys:['resource_id'],
    description:'Resource identity is separate from the interval model; real acceptance must check and reserve atomically.',
  });
  if(domain==='rental') {
    const variables = {d:{type:'Int',unit:'day',minimum:1},r:{type:'Int',unit:'MAD_minor/day',minimum:0}};
    const base = expression('mul',variable('d'),variable('r'));
    const discounted = expression('if',expression('gt',variable('d'),literal(7,'Int','day')),expression('mul',literal('9/10','Rational'),base),base);
    const axiom = await add('axiom','AXM-pricing-domain','Positive days and nonnegative daily rate',{
      statement:'Rental length is at least one whole day; daily rate is nonnegative in minor currency units.',
      formal_expression:expression('and',expression('ge',variable('d'),literal(1,'Int','day')),expression('ge',variable('r'),literal(0,'Int','MAD_minor/day'))),scope:['pricing'],assumption_kind:'business',adoption_status:'proposed',
    });
    const current = await add('law','LAW-base-price','Base rental price',{
      law_type:'equation',scope:['pricing'],variables,expression:base,result_type:{type:'Int',unit:'MAD_minor'},assumption_refs:[ref(axiom)],dependencies:[ref(entity)],intended_status:'proposed',enforcement_mode:'documented',description:'Observed formula d × r. Model/source correspondence has not been independently verified.',
    });
    const proposed = await add('law','LAW-long-rental-discount','Proposed long-rental discount',{
      law_type:'equation',scope:['pricing'],variables,expression:discounted,result_type:{type:'Rational',unit:'MAD_minor'},assumption_refs:[ref(axiom)],dependencies:[ref(current),ref(objects.get('KNW-piecewise-price')!)],intended_status:'proposed',enforcement_mode:'advisory',description:'Proposed 10% discount after seven days. Fractional minor-unit rounding and policy interactions remain unresolved; source currently implements base price.',
    });
    const sourcePath = resolve(root,'src/pricing.ts');
    const bytes = await readFile(sourcePath).catch(async(error:NodeJS.ErrnoException)=>{
      if(error.code!=='ENOENT')throw error;
      const template = await readFile(resolve(workspace,'examples/rental/src/pricing.ts'));
      await mkdir(dirname(sourcePath),{recursive:true});await writeFile(sourcePath,template,{flag:'wx'});return template;
    });
    await add('binding','BND-base-price-source','Base pricing implementation',{
      subject_ref:ref(current),language:'typescript',relative_path:'src/pricing.ts',qualified_symbol:'priceMinor',signature:'priceMinor(days: number, dailyRateMinor: bigint): bigint',stable_symbol_id:'src/pricing.ts:priceMinor',source_span_hint:{start_line:2,end_line:6},source_hash:'sha256:'+createHash('sha256').update(bytes).digest('hex'),binding_kind:'implements',confidence:0.8,resolution_status:'resolved',dependencies:[ref(current)],description:'Declared source binding. The kernel proof does not establish source conformance.',
    });
    await add('state','STA-price-inputs','Pricing input model',{
      variables:[{id:'d',...variables.d},{id:'r',...variables.r}],initial_constraints:[expression('ge',variable('d'),literal(1,'Int','day')),expression('ge',variable('r'),literal(0,'Int','MAD_minor/day'))],time_model:'Discrete whole rental days; no runtime customer values are stored.',dependencies:[ref(axiom)],
    });
    await add('transformation','TRN-calculate-base-price','Calculate base price',{
      inputs:variables,outputs:{price:{type:'Int',unit:'MAD_minor'}},preconditions:[expression('ge',variable('d'),literal(1,'Int','day'))],relation:expression('eq',variable('price'),base),postconditions:[expression('ge',variable('price'),literal(0,'Int','MAD_minor'))],read_set:['d','r'],write_set:['price'],effects:[],atomicity_requirements:['Pure calculation; no persistence or payment effects.'],dependencies:[ref(current)],
    });
    await add('objective','OBJ-discount-ceiling','Keep the proposal below base price',{
      direction:'satisfy',expression:expression('le',discounted,base),priority:0,tradeoff_policy:'A proposed objective cannot override mandatory rules.',owner:'example-maintainer',dependencies:[ref(proposed)],description:'A model objective under the pricing domain; not a computed optimum.',
    });
    const problem = await add('problem','PRB-rental-discount','Review the seven-day discount',{
      original_request:'Apply a 10% discount when a rental exceeds seven whole days.',goal:'Specify and verify the discount before changing the pricing implementation.',scope:['pricing'],known_entities:[ref(entity)],inputs:variables,outputs:{price:{type:'Rational',unit:'MAD_minor'}},assumptions:['The current formula is d × r.'],unknowns:['Rounding fractional minor units','Tax and discount stacking order','Refund and commission interaction'],relevant_knowledge_refs:[ref(objects.get('KNW-piecewise-price')!)],proposed_law_refs:[ref(proposed)],acceptance_criteria:['Seven days retains base price.','Eight days evaluates to exactly 9/10 of base before rounding.','Record implementation tests and policy decisions separately from mathematical evidence.'],owner:'example-maintainer',
    });
    await add('decision','DEC-rounding-pending','Keep discount implementation pending',{
      question:'Can the proposed discount be treated as implemented?',selected_option:'Keep source at the base formula until rounding and policy interactions are specified.',considered_options:[],applied_laws:[ref(current),ref(proposed)],explicit_deductions:['The exact rational 9/10 can produce fractional minor units; a currency rounding policy is required before a bigint implementation can match it.'],assumptions:['Minor currency units are integral.'],uncertainties:['Rounding and policy interactions remain open.'],authority:'example author; no production authority',dependencies:[ref(problem)],
    });
  }
  const dna = await store.readDna();
  const sections:Partial<Record<CltObject['kind'],keyof Dna>> = {entity:'ontology_refs',axiom:'axiom_refs',law:'law_refs',state:'state_refs',transformation:'transformation_refs',objective:'objective_refs',knowledge:'knowledge_refs',binding:'binding_refs'};
  const next = structuredClone(dna);
  let changed = false;
  for(const object of objects.values()) {
    const section = sections[object.kind];if(!section)continue;
    const list = next[section] as Ref[];
    if(!list.some(reference=>reference.id===object.id)){list.push(ref(object));changed=true;}
  }
  if(changed)await store.writeDna({...next,revision:dna.revision+1},{expectedRevision:dna.revision});
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const library = await loadBundledLibrary();
  if(process.argv.includes('--migrate-authored-license')){
    const previous=validateKnowledgePackage(JSON.parse(await readFile(resolve(workspace,'knowledge-library/foundations-0.1.0.clt.json'),'utf8')));
    for(const domain of ['rental','hospital'] as const)await migrateAuthoredKnowledgeLicense(resolve(workspace,'examples',domain),previous,library);
  }
  await seedExample(resolve(workspace,'examples/rental'),'rental',library);
  await seedExample(resolve(workspace,'examples/hospital'),'hospital',library);
  process.stdout.write('Prepared local rental and hospital examples. No evidence was fabricated and no source was overwritten.\n');
}

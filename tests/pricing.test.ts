import { afterEach, expect, it } from 'vitest';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { canonicalHash, createObject, type Expression } from '@clt/spec';
import { Engine, ProjectStore, createServer } from '@clt/core';
import { shutdownKernel } from '@clt/verification';

let root:string|undefined;let engine:Engine|undefined;
afterEach(async()=>{await engine?.close();await shutdownKernel();if(root)await rm(root,{recursive:true,force:true});});
const varExpr=(name:string):Expression=>({op:'var',name});
const source=(discount:boolean)=>`export function priceExact(days, rate) {
  if(!Number.isSafeInteger(days)||days<1||rate<0n)throw new RangeError('Invalid pricing input');
  let n=BigInt(days)*rate,d=1n;
  ${discount?'if(days>7){n*=9n;d=10n;}':''}
  let a=n,b=d;while(b){const r=a%b;a=b;b=r;}n/=a;d/=a;
  return d===1n?String(n):n+'/'+d;
}\n`;

it('runs a real pricing evolution, preserves exact boundary evaluations and frozen source diffs, then flags a manual regression',async()=>{
  root=await mkdtemp(join(tmpdir(),'clt-pricing-'));await writeFile(join(root,'pricing.js'),source(false));await new ProjectStore(root).initialize({name:'Pricing integration'});
  engine=await Engine.open(root,{watch:false});
  const base:Expression={op:'mul',args:[varExpr('d'),varExpr('r')]};
  const price=createObject('law','LAW-pricing','Exact unrounded quote model',{law_type:'model',variables:{d:{type:'Int',minimum:1},r:{type:'Rational',minimum:0}},expression:base,enforcement_mode:'check'});
  await engine.upsert(price,0);
  await engine.upsert(createObject('binding','BND-pricing','Exact quote implementation',{subject_ref:{id:price.id,revision:1,hash:canonicalHash(price)},relative_path:'pricing.js',qualified_symbol:'priceExact',binding_kind:'implements',source_hash:engine.files.find(f=>f.path==='pricing.js')!.hash}),0);
  const problem=await engine.formalize('Apply 10% to exact unrounded quotes for durations strictly greater than seven days.');
  const evolution=await engine.beginEvolution('Apply the long-duration quote transformation',canonicalHash(engine.dna),undefined,{id:problem.id,revision:problem.revision,hash:canonicalHash(problem)});
  expect(engine.context('pricing quote').records.length).toBeGreaterThan(0);
  await writeFile(join(root,'pricing.js'),source(true));await engine.scan();
  const discounted:Expression={op:'if',args:[{op:'gt',args:[varExpr('d'),{op:'literal',type:'Int',value:7}]},{op:'mul',args:[{op:'literal',type:'Rational',value:'9/10'},base]},base]};
  await engine.upsert({...price,revision:2,expression:discounted,effective_revision:2},1,evolution.id,undefined,canonicalHash(price));
  const evidence=[];
  for(const [d,r,expected]of [[7,100,'700'],[8,100,'720'],[8,7,'252/5']] as const){const check=(await engine.verify([price.id],{d,r},evolution.id))[0]!;expect((check.extensions?.result as {value:string}).value).toBe(expected);evidence.push(check);}
  const actual=await import('data:text/javascript;base64,'+Buffer.from(await readFile(join(root,'pricing.js'),'utf8')).toString('base64'));
  expect(actual.priceExact(7,100n)).toBe('700');expect(actual.priceExact(8,100n)).toBe('720');expect(actual.priceExact(8,7n)).toBe('252/5');
  const decision=createObject('decision','DEC-quote-scope','Keep monetary settlement out of scope',{question:'How should fractional minor units be handled?',selected_option:'Preserve an exact unrounded quote; defer settlement rounding.',explicit_deductions:['At d=7 the original base expression applies; at d=8 the factor is 9/10.'],uncertainties:['Settlement rounding, taxes, stacked discounts and implementation equivalence remain unverified.'],authority:'integration-test-fixture'});
  await engine.upsert(decision,0,evolution.id);
  const current=await engine.store.getObject(evolution.id);const finalized=await engine.finalizeEvolution(evolution.id,current!.revision,['Exact quote model only; no settlement execution or formal source equivalence.']);
  expect(finalized.code_changes).toHaveLength(1);expect((finalized.decisions as unknown[]).length).toBe(1);
  const semantic=await engine.evolutionDiff(evolution.id);expect(semantic.semantic_changes.find(c=>c.object_ref.id===price.id)?.before?.expression).toEqual(base);
  await writeFile(join(root,'pricing.js'),source(true).replace('days>7','days>=7'));await engine.scan();
  expect(engine.evidenceStatus(evidence[0]!).evidence).toBe('stale');
  const server=await createServer(engine,{token:'test-token'});server.allowTestOrigin('http://localhost:80');
  try{const response=await server.app.inject({url:`/v1/code/diff?path=pricing.js&evolution_id=${evolution.id}`,headers:{authorization:'Bearer test-token'}});expect(response.statusCode).toBe(200);const diff=response.json();expect(diff.before).toBe(source(false));expect(diff.after).toBe(source(true));expect(diff.after).not.toContain('days>=7');}finally{await server.app.close();}
});

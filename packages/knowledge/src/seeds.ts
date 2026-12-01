import { createObject, type CltObject, type Expression, type VariableSpec } from '@clt/spec';

const v = (name:string):Expression => ({op:'var',name});
const n = (value:number|string,type:'Int'|'Rational'='Int',unit?:string):Expression => ({op:'literal',type,value,...(unit?{unit}:{})});
const op = (operation:Expression['op'],...args:Expression[]):Expression => ({op:operation,args});
const actor = {type:'agent' as const,id:'clt-library-author'};
export const intervalVariables: Record<string,VariableSpec> = Object.fromEntries(['s1','e1','s2','e2'].map(name=>[name,{type:'Int',unit:'second'}]));
export const positiveIntervals = op('and',op('lt',v('s1'),v('e1')),op('lt',v('s2'),v('e2')));
export const disjointIntervals = op('or',op('le',v('e1'),v('s2')),op('le',v('e2'),v('s1')));
export const intervalTheorem = op('eq',op('not',op('and',op('lt',v('s1'),v('e2')),op('lt',v('s2'),v('e1')))),disjointIntervals);

/** Candidate definitions are deliberately unverified until an actual check creates evidence. */
export function createSeedKnowledge():CltObject[] {
  const entry = (id:string,name:string,fields:Record<string,unknown>):CltObject => createObject('knowledge',id,name,{
    domain:['mathematics'],license:'Apache-2.0',version:'0.2.0',visibility:'local',
    source_provenance:[],proof_refs:[],evidence_refs:[],
    status:{origin:'agent_proposed',adoption:'proposed',evidence:'unverified',implementation_conformance:'unknown'},...fields,
  },actor);
  return [
    entry('KNW-boolean-restriction','Restrictive predicate composition',{
      definitions:['Adding a conjunct cannot expand the accepted set when the original predicate is unchanged.'],
      variables:{A:{type:'Bool'},C:{type:'Bool'}},expression:op('implies',op('and',v('A'),v('C')),v('A')),
      assumptions:['The original predicate A is unchanged.','Both predicates use the same inputs and classical Boolean semantics.'],
      applicability:['Permission guards','Eligibility rules','Safety interlocks'],
      limitations:['Does not establish correctness of A or C.','Does not establish fairness, fraud detection or physical safety.'],
      examples:[{A:true,C:false,restricted:false}],
    }),
    entry('KNW-interval-overlap','Half-open interval overlap',{
      definitions:['For [s1,e1) and [s2,e2), overlap is s1 < e2 AND s2 < e1. Nonoverlap is e1 <= s2 OR e2 <= s1.'],
      variables:intervalVariables,expression:intervalTheorem,assumptions:['Endpoints share an explicit time unit and instant convention.','Intervals are half-open and positive: s1 < e1, s2 < e2.'],
      applicability:['Vehicle reservations','Operating-room allocation','Factory scheduling'],
      limitations:['The formula does not guarantee atomic reservation under concurrent requests.','Different resources must be distinguished by the receiving model.'],
      examples:[{s1:0,e1:10,s2:10,e2:20,overlap:false},{s1:0,e1:10,s2:9,e2:20,overlap:true}],
    }),
    entry('KNW-conservation','Conservation accounting identity',{
      definitions:['Closing quantity equals opening quantity plus inflow minus outflow when no unmodeled sources or sinks exist.'],
      variables:Object.fromEntries(['opening','inflow','outflow','closing'].map(name=>[name,{type:'Rational',unit:'quantity'}])),
      expression:op('eq',v('closing'),op('sub',op('add',v('opening'),v('inflow')),v('outflow'))),
      assumptions:['All quantities have the same unit.','The accounting boundary and period are fixed.','Every source, sink and transformation loss is modeled.'],
      applicability:['Inventory','Material flow','Energy accounting'],limitations:['An accounting equation is not evidence that sensors or ledgers are accurate.'],examples:[{opening:10,inflow:5,outflow:3,closing:12}],
    }),
    entry('KNW-capacity-bound','Sequential capacity bound',{
      definitions:['A compatible lossless steady-state sequential flow cannot exceed its smallest stage capacity.'],
      variables:Object.fromEntries(['cut','assembly','quality','pack'].map(name=>[name,{type:'Int',unit:'item/day',minimum:0}])),
      expression:op('min',v('cut'),v('assembly'),v('quality'),v('pack')),
      assumptions:['Compatible flow units.','Steady state, no losses or downtime.','Adequate demand and buffers.'],
      applicability:['Simplified production bottlenecks'],limitations:['Does not predict transient flow, queues, yield or investment return.'],examples:[{cut:14000,assembly:10000,quality:12000,pack:13000,bound:10000}],
    }),
    entry('KNW-graph-path','Finite graph path definition',{
      definitions:['A path is a finite sequence of vertices whose adjacent pairs belong to the chosen edge relation.'],
      assumptions:['The graph and directed/undirected convention are explicit.','Edges have domain-specific meanings and provenance.'],
      applicability:['Dependency traversal','Infrastructure connectivity'],limitations:['No graph theorem or shortest-path certificate is bundled.','A dependency path alone does not establish physical causation.'],examples:[{vertices:['a','b','c'],edges:[['a','b'],['b','c']],path:['a','b','c']}],
    }),
    entry('KNW-piecewise-price','Piecewise proportional transformation',{
      definitions:['A predicate selects either a scaled base quantity or the unchanged base quantity.'],
      variables:{eligible:{type:'Bool'},base:{type:'Rational',unit:'money',minimum:0}},
      expression:op('if',v('eligible'),op('mul',n('9/10','Rational'),v('base')),v('base')),
      assumptions:['Base is nonnegative.','Scale is the exact rational 9/10.'],
      applicability:['Conditional discounts','Throttling and resource scaling'],limitations:['Money rounding, taxes, stacking and refund policies are absent.'],examples:[{eligible:true,base:100,result:90}],
    }),
    entry('KNW-resource-exclusivity','Exclusive resource allocation',{
      definitions:['Two active allocations for one exclusive resource must be disjoint. Reuse requires validating the receiving resource and transaction semantics.'],
      variables:intervalVariables,expression:disjointIntervals,
      assumptions:['The resource is the same and has capacity one.','Intervals are positive and half-open.','Check-and-reserve is atomic.'],
      applicability:['Car booking','Operating rooms','Machine time slots'],limitations:['This predicate is a requirement, not a proof that every allocation satisfies it.','Database exclusion/locking needs separate implementation evidence.'],examples:[{first:[0,10],second:[10,20],valid:true}],
    }),
    entry('KNW-queue-utilization','Idealized queue utilization',{
      definitions:['For an ideal M/M/1 queue, utilization rho is arrival rate divided by service rate; steady-state analysis requires rho < 1.'],
      variables:{arrival:{type:'Rational',unit:'hour^-1',minimum:0},service:{type:'Rational',unit:'hour^-1',minimum:0}},
      expression:op('div',v('arrival'),v('service')),
      assumptions:['Service rate is strictly positive.','Poisson arrivals, independent exponential service and one server.','Infinite buffer and stationary rates.','Steady-state formulas require arrival < service.'],
      applicability:['Exploring idealized queues'],limitations:['Symbolic division is unsupported by the initial SMT adapter.','Real queues may violate every modeling assumption.'],examples:[{arrival:3,service:4,utilization:'3/4'}],
    }),
  ];
}

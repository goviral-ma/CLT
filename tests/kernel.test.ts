import { afterAll, describe, expect, it } from 'vitest';
import type { Expression } from '@clt/spec';
import { checkSat, evaluate, executeApprovedPlan, optimize, prettyPrint, prove, Rational, shutdownKernel, simulate, validate, type Variables } from '@clt/verification';

const v = (name: string): Expression => ({ op: 'var', name });
const lit = (value: number | string, type: 'Int' | 'Rational' = 'Int', unit?: string): Expression => ({ op: 'literal', type, value, ...(unit ? {unit} : {}) });
const op = (operation: Expression['op'], ...args: Expression[]): Expression => ({ op: operation,args });
afterAll(() => shutdownKernel());

describe('exact rational evaluator', () => {
  const variables: Variables = { d: { type: 'Int', unit: 'day', minimum: 1 }, r: { type: 'Rational', unit: 'MAD/day', minimum: 0 } };
  const base = op('mul',v('d'),v('r'));
  const price = op('if',op('gt',v('d'),lit(7,'Int','day')),op('mul',lit('9/10','Rational'),base),base);
  it('evaluates the rental boundary with exact units and fractions', () => {
    expect(validate(price,variables)).toMatchObject({valid:true,type:{type:'Rational',unit:'MAD'}});
    expect(evaluate(price,{ d:7,r:'100' },variables)).toMatchObject({result:'evaluated',value:'700'});
    expect(evaluate(price,{ d:8,r:'100' },variables)).toMatchObject({result:'evaluated',value:'720'});
    expect(evaluate(price,{ d:8,r:'1/3' },variables)).toMatchObject({result:'evaluated',value:'12/5'});
  });
  it('rejects unsafe floats and computes exact decimal strings', () => {
    expect(evaluate(op('add',lit('0.1','Rational'),lit('0.2','Rational')),{})).toMatchObject({result:'evaluated',value:'3/10'});
    expect(evaluate(lit(0.1,'Rational'),{}).result).toBe('invalid');
    expect(() => Rational.parse(Number.MAX_SAFE_INTEGER+1)).toThrow(/safe integers/);
    expect(new Rational(-2n,-4n).toString()).toBe('1/2');
  });
  it('rejects missing, noninteger and out-of-domain inputs', () => {
    expect(evaluate(price,{d:8},variables)).toMatchObject({result:'invalid',errors:[{code:'MISSING_INPUT'}]});
    expect(evaluate(price,{d:0,r:5},variables)).toMatchObject({result:'invalid',errors:[{code:'DOMAIN_ERROR'}]});
    expect(evaluate(price,{d:'3/2',r:5},variables).result).toBe('invalid');
  });
  it('checks dimensions, Boolean condition and arity', () => {
    expect(validate(op('add',v('d'),v('r')),variables)).toMatchObject({valid:false,errors:[{code:'UNIT_MISMATCH'}]});
    expect(validate(op('gt',v('d'),lit(7)),variables).valid).toBe(false);
    expect(validate(op('if',lit(1),lit(2),lit(3))).valid).toBe(false);
    expect(validate(op('not',lit(1),lit(2))).valid).toBe(false);
  });
  it('checks division definedness and uses Rational semantics for Int division', () => {
    expect(evaluate(op('div',lit(1),lit(2)),{})).toMatchObject({result:'evaluated',value:'1/2',type:{type:'Rational'}});
    expect(evaluate(op('div',lit(1),lit(0)),{}).result).toBe('invalid');
    const symbolic = op('div',lit(1),v('x'));
    expect(validate(symbolic,{x:{type:'Int'}}).obligations).toHaveLength(1);
    expect(evaluate(symbolic,{x:0},{x:{type:'Int'}}).result).toBe('invalid');
  });
  it('uses lazy branches without evaluating an unreachable division by zero', () => {
    const expression = op('if',op('eq',v('x'),lit(0)),lit(0,'Rational'),op('div',lit(1),v('x')));
    expect(evaluate(expression,{x:0},{x:{type:'Int'}})).toMatchObject({result:'evaluated',value:'0'});
  });
  it('bounds depth, rejects cycles and never executes a call', () => {
    let deep = lit(1);
    for (let i=0;i<70;i++) deep = op('add',deep,lit(1));
    expect(validate(deep)).toMatchObject({valid:false,errors:[{code:'BUDGET'}]});
    const cyclic = op('add',lit(1),lit(2));
    cyclic.args![0] = cyclic;
    expect(validate(cyclic)).toMatchObject({valid:false,errors:[{code:'CYCLE'}]});
    expect(evaluate({op:'call',name:'process.exit',args:[]},{}).result).toBe('unsupported');
    expect(prettyPrint(price)).toContain('if (d > 7 day)');
    expect(prettyPrint(cyclic)).toContain('[invalid expression]');
  });
});

describe('real Z3 linear arithmetic adapter', () => {
  it('proves the half-open interval overlap/disjointness theorem', async () => {
    const variables: Variables = Object.fromEntries(['s1','s2','e1','e2'].map(name => [name,{type:'Int',unit:'second'}]));
    const overlap = op('and',op('lt',v('s1'),v('e2')),op('lt',v('s2'),v('e1')));
    const disjoint = op('or',op('le',v('e1'),v('s2')),op('le',v('e2'),v('s1')));
    const result = await prove([op('lt',v('s1'),v('e1')),op('lt',v('s2'),v('e2'))],op('eq',op('not',overlap),disjoint),variables);
    expect(result).toMatchObject({result:'proven_in_model',backend:'z3-wasm',method:'solver_result',assumptions_satisfiable:true});
    expect(result.backend_version).not.toBe('not_loaded');
    expect(result.smtlib).toContain('declare-fun');
    expect(result.input_hash).toMatch(/^sha256:[a-f0-9]{64}$/);
  });
  it('proves restrictive Boolean composition without expanding authorization', async () => {
    const result = await prove([],op('implies',op('and',v('A'),v('C')),v('A')),{A:{type:'Bool'},C:{type:'Bool'}});
    expect(result.result).toBe('proven_in_model');
  });
  it('proves discount bounds for a nonnegative base price under explicit assumptions', async () => {
    const variables: Variables = { d:{type:'Int',unit:'day',minimum:1},b:{type:'Rational',unit:'MAD',minimum:0} };
    const discounted = op('if',op('gt',v('d'),lit(7,'Int','day')),op('mul',lit('9/10','Rational'),v('b')),v('b'));
    const result = await prove([],op('and',op('ge',discounted,lit(0,'Rational','MAD')),op('le',discounted,v('b'))),variables);
    expect(result.result).toBe('proven_in_model');
  });
  it('never turns inconsistent assumptions into a vacuous proof', async () => {
    const result = await prove([op('gt',v('x'),lit(0)),op('lt',v('x'),lit(0))],op('eq',v('x'),lit(42)),{x:{type:'Int'}});
    expect(result).toMatchObject({result:'inconsistent_assumptions',assumptions_satisfiable:false});
  });
  it('returns actual counterexamples and satisfiable models', async () => {
    const counterexample = await prove([],op('ge',v('x'),lit(0)),{x:{type:'Int'}});
    expect(counterexample.result).toBe('counterexample');
    expect(counterexample.counterexample?.x).toContain('1');
    const satisfiable = await checkSat([op('eq',v('x'),lit(3))],{x:{type:'Int'}});
    expect(satisfiable).toMatchObject({result:'sat',model:{x:'3'}});
  });
  it('matches exact rational division instead of integer SMT division', async () => {
    const result = await prove([],op('eq',op('div',lit(1),lit(2)),lit('1/2','Rational')));
    expect(result.result).toBe('proven_in_model');
  });
  it('rejects unsupported mathematics and invalid budgets honestly', async () => {
    const nonlinear = await prove([],op('ge',op('mul',v('x'),v('x')),lit(0)),{x:{type:'Int'}});
    expect(nonlinear).toMatchObject({result:'unsupported'});
    expect(nonlinear.input_hash).toMatch(/^sha256:/);
    const division = await prove([],op('eq',op('div',lit(1),v('x')),lit(1,'Rational')),{x:{type:'Int'}});
    expect(division).toMatchObject({result:'unsupported'});
    expect((await checkSat([],{},{timeout_ms:0})).result).toBe('invalid');
    expect((await checkSat([],{x:{type:'Int',domain:['special']}})).result).toBe('unsupported');
    expect(optimize().result).toBe('unsupported');
    expect(simulate().result).toBe('unsupported');
    expect(executeApprovedPlan().result).toBe('unsupported');
  });
});

import { init, type Arith, type Bool, type Context, type Expr, type Solver } from 'z3-solver';
import { canonicalHash, type Expression } from '@clt/spec';
import { evaluate, KernelError, validate, type Variables } from './expression.js';
import { Rational } from './rational.js';

export interface SolverOptions { timeout_ms?: number }
export interface SolverResult {
  result: 'proven_in_model' | 'counterexample' | 'inconsistent_assumptions' | 'sat' | 'unsat' | 'unknown' | 'timeout' | 'unsupported' | 'invalid';
  method: 'solver_result';
  backend: 'z3-wasm';
  backend_version: string;
  duration_ms: number;
  input_hash: string;
  assumptions_hash: string;
  assumptions_satisfiable?: boolean;
  counterexample?: Record<string,string | boolean>;
  model?: Record<string,string | boolean>;
  smtlib?: string;
  reason?: string;
  limitations: string[];
}
type Z3Api = Awaited<ReturnType<typeof init>>;
type Term = Bool<'clt'> | Arith<'clt'>;
let modulePromise: Promise<Z3Api> | undefined;
let queue = Promise.resolve();
function serialized<T>(task: () => Promise<T>): Promise<T> {
  const next = queue.then(task, task);
  queue = next.then(() => undefined, () => undefined);
  return next;
}
const limitations = [
  'Z3 solver result for the encoded model; no independently checked proof certificate.',
  'Supported fragment: quantifier-free Boolean and linear Int/Rational arithmetic with piecewise conditionals, min/max and constant nonzero divisors.',
  'Does not establish implementation conformance, real-world accuracy, concurrency safety or empirical validity.',
];

function checkFragment(node: Expression): number {
  if (node.op === 'literal') {
    if (node.type === 'String') throw new KernelError('UNSUPPORTED', 'String SMT encoding is outside the initial adapter');
    return 0;
  }
  if (node.op === 'var') return 1;
  const args = node.args!;
  const degrees = args.map(checkFragment);
  if (node.op === 'mul') {
    const degree = degrees.reduce((a,b) => a+b,0);
    if (degree > 1) throw new KernelError('UNSUPPORTED', 'Nonlinear symbolic multiplication is outside the linear SMT adapter');
    return degree;
  }
  if (node.op === 'div') {
    if (degrees[1] !== 0) throw new KernelError('UNSUPPORTED', 'Symbolic division requires additional definedness obligations and is unsupported');
    const denominator = evaluate(args[1]!, {}, {});
    if (denominator.result !== 'evaluated' || Rational.parse(denominator.value).numerator === 0n) throw new KernelError('DIVISION_BY_ZERO', 'Constant divisor must be a nonzero exact number');
    return degrees[0]!;
  }
  if (['eq','ne','lt','le','gt','ge','and','or','not','implies'].includes(node.op)) return 0;
  return Math.max(...(node.op === 'if' ? degrees.slice(1) : degrees));
}

function compiler(ctx: Context<'clt'>, variables: Variables): { compile(node: Expression): Term; symbols: Map<string,Term>; bounds: Bool<'clt'>[] } {
  const symbols = new Map<string,Term>();
  const bounds: Bool<'clt'>[] = [];
  const arithmetic = (term: Term): Arith<'clt'> => { if (!ctx.isArith(term)) throw new KernelError('TYPE_ERROR', 'Expected arithmetic term'); return term; };
  const boolean = (term: Term): Bool<'clt'> => { if (!ctx.isBool(term)) throw new KernelError('TYPE_ERROR', 'Expected Boolean term'); return term; };
  const real = (term: Arith<'clt'>): Arith<'clt'> => ctx.isInt(term) ? ctx.ToReal(term) : term;
  const pair = (a: Arith<'clt'>, b: Arith<'clt'>): [Arith<'clt'>,Arith<'clt'>] => ctx.isInt(a) && ctx.isInt(b) ? [a,b] : [real(a),real(b)];
  for (const [name, spec] of Object.entries(variables)) {
    if (!['Bool','Int','Rational'].includes(spec.type)) throw new KernelError('UNSUPPORTED', `SMT variable type is unsupported: ${spec.type}`);
    const symbol = spec.type === 'Bool' ? ctx.Bool.const(name) : spec.type === 'Int' ? ctx.Int.const(name) : ctx.Real.const(name);
    symbols.set(name, symbol);
    for (const key of ['minimum','maximum'] as const) {
      if (spec[key] === undefined) continue;
      const literal = Rational.parse(spec[key]);
      const bound = spec.type === 'Int' ? ctx.Int.val(literal.toString()) : ctx.Real.val(literal.toString());
      bounds.push(key === 'minimum' ? arithmetic(symbol).ge(bound) : arithmetic(symbol).le(bound));
    }
  }
  function compile(node: Expression): Term {
    if (node.op === 'literal') {
      if (node.type === 'Bool') return ctx.Bool.val(node.value as boolean);
      const literal = Rational.parse(node.value);
      return node.type === 'Int' ? ctx.Int.val(literal.toString()) : ctx.Real.val(literal.toString());
    }
    if (node.op === 'var') return symbols.get(node.name!)!;
    const args = node.args!.map(compile);
    if (node.op === 'and') return ctx.And(...args.map(boolean));
    if (node.op === 'or') return ctx.Or(...args.map(boolean));
    if (node.op === 'not') return ctx.Not(boolean(args[0]!));
    if (node.op === 'implies') return ctx.Implies(boolean(args[0]!),boolean(args[1]!));
    if (node.op === 'if') {
      const [a,b] = ctx.isArith(args[1]) && ctx.isArith(args[2]) ? pair(args[1],args[2]) : [boolean(args[1]!),boolean(args[2]!)];
      return ctx.If(boolean(args[0]!), a, b) as Term;
    }
    if ((node.op === 'eq' || node.op === 'ne') && ctx.isBool(args[0])) return node.op === 'eq' ? args[0].eq(args[1]!) : args[0].neq(args[1]!);
    const numbers = args.map(arithmetic);
    if (['eq','ne','lt','le','gt','ge'].includes(node.op)) {
      const [a,b] = pair(numbers[0]!,numbers[1]!);
      switch (node.op) {
        case 'eq': return a.eq(b);
        case 'ne': return a.neq(b);
        case 'lt': return a.lt(b);
        case 'le': return a.le(b);
        case 'gt': return a.gt(b);
        case 'ge': return a.ge(b);
      }
    }
    switch (node.op) {
      case 'add': return numbers.reduce((a,b) => { const [x,y] = pair(a,b); return x.add(y); });
      case 'sub': { const [a,b] = pair(numbers[0]!,numbers[1]!); return a.sub(b); }
      case 'mul': return numbers.reduce((a,b) => { const [x,y] = pair(a,b); return x.mul(y); });
      // Formal division is exact Rational division, including Int / Int.
      case 'div': return real(numbers[0]!).div(real(numbers[1]!));
      case 'min': return numbers.reduce((a,b) => { const [x,y] = pair(a,b); return ctx.If(x.le(y),x,y); });
      case 'max': return numbers.reduce((a,b) => { const [x,y] = pair(a,b); return ctx.If(x.ge(y),x,y); });
      default: throw new KernelError('UNSUPPORTED', `Unsupported SMT operator: ${node.op}`);
    }
  }
  return { compile, symbols, bounds };
}

async function solve(assumptions: Expression[], claim: Expression | undefined, variables: Variables, options: SolverOptions): Promise<SolverResult> {
  const started = performance.now();
  let backendVersion = 'not_loaded';
  let hashes = { input_hash: '', assumptions_hash: '' };
  const result = (status: SolverResult['result'], extra: Partial<SolverResult> = {}): SolverResult => ({
    result: status, method: 'solver_result', backend: 'z3-wasm', backend_version: backendVersion,
    duration_ms: performance.now() - started, ...hashes, limitations, ...extra,
  });
  let solver: Solver<'clt'> | undefined;
  try {
    const timeout = options.timeout_ms ?? 5000;
    if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 30_000) throw new KernelError('BUDGET', 'timeout_ms must be an integer from 1 through 30000');
    if (!Array.isArray(assumptions) || assumptions.length > 128) throw new KernelError('BUDGET', 'At most 128 assumptions are supported');
    const environmentCheck = validate({ op: 'literal', type: 'Bool', value: true }, variables);
    if (!environmentCheck.valid) throw new KernelError(environmentCheck.errors[0]!.code, environmentCheck.errors[0]!.message);
    let totalNodes = 0;
    const countNodes = (node: Expression): void => {
      if (++totalNodes > 8192) throw new KernelError('BUDGET', 'Solver query exceeds 8192 total expression nodes');
      for (const arg of node.args ?? []) countNodes(arg);
    };
    for (const expression of [...assumptions, ...(claim ? [claim] : [])]) {
      const checked = validate(expression, variables);
      if (!checked.valid) throw new KernelError(checked.errors[0]!.code, checked.errors[0]!.message);
      if (checked.type!.type !== 'Bool') throw new KernelError('TYPE_ERROR', 'Solver constraints and claims must be Bool');
      countNodes(expression);
    }
    hashes = { input_hash: canonicalHash({ assumptions, claim: claim ?? null, variables, timeout_ms: timeout }), assumptions_hash: canonicalHash({ assumptions, variables }) };
    for (const expression of [...assumptions, ...(claim ? [claim] : [])]) checkFragment(expression);
    modulePromise ??= init();
    const api = await modulePromise;
    backendVersion = api.getVersionString();
    const ctx = api.Context('clt');
    const { compile, symbols, bounds } = compiler(ctx, variables);
    solver = new ctx.Solver();
    solver.set('timeout', timeout);
    solver.add(...bounds, ...assumptions.map(expression => compile(expression) as Bool<'clt'>));
    const assumptionsStatus = await solver.check();
    const unknown = (): SolverResult => {
      const reason = api.Z3.solver_get_reason_unknown(ctx.ptr, solver!.ptr);
      return result(/timeout|canceled/i.test(reason) ? 'timeout' : 'unknown', { reason });
    };
    if (assumptionsStatus === 'unknown') return unknown();
    const sat = assumptionsStatus === 'sat';
    if (!sat) return result(claim ? 'inconsistent_assumptions' : 'unsat', { assumptions_satisfiable: false, smtlib: solver.toString() });
    const readModel = (): Record<string,string | boolean> => {
      const model = solver!.model();
      try {
        return Object.fromEntries([...symbols].map(([name,symbol]) => {
          const value: Expr<'clt'> = model.eval(symbol as Expr<'clt'>, true);
          return [name, ctx.isBool(value) ? ctx.isTrue(value) : value.sexpr()];
        }));
      } finally { model.release(); }
    };
    if (!claim) return result('sat', { assumptions_satisfiable: true, model: readModel(), smtlib: solver.toString() });
    // A satisfiable assumption set is established separately to prevent vacuous proof.
    solver.add(ctx.Not(compile(claim) as Bool<'clt'>));
    const claimStatus = await solver.check();
    if (claimStatus === 'unknown') return unknown();
    return result(claimStatus === 'unsat' ? 'proven_in_model' : 'counterexample', {
      assumptions_satisfiable: true,
      ...(claimStatus === 'sat' ? { counterexample: readModel() } : {}),
      smtlib: solver.toString(),
    });
  } catch (error) {
    const issue = error instanceof KernelError ? error : new KernelError('SOLVER_ERROR', error instanceof Error ? error.message : String(error));
    return result(issue.code === 'UNSUPPORTED' ? 'unsupported' : issue.code === 'SOLVER_ERROR' ? 'unknown' : 'invalid', { reason: issue.message });
  } finally { solver?.release(); }
}

/** Checks satisfiability; an UNSAT assumption set is never a proof of a separate claim. */
export function checkSat(constraints: Expression[], variables: Variables = {}, options: SolverOptions = {}): Promise<SolverResult> {
  return serialized(() => solve(constraints, undefined, variables, options));
}
/** Proves only after showing the assumptions satisfiable, then checking A AND NOT claim. */
export function prove(assumptions: Expression[], claim: Expression, variables: Variables = {}, options: SolverOptions = {}): Promise<SolverResult> {
  return serialized(() => solve(assumptions, claim, variables, options));
}

/** Useful for short-lived CLI/test consumers; the engine may keep one WASM instance warm. */
export async function shutdownKernel(): Promise<void> {
  await serialized(async () => {
    if (!modulePromise) return;
    const api = await modulePromise;
    const em = api.em as unknown as { PThread?: { terminateAllThreads(): void } };
    em.PThread?.terminateAllThreads();
    modulePromise = undefined;
  });
}

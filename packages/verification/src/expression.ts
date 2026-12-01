import type { Expression, VariableSpec } from '@clt/spec';
import { Rational } from './rational.js';
import { combineUnits, formatUnit, parseUnit, sameUnits } from './units.js';

export type Variables = Record<string, VariableSpec>;
export type SupportedType = 'Bool' | 'Int' | 'Rational' | 'String';
export interface ExpressionType { type: SupportedType; unit?: string }
export interface ValidationIssue { code: string; path: string; message: string }
export interface ValidationResult { valid: boolean; type?: ExpressionType; errors: ValidationIssue[]; obligations: string[] }
export interface EvaluationResult {
  result: 'evaluated' | 'invalid' | 'unsupported';
  value?: string | boolean;
  type?: ExpressionType;
  errors?: ValidationIssue[];
  backend: 'clt-exact';
  backend_version: '0.1.0';
  duration_ms: number;
  limitations: string[];
}

export class KernelError extends Error {
  constructor(public readonly code: string, message: string, public readonly path = '$') { super(message); }
}
const numeric = (type: ExpressionType): boolean => type.type === 'Int' || type.type === 'Rational';
const has = (record: object, key: PropertyKey): boolean => Object.prototype.hasOwnProperty.call(record, key);
const own = (record: object, key: string): unknown => has(record, key) ? (record as Record<string, unknown>)[key] : undefined;
const supportedTypes = new Set(['Bool', 'Int', 'Rational', 'String']);
const supportedOps = new Set(['literal', 'var', 'add', 'sub', 'mul', 'div', 'eq', 'ne', 'lt', 'le', 'gt', 'ge', 'and', 'or', 'not', 'implies', 'if', 'min', 'max']);

function descriptor(spec: VariableSpec | Expression, path: string): ExpressionType {
  if (!supportedTypes.has(String(spec.type))) throw new KernelError('UNSUPPORTED', `Unsupported type: ${String(spec.type)}`, path);
  const type = spec.type as SupportedType;
  if ((type === 'Bool' || type === 'String') && spec.unit !== undefined) throw new KernelError('TYPE_ERROR', `${type} cannot carry physical units`, path);
  const unit = formatUnit(parseUnit(spec.unit));
  return { type, ...(unit ? { unit } : {}) };
}

function ensureBoolean(type: ExpressionType, path: string): void {
  if (type.type !== 'Bool') throw new KernelError('TYPE_ERROR', 'Expected Bool', path);
}
function ensureNumeric(type: ExpressionType, path: string): void {
  if (!numeric(type)) throw new KernelError('TYPE_ERROR', 'Expected Int or Rational', path);
}
function unify(types: ExpressionType[], path: string): ExpressionType {
  const first = types[0]!;
  for (const type of types.slice(1)) {
    if (!sameUnits(first.unit, type.unit)) throw new KernelError('UNIT_MISMATCH', 'Units differ; implicit conversions are forbidden', path);
    if (type.type !== first.type && !(numeric(first) && numeric(type))) throw new KernelError('TYPE_ERROR', 'Incompatible expression types', path);
  }
  return { ...first, type: types.some(t => t.type === 'Rational') ? 'Rational' : first.type };
}

export function validate(expression: Expression, environment: Variables = {}): ValidationResult {
  const obligations: string[] = [];
  const ancestors = new WeakSet<object>();
  let count = 0;
  try {
    const descriptors = new Map<string, ExpressionType>();
    if (Object.keys(environment).length > 512) throw new KernelError('BUDGET', 'Variable count exceeds 512');
    for (const [name, spec] of Object.entries(environment)) {
      if (!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(name)) throw new KernelError('TYPE_ERROR', 'Invalid variable name', `variables.${name}`);
      if (!spec || typeof spec !== 'object') throw new KernelError('TYPE_ERROR', 'Invalid variable descriptor', `variables.${name}`);
      const type = descriptor(spec, `variables.${name}`);
      if (spec.nullable) throw new KernelError('UNSUPPORTED', 'Nullable variables require explicit option semantics', `variables.${name}`);
      if (spec.domain !== undefined || spec.values !== undefined) throw new KernelError('UNSUPPORTED', 'Domain/value restrictions need an explicit supported adapter', `variables.${name}`);
      for (const bound of ['minimum', 'maximum'] as const) {
        if (spec[bound] !== undefined) {
          ensureNumeric(type, `variables.${name}.${bound}`);
          const value = Rational.parse(spec[bound]);
          if (type.type === 'Int' && value.denominator !== 1n) throw new KernelError('TYPE_ERROR', 'Int bounds must be integers', `variables.${name}.${bound}`);
        }
      }
      if (spec.minimum !== undefined && spec.maximum !== undefined && Rational.parse(spec.minimum).compare(Rational.parse(spec.maximum)) > 0) {
        throw new KernelError('TYPE_ERROR', 'Minimum exceeds maximum', `variables.${name}`);
      }
      descriptors.set(name, type);
    }
    function visit(raw: Expression, path: string, depth: number): ExpressionType {
      if (++count > 4096 || depth > 64) throw new KernelError('BUDGET', 'Expression exceeds 4096 nodes or 64 levels', path);
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new KernelError('TYPE_ERROR', 'Expected expression node', path);
      if (ancestors.has(raw)) throw new KernelError('CYCLE', 'Cyclic expression', path);
      ancestors.add(raw);
      try {
        const op = own(raw, 'op');
        if (typeof op !== 'string' || !supportedOps.has(op)) throw new KernelError('UNSUPPORTED', `Unsupported operator: ${String(op)}`, path);
        const allowed = op === 'literal' ? ['op','type','value','unit'] : op === 'var' ? ['op','name'] : ['op','args','result_type'];
        for (const key of Object.keys(raw)) if (!allowed.includes(key)) throw new KernelError('TYPE_ERROR', `Unexpected field: ${key}`, path);
        if (op === 'literal') {
          const type = descriptor(raw, path);
          if (numeric(type)) {
            const value = Rational.parse(raw.value);
            if (type.type === 'Int' && value.denominator !== 1n) throw new KernelError('TYPE_ERROR', 'Int literal must be an integer', path);
          } else if (type.type === 'Bool' ? typeof raw.value !== 'boolean' : typeof raw.value !== 'string' || raw.value.length > 16384) {
            throw new KernelError('TYPE_ERROR', `Invalid ${type.type} literal`, path);
          }
          return type;
        }
        if (op === 'var') {
          if (typeof raw.name !== 'string' || !descriptors.has(raw.name)) throw new KernelError('UNBOUND_VARIABLE', `Unknown variable: ${String(raw.name)}`, path);
          return descriptors.get(raw.name)!;
        }
        const args = raw.args;
        if (!Array.isArray(args) || args.length > 128) throw new KernelError('ARITY', 'Expected at most 128 arguments', path);
        const exact = ['sub','div','eq','ne','lt','le','gt','ge','implies'].includes(op) ? 2 : op === 'not' ? 1 : op === 'if' ? 3 : undefined;
        const minimum = ['min','max'].includes(op) ? 1 : 2;
        if (exact !== undefined ? args.length !== exact : args.length < minimum) throw new KernelError('ARITY', `Invalid argument count for ${op}`, path);
        const types = args.map((arg, i) => visit(arg, `${path}.args[${i}]`, depth + 1));
        let result: ExpressionType;
        if (['and','or','not','implies'].includes(op)) {
          types.forEach(type => ensureBoolean(type, path));
          result = { type: 'Bool' };
        } else if (op === 'if') {
          ensureBoolean(types[0]!, path);
          result = unify(types.slice(1), path);
        } else if (['eq','ne','lt','le','gt','ge'].includes(op)) {
          unify(types, path);
          if (op !== 'eq' && op !== 'ne') types.forEach(type => ensureNumeric(type, path));
          result = { type: 'Bool' };
        } else {
          types.forEach(type => ensureNumeric(type, path));
          if (op === 'mul' || op === 'div') {
            let units = parseUnit(types[0]!.unit);
            for (const type of types.slice(1)) units = combineUnits(units, parseUnit(type.unit), op === 'div');
            const unit = formatUnit(units);
            result = { type: op === 'div' || types.some(t => t.type === 'Rational') ? 'Rational' : 'Int', ...(unit ? { unit } : {}) };
            if (op === 'div') {
              const denominator = args[1]!;
              if (denominator.op === 'literal' && Rational.parse(denominator.value).numerator === 0n) throw new KernelError('DIVISION_BY_ZERO', 'Literal denominator is zero', path);
              if (denominator.op !== 'literal') obligations.push(`${path}: denominator must be nonzero`);
            }
          } else result = unify(types, path);
        }
        if (raw.result_type !== undefined) {
          const declared = typeof raw.result_type === 'string' ? { type: raw.result_type } : raw.result_type;
          const expected = descriptor(declared as VariableSpec, `${path}.result_type`);
          if (expected.type !== result.type || !sameUnits(expected.unit, result.unit)) throw new KernelError('TYPE_ERROR', 'Declared result_type differs from inferred type', path);
        }
        return result;
      } finally { ancestors.delete(raw); }
    }
    const type = visit(expression, '$', 0);
    return { valid: true, type, errors: [], obligations };
  } catch (error) {
    const issue = error instanceof KernelError ? error : new KernelError('TYPE_ERROR', error instanceof Error ? error.message : String(error));
    return { valid: false, errors: [{ code: issue.code, path: issue.path, message: issue.message }], obligations };
  }
}

type Value = Rational | boolean | string;
export function evaluate(expression: Expression, inputs: Record<string, unknown>, environment: Variables = {}): EvaluationResult {
  const started = performance.now();
  const base = { backend: 'clt-exact' as const, backend_version: '0.1.0' as const, limitations: ['Exact evaluation of the supplied formal model only; does not verify implementation conformance.'] };
  const validation = validate(expression, environment);
  if (!validation.valid) return { ...base, result: validation.errors.some(e => e.code === 'UNSUPPORTED') ? 'unsupported' : 'invalid', errors: validation.errors, duration_ms: performance.now() - started };
  try {
    const values = new Map<string, Value>();
    for (const [name, input] of Object.entries(inputs)) {
      if (!has(environment, name)) throw new KernelError('UNBOUND_VARIABLE', `Input has no declaration: ${name}`);
      const spec = environment[name]!;
      if (spec.type === 'Bool' || spec.type === 'String') {
        if (typeof input !== (spec.type === 'Bool' ? 'boolean' : 'string')) throw new KernelError('TYPE_ERROR', `Wrong input type for ${name}`);
        if (typeof input === 'string' && input.length > 16384) throw new KernelError('BUDGET', `String input exceeds 16384 characters: ${name}`);
        values.set(name, input as string | boolean);
      } else {
        const value = Rational.parse(input);
        if (spec.type === 'Int' && value.denominator !== 1n) throw new KernelError('TYPE_ERROR', `Noninteger input for ${name}`);
        if (spec.minimum !== undefined && value.compare(Rational.parse(spec.minimum)) < 0 || spec.maximum !== undefined && value.compare(Rational.parse(spec.maximum)) > 0) throw new KernelError('DOMAIN_ERROR', `Input outside declared bounds: ${name}`);
        values.set(name, value);
      }
    }
    const number = (value: Value): Rational => { if (!(value instanceof Rational)) throw new KernelError('TYPE_ERROR', 'Expected exact number'); return value; };
    function run(node: Expression): Value {
      if (node.op === 'literal') return node.type === 'Bool' || node.type === 'String' ? node.value as boolean | string : Rational.parse(node.value);
      if (node.op === 'var') {
        if (!values.has(node.name!)) throw new KernelError('MISSING_INPUT', `Missing input: ${node.name}`);
        return values.get(node.name!)!;
      }
      const args = node.args!;
      if (node.op === 'if') return run(args[0]!) ? run(args[1]!) : run(args[2]!);
      if (node.op === 'and') return args.every(arg => run(arg) === true);
      if (node.op === 'or') return args.some(arg => run(arg) === true);
      if (node.op === 'not') return !run(args[0]!);
      if (node.op === 'implies') return run(args[0]!) === false || run(args[1]!) === true;
      const operands = args.map(run);
      if (['eq','ne','lt','le','gt','ge'].includes(node.op)) {
        const [a,b] = operands;
        const comparison = a instanceof Rational && b instanceof Rational ? a.compare(b) : a === b ? 0 : 1;
        switch (node.op) {
          case 'eq': return comparison === 0;
          case 'ne': return comparison !== 0;
          case 'lt': return comparison < 0;
          case 'le': return comparison <= 0;
          case 'gt': return comparison > 0;
          case 'ge': return comparison >= 0;
        }
      }
      const numbers = operands.map(number);
      switch (node.op) {
        case 'add': return numbers.reduce((a,b) => a.add(b));
        case 'sub': return numbers[0]!.sub(numbers[1]!);
        case 'mul': return numbers.reduce((a,b) => a.mul(b));
        case 'div': return numbers[0]!.div(numbers[1]!);
        case 'min': return numbers.reduce((a,b) => a.compare(b) < 0 ? a : b);
        case 'max': return numbers.reduce((a,b) => a.compare(b) > 0 ? a : b);
        default: throw new KernelError('UNSUPPORTED', `Unsupported operation: ${node.op}`);
      }
    }
    const value = run(expression);
    return { ...base, result: 'evaluated', type: validation.type!, value: value instanceof Rational ? value.toString() : value, duration_ms: performance.now() - started };
  } catch (error) {
    const issue = error instanceof KernelError ? error : new KernelError('EVALUATION_ERROR', error instanceof Error ? error.message : String(error));
    return { ...base, result: issue.code === 'UNSUPPORTED' ? 'unsupported' : 'invalid', errors: [{ code: issue.code, path: issue.path, message: issue.message }], duration_ms: performance.now() - started };
  }
}

/** Plain mathematical projection. Returns a marker for malformed or oversized ASTs. */
export function prettyPrint(expression: Expression): string {
  let nodes = 0;
  const ancestors = new WeakSet<object>();
  const operators: Record<string,string> = { add: '+',sub: '−',mul: '×',div: '/',eq: '=',ne: '≠',lt: '<',le: '≤',gt: '>',ge: '≥',and: '∧',or: '∨',implies: '⇒' };
  function print(node: Expression, depth: number): string {
    if (!node || typeof node !== 'object' || ++nodes > 4096 || depth > 64 || ancestors.has(node)) return '[invalid expression]';
    ancestors.add(node);
    try {
      if (node.op === 'literal') return node.type === 'String' ? JSON.stringify(node.value) : `${String(node.value)}${node.unit ? ` ${node.unit}` : ''}`;
      if (node.op === 'var') return node.name ?? '[unbound]';
      const args = (Array.isArray(node.args) ? node.args.slice(0,128) : []).map(arg => print(arg, depth + 1));
      if (node.op === 'if') return `if ${args[0]} then ${args[1]} else ${args[2]}`;
      if (node.op === 'not') return `¬(${args[0]})`;
      if (operators[node.op]) return `(${args.join(` ${operators[node.op]} `)})`;
      return `${node.op}(${args.join(', ')})`;
    } finally { ancestors.delete(node); }
  }
  return print(expression,0);
}

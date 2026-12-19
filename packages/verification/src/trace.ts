import type { Expression } from '@clt/spec';
import { evaluate, validate, type Variables } from './expression.js';
import { sameUnits } from './units.js';

type State = Record<string, string | number | boolean>;

/** Exact synchronous recurrence. Include the first out-of-bounds state in the trace and stop. */
export function traceSteps(
  variables: Variables,
  initial: State,
  updates: Record<string, Expression>,
  steps: number,
) {
  const names = Object.keys(variables);
  if (
    !Number.isSafeInteger(steps) ||
    steps < 0 ||
    steps > 1000 ||
    !names.length ||
    names.length * (steps + 1) > 10000
  )
    throw new RangeError('Expected a nonempty state, at most 1000 steps and 10000 scalar samples');
  for (const fields of [initial, updates]) {
    if (Object.keys(fields).length !== names.length || !names.every((k) => Object.hasOwn(fields, k)))
      throw new Error('State and updates must cover exactly the declared variables');
  }
  for (const name of names) {
    const spec = variables[name]!;
    const type = validate(updates[name]!, variables).type;
    if (!type || type.type !== spec.type || !sameUnits(type.unit, spec.unit))
      throw new Error('Invalid update type or unit for ' + name);
  }
  const trace: State[] = [{ ...initial }];
  for (let step = 0; step <= steps; step++) {
    const state = trace[step]!;
    const check = evaluate({ op: 'var', name: names[0]! }, state, variables);
    if (check.errors?.[0]?.code === 'DOMAIN_ERROR')
      return { result: 'outside_bounds', step, trace, issue: check.errors[0] };
    if (check.result !== 'evaluated') throw new Error(check.errors?.[0]?.message ?? 'Invalid state');
    if (step === steps) break;
    trace.push(
      Object.fromEntries(
        names.map((name) => {
          const next = evaluate(updates[name]!, state, variables);
          if (next.value === undefined) throw new Error(next.errors?.[0]?.message ?? 'Undefined update');
          return [name, next.value];
        }),
      ),
    );
  }
  return { result: 'completed', step: steps, trace };
}

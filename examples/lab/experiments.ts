import type { Expression } from '@clt/spec';
import { diffusion } from '@clt/knowledge';
import { catalog } from './catalog.js';
import {
  compareGuards,
  traceSteps,
  evaluate,
  maximizeFinite,
  prove,
  reachability,
  type Variables,
} from '@clt/verification';

const v = (name: string): Expression => ({ op: 'var', name });
const n = (value: number): Expression => ({ op: 'literal', type: 'Int', value });
const op = (op: Expression['op'], ...args: Expression[]): Expression => ({ op, args });

export async function experiments() {
  const models = catalog();
  const checks: {
    id: string;
    variables: Variables;
    expression: Expression;
    inputs: Record<string, number | string | boolean>;
    result: ReturnType<typeof evaluate> | Awaited<ReturnType<typeof prove>>;
  }[] = [];
  for (const m of models) {
    const expression = m.expression as Expression;
    const variables = m.variables as Variables;
    const inputs = (m.examples as Record<string, number | string | boolean>[])[0]!;
    const result = ['KNW-energy', 'KNW-failure'].includes(m.id)
      ? evaluate(expression, inputs, variables)
      : await prove([], expression, variables);
    checks.push({ id: m.id, variables, expression, inputs, result });
  }
  const claim = (id: string) => checks.find((c) => c.id === id)!;
  const joint = claim('KNW-joint');
  const [before, invariant] = joint.expression.args!;
  const after = claim('KNW-separate').expression.args![0]!;
  const change = await compareGuards(joint.variables, [], before!, after, invariant!);
  const x = v('x'),
    y = v('y');
  const axis = { type: 'Int' as const, minimum: 0, maximum: 6 };
  const production = maximizeFinite(
    { x: axis, y: axis },
    op('le', op('add', op('mul', n(2), x), op('mul', n(3), y)), n(12)),
    op('add', op('mul', n(3), x), op('mul', n(5), y)),
  );
  const network = reachability(
    [
      ['A', 'B'],
      ['B', 'D'],
      ['A', 'C'],
      ['C', 'D'],
    ],
    'A',
    'D',
  );
  const protocol = reachability(
    [
      ['idle', 'first'],
      ['first', 'idle'],
      ['idle', 'second'],
      ['second', 'idle'],
    ],
    'idle',
    'both',
  );
  const heat = (r: string, steps: number) => {
    const [left, middle, right] = diffusion(r);
    const model = claim('KNW-bounded');
    return traceSteps(model.variables, model.inputs, { left: left!, middle: middle!, right: right! }, steps);
  };
  return { checks, change, production, network, protocol, small: heat('3/10', 2), large: heat('3/5', 1) };
}

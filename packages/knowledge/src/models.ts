import { createObject, type Expression, type VariableSpec } from '@clt/spec';

const v = (name: string): Expression => ({ op: 'var', name });
const n = (value: number, unit?: string): Expression => ({
  op: 'literal',
  type: 'Int',
  value,
  ...(unit ? { unit } : {}),
});
const op = (op: Expression['op'], ...args: Expression[]): Expression => ({ op, args });
const natural = (unit: string): VariableSpec => ({ type: 'Int', unit, minimum: 0 });
const flag: VariableSpec = { type: 'Bool' };
const [stock, a, b] = [v('stock'), v('a'), v('b')] as const;
const total = op('add', a, b);
const enough = op('ge', op('sub', stock, total), n(0, 'item'));
const inventory = { stock: natural('item'), a: natural('item'), b: natural('item') };
const allowed = op('and', v('approved'), op('not', v('revoked')));
const [left, middle, right] = [v('left'), v('middle'), v('right')] as const;
const cell: VariableSpec = { type: 'Rational', minimum: 0, maximum: 100 };
const cells = { left: cell, middle: cell, right: cell };
export function diffusion(r: string) {
  const transfer = (x: Expression, y: Expression) =>
    op('mul', { op: 'literal', type: 'Rational', value: r }, op('sub', x, y));
  const ab = transfer(left, middle),
    bc = transfer(middle, right);
  return [op('sub', left, ab), op('sub', op('add', middle, ab), bc), op('add', right, bc)];
}
const bounded = (r: string) =>
  op('and', ...diffusion(r).flatMap((x) => [op('ge', x, n(0)), op('le', x, n(100))]));
const probability: VariableSpec = { type: 'Rational', minimum: 0, maximum: 1 };
const queue = op('sub', op('add', v('waiting'), v('arrivals')), v('served'));

function model(
  id: string,
  name: string,
  domain: string,
  variables: Record<string, VariableSpec>,
  expression: Expression,
  assumption: string,
  limitation: string,
  example: Record<string, unknown>,
) {
  return createObject(
    'knowledge',
    'KNW-' + id,
    name,
    {
      domain: [domain],
      definitions: [name],
      variables,
      expression,
      assumptions: [assumption],
      applicability: [domain],
      limitations: [limitation],
      examples: [example],
      license: 'Apache-2.0',
      version: '0.1.0',
      visibility: 'local',
    },
    { type: 'agent', id: 'clt-lab' },
  );
}

/** Candidate claims include intentional falsification controls. Never mark them proven at import. */
export function laboratoryModels() {
  return [
    model(
      'separate',
      'Individual checks suffice for simultaneous withdrawals',
      'inventory',
      inventory,
      op('implies', op('and', op('le', a, stock), op('le', b, stock)), enough),
      'Both withdrawals see the same initial stock.',
      'Deliberately false when the withdrawals compete.',
      { stock: 10, a: 7, b: 6 },
    ),
    model(
      'joint',
      'A joint budget preserves nonnegative stock',
      'inventory',
      inventory,
      op('implies', op('le', total, stock), enough),
      'Both amounts are committed against one snapshot.',
      'Requires atomic enforcement in a real system.',
      { stock: 10, a: 7, b: 3 },
    ),
    model(
      'guard',
      'Revocation excludes access',
      'authorization',
      { approved: flag, revoked: flag },
      op('implies', allowed, op('not', v('revoked'))),
      'Both flags are read together.',
      'Does not authenticate the inputs.',
      { approved: true, revoked: true },
    ),
    model(
      'energy',
      'Energy from constant power',
      'energy',
      { power: natural('J/s'), duration: natural('s') },
      op('mul', v('power'), v('duration')),
      'Power is constant over the interval.',
      'No losses or calibration model.',
      { power: 5, duration: 9 },
    ),
    model(
      'flow',
      'A feasible departure count preserves the queue',
      'transport',
      { waiting: natural('vehicle'), arrivals: natural('vehicle'), served: natural('vehicle') },
      op(
        'implies',
        op('le', v('served'), op('add', v('waiting'), v('arrivals'))),
        op('ge', queue, n(0, 'vehicle')),
      ),
      'Arrivals can leave in the same period.',
      'Single junction without spillback.',
      { waiting: 4, arrivals: 3, served: 6 },
    ),
    model(
      'failure',
      'Joint probability of independent failures',
      'reliability',
      { p: probability, q: probability },
      op('mul', v('p'), v('q')),
      'Independent events on the same horizon.',
      'Common causes invalidate the product.',
      { p: '1/10', q: '1/5' },
    ),
    model(
      'balance',
      'A large diffusion step conserves the sum',
      'diffusion',
      cells,
      op('eq', op('add', ...diffusion('3/5')), op('add', left, middle, right)),
      'Equal heat capacities and insulated ends.',
      'One synchronous step with coefficient 3/5.',
      { left: 0, middle: 100, right: 0 },
    ),
    ...(['3/10', '3/5'] as const).map((r, i) =>
      model(
        i ? 'overshoot' : 'bounded',
        'Temperature bounds at ' + r,
        'diffusion',
        cells,
        bounded(r),
        'Three equal cells exchange heat synchronously.',
        'One step only. The larger coefficient admits overshoot.',
        { left: 0, middle: 100, right: 0 },
      ),
    ),
  ];
}

import { afterAll, expect, it } from 'vitest';
import { mkdtemp, mkdir, copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  traceSteps,
  compareGuards,
  evaluate,
  maximizeFinite,
  reachability,
  shutdownKernel,
} from '@clt/verification';
import { type Expression } from '@clt/spec';
import { experiments } from '../examples/lab/experiments.js';
import { accepts } from '../examples/lab/src/stock.js';
import { createLab } from '../scripts/create-lab.js';
import { ProjectStore } from '../packages/core/src/storage.js';

afterAll(() => shutdownKernel());
it('links the lab once and preserves local records on repeat setup', async () => {
  const root = await mkdtemp(join(tmpdir(), 'clt-lab-'));
  try {
    await mkdir(join(root, 'src'));
    await copyFile('examples/lab/src/stock.ts', join(root, 'src/stock.ts'));
    await createLab(root);
    const store = new ProjectStore(root);
    const dna = await store.readDna();
    expect(dna.law_refs).toHaveLength(9);
    expect(dna.binding_refs).toHaveLength(1);
    await createLab(root);
    expect(await store.readDna()).toEqual(dna);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
it('replays the catalog and checks the actual guard against its predicate on 1331 points', async () => {
  const { checks, production, protocol, network, change, small, large } = await experiments();
  expect(small.trace.at(-1)).toEqual({ left: '33', middle: '34', right: '33' });
  expect(large).toMatchObject({ result: 'outside_bounds', step: 1 });
  expect(large.trace.at(-1)).toEqual({ left: '60', middle: '-20', right: '60' });
  const outcomes = Object.fromEntries(
    checks.map(({ id, result }) => [id, 'value' in result ? result.value : result.result]),
  );
  expect(outcomes).toEqual({
    'KNW-separate': 'counterexample',
    'KNW-joint': 'proven_in_model',
    'KNW-energy': '45',
    'KNW-flow': 'proven_in_model',
    'KNW-guard': 'proven_in_model',
    'KNW-failure': '1/50',
    'KNW-balance': 'proven_in_model',
    'KNW-bounded': 'proven_in_model',
    'KNW-overshoot': 'counterexample',
  });
  expect(change).toMatchObject({
    relation: 'expanded',
    transfer: 'refuted',
    admitted: { result: 'counterexample' },
  });
  expect(production).toMatchObject({
    explored: 49,
    feasible: 19,
    best: { point: { x: 0, y: 4 }, value: '20' },
  });
  expect(network.path).toEqual(['A', 'B', 'D']);
  expect(protocol.reachable).toEqual(['idle', 'first', 'second']);
  const joint = checks.find((c) => c.id === 'KNW-joint')!;
  for (let stock = 0; stock <= 10; stock++)
    for (let a = 0; a <= 10; a++)
      for (let b = 0; b <= 10; b++) {
        const guard = evaluate(joint.expression.args![0]!, { stock, a, b }, joint.variables);
        expect(accepts(BigInt(stock), BigInt(a), BigInt(b))).toBe(guard.value);
      }
});

const x: Expression = { op: 'var', name: 'x' };
const lit = (value: number): Expression => ({ op: 'literal', type: 'Int', value });
const le = (a: Expression, b: Expression): Expression => ({ op: 'le', args: [a, b] });
const axes = { x: { type: 'Int' as const, minimum: 0, maximum: 4 } };
it('bounds finite work and distinguishes empty sets from zero and cyclic paths', () => {
  expect(maximizeFinite(axes, le(x, lit(-1)), x).result).toBe('infeasible');
  expect(maximizeFinite(axes, le(x, lit(0)), x).best?.value).toBe('0');
  expect(() => maximizeFinite({ x: { ...axes.x, maximum: 10000 } }, le(x, x), x)).toThrow(/10000/);
  expect(() => maximizeFinite(axes, x, x)).toThrow(/Boolean/);
  expect(
    reachability(
      [
        ['a', 'b'],
        ['b', 'a'],
      ],
      'a',
      'c',
    ).reachable,
  ).toEqual(['a', 'b']);
  expect(reachability([], 'a', 'a').path).toEqual(['a']);
});
it('agrees with exhaustive set differences for all 16 ordered threshold changes', async () => {
  const points = [0, 1, 2, 3, 4];
  const guards = [le(x, lit(1)), le(x, lit(3)), le(lit(2), x), le(x, x)];
  const sets = [[0, 1], [0, 1, 2, 3], [2, 3, 4], points];
  for (const [i, before] of guards.entries())
    for (const [j, after] of guards.entries()) {
      const lost = sets[i]!.some((a) => !sets[j]!.includes(a));
      const added = sets[j]!.some((a) => !sets[i]!.includes(a));
      const result = await compareGuards(axes, [], before, after, le(x, lit(3)));
      expect(result.relation).toBe(
        lost ? (added ? 'incomparable' : 'restricted') : added ? 'expanded' : 'equivalent',
      );
      expect(result.admitted.result).toBe(sets[j]!.includes(4) ? 'counterexample' : 'proven_in_model');
      if (result.transfer === 'sufficient') expect(result.admitted.result).toBe('proven_in_model');
      if (result.transfer === 'refuted') expect(result.admitted.result).toBe('counterexample');
    }
});
it('distinguishes vacuity and unsupported models from a safe transfer', async () => {
  const all = le(x, x),
    empty = le(x, lit(-1));
  expect(await compareGuards(axes, [empty], all, all, all)).toMatchObject({
    relation: 'undetermined',
    transfer: 'undetermined',
  });
  expect((await compareGuards(axes, [], all, empty, all)).transfer).toBe('undetermined');
  expect((await compareGuards(axes, [], all, le({ op: 'mul', args: [x, x] }, x), all)).relation).toBe(
    'undetermined',
  );
});

it('keeps the executable definitions and released catalog in sync except for export provenance', async () => {
  const { laboratoryModels } = await import('@clt/knowledge');
  const { catalog } = await import('../examples/lab/catalog.js');
  const generated = laboratoryModels();
  const entries = catalog();
  expect(entries).toHaveLength(generated.length);
  for (const entry of entries) {
    const current = generated.find((m) => m.id === entry.id)!;
    expect({ ...current, provenance: entry.provenance }).toEqual(entry);
  }
});

it('scores all eight hypotheses without inventing outcomes or hiding negative results', async () => {
  const { benchmark } = await import('../examples/lab/benchmark.js');
  expect(benchmark([])).toEqual({ trials: 0, domains: 0, groups: [] });
  const baseline = {
    correct: true,
    tokens: 100,
    traceCorrect: true,
    regressionClassifiedCorrectly: false,
    explanationCorrect: true,
    formalizationMinutes: 4,
    totalMinutes: 9,
  };
  const trial = {
    id: 'fixture',
    domain: 'test',
    semanticsPreserved: true,
    compositionCorrect: false,
    baseline,
    clt: { ...baseline, correct: false, tokens: 120, totalMinutes: 8, regressionClassifiedCorrectly: true },
  };
  expect(benchmark([trial]).groups[0]!.pairs[0]).toEqual({
    id: 'fixture',
    H01: true,
    H02: false,
    H03: -20,
    H04: 0,
    H05: 1,
    H06: 0,
    H07: 0,
    H08: { correct: -1, minutes: 1 },
  });
  expect(() => benchmark([trial, trial])).toThrow(/Duplicate/);
  expect(() => benchmark([{ ...trial, clt: {} }])).toThrow();
});

it('transfers an authorization rule only under the declared assumptions', async () => {
  const variables = { approved: { type: 'Bool' as const }, revoked: { type: 'Bool' as const } };
  const approved: Expression = { op: 'var', name: 'approved' };
  const active: Expression = { op: 'not', args: [{ op: 'var', name: 'revoked' }] };
  const restricted: Expression = { op: 'and', args: [approved, active] };
  expect(await compareGuards(variables, [], restricted, approved, active)).toMatchObject({
    relation: 'expanded',
    transfer: 'refuted',
    addedSafety: { counterexample: { approved: true, revoked: true } },
  });
  expect(await compareGuards(variables, [active], restricted, approved, active)).toMatchObject({
    relation: 'equivalent',
    transfer: 'sufficient',
  });
});

it('requires complete simultaneous updates with matching types, units and bounded work', () => {
  expect(() => traceSteps(axes, { x: 1 }, {}, 1)).toThrow(/cover/);
  expect(() => traceSteps(axes, { x: 1 }, { x: { ...lit(1), unit: 'kg' } }, 1)).toThrow(/unit/);
  expect(() => traceSteps(axes, { x: 1 }, { x }, 1001)).toThrow(/1000/);
  expect(traceSteps(axes, { x: 1 }, { x: lit(6) }, 9).trace).toHaveLength(2);
});

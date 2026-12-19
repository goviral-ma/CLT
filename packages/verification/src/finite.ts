/** Explicit finite models. Never accept callbacks or execute user source. */
import { evaluate, type Variables } from './expression.js';
import type { Expression } from '@clt/spec';
import { Rational } from './rational.js';

const limit = 10_000;

/** Maximize over the entire declared integer box, or fail without a partial optimum. */
export function maximizeFinite(variables: Variables, feasible: Expression, score: Expression) {
  const axes = Object.entries(variables);
  if (axes.length > 32) throw new RangeError('At most 32 axes');
  let size = 1;
  const ranges = axes.map(([key, spec]) => {
    const lo = Number(spec.minimum),
      hi = Number(spec.maximum);
    if (
      spec.type !== 'Int' ||
      typeof spec.minimum !== 'number' ||
      typeof spec.maximum !== 'number' ||
      !Number.isSafeInteger(lo) ||
      !Number.isSafeInteger(hi) ||
      lo > hi
    )
      throw new RangeError('Expected explicit safe integer bounds');
    const width = hi - lo + 1;
    size *= width;
    if (size > limit) throw new RangeError('Finite search exceeds 10000 points');
    return { key, lo, width };
  });
  let best: { point: Record<string, number>; value: string; unit?: string } | undefined;
  let count = 0;
  for (let i = 0; i < size; i++) {
    let index = i;
    const point = Object.fromEntries(
      ranges.map(({ key, lo, width }) => {
        const coordinate = lo + (index % width);
        index = Math.floor(index / width);
        return [key, coordinate];
      }),
    );
    const check = evaluate(feasible, point, variables);
    if (typeof check.value !== 'boolean') throw new Error('Expected a defined Boolean constraint');
    if (!check.value) continue;
    count++;
    const result = evaluate(score, point, variables);
    if (typeof result.value !== 'string' || !['Int', 'Rational'].includes(result.type?.type ?? ''))
      throw new Error('Expected a defined numeric objective');
    if (!best || Rational.parse(result.value).compare(Rational.parse(best.value)) > 0)
      best = { point, value: result.value, unit: result.type?.unit };
  }
  return { result: best ? 'finite_maximum' : 'infeasible', explored: size, feasible: count, best };
}

/** Directed graph / explicit state machine. A shortest witness or the reachable cut. */
export function reachability(edges: readonly (readonly [string, string])[], start: string, target: string) {
  if (edges.length > limit) throw new RangeError('At most 10000 transitions');
  const successors = new Map<string, string[]>();
  for (const [from, to] of edges) {
    if (!successors.has(from)) successors.set(from, []);
    successors.get(from)!.push(to);
  }
  const queue = [start];
  const parent = new Map<string, string>([[start, start]]);
  for (const state of queue) {
    if (state === target) {
      const path = [state];
      let at = state;
      while (at !== start) {
        at = parent.get(at)!;
        path.push(at);
      }
      return { result: 'reachable' as const, path: path.reverse() };
    }
    for (const next of successors.get(state) ?? []) {
      if (parent.has(next)) continue;
      parent.set(next, state);
      queue.push(next);
    }
  }
  return { result: 'unreachable' as const, reachable: queue };
}

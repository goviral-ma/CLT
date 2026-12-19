import type { Expression } from '@clt/spec';
import type { Variables } from './expression.js';
import { prove } from './solver.js';

/** Compare acceptance sets and recheck safety on precisely the newly admitted region.
 * All inputs share a single typed environment. Empty guards are explicitly reported.
 */
export async function compareGuards(
  variables: Variables,
  assumptions: Expression[],
  before: Expression,
  after: Expression,
  invariant: Expression,
) {
  const implies = (a: Expression, b: Expression): Expression => ({ op: 'implies', args: [a, b] });
  const retained = await prove(assumptions, implies(before, after), variables);
  const contained = await prove(assumptions, implies(after, before), variables);
  const oldSafety = await prove([...assumptions, before], invariant, variables);
  const addedSafety = await prove(
    [...assumptions, after, { op: 'not', args: [before] }],
    invariant,
    variables,
  );
  const known = [retained, contained].every((r) => ['proven_in_model', 'counterexample'].includes(r.result));
  const keeps = retained.result === 'proven_in_model';
  const subset = contained.result === 'proven_in_model';
  const relation = !known
    ? 'undetermined'
    : keeps
      ? subset
        ? 'equivalent'
        : 'expanded'
      : subset
        ? 'restricted'
        : 'incomparable';
  const admitted = await prove([...assumptions, after], invariant, variables);
  // Keep the independent full check visible, even if the decomposition suffices.
  const transfer =
    addedSafety.result === 'counterexample'
      ? 'refuted'
      : oldSafety.result === 'proven_in_model' &&
          known &&
          (subset || addedSafety.result === 'proven_in_model') &&
          admitted.assumptions_satisfiable === true &&
          admitted.result !== 'counterexample'
        ? 'sufficient'
        : 'undetermined';
  return { relation, transfer, retained, contained, oldSafety, addedSafety, admitted };
}

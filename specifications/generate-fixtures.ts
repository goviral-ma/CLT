import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { canonicalHash, createObject, stringifyYaml, type CltObject, type Expression, type Kind } from '../packages/spec/src/index.js';

// Illustrative fixtures are proposed/unverified, never fake test or proof results.
const timestamp = '2026-11-29T12:00:00Z';
const make = (kind: Kind, id: string, name: string, fields: Record<string, unknown> = {}): CltObject => {
  const object = createObject(kind, id, name, fields, { type: 'human', id: 'fixture-author' });
  object.provenance.created_at = timestamp;
  if (kind === 'evolution') object.timestamps = { created_at: timestamp, updated_at: timestamp };
  if (kind === 'proof') object.checked_at = timestamp;
  return object;
};
const ordered: Expression = { op: 'lt', args: [{ op: 'var', name: 'start' }, { op: 'var', name: 'end' }] };
const variables = { start: { type: 'Int', unit: 'second' }, end: { type: 'Int', unit: 'second' } };
const entity = make('entity', 'ENT-INTERVAL', 'Half-open interval', { type_name: 'Interval', attributes: [{ name: 'start', type: 'Int', unit: 'second' }, { name: 'end', type: 'Int', unit: 'second' }], constraints: [ordered] });
const law = make('law', 'LAW-ORDER', 'Positive interval duration', { law_type: 'invariant', scope: ['Interval'], variables, expression: ordered, enforcement_mode: 'check', dependencies: [{ id: entity.id, revision: 1 }] });
const lawRef = { id: law.id, revision: 1, hash: canonicalHash(law) };
const examples = [
  entity,
  make('axiom', 'AXM-BOUNDARY', 'Half-open boundary convention', { statement: 'Intervals include their start and exclude their end.', scope: ['Interval'], assumption_kind: 'mathematical', validity_conditions: ['start < end'] }),
  make('state', 'STA-ALLOCATION', 'Allocation state model', { variables: [{ id: 'allocations', type: 'Set', element_type: 'Record' }], time_model: { kind: 'discrete', unit: 'second', boundary: 'half_open' } }),
  make('transformation', 'TRN-RESERVE', 'Propose an interval reservation', { inputs: variables, outputs: variables, preconditions: [ordered], postconditions: [ordered], read_set: ['allocations'], write_set: ['allocations'], effects: ['Proposed model only; no execution binding'], atomicity_requirements: ['Check and reserve in one transaction'] }),
  make('objective', 'OBJ-DURATION', 'Minimize reserved duration', { direction: 'minimize', expression: { op: 'sub', args: [{ op: 'var', name: 'end' }, { op: 'var', name: 'start' }] }, units: 'second', hard_constraint_refs: [{ id: law.id, revision: 1 }], tradeoff_policy: 'Positive duration remains mandatory' }),
  law,
  make('knowledge', 'KNW-INTERVAL', 'Positive half-open intervals', { domain: ['intervals'], definitions: ['An interval [start,end) is nonempty when start < end.'], expression: ordered, variables, assumptions: ['Both endpoints use the same clock and unit'], applicability: ['Exclusive resource allocation'], limitations: ['This definition does not prove concurrency safety'], license: 'Apache-2.0', source_provenance: ['CLT specification fixture; no external proof claim'] }),
  make('problem', 'PRB-RESERVATION', 'Prevent invalid reservation duration', { original_request: 'Reject reservations whose end is not after their start.', goal: 'Every accepted reservation has positive duration.', scope: ['Interval'], inputs: variables, proposed_law_refs: [{ id: law.id, revision: 1 }], unknowns: ['Reservation persistence adapter'], acceptance_criteria: ['Adjacent valid intervals remain eligible', 'Zero and negative duration are rejected'] }),
  make('proof', 'PRF-REVIEW', 'Unperformed interval review', { claim: 'Every accepted interval has positive duration.', subject_refs: [lawRef], method: 'inspection', result: { status: 'unknown' }, limitations: ['This fixture is not executed verification evidence'], input_hashes: { [law.id]: lawRef.hash }, replay_instructions: 'Run supported verification against the actual binding before making a claim.' }),
  make('decision', 'DEC-BOUNDARY', 'Adopt half-open intervals for review', { question: 'Which interval boundary convention should the model use?', selected_option: 'Propose [start,end) for review', applied_laws: [lawRef], explicit_deductions: ['A shared endpoint need not be treated as positive-duration overlap under this convention.'], assumptions: ['The final application uses this same boundary convention'], uncertainties: ['Implementation is not bound or verified'], authority: 'fixture-author (declared)' }),
  make('evolution', 'EVO-INTERVAL', 'Propose positive-duration model', { intent: 'Represent interval validity before implementing reservations.', unresolved: ['No implementation source or verification is attached'] }),
  make('binding', 'BND-INTERVAL', 'Unresolved interval implementation', { subject_ref: { id: law.id, revision: 1 }, language: 'typescript', relative_path: 'src/interval.ts', qualified_symbol: 'isPositiveInterval', signature: '(start: number, end: number) => boolean', confidence: 0, resolution_status: 'missing' }),
];
const directory = fileURLToPath(new URL('./fixtures/records/', import.meta.url));
await mkdir(directory, { recursive: true });
for (const example of examples) await writeFile(`${directory}${example.kind}.yaml`, stringifyYaml(example));

import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalHash, createObject, type CltObject } from '@clt/spec';
import { catalog } from '../examples/lab/catalog.js';
import { ProjectStore } from '../packages/core/src/storage.js';

const ref = (o: CltObject) => ({ id: o.id, revision: o.revision, hash: canonicalHash(o) });
const actor = { type: 'agent' as const, id: 'clt-lab' };
export async function createLab(root: string) {
  const bytes = await readFile(resolve(root, 'src/stock.ts'));
  const store = new ProjectStore(root);
  const dna = await store.initialize({
    name: 'Computational Laws Lab',
    purpose: 'Test claims and find counterexamples across systems.',
    scope: ['inventory', 'authorization', 'energy', 'transport', 'reliability', 'diffusion'],
    boundaries: ['Independent models. No physical measurements or external actions.'],
  });
  const existing = await store.listObjects();
  if (existing.length) {
    if (!existing.some((o) => o.id === 'PRB-composition')) throw new Error('Unrelated project at lab path');
    return 'Preserved existing lab records and evidence';
  }
  const knowledge = catalog();
  const laws = knowledge.map((m) =>
    createObject(
      'law',
      m.id.replace('KNW-', 'LAW-'),
      m.name,
      {
        description: [...(m.assumptions as string[]), ...(m.limitations as string[])].join(' '),
        scope: m.domain,
        variables: m.variables,
        expression: m.expression,
        dependencies: [ref(m)],
        law_type: ['KNW-energy', 'KNW-failure'].includes(m.id) ? 'equation' : 'invariant',
        enforcement_mode: 'check',
        intended_status: 'proposed',
      },
      actor,
    ),
  );
  const joint = laws.find((l) => l.id === 'LAW-joint')!;
  const candidates = laws.filter((l) => ['LAW-separate', 'LAW-joint'].includes(l.id)).map(ref);
  const problem = createObject(
    'problem',
    'PRB-composition',
    'Shared state and composition',
    {
      original_request: 'Allow two withdrawals without negative stock.',
      goal: 'Find a sufficient admission condition.',
      scope: ['inventory'],
      inputs: joint.variables,
      outputs: { accepted: { type: 'Bool' } },
      assumptions: ['One snapshot. Integral nonnegative quantities.'],
      unknowns: ['Commit synchronization'],
      relevant_knowledge_refs: knowledge.filter((k) => (k.domain as string[]).includes('inventory')).map(ref),
      proposed_law_refs: candidates,
      acceptance_criteria: ['Reject 7 and 6 from 10.', 'Accept 7 and 3 from 10.'],
      owner: 'lab',
    },
    actor,
  );
  const decision = createObject(
    'decision',
    'DEC-budget',
    'Check the combined amount',
    {
      question: 'Can we check each request alone?',
      selected_option: 'Check their sum against the snapshot.',
      applied_laws: candidates,
      explicit_deductions: ['10 − 7 − 6 = −3 although both requests are at most 10.'],
      assumptions: ['Both withdrawals commit together.'],
      uncertainties: ['Concurrent writers outside this model'],
      authority: 'Illustrative design choice',
      dependencies: [ref(problem)],
    },
    actor,
  );
  const binding = createObject(
    'binding',
    'BND-budget',
    'Joint admission guard',
    {
      subject_ref: ref(joint),
      language: 'typescript',
      relative_path: 'src/stock.ts',
      qualified_symbol: 'accepts',
      signature: 'accepts(stock: bigint, a: bigint, b: bigint): boolean',
      stable_symbol_id: 'src/stock.ts:accepts',
      source_span_hint: { start_line: 2, end_line: 4 },
      source_hash: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
      binding_kind: 'implements',
      confidence: 0.8,
      resolution_status: 'resolved',
      dependencies: [ref(joint)],
      description: 'Guard only. Compare with the model using the finite test grid.',
    },
    actor,
  );
  const records = [...knowledge, ...laws, problem, decision, binding];
  await store.applyBatch(
    records.map((object) => ({ object, expected: { expectedRevision: 0 } })),
    {
      dna: {
        ...dna,
        revision: dna.revision + 1,
        knowledge_refs: knowledge.map(ref),
        law_refs: laws.map(ref),
        binding_refs: [ref(binding)],
      },
      expected: { expectedRevision: dna.revision, expectedHash: canonicalHash(dna) },
    },
  );
  return 'Prepared nine proposed laws in examples/lab';
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  console.log(await createLab(fileURLToPath(new URL('../examples/lab', import.meta.url))));

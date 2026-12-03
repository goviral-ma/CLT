import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { canonicalHash, createObject, expressionSchema, variableSchema, type CltObject } from '@clt/spec';

const hash = z.string().regex(/^sha256:[a-f0-9]{64}$/);
export const projectIdentitySchema = z.object({ id: z.string().min(1), root: z.string().min(1), worktree_id: z.string().min(1) }).strict();
export const ruleCaptureSchema = z.object({
  project: projectIdentitySchema,
  expected_dna_hash: hash,
  name: z.string().trim().min(1).max(200),
  requirement: z.string().trim().min(1).max(10000),
  origin: z.enum(['human_declared', 'observed', 'agent_proposed']),
  adoption: z.enum(['proposed', 'confirmed']),
  assumptions: z.array(z.string().trim().min(1).max(2000)).max(20),
  unknowns: z.array(z.string().trim().min(1).max(2000)).max(20),
  source: z.object({ path: z.string().min(1).max(2000), hash }).strict().optional(),
  model: z.object({ variables: z.record(variableSchema), expression: expressionSchema }).strict().optional(),
}).strict().superRefine((input, ctx) => {
  if (input.origin !== 'human_declared' && input.adoption === 'confirmed') ctx.addIssue({ code: 'custom', path: ['adoption'], message: 'Observed or agent-proposed behavior must remain proposed until separately reviewed.' });
});
export type RuleCaptureInput = z.infer<typeof ruleCaptureSchema>;

/** Generates ordinary schema-validated records. Text assumptions remain explicitly unsupported for proof. */
export function capturedRecords(input: RuleCaptureInput, source?: { language: string }): CltObject[] {
  const actor = { type: 'unknown' as const, id: 'declared-local-reviewer' };
  const status = { origin: input.origin, adoption: input.adoption, evidence: 'unverified', implementation_conformance: 'unknown' };
  const pin = (object: CltObject) => ({ id: object.id, revision: object.revision, hash: canonicalHash(object) });
  const assumptions = input.assumptions.map(statement => createObject('axiom', `AXI-${randomUUID()}`, statement.slice(0, 200), {
    statement, scope: input.source ? [input.source.path] : [], adoption_status: input.adoption, status,
  }, actor));
  const law = input.model ? createObject('law', `LAW-${randomUUID()}`, input.name, {
    description: input.requirement, law_type: 'model', scope: input.source ? [input.source.path] : [],
    variables: input.model.variables, expression: input.model.expression,
    assumption_refs: assumptions.map(pin), intended_status: input.adoption, enforcement_mode: 'check', status,
  }, actor) : undefined;
  const problem = createObject('problem', `PRO-${randomUUID()}`, input.name, {
    original_request: input.requirement, goal: input.requirement, scope: input.source ? [input.source.path] : [],
    inputs: input.model?.variables ?? {}, assumptions: assumptions.map(pin),
    unknowns: [...input.unknowns, ...(!law ? ['No interpretation adapter or formal model was supplied. This record cannot be proved.'] : []), ...(assumptions.length ? ['Text assumptions are preserved but are not solver encodings. Formalize them before proving the conditional model.'] : []), 'Implementation correspondence has not been checked.'],
    proposed_law_refs: law ? [pin(law)] : [], acceptance_criteria: [input.requirement], status,
  }, actor);
  const binding = law && input.source ? createObject('binding', `BND-${randomUUID()}`, `${input.name}: source observation`, {
    subject_ref: pin(law), relative_path: input.source.path, language: source?.language ?? 'unknown',
    source_hash: input.source.hash, binding_kind: 'observes', confidence: 0, resolution_status: 'ambiguous',
    status: { ...status, binding: 'ambiguous' },
    description: 'Reviewer-selected file only. The implemented symbol and correspondence remain unverified.',
  }, actor) : undefined;
  return [...assumptions, ...(law ? [law] : []), problem, ...(binding ? [binding] : [])];
}

import { createHash } from 'node:crypto';
import { isAlias, isMap, isScalar, isSeq, parseDocument, stringify } from 'yaml';
import { z } from 'zod';

export const SCHEMA_VERSION = '0.1' as const;
export const kinds = ['entity', 'axiom', 'state', 'transformation', 'objective', 'law', 'knowledge', 'problem', 'proof', 'decision', 'evolution', 'binding'] as const;
export type Kind = typeof kinds[number];
export type TypeName = 'Bool' | 'Int' | 'Rational' | 'Decimal' | 'String' | 'Enum' | 'Time' | 'Duration' | 'Quantity' | 'Set' | 'Record' | 'Relation';
export type Operator = 'literal' | 'var' | 'ref' | 'add' | 'sub' | 'mul' | 'div' | 'eq' | 'ne' | 'lt' | 'le' | 'gt' | 'ge' | 'and' | 'or' | 'not' | 'implies' | 'if' | 'min' | 'max' | 'in' | 'forall' | 'exists' | 'call';
export interface Ref { id: string; revision: number; hash?: string; namespace?: string; package_version?: string }
export interface VariableSpec {
  type: TypeName; unit?: string; minimum?: number | string; maximum?: number | string;
  nullable?: boolean; domain?: unknown; values?: (string | number)[]; element_type?: TypeName;
  scale?: number; rounding?: 'half_even' | 'half_up' | 'floor' | 'ceil' | 'truncate';
}
export interface Expression {
  op: Operator; type?: TypeName; value?: unknown; unit?: string; name?: string; ref?: Ref;
  args?: Expression[]; result_type?: VariableSpec; variable?: string; domain?: Expression;
}
export interface Provenance { actor_type: 'human' | 'agent' | 'engine' | 'import' | 'unknown'; actor_id: string; created_at: string; source_refs: Ref[]; authenticated_principal?: string }
export interface Status {
  origin?: 'observed' | 'human_declared' | 'agent_proposed' | 'imported';
  adoption?: 'proposed' | 'confirmed' | 'rejected' | 'retired';
  binding?: 'resolved' | 'ambiguous' | 'missing' | 'stale';
  evidence?: 'unverified' | 'tested' | 'proven_in_model' | 'failed' | 'unknown' | 'stale';
  implementation_conformance?: 'unknown' | 'supported_by_tests' | 'verified_for_scope' | 'contradicted';
}
export interface CltObject {
  schema_version: '0.1'; kind: Kind; id: string; revision: number; name: string;
  provenance: Provenance; dependencies: Ref[]; description?: string; status?: Status;
  extensions?: Record<string, unknown>; [key: string]: unknown;
}
export interface Dna {
  schema_version: '0.1'; revision: number;
  identity: { project_id: string; name: string; purpose: string; scope: string[]; boundaries: string[] };
  ontology_refs: Ref[]; axiom_refs: Ref[]; law_refs: Ref[]; state_refs: Ref[]; transformation_refs: Ref[];
  objective_refs: Ref[]; proof_refs: Ref[]; knowledge_refs: Ref[]; binding_refs: Ref[];
  current_evolution_ref: Ref | null; extensions?: Record<string, unknown>;
}
export interface Config {
  schema_version: '0.1'; project_id: string; include: string[]; exclude: string[]; language_adapters: string[];
  verification_profiles: Record<string, unknown>; trusted_commands: Record<string, unknown>;
  local_access: { host: '127.0.0.1'; port?: number; allowed_origins?: string[] };
  network_opt_in: boolean; retention: Record<string, unknown>; context_budgets: { default_tokens: number; max_tokens?: number };
  approval_policy: Record<string, unknown>; extensions?: Record<string, unknown>;
}
export interface ValidationIssue { code: string; message: string; object_id?: string; path?: string }

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/, 'Expected a stable opaque identifier without path separators');
const hash = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const utc = z.string().datetime();
const json: z.ZodType<unknown> = z.lazy(() => z.union([z.string(), z.number().finite(), z.boolean(), z.null(), z.array(json), z.record(json)]));
const typeName = z.enum(['Bool', 'Int', 'Rational', 'Decimal', 'String', 'Enum', 'Time', 'Duration', 'Quantity', 'Set', 'Record', 'Relation']);
export const refSchema = z.object({ id, revision: z.number().int().positive(), hash: hash.optional(), namespace: id.optional(), package_version: z.string().min(1).optional() }).strict();
const refs = z.array(refSchema);
export const variableSchema = z.object({
  type: typeName, unit: z.string().min(1).max(200).optional(), minimum: z.union([z.number().finite(), z.string()]).optional(), maximum: z.union([z.number().finite(), z.string()]).optional(),
  nullable: z.boolean().optional(), domain: json.optional(), values: z.array(z.union([z.string(), z.number().finite()])).optional(), element_type: typeName.optional(),
  scale: z.number().int().min(0).max(100).optional(), rounding: z.enum(['half_even', 'half_up', 'floor', 'ceil', 'truncate']).optional(),
}).strict();

const args = (min: number, max: number = min) => z.array(expressionSchema).min(min).max(max);
const exactInt = z.union([z.number().int().safe(), z.string().regex(/^-?\d+$/)]);
const exactRational = z.union([z.number().int().safe(), z.string().regex(/^-?\d+(?:\/-?[1-9]\d*|\.\d+)?$/)]);
export const expressionSchema: z.ZodType<Expression> = z.lazy(() => z.union([
  z.object({ op: z.literal('literal'), type: z.literal('Bool'), value: z.boolean(), unit: z.string().optional() }).strict(),
  z.object({ op: z.literal('literal'), type: z.literal('Int'), value: exactInt, unit: z.string().optional() }).strict(),
  z.object({ op: z.literal('literal'), type: z.literal('Rational'), value: exactRational, unit: z.string().optional() }).strict(),
  z.object({ op: z.literal('literal'), type: z.literal('String'), value: z.string(), unit: z.string().optional() }).strict(),
  z.object({ op: z.literal('literal'), type: z.enum(['Decimal', 'Enum', 'Time', 'Duration', 'Quantity', 'Set', 'Record', 'Relation']), value: json, unit: z.string().optional() }).strict(),
  z.object({ op: z.literal('var'), name: id }).strict(),
  z.object({ op: z.literal('ref'), ref: refSchema }).strict(),
  z.object({ op: z.enum(['add', 'mul', 'and', 'or', 'min', 'max']), args: args(2, 100), result_type: variableSchema.optional() }).strict(),
  z.object({ op: z.enum(['sub', 'div', 'eq', 'ne', 'lt', 'le', 'gt', 'ge', 'implies', 'in']), args: args(2), result_type: variableSchema.optional() }).strict(),
  z.object({ op: z.literal('not'), args: args(1) }).strict(),
  z.object({ op: z.literal('if'), args: args(3), result_type: variableSchema.optional() }).strict(),
  z.object({ op: z.enum(['forall', 'exists']), variable: id, domain: expressionSchema, args: args(1) }).strict(),
  z.object({ op: z.literal('call'), name: id, args: args(0, 100), result_type: variableSchema }).strict(),
]));
const expression = expressionSchema;
const expressionList = z.array(expression);
const variables = z.record(variableSchema);
const assumption = z.union([z.string(), refSchema, expression]);
const assumptions = z.array(assumption);
const provenance = z.object({ actor_type: z.enum(['human', 'agent', 'engine', 'import', 'unknown']), actor_id: z.string().min(1), created_at: utc, source_refs: refs, authenticated_principal: z.string().optional() }).strict();
export const statusSchema = z.object({
  origin: z.enum(['observed', 'human_declared', 'agent_proposed', 'imported']).optional(), adoption: z.enum(['proposed', 'confirmed', 'rejected', 'retired']).optional(),
  binding: z.enum(['resolved', 'ambiguous', 'missing', 'stale']).optional(), evidence: z.enum(['unverified', 'tested', 'proven_in_model', 'failed', 'unknown', 'stale']).optional(),
  implementation_conformance: z.enum(['unknown', 'supported_by_tests', 'verified_for_scope', 'contradicted']).optional(),
}).strict();
const common = {
  schema_version: z.literal('0.1'), id, revision: z.number().int().positive(), name: z.string().min(1).max(1000), description: z.string().optional(),
  provenance, dependencies: refs, status: statusSchema.optional(), extensions: z.record(json).optional(),
};
const scoped = z.union([z.string(), z.array(z.string())]);
const strings = z.array(z.string());
const sourceRef = z.union([z.string(), z.record(json), z.null()]);
const claim = z.union([z.string(), expression]);
export const objectSchemas = {
  entity: z.object({ ...common, kind: z.literal('entity'), type_name: z.string().min(1), attributes: z.array(z.object({ name: id, type: z.string().min(1), unit: z.string().optional(), nullable: z.boolean().optional(), domain: json.optional() }).strict()), relationships: z.array(z.object({ id, target_ref: refSchema, cardinality: z.string(), meaning: z.string() }).strict()), identity_keys: strings, constraints: expressionList }).strict(),
  axiom: z.object({ ...common, kind: z.literal('axiom'), statement: z.string(), formal_expression: expression.optional(), scope: scoped, assumption_kind: z.enum(['mathematical', 'environmental', 'business']), validity_conditions: assumptions, evidence_refs: refs, adoption_status: z.enum(['proposed', 'confirmed', 'rejected', 'retired']) }).strict(),
  state: z.object({ ...common, kind: z.literal('state'), variables: z.array(variableSchema.extend({ id, domain: json.optional() })), initial_constraints: expressionList, observation_bindings: refs, time_model: z.union([z.string(), z.record(json)]), snapshot_ref: sourceRef.optional() }).strict(),
  transformation: z.object({ ...common, kind: z.literal('transformation'), inputs: variables, outputs: variables, preconditions: expressionList, relation: expression.optional(), postconditions: expressionList, read_set: strings, write_set: strings, effects: strings, execution_binding: refSchema.optional(), atomicity_requirements: strings }).strict(),
  objective: z.object({ ...common, kind: z.literal('objective'), direction: z.enum(['minimize', 'maximize', 'satisfy']), expression, units: z.string().optional(), normalization: z.string().optional(), priority: z.number().int().nonnegative(), hard_constraint_refs: refs, tradeoff_policy: z.string(), owner: z.string() }).strict(),
  law: z.object({ ...common, kind: z.literal('law'), law_type: z.enum(['invariant', 'precondition', 'postcondition', 'transition', 'definition', 'equation', 'temporal', 'policy', 'capacity', 'objective', 'model']), scope: scoped, variables, expression, result_type: variableSchema.optional(), assumption_refs: refs, binding_refs: refs, intended_status: z.enum(['proposed', 'confirmed', 'rejected', 'retired']), verification_refs: refs, enforcement_mode: z.enum(['documented', 'check', 'advisory', 'enforced']), effective_revision: z.number().int().positive() }).strict(),
  knowledge: z.object({ ...common, kind: z.literal('knowledge'), domain: scoped, definitions: z.array(z.union([z.string(), z.record(json)])), expression: expression.optional(), variables: variables.optional(), assumptions, proof_refs: refs, evidence_refs: refs, examples: z.array(json), applicability: strings, limitations: strings, license: z.string().min(1), version: z.string().min(1), visibility: z.enum(['local', 'private', 'public']), source_provenance: z.array(json) }).strict(),
  problem: z.object({ ...common, kind: z.literal('problem'), original_request: z.string(), goal: z.string(), scope: scoped, known_entities: refs, inputs: variables, outputs: variables, assumptions, unknowns: strings, relevant_knowledge_refs: refs, proposed_law_refs: refs, acceptance_criteria: strings, owner: z.string(), problem_status: z.enum(['proposed', 'in_progress', 'resolved', 'rejected', 'blocked']).optional() }).strict(),
  proof: z.object({ ...common, kind: z.literal('proof'), claim, subject_refs: refs, assumptions, method: z.enum(['proof', 'solver_result', 'test', 'inspection', 'simulation', 'empirical', 'evaluation']), backend: z.string(), backend_version: z.string(), input_hashes: z.record(hash), artifact_hashes: z.array(hash), result: z.union([z.string(), z.record(json)]), checked_at: utc, limitations: strings, implementation_scope: scoped, replay_instructions: z.string() }).strict(),
  decision: z.object({ ...common, kind: z.literal('decision'), question: z.string(), selected_option: z.string(), considered_options: z.array(z.object({ option: z.string(), evidence_refs: refs.optional(), rejection_reason: z.string().optional() }).strict()), applied_laws: refs, explicit_deductions: strings, assumptions, evidence_refs: refs, uncertainties: strings, authority: z.string(), execution_event_refs: strings }).strict(),
  evolution: z.object({ ...common, kind: z.literal('evolution'), parent_refs: refs, actor: z.object({ type: z.enum(['human', 'agent', 'engine', 'import', 'unknown']), id: z.string().min(1) }).strict(), intent: z.string(), problem_ref: refSchema.nullable(), state: z.enum(['proposed', 'in_progress', 'validating', 'review_required', 'ready', 'finalized', 'rejected', 'aborted', 'conflicted']), base_source_ref: sourceRef, result_source_ref: sourceRef, base_dna_hash: hash, result_dna_hash: hash.nullable(), semantic_changes: z.array(z.object({ object_ref: refSchema, operation: z.enum(['add', 'modify', 'remove']), before_hash: hash.nullable(), after_hash: hash.nullable() }).strict()), code_changes: z.array(json), affected_refs: refs, decisions: refs, evidence: refs, unresolved: strings, approval_refs: refs, timestamps: z.object({ created_at: utc, updated_at: utc, finalized_at: utc.optional() }).strict() }).strict(),
  binding: z.object({ ...common, kind: z.literal('binding'), subject_ref: refSchema, language: z.string(), relative_path: z.string().min(1), qualified_symbol: z.string(), signature: z.string(), stable_symbol_id: z.string(), source_span_hint: z.object({ start_line: z.number().int().positive(), end_line: z.number().int().positive() }).strict().optional(), source_hash: hash, binding_kind: z.enum(['implements', 'reads', 'writes', 'tests', 'observes']), confidence: z.number().min(0).max(1), resolution_status: z.enum(['resolved', 'ambiguous', 'missing', 'stale']) }).strict(),
};
export const objectSchema = z.discriminatedUnion('kind', [objectSchemas.entity, objectSchemas.axiom, objectSchemas.state, objectSchemas.transformation, objectSchemas.objective, objectSchemas.law, objectSchemas.knowledge, objectSchemas.problem, objectSchemas.proof, objectSchemas.decision, objectSchemas.evolution, objectSchemas.binding]);
export const dnaSchema = z.object({
  schema_version: z.literal('0.1'), revision: z.number().int().positive(),
  identity: z.object({ project_id: id, name: z.string().min(1), purpose: z.string(), scope: strings, boundaries: strings }).strict(),
  ontology_refs: refs, axiom_refs: refs, law_refs: refs, state_refs: refs, transformation_refs: refs, objective_refs: refs, proof_refs: refs, knowledge_refs: refs, binding_refs: refs,
  current_evolution_ref: refSchema.nullable(), extensions: z.record(json).optional(),
}).strict();
export const configSchema = z.object({
  schema_version: z.literal('0.1'), project_id: id, include: strings.default(['**/*']), exclude: strings.default(['node_modules/**', '.git/**', 'dist/**', '.clt/.local/**', '.env', '.env.*']), language_adapters: strings.default(['typescript']),
  verification_profiles: z.record(json).default({}), trusted_commands: z.record(json).default({}),
  local_access: z.object({ host: z.literal('127.0.0.1'), port: z.number().int().min(0).max(65535).optional(), allowed_origins: strings.optional() }).strict().default({ host: '127.0.0.1' }),
  network_opt_in: z.boolean().default(false), retention: z.record(json).default({}), context_budgets: z.object({ default_tokens: z.number().int().min(128).max(100000), max_tokens: z.number().int().min(128).max(100000).optional() }).strict().default({ default_tokens: 4000 }), approval_policy: z.record(json).default({ auto_finalize: false }), extensions: z.record(json).optional(),
}).strict();

/** Restricted YAML 1.2: no aliases/anchors, non-string keys, custom tags or executable content. */
export function parseYaml(text: string): unknown {
  if (Buffer.byteLength(text, 'utf8') > 2 * 1024 * 1024) throw new Error('YAML exceeds 2 MiB limit');
  const document = parseDocument(text, { version: '1.2', schema: 'core', uniqueKeys: true, strict: true, resolveKnownTags: false });
  if (document.errors.length || document.warnings.length) throw new Error(`Invalid YAML: ${[...document.errors, ...document.warnings].map(e => e.message).join('; ')}`);
  let count = 0;
  const walk = (node: unknown, depth: number): void => {
    if (++count > 20000 || depth > 64) throw new Error('YAML exceeds structural budget');
    if (isAlias(node)) throw new Error('YAML aliases are unsupported');
    if (node && typeof node === 'object' && 'anchor' in node && node.anchor) throw new Error('YAML anchors are unsupported');
    if (node && typeof node === 'object' && 'tag' in node && node.tag && !['tag:yaml.org,2002:str', 'tag:yaml.org,2002:int', 'tag:yaml.org,2002:float', 'tag:yaml.org,2002:bool', 'tag:yaml.org,2002:null', 'tag:yaml.org,2002:seq', 'tag:yaml.org,2002:map'].includes(String(node.tag))) throw new Error('Custom YAML tags are unsupported');
    if (isMap(node)) for (const pair of node.items) {
      if (!isScalar(pair.key) || typeof pair.key.value !== 'string') throw new Error('YAML mapping keys must be strings');
      if (['__proto__', 'constructor', 'prototype', '<<'].includes(pair.key.value)) throw new Error('Unsafe YAML mapping key');
      walk(pair.value, depth + 1);
    }
    if (isSeq(node)) for (const item of node.items) walk(item, depth + 1);
  };
  walk(document.contents, 0);
  const value: unknown = document.toJS({ maxAliasCount: 0 });
  stableStringify(value);
  return value;
}
export function stringifyYaml(value: unknown): string { stableStringify(value); return stringify(value, { version: '1.2', aliasDuplicateObjects: false, lineWidth: 100 }); }

/** Deterministic JSON: UTF-16 key order, preserved string code points, array order, -0 => 0. */
export function stableStringify(value: unknown): string {
  const active = new Set<object>();
  let nodes = 0;
  const encode = (item: unknown, depth: number): string => {
    if (++nodes > 100000 || depth > 64) throw new Error('JSON exceeds structural budget');
    if (item === null) return 'null';
    if (typeof item === 'string' || typeof item === 'boolean') return JSON.stringify(item);
    if (typeof item === 'number') {
      if (!Number.isFinite(item) || (Number.isInteger(item) && !Number.isSafeInteger(item))) throw new Error('Canonical JSON requires finite numbers and safe integers');
      return JSON.stringify(Object.is(item, -0) ? 0 : item);
    }
    if (typeof item !== 'object') throw new Error('Canonical JSON accepts JSON values only');
    if (active.has(item)) throw new Error('Canonical JSON rejects cycles');
    const prototype = Object.getPrototypeOf(item);
    if (!Array.isArray(item) && prototype !== Object.prototype && prototype !== null) throw new Error('Canonical JSON rejects non-plain objects');
    active.add(item);
    const result = Array.isArray(item) ? `[${item.map(v => encode(v, depth + 1)).join(',')}]` : `{${Object.keys(item).sort().map(key => `${JSON.stringify(key)}:${encode((item as Record<string, unknown>)[key], depth + 1)}`).join(',')}}`;
    active.delete(item);
    return result;
  };
  return encode(value, 0);
}
export function canonicalHash(value: unknown): string {
  const input = value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'hash')) : value;
  return `sha256:${createHash('sha256').update(stableStringify(input), 'utf8').digest('hex')}`;
}

export function validateObject(value: unknown): CltObject { stableStringify(value); return objectSchema.parse(value) as CltObject; }
export function validateDna(value: unknown): Dna { stableStringify(value); return dnaSchema.parse(value); }
export function validateConfig(value: unknown): Config { stableStringify(value); return configSchema.parse(value); }
export function validateExpression(value: unknown): Expression { stableStringify(value); return expressionSchema.parse(value); }
export function createConfig(projectId: string): Config { return validateConfig({ schema_version: '0.1', project_id: projectId }); }
export function createDna(projectId: string, name: string, purpose = ''): Dna {
  return validateDna({ schema_version: '0.1', revision: 1, identity: { project_id: projectId, name, purpose, scope: [], boundaries: [] }, ontology_refs: [], axiom_refs: [], law_refs: [], state_refs: [], transformation_refs: [], objective_refs: [], proof_refs: [], knowledge_refs: [], binding_refs: [], current_evolution_ref: null });
}

/** Creation defaults are explicit unknown/proposed records, never fabricated evidence. */
export function createObject(kind: Kind, objectId: string, name: string, fields: Record<string, unknown> = {}, actor: { type: Provenance['actor_type']; id: string } = { type: 'unknown', id: 'unknown' }): CltObject {
  const now = new Date().toISOString();
  const zeroHash = canonicalHash({});
  const defaults: Record<Kind, Record<string, unknown>> = {
    entity: { type_name: name, attributes: [], relationships: [], identity_keys: [], constraints: [] },
    axiom: { statement: name, scope: [], assumption_kind: 'business', validity_conditions: [], evidence_refs: [], adoption_status: 'proposed' },
    state: { variables: [], initial_constraints: [], observation_bindings: [], time_model: 'unspecified' },
    transformation: { inputs: {}, outputs: {}, preconditions: [], postconditions: [], read_set: [], write_set: [], effects: [], atomicity_requirements: [] },
    objective: { direction: 'satisfy', expression: { op: 'literal', type: 'Bool', value: true }, priority: 0, hard_constraint_refs: [], tradeoff_policy: 'Unspecified; requires owner review', owner: actor.id },
    law: { law_type: 'invariant', scope: [], variables: {}, expression: { op: 'literal', type: 'Bool', value: true }, assumption_refs: [], binding_refs: [], intended_status: 'proposed', verification_refs: [], enforcement_mode: 'documented', effective_revision: 1 },
    knowledge: { domain: [], definitions: [], assumptions: [], proof_refs: [], evidence_refs: [], examples: [], applicability: [], limitations: ['Applicability has not been verified'], license: 'UNLICENSED', version: '0.1.0', visibility: 'local', source_provenance: [] },
    problem: { original_request: name, goal: name, scope: [], known_entities: [], inputs: {}, outputs: {}, assumptions: [], unknowns: [], relevant_knowledge_refs: [], proposed_law_refs: [], acceptance_criteria: [], owner: actor.id, problem_status: 'proposed' },
    proof: { claim: name, subject_refs: [], assumptions: [], method: 'inspection', backend: 'none', backend_version: 'none', input_hashes: {}, artifact_hashes: [], result: 'unknown', checked_at: now, limitations: ['No verification has been performed'], implementation_scope: [], replay_instructions: 'No verification has been performed' },
    decision: { question: name, selected_option: 'Unspecified', considered_options: [], applied_laws: [], explicit_deductions: [], assumptions: [], evidence_refs: [], uncertainties: [], authority: actor.id, execution_event_refs: [] },
    evolution: { parent_refs: [], actor, intent: name, problem_ref: null, state: 'proposed', base_source_ref: null, result_source_ref: null, base_dna_hash: zeroHash, result_dna_hash: null, semantic_changes: [], code_changes: [], affected_refs: [], decisions: [], evidence: [], unresolved: [], approval_refs: [], timestamps: { created_at: now, updated_at: now } },
    binding: { subject_ref: { id: 'UNKNOWN', revision: 1 }, language: 'unknown', relative_path: 'unknown', qualified_symbol: '', signature: '', stable_symbol_id: objectId, source_hash: zeroHash, binding_kind: 'implements', confidence: 0, resolution_status: 'missing' },
  };
  return validateObject({ schema_version: '0.1', id: objectId, kind, revision: 1, name, provenance: { actor_type: actor.type, actor_id: actor.id, created_at: now, source_refs: [] }, dependencies: [], status: { origin: actor.type === 'agent' ? 'agent_proposed' : actor.type === 'human' ? 'human_declared' : 'observed', adoption: 'proposed', evidence: 'unverified', implementation_conformance: 'unknown' }, ...defaults[kind], ...fields });
}

export const eventSchema = z.object({
  schema_version: z.literal('0.1'), event_id: z.string().uuid(), project_id: id, worktree_id: id,
  seq: z.number().int().positive(), timestamp: utc, type: z.string().regex(/^[a-z]+\.[a-z_]+$/),
  actor: z.object({ type: z.enum(['human', 'agent', 'engine', 'import', 'unknown']), id: z.string().min(1) }).strict(),
  correlation_id: z.string().nullable(), payload: z.record(json),
}).strict();
export type CltEvent = z.infer<typeof eventSchema>;
export const apiErrorSchema = z.object({ code: z.string().min(1), message: z.string(), retryable: z.boolean(), details: z.record(json).optional() }).strict();

/** Resolve local references against supplied revisions. Cross-package resolution is explicitly external. */
export function validateReferences(objects: CltObject[], dna?: Dna): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const indexed = new Map<string, CltObject>();
  for (const object of objects) {
    const key = `${object.id}@${object.revision}`;
    if (indexed.has(key)) issues.push({ code: 'DUPLICATE_ID', message: `Duplicate object revision ${key}`, object_id: object.id });
    indexed.set(key, object);
  }
  const walk = (item: unknown, source: string, path: string, historical: boolean): void => {
    if (!item || typeof item !== 'object') return;
    if (Array.isArray(item)) { item.forEach((child, i) => walk(child, source, `${path}[${i}]`, historical)); return; }
    const record = item as Record<string, unknown>;
    if (typeof record.id === 'string' && typeof record.revision === 'number' && !('kind' in record) && Object.keys(record).every(key => ['id', 'revision', 'hash', 'namespace', 'package_version'].includes(key))) {
      const reference = record as unknown as Ref;
      if (historical && !reference.hash) issues.push({ code: 'UNPINNED_REFERENCE', message: `Historical reference ${reference.id} needs a content hash`, object_id: source, path });
      if (reference.namespace) {
        if (!reference.package_version) issues.push({ code: 'UNPINNED_PACKAGE', message: `Cross-project reference ${reference.id} needs package_version`, object_id: source, path });
        return;
      }
      const target = indexed.get(`${reference.id}@${reference.revision}`);
      if (!target) issues.push({ code: 'DANGLING_REFERENCE', message: `Missing ${reference.id}@${reference.revision}`, object_id: source, path });
      else if (reference.hash && canonicalHash(target) !== reference.hash) issues.push({ code: 'HASH_MISMATCH', message: `Hash mismatch for ${reference.id}@${reference.revision}`, object_id: source, path });
      return;
    }
    for (const [key, child] of Object.entries(record)) {
      if (key === 'extensions') continue;
      // Provenance source citations may point outside this project's knowledge graph.
      if (key === 'provenance') continue;
      walk(child, source, path ? `${path}.${key}` : key, historical);
    }
  };
  for (const object of objects) walk(object, object.id, '', object.kind === 'proof' || object.kind === 'decision' || (object.kind === 'evolution' && object.state === 'finalized'));
  if (dna) walk(dna, dna.identity.project_id, 'dna', false);
  return issues;
}

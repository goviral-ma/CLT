import { canonicalHash, kinds, type CltObject } from '@clt/spec';
import { objectReferences } from '@clt/database';
import type { Engine } from './engine.js';

export interface ContextOptions { scope?: string[]; include?: string[] }
const estimate = (value: unknown) => Math.ceil(JSON.stringify(value).length / 4);
const pointer = (object: CltObject) => ({
  id: object.id, revision: object.revision, hash: canonicalHash(object),
  http: `/v1/objects/${encodeURIComponent(object.id)}?revision=${object.revision}`,
  mcp: { tool: 'clt_get_object', arguments: { id: object.id, revision: object.revision } },
});

/** Lexical retrieval and two declared-reference hops. No inferred requirements or model calls. */
export function buildContext(engine: Engine, query: string, maxTokens: number, options: ContextOptions = {}) {
  if (!Number.isSafeInteger(maxTokens) || maxTokens < 64 || maxTokens > 32000) throw new Error('INVALID_BUDGET: max_tokens must be 64..32000');
  const scope = options.scope ?? [], include = options.include ?? [];
  if (include.some(kind => !kinds.includes(kind as typeof kinds[number]))) throw new Error('UNSUPPORTED_FILTER: include accepts canonical record kinds only');
  if (scope.some(item => !item || /[\\*?\0]/.test(item) || item.startsWith('/') || item.split('/').includes('..'))) throw new Error('UNSUPPORTED_FILTER: scope accepts record IDs or relative source paths, with a trailing slash for directories');
  const objects = new Map(engine.objects.map(object => [object.id, object]));
  const adjacency = new Map<string, Set<string>>();
  const link = (a: string, b: string) => { if (!adjacency.has(a)) adjacency.set(a, new Set()); adjacency.get(a)!.add(b); };
  for (const object of engine.objects) {
    for (const ref of objectReferences(object)) { link(object.id, ref.target); link(ref.target, object.id); }
    if (object.kind === 'binding') { link(object.id, 'file:' + object.relative_path); link('file:' + object.relative_path, object.id); }
  }
  const matchesScope = (value: string) => scope.some(item => value === item || item.endsWith('/') && value.startsWith(item));
  const inScope = new Set<string>();
  if (scope.length) {
    for (const object of engine.objects) {
      if (matchesScope(object.id) || (typeof object.scope === 'string' ? [object.scope] : Array.isArray(object.scope) ? object.scope : []).some(value => typeof value === 'string' && matchesScope(value))) inScope.add(object.id);
      if (object.kind === 'binding' && matchesScope(String(object.relative_path))) { inScope.add(object.id); inScope.add(String((object.subject_ref as { id: string }).id)); }
    }
    for (let hop = 0; hop < 2; hop++) for (const id of [...inScope]) for (const next of adjacency.get(id) ?? []) inScope.add(next);
  }
  const mandatory = engine.objects.filter(object => object.kind === 'law' && object.enforcement_mode === 'enforced').sort((a, b) => a.id.localeCompare(b.id));
  const candidates = new Map<string, CltObject>(mandatory.map(object => [object.id, object]));
  const seeds = engine.index.search(query, 100).map(match => objects.get(match.id)!).filter(object => object && (!scope.length || inScope.has(object.id)) && (!include.length || include.includes(object.kind)));
  for (const object of seeds) candidates.set(object.id, object);
  let frontier = seeds.map(object => object.id);
  let graphTruncated = false;
  for (let hop = 0; hop < 2; hop++) {
    const next: string[] = [];
    for (const id of frontier) for (const neighbor of [...adjacency.get(id) ?? []].sort()) {
      const object = objects.get(neighbor);
      if (!object || candidates.has(neighbor) || include.length && !include.includes(object.kind)) continue;
      if (candidates.size >= mandatory.length + 100) { graphTruncated = true; continue; }
      candidates.set(neighbor, object); next.push(neighbor);
    }
    frontier = next;
  }
  const records: Record<string, unknown>[] = [], omitted: ReturnType<typeof pointer>[] = [];
  let size = 0;
  for (const object of candidates.values()) {
    const fields = ['description', 'expression', 'variables', 'dependencies', 'assumption_refs', 'assumptions', 'statement', 'formal_expression', 'adoption_status', 'intended_status', 'enforcement_mode', 'scope', 'subject_ref', 'subject_refs', 'relative_path', 'source_hash', 'binding_kind', 'resolution_status', 'question', 'selected_option', 'explicit_deductions', 'uncertainties', 'evidence_refs', 'unknowns', 'acceptance_criteria', 'intent', 'state', 'unresolved', 'affected_refs', 'decisions', 'evidence', 'result', 'limitations'];
    const compact = {
      id: object.id, revision: object.revision, kind: object.kind, name: object.name,
      ...Object.fromEntries(fields.filter(key => object[key] !== undefined).map(key => [key, object[key]])),
      status: object.status,
      effective_status: object.kind === 'proof' ? engine.evidenceStatus(object) : object.status,
      full_record: pointer(object),
    };
    const cost = estimate(compact);
    if (size + cost > maxTokens) { omitted.push(pointer(object)); continue; }
    size += cost; records.push(compact);
  }
  const mandatoryOverflow = mandatory.some(object => !records.some(record => record.id === object.id));
  const packet = {
    task: query, records, omitted_records: omitted,
    project: engine.projectIdentity(), implementation_profiles: engine.implementationProfiles(),
    applied_scope: { scope, include, mandatory_constraints: 'All enforced laws are considered regardless of filters.', graph_depth: 2, graph_record_limit: 100 },
    index: engine.index.metadata(), analysis: engine.analysisState, validation_issues: engine.diagnostics,
    dna_hash: canonicalHash(engine.dna),
    estimated_tokens: size, token_count_method: 'characters_divided_by_four_estimate',
    budget_scope: 'Compact records only; identity, exact retrieval pointers and safety metadata are reported separately in total_estimated_tokens.',
    max_tokens: maxTokens, truncated: omitted.length > 0 || graphTruncated,
    mandatory_constraints_overflow: mandatoryOverflow,
    requires_more_context: mandatoryOverflow || omitted.length > 0 || graphTruncated || !engine.analysisState.complete || engine.diagnostics.length > 0,
    graph_truncated: graphTruncated,
    retrieval: 'Retrieve full_record/omitted_records with the exact revision, then compare its canonical hash with the supplied hash. Compact fields are not the full record.',
    unknowns: engine.capabilities().limitations, cursor: null,
  };
  const total = estimate(packet);
  return { ...packet, total_estimated_tokens: total, packet_over_budget: total > maxTokens };
}

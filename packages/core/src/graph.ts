import type { CltObject } from '@clt/spec';

export interface GraphEdge { source: string; target: string; type: string; confidence: string }
export interface Graph { nodes: { id: string; label: string; kind: string }[]; edges: GraphEdge[] }
export function buildGraph(objects: CltObject[], files: { path: string; resolved_imports?: string[] }[]): Graph {
  const nodes: Graph['nodes'] = objects.map(o => ({ id: o.id, label: o.name, kind: o.kind }));
  nodes.push(...files.map(f => ({ id: `file:${f.path}`, label: f.path, kind: 'file' })));
  const edges: GraphEdge[] = [];
  for(const file of files)for(const target of file.resolved_imports??[])edges.push({source:`file:${file.path}`,target:`file:${target}`,type:'imports',confidence:'static'});
  for (const o of objects) {
    for (const ref of o.dependencies) edges.push({ source: o.id, target: ref.id, type: 'depends_on', confidence: 'declared' });
    for (const key of ['assumption_refs','subject_refs','evidence_refs','binding_refs','hard_constraint_refs','relevant_knowledge_refs','applied_laws']) {
      const refs = o[key];
      if (Array.isArray(refs)) for (const r of refs) if (r && typeof r.id === 'string') edges.push({ source: o.id, target: r.id, type: key, confidence: 'declared' });
    }
    if (o.kind === 'binding') {
      const subject = o.subject_ref as {id:string};
      if (subject) edges.push({source: subject.id, target: o.id, type:'implements', confidence: String(o.confidence ?? 'declared')});
      if (typeof o.relative_path === 'string') edges.push({source:o.id, target:`file:${o.relative_path}`,type:String(o.binding_kind),confidence:'declared'});
    }
  }
  return { nodes, edges };
}
export function impact(graph: Graph, seeds: string[], maxDepth = 12) {
  const seen = new Set(seeds), direct = new Set<string>(), transitive = new Set<string>();
  let frontier = seeds;
  let depth = 0;
  while (frontier.length && depth < Math.min(Math.max(maxDepth, 0), 32) && seen.size < 10000) {
    const next: string[] = [];
    for (const edge of graph.edges) if (frontier.includes(edge.target) && !seen.has(edge.source)) {
      seen.add(edge.source); next.push(edge.source); (depth === 0 ? direct : transitive).add(edge.source);
    }
    frontier = next; depth++;
  }
  return {changed:seeds,direct:[...direct],transitive:[...transitive],uncertain:[],truncated:frontier.length>0,coverage:'Declared references and conservative file bindings; dynamic runtime dependencies are unknown.'};
}

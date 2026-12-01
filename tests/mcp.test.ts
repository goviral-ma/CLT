import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ProjectStore } from '@clt/core';
import { canonicalHash } from '@clt/spec';

const roots: string[] = [];
const clients: Client[] = [];
afterEach(async () => { for (const client of clients.splice(0)) await client.close(); await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

describe('independent MCP stdio protocol client', () => {
  it('exercises context, problem, evolution, law, decision, actual Z3 verification and immutable finalization', async () => {
    const root = await mkdtemp(join(tmpdir(), 'clt-mcp-')); roots.push(root);
    const store = new ProjectStore(root); await store.initialize();
    await writeFile(join(root, 'policy.ts'), 'export const allowed = (base: boolean, risk: boolean) => base && risk;\n');
    const transport = new StdioClientTransport({ command: process.execPath, args: ['--import', 'tsx', resolve('apps/cli/src/index.ts'), 'mcp', '--path', root], cwd: resolve('.'), stderr: 'pipe' });
    let errors = ''; transport.stderr?.on('data', chunk => { errors += String(chunk); });
    const client = new Client({ name: 'clt-independent-test-client', version: '0.1.0' }); clients.push(client);
    await client.connect(transport);
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const result = await client.callTool({ name, arguments: args });
      const content = result.content as Array<{ type: string; text?: string }>;
      const text = content.find(item => item.type === 'text')?.text ?? '{}';
      if (result.isError) throw new Error(`${name}: ${text}\n${errors}`);
      return JSON.parse(text);
    };
    const tools = (await client.listTools()).tools.map(tool => tool.name);
    expect(tools).toEqual(expect.arrayContaining(['clt_context', 'clt_search', 'clt_get_dna', 'clt_formalize', 'clt_impact', 'clt_begin_evolution', 'clt_update_law', 'clt_record_decision', 'clt_verify', 'clt_finalize_evolution']));
    expect((await call('clt_context', { task: 'Restrict authorization', max_tokens: 1000 })).estimated_tokens).toBeLessThanOrEqual(1000);
    const problem = await call('clt_formalize', { request: 'Additional risk condition must never expand authorization', acceptance: ['The new authorization implies the original authorization'] });
    const dna = await call('clt_get_dna');
    const evolution = await call('clt_begin_evolution', { intent: problem.goal, expected_dna_hash: dna.hash, problem_ref: { id: problem.id, revision: problem.revision, hash: canonicalHash(problem) } });
    expect((await call('clt_impact', { files: ['policy.ts'] })).coverage).toContain('unknown');
    const law = { schema_version: '0.1', kind: 'law', id: 'LAW-restrictive-policy', revision: 1, name: 'Restrictive conjunction preserves authorization', provenance: { actor_type: 'agent', actor_id: 'test-client', created_at: '2026-11-29T12:00:00Z', source_refs: [] }, dependencies: [], law_type: 'invariant', scope: ['authorization'], variables: { base: { type: 'Bool' }, risk: { type: 'Bool' } }, expression: { op: 'implies', args: [{ op: 'and', args: [{ op: 'var', name: 'base' }, { op: 'var', name: 'risk' }] }, { op: 'var', name: 'base' }] }, assumption_refs: [], binding_refs: [], intended_status: 'confirmed', verification_refs: [], enforcement_mode: 'check', effective_revision: 1 };
    await call('clt_update_law', { evolution_id: evolution.id, operation: 'add', object: law, expected_revision: 0 });
    expect((await call('clt_search', { query: 'restrictive' })).items[0].id).toBe(law.id);
    const verified = await call('clt_verify', { evolution_id: evolution.id, subject_refs: [law.id], profile: 'model' });
    expect(verified.results[0].result).toBe('proven_in_model');
    expect(verified.results[0].backend).toContain('z3');
    await call('clt_record_decision', { evolution_id: evolution.id, decision: { question: 'How to preserve the existing authorization set?', selected_option: 'Conjoin the existing predicate with the new risk predicate', considered_options: [], applied_laws: [{ id: law.id, revision: 1, hash: canonicalHash(law) }], explicit_deductions: ['A conjunction implies each original conjunct.'], assumptions: [], evidence_refs: [{ id: verified.results[0].id, revision: verified.results[0].revision, hash: canonicalHash(verified.results[0]) }], uncertainties: ['Risk calibration is not validated by this theorem.'], authority: 'Test fixture request', execution_event_refs: [] } });
    const current = await call('clt_get_object', { id: evolution.id });
    const explanation = await call('clt_explain', { id: evolution.id });
    expect(explanation.finalization.evolution_id).toBe(evolution.id);
    expect(explanation.finalization.can_finalize).toBe(true);
    const finalized = await call('clt_finalize_evolution', { evolution_id: evolution.id, expected_revision: current.revision, unresolved: ['Implementation conformance is unknown.'] });
    expect(finalized.state).toBe('finalized');
    expect((await call('clt_evolution_diff', { evolution_id: evolution.id })).semantic_changes).toHaveLength(2);
    const resources = (await client.listResources()).resources;
    const dnaResource = resources.find(resource => resource.name === 'System DNA')!;
    const resource = await client.readResource({ uri: dnaResource.uri }); expect(resource.contents).toHaveLength(1);
    const malformed = await client.callTool({ name: 'clt_context', arguments: { task: 'hello', max_tokens: -1 } }); expect(malformed.isError).toBe(true);
    const arbitraryCommand = await client.callTool({ name: 'clt_verify', arguments: { command: 'touch /tmp/not-allowed' } }); expect(arbitraryCommand.isError).toBe(true);
    const after = await store.getObject(evolution.id); expect(after?.state).toBe('finalized');
  }, 60000);
});

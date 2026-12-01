import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { canonicalHash, createConfig, createDna, createObject, eventSchema, kinds, parseYaml, stableStringify, stringifyYaml, validateConfig, validateDna, validateExpression, validateObject, validateReferences } from '../packages/spec/src/index.js';

const fixture = (name: string) => readFileSync(new URL(`../specifications/fixtures/${name}`, import.meta.url), 'utf8');

describe('canonical JSON and hashing', () => {
  it('normalizes key order and negative zero while preserving array order', () => {
    expect(stableStringify({ z: -0, a: [{ b: 1, a: 2 }] })).toBe('{"a":[{"a":2,"b":1}],"z":0}');
    expect(canonicalHash({ z: 2, a: 1 })).toBe(canonicalHash({ a: 1, z: 2 }));
    expect(canonicalHash({ a: [1, 2] })).not.toBe(canonicalHash({ a: [2, 1] }));
    expect(canonicalHash({ a: 1, hash: 'ignored' })).toBe(canonicalHash({ a: 1 }));
    expect(canonicalHash({ nested: { hash: 'a' } })).not.toBe(canonicalHash({ nested: { hash: 'b' } }));
  });
  it('rejects non-JSON, unsafe numbers and cycles', () => {
    for (const value of [undefined, Number.NaN, Infinity, 2 ** 54, { x: undefined }, new Date(), 1n]) expect(() => stableStringify(value)).toThrow();
    const cycle: Record<string, unknown> = {}; cycle.self = cycle;
    expect(() => stableStringify(cycle)).toThrow(/cycles/);
  });
  it('preserves Unicode code points rather than conflating distinct strings', () => {
    expect(canonicalHash('\u00e9')).not.toBe(canonicalHash('e\u0301'));
  });
});

describe('safe YAML 1.2', () => {
  it('reads and hashes formatting-independent canonical records', () => {
    const object = validateObject(parseYaml(fixture('valid-law.yaml')));
    expect(object.kind).toBe('law');
    expect(canonicalHash(object)).toBe(canonicalHash(validateObject(parseYaml(stringifyYaml(object)))));
    expect(parseYaml('answer: yes\n')).toEqual({ answer: 'yes' });
  });
  it.each(['invalid-duplicate.yaml', 'invalid-executable.yaml', 'invalid-alias.yaml'])('rejects %s', name => {
    expect(() => parseYaml(fixture(name))).toThrow();
  });
  it('rejects anchors, prototype keys, non-string keys and multiple documents', () => {
    for (const text of ['a: &a 1\n', '__proto__: {}\n', '? [a, b]\n: c\n', 'a: 1\n---\nb: 2\n']) expect(() => parseYaml(text)).toThrow();
  });
  it('bounds input and depth', () => {
    expect(() => parseYaml(`a: ${'x'.repeat(2 * 1024 * 1024)}`)).toThrow(/limit/);
    expect(() => parseYaml('['.repeat(70) + '1' + ']'.repeat(70))).toThrow(/budget/);
  });
});

describe('records and expressions', () => {
  it.each(kinds)('validates and roundtrips %s records with honest proposed defaults', kind => {
    const object = createObject(kind, 'EXAMPLE-001', 'Example');
    expect(validateObject(parseYaml(stringifyYaml(object)))).toEqual(object);
    expect(object.status?.evidence).toBe('unverified');
    expect(object.status?.implementation_conformance).toBe('unknown');
  });
  it('validates the complete checked-in cross-linked record fixture set', () => {
    const records = kinds.map(kind => validateObject(parseYaml(fixture(`records/${kind}.yaml`))));
    expect(validateReferences(records)).toEqual([]);
  });
  it('requires correct envelope, rejects unknown fields and unsupported schema versions', () => {
    const law = validateObject(parseYaml(fixture('valid-law.yaml')));
    for (const patch of [{ schema_version: '9.0' }, { revision: 0 }, { arbitrary: true }, { id: '../../escape' }, { dependencies: [{ id: 'X', revision: -1 }] }]) expect(() => validateObject({ ...law, ...patch })).toThrow();
    const { provenance: _, ...missingProvenance } = law;
    expect(() => validateObject(missingProvenance)).toThrow();
    expect(validateObject({ ...law, extensions: { vendor: { flag: true } } }).extensions).toEqual({ vendor: { flag: true } });
  });
  it('keeps independent evidence, adoption and implementation dimensions', () => {
    const law = createObject('law', 'LAW-X', 'Rule', { status: { adoption: 'proposed', evidence: 'proven_in_model', implementation_conformance: 'unknown' } });
    expect(law.status?.implementation_conformance).toBe('unknown');
    expect(() => validateObject({ ...law, status: { evidence: 'verified' } })).toThrow();
  });
  it('checks literal types, arity and operator allowlist', () => {
    for (const expression of [
      { op: 'literal', type: 'Bool', value: 'true' },
      { op: 'literal', type: 'Rational', value: 0.1 },
      { op: 'literal', type: 'Rational', value: '1/0' },
      { op: 'literal', type: 'Int', value: 1.5 },
      { op: 'literal', type: 'Function', value: 'eval' },
      { op: 'div', args: [{ op: 'literal', type: 'Int', value: 1 }] },
      { op: 'eval', code: 'process.exit()' },
    ]) expect(() => validateExpression(expression)).toThrow();
    expect(validateExpression({ op: 'literal', type: 'Rational', value: '9/10' }).value).toBe('9/10');
    expect(validateExpression({ op: 'literal', type: 'Int', value: '9007199254740993' }).value).toBe('9007199254740993');
  });
  it('validates DNA with every section and defaults local-only configuration', () => {
    const dna = createDna('PROJECT-1', 'Project');
    expect(validateDna(dna)).toEqual(dna);
    const { law_refs: _, ...incomplete } = dna;
    expect(() => validateDna(incomplete)).toThrow();
    expect(createConfig('PROJECT-1').network_opt_in).toBe(false);
    expect(() => validateConfig({ schema_version: '0.1', project_id: 'PROJECT-1', local_access: { host: '0.0.0.0' } })).toThrow();
  });
  it('validates an event envelope without claiming actor authentication', () => {
    const event = { schema_version: '0.1', event_id: '00000000-0000-4000-8000-000000000001', project_id: 'P-1', worktree_id: 'W-1', seq: 1, timestamp: '2026-11-29T12:00:00Z', type: 'law.changed', actor: { type: 'unknown', id: 'unknown' }, correlation_id: null, payload: { object_id: 'LAW-X' } };
    expect(eventSchema.parse(event).actor.type).toBe('unknown');
    expect(() => eventSchema.parse({ ...event, seq: -1 })).toThrow();
  });
});

describe('reference conformance', () => {
  it('resolves exact revisions, rejects duplicate revisions and dangling references', () => {
    const first = createObject('entity', 'ENT-1', 'Resource');
    const second = createObject('entity', 'ENT-2', 'Allocation', { dependencies: [{ id: first.id, revision: 1, hash: canonicalHash(first) }] });
    expect(validateReferences([first, second])).toEqual([]);
    expect(validateReferences([first, first]).map(x => x.code)).toContain('DUPLICATE_ID');
    expect(validateReferences([second]).map(x => x.code)).toContain('DANGLING_REFERENCE');
    expect(validateReferences([first, { ...second, dependencies: [{ id: first.id, revision: 2 }] }]).map(x => x.code)).toContain('DANGLING_REFERENCE');
  });
  it('detects stale hashes and unpinned historical evidence', () => {
    const law = createObject('law', 'LAW-1', 'Rule');
    const proof = createObject('proof', 'PRF-1', 'Evidence', { subject_refs: [{ id: law.id, revision: 1 }] });
    expect(validateReferences([law, proof]).map(x => x.code)).toContain('UNPINNED_REFERENCE');
    proof.subject_refs = [{ id: law.id, revision: 1, hash: canonicalHash(law) }];
    expect(validateReferences([law, proof])).toEqual([]);
    expect(validateReferences([{ ...law, name: 'Changed' }, proof]).map(x => x.code)).toContain('HASH_MISMATCH');
  });
  it('requires package versions on external references', () => {
    const object = createObject('entity', 'ENT-1', 'Resource', { dependencies: [{ id: 'KNW-1', revision: 1, namespace: 'math' }] });
    expect(validateReferences([object]).map(x => x.code)).toContain('UNPINNED_PACKAGE');
  });
});

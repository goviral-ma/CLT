import React from 'react';

type Data = Record<string, unknown>;
const data = (value: unknown): Data => value && typeof value === 'object' && !Array.isArray(value) ? value as Data : {};
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];

export function EvidenceSummary({ record, files, onSelect }: { record: Data; files: { path: string; hash: string }[]; onSelect: (id: string) => void }) {
  const status = data(record.effective_status), ext = data(record.extensions);
  const historical = typeof record.result === 'string' ? record.result : 'unknown';
  const current = String(status.evidence || 'unverified');
  const assumptions = list(record.assumptions).length;
  const descriptions: Record<string, string> = {
    proven_in_model: `Model property established under ${assumptions} referenced assumptions and the encoded input domains. Implementation not verified.`,
    evaluated: 'The model was evaluated at the supplied inputs. Your implementation was not executed by this check.',
    counterexample: 'The encoded model admits a counterexample. Inspect its values and assumptions; this is not automatically an implementation defect.',
    inconsistent_assumptions: 'The encoded assumptions cannot all hold together. No property has been established.',
    tested: 'Declared implementation tests passed for their pinned inputs and exercised cases. This does not establish universal source equivalence.',
    passed: 'Declared implementation tests passed for the recorded scope. Inspect whether the profile is still available and current.',
    failed: record.method === 'test' ? 'Declared implementation tests failed. Inspect the captured output and independent requirement. This is separate from a model counterexample.' : 'This check failed. Inspect its recorded diagnostics before relying on the rule.',
    timeout: 'The check exceeded its time limit. No passing evidence was established.',
    missing_runner: 'The reviewed test executable is unavailable. Restore the replay dependency and rerun.',
    launch_failed: 'The reviewed test process could not start. This is not passing evidence.',
    output_limit: 'The test exceeded its output limit and was terminated. Inspect the bounded artifact; no pass was recorded.',
    input_changed: 'Inputs changed while the test ran. Review the new inputs and rerun before relying on it.',
    unsupported: 'This check requires semantics or an adapter that is not supported. No passing result was established.',
    unknown: 'This check did not establish the claim. Review the missing inputs and limitations.',
    invalid: 'The supplied model or inputs are invalid. Correct the recorded diagnostics and rerun.',
    unverified: 'This evidence has no matching engine verification receipt. Its declared result is not an authenticated check.',
  };
  const changed = Object.entries(data(ext.source_inputs)).map(([path, before]) => ({ path, before: String(before), after: files.find(file => file.path === path)?.hash || 'Missing from current scan' })).filter(item => item.before !== item.after);
  return <section className="evidence-explanation" aria-label="What this evidence establishes">
    <h3>What this establishes</h3><p>{current === 'stale' ? 'This check needs rerunning because its inputs or replay policy changed. The historical result is retained below.' : descriptions[current] || 'Inspect the result and its declared scope before relying on it.'}</p>
    {current === 'stale' && <p><strong>Historical result:</strong> {historical.replaceAll('_', ' ')}. {descriptions[historical]}</p>}
    {list(status.stale_reasons).length > 0 && <ul className="limitation-list">{list(status.stale_reasons).map((reason, index) => <li key={index}>{String(reason)}</li>)}</ul>}
    {changed.length > 0 && <details><summary>Exact changed source inputs ({changed.length})</summary>{changed.map(item => <div key={item.path}><button className="text-button" onClick={() => onSelect('file:' + item.path)}>{item.path}</button><pre>{`Checked: ${item.before}\nCurrent: ${item.after}`}</pre></div>)}</details>}
    <details><summary>Technical result and scope</summary><pre>{JSON.stringify({ historical_result: record.result, effective_status: status, assumptions: record.assumptions, model_inputs: ext.inputs, source_inputs: ext.source_inputs, object_inputs: ext.object_inputs, result: ext.result, implementation_test: ext.implementation_test, artifact_hashes: record.artifact_hashes }, null, 2)}</pre></details>
  </section>;
}

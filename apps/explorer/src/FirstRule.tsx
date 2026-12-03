import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, CircleAlert, FileCode2, LoaderCircle, Play, X } from 'lucide-react';
import type { RuleCaptureInput } from '../../../packages/core/src/rule-capture';
import './FirstRule.css';

interface RecordItem { id: string; kind: string; name: string; revision: number; record_hash?: string; result?: unknown; checked_at?:string; extensions?: Record<string, unknown>; variables?: Record<string, unknown>; effective_status?: Record<string, unknown> }
export interface RuleWorkspace {
  project: { id: string; root: string; worktree_id: string; name: string };
  dna_hash: string;
  files: { path: string; hash: string; parse_status: string }[];
  objects: RecordItem[];
}
interface Draft { step: number; name: string; requirement: string; assumptions: string; unknowns: string; path: string; model: string; origin: RuleCaptureInput['origin']; adoption: RuleCaptureInput['adoption']; saved?: { problem: string; law?: string }; inputs: Record<string, string> }
const empty = (): Draft => ({ step: 0, name: '', requirement: '', assumptions: '', unknowns: '', path: '', model: '', origin: 'human_declared', adoption: 'proposed', inputs: {} });
const lines = (value: string) => value.split('\n').map(line => line.trim()).filter(Boolean);
const steps = ['Choose a focus', 'Describe the rule', 'Review & save', 'Run a check', 'Observe a change'];
const pricing = {
  variables: { days: { type: 'Int', minimum: 1 }, rate: { type: 'Rational', minimum: 0 } },
  expression: { op: 'if', args: [{ op: 'gt', args: [{ op: 'var', name: 'days' }, { op: 'literal', type: 'Int', value: 7 }] }, { op: 'mul', args: [{ op: 'literal', type: 'Rational', value: '9/10' }, { op: 'var', name: 'days' }, { op: 'var', name: 'rate' }] }, { op: 'mul', args: [{ op: 'var', name: 'days' }, { op: 'var', name: 'rate' }] }] },
};
function readDraft(key: string): Draft {
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null') as Draft | null;
    if (!value || !Number.isInteger(value.step) || value.step < 0 || value.step > 4 || !['name', 'requirement', 'assumptions', 'unknowns', 'path', 'model'].every(field => typeof value[field as keyof Draft] === 'string') || !['human_declared', 'observed', 'agent_proposed'].includes(value.origin) || !['proposed', 'confirmed'].includes(value.adoption)) return empty();
    return { ...empty(), ...value, inputs: value.inputs && typeof value.inputs === 'object' ? Object.fromEntries(Object.entries(value.inputs).filter(([, input]) => typeof input === 'string')) : {} };
  } catch { return empty(); }
}

export function FirstRule({ workspace, live, post, refresh, onSelect, onClose }: {
  workspace: RuleWorkspace; live: boolean;
  post: <T>(path: string, body: unknown) => Promise<T>;
  refresh: () => Promise<unknown>; onSelect: (id: string) => void; onClose: () => void;
}) {
  const key = `clt-first-rule-v1:${workspace.project.id}:${workspace.project.root}`;
  const [draft, setDraft] = useState(() => readDraft(key));
  const [reviewed, setReviewed] = useState<RuleCaptureInput | null>(null);
  const [error, setError] = useState('');
  const [storageError, setStorageError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [evaluateInputs, setEvaluateInputs] = useState(() => Object.keys(draft.inputs).length > 0);
  const [result, setResult] = useState<RecordItem | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const patch = (value: Partial<Draft>) => { setDraft(previous => ({ ...previous, ...value })); setError(''); };
  useEffect(() => { dialog.current?.showModal(); return () => dialog.current?.close(); }, []);
  useEffect(() => { heading.current?.focus(); }, [draft.step]);
  useEffect(() => { try { localStorage.setItem(key, JSON.stringify(draft)); setStorageError(false); } catch { setStorageError(true); } }, [draft, key]);
  const source = workspace.files.find(file => file.path === draft.path);
  const law = workspace.objects.find(object => object.id === draft.saved?.law);
  const latestEvidence = [...workspace.objects].sort((a,b)=>(b.checked_at||'').localeCompare(a.checked_at||'')).find(object => object.kind === 'proof' && Array.isArray((object as unknown as { subject_refs?: unknown }).subject_refs) && ((object as unknown as { subject_refs: { id: string }[] }).subject_refs).some(ref => ref.id === law?.id));
  const evidence = workspace.objects.find(object=>object.id===result?.id) || latestEvidence || result;
  const duplicates = workspace.objects.filter(object => ['law', 'problem', 'knowledge'].includes(object.kind) && draft.name.trim() && object.name.toLowerCase().includes(draft.name.trim().toLowerCase()));
  const review = () => {
    try {
      if (!draft.name.trim() || !draft.requirement.trim()) throw new Error('Give this rule a name and state what must stay true.');
      if (draft.path && (!source || !source.hash)) throw new Error('The selected source is unavailable. Choose a currently scanned file.');
      const model = draft.model.trim() ? JSON.parse(draft.model) as RuleCaptureInput['model'] : undefined;
      setReviewed({ project: { id: workspace.project.id, root: workspace.project.root, worktree_id: workspace.project.worktree_id }, expected_dna_hash: workspace.dna_hash, name: draft.name.trim(), requirement: draft.requirement.trim(), origin: draft.origin, adoption: draft.origin === 'human_declared' ? draft.adoption : 'proposed', assumptions: lines(draft.assumptions), unknowns: lines(draft.unknowns), ...(source ? { source: { path: source.path, hash: source.hash } } : {}), ...(model ? { model } : {}) });
      patch({ step: 2 });
    } catch (cause) { setError((cause as Error).message); }
  };
  const save = async () => {
    if (!reviewed || busy || !live) return;
    setBusy(true); setError('');
    try {
      const response = await post<{ records: RecordItem[] }>('/v1/rules/capture', reviewed);
      patch({ step: 3, saved: { problem: response.records.find(record => record.kind === 'problem')!.id, law: response.records.find(record => record.kind === 'law')?.id } });
      await refresh();
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  };
  const check = async () => {
    if (!law || busy || !live) return;
    setBusy(true); setError('');
    try {
      if(evaluateInputs && Object.keys(law.variables || {}).some(name=>!draft.inputs[name]?.trim()))throw new Error('Supply a value for each declared input, or turn off explicit evaluation to check a model property.');
      const inputs = evaluateInputs && Object.keys(draft.inputs).length ? Object.fromEntries(Object.entries(draft.inputs).filter(([, value]) => value.trim()).map(([name, value]) => [name, (law.variables?.[name] as {type?:string}|undefined)?.type==='Bool' ? value === 'true' ? true : value === 'false' ? false : value : value])) : undefined;
      const records = await post<RecordItem[]>('/v1/verify', { subject_refs: [{ id: law.id, revision: law.revision, hash: law.record_hash }], ...(inputs && Object.keys(inputs).length ? { inputs, profile: 'evaluate' } : { profile: 'model' }) });
      setResult(records[0] || null); await refresh();
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  };
  const inspect = (id: string) => { onSelect(id); onClose(); };
  return <dialog ref={dialog} className="first-rule" aria-labelledby="first-rule-title" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <header><div><span className="eyebrow">ONE RULE · YOUR PROJECT</span><h2 id="first-rule-title">Your first useful rule</h2></div><button className="icon-button" autoFocus aria-label="Pause first-rule workflow" disabled={busy} onClick={onClose}><X size={20}/></button></header>
    <div className="first-rule-project"><strong>{workspace.project.name}</strong><span>{live ? 'Connected to local engine' : 'Cached view · reconnect to save or check'}</span><code>{workspace.project.root}</code></div>
    <ol className="first-rule-steps" aria-label="Workflow steps">{steps.map((step, index) => <li key={step} aria-current={draft.step === index ? 'step' : undefined}><span>{index + 1}</span>{step}</li>)}</ol>
    <div className="first-rule-body"><h3 ref={heading} tabIndex={-1}>{steps[draft.step]}</h3>
      {storageError && <p className="notice warning-notice" role="status">Browser storage is unavailable. This draft can stay open, but will not survive closing the workflow.</p>}
      {draft.step === 0 && <><p>Start with one feature, rule, or calculation. You can enter it manually and work entirely offline.</p><label htmlFor="rule-source">Where is it implemented? <span className="muted">Optional</span></label><select id="rule-source" value={draft.path} onChange={event => patch({ path: event.target.value })}><option value="">Source is not known yet</option>{workspace.files.filter(file => file.hash).map(file => <option key={file.path} value={file.path}>{file.path}</option>)}</select><p className="input-hint">Selecting a file records an observation. The implemented symbol and correspondence still need review.</p><p>Already have a rule? Close this panel and search System or Knowledge to reuse it. Work with agent is available from the sidebar when a desktop adapter is connected.</p></>}
      {draft.step === 1 && <><label htmlFor="rule-name">Name this feature or rule</label><input id="rule-name" maxLength={200} value={draft.name} onChange={event => patch({ name: event.target.value })} placeholder="For example: long-duration pricing"/><label htmlFor="rule-requirement">What must stay true?</label><textarea id="rule-requirement" rows={3} maxLength={10000} value={draft.requirement} onChange={event => patch({ requirement: event.target.value })} placeholder="State the expected behavior and any boundary conventions."/><label htmlFor="rule-origin">What is the basis for this statement?</label><select id="rule-origin" value={draft.origin} onChange={event => patch({ origin: event.target.value as Draft['origin'], adoption: 'proposed' })}><option value="human_declared">A requirement I am stating</option><option value="observed">Behavior observed in source</option><option value="agent_proposed">An agent's suggestion</option></select>{draft.origin === 'human_declared' && <label className="first-rule-confirm"><input type="checkbox" checked={draft.adoption === 'confirmed'} onChange={event => patch({ adoption: event.target.checked ? 'confirmed' : 'proposed' })}/>I confirm this requirement within this scope. This does not establish correctness or authorize protected changes.</label>}<label htmlFor="rule-assumptions">Under which assumptions? <span className="muted">One per line</span></label><textarea id="rule-assumptions" rows={2} value={draft.assumptions} maxLength={10000} onChange={event => patch({ assumptions: event.target.value })}/><p className="input-hint">Text assumptions are preserved. A conditional proof needs their formal encoding; a description alone is not a solver assumption.</p><label htmlFor="rule-unknowns">What still needs answering? <span className="muted">One per line</span></label><textarea id="rule-unknowns" rows={2} value={draft.unknowns} maxLength={10000} onChange={event => patch({ unknowns: event.target.value })}/><details><summary>How can it be checked? Optional formal model</summary><p>Without a model, CLT captures a proposed problem and its missing information. No automatic translation or proof is claimed.</p><button className="button secondary" onClick={() => { if (draft.model.trim()) { setError('Clear the current model before loading the pricing example.'); return; } patch({ model: JSON.stringify(pricing, null, 2), inputs: { days: '7', rate: '100' } }); setEvaluateInputs(true); }}>Load the pricing example model</button><p className="input-hint">Example only: 10% off strictly after 7 days; positive integer days, nonnegative rate, exact unrounded quote. Review whether this applies to your stated requirement.</p><label htmlFor="rule-model">Variables and expression (JSON)</label><textarea id="rule-model" className="mono" rows={10} value={draft.model} onChange={event => patch({ model: event.target.value })} spellCheck={false}/></details></>}
      {draft.step === 2 && <>{!reviewed ? <><p>Your draft is saved. Refresh the review to pin the current source and project knowledge before saving.</p><button className="button secondary" onClick={review}>Refresh review</button></> : <><dl className="first-rule-review"><dt>Rule</dt><dd>{reviewed.name}</dd><dt>Requirement</dt><dd>{reviewed.requirement}</dd><dt>Basis / adoption</dt><dd>{reviewed.origin.replaceAll('_', ' ')} / {reviewed.adoption}</dd><dt>Source</dt><dd><code>{reviewed.source?.path || 'Unknown'}</code></dd><dt>Assumptions</dt><dd>{reviewed.assumptions.join('; ') || 'No additional assumptions declared. Review model variable domains separately.'}</dd><dt>Unknowns</dt><dd>{reviewed.unknowns.join('; ') || 'Implementation correspondence remains unchecked.'}</dd></dl><p>Saving creates validated canonical records together. Evidence stays unverified until a check runs. Your local draft remains available when you pause.</p><details><summary>Exact inputs and proposed model</summary><pre>{JSON.stringify(reviewed, null, 2)}</pre></details>{reviewed.expected_dna_hash !== workspace.dna_hash || reviewed.source && reviewed.source.hash !== source?.hash ? <p className="notice warning-notice">Inputs changed since review. Return to editing, then review the current inputs.</p> : null}</>}{duplicates.length > 0 && <div className="notice warning-notice"><div><strong>Possible existing knowledge</strong>{duplicates.map(record => <button className="text-button" key={record.id} onClick={() => inspect(record.id)}>{record.name} · {record.id}</button>)}</div></div>}</>}
      {draft.step === 3 && <><p><Check size={16}/> Your reviewed records were saved locally. Adoption, model evidence, and implementation correspondence remain separate.</p>{law ? <><p>Run a supported model check, or supply exact values to evaluate the calculation. For the example, try days 7 and 8 with rate 100.</p><label className="first-rule-confirm"><input type="checkbox" checked={evaluateInputs} onChange={event => setEvaluateInputs(event.target.checked)}/>Evaluate the model at explicit inputs</label>{evaluateInputs && <div className="first-rule-inputs">{Object.keys(law.variables || {}).map(name => <label key={name}>{name}<input aria-label={`Evaluation value for ${name}`} value={draft.inputs[name] || ''} placeholder="Exact value" onChange={event => patch({ inputs: { ...draft.inputs, [name]: event.target.value } })}/></label>)}</div>}<button className="button primary" disabled={!live || busy} onClick={() => { void check(); }}>{busy ? <LoaderCircle size={16} className="spin"/> : <Play size={16}/>}Run supported check</button>{evidence && <div className="first-rule-result" role="status"><strong>{String(evidence.effective_status?.evidence || evidence.result || 'unknown').replaceAll('_', ' ')}</strong><p>{evidence.result === 'evaluated' ? 'The encoded calculation was evaluated at the supplied inputs. This does not execute your implementation.' : 'This result concerns the encoded model and declared assumptions. Implementation correspondence is unknown.'}</p><pre>{JSON.stringify(evidence.extensions?.result || evidence.result, null, 2)}</pre><button className="text-button" onClick={() => inspect(evidence.id)}>Inspect evidence and its exact inputs<ArrowRight size={14}/></button></div>}</> : <p>No formal model was supplied. The saved problem records the requirement and unknowns. Add a supported model through a proposed revision or with your agent when ready.</p>}{draft.saved && !workspace.objects.some(object=>object.id===draft.saved!.problem) && <p className="notice warning-notice">The saved problem is not in this snapshot. Reconnect or inspect history before relying on it.</p>}{draft.saved && <button className="text-button" onClick={() => inspect(draft.saved!.law || draft.saved!.problem)}>Inspect saved record<ArrowRight size={14}/></button>}</>}
      {draft.step === 4 && <><FileCode2 size={25}/><p>Make a small, reversible edit in your usual editor to the selected source file. CLT watches saved changes while the engine is running.</p><p>Open the previous evidence record. It should explain which input changed and retain the historical result. Rerun a scoped check to assess the new input.</p><p className="notice warning-notice">A stale warning identifies changed inputs. Detecting an implementation bug requires an implementation test against an independently reviewed requirement. A model check alone cannot do that.</p>{draft.saved && <button className="button secondary" onClick={() => inspect(evidence?.id || draft.saved!.law || draft.saved!.problem)}>Inspect current evidence and records</button>}<button className="text-button" onClick={()=>{setDraft(empty());setReviewed(null);setResult(null);setError('');}}>Start another rule</button><p className="input-hint">CLT does not edit your source as part of this workflow. Resume this panel whenever you need the next step.</p></>}
      {error && <div className="notice warning-notice" role="alert"><CircleAlert size={17}/>{error}</div>}
    </div>
    <footer><button className="button secondary" disabled={busy || draft.step === 0 || !!draft.saved} onClick={() => patch({ step: draft.step - 1 })}><ArrowLeft size={15}/>Back</button><span>Step {draft.step + 1} of {steps.length}</span>{draft.step === 2 ? <button className="button primary" disabled={busy || !live || !reviewed || reviewed.expected_dna_hash !== workspace.dna_hash || !!(reviewed.source && reviewed.source.hash !== source?.hash)} onClick={() => { void save(); }}>{busy ? <LoaderCircle size={15} className="spin"/> : <Check size={15}/>}Save reviewed records</button> : draft.step === 4 ? <button className="button primary" onClick={onClose}>Close workflow</button> : <button className="button primary" disabled={busy} onClick={() => draft.step === 1 ? review() : patch({ step: draft.step + 1 })}>{draft.step === 1 ? 'Review inputs' : 'Next'}<ArrowRight size={15}/></button>}</footer>
  </dialog>;
}

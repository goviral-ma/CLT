import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, BookOpen, Check, CheckCircle2, CircleAlert, Copy, FileCode2, Folder, GitBranch, LoaderCircle, MessageSquare, RefreshCw, ShieldCheck, X } from 'lucide-react';
import type { AgentHandoffApi, AgentHandoffInput, AgentWorkspace } from '../contracts';
import './AgentHandoff.css';
import { CltGuideButton } from './Guide';

declare global { interface Window { cltAgent?: AgentHandoffApi } }
const message = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);

export function AgentHandoff({ api }: { api: AgentHandoffApi }) {
  const [workspace, setWorkspace] = useState<AgentWorkspace | null>(null);
  const [clientId, setClientId] = useState<AgentHandoffInput['clientId']>('codex');
  const [mode, setMode] = useState<AgentHandoffInput['mode']>('discover');
  const [request, setRequest] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [prompt, setPrompt] = useState('');
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const generation = useRef(0);
  const id = useId();
  const input = useMemo<AgentHandoffInput>(() => ({ clientId, mode, request: request.trim() }), [clientId, mode, request]);
  const valid = mode === 'discover' || Boolean(input.request);
  const client = workspace?.applications.find(item => item.id === clientId);

  const refresh = useCallback(async () => {
    const current = ++generation.current;
    setLoading(true); setError(''); setStatus('');
    try {
      const next = await api.getWorkspace();
      if (current !== generation.current) return;
      setWorkspace(next);
      setClientId(previous => {
        const selected = next.applications.find(item => item.id === previous);
        if (selected?.installed && selected.configured) return previous;
        return next.applications.find(item => item.installed && item.configured)?.id || next.applications.find(item => item.installed)?.id || previous;
      });
    } catch (cause) { if (current === generation.current) setError(message(cause)); }
    finally { if (current === generation.current) setLoading(false); }
  }, [api]);
  useEffect(() => { void refresh(); return () => { generation.current++; }; }, [refresh]);
  useEffect(() => {
    setPrompt(''); setPreviewError(''); setStatus('');
    if (!workspace || !valid) { setPreviewing(false); return; }
    let cancelled = false;
    setPreviewing(true);
    const timer = setTimeout(() => {
      void api.preview(input).then(result => { if (!cancelled) setPrompt(result.prompt); })
        .catch(cause => { if (!cancelled) setPreviewError(message(cause)); })
        .finally(() => { if (!cancelled) setPreviewing(false); });
    }, 180);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [api, input, valid, workspace]);
  const act = async (action: 'copy' | 'open') => {
    if (busy || !prompt || previewing) return;
    setBusy(action); setError(''); setStatus('');
    try { const result = await api[action](input); setStatus(result.message); }
    catch (cause) { setError(message(cause)); }
    finally { setBusy(''); }
  };

  if (!workspace) return <div className="clt-agent-loading" role="status">{loading ? <><LoaderCircle className="clt-agent-spin" size={24}/><p>Checking your project and installed agents…</p></> : <><CircleAlert size={24}/><p>{error || 'Project information could not be loaded.'}</p><button className="clt-agent-button" onClick={() => { void refresh(); }}><RefreshCw size={15}/>Try again</button></>}</div>;
  return <div className="clt-agent-workspace">
    <div className="clt-agent-project"><span className="clt-agent-folder"><Folder size={21}/></span><div><strong>{workspace.project.name}</strong><span title={workspace.project.path}>{workspace.project.path}</span></div><button className="clt-agent-icon" aria-label="Refresh agent availability and project status" disabled={loading || !!busy} onClick={() => { void refresh(); }}><RefreshCw size={16} className={loading ? 'clt-agent-spin' : ''}/></button></div>
    <div className="clt-agent-flow" aria-label="How CLT and your agent work together"><div><FileCode2 size={17}/><strong>Saved source</strong><span>{workspace.capabilities.watchedFiles} indexed files</span></div><span aria-hidden="true">→</span><div><BookOpen size={17}/><strong>Agent proposals</strong><span>{workspace.capabilities.laws} recorded laws</span></div><span aria-hidden="true">→</span><div><ShieldCheck size={17}/><strong>Evidence & history</strong><span>{workspace.capabilities.bindings} source bindings</span></div></div>
    <p className="clt-agent-explanation">CLT {workspace.engine === 'running' ? 'is monitoring saved changes' : 'starts monitoring when the agent is opened'}. Your agent reads the project and proposes rules and equations with source references. CLT preserves those records and checks the models it supports.</p>
    <CltGuideButton label="New to CLT? Read the guide"/><div className="clt-agent-modes" role="group" aria-label="Agent task"><button className={mode === 'discover' ? 'clt-agent-selected' : ''} aria-pressed={mode === 'discover'} disabled={!!busy} onClick={() => setMode('discover')}><BookOpen size={17}/><span><strong>Discover laws & equations</strong><small>Understand the existing project</small></span>{mode === 'discover' && <Check size={16}/>}</button><button className={mode === 'change' ? 'clt-agent-selected' : ''} aria-pressed={mode === 'change'} disabled={!!busy} onClick={() => setMode('change')}><MessageSquare size={17}/><span><strong>Ask for a change</strong><small>Keep source and formal records aligned</small></span>{mode === 'change' && <Check size={16}/>}</button></div>
    <label className="clt-agent-label" htmlFor={id + '-request'}>{mode === 'discover' ? 'Focus the discovery (optional)' : 'What would you like to change?'}</label>
    <textarea id={id + '-request'} className="clt-agent-task" rows={3} maxLength={4000} disabled={!!busy} value={request} onChange={event => setRequest(event.target.value)} placeholder={mode === 'discover' ? 'For example: pricing formulas, access rules, and their assumptions…' : 'Describe the behavior you want and how you will know it works…'}/>
    <label className="clt-agent-label" htmlFor={id + '-client'}>Continue in</label>
    <select id={id + '-client'} className="clt-agent-select" value={clientId} disabled={!!busy || loading} onChange={event => setClientId(event.target.value as AgentHandoffInput['clientId'])}>{workspace.applications.map(item => <option key={item.id} value={item.id}>{item.name}{!item.installed ? ' · Not installed' : !item.configured ? ' · MCP setup needed' : ' · MCP entry saved'}</option>)}</select>
    {client && <p className="clt-agent-client-detail">{client.detail}</p>}
    {client && !client.configured && <div className="clt-agent-notice clt-agent-warning"><CircleAlert size={16}/><span>Set up CLT for {client.name} in <strong>Agents & MCP</strong> before opening it from here. You can still copy the instructions.</span></div>}
    <details className="clt-agent-preview"><summary>{previewing ? <LoaderCircle size={15} className="clt-agent-spin"/> : <GitBranch size={15}/>}Review agent instructions<span>{previewing ? 'Preparing…' : !valid ? 'Add a task first' : 'Project scoped'}</span></summary>{prompt ? <textarea aria-label="Generated agent instructions" value={prompt} readOnly rows={11}/> : <p>{previewError || (valid ? 'Preparing the CLT workflow for this project…' : 'Describe your requested change to prepare the instructions.')}</p>}</details>
    {previewError && <div className="clt-agent-notice clt-agent-warning" role="alert"><CircleAlert size={16}/><span>{previewError}</span></div>}
    {error && <div className="clt-agent-notice clt-agent-warning" role="alert"><CircleAlert size={16}/><span>{error}</span></div>}
    {status && <div className="clt-agent-notice" role="status"><CheckCircle2 size={16}/><span>{status}</span></div>}
    <div className="clt-agent-actions"><button className="clt-agent-button" disabled={!!busy || loading || !prompt || previewing} onClick={() => { void act('copy'); }}>{busy === 'copy' ? <LoaderCircle size={16} className="clt-agent-spin"/> : <Copy size={16}/>}Copy instructions</button><button className="clt-agent-button clt-agent-primary" disabled={!!busy || loading || !prompt || previewing || !client?.installed || !client.configured} onClick={() => { void act('open'); }}>{busy === 'open' ? <LoaderCircle size={16} className="clt-agent-spin"/> : <ArrowUpRight size={17}/>}Open {client?.name || 'agent'}</button></div>
    <p className="clt-agent-footnote">Review and send the task in your agent app. Opening an app does not send a message or copy to the clipboard. Saved files sync while the engine runs; discovering a candidate equation does not prove it correct.</p>
  </div>;
}

export function AgentHandoffDialog({ api, onClose }: { api: AgentHandoffApi; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => { const dialog = ref.current; dialog?.showModal(); return () => dialog?.close(); }, []);
  return <dialog ref={ref} className="clt-agent-dialog" aria-labelledby={titleId} onCancel={event => { event.preventDefault(); onClose(); }}><div className="clt-agent-heading"><div><span>PROJECT → AGENT → CLT</span><h2 id={titleId}>Work with an agent</h2></div><button autoFocus className="clt-agent-icon" aria-label="Close agent handoff" onClick={onClose}><X size={20}/></button></div><AgentHandoff api={api}/></dialog>;
}

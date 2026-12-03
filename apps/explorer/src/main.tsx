import React, { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Activity, ArrowUpRight, BookOpen, Box, Braces, Check, ChevronDown, ChevronRight, CircleAlert, Clock3, Code2, Command, Copy, FileCode2, Fingerprint, GitBranch, GitCompareArrows, History, Layers3, Link2, LoaderCircle, LockKeyhole, Moon, Network, PanelRightClose, Play, RefreshCw, Search, Settings2, ShieldCheck, Sun, Terminal, X } from 'lucide-react';
import { stringify as yamlStringify } from 'yaml';
import { EvidenceSummary } from './EvidenceSummary';
import { FirstRule } from './FirstRule';
import { EvolutionCompletion, type EvolutionReadiness } from './EvolutionCompletion';
import './styles.css';
import { AgentHandoffDialog } from '../../desktop/src/renderer/AgentHandoff';
import { CltGuideButton } from '../../desktop/src/renderer/Guide';
import { BrandLogo } from '../../desktop/src/renderer/BrandLogo';

type Data = Record<string, unknown>;
interface RecordItem extends Data { id: string; kind: string; name: string; revision: number; description?: string; dependencies: { id: string; revision: number }[]; status?: Data; effective_status?: Data; provenance?: { actor_type: string; actor_id: string; created_at: string } }
interface SourceFile { path: string; language: string; parse_status: string; hash: string; size: number; symbols: { name: string; line: number; signature: string }[]; diagnostics: string[] }
interface GraphNode { id: string; label: string; kind: string }
interface GraphEdge { source: string; target: string; type: string; confidence: string }
interface TestProfile {id:string;name:string;hash:string;subject_ids:string[];source_paths:string[];required:boolean}
interface Snapshot { implementation_profiles?:TestProfile[]; project: { id: string; name: string; root: string; worktree_id: string }; analysis?: {complete:boolean;generation:number;reason:string|null}; dna: Data & { revision: number; identity: { purpose: string; scope: string[]; boundaries: string[] } }; dna_hash: string; objects: RecordItem[]; files: SourceFile[]; graph: { nodes: GraphNode[]; edges: GraphEdge[] }; git: Data; diagnostics: string[]; last_seq: number; capabilities: { languages: string[]; verification: string[]; limitations: string[] } }
interface EventItem { event_id: string; seq: number; timestamp: string; type: string; actor: { type: string; id: string }; correlation_id: string | null; payload: Data }
type View = 'system' | 'activity' | 'evolution' | 'knowledge';
type Connection = 'connecting' | 'live' | 'disconnected';
declare global { interface Window { acquireVsCodeApi?: () => { postMessage: (message: unknown) => void } } }
const vscode = window.acquireVsCodeApi?.();
const pendingRequests = new Map<string, { resolve: (response: { status: number; body: unknown }) => void; reject: (cause: Error) => void; timeout: ReturnType<typeof setTimeout> }>();
if (vscode) window.addEventListener('message', message => {
  const data = message.data as { type?: string; id?: string; status?: number; body?: unknown };
  if (data.type !== 'clt.response' || !data.id) return;
  const request = pendingRequests.get(data.id);
  if (!request) return;
  clearTimeout(request.timeout); pendingRequests.delete(data.id);
  request.resolve({ status: data.status || 500, body: data.body });
});
const nav = [{ id: 'system', label: 'System', icon: Network }, { id: 'activity', label: 'Activity', icon: Activity }, { id: 'evolution', label: 'Evolution', icon: History }, { id: 'knowledge', label: 'Knowledge', icon: BookOpen }] as const;
const labels: Record<string, string> = { entity: 'Entity', axiom: 'Assumption', law: 'Law', state: 'State', transformation: 'Transformation', objective: 'Objective', knowledge: 'Knowledge', problem: 'Problem', proof: 'Evidence', decision: 'Decision', evolution: 'Evolution', binding: 'Source binding', file: 'Source file' };
const asData = (value: unknown): Data => value && typeof value === 'object' && !Array.isArray(value) ? value as Data : {};
const asList = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const text = (value: unknown): string => typeof value === 'string' ? value : value === undefined || value === null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
const human = (value: unknown): string => text(value).replaceAll('_', ' ');
const shortId = (value: string): string => value.length > 23 ? value.slice(0, 16) + '…' + value.slice(-5) : value;
const time = (value: string): string => Number.isNaN(Date.parse(value)) ? value : new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(value));
const date = (value: string): string => Number.isNaN(Date.parse(value)) ? value : new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(value));

async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  if (vscode) {
    const id = crypto.randomUUID();
    const response = await new Promise<{ status: number; body: unknown }>((resolve, reject) => {
      const timeout = setTimeout(() => { pendingRequests.delete(id); reject(new Error('The editor bridge did not respond. Reopen Explorer to reconnect.')); }, 30000);
      pendingRequests.set(id, { resolve, reject, timeout });
      vscode.postMessage({ type: 'clt.request', id, method: options.method || 'GET', path, ...(options.body ? { body: JSON.parse(String(options.body)) } : {}) });
    });
    if (response.status < 200 || response.status >= 300) { const error = new Error(text(asData(response.body).message) || `Request failed (${response.status})`); Object.assign(error, { status: response.status }); throw error; }
    return response.body as T;
  }
  const response = await fetch(path, { credentials: 'same-origin', ...options, headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers } });
  const data: unknown = await response.json();
  if (!response.ok) { const error = new Error(text(asData(data).message) || `Request failed (${response.status})`); Object.assign(error, { status: response.status }); throw error; }
  return data as T;
}
const post = <T,>(path: string, body: unknown = {}) => api<T>(path, { method: 'POST', body: JSON.stringify(body) });
const completionApi = {readiness:(id:string)=>api<EvolutionReadiness>(`/v1/evolutions/${encodeURIComponent(id)}/readiness`),finalize:(id:string,input:{expected_revision:number;unresolved:string[]})=>post(`/v1/evolutions/${encodeURIComponent(id)}/finalize`,input)};

function useEngine() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [events, setEvents] = useState<EventItem[]>([]);
  const [authorized, setAuthorized] = useState<boolean | null>(null);
  const [connection, setConnection] = useState<Connection>('connecting');
  const [error, setError] = useState('');
  const cursor = useRef(0);
  const refresh = useCallback(async () => {
    try {
      const next = await api<Snapshot>('/v1/snapshot');
      setSnapshot(next); setAuthorized(true); setError('');
      return next;
    } catch (cause) {
      if ((cause as { status?: number }).status === 401) setAuthorized(false);
      else { setError((cause as Error).message); setConnection('disconnected'); }
      return null;
    }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    if (!authorized) return;
    if (vscode) {
      let disposed = false;
      let update: ReturnType<typeof setTimeout> | undefined;
      const handle = (message: MessageEvent) => {
        const data = asData(message.data);
        if (data.type === 'clt.connection' && ['live', 'disconnected', 'connecting'].includes(text(data.state))) setConnection(data.state as Connection);
        if (data.type === 'clt.event') {
          const event = data.event as EventItem;
          if (!event || typeof event.seq !== 'number') return;
          cursor.current = Math.max(cursor.current, event.seq);
          setEvents(previous => previous.some(item => item.event_id === event.event_id) ? previous : [...previous, event].sort((a, b) => a.seq - b.seq).slice(-300));
          clearTimeout(update); update = setTimeout(() => { void refresh(); }, 200);
        }
      };
      window.addEventListener('message', handle);
      void refresh().then(async initial => {
        if (!initial || disposed) return;
        const history = await api<{ items: EventItem[] }>('/v1/activity?after=' + Math.max(0, initial.last_seq - 200) + '&limit=200');
        if (disposed) return;
        setEvents(history.items); cursor.current = initial.last_seq;
        vscode.postMessage({ type: 'clt.subscribe', after: cursor.current });
      }).catch(cause => { if (!disposed) { setError((cause as Error).message); setConnection('disconnected'); } });
      return () => { disposed = true; clearTimeout(update); window.removeEventListener('message', handle); vscode.postMessage({ type: 'clt.unsubscribe' }); };
    }
    let socket: WebSocket | undefined;
    let closed = false;
    let failures = 0;
    let reconnect: ReturnType<typeof setTimeout> | undefined;
    let update: ReturnType<typeof setTimeout> | undefined;
    const connect = async () => {
      if (closed) return;
      setConnection('connecting');
      try {
        const initial = await refresh();
        if (!initial || closed) { if (!closed) reconnect = setTimeout(connect, 3000); return; }
        const history = await api<{ items: EventItem[] }>('/v1/activity?after=' + Math.max(0, initial.last_seq - 200) + '&limit=200');
        if (closed) return;
        setEvents(previous => [...new Map([...history.items, ...previous].map(event => [event.event_id, event])).values()].sort((a, b) => a.seq - b.seq).slice(-300));
        cursor.current = initial.last_seq;
        socket = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/v1/events?after=${cursor.current}`);
        socket.onopen = () => { failures = 0; setConnection('live'); };
        socket.onmessage = message => {
          try {
            const event = JSON.parse(String(message.data)) as EventItem;
            if (event.type === 'resync_required') { cursor.current = 0; void refresh(); return; }
            cursor.current = Math.max(cursor.current, event.seq);
            setEvents(previous => previous.some(item => item.event_id === event.event_id) ? previous : [...previous, event].sort((a, b) => a.seq - b.seq).slice(-300));
            clearTimeout(update); update = setTimeout(() => { void refresh(); }, 200);
          } catch { setError('An event could not be decoded. Reconnecting restores authoritative state.'); socket?.close(); }
        };
        socket.onerror = () => socket?.close();
        socket.onclose = () => {
          if (closed) return;
          setConnection('disconnected');
          reconnect = setTimeout(connect, Math.min(15000, 1000 * 2 ** failures++));
        };
      } catch (cause) { if (!closed) { setConnection('disconnected'); setError((cause as Error).message); reconnect = setTimeout(connect, 3000); } }
    };
    void connect();
    return () => { closed = true; clearTimeout(reconnect); clearTimeout(update); socket?.close(); };
  }, [authorized, refresh]);
  return { snapshot, events, authorized, connection, error, refresh };
}

function Badge({ value, quiet = false }: { value: unknown; quiet?: boolean }) {
  const content = typeof value === 'object' ? text(asData(value).result || asData(value).status) : text(value);
  if (!content) return null;
  const tone = /stale|fail|invalid|contradict|counterexample|conflict/i.test(content) ? 'warning' : /proven_in_model|tested|finalized|confirmed|ready|resolved/i.test(content) ? 'positive' : 'neutral';
  return <span className={`badge ${quiet ? 'quiet' : tone}`}>{human(content)}</span>;
}
function Empty({ icon: Icon = Layers3, title, children }: { icon?: typeof Layers3; title: string; children: ReactNode }) { return <div className="empty"><Icon size={28} strokeWidth={1.3}/><h3>{title}</h3><p>{children}</p></div>; }
function Formula({ value }: { value: unknown }) {
  const format = (input: unknown, depth = 0): string => {
    if (depth > 15) return '…';
    const node = asData(input); const children = asList(node.args).map(child => format(child, depth + 1));
    if (node.op === 'literal') return text(node.value) + (node.unit ? ` ${text(node.unit)}` : '');
    if (node.op === 'var') return text(node.name);
    if (node.op === 'ref') return text(asData(node.ref).id);
    if (node.op === 'if') return `if ${children[0]} then ${children[1]} else ${children[2]}`;
    if (node.op === 'not') return `¬(${children[0]})`;
    const operators: Record<string, string> = { add: '+', sub: '−', mul: '×', div: '÷', eq: '=', ne: '≠', lt: '<', le: '≤', gt: '>', ge: '≥', and: '∧', or: '∨', implies: '⇒', in: '∈' };
    if (operators[text(node.op)]) return '(' + children.join(` ${operators[text(node.op)]} `) + ')';
    return text(node.op) + '(' + children.join(', ') + ')';
  };
  return <div className="formula" aria-label="Formal expression"><span className="formula-marker">ƒ</span><code>{format(value)}</code></div>;
}

function App() {
  const engine = useEngine();
  const [view, setView] = useState<View>(() => nav.some(item => item.id === location.hash.slice(1).split('?')[0]) ? location.hash.slice(1).split('?')[0] as View : 'system');
  const [selected, setSelected] = useState<string | null>(() => new URLSearchParams(location.hash.split('?')[1] || '').get('record'));
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<Data[] | null>(null);
  const [searchError, setSearchError] = useState('');
  const [dark, setDark] = useState(() => localStorage.getItem('clt-theme') === 'dark');
  const [diagnosticPreview, setDiagnosticPreview] = useState<Data | null>(null);
  const [settings, setSettings] = useState(false);
  const [firstRuleOpen, setFirstRuleOpen] = useState(false);
  const [handoffOpen, setHandoffOpen] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; localStorage.setItem('clt-theme', dark ? 'dark' : 'light'); }, [dark]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if ((event.metaKey || event.ctrlKey) && event.key === 'k') { event.preventDefault(); searchInput.current?.focus(); } if (event.key === 'Escape' && !document.querySelector('dialog[open]')) { setSelected(null); setSearch(''); setSettings(false); } };
    document.addEventListener('keydown', key); return () => document.removeEventListener('keydown', key);
  }, []);
  useEffect(() => { location.hash = view + (selected ? '?record=' + encodeURIComponent(selected) : ''); }, [view, selected]);
  useEffect(() => { const update = () => { const requested = location.hash.slice(1).split('?')[0]; if (nav.some(item => item.id === requested)) setView(requested as View); setSelected(new URLSearchParams(location.hash.split('?')[1] || '').get('record')); }; window.addEventListener('hashchange', update); return () => window.removeEventListener('hashchange', update); }, []);
  useEffect(() => { const navigate = (message: MessageEvent) => { const data = asData(message.data); if (data.type === 'clt.navigate' && nav.some(item => item.id === data.view)) { setView(data.view as View); setSelected(null); } }; window.addEventListener('message', navigate); return () => window.removeEventListener('message', navigate); }, []);
  useEffect(() => {
    if (!search.trim()) { setResults(null); setSearchError(''); return; }
    const control = new AbortController();
    const timer = setTimeout(() => { void api<{ items: Data[] }>('/v1/search?q=' + encodeURIComponent(search) + '&limit=20', { signal: control.signal }).then(data => { setResults(data.items); setSearchError(''); }).catch(cause => { if ((cause as Error).name !== 'AbortError') setSearchError((cause as Error).message); }); }, 200);
    return () => { clearTimeout(timer); control.abort(); };
  }, [search]);
  const select = (id: string) => { setSelected(id); setSearch(''); };
  if (engine.authorized === false) return <Connect onConnect={engine.refresh} dark={dark} toggleTheme={() => setDark(!dark)}/>;
  if (!engine.snapshot) return <div className="boot"><BrandLogo/><LoaderCircle className="spin" size={24}/><h1>Opening your system</h1><p>{engine.error || 'Connecting to the local CLT engine…'}</p><button className="button secondary" onClick={() => { void engine.refresh(); }}><RefreshCw size={16}/>Retry connection</button><CltGuideButton/></div>;
  const snapshot = engine.snapshot;
  const record = snapshot.objects.find(item => item.id === selected);
  const file = selected?.startsWith('file:') ? snapshot.files.find(item => item.path === selected.slice(5)) : undefined;
  const title = nav.find(item => item.id === view)?.label;
  return <div className="app-shell">
    <a className="skip-link" href="#main">Skip to content</a>
    <aside className="sidebar">
      <a className="wordmark" href="#system" onClick={() => setView('system')} aria-label="CLT Explorer home"><BrandLogo context="EXPLORER"/></a>
      <div className="project-card"><span className="project-icon"><Box size={19}/></span><div><strong title={snapshot.project.name}>{snapshot.project.name}</strong><span>Local workspace</span></div><LockKeyhole size={13} className="muted"/></div>
      <div className="nav-label">WORKSPACE</div>
      <nav aria-label="Main navigation">{nav.map(item => <button key={item.id} className={`nav-item ${view === item.id ? 'active' : ''}`} onClick={() => { setView(item.id); setSelected(null); }} aria-current={view === item.id ? 'page' : undefined}><item.icon size={19}/><span>{item.label}</span>{item.id === 'activity' && <span className="nav-number">{engine.events.length}</span>}</button>)}</nav>
      <div className="sidebar-note"><Fingerprint size={22} strokeWidth={1.3}/><p>Understanding,<br/><strong>preserved.</strong></p><span>Rules, evidence, and the<br/>history connecting them.</span></div>
      <div className="sidebar-bottom"><button className="nav-item" onClick={() => setFirstRuleOpen(true)}><Play size={18}/><span>Your first rule</span></button><CltGuideButton className="nav-item"/>{window.cltAgent && <button className="nav-item" onClick={() => setHandoffOpen(true)}><ArrowUpRight size={18}/><span>Work with agent</span></button>}<button className="nav-item" onClick={() => setSettings(true)}><Settings2 size={18}/><span>Engine details</span></button><button className="theme-button" onClick={() => setDark(!dark)} aria-label={dark ? 'Use light theme' : 'Use dark theme'}>{dark ? <Sun size={17}/> : <Moon size={17}/>}<span>{dark ? 'Light' : 'Dark'} appearance</span></button><span className="version">CLT 0.1 · Local first</span></div>
    </aside>
    <div className="workspace">
      <header className="topbar"><div className="breadcrumbs"><span>Workspace</span><ChevronRight size={14}/><strong>{title}</strong></div><div className="search-wrap"><Search size={16}/><input ref={searchInput} aria-label="Search all system records" placeholder="Search rules, knowledge, history…" value={search} onChange={event => setSearch(event.target.value)}/><kbd><Command size={11}/>K</kbd>{search && <button className="icon-button" aria-label="Clear search" onClick={() => setSearch('')}><X size={15}/></button>}{search && <div className="search-results" role="region" aria-label="Search results">{searchError ? <p>{searchError}</p> : results === null ? <p>Searching…</p> : results.length ? results.map((item, i) => <button key={text(item.id) || i} onClick={() => select(text(item.id))}><span className="mini-kind">{labels[text(item.kind)] || text(item.kind)}</span><strong>{text(item.name)}</strong><span className="mono muted">{shortId(text(item.id))}</span></button>) : <p>No matching records. Try a name or identifier.</p>}</div>}</div><div className={`connection ${engine.connection}`} title={engine.connection === 'live' ? `Live event stream · sequence ${snapshot.last_seq}` : 'Showing the last retrieved state; reconnecting automatically.'}><span className="connection-dot"/>{engine.connection === 'live' ? 'Live' : engine.connection === 'connecting' ? 'Connecting' : 'Disconnected'}</div></header>
      <main id="main" className={`main-content ${selected ? 'with-inspector' : ''}`}>
        {engine.connection !== 'live' && <div className="notice warning-notice" role="status"><CircleAlert size={17}/><span>You’re viewing cached records while CLT reconnects. Reconnect before saving or checking a rule.</span><button onClick={() => { void engine.refresh(); }}>Retry</button></div>}
        {snapshot.analysis?.complete === false && <div className="notice warning-notice" role="alert"><CircleAlert size={17}/><span>Analysis incomplete. {snapshot.analysis.reason || 'Rescan before relying on this snapshot.'}</span></div>}
        {engine.error && <div className="notice warning-notice" role="alert">{engine.error}</div>}
        {view === 'system' && <SystemView snapshot={snapshot} selected={selected} onSelect={select} onRefresh={engine.refresh} live={engine.connection === 'live'} onFirstRule={() => setFirstRuleOpen(true)}/>}
        {view === 'activity' && <ActivityView events={engine.events} onSelect={select} connection={engine.connection}/>}
        {view === 'evolution' && <EvolutionView records={snapshot.objects.filter(item => item.kind === 'evolution')} onSelect={select} selected={selected}/>}
        {view === 'knowledge' && <KnowledgeView records={snapshot.objects} onSelect={select}/>}
      </main>
    </div>
    {selected && <Inspector record={record} file={file} selectedId={selected} snapshot={snapshot} live={engine.connection === 'live'} onClose={() => setSelected(null)} onSelect={select} refresh={engine.refresh}/>}
    {firstRuleOpen && <FirstRule key={snapshot.project.id + snapshot.project.root} workspace={snapshot} live={engine.connection === 'live'} post={post} refresh={engine.refresh} onSelect={select} onClose={() => setFirstRuleOpen(false)}/>}
    {handoffOpen && window.cltAgent && <AgentHandoffDialog api={window.cltAgent} onClose={() => setHandoffOpen(false)}/>}
    {settings && <EngineDetailsDialog onClose={() => setSettings(false)}><div className="modal-heading"><h2 id="engine-title">Local engine</h2><button className="icon-button" onClick={() => setSettings(false)} aria-label="Close engine details"><X size={20}/></button></div><p className="muted">One engine serves this workspace. Your source and formal records stay on this machine.</p><dl className="details-list"><dt>Workspace</dt><dd className="mono break">{snapshot.project.root}</dd><dt>Project ID</dt><dd className="mono break">{snapshot.project.id}</dd><dt>Event cursor</dt><dd>{snapshot.last_seq}</dd><dt>DNA revision</dt><dd>{snapshot.dna.revision}</dd><dt>Source control</dt><dd>{snapshot.git.available === false ? 'Git unavailable' : text(snapshot.git.branch) || 'No branch information'}</dd></dl><h3>Supported verification</h3><ul className="plain-list">{snapshot.capabilities.verification.map(item => <li key={item}><Check size={15}/>{item}</li>)}</ul><h3>Coverage and limitations</h3><ul className="limitation-list">{snapshot.capabilities.limitations.map(item => <li key={item}>{item}</li>)}</ul><button className="button secondary full-width" onClick={() => { void engine.refresh(); }}><RefreshCw size={15}/>Refresh engine state</button><button className="button secondary full-width" onClick={() => { void api<Data>('/v1/diagnostics/summary').then(setDiagnosticPreview).catch(cause => setDiagnosticPreview({error:(cause as Error).message})); }}>Preview redacted diagnostics</button>{diagnosticPreview && <><p className="input-hint">Review the exact export below. It stays on this machine until you choose to share it.</p><pre>{JSON.stringify(diagnosticPreview,null,2)}</pre>{!diagnosticPreview.error && <button className="button secondary full-width" onClick={() => {const url=URL.createObjectURL(new Blob([JSON.stringify(diagnosticPreview,null,2)],{type:'application/json'}));const link=document.createElement('a');link.href=url;link.download='clt-diagnostics.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}}>Download this diagnostic summary</button>}</>}</EngineDetailsDialog>}
  </div>;
}

function EngineDetailsDialog({children,onClose}:{children:ReactNode;onClose:()=>void}) {
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{ref.current?.showModal();return()=>ref.current?.close();},[]);
  return <dialog ref={ref} className="modal engine-details-dialog" aria-labelledby="engine-title" onCancel={event=>{event.preventDefault();onClose();}}>{children}</dialog>;
}

function Connect({ onConnect, dark, toggleTheme }: { onConnect: () => Promise<unknown>; dark: boolean; toggleTheme: () => void }) {
  const [token, setToken] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const connect = async (event: FormEvent) => { event.preventDefault(); setBusy(true); setError(''); try { await api('/v1/session', { method: 'POST', headers: { Authorization: `Bearer ${token.trim()}` } }); setToken(''); await onConnect(); } catch (cause) { setError((cause as Error).message); } finally { setBusy(false); } };
  return <div className="connect-page"><button className="icon-button connect-theme" aria-label="Toggle appearance" onClick={toggleTheme}>{dark ? <Sun size={20}/> : <Moon size={20}/>}</button><div className="connect-brand"><BrandLogo/></div><section className="connect-card"><div className="connect-icon"><LockKeyhole size={26} strokeWidth={1.4}/></div><span className="eyebrow">YOUR LOCAL INTELLIGENCE LAYER</span><h1>Open your system.</h1><p>Connect to the engine to explore the rules, knowledge, and evidence behind your project.</p><form onSubmit={connect}><label htmlFor="session-token">Local session credential</label><input id="session-token" type="password" autoComplete="off" spellCheck={false} value={token} onChange={event => setToken(event.target.value)} required placeholder="Paste your engine token"/><p className="input-hint">Find the <code>token</code> field in your project’s <code>.clt/.local/engine.json</code>. The credential stays in an HTTP-only session cookie.</p>{error && <div className="notice warning-notice" role="alert">{error}</div>}<button className="button primary full-width" disabled={busy || !token.trim()}>{busy ? <LoaderCircle size={17} className="spin"/> : <LockKeyhole size={17}/>}Connect to workspace</button></form><div className="connect-footer"><span className="connection-dot"/>Local only. No cloud account required.</div></section><CltGuideButton label="New to CLT? Read the guide"/><p className="connect-caption">Make the system understandable. Preserve what you learn.</p></div>;
}

function SectionHeader({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action?: ReactNode }) { return <div className="section-header"><div><span className="eyebrow">{eyebrow}</span><h1>{title}</h1><p>{description}</p></div>{action}</div>; }
function SystemView({ snapshot, selected, onSelect, onRefresh, live, onFirstRule }: { live: boolean; onFirstRule: () => void; snapshot: Snapshot; selected: string | null; onSelect: (id: string) => void; onRefresh: () => Promise<unknown> }) {
  const [kind, setKind] = useState('all'); const [filter, setFilter] = useState(''); const [scanning, setScanning] = useState(false); const [error, setError] = useState(''); const [dnaOpen, setDnaOpen] = useState(false);
  const laws = snapshot.objects.filter(item => item.kind === 'law');
  const evidence = snapshot.objects.filter(item => item.kind === 'proof');
  const stale = evidence.filter(item => item.effective_status?.evidence === 'stale');
  const issues = snapshot.diagnostics.length + stale.length + snapshot.files.filter(item => item.parse_status === 'syntax_error').length;
  const filtered = snapshot.objects.filter(item => (kind === 'all' || item.kind === kind) && `${item.name} ${item.id} ${item.description || ''}`.toLowerCase().includes(filter.toLowerCase()));
  const scan = async () => { setScanning(true); setError(''); try { await post('/v1/scan'); await onRefresh(); } catch (cause) { setError((cause as Error).message); } finally { setScanning(false); } };
  return <><SectionHeader eyebrow="SYSTEM OVERVIEW" title={snapshot.project.name} description={snapshot.dna.identity.purpose || 'A living map of your project’s structure and formal knowledge.'} action={<button className="button secondary" onClick={() => { void scan(); }} disabled={scanning || !live}><RefreshCw size={15} className={scanning ? 'spin' : ''}/>{scanning ? 'Scanning' : 'Scan project'}</button>}/>
    <div className="revision-line"><span className="mono">DNA r{snapshot.dna.revision}</span><span className="divider-dot">·</span><span><GitBranch size={13}/>{text(snapshot.git.branch) || 'No Git branch'}</span><span className="divider-dot">·</span><span>Structural analysis · {snapshot.capabilities.languages.join(' / ')}</span></div>
    {error && <div className="notice warning-notice">{error}</div>}
    <section className="first-rule-entry"><div><h2>Make one rule useful.</h2><p>Capture a requirement, review its source, and understand what a check establishes. You can pause and resume.</p></div><button className="button primary" onClick={onFirstRule}><Play size={15}/>Start or resume</button></section>
    <div className="stat-grid"><Stat icon={Layers3} value={snapshot.objects.length} label="Formal records" detail="Canonical system knowledge"/><Stat icon={Braces} value={laws.length} label="Laws" detail="Declared rules and equations"/><Stat icon={ShieldCheck} value={evidence.length} label="Evidence records" detail={stale.length ? `${stale.length} stale · review required` : 'Inspect each result and its scope'}/><Stat icon={CircleAlert} value={issues} label="Open issues" detail={issues ? 'Diagnostics and stale evidence' : 'No current structural diagnostics'}/></div>
    {issues > 0 && <div className="issue-banner"><CircleAlert size={19}/><div><strong>{issues} {issues === 1 ? 'item needs' : 'items need'} attention</strong><p>{stale.length ? `${stale.length} evidence ${stale.length === 1 ? 'record is' : 'records are'} stale after an input change.` : snapshot.diagnostics[0] || 'A source file has a syntax error.'}</p></div>{stale[0] && <button className="text-button" onClick={() => onSelect(stale[0]!.id)}>Inspect evidence<ChevronRight size={14}/></button>}</div>}
    <section className="panel graph-panel"><div className="panel-heading"><div><h2><Network size={17}/>System connections</h2><p>Follow declared relationships from a rule to its source and evidence.</p></div><span className="small-count">{snapshot.graph.edges.length} relationships</span></div><RuleMap graph={snapshot.graph} selected={selected} onSelect={onSelect}/><div className="graph-footer"><div className="graph-legend"><span><i className="legend-square law"/>Rules</span><span><i className="legend-square entity"/>Structure</span><span><i className="legend-square proof"/>Evidence</span><span><i className="legend-square file"/>Source</span></div><span>Declared coverage · dynamic dependencies may be unknown</span></div></section>
    <section className="panel records-panel"><div className="panel-heading"><div><h2>System records<span className="count-pill">{snapshot.objects.length}</span></h2><p>Every part of your System DNA, in one place.</p></div><button className="text-button" onClick={() => setDnaOpen(!dnaOpen)}><Fingerprint size={15}/>{dnaOpen ? 'Hide DNA' : 'Inspect DNA'}</button></div>{dnaOpen && <details className="dna-details" open><summary>Canonical DNA · revision {snapshot.dna.revision}</summary><pre>{yamlStringify(snapshot.dna)}</pre></details>}<div className="table-toolbar"><div className="filter-input"><Search size={15}/><input aria-label="Filter records" value={filter} placeholder="Filter by name or ID…" onChange={event => setFilter(event.target.value)}/></div><div className="select-wrap"><select aria-label="Filter record kind" value={kind} onChange={event => setKind(event.target.value)}><option value="all">All record types</option>{Object.entries(labels).filter(([key]) => key !== 'file').map(([key, value]) => <option key={key} value={key}>{value}</option>)}</select><ChevronDown size={14}/></div></div>{filtered.length ? <div className="record-list">{filtered.map(item => <RecordRow key={item.id} record={item} onSelect={onSelect}/>)}</div> : <Empty title="No records here yet">Start Your first rule to capture a requirement manually, or use the CLI or a connected agent. Structural scans never invent rules from source.</Empty>}</section>
    <details className="coverage-details"><summary><CircleAlert size={15}/>What this system understands</summary><ul>{snapshot.capabilities.limitations.map(item => <li key={item}>{item}</li>)}</ul>{snapshot.diagnostics.length > 0 && <><h3>Current diagnostics</h3><ul>{snapshot.diagnostics.map((item, index) => <li key={index}>{item}</li>)}</ul></>}</details>
  </>;
}
function Stat({ icon: Icon, value, label, detail }: { icon: typeof Layers3; value: number; label: string; detail: string }) { return <div className="stat"><div className="stat-top"><span>{label}</span><Icon size={17} strokeWidth={1.5}/></div><strong>{value.toLocaleString()}</strong><p>{detail}</p></div>; }
function RecordRow({ record, onSelect }: { record: RecordItem; onSelect: (id: string) => void }) { return <button className="record-row" onClick={() => onSelect(record.id)}><span className={`record-kind-icon ${record.kind}`}><KindIcon kind={record.kind}/></span><span className="record-label"><strong>{record.name}</strong><span className="mono">{shortId(record.id)}<span className="record-type">{labels[record.kind]} · r{record.revision}</span></span></span><Badge value={record.kind === 'evolution' && record.state === 'in_progress' ? 'open_in_clt' : record.effective_status?.evidence || record.status?.adoption || record.state || 'unverified'}/><ChevronRight size={16} className="muted"/></button>; }
function KindIcon({ kind }: { kind: string }) { const Icon = kind === 'law' || kind === 'axiom' ? Braces : kind === 'proof' ? ShieldCheck : kind === 'knowledge' ? BookOpen : kind === 'binding' || kind === 'file' ? FileCode2 : kind === 'evolution' ? History : kind === 'decision' ? GitBranch : Box; return <Icon size={17}/>; }

function RuleMap({ graph, selected, onSelect }: { graph: Snapshot['graph']; selected: string | null; onSelect: (id: string) => void }) {
  const [expanded, setExpanded] = useState(false);
  const [focus, setFocus] = useState<string | null>(null);
  const sorted = useMemo(() => [...graph.nodes].sort((a, b) => ['entity', 'knowledge', 'axiom', 'law', 'binding', 'file', 'proof'].indexOf(a.kind) - ['entity', 'knowledge', 'axiom', 'law', 'binding', 'file', 'proof'].indexOf(b.kind)), [graph.nodes]);
  const neighborhood = focus ? new Set([focus, ...graph.edges.filter(edge => edge.source === focus || edge.target === focus).flatMap(edge => [edge.source, edge.target])]) : null;
  const visible = (neighborhood ? sorted.filter(node => neighborhood.has(node.id)) : sorted).slice(0, expanded ? 36 : 12);
  const positions = new Map(visible.map((node, index) => {
    const column = node.kind === 'entity' || node.kind === 'knowledge' || node.kind === 'axiom' ? 0 : node.kind === 'law' || node.kind === 'objective' || node.kind === 'transformation' ? 1 : node.kind === 'binding' || node.kind === 'state' || node.kind === 'problem' || node.kind === 'decision' || node.kind === 'evolution' ? 2 : 3;
    const sameColumn = visible.slice(0, index).filter(other => {
      const col = ['entity', 'knowledge', 'axiom'].includes(other.kind) ? 0 : ['law', 'objective', 'transformation'].includes(other.kind) ? 1 : ['binding', 'state', 'problem', 'decision', 'evolution'].includes(other.kind) ? 2 : 3;
      return col === column;
    }).length;
    return [node.id, { x: 22 + column * 218, y: 65 + sameColumn * 96 }];
  }));
  const height = Math.max(275, ...[...positions.values()].map(position => position.y + 91));
  if (!graph.nodes.length) return <Empty icon={Network} title="Your system map starts here">Initialize the project and add a law or entity to connect formal knowledge with source.</Empty>;
  return <><div className="map-toolbar"><span><span className="map-tag">FOCUSED MAP</span>{visible.length} of {graph.nodes.length} records</span><div>{focus && <button className="text-button" onClick={() => setFocus(null)}>Clear focus<X size={13}/></button>}{graph.nodes.length > 12 && <button className="text-button" onClick={() => setExpanded(!expanded)}>{expanded ? 'Show less' : 'Expand map'}<ChevronDown size={14}/></button>}</div></div><div className="map-scroll"><svg className="rule-map" viewBox={`0 0 902 ${height}`} role="img" aria-label={`System graph with ${visible.length} records. Select a record to inspect it.`}>
    {[['Structure', 22], ['Rules', 240], ['Bindings & context', 458], ['Source & evidence', 676]].map(([label, x]) => <text key={label} x={Number(x)} y="29" className="map-column-label">{label}</text>)}
    {graph.edges.map((edge, index) => { const source = positions.get(edge.source); const target = positions.get(edge.target); if (!source || !target) return null; const from = { x: source.x + 91, y: source.y + 29 }; const to = { x: target.x + 91, y: target.y + 29 }; return <path key={index} d={`M${from.x},${from.y} C${(from.x + to.x) / 2},${from.y} ${(from.x + to.x) / 2},${to.y} ${to.x},${to.y}`} className="map-edge"><title>{human(edge.type)} · {edge.confidence}</title></path>; })}
    {visible.map(node => { const position = positions.get(node.id)!; return <g key={node.id} transform={`translate(${position.x} ${position.y})`} className={`map-node ${node.kind} ${selected === node.id ? 'selected' : ''}`} role="button" tabIndex={0} aria-label={`${labels[node.kind] || node.kind}: ${node.label}`} onClick={() => { onSelect(node.id); setFocus(node.id); }} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect(node.id); setFocus(node.id); } }}><rect width="184" height="62" rx="7"/><rect className="node-accent" width="3" height="28" x="0" y="17" rx="1"/><text x="15" y="23" className="node-type">{labels[node.kind] || node.kind}</text><text x="15" y="43" className="node-name">{node.label.length > 23 ? node.label.slice(0, 22) + '…' : node.label}</text><title>{node.label} · {node.id}</title></g>; })}
  </svg></div></>;
}

function ActivityView({ events, onSelect, connection }: { events: EventItem[]; onSelect: (id: string) => void; connection: Connection }) {
  const [filter, setFilter] = useState('all'); const [expanded, setExpanded] = useState<string | null>(null);
  const filtered = [...events].reverse().filter(event => filter === 'all' || filter === 'changes' && /changed|updated|deleted|started/.test(event.type) || filter === 'verification' && /verification|evidence/.test(event.type) || filter === 'engine' && /analysis|engine|graph|git/.test(event.type));
  return <><SectionHeader eyebrow="LIVE WORKSPACE" title="Activity" description="A durable record of what changed, what ran, and what remains uncertain." action={<span className={`stream-label ${connection === 'live' ? 'live' : ''}`}><Activity size={16}/>{connection === 'live' ? 'Receiving events' : 'Reconnecting'}</span>}/><div className="tab-filter">{[['all', 'All activity'], ['changes', 'Changes'], ['verification', 'Verification'], ['engine', 'Engine']].map(([id, label]) => <button key={id} onClick={() => setFilter(id!)} className={filter === id ? 'active' : ''}>{label}</button>)}</div><section className="panel activity-panel"><div className="panel-heading"><h2>Event stream<span className="count-pill">{filtered.length}</span></h2><span className="muted small">Newest first · last 300 received</span></div>{filtered.length ? <div className="event-list">{filtered.map(event => {
    const objectId = text(event.payload.object_id || event.payload.evidence_id); const isVerification = /verification|evidence/.test(event.type); const description = text(event.payload.intent || event.payload.path || event.payload.object_id || event.payload.state); return <article key={event.event_id} className="event-row"><span className={`event-symbol ${isVerification ? 'verification' : ''}`}>{isVerification ? <ShieldCheck size={16}/> : /file/.test(event.type) ? <FileCode2 size={16}/> : /evolution/.test(event.type) ? <History size={16}/> : <Activity size={16}/>}</span><div className="event-main"><div className="event-title"><strong>{human(event.type.replace('.', ' · '))}</strong><time dateTime={event.timestamp} title={date(event.timestamp)}>{time(event.timestamp)}</time></div>{description && (objectId ? <button className="event-object text-button" onClick={() => onSelect(objectId)}>{description}<ArrowUpRight size={13}/></button> : <p className="event-description mono">{description}</p>)}<div className="event-meta"><span>{event.actor.type === 'unknown' ? 'Unknown author' : event.actor.id}</span><span>seq {event.seq}</span>{event.payload.result !== undefined && <Badge value={event.payload.result}/>}<button className="text-button" onClick={() => setExpanded(expanded === event.event_id ? null : event.event_id)}>{expanded === event.event_id ? 'Hide event' : 'Details'}<ChevronDown size={12}/></button></div>{event.correlation_id && <button className="correlation-link" onClick={() => onSelect(event.correlation_id!)}><Link2 size={12}/>{shortId(event.correlation_id)}</button>}{expanded === event.event_id && <pre className="event-payload">{JSON.stringify(event, null, 2)}</pre>}</div></article>;
  })}</div> : <Empty icon={Activity} title="No activity in this view">Saved file changes, formal proposals, and verification events appear here as the engine observes them.</Empty>}</section><p className="footnote">Actor names are declarations. Unregistered source edits are recorded without inferred authorship or intention.</p></>;
}

function EvolutionView({ records, onSelect, selected }: { records: RecordItem[]; onSelect: (id: string) => void; selected: string | null }) {
  const [filter, setFilter] = useState('all');
  const ordered = [...records].reverse().filter(record => filter === 'all' || record.state === filter);
  return <><SectionHeader eyebrow="SEMANTIC HISTORY" title="Evolution" description="Review what changed, why it changed, and what was checked."/><p className="input-hint">A completed coding task or Git push does not close its CLT record. Open an evolution to review its checks and finalize it.</p><div className="tab-filter">{[['all', 'All evolutions'], ['in_progress', 'Open in CLT'], ['finalized', 'Finalized'], ['conflicted', 'Conflicted']].map(([id, label]) => <button key={id} className={filter === id ? 'active' : ''} onClick={() => setFilter(id!)}>{label}</button>)}</div>{ordered.length ? <div className="evolution-timeline">{ordered.map(record => {
    const changes = asList(record.semantic_changes); const code = asList(record.code_changes); const unresolved = asList(record.unresolved); const actor = asData(record.actor); const timestamp = text(asData(record.timestamps).finalized_at || asData(record.timestamps).created_at); return <article key={record.id} className={`evolution-card ${selected === record.id ? 'selected' : ''}`}><div className="timeline-point"><History size={15}/></div><div className="evolution-top"><span className="mono muted">{shortId(record.id)}</span><Badge value={record.state === 'in_progress' ? 'open_in_clt' : record.state}/></div><button className="evolution-title" onClick={() => onSelect(record.id)}>{text(record.intent) || record.name}<ArrowUpRight size={17}/></button><div className="evolution-meta"><span><Clock3 size={13}/>{date(timestamp)}</span><span>{text(actor.id) || 'Unknown actor'}</span></div><div className="evolution-stats"><span><Braces size={15}/>{changes.length} formal {changes.length === 1 ? 'change' : 'changes'}</span><span><FileCode2 size={15}/>{['finalized','aborted','rejected'].includes(text(record.state)) ? `${code.length} source ${code.length === 1 ? 'change' : 'changes'}` : 'Source diff available on review'}</span><span><ShieldCheck size={15}/>{asList(record.evidence).length} evidence {asList(record.evidence).length === 1 ? 'record' : 'records'}</span></div>{unresolved.length > 0 && <p className="evolution-warning"><CircleAlert size={14}/>{unresolved.length} unresolved {unresolved.length === 1 ? 'item' : 'items'}</p>}<button className="text-button" onClick={() => onSelect(record.id)}>{['finalized','aborted','rejected'].includes(text(record.state)) ? 'Inspect change and evidence' : 'Review and finalize'}<ChevronRight size={14}/></button></article>;
  })}</div> : <section className="panel"><Empty icon={History} title="History begins with intent">Begin an evolution through the CLI or a connected agent to track formal changes, source snapshots, and verification together.</Empty></section>}<p className="footnote">Evolution records preserve semantic intent. Git commits are shown only when actual source-control evidence exists.</p></>;
}

function KnowledgeView({ records, onSelect }: { records: RecordItem[]; onSelect: (id: string) => void }) {
  const [kind, setKind] = useState('knowledge'); const [query, setQuery] = useState('');
  const filtered = records.filter(item => item.kind === kind && `${item.name} ${item.description || ''} ${text(item.domain)}`.toLowerCase().includes(query.toLowerCase()));
  return <><SectionHeader eyebrow="PRESERVED INTELLIGENCE" title="Knowledge" description="Reusable definitions, explicit assumptions, and the decisions behind your system."/><div className="knowledge-bar"><div className="tab-filter">{[['knowledge', 'Library'], ['problem', 'Problems'], ['decision', 'Decisions'], ['axiom', 'Assumptions']].map(([id, label]) => <button key={id} className={kind === id ? 'active' : ''} onClick={() => setKind(id!)}>{label}<span>{records.filter(item => item.kind === id).length}</span></button>)}</div><div className="filter-input"><Search size={15}/><input aria-label="Search knowledge" value={query} onChange={event => setQuery(event.target.value)} placeholder="Find reusable knowledge…"/></div></div>{filtered.length ? <div className="knowledge-grid">{filtered.map(item => <button className="knowledge-card" key={item.id} onClick={() => onSelect(item.id)}><div className="knowledge-card-top"><span className={`record-kind-icon ${item.kind}`}><KindIcon kind={item.kind}/></span><Badge quiet value={item.visibility || item.problem_status || item.adoption_status || 'local'}/></div><span className="eyebrow">{asList(item.domain).map(text).join(' / ') || labels[item.kind]}</span><h2>{item.name}</h2><p>{item.description || text(item.goal) || text(item.statement) || text(item.question) || asList(item.definitions).map(text).join(' ') || 'Inspect the formal record, assumptions, and supporting references.'}</p><div className="knowledge-card-bottom"><span className="mono">{item.version ? 'v' + text(item.version) : 'r' + item.revision}</span><span>{asList(item.assumptions).length} assumptions<ChevronRight size={14}/></span></div></button>)}</div> : <section className="panel"><Empty icon={BookOpen} title={query ? 'No matching records' : `No ${kind === 'knowledge' ? 'knowledge entries' : kind + 's'} yet`}>{query ? 'Try a different search.' : 'Import an offline knowledge package or preserve a discovery through your connected agent. Applicability must be checked for each project.'}</Empty></section>}<div className="knowledge-note"><BookOpen size={20}/><div><strong>Reuse the structure. Check the assumptions.</strong><p>A shared mathematical definition can serve different domains. Evidence of model correctness is separate from evidence that the model fits your system.</p></div></div></>;
}

function Inspector({ record, file, selectedId, snapshot, onClose, onSelect, refresh, live }: { live: boolean; record?: RecordItem; file?: SourceFile; selectedId: string; snapshot: Snapshot; onClose: () => void; onSelect: (id: string) => void; refresh: () => Promise<unknown> }) {
  const [tab, setTab] = useState<'overview' | 'record' | 'connections'>('overview'); const [busy, setBusy] = useState(false); const [message, setMessage] = useState(''); const [result, setResult] = useState<unknown>(null); const [diff, setDiff] = useState<Data | null>(null); const [editing, setEditing] = useState(false); const [proposal, setProposal] = useState(''); const [review, setReview] = useState<Data | null>(null); const [copied, setCopied] = useState(false);
  useEffect(() => { setTab('overview'); setResult(null); setMessage(''); setEditing(false); setReview(null); setDiff(null); }, [selectedId]);
  useEffect(() => { if (record?.kind === 'evolution') void api<Data>(`/v1/evolutions/${encodeURIComponent(record.id)}/diff`).then(setDiff).catch(cause => setMessage((cause as Error).message)); }, [record?.id, record?.revision, record?.kind]);
  const relatedEdges = snapshot.graph.edges.filter(edge => edge.source === selectedId || edge.target === selectedId);
  const run = async (action: () => Promise<unknown>) => { setBusy(true); setMessage(''); try { const output = await action(); setResult(output); await refresh(); } catch (cause) { setMessage((cause as Error).message); } finally { setBusy(false); } };
  const raw = record ? Object.fromEntries(Object.entries(record).filter(([key]) => key !== 'effective_status' && key !== 'record_hash')) : file;
  const beginEdit = () => { if (!record) return; setProposal(JSON.stringify({ ...raw, revision: record.revision + 1 }, null, 2)); setEditing(true); setReview(null); setMessage(''); };
  const reviewEdit = () => { try { if (!record) throw new Error('The original record is no longer available.'); const parsed = asData(JSON.parse(proposal)); if (parsed.id !== record.id || parsed.kind !== record.kind || parsed.revision !== record.revision + 1) throw new Error('Keep the same ID and kind, and increment the revision by exactly one.'); setReview(parsed); setMessage(''); } catch (cause) { setMessage((cause as Error).message); } };
  const status = record?.effective_status || record?.status;
  return <aside className="inspector" aria-label="Record inspector"><div className="inspector-top"><span><PanelRightClose size={16}/>INSPECTOR</span><button className="icon-button" onClick={onClose} aria-label="Close inspector"><X size={19}/></button></div><div className="inspector-title"><span className={`record-kind-icon ${record?.kind || 'file'}`}><KindIcon kind={record?.kind || 'file'}/></span><span className="eyebrow">{labels[record?.kind || 'file']}</span><h2>{record?.name || file?.path || 'Record unavailable'}</h2><div className="inspector-id"><code title={selectedId}>{shortId(selectedId)}</code>{record && <span>r{record.revision}</span>}<button className="icon-button" aria-label="Copy record ID" onClick={() => { void navigator.clipboard.writeText(selectedId).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); }).catch(() => setMessage('Clipboard access is unavailable. Copy the identifier from the record view.')); }}>{copied ? <Check size={13}/> : <Copy size={13}/>}</button></div><div className="inspector-badges"><Badge value={record?.kind === 'evolution' && record.state === 'in_progress' ? 'open_in_clt' : status?.adoption || record?.state}/><Badge value={status?.evidence || file?.parse_status}/></div></div><div className="inspector-tabs" role="tablist" aria-label="Record details">{(['overview', 'record', 'connections'] as const).map(item => <button key={item} role="tab" aria-selected={tab === item} onClick={() => setTab(item)} className={tab === item ? 'active' : ''}>{item === 'record' ? 'YAML' : item === 'connections' ? `Links (${relatedEdges.length})` : 'Overview'}</button>)}</div><div className="inspector-body">
    {message && <div className="notice warning-notice" role="alert">{message}</div>}
    {!record && !file && <Empty title="Record is unavailable">This item may have been removed or may refer to a historical record outside the current snapshot.</Empty>}
    {tab === 'record' && <><p className="muted small">Canonical fields · read from the local engine</p><pre className="raw-record">{yamlStringify(raw || {})}</pre></>}
    {tab === 'connections' && (relatedEdges.length ? <div className="connection-list">{relatedEdges.map((edge, index) => { const other = edge.source === selectedId ? edge.target : edge.source; const node = snapshot.graph.nodes.find(item => item.id === other); return <button key={index} onClick={() => onSelect(other)}><span className="mini-kind">{human(edge.type)}</span><strong>{node?.label || other}</strong><span className="muted small">{edge.source === selectedId ? 'This record references' : 'Referenced by'} · {edge.confidence}</span><ChevronRight size={14}/></button>; })}</div> : <Empty icon={Link2} title="No declared connections">Add explicit dependencies and source bindings to make relationships inspectable.</Empty>)}
    {tab === 'overview' && <>
      {record?.description && <p className="inspector-description">{record.description}</p>}
      {file && <>{vscode && <button className="button secondary full-width" onClick={() => vscode.postMessage({type:'clt.reveal-source',path:file.path,line:1})}><FileCode2 size={15}/>Open source in editor</button>}<dl className="details-list"><dt>Language</dt><dd>{file.language}</dd><dt>Analysis</dt><dd><Badge value={file.parse_status}/></dd><dt>Size</dt><dd>{file.size.toLocaleString()} bytes</dd><dt>Symbols</dt><dd>{file.symbols.length}</dd></dl>{file.diagnostics.map((item, i) => <p key={i} className="notice warning-notice">{item}</p>)}<h3>Declared symbols</h3>{file.symbols.length ? <ul className="symbol-list">{file.symbols.map((symbol, i) => <li key={i}><strong className="mono">{symbol.name}</strong><span>line {symbol.line}</span><code>{symbol.signature}</code></li>)}</ul> : <p className="muted">No supported symbols were extracted.</p>}<button className="button secondary full-width" disabled={busy || !live} onClick={() => { void run(async () => { const code = await api<Data>('/v1/code/diff?path=' + encodeURIComponent(file.path)); setDiff(code); return { path: file.path, limitations: code.limitations }; }); }}><GitCompareArrows size={15}/>Inspect source snapshots</button></>}
      {record && <>
        {record.expression !== undefined && <Formula value={record.expression}/>}
        {record.kind === 'law' && <><dl className="details-list"><dt>Class</dt><dd>{human(record.law_type)}</dd><dt>Enforcement</dt><dd>{human(record.enforcement_mode)}</dd><dt>Adoption</dt><dd>{human(record.intended_status)}</dd><dt>Implementation</dt><dd>{human(status?.implementation_conformance || 'unknown')}</dd></dl><button className="button primary full-width" disabled={busy || !live} onClick={() => { void run(() => post('/v1/verify', { subject_refs: [{id:record.id,revision:record.revision,hash:record.record_hash}], profile: 'model' })); }}>{busy ? <LoaderCircle size={15} className="spin"/> : <Play size={15}/>}Check supported model</button><p className="input-hint">Checks the formal expression. A model result does not prove that source code implements the rule.</p><h3>Review adoption</h3><p className="input-hint">Confirming adopts this rule within its stated scope. Source observations and agent suggestions do not establish human intent or correctness.</p>{record.intended_status === 'rejected' ? <p className="notice warning-notice">This proposal was rejected. Re-propose it through a reviewed revision before considering adoption.</p> : <div className="inspector-actions">{(['confirmed','rejected','proposed'] as const).map(adoption => <button key={adoption} className="button secondary full-width" disabled={busy || !live || record.intended_status === adoption || record.enforcement_mode === 'enforced'} onClick={() => { void run(() => post('/v1/objects/propose', { object: { ...raw, revision: record.revision + 1, intended_status: adoption, status: { ...record.status, adoption } }, expected_revision: record.revision, expected_hash: record.record_hash })); }}>{adoption === 'confirmed' ? 'Accept within this scope' : adoption === 'rejected' ? 'Reject proposal' : 'Defer adoption'}</button>)}</div>}{record.enforcement_mode === 'enforced' && <p className="input-hint">Protected changes need the human approval adapter, which is not yet available.</p>}<h3>Implementation checks</h3>{snapshot.implementation_profiles?.filter(profile => profile.subject_ids.includes(record.id)).length ? snapshot.implementation_profiles.filter(profile => profile.subject_ids.includes(record.id)).map(profile => <button key={profile.id} className="button secondary full-width" disabled={busy || !live} onClick={() => { void run(() => post('/v1/implementation-check', { project: { id:snapshot.project.id,root:snapshot.project.root,worktree_id:snapshot.project.worktree_id }, profile_id:profile.id,expected_profile_hash:profile.hash })); }}><Play size={15}/>{profile.name}</button>) : <p className="input-hint">No host-authorized test profile is registered. A model check does not execute source. Preview a test policy in the CLI and explicitly enable it on engine startup.</p>}</>}
        {record.kind === 'proof' && <><EvidenceSummary record={record} files={snapshot.files} onSelect={onSelect}/><div className={`evidence-result ${status?.evidence === 'stale' ? 'stale' : ''}`}><ShieldCheck size={21}/><div><span>Recorded result</span><strong>{human(status?.evidence || record.result || 'unknown')}</strong></div></div>{asList(status?.stale_reasons).map((reason, i) => <p className="notice warning-notice" key={i}>{text(reason)}</p>)}<dl className="details-list"><dt>Method</dt><dd>{human(record.method)}</dd><dt>Backend</dt><dd>{text(record.backend)} {text(record.backend_version)}</dd><dt>Checked</dt><dd>{date(text(record.checked_at))}</dd><dt>Implementation</dt><dd>{human(status?.implementation_conformance || 'unknown')}</dd></dl><h3>Claim</h3><p>{text(record.claim)}</p><button className="button secondary full-width" disabled={busy || !live} onClick={() => {void run(() => api('/v1/evidence/'+encodeURIComponent(record.id)+'/artifacts'));}}>Inspect captured check output</button><h3>Limitations</h3><ul className="limitation-list">{asList(record.limitations).map((item, index) => <li key={index}>{text(item)}</li>)}</ul><details><summary>Replay instructions</summary><p className="small">{text(record.replay_instructions)}</p></details></>}
        {record.kind === 'knowledge' && <><div className="metadata-chips"><Badge quiet value={record.visibility}/><Badge quiet value={record.version ? 'v' + text(record.version) : ''}/><Badge quiet value={record.license}/></div><TextList title="Definitions" values={record.definitions}/><TextList title="Assumptions" values={record.assumptions}/><TextList title="Applicability" values={record.applicability}/><TextList title="Limitations" values={record.limitations}/></>}
        {record.kind === 'problem' && <><h3>Original request</h3><p>{text(record.original_request)}</p><h3>Goal</h3><p>{text(record.goal)}</p><TextList title="Acceptance criteria" values={record.acceptance_criteria}/><TextList title="Unknowns" values={record.unknowns}/><TextList title="Assumptions" values={record.assumptions}/></>}
        {record.kind === 'decision' && <><h3>Question</h3><p>{text(record.question)}</p><h3>Selected option</h3><p>{text(record.selected_option)}</p><TextList title="Explicit deductions" values={record.explicit_deductions}/><TextList title="Assumptions" values={record.assumptions}/><TextList title="Uncertainties" values={record.uncertainties}/><h3>Authority</h3><p>{text(record.authority)}</p></>}
        {record.kind === 'axiom' && <><p>{text(record.statement)}</p><dl className="details-list"><dt>Assumption class</dt><dd>{human(record.assumption_kind)}</dd><dt>Adoption</dt><dd>{human(record.adoption_status)}</dd></dl>{record.formal_expression !== undefined && <Formula value={record.formal_expression}/>}<TextList title="Validity conditions" values={record.validity_conditions}/></>}
        {record.kind === 'binding' && <><button className="source-link" onClick={() => onSelect('file:' + text(record.relative_path))}><FileCode2 size={16}/><span>{text(record.relative_path)}</span><ChevronRight size={14}/></button><dl className="details-list"><dt>Symbol</dt><dd className="mono break">{text(record.qualified_symbol)}</dd><dt>Relationship</dt><dd>{human(record.binding_kind)}</dd><dt>Resolution</dt><dd><Badge value={record.resolution_status}/></dd><dt>Confidence</dt><dd>{text(record.confidence)}</dd></dl><pre>{text(record.signature)}</pre><p className="input-hint">A source binding records declared correspondence. It is not an equivalence proof.</p></>}
        {record.kind === 'entity' && <><h3>Attributes</h3>{asList(record.attributes).map((item, i) => { const attribute = asData(item); return <div className="attribute" key={i}><code>{text(attribute.name)}</code><span>{text(attribute.type)}{attribute.unit ? ' · ' + text(attribute.unit) : ''}</span></div>; })}<TextList title="Identity keys" values={record.identity_keys}/></>}
        {record.kind === 'state' && <><h3>State variables</h3>{asList(record.variables).map((item, i) => { const variable = asData(item); return <div className="attribute" key={i}><code>{text(variable.id)}</code><span>{text(variable.type)}</span></div>; })}<h3>Time model</h3><pre>{JSON.stringify(record.time_model, null, 2)}</pre></>}
        {record.kind === 'transformation' && <><TextList title="Effects" values={record.effects}/><TextList title="Atomicity requirements" values={record.atomicity_requirements}/><TextList title="Reads" values={record.read_set}/><TextList title="Writes" values={record.write_set}/></>}
        {record.kind === 'objective' && <><dl className="details-list"><dt>Direction</dt><dd>{text(record.direction)}</dd><dt>Priority</dt><dd>{text(record.priority)}</dd><dt>Owner</dt><dd>{text(record.owner)}</dd></dl><h3>Tradeoff policy</h3><p>{text(record.tradeoff_policy)}</p></>}
        {record.kind === 'evolution' && <><EvolutionCompletion live={live} id={record.id} revision={record.revision} state={text(record.state)} api={completionApi} refresh={refresh}/><h3>Intent</h3><p>{text(record.intent)}</p><div className="diff-summary"><span><Braces size={15}/>{asList(diff?.semantic_changes).length} formal changes</span><span><FileCode2 size={15}/>{asList(diff?.code_changes).length} source changes</span></div><h3>Semantic changes</h3>{asList(diff?.semantic_changes).length ? asList(diff?.semantic_changes).map((item, i) => { const change = asData(item); return <div key={i} className="semantic-change"><button className="change-link" onClick={() => onSelect(text(asData(change.object_ref).id))}><Badge value={change.operation}/><span>{shortId(text(asData(change.object_ref).id))}</span><ChevronRight size={14}/></button>{asData(change.before).expression !== undefined && <><span className="eyebrow">Before</span><Formula value={asData(change.before).expression}/></>}{asData(change.after).expression !== undefined && <><span className="eyebrow">After</span><Formula value={asData(change.after).expression}/></>}</div>; }) : <p className="muted small">No recorded semantic changes.</p>}<h3>Source changes</h3>{asList(diff?.code_changes).length ? asList(diff?.code_changes).map((item, i) => { const change = asData(item); return <button key={i} className="source-link" onClick={() => { void run(async () => { const code = await api<Data>(`/v1/code/diff?path=${encodeURIComponent(text(change.path))}&evolution_id=${encodeURIComponent(record.id)}`); setDiff(previous => ({ ...previous, source: code })); return { path: code.path, limitations: code.limitations }; }); }}><FileCode2 size={15}/><span>{text(change.path)}</span><ChevronRight size={14}/></button>; }) : <p className="muted small">No recorded source changes.</p>}<TextList title="Unresolved" values={record.unresolved}/><div className="inspector-actions"><button className="button secondary full-width" disabled={busy || !live} onClick={() => { void run(() => post(`/v1/evolutions/${encodeURIComponent(record.id)}/rollback-preview`)); }}><GitCompareArrows size={15}/>Preview rollback</button></div><p className="input-hint">Preview only. Restoring source requires a reviewed change and authorization.</p></>}
        <div className="provenance"><h3>Provenance</h3><span>{record.provenance?.actor_id || 'Unknown actor'}<Badge quiet value={record.provenance?.actor_type || 'unknown'}/></span><p>{record.provenance?.created_at ? date(record.provenance.created_at) : 'No timestamp available'}</p><p className="small muted">Declared identity · not authenticated attribution</p></div>
        {record.kind !== 'proof' && record.kind !== 'evolution' && !editing && <button className="button secondary full-width" onClick={beginEdit}><Code2 size={15}/>Propose a revision</button>}
      </>}
      {editing && <section className="proposal-editor"><div className="modal-heading"><h3>{review ? 'Review proposed revision' : 'Edit proposed revision'}</h3><button className="icon-button" aria-label="Cancel proposal" onClick={() => { setEditing(false); setReview(null); }}><X size={16}/></button></div><p className="input-hint">The engine validates the complete record and checks revision {record?.revision} before saving.</p>{review ? <><pre>{JSON.stringify(review, null, 2)}</pre><button className="button primary full-width" disabled={busy || !live} onClick={() => { void run(async () => { const saved = await post('/v1/objects/propose', { object: review, expected_revision: record?.revision, expected_hash: record?.record_hash }); setEditing(false); setReview(null); return { saved: asData(saved).id, revision: asData(saved).revision }; }); }}>Save proposed revision</button><button className="text-button" onClick={() => setReview(null)}>Return to editing</button></> : <><label className="sr-only" htmlFor="proposal">Proposed record JSON</label><textarea id="proposal" value={proposal} onChange={event => setProposal(event.target.value)} spellCheck={false}/><button className="button primary full-width" onClick={reviewEdit}>Review revision</button></>}</section>}
      {diff && (file || diff.source) && <SourceDiff data={asData(diff.source || diff)}/>}
      {result !== null && <section className="action-result"><h3>Engine response</h3><pre>{JSON.stringify(result, null, 2)}</pre></section>}
    </>}
  </div></aside>;
}
function TextList({ title, values }: { title: string; values: unknown }) { const items = asList(values); return items.length ? <><h3>{title}</h3><ul className="limitation-list">{items.map((item, i) => <li key={i}>{typeof item === 'object' && asData(item).id ? <code>{text(asData(item).id)}</code> : text(item)}</li>)}</ul></> : null; }
function SourceDiff({ data }: { data: Data }) { return <section className="source-diff"><h3>Source snapshots</h3><p className="mono small break">{text(data.path)}</p>{asList(data.limitations).map((item, i) => <p key={i} className="input-hint">{text(item)}</p>)}<details open><summary>Before{data.before_hash ? ' · ' + shortId(text(data.before_hash)) : ' · unavailable'}</summary><pre>{text(data.before) || 'No earlier snapshot available.'}</pre></details><details open><summary>After{data.after_hash ? ' · ' + shortId(text(data.after_hash)) : ' · unavailable'}</summary><pre>{text(data.after) || 'No later snapshot available.'}</pre></details></section>; }

createRoot(document.getElementById('root')!).render(<React.StrictMode><App/></React.StrictMode>);

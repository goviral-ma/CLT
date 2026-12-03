import React, { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Activity, BookOpen, Box, Braces, Check, CheckCircle2, CircleAlert, Code2, ExternalLink, FileCheck2, Folder, FolderOpen, FolderPlus, Info, Layers3, LoaderCircle, Monitor, Network, Plug, Plus, RefreshCw, SearchCheck, Settings2, ShieldCheck, Terminal, Trash2, Undo2, X, type LucideIcon } from 'lucide-react';
import { desktop, type AgentPreview, type AgentStatus, type AgentTestResult, type DesktopProject, type DesktopSettings, type DesktopState, type ProjectCandidate } from './bridge';
import { AgentHandoffDialog } from './AgentHandoff';
import { BrandLogo } from './BrandLogo';
import { CltGuideButton } from './Guide';
import { connectAgent, testAgentServer, type AgentConnectionResult } from './agent-connection';
import type { AgentHandoffApi } from '../contracts';
import './styles.css';

type View = 'project' | 'agents' | 'settings';
const formatError = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);
const json = (value: unknown) => value === null || value === undefined ? 'No CLT entry exists.' : typeof value === 'string' ? value : JSON.stringify(value, null, 2);
const platformName = (platform: string) => ({ darwin: 'macOS', win32: 'Windows', linux: 'Linux' }[platform] || platform);

function App() {
  const [state, setState] = useState<DesktopState | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [view, setView] = useState<View>('project');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [candidate, setCandidate] = useState<ProjectCandidate | null>(null);
  const [name, setName] = useState('');
  const [initialize, setInitialize] = useState(true);
  const [agents, setAgents] = useState<AgentStatus[]>([]);
  const [agentsLoading, setAgentsLoading] = useState(false);
  const [preview, setPreview] = useState<AgentPreview | null>(null);
  const [previewProjectId, setPreviewProjectId] = useState('');
  const [connection, setConnection] = useState<AgentConnectionResult | null>(null);
  const [connectionPhase, setConnectionPhase] = useState<'saving' | 'testing'>('saving');
  const [undoClient, setUndoClient] = useState<AgentStatus | null>(null);
  const [removeProject, setRemoveProject] = useState<DesktopProject | null>(null);
  const [tests, setTests] = useState<Record<string, AgentTestResult>>({});
  const [diagnostics, setDiagnostics] = useState<Record<string, unknown> | null>(null);
  const [bootError, setBootError] = useState('');
  const [handoffOpen, setHandoffOpen] = useState(false);
  const agentGeneration = useRef(0);
  const project = state?.projects.find(item => item.id === selectedId) || null;
  const handoffApi = useMemo<AgentHandoffApi | null>(() => {
    const bridge = desktop;
    if (!bridge || !selectedId) return null;
    return {
      getWorkspace: () => bridge.getAgentWorkspace({ projectId: selectedId }),
      preview: input => bridge.previewAgentHandoff({ projectId: selectedId, ...input }),
      copy: input => bridge.copyAgentHandoff({ projectId: selectedId, ...input }),
      open: input => bridge.openAgent({ projectId: selectedId, ...input }),
    };
  }, [selectedId]);

  const acceptState = useCallback((next: DesktopState) => {
    setState(next);
    setSelectedId(previous => previous && next.projects.some(item => item.id === previous) ? previous : next.projects[0]?.id || null);
  }, []);
  const refresh = useCallback(async () => {
    if (!desktop) return;
    try { acceptState(await desktop.getState()); setBootError(''); }
    catch (cause) { setBootError(formatError(cause)); }
  }, [acceptState]);
  useEffect(() => { void refresh(); return desktop?.onState(acceptState); }, [acceptState, refresh]);
  const refreshAgents = useCallback(async (projectId: string) => {
    if (!desktop) return;
    const generation = ++agentGeneration.current;
    setAgentsLoading(true);
    try { const next = await desktop.agentStatuses({ projectId }); if (generation === agentGeneration.current) setAgents(next); }
    catch (cause) { if (generation === agentGeneration.current) { setError(formatError(cause)); setAgents([]); } }
    finally { if (generation === agentGeneration.current) setAgentsLoading(false); }
  }, []);
  useEffect(() => {
    setTests({}); setDiagnostics(null); setAgents([]); setError(''); setNotice(''); setHandoffOpen(false); setConnection(null);
    if (selectedId) void refreshAgents(selectedId); else agentGeneration.current++;
  }, [selectedId, refreshAgents]);
  const run = async (label: string, action: () => Promise<void>) => {
    if (busy) return;
    setBusy(label); setError(''); setNotice('');
    try { await action(); }
    catch (cause) { setError(formatError(cause)); }
    finally { setBusy(''); }
  };
  const chooseProject = () => run('choose-project', async () => {
    const folder = await desktop!.chooseProject();
    if (folder) { setCandidate(folder); setName(folder.name); setInitialize(true); }
  });
  const addProject = () => run('add-project', async () => {
    if (!candidate) return;
    const next = await desktop!.addProject({ path: candidate.path, initialize: !candidate.initialized && initialize, name: name.trim() || candidate.name });
    acceptState(next); setSelectedId(next.projects.find(item => item.path === candidate.path)?.id || next.projects[0]?.id || null);
    setCandidate(null); setView('project'); setNotice('Project added. Your source stays in its existing folder.');
  });
  const openExplorer = () => run('open-explorer', async () => {
    if (!project) return;
    await desktop!.openExplorer({ projectId: project.id }); await refresh();
  });
  const reviewAgent = (client: AgentStatus) => run('preview-' + client.id, async () => {
    if (!project) return;
    setPreview(await desktop!.previewAgent({ projectId: project.id, clientId: client.id })); setPreviewProjectId(project.id);
  });
  const applyAgent = () => run('apply-agent', async () => {
    if (!preview || !previewProjectId) return;
    setConnectionPhase('saving');
    setTests(previous => { const next = { ...previous }; delete next[preview.clientId]; return next; });
    const result = await connectAgent(desktop!, { projectId: previewProjectId, clientId: preview.clientId, previewHash: preview.previewHash }, preview.clientName, () => setConnectionPhase('testing'));
    setPreview(null); setConnection(result);
    if (result.test) setTests(previous => ({ ...previous, [result.clientId]: result.test! }));
    await refreshAgents(previewProjectId);
  });
  const testAgent = (client: AgentStatus) => run('test-' + client.id, async () => {
    if (!project) return;
    setTests(previous => { const next = { ...previous }; delete next[client.id]; return next; });
    const result = await testAgentServer(desktop!, { projectId: project.id, clientId: client.id });
    setTests(previous => ({ ...previous, [client.id]: result }));
  });
  const undoAgent = () => run('undo-agent', async () => {
    if (!project || !undoClient) return;
    const clientName = undoClient.name;
    await desktop!.undoAgent({ projectId: project.id, clientId: undoClient.id }); setUndoClient(null);
    await refreshAgents(project.id); setTests({}); setNotice(`The saved CLT configuration change for ${clientName} was undone.`);
  });
  const updateSettings = (settings: DesktopSettings) => run('settings', async () => acceptState(await desktop!.updateSettings(settings)));

  if (!desktop) return <DesktopRequired/>;
  if (!state) return <div className="boot-screen"><Brand large/><div className="boot-card">{bootError ? <><CircleAlert size={28}/><h1>CLT couldn’t open.</h1><p>{bootError}</p><button className="button primary" onClick={() => { void refresh(); }}>Try again</button></> : <><LoaderCircle size={25} className="spin"/><h1>Opening your workspace</h1><p>Loading local projects and runtime settings.</p></>}</div></div>;
  const configured = agents.filter(item => item.configured).length;
  return <div className="desktop-shell">
    <a className="skip-link" href="#main">Skip to content</a>
    <aside className="project-rail">
      <Brand/>
      <div className="rail-heading"><span className="eyebrow">PROJECTS</span><button className="icon-button" onClick={() => { void chooseProject(); }} disabled={!!busy} aria-label="Add project"><Plus size={18}/></button></div>
      <nav className="project-list" aria-label="Local projects">{state.projects.length ? state.projects.map(item => <button key={item.id} className={`project-select ${item.id === project?.id ? 'selected' : ''}`} onClick={() => { setSelectedId(item.id); setView('project'); }} disabled={!!busy}><span className="project-symbol"><Folder size={17}/></span><span><strong>{item.name}</strong><small>{item.engine === 'running' ? 'Monitoring' : item.engine === 'error' ? 'Needs attention' : 'Local project'}</small></span>{item.engine === 'running' && <span className="state-dot" aria-label="Engine running"/>}</button>) : <div className="rail-empty"><Folder size={22}/><p>Your projects will appear here.</p></div>}</nav>
      <button className="button rail-add" onClick={() => { void chooseProject(); }} disabled={!!busy}><FolderPlus size={16}/>Add project</button>
      <div className="rail-bottom"><CltGuideButton className="rail-link"/><button className={`rail-link ${view === 'settings' ? 'active' : ''}`} onClick={() => setView('settings')} disabled={!!busy}><Settings2 size={17}/>Settings & about</button><div className="runtime-indicator"><span className={`runtime-icon ${state.runtime.ready ? 'ready' : ''}`}><Monitor size={15}/></span><span>{state.runtime.ready ? 'Bundled runtime ready' : 'Runtime needs attention'}<small>CLT {state.version} · {platformName(state.platform)}</small></span></div></div>
    </aside>
    <div className="desktop-workspace">
      <header className="desktop-topbar"><span>Local workspace</span><div className="local-chip"><ShieldCheck size={14}/>Your files stay local</div></header>
      <main id="main" className="desktop-main" tabIndex={-1}>
        {bootError && <Notice tone="warning">{bootError}</Notice>}
        {error && !candidate && !preview && !undoClient && !removeProject && <Notice tone="warning" onDismiss={() => setError('')}>{error}</Notice>}
        {notice && <Notice onDismiss={() => setNotice('')}>{notice}</Notice>}
        {!state.runtime.ready && <Notice tone="warning"><strong>The bundled runtime is not ready.</strong> {state.runtime.detail || 'Open diagnostics or reinstall the application package to restore its runtime.'}</Notice>}
        {view === 'settings' ? <Settings state={state} busy={!!busy} onSettings={settings => { void updateSettings(settings); }}/>
          : !project ? <Welcome busy={!!busy} onChoose={() => { void chooseProject(); }}/>
            : <>
              <div className="project-header"><div><span className="eyebrow">YOUR PROJECT</span><h1>{project.name}</h1><p className="project-path"><Folder size={14}/><span>{project.path}</span></p></div><div className="project-header-actions">{state.platform === 'darwin' && <button className="button secondary" disabled={!!busy || !state.runtime.ready} onClick={() => setHandoffOpen(true)}><ExternalLink size={16}/>Work with agent</button>}<button className="button primary" disabled={!!busy || !state.runtime.ready} onClick={() => { void openExplorer(); }}>{busy === 'open-explorer' ? <LoaderCircle size={16} className="spin"/> : <Network size={16}/>}Open Explorer</button></div></div>
              <div className="workspace-tabs" role="tablist" aria-label="Project setup"><button role="tab" aria-selected={view === 'project'} className={view === 'project' ? 'active' : ''} onClick={() => setView('project')}><Layers3 size={16}/>Overview</button><button role="tab" aria-selected={view === 'agents'} className={view === 'agents' ? 'active' : ''} onClick={() => setView('agents')}><Plug size={16}/>Agents & MCP<span className="count">{configured}</span></button></div>
              {view === 'project' ? <>
                <div className="setup-ribbon" aria-label="Project setup progress"><SetupStep icon={FolderOpen} done label="Project added" detail="Canonical knowledge is ready" onClick={() => setView('project')}/><SetupStep icon={Plug} done={configured > 0} label="Connect an agent" detail={configured ? `${configured} client ${configured === 1 ? 'configuration' : 'configurations'} saved` : 'Register CLT’s MCP server'} onClick={() => setView('agents')}/><SetupStep icon={Network} done={project.engine === 'running'} label="Explore your system" detail={project.engine === 'running' ? 'Engine is monitoring saved changes' : 'Open the live knowledge workspace'} onClick={() => { void openExplorer(); }} disabled={!!busy || !state.runtime.ready}/></div>
                {project.error && <Notice tone="warning">{project.error}</Notice>}
                <section className="panel overview-panel"><div className="panel-heading"><span className="section-icon"><Network size={20}/></span><div><h2>Your system, made inspectable.</h2><p>Rules, assumptions, source, evidence, and history share one local engine.</p></div><EngineBadge engine={project.engine}/></div><div className="explorer-features"><Feature icon={Box} title="System" description="Inspect formal records and their declared connections."/><Feature icon={Activity} title="Activity" description="Follow real saved edits and verification events."/><Feature icon={Layers3} title="Evolution" description="Compare source and formal changes over time."/><Feature icon={BookOpen} title="Knowledge" description="Reuse definitions while checking their assumptions."/></div><div className="panel-footer"><span><Info size={15}/>Model evidence and implementation conformance remain distinct.</span><button className="text-button" disabled={!!busy || !state.runtime.ready} onClick={() => { void openExplorer(); }}>Open workspace<ExternalLink size={14}/></button></div></section>
                <div className="overview-secondary"><section className="panel agent-callout"><span className="section-icon"><Plug size={22}/></span><h2>Ask your agent. Preserve what changes.</h2><p>Discover source-backed rules and equations, or request a project change. Your agent proposes the formal records; CLT watches saved files and preserves evidence.</p><div className="agent-callout-actions">{state.platform === 'darwin' && <button className="button secondary" disabled={!!busy || !state.runtime.ready} onClick={() => setHandoffOpen(true)}><ExternalLink size={15}/>Work with agent</button>}<button className="text-button" onClick={() => setView('agents')}>Configure MCP</button></div></section><section className="panel health-card"><div className="small-heading"><h2>Project health</h2><Terminal size={18}/></div><dl><div><dt>Canonical storage</dt><dd>Initialized</dd></div><div><dt>Engine</dt><dd><EngineBadge engine={project.engine}/></dd></div><div><dt>Runtime</dt><dd>{state.runtime.ready ? state.runtime.version || 'Bundled' : 'Unavailable'}</dd></div></dl><div className="health-actions"><button className="text-button" disabled={!!busy} onClick={() => { void run('diagnose', async () => setDiagnostics(await desktop!.diagnose({projectId:project.id}))); }}>{busy === 'diagnose' ? <LoaderCircle size={14} className="spin"/> : <SearchCheck size={15}/>}Run diagnostics</button><button className="icon-button muted" aria-label="Remove project from list" disabled={!!busy} onClick={() => { setRemoveProject(project); setError(''); }}><Trash2 size={15}/></button></div></section></div>
                {diagnostics && <section className="panel diagnostics"><div className="panel-heading"><h2>Diagnostic results</h2><button className="icon-button" aria-label="Close diagnostics" onClick={() => setDiagnostics(null)}><X size={17}/></button></div><pre>{JSON.stringify(diagnostics, null, 2)}</pre></section>}
              </> : <><div className="agent-handoff-callout"><div><h2>Continue in your agent.</h2><p>Start a discovery pass or ask for a change using this project’s CLT tools.</p></div>{state.platform === 'darwin' && <button className="button primary" disabled={!!busy || !state.runtime.ready} onClick={() => setHandoffOpen(true)}><ExternalLink size={16}/>Work with agent</button>}</div><Agents agents={agents} loading={agentsLoading} busy={busy} tests={tests} runtimeReady={state.runtime.ready} onRefresh={() => { void refreshAgents(project.id); }} onReview={client => { void reviewAgent(client); }} onTest={client => { void testAgent(client); }} onUndo={client => { setUndoClient(client); setError(''); }}/></>} 
            </>}
      </main>
    </div>
    {handoffOpen && handoffApi && <AgentHandoffDialog api={handoffApi} onClose={() => setHandoffOpen(false)}/>}
    {candidate && <Modal title={candidate.initialized ? 'Add this CLT project' : 'Set up your project'} onClose={() => { if (!busy) { setCandidate(null); setError(''); } }} busy={!!busy}><div className="modal-icon"><FolderOpen size={25}/></div><p>{candidate.initialized ? 'CLT knowledge already exists in this folder. Add it to your local project list.' : 'Initialize local CLT knowledge alongside your existing source.'}</p><div className="path-box"><Folder size={16}/><span>{candidate.path}</span></div><label className="field-label" htmlFor="project-name">Project name</label><input id="project-name" className="text-input" value={name} onChange={event => setName(event.target.value)} disabled={!!busy} maxLength={200}/>{!candidate.initialized && <label className="check-row"><input type="checkbox" checked={initialize} disabled={!!busy} onChange={event => setInitialize(event.target.checked)}/><span><strong>Initialize CLT in this folder</strong><small>Add canonical knowledge under <code>.clt/</code> without changing source or Git history.</small></span></label>}{!candidate.initialized && <details className="config-path"><summary>Preview CLT files and configuration</summary><ul><li><code>.clt/dna.yaml</code> — project identity and formal-record references</li><li><code>.clt/config.yaml</code> — scan scope, offline defaults and verification settings</li><li><code>.clt/.gitignore</code> — excludes local credentials and derived state</li><li>Empty record folders for entities, assumptions, laws, states, transformations, objectives, knowledge, problems, evidence, decisions, evolution and bindings</li><li><code>.clt/.local/</code> — private runtime state; index and event/source artifacts are added when the engine starts</li></ul><p className="input-hint">No source, root Git configuration or agent settings are changed by initialization.</p></details>}<div className="review-note"><ShieldCheck size={17}/><span>Agent settings are reviewed separately. Adding a project does not connect or grant access to an agent.</span></div>{error && <Notice tone="warning">{error}</Notice>}<div className="modal-actions"><button className="button secondary" onClick={() => setCandidate(null)} disabled={!!busy}>Cancel</button><button className="button primary" disabled={!!busy || !name.trim() || (!candidate.initialized && !initialize)} onClick={() => { void addProject(); }}>{busy === 'add-project' ? <LoaderCircle size={16} className="spin"/> : <Plus size={16}/>} {candidate.initialized ? 'Add project' : 'Initialize and add project'}</button></div></Modal>}
    {preview && <Modal title={`Connect ${preview.clientName}`} wide onClose={() => { if (!busy) { setPreview(null); setError(''); } }} busy={!!busy}><p>Review the CLT server entry before updating this client’s configuration.</p><div className="path-box"><FileCheck2 size={16}/><span>{preview.configPath}</span></div><ul className="preview-summary">{preview.summary.map((item, index) => <li key={index}><Check size={15}/><span>{item}</span></li>)}</ul><div className="diff-grid"><section><span className="eyebrow">CURRENT CLT ENTRY</span><pre>{json(preview.before)}</pre></section><section><span className="eyebrow">PROPOSED CLT ENTRY</span><pre>{json(preview.after)}</pre></section></div><p className="input-hint">Server name: <code>{preview.serverKey}</code>. Only the CLT entry is shown here; unrelated configuration stays private.</p>{preview.requiresRestart && <Notice tone="neutral"><RefreshCw size={16}/><span>The client may need to restart or reload its MCP configuration after this change.</span></Notice>}{error && <Notice tone="warning">{error}</Notice>}<div className="modal-actions"><button className="button secondary" disabled={!!busy} onClick={() => setPreview(null)}>Cancel</button><button className="button primary" disabled={!!busy} onClick={() => { void applyAgent(); }}>{busy === 'apply-agent' ? <LoaderCircle size={16} className="spin"/> : <Plug size={16}/>} {busy === 'apply-agent' ? connectionPhase === 'testing' ? 'Testing MCP server…' : 'Saving configuration…' : 'Apply reviewed change'}</button></div></Modal>}
    {connection && <ConnectionResultDialog result={connection} onClose={() => setConnection(null)}/> }
    {undoClient && <Modal title={`Undo ${undoClient.name} setup`} onClose={() => { if (!busy) { setUndoClient(null); setError(''); } }} busy={!!busy}><div className="modal-icon"><Undo2 size={23}/></div><p>Restore the configuration saved before CLT’s last change. If the file was edited afterward, CLT will report a conflict instead of overwriting it.</p><div className="path-box"><FileCheck2 size={16}/><span>{undoClient.configPath}</span></div>{error && <Notice tone="warning">{error}</Notice>}<div className="modal-actions"><button className="button secondary" disabled={!!busy} onClick={() => setUndoClient(null)}>Cancel</button><button className="button primary" disabled={!!busy} onClick={() => { void undoAgent(); }}>{busy === 'undo-agent' ? <LoaderCircle size={16} className="spin"/> : <Undo2 size={16}/>}Undo CLT configuration</button></div></Modal>}
    {removeProject && <Modal title="Remove project from list?" onClose={() => { if (!busy) { setRemoveProject(null); setError(''); } }} busy={!!busy}><p><strong>{removeProject.name}</strong> will leave this desktop project list. Its source, canonical knowledge, and history remain in the original folder.</p><div className="path-box"><Folder size={16}/><span>{removeProject.path}</span></div><p className="input-hint">Existing agent configurations are managed separately in Agents & MCP.</p>{error && <Notice tone="warning">{error}</Notice>}<div className="modal-actions"><button className="button secondary" disabled={!!busy} onClick={() => setRemoveProject(null)}>Cancel</button><button className="button secondary danger" disabled={!!busy} onClick={() => { void run('remove-project', async () => { acceptState(await desktop!.removeProject({projectId:removeProject.id})); setRemoveProject(null); setView('project'); }); }}>{busy === 'remove-project' ? <LoaderCircle size={16} className="spin"/> : <Trash2 size={16}/>}Remove from list</button></div></Modal>}
  </div>;
}

function Brand({large=false}:{large?:boolean}) { return <div className={`brand ${large?'large':''}`}><BrandLogo context="DESKTOP"/></div>; }
function EngineBadge({engine}:{engine:DesktopProject['engine']}) { return <span className={`badge ${engine==='running'?'positive':engine==='error'?'warning':''}`}>{engine==='running'?<Activity size={12}/>:engine==='error'?<CircleAlert size={12}/>:<Monitor size={12}/>} {engine==='running'?'Monitoring':engine==='error'?'Needs attention':'Stopped'}</span>; }
function Notice({children,tone='success',onDismiss}:{children:ReactNode;tone?:'success'|'warning'|'neutral';onDismiss?:()=>void}) { return <div className={`notice ${tone}`} role={tone==='warning'?'alert':'status'}>{tone==='warning'?<CircleAlert size={17}/>:tone==='success'?<CheckCircle2 size={17}/>:null}<div>{children}</div>{onDismiss&&<button className="icon-button" onClick={onDismiss} aria-label="Dismiss message"><X size={15}/></button>}</div>; }
function Feature({icon:Icon,title,description}:{icon:LucideIcon;title:string;description:string}){return <div className="feature"><Icon size={18}/><h3>{title}</h3><p>{description}</p></div>;}
function SetupStep({icon:Icon,label,detail,done,onClick,disabled=false}:{icon:LucideIcon;label:string;detail:string;done?:boolean;onClick:()=>void;disabled?:boolean}) {return <button className={`setup-step ${done?'done':''}`} onClick={onClick} disabled={disabled}><span className="setup-icon">{done?<Check size={17}/>:<Icon size={17}/>}</span><span><strong>{label}</strong><small>{detail}</small></span></button>;}
function Welcome({busy,onChoose}:{busy:boolean;onChoose:()=>void}) { return <section className="welcome"><span className="eyebrow">YOUR LOCAL INTELLIGENCE LAYER</span><h1>Start with your project.</h1><p className="welcome-lead">Preserve the rules, knowledge, and evidence behind your software. Keep working in the editor and agent you already use.</p><button className="button primary" disabled={busy} onClick={onChoose}><FolderPlus size={17}/>Choose a project folder</button><div className="clt-guide-welcome-link"><CltGuideButton className="button secondary" label="New to CLT? Start here"/></div><div className="welcome-flow"><Feature icon={FolderOpen} title="Add your project" description="Select an existing folder. CLT keeps formal knowledge alongside your source."/><Feature icon={Plug} title="Connect an agent" description="Review and register CLT’s MCP tools in a supported coding client."/><Feature icon={Network} title="Understand changes" description="Inspect real activity, rules, evidence, and evolution in Explorer."/></div><div className="welcome-note"><ShieldCheck size={19}/><span><strong>Local by design.</strong> No cloud account, external AI call, or package-manager setup is required for the installed runtime.</span></div></section>; }

function Agents({agents,loading,busy,tests,runtimeReady,onRefresh,onReview,onTest,onUndo}:{agents:AgentStatus[];loading:boolean;busy:string;tests:Record<string,AgentTestResult>;runtimeReady:boolean;onRefresh:()=>void;onReview:(client:AgentStatus)=>void;onTest:(client:AgentStatus)=>void;onUndo:(client:AgentStatus)=>void}) {
  return <section className="agents-view"><div className="section-title"><div><span className="eyebrow">AGENT INTEGRATION</span><h2>Connect your existing tools.</h2><p>CLT registers its local MCP server with a supported client. Every configuration change starts with a preview.</p></div><button className="button secondary" disabled={!!busy||loading} onClick={onRefresh}><RefreshCw size={15} className={loading?'spin':''}/>Refresh</button></div><div className="integration-note"><ShieldCheck size={18}/><span>The connection gives an agent access to this project’s CLT tools. The agent’s own permissions and approval controls still apply.</span></div>{loading&&!agents.length?<div className="loading-panel"><LoaderCircle size={23} className="spin"/><p>Checking local client configurations…</p></div>:!agents.length?<div className="panel empty-panel"><Plug size={28}/><h3>No client information is available.</h3><p>Refresh to check the supported local adapters. If a configuration is unreadable, review its diagnostic message.</p></div>:<div className="agent-grid">{agents.map(client=><article className="panel agent-card" key={client.id}><div className="agent-card-top"><span className="agent-icon"><Code2 size={23}/></span><span className={`badge ${client.configured?'positive':''}`}>{client.configured?<Check size={12}/>:null}{client.supported === false ? 'Unavailable' : client.configured?'Configuration saved':client.detected?'Detected locally':'Setup available'}</span></div><h3>{client.name}</h3><p>{client.detail}</p><details className="config-path"><summary>Configuration location</summary><code>{client.configPath}</code></details><div className="agent-actions"><button className={`button ${client.configured?'secondary':'primary'}`} disabled={!!busy||!runtimeReady||client.supported===false} onClick={()=>onReview(client)}>{busy==='preview-'+client.id?<LoaderCircle size={15} className="spin"/>:<Plug size={15}/>} {client.configured?'Review configuration':'Set up CLT'}</button>{client.configured&&<button className="button secondary" disabled={!!busy||!runtimeReady} onClick={()=>onTest(client)}>{busy==='test-'+client.id?<LoaderCircle size={15} className="spin"/>:<SearchCheck size={15}/>}Test server</button>}{client.canUndo&&<button className="icon-button" disabled={!!busy} onClick={()=>onUndo(client)} aria-label={`Undo ${client.name} configuration`} title="Undo CLT configuration"><Undo2 size={16}/></button>}</div>{tests[client.id]&&<TestResult result={tests[client.id]!}/>}</article>)}</div>}<div className="agent-footnote"><Info size={16}/><p>A successful server test checks CLT’s MCP handshake and tools. It does not prove that the other application has loaded its new configuration; restart or reload that client when needed.</p></div></section>;
}
function TestResult({result}:{result:AgentTestResult}){return <div className={`test-result ${result.ok?'passed':'failed'}`} role={result.ok?'status':'alert'}><div>{result.ok?<CheckCircle2 size={16}/>:<CircleAlert size={16}/>}<strong>{result.ok?'MCP server test passed':'MCP server test failed'}</strong></div><p>{result.message}</p>{result.tools!==undefined&&<span>{result.tools} tools discovered</span>}{result.limitations.length>0&&<ul>{result.limitations.map((item,i)=><li key={i}>{item}</li>)}</ul>}</div>;}
function ConnectionResultDialog({result,onClose}:{result:AgentConnectionResult;onClose:()=>void}) {
  const failed = result.status === 'setup-failed' || result.status === 'test-failed';
  const title = {
    'ready': 'MCP server ready',
    'restart-required': 'MCP ready — restart or reload needed',
    'setup-failed': 'MCP setup failed',
    'test-failed': 'Configuration saved — MCP test failed',
  }[result.status];
  return <Modal title={title} onClose={onClose}>
    <div className="modal-icon">{failed ? <CircleAlert size={25}/> : result.status === 'restart-required' ? <RefreshCw size={25}/> : <CheckCircle2 size={25}/>}</div>
    <p role={failed ? 'alert' : 'status'}>{result.message}</p>
    {result.error && <Notice tone="warning">{result.error}</Notice>}
    {result.test && <TestResult result={result.test}/>}
    <div className="modal-actions"><button className="button primary" onClick={onClose}>Done</button></div>
  </Modal>;
}
function Settings({state,busy,onSettings}:{state:DesktopState;busy:boolean;onSettings:(settings:DesktopSettings)=>void}) {return <section className="settings-view"><span className="eyebrow">APPLICATION</span><h1>Settings & about</h1><p className="settings-intro">Local desktop preferences and the runtime that powers your projects.</p><section className="panel settings-panel"><div className="panel-heading"><Settings2 size={19}/><h2>Monitoring</h2></div><Setting label="Start monitoring automatically" description="Start registered project engines when CLT opens." checked={state.settings.startEngineOnOpen} disabled={busy} onChange={value=>onSettings({...state.settings,startEngineOnOpen:value})}/><Setting label="Keep monitoring in the background" description="Keep the app and project watchers running after the last window closes. Quit CLT to stop engines it owns." checked={state.settings.keepRunningInBackground} disabled={busy} onChange={value=>onSettings({...state.settings,keepRunningInBackground:value})}/></section><section className="panel runtime-settings"><div className="panel-heading"><Terminal size={19}/><h2>Bundled runtime</h2><span className={`badge ${state.runtime.ready?'positive':'warning'}`}>{state.runtime.ready?'Ready':'Unavailable'}</span></div><dl className="about-details"><div><dt>Runtime version</dt><dd>{state.runtime.version||'Unavailable'}</dd></div><div><dt>Platform</dt><dd>{platformName(state.platform)}</dd></div></dl>{state.runtime.detail&&<p className="runtime-detail">{state.runtime.detail}</p>}<p className="input-hint">The installer carries the engine, solver and runtime. Node.js or npm setup is not required for normal desktop use.</p></section><section className="panel about-panel"><Brand/><h2>Computational Laws Theory</h2><p>A local-first formal knowledge layer for software projects. Model results remain conditional on their assumptions; implementation conformance and empirical validity are separate.</p><dl className="about-details"><div><dt>Version</dt><dd>{state.version}</dd></div><div><dt>License</dt><dd>Apache License 2.0</dd></div><div><dt>Distribution</dt><dd>Desktop installer and optional IDE extension</dd></div></dl><div className="about-note"><BookOpen size={17}/><span>Open for inspection and contribution. Third-party components retain their own notices. There is no npm package publication in this release process.</span></div></section></section>;}
function Setting({label,description,checked,disabled,onChange}:{label:string;description:string;checked:boolean;disabled:boolean;onChange:(value:boolean)=>void}) {return <label className="setting-row"><span><strong>{label}</strong><small>{description}</small></span><input className="switch-input" type="checkbox" checked={checked} disabled={disabled} onChange={event=>onChange(event.target.checked)} role="switch"/><span className="switch-track" aria-hidden="true"><span/></span></label>;}
function Modal({title,children,onClose,busy=false,wide=false}:{title:string;children:ReactNode;onClose:()=>void;busy?:boolean;wide?:boolean}) {
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const dialog=ref.current;dialog?.showModal();return()=>dialog?.close();},[]);
  return <dialog ref={ref} className={`modal ${wide?'wide':''}`} aria-label={title} onCancel={event=>{event.preventDefault();if(!busy)onClose();}}><div className="modal-heading"><h2>{title}</h2><button className="icon-button" aria-label="Close dialog" onClick={onClose} disabled={busy}><X size={20}/></button></div>{children}</dialog>;
}
function DesktopRequired(){return <div className="boot-screen"><Brand large/><section className="boot-card desktop-required"><Monitor size={32}/><span className="eyebrow">DESKTOP INTERFACE</span><h1>Open this workspace in CLT.</h1><p>Project selection, runtime management, and agent configuration use the Electron desktop bridge. This browser preview has no access to your local settings.</p><div className="review-note"><ShieldCheck size={17}/><span>No sample connections or project status are substituted for the desktop runtime.</span></div></section></div>;}

createRoot(document.getElementById('root')!).render(<App/>);

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, CircleAlert, LoaderCircle, RefreshCw } from 'lucide-react';
import './EvolutionCompletion.css';

export interface EvolutionReadiness {
  evolution_id:string;revision:number;state:string;can_finalize:boolean;
  blockers:{code:string;message:string}[];warnings:string[];unresolved:string[];source_changes:{path:string}[];
}
interface CompletionApi {
  readiness(id:string):Promise<EvolutionReadiness>;
  finalize(id:string,input:{expected_revision:number;unresolved:string[]}):Promise<unknown>;
}
export function EvolutionCompletion({ id, revision, state, api, refresh, live = true }: {live?:boolean;id:string;revision:number;state:string;api:CompletionApi;refresh:()=>Promise<unknown>}) {
  const [report, setReport] = useState<EvolutionReadiness|null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [notes, setNotes] = useState('');
  const generation = useRef(0);
  const closed = ['finalized','aborted','rejected'].includes(state);
  const load = useCallback(async () => {
    const current = ++generation.current;
    setLoading(true);setError('');setReviewing(false);
    try { const next=await api.readiness(id);if(current===generation.current)setReport(next); }
    catch (cause) { if(current===generation.current){const message=(cause as Error).message;setError((cause as {status?:number}).status===404&&message.includes('Route ')?'This project engine is from an older CLT version. Restart the engine with the updated app, then reload your agent’s CLT connection.':message);setReport(null);} }
    finally { if(current===generation.current)setLoading(false); }
  }, [api,id]);
  useEffect(() => { setNotes(''); }, [id]);
  useEffect(() => { setReport(null);setReviewing(false);if (!closed) void load();return()=>{generation.current++;}; }, [load,revision,closed]);
  const finish = async () => {
    if (!live || !report?.can_finalize || saving) return;
    setSaving(true);setError('');
    try { await api.finalize(id,{expected_revision:report.revision,unresolved:notes.split('\n').map(line=>line.trim()).filter(Boolean)});setReviewing(false);await refresh(); }
    catch (cause) { setError((cause as Error).message);setReviewing(false);setReport(null); }
    finally { setSaving(false); }
  };
  if (closed) return <p className="input-hint">This CLT record is closed. Finalized means its history was saved; read the evidence and open questions to see what was established.</p>;
  return <section className="evolution-completion" aria-label="Evolution completion">
    <h3>Finish this CLT record</h3><p>Finishing a coding task or pushing to Git does not close its CLT record. Review what was saved, then finalize it here.</p>
    {loading && <p role="status"><LoaderCircle size={15} className="spin"/>Checking finalization requirements…</p>}
    {error && <div className="notice warning-notice" role="alert"><CircleAlert size={16}/><span>{error}</span></div>}
    {!loading && !report && <button className="button secondary full-width" onClick={() => { void load(); }}><RefreshCw size={15}/>Check readiness again</button>}
    {report && <>
      <div className={`completion-state ${report.can_finalize?'ready':'blocked'}`}><span>{report.can_finalize?<CheckCircle2 size={17}/>:<CircleAlert size={17}/>}</span><strong>{report.can_finalize?'Ready for your review':'Finalization is blocked'}</strong></div>
      {report.blockers.length>0 && <ul className="limitation-list">{report.blockers.map((item,index)=><li key={index}>{item.message}</li>)}</ul>}
      <p className="input-hint">{report.source_changes.length} source {report.source_changes.length===1?'file differs':'files differ'} from the start of this evolution. These changes are a preview until finalization.</p>
      {report.source_changes.length>0 && <details><summary>Review changed files</summary><ul className="completion-files">{report.source_changes.slice(0,30).map(change=><li key={change.path}><code>{change.path}</code></li>)}</ul>{report.source_changes.length>30&&<p className="input-hint">Showing the first 30 files. Use the source diff to inspect the rest.</p>}</details>}
      {report.warnings.length>0 && <><h4>Keep in mind</h4><ul className="limitation-list">{report.warnings.map((warning,index)=><li key={index}>{warning}</li>)}</ul></>}
      {report.unresolved.length>0 && <><h4>Open questions kept in the record</h4><ul className="limitation-list">{report.unresolved.map((item,index)=><li key={index}>{item}</li>)}</ul></>}
      {report.can_finalize && !reviewing && <button className="button primary full-width" disabled={!live||loading||saving} onClick={()=>setReviewing(true)}>Review finalization</button>}
      {report.can_finalize && reviewing && <div className="completion-review"><p>Finalize only when this task is finished. This saves an immutable history record. Unknown checks stay unknown; finalization does not prove the software correct.</p><label htmlFor={'completion-notes-'+id}>Anything still unknown? (optional, one item per line)</label><textarea id={'completion-notes-'+id} value={notes} disabled={!live||saving} onChange={event=>setNotes(event.target.value)} rows={3} maxLength={10000}/><button className="button primary full-width" disabled={!live||saving} onClick={()=>{void finish();}}>{saving?<LoaderCircle size={15} className="spin"/>:<CheckCircle2 size={15}/>}Finalize CLT record</button><button className="text-button" disabled={!live||saving} onClick={()=>setReviewing(false)}>Keep it open</button></div>}
      {!reviewing && <button className="text-button" disabled={!live||loading||saving} onClick={()=>{void load();}}><RefreshCw size={13}/>Refresh checks</button>}
    </>}
  </section>;
}

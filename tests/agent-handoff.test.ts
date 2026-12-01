import { afterEach, expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { MacAgentLauncher, buildAgentPrompt } from '../apps/desktop/src/agent-handoff.js';
import { validateAgentRequest, validateDesktopRequest } from '../apps/desktop/src/security.js';
const roots:string[]=[];
afterEach(async()=>{for(const root of roots.splice(0))await rm(root,{recursive:true,force:true});});
async function fixture(){
  const root=await realpath(await mkdtemp(join(tmpdir(),'clt-agent-handoff-')));roots.push(root);
  const project=join(root,'Project with spaces & $(echo dangerous)');await mkdir(project);
  const applications=join(root,'Applications');await mkdir(applications);
  const calls:{file:string;args:string[]}[]=[];
  const execute=async(file:string,args:string[])=>{calls.push({file,args});if(file==='/usr/bin/plutil')return readFile(args.at(-1)!,'utf8');if(file==='/usr/bin/open')return '';throw new Error('Unexpected executable');};
  const bundle=async(name:string,id:string,schemes:string[]=[])=>{const path=join(applications,name);await mkdir(join(path,'Contents'),{recursive:true});await writeFile(join(path,'Contents/Info.plist'),JSON.stringify({CFBundleIdentifier:id,CFBundleURLTypes:[{CFBundleURLSchemes:schemes}]}));return path;};
  const launcher=new MacAgentLauncher({home:root,platform:'darwin',applicationRoots:[applications],execute});
  return {root,project,calls,bundle,launcher};
}
it('opens exactly one validated Codex app with an encoded project and draft prompt, without a shell or clipboard',async()=>{
  const{project,calls,bundle,launcher}=await fixture();const path=await bundle('ChatGPT.app','com.openai.codex',['codex']);
  const prompt='Inspect x = a * b\nDo not run $(echo example). # & ?';
  const result=await launcher.open('codex',project,prompt);
  const opens=calls.filter(call=>call.file==='/usr/bin/open');expect(opens).toHaveLength(1);expect(opens[0]!.args.slice(0,2)).toEqual(['-a',path]);
  const link=new URL(opens[0]!.args[2]!);expect(link.protocol).toBe('codex:');expect(link.hostname).toBe('threads');expect(link.pathname).toBe('/new');expect(link.searchParams.get('path')).toBe(project);expect(link.searchParams.get('prompt')).toBe(prompt);expect(link.searchParams.has('send')).toBe(false);expect(result.message).toContain('press Send');expect(opens[0]!.args).not.toContain('-n');
});
it('does not mistake a different ChatGPT bundle or an app without codex scheme support for Codex',async()=>{
  const{project,calls,bundle,launcher}=await fixture();await bundle('ChatGPT.app','com.openai.chat',['chatgpt']);await bundle('Codex.app','com.openai.codex',[]);
  expect((await launcher.applications()).find(app=>app.id==='codex')?.path).toBeUndefined();await expect(launcher.open('codex',project,'Inspect')).rejects.toThrow('AGENT_NOT_INSTALLED');expect(calls.filter(call=>call.file==='/usr/bin/open')).toHaveLength(0);
});
it('opens Cursor at the selected folder and Claude as an app, reporting the manual prompt step',async()=>{
  const{project,calls,bundle,launcher}=await fixture();const cursor=await bundle('Cursor.app','com.todesktop.230313mzl4w4u92'),claude=await bundle('Claude.app','com.anthropic.claudefordesktop');
  expect((await launcher.open('cursor',project,'Prompt')).message).toContain('paste into Agent chat');expect((await launcher.open('claude-desktop',project,'Prompt')).message).toContain('tools can access this project');
  expect(calls.filter(call=>call.file==='/usr/bin/open').map(call=>call.args)).toEqual([['-a',cursor,project],['-a',claude]]);
});
it('refuses unsupported platforms and malformed native launch data',async()=>{
  const{root,project,launcher}=await fixture();await expect(new MacAgentLauncher({home:root,platform:'linux'}).open('codex',project,'Prompt')).rejects.toThrow('MAC_ONLY');await expect(launcher.open('codex','relative','Prompt')).rejects.toThrow('INVALID_AGENT_HANDOFF');await expect(launcher.open('codex',project,'a\0b')).rejects.toThrow('INVALID_AGENT_HANDOFF');
});
it('binds discovery and changes to the precise MCP project and preserves evidence limits',()=>{
  const project={name:'Existing app',path:resolve('/tmp/project'),systemId:'dna-one',serverKey:'clt-server-one'};
  const discovery=buildAgentPrompt(project,{clientId:'codex',mode:'discover',request:''});
  for(const value of ['dna-one','clt-server-one',project.path,'clt_context','clt_formalize','clt_begin_evolution','clt_impact','clt_upsert_object','clt_verify','clt_finalize_evolution','Keep application source unchanged','current source hash','identity mismatch','Model proof does not prove source equivalence'])expect(discovery).toContain(value);
  const change=buildAgentPrompt(project,{clientId:'cursor',mode:'change',request:'Change pricing to p = n * r'});expect(change).toContain('Change pricing to p = n * r');expect(change).toContain('Edit normal source and tests');expect(change).not.toContain('Keep application source unchanged');
});
it('rejects cross-project Explorer payloads, arbitrary launch URLs/commands, unknown clients and empty change requests',()=>{
  for(const input of [{clientId:'codex',mode:'discover',request:'',projectId:'other'},{clientId:'codex',mode:'discover',request:'',url:'https://evil.test'},{clientId:'custom-shell',mode:'discover',request:''},{clientId:'codex',mode:'change',request:'  '}])expect(()=>validateAgentRequest('open',input)).toThrow();
  expect(()=>validateAgentRequest('run',{})).toThrow('UNKNOWN_AGENT_METHOD');expect(()=>validateAgentRequest('getWorkspace',{path:'/other'})).toThrow();expect(()=>validateDesktopRequest('openAgent',{projectId:'one',clientId:'codex',mode:'discover',request:'',command:'sh'})).toThrow();expect(validateAgentRequest('preview',{clientId:'codex',mode:'discover',request:''}).method).toBe('preview');
});

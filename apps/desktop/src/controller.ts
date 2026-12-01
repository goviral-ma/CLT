import { EventEmitter } from 'node:events';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import { basename, join } from 'node:path';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { AgentSetupManager } from '@clt/agent-setup';
import { readEngineSession, type EngineSession } from '@clt/host-bridge';
import { parseYaml, validateDna } from '@clt/spec';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { RuntimeManager, privateDirectory, atomicPrivateJson } from './runtime.js';
import { MacAgentLauncher, buildAgentPrompt } from './agent-handoff.js';
import { agentHandoffInput } from './security.js';
import type { DesktopProject, DesktopSettings, DesktopState, ProjectCandidate, AgentTestResult, AgentHandoffInput, AgentWorkspace } from './contracts.js';

const run=promisify(execFile);
const saved=z.object({version:z.literal(1),projects:z.array(z.object({id:z.string().min(1),path:z.string().min(1),name:z.string().min(1),lastOpenedAt:z.string().optional()}).strict()).max(100),settings:z.object({keepRunningInBackground:z.boolean(),startEngineOnOpen:z.boolean()}).strict()}).strict();
export class DesktopController extends EventEmitter {
  private projects:DesktopProject[]=[];
  settings:DesktopSettings={keepRunningInBackground:false,startEngineOnOpen:false};
  readonly runtime:RuntimeManager;
  private runtimeError='';
  private selected=new Set<string>();
  private engines=new Map<string,ChildProcess>();
  private starting=new Map<string,Promise<EngineSession>>();
  private setup?:AgentSetupManager;
  private closed=false;
  readonly agentLauncher:MacAgentLauncher;
  private openingAgent=false;
  constructor(readonly options:{dataDir:string;home:string;runtimeDir:string;version:string;platform?:NodeJS.Platform;arch?:NodeJS.Architecture;appData?:string}){
    super();this.runtime=new RuntimeManager(options.runtimeDir,options.dataDir,options.platform??process.platform,options.arch??process.arch);this.agentLauncher=new MacAgentLauncher({home:options.home,platform:options.platform});
  }
  async initialize(){
    await privateDirectory(this.options.dataDir);
    const path=join(this.options.dataDir,'settings.json');
    if((await lstat(path).catch(()=>null))?.isSymbolicLink())throw new Error('SETTINGS_SYMLINK_REJECTED');
    const bytes=await readFile(path,'utf8').catch((e:NodeJS.ErrnoException)=>{if(e.code==='ENOENT')return null;throw e;});
    if(bytes){if(bytes.length>1024*1024)throw new Error('SETTINGS_TOO_LARGE');const value=saved.parse(JSON.parse(bytes));this.projects=value.projects.map(p=>({...p,initialized:true,engine:'stopped'}));this.settings=value.settings;}
    try{await this.runtime.deploy();this.setup=new AgentSetupManager({home:this.options.home,platform:this.options.platform??process.platform,cltDataDir:this.options.dataDir,server:this.runtime.server,appData:this.options.appData});}
    catch(error){this.runtimeError=error instanceof Error?error.message:String(error);}
    await this.refresh();
    if(this.settings.startEngineOnOpen&&this.runtime.manifest)for(const project of this.projects)void this.ensureEngine(project.id).catch(()=>{});
    return this.getState();
  }
  private async persist(){await atomicPrivateJson(join(this.options.dataDir,'settings.json'),{version:1,projects:this.projects.map(({id,path,name,lastOpenedAt})=>({id,path,name,...(lastOpenedAt?{lastOpenedAt}:{})})),settings:this.settings});}
  getState():DesktopState{return structuredClone({version:this.options.version,platform:this.options.platform??process.platform,projects:this.projects,settings:this.settings,runtime:{ready:Boolean(this.runtime.manifest),version:this.runtime.manifest?.node_version??'not prepared',detail:this.runtimeError||'Bundled runtime; no Node.js or npm installation required.'}});}
  private publish(){const state=this.getState();this.emit('state',state);return state;}
  private project(id:string){const project=this.projects.find(p=>p.id===id);if(!project)throw new Error('PROJECT_NOT_REGISTERED');return project;}
  private requireSetup(){if(!this.setup)throw new Error('RUNTIME_NOT_READY: '+this.runtimeError);return this.setup;}
  private async initialized(path:string){const folder=join(path,'.clt');const stat=await lstat(folder).catch(()=>null);if(!stat)return false;if(stat.isSymbolicLink())throw new Error('PROJECT_SYMLINK_REJECTED: .clt must be an ordinary project directory');const dna=join(folder,'dna.yaml');if((await lstat(dna).catch(()=>null))?.isSymbolicLink())throw new Error('PROJECT_SYMLINK_REJECTED');return Boolean(await lstat(dna).catch(()=>null));}
  async authorizeCandidate(path:string):Promise<ProjectCandidate>{
    const canonical=await realpath(path);if(!(await lstat(canonical)).isDirectory())throw new Error('PROJECT_NOT_A_DIRECTORY');
    const candidate={path:canonical,name:basename(canonical),initialized:await this.initialized(canonical)};this.selected.add(canonical);return candidate;
  }
  async addProject(input:{path:string;initialize:boolean;name?:string}){
    const canonical=await realpath(input.path);if(!this.selected.has(canonical))throw new Error('PROJECT_SELECTION_REQUIRED: choose the folder through the native project picker');
    if(this.projects.some(p=>p.path===canonical))throw new Error('PROJECT_ALREADY_REGISTERED');
    const initialized=await this.initialized(canonical);
    if(!initialized&&!input.initialize)throw new Error('INITIALIZATION_REQUIRED: review creation of the project .clt directory');
    if(!initialized)await this.cli(['init',canonical,'--json'],canonical);
    const id=createHash('sha256').update(canonical).digest('hex').slice(0,32);
    const project:DesktopProject={id,path:canonical,name:input.name?.trim()||basename(canonical),initialized:true,engine:'stopped',lastOpenedAt:new Date().toISOString()};
    this.projects.push(project);this.selected.delete(canonical);await this.persist();this.publish();
    await this.ensureEngine(id).catch(()=>{});return this.publish();
  }
  async removeProject(id:string){const project=this.project(id);await this.stopOwned(id);this.projects=this.projects.filter(p=>p!==project);await this.persist();return this.publish();}
  async updateSettings(settings:DesktopSettings){this.settings={...settings};await this.persist();return this.publish();}
  private environment(){const env={...process.env};delete env.NODE_OPTIONS;delete env.NODE_PATH;delete env.ELECTRON_RUN_AS_NODE;return env;}
  private async cli(args:string[],cwd:string){if(!this.runtime.manifest)throw new Error('RUNTIME_NOT_READY: '+this.runtimeError);const result=await run(this.runtime.command,[this.runtime.entry,...args],{cwd,env:this.environment(),timeout:45000,maxBuffer:2*1024*1024});return result.stdout.trim()?JSON.parse(result.stdout):null;}
  private async active(project:DesktopProject){
    const session=await readEngineSession(project.path);if(!session)return undefined;
    try{const response=await fetch(session.address+'/v1/health',{headers:{authorization:'Bearer '+session.token},signal:AbortSignal.timeout(3000)});if(!response.ok)return undefined;const health=await response.json() as {state?:string;pid?:number};return health.state==='ready'&&health.pid===session.pid?session:undefined;}catch{return undefined;}
  }
  async ensureEngine(id:string):Promise<EngineSession>{
    const running=this.starting.get(id);if(running)return running;
    const promise=this.startEngine(id);this.starting.set(id,promise);try{return await promise;}finally{this.starting.delete(id);}
  }
  private async startEngine(id:string){
    const project=this.project(id);
    try{
      if(this.closed)throw new Error('DESKTOP_CLOSED');
      const existing=await this.active(project);if(existing){project.engine='running';delete project.error;this.publish();return existing;}
      if(!this.runtime.manifest)throw new Error('RUNTIME_NOT_READY: '+this.runtimeError);
      const child=spawn(this.runtime.command,[this.runtime.entry,'start',project.path,'--no-open'],{cwd:project.path,env:this.environment(),stdio:['ignore','pipe','pipe'],windowsHide:true});
      this.engines.set(id,child);let failure:string|undefined;let output='';
      const capture=(data:Buffer)=>{output=(output+data.toString()).slice(-6000);};child.stdout?.on('data',capture);child.stderr?.on('data',capture);
      child.once('error',error=>{failure=error.message;});
      child.once('exit',()=>{if(this.engines.get(id)===child){this.engines.delete(id);if(!this.closed){project.engine='stopped';this.publish();}}});
      for(let attempt=0;attempt<200;attempt++){
        if(failure||child.exitCode!==null)throw new Error('ENGINE_START_FAILED: '+(failure??(output.trim().slice(-1200)||'The local engine stopped')));
        const session=await this.active(project);if(session){project.engine='running';delete project.error;project.lastOpenedAt=new Date().toISOString();await this.persist();this.publish();return session;}
        await new Promise(resolve=>setTimeout(resolve,50));
      }
      child.kill('SIGTERM');throw new Error('ENGINE_START_TIMEOUT: inspect project configuration and runtime diagnostics');
    }catch(error){project.engine='error';project.error=error instanceof Error?error.message:String(error);this.publish();throw error;}
  }
  async request(id:string,method:'GET'|'POST',path:string,body?:unknown){
    const session=await this.ensureEngine(id);
    const response=await fetch(session.address+path,{method,headers:{authorization:'Bearer '+session.token,...(body!==undefined?{'content-type':'application/json'}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(35000)});
    const value=await response.json();return {status:response.status,body:value};
  }
  async markOpened(id:string){const project=this.project(id);project.lastOpenedAt=new Date().toISOString();await this.persist();this.publish();}
  async refresh(){for(const project of this.projects){try{project.initialized=await this.initialized(project.path);const session=project.initialized?await this.active(project):undefined;project.engine=session?'running':'stopped';delete project.error;}catch(error){project.engine='error';project.error=String((error as Error).message??error);}}return this.publish();}
  agentStatuses(id:string){return this.requireSetup().getStatuses(this.project(id));}
  previewAgent(id:string,clientId:string){return this.requireSetup().preview(this.project(id),clientId);}
  applyAgent(id:string,clientId:string,previewHash:string){return this.requireSetup().apply(this.project(id),clientId,previewHash);}
  undoAgent(id:string,clientId:string){return this.requireSetup().undo(this.project(id),clientId);}
  async getAgentWorkspace(id:string):Promise<AgentWorkspace>{
    const project=this.project(id);
    const [applications,statuses,response]=await Promise.all([this.agentLauncher.applications(),this.agentStatuses(id),this.request(id,'GET','/v1/snapshot')]);
    if(response.status!==200)throw new Error('PROJECT_SNAPSHOT_UNAVAILABLE');
    const snapshot=response.body as {files:unknown[];objects:{kind:string}[];last_seq:number};
    return {project:{id:project.id,name:project.name,path:project.path},engine:project.engine,applications:applications.map(app=>({id:app.id,name:app.name,installed:Boolean(app.path),configured:statuses.some(status=>status.id===app.id&&status.configured),detail:app.path?'Installed locally. Review and send the task in your agent.':'Not found in /Applications or ~/Applications. Install the agent separately.'})),capabilities:{watchedFiles:snapshot.files.length,laws:snapshot.objects.filter(object=>object.kind==='law').length,bindings:snapshot.objects.filter(object=>object.kind==='binding').length,lastSeq:snapshot.last_seq}};
  }
  async previewAgentHandoff(id:string,value:AgentHandoffInput){
    const input=agentHandoffInput.parse(value),project=this.project(id);
    const [definition,response]=await Promise.all([this.previewAgent(id,input.clientId),this.request(id,'GET','/v1/snapshot')]);
    if(response.status!==200)throw new Error('PROJECT_SNAPSHOT_UNAVAILABLE');
    const snapshot=response.body as {dna:{identity:{project_id:string}}};
    return {prompt:buildAgentPrompt({name:project.name,path:project.path,systemId:snapshot.dna.identity.project_id,serverKey:definition.serverKey},input)};
  }
  async openAgent(id:string,value:AgentHandoffInput){
    const input=agentHandoffInput.parse(value),project=this.project(id);
    if(this.openingAgent)throw new Error('AGENT_OPEN_IN_PROGRESS');
    this.openingAgent=true;
    try{
      const status=(await this.agentStatuses(id)).find(status=>status.id===input.clientId);
      if(!status?.configured)throw new Error('AGENT_SETUP_REQUIRED: Set up CLT for this agent in Agents & MCP first');
      const {prompt}=await this.previewAgentHandoff(id,input);
      return await this.agentLauncher.open(input.clientId,project.path,prompt);
    }finally{this.openingAgent=false;}
  }
  async testAgent(id:string,clientId:string):Promise<AgentTestResult>{
    const setup=this.requireSetup(),project=this.project(id);const statuses=await setup.getStatuses(project);const status=statuses.find(s=>s.id===clientId);if(!status?.supported)throw new Error('CLIENT_MANUAL_SETUP: use the supported adapter or VS Code extension');
    const server=await setup.getServerDefinition(project);
    const transport=new StdioClientTransport({...server,env:Object.fromEntries(Object.entries(this.environment()).filter((e):e is [string,string]=>typeof e[1]==='string')),stderr:'pipe'});
    const client=new Client({name:'clt-desktop-connection-check',version:this.options.version});
    try{
      await client.connect(transport);const tools=await client.listTools();const answer=await client.callTool({name:'clt_get_dna',arguments:{}});if(answer.isError)throw new Error('MCP_DNA_CHECK_FAILED');
      const content=answer.content as {type:string;text?:string}[];const parsed=JSON.parse(content.find(c=>c.type==='text')?.text??'{}') as {dna?:{identity?:{project_id?:string}}};
      const expected=validateDna(parseYaml(await readFile(join(project.path,'.clt/dna.yaml'),'utf8')));
      if(parsed.dna?.identity?.project_id!==expected.identity.project_id||!tools.tools.some(t=>t.name==='clt_context'))throw new Error('MCP_PROJECT_MISMATCH');
      return {ok:true,message:'MCP server test passed for this project.',tools:tools.tools.length,projectId:expected.identity.project_id,limitations:['This verifies the bundled MCP server directly. It does not prove that the selected agent host has loaded its configuration.','The agent application may need a restart or reload.']};
    }finally{await client.close().catch(()=>{});await transport.close().catch(()=>{});}
  }
  async diagnose(id:string){const project=this.project(id);return {runtime:this.getState().runtime,project:{id:project.id,path:project.path,name:project.name},engine:await this.cli(['doctor','--path',project.path,'--json'],project.path),agents:await this.agentStatuses(id),limitations:['Desktop tests do not authenticate agent authorship.','No cloud, npm publication or automatic source/Git changes are enabled.']};}
  private async stopOwned(id:string){const child=this.engines.get(id);if(!child)return;this.engines.delete(id);const project=this.projects.find(p=>p.id===id);const session=project?await this.active(project).catch(()=>undefined):undefined;
    if(session&&session.pid===child.pid)await fetch(session.address+'/v1/shutdown',{method:'POST',headers:{authorization:'Bearer '+session.token,'content-type':'application/json'},body:'{}',signal:AbortSignal.timeout(3000)}).catch(()=>{});
    if(child.exitCode===null)await new Promise<void>(resolve=>{const timer=setTimeout(()=>{if(child.exitCode===null)child.kill('SIGTERM');resolve();},2000);child.once('exit',()=>{clearTimeout(timer);resolve();});});
    if(project)project.engine='stopped';
  }
  async close(){if(this.closed)return;this.closed=true;await Promise.all([...this.engines.keys()].map(id=>this.stopOwned(id)));this.removeAllListeners();}
}

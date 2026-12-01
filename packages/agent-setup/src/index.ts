import {createHash,randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,mkdir,open,readFile,realpath,rename,unlink} from 'node:fs/promises';
import {dirname,isAbsolute,join,relative,resolve,sep,win32} from 'node:path';
import {parse as parseToml} from '@iarna/toml';
import {applyEdits,modify,parse as parseJsonc,parseTree,type Node as JsonNode,type ParseError} from 'jsonc-parser';

export type AgentClientId='codex'|'claude-desktop'|'cursor'|'vscode';
export interface AgentProject {id:string;name:string;path:string}
export interface ServerDefinition {command:string;args:string[]}
export interface AgentSetupOptions {
  home:string;platform:NodeJS.Platform;cltDataDir:string;
  server:{command:string;argsPrefix:string[]};
  /** Native host may supply APPDATA on Windows. Renderer input must never supply this. */
  appData?:string;
}
export interface AgentStatus {
  id:AgentClientId;name:string;configPath:string;detected:boolean;configured:boolean;canUndo:boolean;detail:string;
  supported:boolean;configExists:boolean;requiresRestart:boolean;sourceUrl:string;
}
export interface AgentPreview {
  clientId:AgentClientId;clientName:string;projectId:string;configPath:string;previewHash:string;serverKey:string;
  before:unknown;after:ServerDefinition;summary:string[];requiresRestart:boolean;changesRequired:boolean;sourceUrl:string;
}
export interface AgentApplyResult extends AgentStatus {applied:boolean;previewHash:string;backupPath?:string}
export interface AgentUndoResult extends AgentStatus {undone:true}
interface Client {id:AgentClientId;name:string;format:'toml'|'jsonc'|'manual';relativePath:string[];detectionPath:string[];sourceUrl:string}
interface ConfigRead {bytes:Buffer|null;hash:string|null;exists:boolean}
interface Plan {preview:AgentPreview;before:Buffer|null;after:Buffer;beforeHash:string|null;afterHash:string;path:string;project:AgentProject;client:Client}
interface Receipt {version:1;clientId:AgentClientId;projectId:string;projectPath:string;configPath:string;serverKey:string;beforeHash:string|null;afterHash:string;backupName:string|null;state:'prepared'|'applied'|'undone';createdAt:string}
const MAX_CONFIG_BYTES=2*1024*1024;
const hash=(value:string|Buffer)=>'sha256:'+createHash('sha256').update(value).digest('hex');
const record=(value:unknown):Record<string,unknown>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
const existsError=(error:unknown,code:string)=>(error as NodeJS.ErrnoException).code===code;
const sameValue=(a:unknown,b:unknown):boolean=>normalized(a)===normalized(b);
function normalized(value:unknown):string {
  const canonical=(item:unknown):unknown=>item instanceof Date?item.toISOString():Array.isArray(item)?item.map(canonical):item&&typeof item==='object'?Object.fromEntries(Object.entries(item).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,canonical(v)])):item;
  return JSON.stringify(canonical(value));
}
function stripEntry(value:unknown,key:string):unknown {
  const clone=JSON.parse(JSON.stringify(value)) as Record<string,unknown>;
  const servers=record(clone.mcpServers??clone.mcp_servers);delete servers[key];
  if('mcpServers'in clone){if(Object.keys(servers).length)clone.mcpServers=servers;else delete clone.mcpServers;}
  if('mcp_servers'in clone){if(Object.keys(servers).length)clone.mcp_servers=servers;else delete clone.mcp_servers;}
  return clone;
}
function assertJsonTree(node:JsonNode|undefined):void {
  let count=0;
  const visit=(item:JsonNode|undefined,depth:number)=>{
    if(!item||++count>20000||depth>64)throw new Error('CONFIG_BUDGET: Configuration is too deeply nested or large');
    if(item.type==='object'){
      const keys=new Set<string>();
      for(const property of item.children??[]){const key=String(property.children?.[0]?.value);if(keys.has(key)||['__proto__','prototype','constructor'].includes(key))throw new Error('INVALID_CONFIG: Duplicate or unsafe configuration key');keys.add(key);}
    }
    for(const child of item.children??[])visit(child,depth+1);
  };
  visit(node,0);
}
function parseConfig(text:string,format:Client['format']):Record<string,unknown> {
  if(!text.trim())return {};
  try{
    if(format==='toml'){
      const parsed=parseToml(text) as Record<string,unknown>;let count=0;const visit=(value:unknown,depth:number)=>{if(++count>20000||depth>64)throw new Error('CONFIG_BUDGET: Configuration is too deeply nested or large');if(value&&typeof value==='object')for(const child of Object.values(value))visit(child,depth+1);};visit(parsed,0);return parsed;
    }
    const errors:ParseError[]=[];const tree=parseTree(text,errors,{allowTrailingComma:true,disallowComments:false});
    if(errors.length||tree?.type!=='object')throw new Error('INVALID_CONFIG');
    assertJsonTree(tree);return parseJsonc(text,[],{allowTrailingComma:true,disallowComments:false}) as Record<string,unknown>;
  }catch(error){
    if(error instanceof Error&&/^(CONFIG_BUDGET|INVALID_CONFIG):/.test(error.message))throw error;
    // TOML/JSON parser diagnostics can quote unrelated tokens or credentials.
    throw new Error('INVALID_CONFIG: Existing client configuration cannot be safely parsed; no settings were changed');
  }
}

/** Fixed client destinations, preview-bound writes and private recoverable backups. */
export class AgentSetupManager {
  private serial:Promise<unknown>=Promise.resolve();
  constructor(private readonly options:AgentSetupOptions){
    if(!isAbsolute(options.home)||!isAbsolute(options.cltDataDir))throw new Error('INVALID_SETUP_ROOT: Native absolute home and data paths are required');
    if(!(isAbsolute(options.server.command)||(options.platform==='win32'&&win32.isAbsolute(options.server.command)))||options.server.command.includes('\0')||!Array.isArray(options.server.argsPrefix)||options.server.argsPrefix.length>50||options.server.argsPrefix.some(arg=>typeof arg!=='string'||arg.length>16000||arg.includes('\0')))throw new Error('INVALID_SERVER: Expected a bundled executable and argument array');
  }
  private clients():Client[]{
    const claude=this.options.platform==='darwin'?['Library','Application Support','Claude','claude_desktop_config.json']:this.options.platform==='win32'?['AppData','Roaming','Claude','claude_desktop_config.json']:['.config','Claude','claude_desktop_config.json'];
    return [
      {id:'codex',name:'Codex',format:'toml',relativePath:['.codex','config.toml'],detectionPath:['.codex'],sourceUrl:'https://learn.chatgpt.com/docs/extend/mcp?surface=cli'},
      {id:'claude-desktop',name:'Claude Desktop',format:'jsonc',relativePath:claude,detectionPath:claude.slice(0,-1),sourceUrl:'https://modelcontextprotocol.io/docs/develop/connect-local-servers'},
      {id:'cursor',name:'Cursor',format:'jsonc',relativePath:['.cursor','mcp.json'],detectionPath:['.cursor'],sourceUrl:'https://cursor.com/help/customization/mcp'},
      {id:'vscode',name:'VS Code extension',format:'manual',relativePath:[],detectionPath:['.vscode'],sourceUrl:'https://code.visualstudio.com/docs/agents/reference/mcp-configuration'},
    ];
  }
  private client(id:string):Client{const client=this.clients().find(client=>client.id===id);if(!client)throw new Error('UNKNOWN_CLIENT: Unsupported agent client');return client;}
  private async project(value:AgentProject):Promise<AgentProject>{
    if(!value||typeof value.id!=='string'||!value.id||value.id.length>200||typeof value.name!=='string'||value.name.length>1000||typeof value.path!=='string'||!isAbsolute(value.path)||value.path.includes('\0'))throw new Error('INVALID_PROJECT: Registered project identity is required');
    const path=await realpath(value.path);if(!(await lstat(path)).isDirectory())throw new Error('INVALID_PROJECT: Project must be a local directory');return {...value,path};
  }
  private key(project:AgentProject):string{return 'clt-'+createHash('sha256').update(project.id+'\0'+project.path).digest('hex').slice(0,20);}
  async getServerDefinition(value:AgentProject):Promise<ServerDefinition>{const project=await this.project(value);return {command:this.options.server.command,args:[...this.options.server.argsPrefix,'mcp','--path',project.path]};}
  private async home():Promise<string>{const stat=await lstat(this.options.home);if(stat.isSymbolicLink()||!stat.isDirectory())throw new Error('SETUP_SYMLINK: Home must be a regular directory');return realpath(this.options.home);}
  private async target(client:Client,create=false):Promise<string>{
    const home=await this.home();
    if(client.format==='manual')return '';
    let base=home,parts=client.relativePath;
    if(client.id==='claude-desktop'&&this.options.platform==='win32'&&this.options.appData){
      if(!isAbsolute(this.options.appData))throw new Error('INVALID_SETUP_ROOT');
      base=await realpath(this.options.appData);if((await lstat(this.options.appData)).isSymbolicLink())throw new Error('SETUP_SYMLINK');parts=['Claude','claude_desktop_config.json'];
    }
    let current=base;
    for(let index=0;index<parts.length;index++){
      current=join(current,parts[index]!);const stat=await lstat(current).catch(error=>{if(existsError(error,'ENOENT'))return null;throw error;});
      if(stat?.isSymbolicLink())throw new Error('SETUP_SYMLINK: Agent configuration paths cannot be symlinks');
      if(stat&&index<parts.length-1&&!stat.isDirectory())throw new Error('INVALID_CONFIG_PATH: A parent path is not a directory');
      if(!stat&&create&&index<parts.length-1){await mkdir(current,{mode:0o700}).catch(error=>{if(!existsError(error,'EEXIST'))throw error;});const created=await lstat(current);if(!created.isDirectory()||created.isSymbolicLink())throw new Error('SETUP_SYMLINK');}
    }
    return current;
  }
  private async read(client:Client):Promise<ConfigRead>{
    const path=await this.target(client);let handle;
    try{
      handle=await open(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0));const stat=await handle.stat();if(!stat.isFile())throw new Error('INVALID_CONFIG_PATH: Agent configuration must be a regular file');if(stat.size>MAX_CONFIG_BYTES)throw new Error('CONFIG_BUDGET: Client configuration exceeds 2 MiB');const bytes=await handle.readFile();if(bytes.length>MAX_CONFIG_BYTES)throw new Error('CONFIG_BUDGET');return {bytes,hash:hash(bytes),exists:true};
    }catch(error){if(existsError(error,'ENOENT'))return {bytes:null,hash:null,exists:false};throw error;}finally{await handle?.close();}
  }
  private async data(relativePath:string,create=false):Promise<string>{
    const baseStat=await lstat(this.options.cltDataDir).catch(error=>{if(existsError(error,'ENOENT'))return null;throw error;});
    if(baseStat?.isSymbolicLink())throw new Error('BACKUP_SYMLINK: CLT data directory cannot be a symlink');
    if(!baseStat){if(!create)return join(resolve(this.options.cltDataDir),'agent-setup',relativePath);await mkdir(this.options.cltDataDir,{recursive:true,mode:0o700});}
    const root=await realpath(this.options.cltDataDir);const path=resolve(root,'agent-setup',relativePath);const rel=relative(root,path);if(rel==='..'||rel.startsWith('..'+sep)||isAbsolute(rel))throw new Error('BACKUP_PATH_ESCAPE');
    let current=root;const parts=rel.split(sep);
    for(let i=0;i<parts.length;i++){
      current=join(current,parts[i]!);const stat=await lstat(current).catch(error=>{if(existsError(error,'ENOENT'))return null;throw error;});if(stat?.isSymbolicLink())throw new Error('BACKUP_SYMLINK: Managed backup paths cannot be symlinks');
      if(stat&&i<parts.length-1&&!stat.isDirectory())throw new Error('INVALID_BACKUP_PATH');
      if(!stat&&create&&i<parts.length-1){await mkdir(current,{mode:0o700}).catch(error=>{if(!existsError(error,'EEXIST'))throw error;});const created=await lstat(current);if(!created.isDirectory()||created.isSymbolicLink())throw new Error('BACKUP_SYMLINK');}
    }return path;
  }
  private receiptName(project:AgentProject,client:Client):string{return `receipts/${client.id}-${this.key(project)}.json`;}
  private async receipt(project:AgentProject,client:Client):Promise<Receipt|null>{
    const path=await this.data(this.receiptName(project,client));const bytes=await readFile(path).catch(error=>{if(existsError(error,'ENOENT'))return null;throw error;});if(bytes===null)return null;if(bytes.length>16*1024)throw new Error('INVALID_SETUP_RECEIPT');
    const receipt=JSON.parse(bytes.toString('utf8')) as Receipt;
    if(receipt.version!==1||receipt.clientId!==client.id||receipt.projectId!==project.id||receipt.projectPath!==project.path||receipt.configPath!==await this.target(client)||receipt.serverKey!==this.key(project)||!/^sha256:[a-f0-9]{64}$/.test(receipt.afterHash)||(receipt.beforeHash!==null&&!/^sha256:[a-f0-9]{64}$/.test(receipt.beforeHash))||(receipt.backupName!==null&&!/^[a-f0-9-]{36}\.backup$/.test(receipt.backupName))||!['prepared','applied','undone'].includes(receipt.state))throw new Error('INVALID_SETUP_RECEIPT');return receipt;
  }
  private async atomic(path:string,bytes:Buffer|string,validate:()=>Promise<void>):Promise<void>{
    const temporary=path+'.clt-'+randomUUID()+'.tmp';const handle=await open(temporary,'wx',0o600);
    try{await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}
    try{await validate();await rename(temporary,path);if(this.options.platform!=='win32'){const dir=await open(dirname(path),'r');try{await dir.sync();}finally{await dir.close();}}}finally{await unlink(temporary).catch(()=>{});}
  }
  private async managedWrite(relativePath:string,bytes:Buffer|string,exclusive=false):Promise<string>{
    const path=await this.data(relativePath,true);
    if(exclusive){const handle=await open(path,'wx',0o600);try{await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}}
    else await this.atomic(path,bytes,async()=>{await this.data(relativePath);});return path;
  }
  private async locked<T>(client:Client,task:()=>Promise<T>):Promise<T>{
    const run=this.serial.then(async()=>{
      const lockName=`locks/${hash(await this.target(client)).slice(7)}.lock`,path=await this.data(lockName,true);let handle;
      for(let attempt=0;attempt<2;attempt++){
        try{handle=await open(path,'wx',0o600);break;}catch(error){
          if(!existsError(error,'EEXIST'))throw error;
          const bytes=await readFile(await this.data(lockName)).catch(()=>null);let pid:unknown;
          if(bytes&&bytes.length<4096){try{pid=JSON.parse(bytes.toString('utf8')).pid;}catch{}}
          let dead=false;if(Number.isSafeInteger(pid)&&Number(pid)>0){try{process.kill(Number(pid),0);}catch(probe){dead=existsError(probe,'ESRCH');}}
          if(!dead||attempt>0)throw new Error('CONFIG_BUSY: Another CLT configuration operation is running, or its lock needs diagnosis');
          const current=await readFile(await this.data(lockName)).catch(()=>null);if(!current||!bytes||hash(current)!==hash(bytes))throw new Error('CONFIG_BUSY: Configuration lock changed');await unlink(path);
        }
      }
      if(!handle)throw new Error('CONFIG_BUSY');
      try{await handle.writeFile(JSON.stringify({pid:process.pid,createdAt:new Date().toISOString()}));return await task();}finally{await handle.close();await unlink(path).catch(()=>{});}
    });this.serial=run.catch(()=>{});return run;
  }
  private async plan(value:AgentProject,id:string):Promise<Plan>{
    const project=await this.project(value),client=this.client(id);if(client.format==='manual')throw new Error('MANUAL_SETUP_REQUIRED: Install the CLT VS Code extension and configure its bundled runtime; automatic VS Code harness configuration is not enabled');
    const path=await this.target(client),current=await this.read(client);const beforeText=current.bytes?.toString('utf8')??'';const parsed=parseConfig(beforeText,client.format);const containerKey=client.format==='toml'?'mcp_servers':'mcpServers';
    if(parsed[containerKey]!==undefined&&(typeof parsed[containerKey]!=='object'||Array.isArray(parsed[containerKey])||parsed[containerKey]===null))throw new Error('INVALID_CONFIG: Existing MCP server collection is not an object');
    const key=this.key(project),existing=record(parsed[containerKey])[key],server=await this.getServerDefinition(project);const already=sameValue(existing,server);
    let afterText=beforeText;
    if(!already){
      if(client.format==='toml'){
        const marker=`# BEGIN CLT MCP ${key}`,end=`# END CLT MCP ${key}`;
        const start=beforeText.indexOf(marker),finish=beforeText.indexOf(end);
        const block=`${marker}\n[mcp_servers.${key}]\ncommand = ${JSON.stringify(server.command)}\nargs = ${JSON.stringify(server.args)}\n${end}\n`;
        if(start>=0||finish>=0){if(start<0||finish<start||beforeText.indexOf(marker,start+marker.length)>=0||beforeText.indexOf(end,finish+end.length)>=0)throw new Error('INVALID_CONFIG: Ambiguous CLT managed section');let afterEnd=finish+end.length;if(beforeText.slice(afterEnd,afterEnd+2)==='\r\n')afterEnd+=2;else if(beforeText[afterEnd]==='\n')afterEnd++;afterText=beforeText.slice(0,start)+block+beforeText.slice(afterEnd);}
        else{if(existing!==undefined)throw new Error('CONFIG_ENTRY_CONFLICT: A different, unmanaged server already uses this CLT key; no entry was overwritten');afterText=beforeText+(beforeText&&!beforeText.endsWith('\n')?'\n':'')+(beforeText?'\n':'')+block;}
      }else{
        const input=beforeText.trim()?beforeText:'{}\n';afterText=applyEdits(input,modify(input,[containerKey,key],server,{formattingOptions:{insertSpaces:true,tabSize:2,eol:beforeText.includes('\r\n')?'\r\n':'\n'}}));if(!afterText.endsWith('\n'))afterText+='\n';
      }
      const next=parseConfig(afterText,client.format);if(!sameValue(record(next[containerKey])[key],server)||!sameValue(stripEntry(parsed,key),stripEntry(next,key)))throw new Error('PRESERVATION_CHECK_FAILED: Proposed edit would alter unrelated client settings');
    }
    const after=Buffer.from(afterText);if(after.length>MAX_CONFIG_BYTES)throw new Error('CONFIG_BUDGET');
    const previewHash=hash(JSON.stringify({version:1,clientId:client.id,projectId:project.id,projectPath:project.path,configPath:path,beforeHash:current.hash,afterHash:hash(after),serverKey:key,server}));
    const before=existing===undefined?null:already?server:{present:true,values:'Existing entry values are hidden to avoid exposing credentials',argumentCount:Array.isArray(record(existing).args)?(record(existing).args as unknown[]).length:undefined};
    return {preview:{clientId:client.id,clientName:client.name,projectId:project.id,configPath:path,previewHash,serverKey:key,before,after:server,summary:already?['This exact CLT server definition is already present. No configuration write is needed.']:[`Add or update only ${containerKey}.${key}.`,'Preserve unrelated settings and server entries.','Keep a private byte-for-byte backup before writing.','Restart or reload the client and approve its MCP tools if prompted.'],requiresRestart:true,changesRequired:!already,sourceUrl:client.sourceUrl},before:current.bytes,after,beforeHash:current.hash,afterHash:hash(after),path,project,client};
  }
  async preview(project:AgentProject,clientId:AgentClientId|string):Promise<AgentPreview>{return (await this.plan(project,clientId)).preview;}
  async getStatuses(value:AgentProject):Promise<AgentStatus[]>{
    const project=await this.project(value),home=await this.home(),server=await this.getServerDefinition(project),key=this.key(project);
    return Promise.all(this.clients().map(async client=>{
      let detected=false;try{const folder=await lstat(join(home,...client.detectionPath));detected=folder.isDirectory()&&!folder.isSymbolicLink();}catch{}
      if(client.format==='manual')return {id:client.id,name:client.name,configPath:'',detected,configured:false,canUndo:false,detail:'Use the CLT VS Code extension. Editor and agent-harness MCP destinations differ; automatic VS Code configuration is not enabled.',supported:false,configExists:false,requiresRestart:false,sourceUrl:client.sourceUrl};
      let configPath=join(home,...client.relativePath);
      try{
        configPath=await this.target(client);const current=await this.read(client),parsed=parseConfig(current.bytes?.toString('utf8')??'',client.format);const configured=sameValue(record(parsed[client.format==='toml'?'mcp_servers':'mcpServers'])[key],server);const receipt=await this.receipt(project,client);const canUndo=Boolean(receipt&&receipt.state!=='undone'&&current.hash===receipt.afterHash);
        return {id:client.id,name:client.name,configPath,detected:detected||current.exists,configured,canUndo,detail:configured?'CLT is configured. Restart/reload the client and verify tools; its live session is not observed.':current.exists?'Existing client configuration found. Review a scoped CLT registration before applying.':detected?'A client settings folder was found. Configuration can be created after review; app installation is not verified.':'No existing client settings were detected. Install the client separately before using this setup target.',supported:true,configExists:current.exists,requiresRestart:configured,sourceUrl:client.sourceUrl};
      }catch(error){return {id:client.id,name:client.name,configPath,detected,configured:false,canUndo:false,detail:error instanceof Error?error.message:'Configuration cannot be safely inspected',supported:false,configExists:false,requiresRestart:false,sourceUrl:client.sourceUrl};}
    }));
  }
  async apply(value:AgentProject,clientId:AgentClientId|string,previewHash:string):Promise<AgentApplyResult>{
    const client=this.client(clientId);if(client.format==='manual')throw new Error('MANUAL_SETUP_REQUIRED');
    return this.locked(client,async()=>{
      const plan=await this.plan(value,clientId);if(previewHash!==plan.preview.previewHash)throw new Error('PREVIEW_CHANGED: Client settings or runtime changed after review; request a new preview');
      if(!plan.preview.changesRequired){const status=(await this.getStatuses(plan.project)).find(item=>item.id===client.id)!;return {...status,applied:false,previewHash};}
      const backupName=plan.before===null?null:randomUUID()+'.backup';let backupPath:string|undefined;
      if(backupName)backupPath=await this.managedWrite('backups/'+backupName,plan.before!,true);
      const receipt:Receipt={version:1,clientId:client.id,projectId:plan.project.id,projectPath:plan.project.path,configPath:plan.path,serverKey:plan.preview.serverKey,beforeHash:plan.beforeHash,afterHash:plan.afterHash,backupName,state:'prepared',createdAt:new Date().toISOString()};
      await this.managedWrite(this.receiptName(plan.project,client),JSON.stringify(receipt));
      const path=await this.target(client,true);
      await this.atomic(path,plan.after,async()=>{const current=await this.read(client);if(current.hash!==plan.beforeHash)throw new Error('CONFIG_CONFLICT: Client settings changed while preparing the write');await this.target(client);});
      receipt.state='applied';await this.managedWrite(this.receiptName(plan.project,client),JSON.stringify(receipt));
      const status=(await this.getStatuses(plan.project)).find(item=>item.id===client.id)!;return {...status,applied:true,previewHash,...(backupPath?{backupPath}:{})};
    });
  }
  async undo(value:AgentProject,clientId:AgentClientId|string):Promise<AgentUndoResult>{
    const client=this.client(clientId);if(client.format==='manual')throw new Error('MANUAL_SETUP_REQUIRED');
    return this.locked(client,async()=>{
      const project=await this.project(value),receipt=await this.receipt(project,client);if(!receipt||receipt.state==='undone')throw new Error('NO_UNDO_AVAILABLE: No applied CLT change is available to undo');
      const current=await this.read(client);if(current.hash!==receipt.afterHash)throw new Error('UNDO_CONFLICT: Client settings changed after CLT registration; preserve the newer edits and review manually');
      if(receipt.backupName){const bytes=await readFile(await this.data('backups/'+receipt.backupName));if(bytes.length>MAX_CONFIG_BYTES||hash(bytes)!==receipt.beforeHash)throw new Error('BACKUP_CORRUPT: Backup checksum does not match');const path=await this.target(client);await this.atomic(path,bytes,async()=>{if((await this.read(client)).hash!==receipt.afterHash)throw new Error('UNDO_CONFLICT');});}
      else{if(receipt.beforeHash!==null)throw new Error('INVALID_SETUP_RECEIPT');await this.target(client);if((await this.read(client)).hash!==receipt.afterHash)throw new Error('UNDO_CONFLICT');await unlink(await this.target(client));}
      receipt.state='undone';await this.managedWrite(this.receiptName(project,client),JSON.stringify(receipt));const status=(await this.getStatuses(project)).find(item=>item.id===client.id)!;return {...status,undone:true,detail:'Restored the exact configuration that existed before CLT registration. Restart/reload the client if needed.'};
    });
  }
}

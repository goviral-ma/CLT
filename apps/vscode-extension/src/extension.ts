import * as vscode from 'vscode';
import { spawn, type ChildProcess } from 'node:child_process';
import { readFile, realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { confinedSourcePath, readEngineSession, validateBridgeRequest, validateRevealRequest, type EngineSession } from './security.js';

type View='system'|'activity'|'evolution'|'knowledge';
interface Panel { panel:vscode.WebviewPanel;dispose():void }
const children=new Map<string,ChildProcess>();
const panels=new Map<string,Panel>();
let output:vscode.OutputChannel;
let status:vscode.StatusBarItem;
const pause=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));

function trust():void {
  if(!vscode.workspace.isTrusted)throw new Error('CLT requires a trusted workspace. Review Workspace Trust before starting a local engine.');
  if(vscode.env.remoteName)throw new Error('Remote/container extension execution is not supported by this prototype. Use the standalone Explorer on the project filesystem.');
}
async function folder(uri?:vscode.Uri):Promise<vscode.WorkspaceFolder> {
  trust();
  const folders=vscode.workspace.workspaceFolders??[];
  if(!folders.length)throw new Error('Open a local project folder first.');
  const selected=uri?vscode.workspace.getWorkspaceFolder(uri):vscode.window.activeTextEditor?vscode.workspace.getWorkspaceFolder(vscode.window.activeTextEditor.document.uri):undefined;
  if(selected)return selected;
  if(folders.length===1)return folders[0]!;
  const chosen=await vscode.window.showQuickPick(folders.map(item=>({label:item.name,description:item.uri.fsPath,folder:item})),{placeHolder:'Select the CLT project'});
  if(!chosen)throw new Error('Project selection canceled');return chosen.folder;
}
function runtime(context:vscode.ExtensionContext):{node:string;cli:string} {
  const config=vscode.workspace.getConfiguration('clt');
  // Executable paths may only come from user settings, never repository settings.
  const node=config.inspect<string>('nodePath')?.globalValue??'node';
  const configured=config.inspect<string>('cliPath')?.globalValue;
  const cli=configured??(context.extensionMode===vscode.ExtensionMode.Development?resolve(context.extensionPath,'../../dist/cli/index.js'):join(context.extensionPath,'runtime/cli/index.js'));
  if(!isAbsolute(cli))throw new Error('Set clt.cliPath in user settings to an absolute path to the built CLT CLI.');
  return {node,cli};
}
async function checkRuntime(context:vscode.ExtensionContext) {
  const found=runtime(context);
  if(!(await stat(found.cli).catch(()=>null))?.isFile())throw new Error('Built CLT runtime not found. Build the repository with pnpm build and set clt.cliPath in user settings to its dist/cli/index.js.');
  return found;
}
async function request(session:EngineSession,method:'GET'|'POST',path:string,body?:unknown) {
  const response=await fetch(new URL(path,session.address),{method,headers:{Authorization:`Bearer ${session.token}`,...(body!==undefined?{'Content-Type':'application/json'}:{})},body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(20000)});
  const bytes=await response.text();
  if(Buffer.byteLength(bytes)>8*1024*1024)throw new Error('Engine response exceeds 8 MiB');
  return {status:response.status,body:JSON.parse(bytes) as unknown};
}
async function existing(root:string):Promise<EngineSession|undefined> {
  const session=await readEngineSession(root);
  if(!session)return undefined;
  try {
    const result=await request(session,'GET','/v1/health');
    const health=result.body as {pid?:number;state?:string};
    return result.status===200&&health.state==='ready'&&health.pid===session.pid?session:undefined;
  } catch{return undefined;}
}
async function launch(context:vscode.ExtensionContext,root:string,command:'start'|'init'):Promise<void> {
  const {node,cli}=await checkRuntime(context);
  const child=spawn(node,[cli,command,root,...(command==='start'?['--no-open']:[])],{cwd:root,shell:false,stdio:['ignore','pipe','pipe'],windowsHide:true});
  let diagnostics='';
  child.stdout?.on('data',chunk=>{if(command==='init')diagnostics=(diagnostics+String(chunk)).slice(-8192);});
  child.stderr?.on('data',chunk=>{diagnostics=(diagnostics+String(chunk)).slice(-8192);});
  if(command==='init') {
    await new Promise<void>((done,reject)=>{child.once('error',reject);child.once('exit',code=>code===0?done():reject(new Error(`CLT init failed (${code}): ${diagnostics}`)));});return;
  }
  children.set(root,child);
  let failure:Error|undefined;
  child.once('error',error=>{failure=error;children.delete(root);});
  child.once('exit',code=>{children.delete(root);if(code&&code!==0)failure=new Error(`CLT engine failed (${code}): ${diagnostics}`);});
  for(let attempt=0;attempt<80;attempt++) {
    if(failure)throw failure;
    if(await existing(root))return;
    await pause(125);
  }
  child.kill('SIGTERM');children.delete(root);throw new Error('CLT engine did not become healthy within 10 seconds. Check the runtime and project configuration.');
}
async function ensure(context:vscode.ExtensionContext,root:string):Promise<EngineSession> {
  trust();
  const current=await existing(root);if(current)return current;
  await launch(context,root,'start');
  const started=await existing(root);if(!started)throw new Error('The engine did not return a scoped authenticated session.');return started;
}
function html(webview:vscode.Webview,index:string,assets:vscode.Uri,view:View):string {
  const nonce=randomBytes(20).toString('hex');
  const policy=`default-src 'none'; script-src ${webview.cspSource} 'nonce-${nonce}'; style-src ${webview.cspSource} 'unsafe-inline'; img-src ${webview.cspSource} data:; font-src ${webview.cspSource} data:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none';`;
  const rendered=index.replace(/(?:src|href)="(\/assets\/[^"<>]+)"/g,(match,path:string)=>match.replace(path,webview.asWebviewUri(vscode.Uri.joinPath(assets,path.slice(1))).toString())).replace(/<script\b/g,`<script nonce="${nonce}"`);
  return rendered.replace('<head>',`<head><meta http-equiv="Content-Security-Policy" content="${policy}"><script nonce="${nonce}">location.hash=${JSON.stringify(view)};</script>`);
}
async function reveal(root:string,value:unknown):Promise<void> {
  trust();const input=validateRevealRequest(value);
  const path=await confinedSourcePath(root,input.path);
  const document=await vscode.workspace.openTextDocument(vscode.Uri.file(path));
  const line=Math.min(input.line-1,document.lineCount-1);
  const selection=new vscode.Range(line,0,line,0);
  await vscode.window.showTextDocument(document,{selection,preview:true});
}
async function openExplorer(context:vscode.ExtensionContext,view:View='system',uri?:vscode.Uri) {
  const selected=await folder(uri);const root=await realpath(selected.uri.fsPath);
  const previous=panels.get(root);
  if(previous){previous.panel.reveal();void previous.panel.webview.postMessage({type:'clt.navigate',view});return;}
  const session=await ensure(context,root);
  const assets=vscode.Uri.joinPath(context.extensionUri,'media','explorer');
  const index=await readFile(join(assets.fsPath,'index.html'),'utf8').catch(()=>{throw new Error('Shared Explorer assets are not built. Run node apps/vscode-extension/build.mjs after pnpm build.');});
  const panel=vscode.window.createWebviewPanel('clt.explorer',`CLT · ${selected.name}`,vscode.ViewColumn.One,{enableScripts:true,localResourceRoots:[assets],retainContextWhenHidden:true});
  let disposed=false,polling=false,subscribed=false,inFlight=0,cursor=0;
  const post=(value:unknown)=>{if(!disposed)void panel.webview.postMessage(value);};
  const listener=panel.webview.onDidReceiveMessage(async(value:unknown)=>{
    let id:string|undefined;
    try {
      trust();
      if(value&&typeof value==='object') {
        const message=value as Record<string,unknown>;
        if(message.type==='clt.reveal-source'){await reveal(root,value);return;}
        if(message.type==='clt.subscribe') {
          if(Object.keys(message).some(key=>!['type','after'].includes(key))||!Number.isSafeInteger(message.after)||Number(message.after)<0)throw new Error('INVALID_SUBSCRIPTION');
          cursor=Number(message.after);subscribed=true;post({type:'clt.connection',state:'connecting'});return;
        }
        if(message.type==='clt.unsubscribe') {
          if(Object.keys(message).length!==1)throw new Error('INVALID_SUBSCRIPTION');
          subscribed=false;return;
        }
      }
      const message=validateBridgeRequest(value);id=message.id;
      if(inFlight>=16)throw new Error('Too many concurrent CLT requests');
      inFlight++;
      try {const current=await existing(root);if(!current)throw new Error('Engine disconnected; run CLT: Start Engine to reconnect.');const response=await request(current,message.method,message.path,message.body);post({type:'clt.response',id,...response});}
      finally{inFlight--;}
    } catch(error){post({type:'clt.response',id:id??null,status:400,body:{code:'EXTENSION_REQUEST_REJECTED',message:error instanceof Error?error.message:String(error),retryable:false}});}
  });
  const poll=async()=>{
    if(disposed||polling||!subscribed)return;polling=true;
    try {
      trust();const current=await existing(root);if(!current)throw new Error('Engine disconnected');
      const response=await request(current,'GET',`/v1/activity?after=${cursor}&limit=200`);
      if(response.status!==200)throw new Error('Activity unavailable');
      const body=response.body as {items?:{seq:number;type:string}[];last_seq?:number};
      if(typeof body.last_seq==='number'&&body.last_seq<cursor){cursor=0;post({type:'clt.event',event:{type:'resync_required',last_seq:body.last_seq}});}
      for(const event of body.items??[]){cursor=Math.max(cursor,event.seq);post({type:'clt.event',event});}
      post({type:'clt.connection',state:'live'});status.text='$(symbol-structure) CLT';status.tooltip=`Connected: ${selected.name}`;
    } catch(error){post({type:'clt.connection',state:'disconnected',message:error instanceof Error?error.message:String(error)});status.text='$(warning) CLT';status.tooltip='Engine disconnected';}
    finally{polling=false;}
  };
  const initial=await request(session,'GET','/v1/health');cursor=Number((initial.body as {last_seq?:number}).last_seq??0);
  const timer=setInterval(()=>void poll(),1000);
  const dispose=()=>{if(disposed)return;disposed=true;clearInterval(timer);listener.dispose();panels.delete(root);};
  panels.set(root,{panel,dispose});panel.onDidDispose(dispose);panel.webview.html=html(panel.webview,index,assets,view);
}

export function activate(context:vscode.ExtensionContext):void {
  output=vscode.window.createOutputChannel('CLT');status=vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left,20);status.text='$(symbol-structure) CLT';status.command='clt.openExplorer';status.tooltip='Open CLT Explorer';status.show();
  context.subscriptions.push(output,status);
  const command=(name:string,run:(...args:any[])=>Promise<void>)=>context.subscriptions.push(vscode.commands.registerCommand(name,async(...args:unknown[])=>{try{await run(...args);}catch(error){const message=error instanceof Error?error.message:String(error);output.appendLine(message);void vscode.window.showErrorMessage(message);}}));
  command('clt.initialize',async(uri?:vscode.Uri)=>{const selected=await folder(uri);await launch(context,await realpath(selected.uri.fsPath),'init');void vscode.window.showInformationMessage('CLT initialized. Existing source and canonical records were preserved.');});
  command('clt.startEngine',async(uri?:vscode.Uri)=>{const selected=await folder(uri);await ensure(context,await realpath(selected.uri.fsPath));void vscode.window.showInformationMessage(`CLT engine is healthy for ${selected.name}.`);});
  command('clt.openExplorer',async(uri?:vscode.Uri)=>openExplorer(context,'system',uri));
  for(const view of ['system','activity','evolution','knowledge'] as const)command(`clt.show${view[0]!.toUpperCase()+view.slice(1)}`,async(uri?:vscode.Uri)=>openExplorer(context,view,uri));
  command('clt.revealSource',async(value?:unknown)=>{
    const selected=await folder();const root=await realpath(selected.uri.fsPath);
    if(value){await reveal(root,value);return;}
    const session=await ensure(context,root);const snapshot=await request(session,'GET','/v1/snapshot');
    const files=(snapshot.body as {files?:{path:string}[]}).files??[];
    const path=await vscode.window.showQuickPick(files.map(file=>file.path),{placeHolder:'Reveal an indexed source file'});
    if(path)await reveal(root,{type:'clt.reveal-source',path,line:1});
  });
  command('clt.diagnose',async()=>{
    const selected=await folder();const root=await realpath(selected.uri.fsPath);const session=await existing(root);
    const configured=runtime(context);const available=Boolean(await stat(configured.cli).catch(()=>null));
    output.appendLine(JSON.stringify({project:root,trusted:vscode.workspace.isTrusted,engine:session?'healthy':'stopped',cli_available:available,node:configured.node,limitations:['Remote/container hosts and IDE forks are not validated.','Model evidence does not prove implementation conformance.','Session credentials stay in the extension host.']},null,2));output.show();
  });
}
export function deactivate():void {
  for(const item of panels.values()){item.dispose();item.panel.dispose();}panels.clear();
  for(const child of children.values())child.kill('SIGTERM');children.clear();
}

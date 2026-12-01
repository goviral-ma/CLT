import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, protocol, shell, Tray } from 'electron';
import { readFile, realpath } from 'node:fs/promises';
import { join, resolve, dirname, relative, isAbsolute, sep } from 'node:path';
import { DesktopController } from './controller.js';
import { trustedFrame, validateDesktopRequest, validateAgentRequest } from './security.js';
import { confinedSourcePath, validateBridgeRequest, validateRevealRequest } from '@clt/host-bridge';
import type { DesktopState, AgentHandoffInput } from './contracts.js';
import { atomicPrivateJson } from './runtime.js';

protocol.registerSchemesAsPrivileged([{scheme:'clt',privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true}}]);
app.setName('CLT');
const dataDir=process.env.CLT_DESKTOP_DATA_DIR?resolve(process.env.CLT_DESKTOP_DATA_DIR):join(app.getPath('appData'),'CLT');
app.setPath('userData',dataDir);
const hasLock=app.requestSingleInstanceLock();
let controller:DesktopController;
let ready:Promise<DesktopState>;
let mainWindow:BrowserWindow|undefined;
let tray:Tray|undefined;
let quitting=false,closed=false;
const explorers=new Map<number,{window:BrowserWindow;projectId:string;after:number;timer?:ReturnType<typeof setTimeout>;polling:boolean;subscribed:boolean}>();
const csp="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'none'; img-src 'self' data:; font-src 'self'; object-src 'none'; frame-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const errorMessage=(error:unknown)=>error instanceof Error?error.message:String(error);
const boot:{version:string;startedAt:string;rendererLoaded:boolean;desktopBridgeReady:boolean;lastError?:string}={version:app.getVersion(),startedAt:new Date().toISOString(),rendererLoaded:false,desktopBridgeReady:false};
const saveBoot=()=>void atomicPrivateJson(join(dataDir,'startup-diagnostics.json'),boot).catch(()=>{});

function secure(window:BrowserWindow,kind:'desktop'|'explorer'){
  window.webContents.on('preload-error',(_event,_path,error)=>{boot.lastError=`${kind} preload: ${error.message}`;saveBoot();});
  window.webContents.on('did-fail-load',(_event,code,description)=>{boot.lastError=`${kind} load ${code}: ${description}`;saveBoot();});
  if(kind==='desktop')window.webContents.once('did-finish-load',()=>{boot.rendererLoaded=true;saveBoot();});
  window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  window.webContents.on('will-attach-webview',event=>event.preventDefault());
  window.webContents.on('will-navigate',(event,url)=>{if(!trustedFrame(url,kind))event.preventDefault();});
  window.webContents.session.setPermissionRequestHandler((_webContents,_permission,callback)=>callback(false));
  window.webContents.session.setPermissionCheckHandler(()=>false);
}
function openMain(){
  if(mainWindow&&!mainWindow.isDestroyed()){mainWindow.show();mainWindow.focus();return mainWindow;}
  const window=new BrowserWindow({title:'CLT',width:1240,height:850,minWidth:760,minHeight:620,show:false,backgroundColor:'#f5f7f8',icon:join(app.getAppPath(),'assets/clt.png'),webPreferences:{preload:join(__dirname,'preload.cjs'),nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,devTools:!app.isPackaged}});
  mainWindow=window;secure(window,'desktop');window.once('ready-to-show',()=>window.show());window.on('closed',()=>{if(mainWindow===window)mainWindow=undefined;});void window.loadURL('clt://app/index.html');return window;
}
async function openExplorer(projectId:string){
  const state=controller.getState();const project=state.projects.find(p=>p.id===projectId);if(!project)throw new Error('PROJECT_NOT_REGISTERED');
  for(const entry of explorers.values())if(entry.projectId===projectId&&!entry.window.isDestroyed()){entry.window.show();entry.window.focus();return;}
  await controller.ensureEngine(projectId);await controller.markOpened(projectId);
  const window=new BrowserWindow({title:project.name+' · CLT Explorer',width:1320,height:900,minWidth:700,minHeight:560,show:false,backgroundColor:'#f5f7f8',webPreferences:{preload:join(__dirname,'explorer-preload.cjs'),nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,devTools:!app.isPackaged}});
  const id=window.webContents.id;explorers.set(id,{window,projectId,after:0,polling:false,subscribed:false});secure(window,'explorer');
  window.once('ready-to-show',()=>window.show());window.on('closed',()=>{const entry=explorers.get(id);clearTimeout(entry?.timer);explorers.delete(id);});await window.loadURL('clt://app/explorer/index.html#system');
}
function emitExplorer(id:number,message:unknown){const entry=explorers.get(id);if(entry&&!entry.window.isDestroyed())entry.window.webContents.send('clt:explorer-message',message);}
async function poll(id:number){
  const entry=explorers.get(id);if(!entry||entry.polling||!entry.subscribed||quitting)return;
  entry.polling=true;
  try{
    const response=await controller.request(entry.projectId,'GET',`/v1/activity?after=${entry.after}&limit=200`);
    if(response.status!==200)throw new Error('Engine activity unavailable');
    const payload=response.body as {items:{seq:number}[];last_seq:number};
    if(entry.after>payload.last_seq){entry.after=0;emitExplorer(id,{type:'clt.event',event:{type:'resync_required',seq:0,event_id:'resync-'+Date.now(),payload:{}}});}
    for(const event of payload.items){entry.after=Math.max(entry.after,event.seq);emitExplorer(id,{type:'clt.event',event});}
    emitExplorer(id,{type:'clt.connection',state:'live'});
  }catch{emitExplorer(id,{type:'clt.connection',state:'disconnected'});}
  finally{entry.polling=false;if(entry.subscribed&&explorers.has(id)&&!quitting)entry.timer=setTimeout(()=>void poll(id),500);}
}
function registerIpc(){
  ipcMain.handle('clt:agent',async(event,method:unknown,payload:unknown)=>{
    const entry=explorers.get(event.sender.id);
    if(!entry||entry.window.webContents!==event.sender||event.senderFrame!==event.sender.mainFrame||!event.senderFrame||!trustedFrame(event.senderFrame.url,'explorer'))throw new Error('UNTRUSTED_AGENT_SENDER');
    await ready;const request=validateAgentRequest(method,payload);
    if(request.method==='getWorkspace')return controller.getAgentWorkspace(entry.projectId);
    if(request.method==='open')return controller.openAgent(entry.projectId,request.payload as AgentHandoffInput);
    const preview=await controller.previewAgentHandoff(entry.projectId,request.payload as AgentHandoffInput);
    if(request.method==='copy'){clipboard.writeText(preview.prompt);return {message:'Project instructions copied. Paste them into your agent, review and send.'};}
    return preview;
  });
  ipcMain.handle('clt:desktop',async(event,method:unknown,payload:unknown)=>{
    if(event.sender!==mainWindow?.webContents||event.senderFrame!==event.sender.mainFrame||!trustedFrame(event.senderFrame.url,'desktop'))throw new Error('UNTRUSTED_DESKTOP_SENDER');
    await ready;const request=validateDesktopRequest(method,payload);const data=request.payload as Record<string,any>;
    switch(request.method){
      case'getState':boot.desktopBridgeReady=true;saveBoot();return controller.refresh();
      case'chooseProject':{const result=await dialog.showOpenDialog(mainWindow!,{title:'Choose a project folder',buttonLabel:'Select project',properties:['openDirectory']});return result.canceled||!result.filePaths[0]?null:controller.authorizeCandidate(result.filePaths[0]);}
      case'addProject':return controller.addProject(data as {path:string;initialize:boolean;name?:string});
      case'removeProject':for(const entry of explorers.values())if(entry.projectId===data.projectId)entry.window.close();return controller.removeProject(data.projectId);
      case'openExplorer':return openExplorer(data.projectId);
      case'diagnose':return controller.diagnose(data.projectId);
      case'agentStatuses':return controller.agentStatuses(data.projectId);
      case'previewAgent':return controller.previewAgent(data.projectId,data.clientId);
      case'applyAgent':return controller.applyAgent(data.projectId,data.clientId,data.previewHash);
      case'undoAgent':return controller.undoAgent(data.projectId,data.clientId);
      case'testAgent':return controller.testAgent(data.projectId,data.clientId);
      case'getAgentWorkspace':return controller.getAgentWorkspace(data.projectId);
      case'previewAgentHandoff':{const{projectId,...input}=data;return controller.previewAgentHandoff(projectId,input as AgentHandoffInput);}
      case'copyAgentHandoff':{const{projectId,...input}=data;const preview=await controller.previewAgentHandoff(projectId,input as AgentHandoffInput);clipboard.writeText(preview.prompt);return {message:'Project instructions copied. Paste them into your agent, review and send.'};}
      case'openAgent':{const{projectId,...input}=data;return controller.openAgent(projectId,input as AgentHandoffInput);}
      case'updateSettings':{const state=await controller.updateSettings(data as unknown as DesktopState['settings']);updateTray();return state;}
    }
  });
  ipcMain.on('clt:explorer',async(event,value:unknown)=>{
    const id=event.sender.id,entry=explorers.get(id);
    if(!entry||event.senderFrame!==event.sender.mainFrame||!event.senderFrame||!trustedFrame(event.senderFrame.url,'explorer'))return;
    const input=value as Record<string,unknown>;
    try{
      if(!input||typeof input!=='object'||Array.isArray(input))throw new Error('INVALID_MESSAGE');
      if(input.type==='clt.subscribe'){if(Object.keys(input).some(k=>!['type','after'].includes(k))||!Number.isSafeInteger(input.after)||Number(input.after)<0)throw new Error('INVALID_CURSOR');entry.after=Number(input.after);entry.subscribed=true;clearTimeout(entry.timer);void poll(id);return;}
      if(input.type==='clt.unsubscribe'){entry.subscribed=false;clearTimeout(entry.timer);return;}
      if(input.type==='clt.reveal-source'){const reveal=validateRevealRequest(input);const project=controller.getState().projects.find(p=>p.id===entry.projectId);if(!project)throw new Error('PROJECT_NOT_REGISTERED');const response=await controller.request(entry.projectId,'GET','/v1/snapshot');const files=(response.body as {files:{path:string}[]}).files;if(!files.some(f=>f.path===reveal.path))throw new Error('SOURCE_NOT_INDEXED');shell.showItemInFolder(await confinedSourcePath(project.path,reveal.path));return;}
      const request=validateBridgeRequest(input);const response=await controller.request(entry.projectId,request.method,request.path,request.body);emitExplorer(id,{type:'clt.response',id:request.id,...response});
    }catch(error){if(typeof input?.id==='string')emitExplorer(id,{type:'clt.response',id:input.id,status:400,body:{code:'DESKTOP_REQUEST_FAILED',message:errorMessage(error)}});else emitExplorer(id,{type:'clt.connection',state:'disconnected'});}
  });
}
function updateTray(){
  if(!controller||!controller.settings.keepRunningInBackground){tray?.destroy();tray=undefined;return;}
  if(!tray){const image=nativeImage.createFromPath(join(app.getAppPath(),process.platform==='darwin'?'assets/clt-tray.png':'assets/clt.png')).resize(process.platform==='darwin'?{height:16}:{width:18,height:18});if(process.platform==='darwin')image.setTemplateImage(true);tray=new Tray(image);tray.setToolTip('CLT · local project monitoring');tray.on('click',()=>openMain());}
  tray.setContextMenu(Menu.buildFromTemplate([{label:'Open CLT',click:()=>openMain()},...controller.getState().projects.map(project=>({label:project.name,click:()=>void openExplorer(project.id).catch(error=>dialog.showErrorBox('CLT',errorMessage(error)))})),{type:'separator'},{label:'Quit CLT',click:()=>app.quit()}]));
}
async function serveAssets(){
  const root=join(app.getAppPath(),'dist');
  protocol.handle('clt',async request=>{
    try{
      const url=new URL(request.url);if(request.method!=='GET'||url.hostname!=='app'||url.username||url.password)return new Response('Not allowed',{status:403});
      const path=decodeURIComponent(url.pathname);if(/[\\\0]/.test(path)||path.split('/').some(p=>p==='..'||p==='.'))return new Response('Not allowed',{status:403});
      const candidates=path.startsWith('/explorer/')?[{base:join(root,'explorer'),path:path.slice('/explorer/'.length)}]:[{base:join(root,'renderer'),path:path.slice(1)||'index.html'},...(path.startsWith('/assets/')?[{base:join(root,'explorer'),path:path.slice(1)}]:[])];
      for(const candidate of candidates){
        const base=await realpath(candidate.base),file=await realpath(resolve(base,candidate.path)).catch(()=>undefined);if(!file)continue;
        const rel=relative(base,file);if(!rel||rel==='..'||rel.startsWith('..'+sep)||isAbsolute(rel)||file.endsWith('.map'))continue;
        const bytes=await readFile(file);const extension=file.split('.').at(-1);const mime:Record<string,string>={html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',png:'image/png',svg:'image/svg+xml',txt:'text/plain; charset=utf-8'};
        return new Response(bytes,{headers:{'content-type':mime[extension??'']??'application/octet-stream','content-security-policy':csp,'x-content-type-options':'nosniff','cache-control':'no-store'}});
      }
      return new Response('Not found',{status:404});
    }catch{return new Response('Not found',{status:404});}
  });
}
if(!hasLock)app.quit();
else{
  app.on('second-instance',()=>openMain());
  app.whenReady().then(async()=>{
    controller=new DesktopController({dataDir,home:process.env.CLT_DESKTOP_AGENT_HOME?resolve(process.env.CLT_DESKTOP_AGENT_HOME):app.getPath('home'),runtimeDir:app.isPackaged?join(process.resourcesPath,'runtime'):join(app.getAppPath(),'runtime'),version:app.getVersion(),appData:process.env.APPDATA});
    ready=controller.initialize();controller.on('state',(state:DesktopState)=>{if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('clt:state',state);updateTray();});registerIpc();await serveAssets();
    Menu.setApplicationMenu(Menu.buildFromTemplate([{label:'CLT',submenu:[{label:'About CLT',click:()=>void dialog.showMessageBox({type:'info',title:'CLT',message:'Computational Laws Theory',detail:`Version ${app.getVersion()}\nApache License 2.0\nCopyright 2026 CLT contributors\nLocal software knowledge and transparent evolution.`})},{type:'separator'},{role:'quit'}]},{role:'editMenu'},{label:'View',submenu:[{role:'reload'},{role:'togglefullscreen'},...(!app.isPackaged?[{role:'toggleDevTools' as const}]:[])]}]));
    openMain();await ready;updateTray();
  }).catch(error=>{dialog.showErrorBox('CLT could not start',errorMessage(error));app.quit();});
  app.on('activate',()=>openMain());
  app.on('window-all-closed',()=>{if(!controller?.settings.keepRunningInBackground)app.quit();});
  app.on('before-quit',event=>{if(closed)return;event.preventDefault();quitting=true;tray?.destroy();void controller?.close().finally(()=>{closed=true;app.quit();});});
}

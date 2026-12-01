import{readFile,readdir,mkdtemp,mkdir,rm}from'node:fs/promises';
import{join,resolve,dirname}from'node:path';
import{fileURLToPath,pathToFileURL}from'node:url';
import{tmpdir}from'node:os';
import{spawn,execFileSync}from'node:child_process';
import assert from'node:assert/strict';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../..');
const application=resolve(process.argv[2]??join(root,'apps/desktop/out/CLT-darwin-arm64/CLT.app'));
const archive=join(application,'Contents/Resources/app.asar');
const store=join(root,'node_modules/.pnpm');
const asarPackage=(await readdir(store)).find(name=>name.startsWith('@electron+asar@4.3.4'));
if(!asarPackage)throw new Error('Install the pinned Forge dependencies before checking the app');
const asar=await import(pathToFileURL(join(store,asarPackage,'node_modules/@electron/asar/lib/asar.js')).href);
for(const name of['main','preload','explorer-preload']){
  const code=asar.extractFile(archive,`dist/${name}.cjs`).toString('utf8');
  assert(/require\(["']electron["']\)/.test(code),'Native Electron import missing');
  assert(!/Downloading Electron binary|node_modules\/electron\/index\.js|function downloadElectron/.test(code),'Unsafe recursive Electron npm launcher found in packaged app');
}
const prefix=application+'/';
function processes(){return execFileSync('ps',['-axww','-o','pid=,comm='],{encoding:'utf8'}).split('\n').map(row=>row.trim().split(/\s+/,2)).filter(parts=>parts[1]?.startsWith(prefix)).map(parts=>Number(parts[0]));}
assert.equal(processes().length,0,'Close this CLT build before the bounded startup check');
const fixture=await mkdtemp(join(tmpdir(),'clt-native-startup-')),data=join(fixture,'data'),home=join(fixture,'home');await mkdir(data);await mkdir(home);
let child,output='',maximum=0;
function terminate(){for(const pid of processes()){try{process.kill(pid,'SIGTERM');}catch{}}}
try{
  child=spawn(join(application,'Contents/MacOS/CLT'),[],{env:{...process.env,CLT_DESKTOP_DATA_DIR:data,CLT_DESKTOP_AGENT_HOME:home},stdio:['ignore','pipe','pipe']});
  child.on('error',error=>{output+=error.message;});
  const capture=bytes=>{output=(output+String(bytes)).slice(-4000);if(/Downloading Electron binary/.test(output))terminate();};child.stdout.on('data',capture);child.stderr.on('data',capture);
  let diagnostics;
  for(let attempt=0;attempt<100;attempt++){
    const pids=processes();maximum=Math.max(maximum,pids.length);if(pids.length>12||/Downloading Electron binary/.test(output)){terminate();throw new Error('STARTUP_PROCESS_GUARD: stopped this launch');}
    diagnostics=await readFile(join(data,'startup-diagnostics.json'),'utf8').then(JSON.parse).catch(()=>null);
    if(diagnostics?.lastError)throw new Error(diagnostics.lastError);
    if(diagnostics?.desktopBridgeReady&&diagnostics.rendererLoaded)break;
    if(child.exitCode!==null)throw new Error('Native app exited: '+output);
    await new Promise(resolve=>setTimeout(resolve,200));
  }
  assert(diagnostics?.rendererLoaded,'Renderer did not finish loading');assert(diagnostics?.desktopBridgeReady,'Sandboxed renderer did not connect to the validated IPC bridge');
  console.log(JSON.stringify({result:'PASS',native_renderer_loaded:true,desktop_ipc_bridge_ready:true,maximum_build_processes:maximum,visual_inspection:'not performed by this automated check'}));
}finally{
  terminate();await new Promise(resolve=>setTimeout(resolve,500));for(const pid of processes()){try{process.kill(pid,'SIGKILL');}catch{}}
  await rm(fixture,{recursive:true,force:true});
}

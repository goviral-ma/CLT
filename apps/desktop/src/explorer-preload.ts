import { contextBridge, ipcRenderer } from 'electron';
import type { AgentHandoffApi } from './contracts.js';
const invoke=(method:string,payload:unknown={})=>ipcRenderer.invoke('clt:agent',method,payload);
const agent:AgentHandoffApi={getWorkspace:()=>invoke('getWorkspace'),preview:input=>invoke('preview',input),copy:input=>invoke('copy',input),open:input=>invoke('open',input)};
contextBridge.exposeInMainWorld('cltAgent',agent);
// Same bounded request/event bridge as the VS Code webview; no local token reaches page code.
contextBridge.exposeInMainWorld('acquireVsCodeApi',()=>({postMessage:(message:unknown)=>ipcRenderer.send('clt:explorer',message)}));
ipcRenderer.on('clt:explorer-message',(_event,message:unknown)=>window.postMessage(message,location.origin));

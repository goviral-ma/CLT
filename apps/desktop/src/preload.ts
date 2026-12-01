import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopApi, DesktopState } from './contracts.js';
const invoke=(method:string,payload:unknown={})=>ipcRenderer.invoke('clt:desktop',method,payload);
const api:DesktopApi={
  getAgentWorkspace:input=>invoke('getAgentWorkspace',input),previewAgentHandoff:input=>invoke('previewAgentHandoff',input),copyAgentHandoff:input=>invoke('copyAgentHandoff',input),openAgent:input=>invoke('openAgent',input),
  getState:()=>invoke('getState'),chooseProject:()=>invoke('chooseProject'),addProject:input=>invoke('addProject',input),removeProject:input=>invoke('removeProject',input),openExplorer:input=>invoke('openExplorer',input),diagnose:input=>invoke('diagnose',input),agentStatuses:input=>invoke('agentStatuses',input),previewAgent:input=>invoke('previewAgent',input),applyAgent:input=>invoke('applyAgent',input),undoAgent:input=>invoke('undoAgent',input),testAgent:input=>invoke('testAgent',input),updateSettings:input=>invoke('updateSettings',input),
  onState(callback){const listener=(_event:unknown,state:DesktopState)=>callback(state);ipcRenderer.on('clt:state',listener);return()=>ipcRenderer.removeListener('clt:state',listener);},
};
contextBridge.exposeInMainWorld('cltDesktop',api);

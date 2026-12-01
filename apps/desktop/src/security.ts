import { z } from 'zod';
const projectId=z.string().min(1).max(200),clientId=z.string().min(1).max(100);
export const agentHandoffInput=z.object({clientId:z.enum(['codex','cursor','claude-desktop']),mode:z.enum(['discover','change']),request:z.string().max(6000).refine(value=>!value.includes('\0'),'Null bytes are not allowed')}).strict().superRefine((value,context)=>{if(value.mode==='change'&&!value.request.trim())context.addIssue({code:z.ZodIssueCode.custom,message:'Describe the project change first',path:['request']});});
const handoffRequest=z.object({projectId,clientId:z.enum(['codex','cursor','claude-desktop']),mode:z.enum(['discover','change']),request:z.string().max(6000).refine(value=>!value.includes('\0'))}).strict().refine(value=>value.mode!=='change'||Boolean(value.request.trim()),'Describe the project change first');
export const desktopRequests={
  getState:z.object({}).strict(),chooseProject:z.object({}).strict(),
  addProject:z.object({path:z.string().min(1).max(4096),initialize:z.boolean(),name:z.string().min(1).max(120).optional()}).strict(),
  removeProject:z.object({projectId}).strict(),openExplorer:z.object({projectId}).strict(),diagnose:z.object({projectId}).strict(),agentStatuses:z.object({projectId}).strict(),
  previewAgent:z.object({projectId,clientId}).strict(),applyAgent:z.object({projectId,clientId,previewHash:z.string().min(1).max(200)}).strict(),undoAgent:z.object({projectId,clientId}).strict(),testAgent:z.object({projectId,clientId}).strict(),
  getAgentWorkspace:z.object({projectId}).strict(),previewAgentHandoff:handoffRequest,copyAgentHandoff:handoffRequest,openAgent:handoffRequest,
  updateSettings:z.object({keepRunningInBackground:z.boolean(),startEngineOnOpen:z.boolean()}).strict(),
};
export type DesktopMethod=keyof typeof desktopRequests;
export function validateDesktopRequest(method:unknown,payload:unknown){if(typeof method!=='string'||!Object.hasOwn(desktopRequests,method))throw new Error('UNKNOWN_DESKTOP_METHOD');return {method:method as DesktopMethod,payload:desktopRequests[method as DesktopMethod].parse(payload??{})};}
export function trustedFrame(url:string,expected:'desktop'|'explorer'){
  try{const u=new URL(url);return u.protocol==='clt:'&&u.hostname==='app'&&!u.username&&!u.password&&(expected==='desktop'?u.pathname==='/index.html':u.pathname==='/explorer/index.html');}catch{return false;}
}
export function validateAgentRequest(method:unknown,payload:unknown){
  if(method==='getWorkspace')return {method,payload:z.object({}).strict().parse(payload??{})};
  if(method!=='preview'&&method!=='copy'&&method!=='open')throw new Error('UNKNOWN_AGENT_METHOD');
  return {method,payload:agentHandoffInput.parse(payload)};
}

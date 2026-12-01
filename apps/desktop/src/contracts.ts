export interface DesktopSettings { keepRunningInBackground:boolean;startEngineOnOpen:boolean }
export interface DesktopProject {id:string;path:string;name:string;initialized:boolean;engine:'running'|'stopped'|'error';lastOpenedAt?:string;error?:string}
export interface DesktopState {version:string;platform:string;projects:DesktopProject[];settings:DesktopSettings;runtime:{ready:boolean;version:string;detail?:string}}
export interface ProjectCandidate {path:string;name:string;initialized:boolean}
export interface AgentStatus {id:string;name:string;configPath:string;detected:boolean;configured:boolean;canUndo:boolean;detail:string;supported?:boolean}
export interface AgentPreview {clientId:string;clientName:string;configPath:string;previewHash:string;serverKey:string;before:unknown;after:unknown;summary:string[];requiresRestart:boolean}
export interface AgentApplyResult extends AgentStatus {applied:boolean;previewHash:string;requiresRestart:boolean;backupPath?:string}
export interface AgentTestResult {ok:boolean;message:string;tools?:number;projectId?:string;limitations:string[]}
export interface AgentHandoffInput {clientId:'codex'|'cursor'|'claude-desktop';mode:'discover'|'change';request:string}
export interface AgentApplication {id:AgentHandoffInput['clientId'];name:string;installed:boolean;configured:boolean;detail:string}
export interface AgentWorkspace {project:{id:string;name:string;path:string};engine:DesktopProject['engine'];applications:AgentApplication[];capabilities:{watchedFiles:number;laws:number;bindings:number;lastSeq:number}}
export interface AgentHandoffApi {
  getWorkspace():Promise<AgentWorkspace>;
  preview(input:AgentHandoffInput):Promise<{prompt:string}>;
  copy(input:AgentHandoffInput):Promise<{message:string}>;
  open(input:AgentHandoffInput):Promise<{message:string}>;
}
export interface DesktopApi {
  getState():Promise<DesktopState>;
  chooseProject():Promise<ProjectCandidate|null>;
  addProject(input:{path:string;initialize:boolean;name?:string}):Promise<DesktopState>;
  removeProject(input:{projectId:string}):Promise<DesktopState>;
  openExplorer(input:{projectId:string}):Promise<void>;
  diagnose(input:{projectId:string}):Promise<Record<string,unknown>>;
  agentStatuses(input:{projectId:string}):Promise<AgentStatus[]>;
  previewAgent(input:{projectId:string;clientId:string}):Promise<AgentPreview>;
  applyAgent(input:{projectId:string;clientId:string;previewHash:string}):Promise<AgentApplyResult>;
  undoAgent(input:{projectId:string;clientId:string}):Promise<unknown>;
  testAgent(input:{projectId:string;clientId:string}):Promise<AgentTestResult>;
  getAgentWorkspace(input:{projectId:string}):Promise<AgentWorkspace>;
  previewAgentHandoff(input:AgentHandoffInput&{projectId:string}):Promise<{prompt:string}>;
  copyAgentHandoff(input:AgentHandoffInput&{projectId:string}):Promise<{message:string}>;
  openAgent(input:AgentHandoffInput&{projectId:string}):Promise<{message:string}>;
  updateSettings(input:DesktopSettings):Promise<DesktopState>;
  onState(callback:(state:DesktopState)=>void):()=>void;
}

import type { DesktopApi } from '../contracts';
export type { DesktopProject, DesktopSettings, DesktopState, ProjectCandidate, AgentStatus, AgentPreview, AgentTestResult, DesktopApi } from '../contracts';
declare global { interface Window { cltDesktop?: DesktopApi } }
export const desktop = window.cltDesktop;

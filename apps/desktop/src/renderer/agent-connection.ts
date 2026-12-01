import type { AgentTestResult, DesktopApi } from '../contracts';

export interface AgentConnectionResult {
  clientId: string;
  clientName: string;
  status: 'ready' | 'restart-required' | 'setup-failed' | 'test-failed';
  message: string;
  error?: string;
  test?: AgentTestResult;
}

const formatError = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);

export async function testAgentServer(api: Pick<DesktopApi, 'testAgent'>, input: Parameters<DesktopApi['testAgent']>[0]): Promise<AgentTestResult> {
  try { return await api.testAgent(input); }
  catch (cause) { return { ok: false, message: formatError(cause), limitations: [] }; }
}

export async function connectAgent(
  api: Pick<DesktopApi, 'applyAgent' | 'testAgent'>,
  input: Parameters<DesktopApi['applyAgent']>[0],
  clientName: string,
  onSaved: () => void,
): Promise<AgentConnectionResult> {
  const client = { clientId: input.clientId, clientName };
  let saved;
  try { saved = await api.applyAgent(input); }
  catch (cause) {
    return { ...client, status: 'setup-failed', message: `CLT could not finish MCP setup for ${clientName}. Review the error, then review the configuration and try again.`, error: formatError(cause) };
  }
  onSaved();
  const test = await testAgentServer(api, { projectId: input.projectId, clientId: input.clientId });
  if (!test.ok) {
    return { ...client, status: 'test-failed', message: `The CLT configuration is saved for ${clientName}, but the MCP server test failed. Review the error below and try Test server again.`, test };
  }
  const message = saved.applied ? `CLT configuration saved for ${clientName}.` : `CLT is already configured for ${clientName}; no settings change was needed.`;
  return {
    ...client,
    status: saved.requiresRestart ? 'restart-required' : 'ready',
    message: `${message} ${saved.requiresRestart ? `Restart or reload ${clientName}, then approve CLT’s MCP tools if prompted.` : 'The MCP server is responding. Open your agent and check that CLT’s tools are available.'}`,
    test,
  };
}

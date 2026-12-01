import { expect, it, vi } from 'vitest';
import type { AgentApplyResult, AgentTestResult } from '../apps/desktop/src/contracts';
import { connectAgent, testAgentServer } from '../apps/desktop/src/renderer/agent-connection';

const input = { projectId: 'project', clientId: 'codex', previewHash: 'reviewed' };
const saved: AgentApplyResult = {
  id: 'codex', name: 'Codex', configPath: '/fixture/config.toml', detected: true,
  configured: true, canUndo: true, detail: 'Saved', applied: true,
  previewHash: 'reviewed', requiresRestart: true,
};
const passed: AgentTestResult = {
  ok: true, message: 'MCP server test passed for this project.', tools: 10,
  limitations: ['The agent application’s live connection is not observed.'],
};

it('waits for configuration to be saved before checking MCP and reports the required restart', async () => {
  let resolveSave!: (value: AgentApplyResult) => void;
  const api = {
    applyAgent: vi.fn(() => new Promise<AgentApplyResult>(resolve => { resolveSave = resolve; })),
    testAgent: vi.fn().mockResolvedValue(passed),
  };
  const onSaved = vi.fn();
  const pending = connectAgent(api, input, 'Codex', onSaved);
  expect(api.testAgent).not.toHaveBeenCalled();
  expect(onSaved).not.toHaveBeenCalled();
  resolveSave(saved);
  const result = await pending;
  expect(api.applyAgent).toHaveBeenCalledWith(input);
  expect(onSaved).toHaveBeenCalledOnce();
  expect(api.testAgent).toHaveBeenCalledWith({ projectId: 'project', clientId: 'codex' });
  expect(result.status).toBe('restart-required');
  expect(result.message).toContain('Restart or reload Codex');
  expect(result.test).toEqual(passed);
});

it('reports a ready server when the adapter does not require a restart', async () => {
  const result = await connectAgent({
    applyAgent: vi.fn().mockResolvedValue({ ...saved, requiresRestart: false }),
    testAgent: vi.fn().mockResolvedValue(passed),
  }, input, 'Codex', vi.fn());
  expect(result.status).toBe('ready');
  expect(result.message).toContain('check that CLT’s tools are available');
});

it('still tests an existing configuration without claiming another settings change', async () => {
  const testAgent = vi.fn().mockResolvedValue(passed);
  const result = await connectAgent({
    applyAgent: vi.fn().mockResolvedValue({ ...saved, applied: false }), testAgent,
  }, input, 'Codex', vi.fn());
  expect(testAgent).toHaveBeenCalledOnce();
  expect(result.message).toContain('already configured');
  expect(result.status).toBe('restart-required');
});

it('reports setup errors without running a misleading server test', async () => {
  const api = {
    applyAgent: vi.fn().mockRejectedValue(new Error('CONFIG_CONFLICT: settings changed')),
    testAgent: vi.fn(),
  };
  const onSaved = vi.fn();
  const result = await connectAgent(api, input, 'Codex', onSaved);
  expect(result.status).toBe('setup-failed');
  expect(result.error).toBe('CONFIG_CONFLICT: settings changed');
  expect(result.test).toBeUndefined();
  expect(api.testAgent).not.toHaveBeenCalled();
  expect(onSaved).not.toHaveBeenCalled();
});

it.each([
  vi.fn().mockRejectedValue(new Error('MCP_PROJECT_MISMATCH')),
  vi.fn().mockResolvedValue({ ok: false, message: 'MCP_PROJECT_MISMATCH', limitations: [] }),
])('retains the saved configuration outcome when the server check fails', async testAgent => {
  const result = await connectAgent({ applyAgent: vi.fn().mockResolvedValue(saved), testAgent }, input, 'Codex', vi.fn());
  expect(result.status).toBe('test-failed');
  expect(result.message).toContain('configuration is saved');
  expect(result.test).toEqual({ ok: false, message: 'MCP_PROJECT_MISMATCH', limitations: [] });
});

it('turns a manual test exception into a failure that replaces any previous success', async () => {
  const result = await testAgentServer({ testAgent: vi.fn().mockRejectedValue('Server closed') }, input);
  expect(result).toEqual({ ok: false, message: 'Server closed', limitations: [] });
});

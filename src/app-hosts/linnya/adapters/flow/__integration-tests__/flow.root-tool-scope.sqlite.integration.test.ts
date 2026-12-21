import { createProjectLifecycle } from 'src/domains/projects';
import { createServer } from 'node:http';
import express from 'express';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { graph } from '@linnlabs/linnkit/runtime-kernel';
import type { HostToolCallRequestData } from '@app/schemas';
import { resetAgentRuntimeSingletonsForTest } from 'src/electron-main/services/agentRuntimeSingletons';
import * as agentDefinitions from '../../../agent-registry/agentDefinitionResolver';
import { clearRegisteredAgentTaskCache } from '../../../agent-registry/agentTaskResolver';
import { captureRuntimeCompatibility, requireRuntimeCompatibility, retainsScopedRunAfterPluginChange } from '../../../application/run-resumption/functions/runtimeCompatibility';
import { backendPluginRegistry } from '../../../plugin-registry/registry';
import {
  clearPluginRuntimeStateForTests,
  setPluginRuntimeStateForTests,
} from '../../../plugin-registry/pluginRuntimeState';
import {
  createDurableFlowHarness,
  installRecoveryModelFixture,
} from '../__test-helpers__/createDurableFlowHarness';
import { toolRegistry } from '../../tools/toolRegistry';
import { createConversationFlowRouter } from '../flow.router';

let directory: string;
let fixture: Awaited<ReturnType<typeof createDurableFlowHarness>> | undefined;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'linnya-root-tool-scope-'));
  setPluginRuntimeStateForTests({ enabledPluginIds: ['platform'] });
  installRecoveryModelFixture();
  clearRegisteredAgentTaskCache();
});
afterEach(async () => {
  await new Promise(resolve => setTimeout(resolve, 0));
  fixture?.close();
  fixture = undefined;
  resetAgentRuntimeSingletonsForTest();
  clearPluginRuntimeStateForTests();
  clearRegisteredAgentTaskCache();
  vi.restoreAllMocks();
  rmSync(directory, { recursive: true, force: true });
});

function restrictRoot(availableTools: readonly string[]) {
  const originalLookup = agentDefinitions.findRegisteredAgentDefinitionByPromptKey;
  return vi.spyOn(agentDefinitions, 'findRegisteredAgentDefinitionByPromptKey').mockImplementation(key => {
    const definition = originalLookup(key);
    return definition?.promptKey === 'default'
      ? { ...definition, config: { ...definition.config, availableTools } }
      : definition;
  });
}

describe('root run tool execution scope', () => {
  it.each([['read_file'], []])(
    '模型伪造目录外的正式 Workspace 写入时，真实 Flow 在 owner 前拒绝：%j',
    async (...allowedTools) => {
      restrictRoot(allowedTools);
      fixture = await createDurableFlowHarness(join(directory, 'workspace.sqlite'), [
        {
          assertCall(call) {
            expect(call.options.tools?.some(tool => tool.name === 'write_file')).toBe(false);
          },
          toolCalls: [
            {
              id: 'forged-root-write',
              name: 'write_file',
              argumentsJson: JSON.stringify({
                locator: 'workspace:/forbidden.md',
                content: '# Forbidden',
              }),
            },
          ],
        },
        { contentChunks: ['The write was not authorized.'] },
      ]);
      const projectId = createProjectLifecycle(fixture.db).create({ name: 'Synthetic read-only root' });
      const conversationId = 'root-tool-scope';
      await fixture.flow.next(
        {
          conversation_id: conversationId,
          project_id: projectId,
          new_events: [{ type: 'user_input', source: 'user', content: 'Read only.', timestamp: 1 }],
          options: {
            promptKey: 'default',
            model_id: 'scripted-test-model',
            project_metadata: { id: projectId },
          },
        },
        () => {}
      );
      const events = (await fixture.eventStore.readEvents(conversationId, { limit: 100 })).events;
      expect(
        events.find(
          event => event.type === 'tool_output' && event.tool_call_id === 'forged-root-write'
        )
      ).toMatchObject({ status: 'error', error: expect.stringContaining('未获准') });
      expect(
        fixture.db.prepare("SELECT id FROM workspace_nodes WHERE name = 'forbidden.md'").all()
      ).toHaveLength(0);
      fixture.ai.assertAllTurnsConsumed();
    }
  );

  it('明确 Host 入口仅授权原始 call，后继模型同名写入不能借用权限', async () => {
    restrictRoot([]);
    const forgedCall = {
      id: 'forged-second-write',
      name: 'write_file',
      argumentsJson: JSON.stringify({
        locator: 'workspace:/second.md',
        content: '# Unauthorized second write',
      }),
    };
    fixture = await createDurableFlowHarness(join(directory, 'workspace.sqlite'), [
      {
        assertCall(call) {
          expect(call.options.tools ?? []).toHaveLength(0);
        },
        toolCalls: [forgedCall],
      },
      { contentChunks: ['Only the Host write was authorized.'] },
    ]);
    const projectId = createProjectLifecycle(fixture.db).create({ name: 'Host single-call scope' });
    const conversationId = 'root-host-tool-scope';
    await fixture.flow.next(
      {
        conversation_id: conversationId,
        project_id: projectId,
        new_events: [
          {
            type: 'user_input',
            source: 'system',
            content: 'Perform the single Host write.',
            timestamp: 1,
          },
        ],
        options: {
          promptKey: 'default',
          model_id: 'scripted-test-model',
          project_metadata: { id: projectId },
          host_tool_call: {
            tool_name: 'write_file',
            args: { locator: 'workspace:/authorized.md', content: '# Authorized' },
          },
        },
      },
      () => {}
    );
    const events = (await fixture.eventStore.readEvents(conversationId, { limit: 100 })).events;
    const outputs = events.filter(event => event.type === 'tool_output');
    expect(outputs).toHaveLength(2);
    expect(outputs[0]).toMatchObject({ tool_name: 'write_file', status: 'success' });
    expect(outputs[1]).toMatchObject({
      tool_call_id: forgedCall.id,
      status: 'error',
      error: expect.stringContaining('未获准'),
    });
    expect(
      fixture.db
        .prepare("SELECT name FROM workspace_nodes WHERE name IN ('authorized.md', 'second.md')")
        .all()
    ).toEqual([{ name: 'authorized.md' }]);
    fixture.ai.assertAllTurnsConsumed();
  });

  it('Host 只读入口中断后恢复原 call，空模型名单不阻断明确接纳的执行', async () => {
    restrictRoot([]);
    fixture = await createDurableFlowHarness(join(directory, 'workspace.sqlite'), []);
    const projectId = createProjectLifecycle(fixture.db).create({ name: 'Host recovery scope' });
    const conversationId = 'root-host-tool-resume';
    const tool = toolRegistry.getTool('list_files');
    if (!tool) throw new Error('Workspace list tool is unavailable');
    const run = vi
      .spyOn(tool, 'run')
      .mockRejectedValueOnce(new graph.RunRecoveryBlockedError('Synthetic read interruption'));
    await fixture.flow.next(
      {
        conversation_id: conversationId,
        project_id: projectId,
        new_events: [
          { type: 'user_input', source: 'system', content: 'List the project.', timestamp: 1 },
        ],
        options: {
          promptKey: 'default',
          model_id: 'scripted-test-model',
          project_metadata: { id: projectId },
          host_tool_call: {
            tool_name: 'list_files',
            args: { locator: 'workspace:/' },
            completion_mode: 'yield_after_batch',
          },
        },
      },
      () => {}
    );
    const active = (await fixture.flow.getActiveForegroundRun(conversationId)).run;
    if (!active || active.status !== 'paused' || !active.pause?.settled || !active.execution_id)
      throw new Error('Expected settled pause');
    await fixture.flow.continueRun(
      active.run_id,
      {
        conversation_id: conversationId,
        expected_execution_id: active.execution_id,
        expected_updated_at: active.pause.updated_at,
      },
      () => {}
    );
    const events = (await fixture.eventStore.readEvents(conversationId, { limit: 100 })).events;
    expect(events.filter(event => event.type === 'tool_call_decision')).toHaveLength(1);
    expect(events.filter(event => event.type === 'tool_output')).toEqual([
      expect.objectContaining({ tool_name: 'list_files', status: 'success' }),
    ]);
    expect(run).toHaveBeenCalledTimes(2);
    expect((await fixture.flow.getActiveForegroundRun(conversationId)).run).toBeNull();
    fixture.ai.assertAllTurnsConsumed();
  });

  it('新增 read_file 装饰器会拒绝继续原固定读取，撤回该装饰器后原调用可继续', async () => {
    const pluginId = 'fixed-read-decorator-fixture';
    const decorate = vi.fn();
    backendPluginRegistry.register({
      meta: {
        id: pluginId,
        name: 'Fixed read context fixture',
        version: '1.0.0',
        description: 'Changes the context of the fixed read',
        developer: 'Linnya',
        builtin: false,
      },
      toolContextDecorators: [{ toolNames: ['read_file'], decorate }],
    });
    const flowFixture = await createDurableFlowHarness(join(directory, 'workspace.sqlite'), []);
    fixture = flowFixture;
    const projectId = createProjectLifecycle(flowFixture.db).create({ name: 'Fixed read context' });
    const content = 'The original fixed read.';
    const startTool = (conversationId: string, toolName: string, args: HostToolCallRequestData['args']) =>
      flowFixture.flow.next({
        conversation_id: conversationId,
        project_id: projectId,
        new_events: [{ type: 'user_input', source: 'user', content: toolName, timestamp: 1 }],
        options: {
          project_metadata: { id: projectId },
          host_tool_call: { tool_name: toolName, args, completion_mode: 'yield_after_batch' },
        },
      }, () => {});
    await startTool('fixed-note-write', 'write_file', { locator: 'workspace:/note.md', content });
    const note = fixture.db.prepare<[string], { id: string }>(
      "SELECT id FROM workspace_nodes WHERE project_id = ? AND type = 'document' AND name = 'note.md'"
    ).get(projectId);
    const tool = toolRegistry.getTool('read_file');
    if (!note || !tool) throw new Error('Fixed read fixture unavailable');
    const read = vi.spyOn(tool, 'run')
      .mockRejectedValueOnce(new graph.RunRecoveryBlockedError('Interrupted fixed read'));
    const conversationId = 'fixed-note-read';
    await startTool(conversationId, 'read_file', { inode: `workspace:${note.id}` });
    const active = (await fixture.flow.getActiveForegroundRun(conversationId)).run;
    if (active?.status !== 'paused' || !active.pause?.settled || !active.execution_id)
      throw new Error('Expected settled pause');
    const command = {
      conversation_id: conversationId,
      expected_execution_id: active.execution_id,
      expected_updated_at: active.pause.updated_at,
    };

    const descriptor = await flowFixture.runtime.runDescriptors?.load(active.run_id);
    if (!descriptor) throw new Error('Expected original fixed read descriptor');
    // 升级前已暂停的调用仍须按接纳时的绑定迁移合同处理。
    const legacy = { ...descriptor, compatibility: captureRuntimeCompatibility('default', undefined, {
      scope: 'fixed-markdown-read-v1',
    }) };
    const onlyRead = restrictRoot(['read_file']);
    expect(() => requireRuntimeCompatibility(descriptor)).not.toThrow();
    expect(() => requireRuntimeCompatibility(legacy)).toThrow('Original run capabilities changed');
    onlyRead.mockRestore();
    const noRead = restrictRoot([]);
    expect(() => requireRuntimeCompatibility(descriptor)).toThrow('Original run capabilities changed');
    noRead.mockRestore();

    const migratorId = 'document-binding-fixture';
    const migrate = vi.fn();
    backendPluginRegistry.register({
      meta: { id: migratorId, name: 'Document bindings', version: '1.0.0',
        description: 'Transfers derived document context', developer: 'Linnya', builtin: false },
      toolContextBindingMigrators: [{ migrate }],
    });
    const withMigrator = new Set(['platform', migratorId]);
    setPluginRuntimeStateForTests({ enabledPluginIds: withMigrator });
    expect(retainsScopedRunAfterPluginChange(descriptor, withMigrator)).toBe(true);
    expect(retainsScopedRunAfterPluginChange(legacy, withMigrator)).toBe(false);
    expect(() => requireRuntimeCompatibility(descriptor)).not.toThrow();
    expect(() => requireRuntimeCompatibility(legacy)).toThrow('Original run capabilities changed');

    setPluginRuntimeStateForTests({ enabledPluginIds: ['platform', pluginId] });
    toolRegistry.reinitialize();
    const app = express();
    app.use('/api/v1/conversation', createConversationFlowRouter(fixture.flow));
    const server = createServer(app);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Missing test server port');
      const response = await fetch(
        `http://127.0.0.1:${address.port}/api/v1/conversation/runs/${encodeURIComponent(active.run_id)}/continue`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(command),
        }
      );
      expect(response.status).toBe(409);
      await expect(response.json()).resolves.toMatchObject({
        success: false,
        error_code: 'RUN_RUNTIME_INCOMPATIBLE',
      });
    } finally {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
    await expect(fixture.flow.continueRun(active.run_id, command, () => {}))
      .rejects.toThrow('Original run capabilities changed');
    expect((await fixture.flow.getActiveForegroundRun(conversationId)).run).toEqual(active);
    expect(decorate).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledTimes(1);

    setPluginRuntimeStateForTests({ enabledPluginIds: withMigrator });
    toolRegistry.reinitialize();
    await fixture.flow.continueRun(active.run_id, command, () => {});
    const events = (await fixture.eventStore.readEvents(conversationId, { limit: 100 })).events;
    expect(events.filter(event => event.type === 'tool_call_decision')).toHaveLength(1);
    expect(events.filter(event => event.type === 'tool_output')).toEqual([
      expect.objectContaining({
        tool_name: 'read_file', status: 'success', observation: expect.stringContaining(content),
      }),
    ]);
    expect(migrate).not.toHaveBeenCalled();
    setPluginRuntimeStateForTests({ enabledPluginIds: ['platform'] });
    expect(() => requireRuntimeCompatibility(legacy)).not.toThrow();
    fixture.ai.assertAllTurnsConsumed();
  });
});

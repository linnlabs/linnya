import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { ConversationNextRequest } from '@app/schemas';
import type { ScriptedLlmCall } from '@linnlabs/linnkit/testkit';
import { createProjectLifecycle } from 'src/domains/projects';
import { resetAgentRuntimeSingletonsForTest } from 'src/electron-main/services/agentRuntimeSingletons';
import { SubagentTool } from 'src/tools/agent_control/subrun/subagent/subagentTool';
import {
  clearPluginRuntimeStateForTests,
  setPluginRuntimeStateForTests,
} from '../../../plugin-registry/pluginRuntimeState';
import {
  createDurableFlowHarness,
  installRecoveryModelFixture,
} from '../__test-helpers__/createDurableFlowHarness';

/** 项目信息从数据库读出后，经真实 Flow、运行描述与 SQLite 进入模型请求；只替换上游模型。 */
const conversationId = 'project-metadata-conversation';

let directory: string;
let restoreModel: () => void;
let close: (() => void) | undefined;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'linnya-project-metadata-'));
  setPluginRuntimeStateForTests({ installedPluginIds: ['platform'], enabledPluginIds: ['platform'] });
  restoreModel = installRecoveryModelFixture();
});

afterEach(async () => {
  await new Promise(resolve => setTimeout(resolve, 0));
  close?.();
  close = undefined;
  resetAgentRuntimeSingletonsForTest();
  clearPluginRuntimeStateForTests();
  restoreModel();
  rmSync(directory, { recursive: true, force: true });
});

async function open(...args: Parameters<typeof createDurableFlowHarness> extends [string, ...infer Rest] ? Rest : never) {
  const fixture = await createDurableFlowHarness(join(directory, 'workspace.sqlite'), ...args);
  close = fixture.close;
  const projects = createProjectLifecycle(fixture.db);
  const projectId = projects.create({ name: '采购合同整理', description: '按到期时间提醒续签' });
  let timestamp = 0;
  /** 默认和定时任务、命令行一样只带项目编号。 */
  const send = (text: string, metadata: { name?: string; description?: string } = {}) => {
    const request: ConversationNextRequest = {
      conversation_id: conversationId,
      project_id: projectId,
      new_events: [{ type: 'user_input', content: text, source: 'user', timestamp: (timestamp += 1) }],
      options: {
        promptKey: 'default',
        model_id: 'scripted-test-model',
        project_metadata: { id: projectId, ...metadata },
      },
    };
    return fixture.flow.next(request, () => {});
  };
  return { ...fixture, projects, projectId, send };
}

/** 模型在这次请求里实际读到的项目信息。 */
function projectContext(call: ScriptedLlmCall | undefined): string | undefined {
  return /<project_context>\\n(.*?)\\n<\/project_context>/.exec(JSON.stringify(call?.messages))?.[1]
    ?.split('\\n').join('\n');
}

it('只带项目编号的入口也看得到项目名称和描述；改名从下一条消息生效，界面带来的旧值不算数', async () => {
  const f = await open([{ contentChunks: ['一'] }, { contentChunks: ['二'] }]);
  await f.send('整理合同');
  f.projects.update(f.projectId, { name: '合同归档', description: '' });
  await f.send('再看一遍', { name: '采购合同整理', description: '按到期时间提醒续签' });

  expect(f.ai.getCalls().map(projectContext)).toEqual([
    'project name: 采购合同整理\nproject description: 按到期时间提醒续签',
    'project name: 合同归档',
  ]);
});

it('子 Agent 和父运行读到同一份项目信息', async () => {
  const f = await open([
    { toolCalls: [{ id: 'delegate', name: 'subagent', arguments: { description: '找合同', prompt: '列出合同' } }] },
    { contentChunks: ['找到 3 份'] },
    { contentChunks: ['一共 3 份'] },
  ], [new SubagentTool()]);
  await f.send('有几份合同');

  const contexts = f.ai.getCalls().map(projectContext);
  expect(contexts).toHaveLength(3);
  expect(new Set(contexts)).toEqual(new Set(['project name: 采购合同整理\nproject description: 按到期时间提醒续签']));
});

it('中断后继续沿用开始时的项目信息', async () => {
  const f = await open([{ throwAfterEvents: new Error('interrupted') }, { contentChunks: ['继续完成'] }]);
  await f.send('整理合同');
  const run = (await f.flow.getActiveForegroundRun(conversationId)).run;
  if (!run?.pause || !run.execution_id) throw new Error('Expected a paused run');
  f.projects.update(f.projectId, { name: '合同归档' });
  await f.flow.continueRun(run.run_id, {
    conversation_id: conversationId,
    expected_execution_id: run.execution_id,
    expected_updated_at: run.pause.updated_at,
  }, () => {});

  const [started, continued] = f.ai.getCalls().map(projectContext);
  expect(started).toContain('采购合同整理');
  expect(continued).toBe(started);
});

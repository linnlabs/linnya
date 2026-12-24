import { mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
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
import { createHostProjectLocalFolders } from '../../project-local-folder';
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
  const localFolders = createHostProjectLocalFolders(fixture.db);
  /** 在磁盘上真的建一个文件夹并登记给项目，返回登记的真实路径。 */
  const useFolder = async (name: string, ownerId = projectId) => {
    const folder = join(directory, name);
    mkdirSync(folder);
    const { path } = await localFolders.admit(folder);
    localFolders.save(ownerId, path);
    return path;
  };
  let timestamp = 0;
  const send = (text: string, context: Pick<NonNullable<ConversationNextRequest['options']>, 'project_metadata' | 'document_list'> = {}) => {
    const request: ConversationNextRequest = {
      conversation_id: conversationId,
      project_id: projectId,
      new_events: [{ type: 'user_input', content: text, source: 'user', timestamp: (timestamp += 1) }],
      options: {
        promptKey: 'default',
        model_id: 'scripted-test-model',
        ...context,
      },
    };
    return fixture.flow.next(request, () => {});
  };
  return { ...fixture, projects, projectId, localFolders, useFolder, send };
}

/** 模型在这次请求里实际读到的项目信息。 */
function projectContext(call: ScriptedLlmCall | undefined): string | undefined {
  return /<project_context>\\n(.*?)\\n<\/project_context>/.exec(JSON.stringify(call?.messages))?.[1]
    ?.split('\\n').join('\n');
}

it('只带项目编号的入口也看得到项目名称和描述；改名从下一条消息生效，界面带来的旧值不算数', async () => {
  const f = await open([{ contentChunks: ['一'] }, { contentChunks: ['二'] }]);
  await f.send('整理合同', { project_metadata: { id: f.projectId } });
  f.projects.update(f.projectId, { name: '合同归档', description: '' });
  await f.send('再看一遍', { project_metadata: { id: f.projectId, name: '采购合同整理', description: '按到期时间提醒续签' } });

  expect(f.ai.getCalls().map(projectContext)).toEqual([
    'project name: 采购合同整理\nproject description: 按到期时间提醒续签',
    'project name: 合同归档',
  ]);
});

it('只传项目编号或附带另一个项目的旧信息时，模型只看到当前项目的文件夹', async () => {
  const f = await open([{ contentChunks: ['一'] }, { contentChunks: ['二'] }]);
  const contracts = await f.useFolder('合同');
  const otherProject = f.projects.create({ name: '报销' });
  const receipts = await f.useFolder('票据', otherProject);
  await f.send('查找合同');
  await f.send('继续整理', { project_metadata: { id: otherProject, name: '报销' }, document_list: '差旅发票' });

  const contexts = f.ai.getCalls().map(projectContext);
  expect(contexts).toEqual([expect.stringContaining(contracts), expect.stringContaining(contracts)]);
  expect(contexts[1]).not.toContain(receipts);
  expect(contexts[1]).not.toContain('差旅发票');
});

it('有本地文件夹时写明位置；文件夹不见了如实说明，取消后不再提', async () => {
  const f = await open([{ contentChunks: ['一'] }, { contentChunks: ['二'] }, { contentChunks: ['三'] }]);
  const folder = await f.useFolder('用户的合同');
  await f.send('有哪些合同');
  renameSync(folder, `${folder}-移走`);
  await f.send('再看一遍');
  f.localFolders.save(f.projectId, null);
  await f.send('还在吗');

  const [using, missing, cleared] = f.ai.getCalls().map(projectContext);
  expect(using).toContain(folder);
  expect(missing).toContain(folder);
  // 找不到时只说明情况，不能还教它去那里读写。
  expect(using).toContain('read_file');
  expect(missing).not.toContain('read_file');
  expect(cleared).toBe('project name: 采购合同整理\nproject description: 按到期时间提醒续签');
});

it('子 Agent 和父运行读到同一份项目信息', async () => {
  const f = await open([
    { toolCalls: [{ id: 'delegate', name: 'subagent', arguments: { description: '找合同', prompt: '列出合同' } }] },
    { contentChunks: ['找到 3 份'] },
    { contentChunks: ['一共 3 份'] },
  ], [new SubagentTool()]);
  const folder = await f.useFolder('合同');
  await f.send('有几份合同');

  const contexts = f.ai.getCalls().map(projectContext);
  expect(contexts).toHaveLength(3);
  expect(new Set(contexts).size).toBe(1);
  expect(contexts[0]).toContain('project description: 按到期时间提醒续签');
  expect(contexts[0]).toContain(folder);
});

it('中断后继续沿用开始时的项目信息', async () => {
  const f = await open([{ throwAfterEvents: new Error('interrupted') }, { contentChunks: ['继续完成'] }]);
  const folder = await f.useFolder('合同');
  await f.send('整理合同');
  const run = (await f.flow.getActiveForegroundRun(conversationId)).run;
  if (!run?.pause || !run.execution_id) throw new Error('Expected a paused run');
  f.projects.update(f.projectId, { name: '合同归档' });
  f.localFolders.save(f.projectId, null);
  await f.flow.continueRun(run.run_id, {
    conversation_id: conversationId,
    expected_execution_id: run.execution_id,
    expected_updated_at: run.pause.updated_at,
  }, () => {});

  const [started, continued] = f.ai.getCalls().map(projectContext);
  expect(started).toContain('采购合同整理');
  expect(started).toContain(folder);
  expect(continued).toBe(started);
});

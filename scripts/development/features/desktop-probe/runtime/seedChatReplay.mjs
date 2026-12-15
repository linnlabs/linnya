import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { IMAGE_GENERATION_TOOL_ERROR_CODES, SubagentResultSchema } from '@app/schemas';
import { createFinalAnswerEvent, createSubRunTraceEvent, createToolCallDecisionEvent, createToolOutputEvent,
  createUserInputEvent, routeRuntimeEvent } from '@linnlabs/linnkit/contracts';
import Database from 'better-sqlite3';
import { tsImport } from 'tsx/esm/api';
import { instanceWorkspaceDb, instancesRoot } from '../infrastructure/instanceStore.mjs';
import { mediaHistory, mediaConversation } from './chatMediaHistory.mjs';

const parent = 'probe-coast-parent';
const turn = 'probe-coast-turn';
const child = 'probe-coast-child';
const traceTool = 'probe-survey';
const persistence = new URL('../../../../../src/app-hosts/linnya/adapters/persistence/', import.meta.url);

// 只重放既往记录，不派发子任务、图片生成或插件执行。与事件存储回归一样从事件生成可重建的历史投影。
async function prepareChatReplay(clone, projectId, conversation, png) {
  if (dirname(clone.root) !== instancesRoot || instanceWorkspaceDb(clone.root) !== clone.workspaceDb) throw new Error('仅允许探针副本');
  const { SQLiteEventStore } = await tsImport('./event-store/sqlite.implementation.ts', persistence.href);
  const { SqliteSubrunTraceHistoryProjector } = await tsImport('./subrun-trace-history/sqliteSubrunTraceHistoryProjector.ts', persistence.href);
  const db = new Database(clone.workspaceDb, { fileMustExist: true });
  try {
    const now = Date.now();
    db.prepare(`INSERT INTO conversations (conversation_id, project_id, title, created_at, last_event_at, user_message_count)
      VALUES (?, ?, ?, ?, ?, 1)`).run(conversation, projectId, '两岸调查回放', now, now);
    const store = new SQLiteEventStore(db);
    const traces = new SqliteSubrunTraceHistoryProjector(db);
    const session = await store.beginRunSession(conversation, parent, { kind: 'agent', lane: 'foreground' });
    const append = event => store.appendEventToRun(session, routeRuntimeEvent(event, { run_id: parent, lane: 'foreground', visibility: 'conversation' }));
    const decision = (tool, id, args) => append(createToolCallDecisionEvent(`decide-${id}`, conversation, turn, tool, id, { payload: { args } }));
    const result = (tool, id, output) => append(createToolOutputEvent(`result-${id}`, conversation, turn, tool, id, output));
    await append(createUserInputEvent('survey-question', conversation, turn, '核查海岸调查资料，整理示意图。'));
    const description = '核查两岸记录';
    const content = '两处测站均有读数。';
    await decision('subagent', traceTool, { description, prompt: '核查测站记录', subagent_type: 'general' });
    traces.project(createSubRunTraceEvent('coast-answer', conversation, turn, traceTool, child, 'final_answer', {
      source_event_id: 'survey-child-answer', run_id: parent, content, answer_id: 'survey-result', completion_reason: 'terminal',
    }));
    await result('subagent', traceTool, { status: 'success', ...SubagentResultSchema.parse({
      data: { description, subagent_type: 'general', model_id: 'Tide-History', subrun_ids: [child], status: 'completed', final_answer: content, artifacts: [] },
      observation: content,
    }) });
    await decision('generate_image', 'coast-image', { prompt: '两岸示意图' });
    await result('generate_image', 'coast-image', { status: 'error', observation: '没有配置图片模型。', error: '没有配置图片模型。',
      error_code: IMAGE_GENERATION_TOOL_ERROR_CODES.modelNotConfigured });
    // 历史来自已卸载的插件时，诊断卡仍应能展开查看结果和失败原因。
    for (const status of ['success', 'error']) {
      const id = `survey-${status}`;
      await decision('survey_archive', id, { site: '南岸' });
      await result('survey_archive', id, status === 'success' ? { status, data: { surveys: 2 }, observation: '已有两期观测。' } :
        { status, observation: '没有上一期的底图。', error: '没有上一期的底图。', error_code: 'survey.map_missing' });
    }
    await append(createFinalAnswerEvent('survey-response', conversation, turn, '两处测站均有读数，示意图尚未生成。', { completion_reason: 'terminal' }));
    await store.completeRun(session);

    // 图片与来源单列一段会话，避免虚拟滚动把子任务卡移出视口，影响详情返回定位的判断。
    db.prepare(`INSERT INTO conversations (conversation_id, project_id, title, created_at, last_event_at, user_message_count)
      VALUES (?, ?, ?, ?, ?, 1)`).run(mediaConversation, projectId, '年鉴图片回放', now - 1, now - 1);
    const run = 'survey-media';
    const mediaSession = await store.beginRunSession(mediaConversation, run, { kind: 'agent', lane: 'foreground' });
    const push = event => store.appendEventToRun(mediaSession, routeRuntimeEvent(event, { run_id: run, lane: 'foreground', visibility: 'conversation' }));
    await push(createUserInputEvent('media-question', mediaConversation, run, '年鉴里有哪些插图？'));
    for (const [i, [name, args, output]] of mediaHistory(readFileSync(png)).entries()) {
      const id = `media-${i}`;
      await push(createToolCallDecisionEvent(`call-${id}`, mediaConversation, run, name, id, { payload: { args } }));
      await push(createToolOutputEvent(`result-${id}`, mediaConversation, run, name, id, { status: 'success', ...output }));
    }
    await push(createFinalAnswerEvent('media-response', mediaConversation, run, '找到一幅分区图，另外整理了两个版本。', { completion_reason: 'terminal' }));
    await store.completeRun(mediaSession);
  } finally { db.close(); }
}

const [root, workspaceDb, projectId, conversationId, png] = process.argv.slice(2);
await prepareChatReplay({ root, workspaceDb }, projectId, conversationId, png);

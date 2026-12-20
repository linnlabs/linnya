import { expect, it, vi } from 'vitest';
import { compileAnswersToText, type QuestionnaireAnswers } from '@app/schemas';
import { createProjectLifecycle } from 'src/domains/projects';
import { WorkbenchHandledPageSchema, WorkbenchQuestionDetailSchema } from '@app/schemas/workbench';
import { AskTool } from 'src/tools/agent_control/ask/AskTool';
import { createFlowScenario, type FlowScenario } from '../../../adapters/flow/__test-helpers__/flowScenario';
import { readTail } from '../../../adapters/persistence/event-store/ui-projection/sqliteUiMessagesReader';
import { createConversationActivityPorts } from '../../../adapters/persistence/run-registry';
import { createWorkbenchPorts } from '../../../adapters/workbench';
import { createInteractionResponder } from '../../conversation-control';
import { startWorkbenchHttp } from './workbenchHttp';

const questions = [
  { id: 'city', type: 'text', question: '去哪座城市？', required: true },
  { id: 'route', type: 'single', question: '怎么去？', options: [{ id: 'rail', label: '高铁' }], allowOther: true },
  { id: 'days', type: 'multi', question: '哪天有空？', required: true, maxSelect: 2, options: [
    { id: 'a', label: '周一' }, { id: 'b', label: '周二' }, { id: 'c', label: '周三' },
  ] },
];
const answers: QuestionnaireAnswers = {
  textAnswers: { city: '台北' }, answers: { route: '__other__' }, otherAnswers: { route: '骑车' }, multiAnswers: { days: ['b', 'a'] },
};

async function openQuestion(scenario: FlowScenario) {
  const { db, runtime, eventStore, flow } = scenario.fixture;
  const waiting = await scenario.send('安排一次出行');
  expect(waiting.status).toBe('awaiting_user');
  const history = {
    readTail: async (id: string, limit: number) => readTail(db, id, limit),
    async readConversationProjectId(id: string) { return (await eventStore.getConversationMetadata(id))?.project_id; },
  };
  const ports = createWorkbenchPorts(db, {
    activity: createConversationActivityPorts(db, { readControlPending: () => [] }),
    readMessageTail: id => history.readTail(id, 200),
    respond: createInteractionResponder({
      runs: runtime.supervisor, history, now: Date.now, flow: { respond: request => flow.respondInteractionDetached(request) },
    }),
    listSchedules: () => [], decisions: { listAwaitingUser: async () => [] },
    delegations: { findByConversation: () => null }, reportFailure: (_source, error) => { throw error; },
  });
  const http = await startWorkbenchHttp(ports);
  const path = `/questions/${waiting.runId}`;
  const get = () => http.request(path);
  const post = (body: unknown) => http.request(`${path}/answer`, 'POST', body);
  return { ...http, get, post, run: () => ports.loadRun(waiting.runId) };
}

it.for(['回答', '跳过', '已在对话回答'])('总览%s后原运行继续，模型只收到一次对话工具的答复', async (action, { onTestFinished }) => {
  const scenario = await createFlowScenario({
    model: [{ toolCalls: [{ name: 'ask', arguments: { questions } }] }, { contentChunks: ['收到，开始安排。'] }],
    productTools: [new AskTool()],
  });
  onTestFinished(() => scenario.close());
  const request = await openQuestion(scenario);
  onTestFinished(request.close);
  const detail = WorkbenchQuestionDetailSchema.parse(await (await request.get()).json());
  const { interaction_id, questionnaire } = detail;
  const before = request.run()?.metadata?.executionId;
  const submitted = action === '跳过' ? null : answers;
  const expected = compileAnswersToText(questionnaire, submitted);
  if (action === '已在对话回答') {
    await scenario.respond(expected, { data: { answers } });
  } else {
    expect((await request.post({ interaction_id: 'obsolete', answers })).status).toBe(409);
    for (const invalid of [
      { textAnswers: { city: ' ' } }, { answers: { route: 'missing' } }, { otherAnswers: { route: ' ' } },
      { multiAnswers: { days: [] } }, { multiAnswers: { days: ['a', 'b', 'c'] } },
      { multiAnswers: { days: ['missing'] } }, { multiAnswers: { days: ['__other__'] } },
    ]) {
      expect((await request.post({ interaction_id, answers: { ...answers, ...invalid } })).status).toBe(400);
    }
    expect(request.run()?.status).toBe('awaiting_user');
    expect((await request.post({ interaction_id, answers: submitted })).status).toBe(204);
  }
  await vi.waitFor(() => expect(request.run()?.status).toBe('completed'));
  expect(request.run()?.metadata?.executionId).not.toBe(before);
  const closed = await request.get();
  expect(closed.status).toBe(409);
  expect(await closed.json()).toEqual({ code: 'workbench.question_closed' });
  expect((await request.post({ interaction_id, answers })).status).toBe(409);
  const calls = scenario.modelCalls();
  expect(calls).toHaveLength(2);
  const message = calls[1]?.messages.find(item => item.role === 'tool' && item.tool_call_id === detail.tool_call_id);
  if (message?.role !== 'tool') throw new Error('模型没有收到对应的工具结果');
  expect(message.content).toEqual([{ type: 'text', text: expected }]);
});

it('原运行再次提问时，上一份问卷的迟到答复不能提交到新问卷', async ({ onTestFinished }) => {
  const scenario = await createFlowScenario({
    model: [
      { toolCalls: [{ name: 'ask', arguments: { questions } }] },
      { toolCalls: [{ name: 'ask', arguments: { questions: [{ id: 'more', type: 'text', question: '还需要什么？' }] } }] },
      { contentChunks: ['明白了。'] },
    ],
    productTools: [new AskTool()],
  });
  onTestFinished(() => scenario.close());
  const request = await openQuestion(scenario);
  onTestFinished(request.close);
  const detail = async () => WorkbenchQuestionDetailSchema.parse(await (await request.get()).json());
  const first = await detail();
  await scenario.respond(compileAnswersToText(first.questionnaire, answers), { data: { answers } });
  const next = await detail();
  expect(next.interaction_id).not.toBe(first.interaction_id);
  const stale = await request.post({ interaction_id: first.interaction_id, answers });
  expect(stale.status).toBe(409);
  expect(await stale.json()).toEqual({ code: 'workbench.question_closed' });
  expect((await detail()).interaction_id).toBe(next.interaction_id);
  expect((await request.post({ interaction_id: next.interaction_id, answers: null })).status).toBe(204);
  await vi.waitFor(() => expect(request.run()?.status).toBe('completed'));
  expect(scenario.modelCalls()).toHaveLength(3);
});

it.for(['text', 'single', 'multi', 'skip'])('已处理按原问卷还原单题答复或跳过，类型为 %s', async (kind, { onTestFinished }) => {
  const type = kind === 'skip' ? 'text' : kind;
  const question = { id: 'route', type, question: '怎么去？', ...(type === 'text' ? {} : {
    options: [{ id: 'train', label: '火车' }], allowOther: true,
  }) };
  const scenario = await createFlowScenario({
    model: [{ toolCalls: [{ name: 'ask', arguments: { questions: [question] } }] }, { contentChunks: ['收到'] }],
    productTools: [new AskTool()],
  });
  onTestFinished(() => scenario.close());
  const api = await openQuestion(scenario);
  onTestFinished(api.close);
  const { db } = scenario.fixture;
  const project = createProjectLifecycle(db).create({ name: '行程' });
  db.prepare('UPDATE conversations SET project_id=? WHERE conversation_id=?').run(project, scenario.conversationId);
  const detail = WorkbenchQuestionDetailSchema.parse(await (await api.get()).json());
  const read = async () => WorkbenchHandledPageSchema.parse(await (await api.request('/handled')).json());
  expect((await read()).items).toEqual([]);
  const input: QuestionnaireAnswers = { answers: {}, textAnswers: {}, multiAnswers: {}, otherAnswers: {} };
  if (kind === 'text') input.textAnswers.route = '坐船';
  if (kind === 'single') input.answers.route = 'train';
  if (kind === 'multi') {
    input.multiAnswers.route = ['__other__', 'train'];
    input.otherAnswers.route = '骑车';
  }
  expect((await api.post({ interaction_id: detail.interaction_id, answers: kind === 'skip' ? null : input })).status).toBe(204);
  await vi.waitFor(() => expect(api.run()?.status).toBe('completed'));
  expect(await read()).toMatchObject({ items: [{
    kind: 'question', project_id: project, id: detail.interaction_id, title: '怎么去？', question_count: 1,
    outcome: kind === 'skip' ? 'skipped' : 'answered',
    answers: kind === 'text' ? ['坐船'] : kind === 'multi' ? ['骑车', '火车'] : kind === 'single' ? ['火车'] : [],
  }], next_before: null, unavailable: [] });
});

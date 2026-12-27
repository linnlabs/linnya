import { describe, expect, it } from 'vitest';
import { ConversationThoughtMessageMetadataSchema, type ConversationAgentWorkOutcome } from '@app/schemas';
import type { BaseMessage, ThoughtMessage, ToolCallMessage } from '../../../types';
import {
  createTestAnswerMessage,
  createTestHostNotificationMessage,
  createTestToolMessage,
  createTestUserMessage,
} from '../../../testing/functions/createConversationTestMessage';
import { projectConversationVisualRows } from '../../../ui/conversationView/logic/projectConversationVisualRows';
import type { ConversationVisualRow } from '../../../ui/messageCanvas';
import { projectTurnWorkFolds, type TurnWorkFoldProjectionInput } from '../functions/projectTurnWorkFolds';

const RUN = 'run-1';

function rootUser(id: string, outcome?: ConversationAgentWorkOutcome): BaseMessage {
  return createTestUserMessage({
    id,
    metadata: {
      run_id: RUN,
      ...(outcome ? { agent_work: { duration_ms: 341_000, ended_at: 9, outcome } } : {}),
    },
  });
}

function thought(id: string): ThoughtMessage {
  return {
    id, role: 'assistant', type: 'thought', content: '想', timestamp: 2,
    metadata: ConversationThoughtMessageMetadataSchema.parse({
      turn_id: 't', run_id: RUN, is_complete: true, thought_started_at: 1, thought_completed_at: 2,
    }),
  };
}

function tool(id: string, name = 'web_search'): ToolCallMessage {
  return createTestToolMessage({ id, metadata: { tool_name: name, run_id: RUN } });
}

const preamble = (id: string) => createTestAnswerMessage({ id, type: 'tool_preamble', metadata: { run_id: RUN } });
const answer = (id: string) => createTestAnswerMessage({ id, metadata: { run_id: RUN } });

function project(
  messages: readonly BaseMessage[],
  overrides: Partial<TurnWorkFoldProjectionInput> = {},
): ConversationVisualRow[] {
  return projectTurnWorkFolds({
    rows: projectConversationVisualRows(messages),
    busyRunIds: new Set(),
    isExpanded: () => false,
    isDeliverableTool: message => message.metadata.tool_name === 'generate_image',
    foldRowEstimatedHeight: 56,
    ...overrides,
  });
}

function describeRows(rows: readonly ConversationVisualRow[]): string[] {
  return rows.map(row => {
    const id = row.kind === 'turn-work-fold' ? `fold:${row.fold.durationMs}`
      : row.kind === 'message' ? row.payload.id : row.key;
    return `${id}${row.isTurnStart ? '^' : ''}${row.isTurnEnd ? '$' : ''}`;
  });
}

describe('终态折叠投影', () => {
  const completedTurn = [
    rootUser('u1', 'completed'), thought('th1'), preamble('p1'), tool('s1'), thought('th2'), answer('a1'),
  ];

  it('正常结束且有最终回答：思考、叙述、工具收成一行“已工作”，点开后原样展开', () => {
    expect(describeRows(project(completedTurn))).toEqual(['u1^', 'fold:341000', 'a1$']);

    const expanded = project(completedTurn, { isExpanded: id => id === 'u1' });
    expect(describeRows(expanded)).toEqual(['u1^', 'fold:341000', 'th1', 'p1', 's1', 'th2', 'a1$']);
    const fold = expanded[1];
    expect(fold?.kind === 'turn-work-fold' && fold.fold.expanded).toBe(true);
  });

  it('运行中、暂停中、失败、停止或没有结算时长的轮次保持透明', () => {
    const full = ['u1^', 'th1', 'p1', 's1', 'th2', 'a1$'];
    expect(describeRows(project(completedTurn, { busyRunIds: new Set([RUN]) }))).toEqual(full);
    const failed = [rootUser('u1', 'failed'), ...completedTurn.slice(1)];
    expect(describeRows(project(failed))).toEqual(full);
    // 历史轮次没有 agent_work：不知道是否正常结束，也写不出时长。
    const unknown = [rootUser('u1'), ...completedTurn.slice(1)];
    expect(describeRows(project(unknown))).toEqual(full);
    // 停止后没有最终回答。
    const stopped = [rootUser('u1', 'completed'), thought('th1'), tool('s1')];
    expect(describeRows(project(stopped))).toEqual(['u1^', 'th1', 's1$']);
    // 没有过程可收（直接回答）时不加折叠行。
    expect(describeRows(project([rootUser('u1', 'completed'), answer('a1')]))).toEqual(['u1^', 'a1$']);
  });

  it('运行中途的插话和生成的图片留在外面，轮次首尾按留下的行重算', () => {
    const steer = createTestUserMessage({ id: 'steer', metadata: { run_id: RUN, delivery: 'mid_run' } });
    const rows = project([
      rootUser('u1', 'completed'), thought('th1'), tool('s1'),
      steer, tool('img', 'generate_image'), thought('th2'), answer('a1'),
      rootUser('u2', 'completed'), answer('a2'),
    ]);
    // 插话开启新的视觉轮次；第一轮只剩用户消息和折叠行，折叠行成为它的结尾。
    expect(describeRows(rows)).toEqual(['u1^', 'fold:341000$', 'steer^', 'img', 'a1$', 'u2^', 'a2$']);
  });

  it('系统提醒叫醒的每一轮各算一轮：用各自的时长，收各自的过程，不并进用户那一轮', () => {
    const woken = (id: string, runId: string, durationMs?: number) => createTestHostNotificationMessage({
      id,
      metadata: {
        run_id: runId, delivery: 'run_start', opens_turn: true,
        ...(durationMs === undefined ? {} : { agent_work: { duration_ms: durationMs, ended_at: 9, outcome: 'completed' } }),
      },
    });
    const of = (runId: string) => ({
      tool: (id: string) => createTestToolMessage({ id, metadata: { tool_name: 'shell', run_id: runId } }),
      answer: (id: string) => createTestAnswerMessage({ id, metadata: { run_id: runId } }),
    });
    const conversation = [
      rootUser('u1', 'completed'), tool('s1'), answer('a1'),
      woken('n2', 'run-2', 5_000), of('run-2').tool('s2'),
      // 同一轮里顺带送达的提醒不另起一轮。
      createTestHostNotificationMessage({ id: 'n2-extra', metadata: { run_id: 'run-2', delivery: 'run_start' } }),
      of('run-2').answer('a2'),
      woken('n3', 'run-3'), of('run-3').tool('s3'),
    ];

    expect(describeRows(project(conversation, { busyRunIds: new Set(['run-3']) }))).toEqual([
      'u1^', 'fold:341000', 'a1$', 'n2^', 'fold:5000', 'n2-extra', 'a2$', 'n3^', 's3$',
    ]);
  });

  it('长运行只加载了尾部：用户消息在窗口外，按随窗口带回的结算照样收起', () => {
    // 外部 Agent 发起的运行常有几百步；打开对话只加载最后一段，开启这一轮的用户消息不在其中。
    const tail = [tool('s8'), thought('th9'), tool('s9'), answer('a1'), rootUser('u2', 'completed'), answer('a2')];
    const leadingTurn = { root_message_id: 'u1', agent_work: { duration_ms: 2_125_000, ended_at: 9, outcome: 'completed' as const } };

    expect(describeRows(project(tail, { leadingTurn }))).toEqual(['fold:2125000^', 'a1$', 'u2^', 'a2$']);
    const expanded = project(tail, { leadingTurn, isExpanded: id => id === 'u1' });
    expect(describeRows(expanded)).toEqual(['fold:2125000^', 's8', 'th9', 's9', 'a1$', 'u2^', 'a2$']);

    // 往前翻到用户消息进入窗口后，仍是同一个折叠（同一个 key），用户点开过的状态不丢。
    const whole = project([rootUser('u1', 'completed'), thought('th1'), ...tail], { isExpanded: id => id === 'u1' });
    expect(whole[1]?.key).toBe(expanded[0]?.key);

    // 这一轮被停止、还没结算，或不知道是哪一轮时，开头那些行保持原样。
    const full = ['s8^', 'th9', 's9', 'a1$', 'u2^', 'a2$'];
    const cancelled = { root_message_id: 'u1', agent_work: { duration_ms: 1, ended_at: 9, outcome: 'cancelled' as const } };
    expect(describeRows(project(tail, { leadingTurn: cancelled }))).toEqual(full);
    expect(describeRows(project(tail, { leadingTurn: { root_message_id: 'u1' } }))).toEqual(full);
    expect(describeRows(project(tail, { leadingTurn: null }))).toEqual(full);
    expect(describeRows(project(tail, { leadingTurn, busyRunIds: new Set([RUN]) }))).toEqual(full);
  });

  it('过程行没有加载进窗口：后端说这一轮有过程，就显示折叠行', () => {
    // 历史窗口按收起读取，一轮几百步的过程不进窗口，行里只有一问一答。
    const loaded = [rootUser('u1', 'completed'), answer('a1'), rootUser('u2', 'completed'), answer('a2')];
    const foldableTurnIds = new Set(['u1']);

    // u2 没有过程（后端没标它），保持一问一答，不凭空多出折叠行。
    expect(describeRows(project(loaded, { foldableTurnIds }))).toEqual(['u1^', 'fold:341000', 'a1$', 'u2^', 'a2$']);
    // 用户刚点开、过程行还在读取：折叠行已是展开状态，位置不变。
    const opening = project(loaded, { foldableTurnIds, isExpanded: id => id === 'u1' });
    expect(opening[1]).toMatchObject({ kind: 'turn-work-fold', fold: { rootMessageId: 'u1', expanded: true } });
    // 点开一轮几百步的运行：窗口从头装满也到不了它的最终回答，“已工作”那一行仍在，可以再收起。
    const withoutAnswer = project([rootUser('u1', 'completed'), tool('s1'), thought('th1')], {
      foldableTurnIds, isExpanded: id => id === 'u1',
    });
    expect(describeRows(withoutAnswer)).toEqual(['u1^', 'fold:341000', 's1', 'th1$']);
    // 用户消息也在窗口之前时，由随窗口带回的那一轮承接。
    const leadingTurn = { root_message_id: 'u1', agent_work: { duration_ms: 2_125_000, ended_at: 9, outcome: 'completed' as const } };
    expect(describeRows(project(loaded.slice(1), { leadingTurn, foldableTurnIds })))
      .toEqual(['fold:2125000^', 'a1$', 'u2^', 'a2$']);
  });

  it('后端随窗口带回的 Agent 优先于行里推出来的；没有的轮次才从行里推', () => {
    const customSubagent = createTestToolMessage({
      id: 'sub-1',
      metadata: {
        tool_name: 'subagent',
        run_id: RUN,
        status: 'success',
        args: { description: '审稿', prompt: '通读', agent_name: '审稿' },
        data: {
          description: '审稿',
          subagent_type: 'custom_agent',
          agent: { id: 'custom:review-1', name: '审稿' },
          model_id: 'model-1',
          subrun_ids: ['subrun-1'],
          status: 'completed',
          final_answer: '完成',
          artifacts: [],
        },
      },
      content: '完成',
    });
    const rows = project([
      rootUser('u1', 'completed'), customSubagent, answer('a1'),
      rootUser('u2', 'completed'), customSubagent, answer('a2'),
    ], {
      turnAgents: new Map([
        ['u1', [{ agentId: 'custom:review-1', name: '后端记录的名字' }]],
      ]),
    });
    const folds = rows.filter(row => row.kind === 'turn-work-fold');
    expect(folds[0]?.kind === 'turn-work-fold' && folds[0].fold.agents)
      .toEqual([{ agentId: 'custom:review-1', name: '后端记录的名字' }]);
    expect(folds[1]?.kind === 'turn-work-fold' && folds[1].fold.agents)
      .toEqual([{ agentId: 'custom:review-1', name: '审稿' }]);
  });

  it('内容没变时复用上一次的行对象，流式输出不让整屏行组件重渲染', () => {
    // 增量 builder 在流式输出时保持未变行与轮次上下文的对象身份；折叠投影要把这份稳定性传下去。
    const messageRows = projectConversationVisualRows(completedTurn);
    const input: TurnWorkFoldProjectionInput = {
      rows: messageRows,
      busyRunIds: new Set(),
      isExpanded: () => false,
      isDeliverableTool: () => false,
      foldRowEstimatedHeight: 56,
    };
    const first = projectTurnWorkFolds(input);
    const second = projectTurnWorkFolds({ ...input, previousRows: new Map(first.map(row => [row.key, row] as const)) });
    expect(second).toEqual(first);
    second.forEach((row, index) => expect(row).toBe(first[index]));
  });
});

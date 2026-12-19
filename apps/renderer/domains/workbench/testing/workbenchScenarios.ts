import type { ConversationActivity } from '@app/schemas';
import type { DecisionCard } from '@app/schemas/conversation-decisions';
import {
  WorkbenchSummarySchema,
  type WorkbenchNeed,
  type WorkbenchProject,
  type WorkbenchRun,
  type WorkbenchSource,
  type WorkbenchSummary,
} from '@app/schemas/workbench';

/**
 * 工作台的合成数据：页面测试和界面验收共用，内容都是虚构的。
 * 结果过一遍正式合同，合同变了这里会直接报错。
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function activity(state: ConversationActivity['state'], runId: string, now: number): ConversationActivity {
  return {
    state,
    source: 'run_registry',
    run_id: runId,
    run_status: state === 'running' ? 'running' : state === 'awaiting_answer' ? 'awaiting_user' : 'running',
    reason: null,
    updated_at: now,
    pause: null,
    pending_approval_count: state === 'awaiting_approval' ? 1 : 0,
  };
}

function run(now: number, input: Partial<WorkbenchRun> & Pick<WorkbenchRun, 'run_id' | 'conversation_id' | 'conversation_title'> & {
  readonly state?: ConversationActivity['state'];
}): WorkbenchRun {
  const { state = 'running', ...rest } = input;
  return {
    agent_id: null,
    parent_run_id: null,
    trigger: 'user',
    delegated_by: null,
    started_at: now - 12 * MINUTE,
    step: null,
    ...rest,
    activity: activity(state, rest.run_id, now),
  };
}

function decisionCard(now: number, projectId: string): DecisionCard {
  return {
    id: 'decision-pricing',
    conversation_id: 'conversation-pricing',
    project_id: projectId,
    run_id: 'run-pricing',
    created_at: now - 2 * HOUR,
    status: 'open',
    responsible: 'user',
    proposal: {
      title: '定价页先上两档还是三档',
      change: '调整定价页的套餐数量。',
      approach: null,
      reason: '三档能覆盖团队用户，但团队版的权限还没有做完。',
      options: [
        { id: 'two', label: '先上两档', detail: '个人版和专业版，团队版只放预约入口。' },
        { id: 'three', label: '直接上三档', detail: '团队版标注“即将推出”。' },
      ],
      recommended_option_id: 'two',
      meanwhile: '先按两档准备文案。',
      materials: [],
    },
    material_states: [],
    materials_revision: 'initial',
    replaced_by: null,
    forward: null,
    answer: null,
  };
}

function launchProject(now: number): WorkbenchProject {
  const pricing = decisionCard(now, 'project-launch');
  const needs: WorkbenchNeed[] = [
    {
      kind: 'question', id: 'question-1', since: now - 18 * MINUTE, conversation_id: 'conversation-interview',
      run_id: 'run-interview', tool_name: 'ask', title: '访谈提纲按行业分还是按公司规模分？', question_count: 3,
    },
    {
      kind: 'approval', id: 'approval-1', since: now - 6 * MINUTE, conversation_id: 'conversation-data',
      run_id: 'run-data', description: '安装表格处理需要的 Python 包', reason: 'download_and_execute',
    },
    { kind: 'decision', id: pricing.id, since: pricing.created_at, card: {
      id: pricing.id, conversation_id: pricing.conversation_id, project_id: pricing.project_id, run_id: pricing.run_id,
      created_at: pricing.created_at, status: 'open', responsible: 'user', forward: null,
      title: pricing.proposal.title, recommended_label: '先上两档',
    } },
    {
      kind: 'task', id: 'task-1', since: now - DAY, title: '整理竞品的免费额度对比', cause: 'review',
      note: '已对照 8 家官网，其中 2 家价格页近期改版，按最新版本记录。', document_node_id: 'base-launch', record_id: 'row-1',
    },
    {
      kind: 'task', id: 'task-2', since: now - 2 * DAY, title: '确认发布会场地', cause: 'returned',
      note: '需要负责人直接联系场地方。', document_node_id: 'base-launch', record_id: 'row-2',
    },
  ];
  return {
    project_id: 'project-launch',
    name: '新版发布',
    last_active_at: now - MINUTE,
    tasks: { state: 'ready', table_count: 1, counts: { triage: 2, todo: 14, doing: 3, review: 1, done: 41, uncategorized: 0 } },
    progress: {
      document_node_id: 'document-status',
      title: '项目现状.md',
      excerpt_markdown: '发布定在 11 月底，目前按计划推进。**素材与定价页**是这两周的重点，场地还没有最后确定。\n\n- 已完成：首轮用户访谈、功能清单冻结\n- 进行中：定价页文案、竞品额度对比\n- 风险：场地确认晚于计划 5 天',
      updated_at: now - 3 * HOUR,
      pending_revision_count: 2,
    },
    outputs: [
      { document_node_id: 'document-1', title: '竞品免费额度对比.md', document_type: 'document', action: 'updated', at: now - 25 * MINUTE, conversation_id: 'conversation-data' },
      { document_node_id: 'document-2', title: '发布会流程（第二稿）.slides', document_type: 'slides', action: 'created', at: now - 4 * HOUR, conversation_id: null },
      { document_node_id: 'document-3', title: '访谈记录汇总.md', document_type: 'document', action: 'updated', at: now - DAY, conversation_id: null },
    ],
    running: [
      run(now, {
        run_id: 'run-lead', conversation_id: 'conversation-lead', conversation_title: '统筹发布准备', started_at: now - 46 * MINUTE,
        step: { tool_name: 'read_file', description: null, target: '访谈记录汇总.md', started_at: now - MINUTE },
      }),
      run(now, {
        run_id: 'run-child', conversation_id: 'conversation-lead', conversation_title: '统筹发布准备', parent_run_id: 'run-lead',
        started_at: now - 4 * MINUTE,
        step: { tool_name: 'web_search', description: null, target: '同类产品 2027 年定价', started_at: now - MINUTE },
      }),
      run(now, {
        run_id: 'run-data', conversation_id: 'conversation-data', conversation_title: '整理竞品的免费额度对比', state: 'awaiting_approval',
        trigger: 'delegated', delegated_by: { conversation_id: 'conversation-lead', conversation_title: '统筹发布准备' },
      }),
      run(now, {
        run_id: 'run-interview', conversation_id: 'conversation-interview', conversation_title: '准备第二轮用户访谈',
        state: 'awaiting_answer', started_at: now - 31 * MINUTE,
      }),
    ],
    needs,
    notices: [],
  };
}

function researchProject(now: number): WorkbenchProject {
  return {
    project_id: 'project-research',
    name: '储能行业研究',
    last_active_at: now - 8 * MINUTE,
    tasks: { state: 'ready', table_count: 2, counts: { triage: 0, todo: 6, doing: 2, review: 0, done: 18, uncategorized: 1 } },
    progress: null,
    outputs: [
      { document_node_id: 'document-4', title: '户用储能渠道调研.md', document_type: 'document', action: 'updated', at: now - 8 * MINUTE, conversation_id: null },
    ],
    running: [
      run(now, {
        run_id: 'run-weekly', conversation_id: 'conversation-weekly', conversation_title: '每周行业新闻汇总', trigger: 'scheduled',
        step: { tool_name: 'shell', description: '合并本周的新闻条目并去掉重复', target: null, started_at: now - MINUTE },
      }),
      run(now, {
        run_id: 'run-external', conversation_id: 'conversation-external', conversation_title: '核对装机量数据', trigger: 'external',
        started_at: now - 2 * MINUTE,
      }),
    ],
    needs: [],
    notices: [
      { kind: 'run_failed', id: 'notice-1', at: now - 50 * MINUTE, title: '下载年报附件', reason: 'llm.provider_http_503', conversation_id: 'conversation-report', scheduled_task_id: null },
      { kind: 'schedule_paused', id: 'notice-2', at: now - DAY, title: '每日电价监测', reason: 'failures', conversation_id: null, scheduled_task_id: 'schedule-1' },
    ],
  };
}

function noTableProject(now: number): WorkbenchProject {
  return {
    project_id: 'project-writing',
    name: '专栏写作',
    last_active_at: now - 3 * MINUTE,
    tasks: { state: 'no_table' },
    progress: null,
    outputs: [
      { document_node_id: 'document-5', title: '第七篇初稿.md', document_type: 'document', action: 'updated', at: now - 3 * MINUTE, conversation_id: null },
    ],
    running: [
      run(now, {
        run_id: 'run-writing', conversation_id: 'conversation-writing', conversation_title: '修改第七篇的开头', started_at: now - 3 * MINUTE,
        step: { tool_name: 'edit_file', description: null, target: '第七篇初稿.md', started_at: now },
      }),
    ],
    needs: [],
    notices: [],
  };
}

function quietProjects(now: number): WorkbenchProject[] {
  const base = { progress: null, outputs: [], running: [], needs: [], notices: [] };
  return [
    {
      ...base, project_id: 'project-quiet-1', name: '知识库整理', last_active_at: now - 2 * DAY,
      tasks: { state: 'ready', table_count: 1, counts: { triage: 0, todo: 9, doing: 1, review: 0, done: 30, uncategorized: 0 } },
      progress: {
        document_node_id: 'document-6', title: '整理计划.md', excerpt_markdown: '第一批目录已经合并，剩余部分等下月再继续。',
        updated_at: now - 2 * DAY, pending_revision_count: 0,
      },
    },
    { ...base, project_id: 'project-quiet-2', name: '家装资料', last_active_at: now - 9 * DAY, tasks: { state: 'no_table' } },
    {
      ...base, project_id: 'project-quiet-3', name: '英文课程', last_active_at: now - 30 * DAY,
      tasks: { state: 'ready', table_count: 1, counts: { triage: 0, todo: 3, doing: 0, review: 0, done: 12, uncategorized: 0 } },
    },
  ];
}

function summary(now: number, projects: readonly WorkbenchProject[], unavailable: readonly WorkbenchSource[] = []): WorkbenchSummary {
  return WorkbenchSummarySchema.parse({
    generated_at: now,
    projects,
    needs_user_count: projects.reduce((sum, project) => sum + project.needs.length, 0),
    unavailable,
  });
}

export const workbenchScenarios = {
  decisionCard,
  /** 多个项目同时在跑：有提问、审批、决策、任务、异常，也有安静的项目。 */
  busy: (now: number) => summary(now, [launchProject(now), researchProject(now), noTableProject(now), ...quietProjects(now)]),
  /** 没有任务表、也没指定进展文档的项目。 */
  noTable: (now: number) => summary(now, [noTableProject(now)]),
  quiet: (now: number) => summary(now, quietProjects(now)),
  empty: (now: number) => summary(now, []),
  /** 任务和审批读不到：照实说明，其余照常。 */
  partial: (now: number) => {
    const launch = launchProject(now);
    const needs = launch.needs.filter(need => need.kind !== 'task' && need.kind !== 'approval');
    return summary(now, [
      { ...launch, tasks: { state: 'unavailable' }, needs },
      { ...researchProject(now), tasks: { state: 'unavailable' } },
    ], ['tasks', 'approvals']);
  },
} as const;

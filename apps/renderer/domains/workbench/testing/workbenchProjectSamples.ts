import { ConversationFileLocatorSchema, type ConversationActivity } from '@app/schemas';
import type { DecisionCard } from '@app/schemas/conversation-decisions';
import type { WorkbenchNeed, WorkbenchProject, WorkbenchRun } from '@app/schemas/workbench';

/** 各场景共用项目样本，让行、详情和提交请求使用同一组身份。 */
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

function activity(
  state: ConversationActivity['state'],
  runId: string,
  now: number,
): ConversationActivity {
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

export function run(
  now: number,
  input: Partial<WorkbenchRun> & Pick<WorkbenchRun, 'run_id' | 'conversation_id' | 'conversation_title'> & {
    readonly state?: ConversationActivity['state'];
  },
): WorkbenchRun {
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

export function decisionCard(now: number, projectId: string): DecisionCard {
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
      body: [
        '定价页先公开几档套餐，会一起影响预约入口的文案。',
        '',
        '三档能覆盖团队用户，但团队版的权限与计费还没有做完，提前公开会增加售前解释成本。',
        '',
        '- 预览：[两档定价页](previews/pricing-two.html)',
        '- 说明：[定价测算](workspace:/定价测算)',
        '- 参考：[竞品定价页](https://www.example.com/pricing)',
        '',
        '```html',
        '<style>body{font:14px system-ui;display:flex;gap:16px;padding:24px}',
        'section{flex:1;border:1px solid #ddd;border-radius:12px;padding:16px}</style>',
        '<section><h3>个人版</h3><p>￥39 / 月</p></section>',
        '<section><h3>专业版</h3><p>￥99 / 月</p></section>',
        '```',
      ].join('\n'),
      options: [
        { id: 'two', label: '先上两档', detail: '个人版和专业版公开标价，团队版只放预约入口。' },
        { id: 'three', label: '直接上三档', detail: '团队版标注“即将推出”并提前展示预计价格。' },
      ],
      recommended_option_id: 'two',
      meanwhile: '先按两档准备文案和问答页。',
      materials: [
        {
          kind: 'file', href: 'previews/pricing-two.html', title: '两档定价页',
          locator: ConversationFileLocatorSchema.parse('conversation:/previews/pricing-two.html'), sha256: 'a'.repeat(64),
        },
        {
          kind: 'document', href: 'workspace:/定价测算', title: '定价测算', node_id: 'document-1',
          path: 'workspace:/定价测算', version: '1',
        },
      ],
    },
    material_states: ['current', 'changed'],
    materials_revision: 'initial',
    replaced_by: null, external_sender: null, agent_id: null,
    forward: null,
    answer: null,
  };
}

export function launchProject(now: number): WorkbenchProject {
  const pricing = decisionCard(now, 'project-launch');
  const needs: WorkbenchNeed[] = [
    {
      kind: 'question',
      id: 'question-1',
      since: now - 18 * MINUTE,
      conversation_id: 'conversation-interview',
      run_id: 'run-interview',
      tool_name: 'ask',
      title: '访谈提纲按行业分还是按公司规模分？',
      question_count: 3,
    },
    {
      kind: 'approval',
      id: 'approval-1',
      since: now - 6 * MINUTE,
      conversation_id: 'conversation-data',
      run_id: 'run-data',
      description: '安装表格处理需要的 Python 包',
      reason: 'download_and_execute',
    },
    {
      kind: 'decision',
      id: pricing.id,
      since: pricing.created_at,
      card: {
        id: pricing.id,
        conversation_id: pricing.conversation_id,
        project_id: pricing.project_id,
        run_id: pricing.run_id,
        created_at: pricing.created_at,
        status: 'open',
        responsible: 'user',
        external_sender: null, agent_id: null,
        forward: null,
        title: pricing.proposal.title,
        recommended_label: '先上两档',
      },
    },
    {
      kind: 'task',
      id: 'task-1',
      since: now - 10 * HOUR,
      title: '整理竞品的免费额度对比',
      cause: 'review',
      note: '已对照 8 家官网，其中 2 家价格页近期改版，按最新版本记录并附对比表。',
      document_node_id: 'base-launch',
      record_id: 'row-1',
      revision: 3,
      deliverables: [
        { document_node_id: 'document-1', title: '竞品免费额度对比.md', document_type: 'document' },
        { document_node_id: 'document-2', title: '发布会流程（第二稿）.slides', document_type: 'slides' },
      ],
    },
    {
      kind: 'task',
      id: 'task-review-2',
      since: now - 14 * HOUR,
      title: '核对发布会主视觉印刷出血尺寸',
      cause: 'review',
      note: '已按场地方最新回执调整 3mm 出血和折页裁切线，可直接交付印厂。',
      document_node_id: 'base-launch',
      record_id: 'row-3',
      revision: 2,
      deliverables: [
        { document_node_id: 'document-3', title: '访谈记录汇总.md', document_type: 'document' },
      ],
    },
    {
      kind: 'task',
      id: 'task-review-3',
      since: now - 18 * HOUR,
      title: '补齐定价页常见问题与退款口径',
      cause: 'review',
      note: '补充了年付切月付、发票开具周期和团队版预约说明三段文案。',
      document_node_id: 'base-launch',
      record_id: 'row-4',
      revision: 1,
      deliverables: [
        { document_node_id: 'document-1', title: '竞品免费额度对比.md', document_type: 'document' },
        { document_node_id: 'document-2', title: '发布会流程（第二稿）.slides', document_type: 'slides' },
        { document_node_id: 'document-3', title: '访谈记录汇总.md', document_type: 'document' },
        { document_node_id: 'document-status', title: '项目现状.md', document_type: 'document' },
      ],
    },
    {
      kind: 'task',
      id: 'task-2',
      since: now - 2 * DAY,
      title: '确认发布会场地',
      cause: 'returned',
      note: '需要负责人直接联系场地方确认档期和押金条款。',
      document_node_id: 'base-launch',
      record_id: 'row-2',
      revision: 5,
      deliverables: [],
    },
  ];
  return {
    project_id: 'project-launch',
    name: '新版发布',
    last_active_at: now - MINUTE,
    status: {
      health: 'at_risk',
      headline: '场地晚了 5 天，周五前要定下来，否则备选场地会被订走。',
      updated_at: now - 3 * HOUR,
      updated_by: 'agent',
      conversation_id: 'conversation-lead',
    },
    tasks: {
      state: 'ready',
      table_count: 1,
      counts: { triage: 2, todo: 14, doing: 3, review: 3, done: 41, uncategorized: 0 },
      overdue_count: 2,
      due_soon_count: 4,
      completed_count: 5,
    },
    progress: {
      document_node_id: 'document-status',
      title: '项目现状.md',
      excerpt_markdown: '发布定在 11 月底，目前按计划推进。**素材与定价页**是这两周的重点，场地还没有最后确定。\n\n- 已完成：首轮用户访谈、功能清单冻结\n- 进行中：定价页文案、竞品额度对比\n- 风险：场地确认晚于计划 5 天',
      updated_at: now - 3 * HOUR,
      pending_revision_count: 2,
    },
    outputs: [
      {
        document_node_id: 'document-1',
        title: '竞品免费额度对比.md',
        document_type: 'document',
        action: 'updated',
        at: now - 25 * MINUTE,
        conversation_id: 'conversation-data',
      },
      {
        document_node_id: 'document-2',
        title: '发布会流程（第二稿）.slides',
        document_type: 'slides',
        action: 'created',
        at: now - 4 * HOUR,
        conversation_id: null,
      },
      {
        document_node_id: 'document-3',
        title: '访谈记录汇总.md',
        document_type: 'document',
        action: 'updated',
        at: now - 16 * HOUR,
        conversation_id: null,
      },
    ],
    recent_output_count: 3,
    running: [
      run(now, {
        run_id: 'run-lead',
        conversation_id: 'conversation-lead',
        conversation_title: '统筹发布准备',
        started_at: now - 46 * MINUTE,
        step: { tool_name: 'read_file', description: null, target: '访谈记录汇总.md', started_at: now - MINUTE },
      }),
      run(now, {
        run_id: 'run-child',
        conversation_id: 'conversation-lead',
        conversation_title: '统筹发布准备',
        parent_run_id: 'run-lead',
        started_at: now - 4 * MINUTE,
        step: { tool_name: 'web_search', description: null, target: '同类产品 2027 年定价', started_at: now - MINUTE },
      }),
      run(now, {
        run_id: 'run-data',
        conversation_id: 'conversation-data',
        conversation_title: '整理竞品的免费额度对比',
        state: 'awaiting_approval',
        trigger: 'delegated',
        delegated_by: { conversation_id: 'conversation-lead', conversation_title: '统筹发布准备' },
      }),
      run(now, {
        run_id: 'run-interview',
        conversation_id: 'conversation-interview',
        conversation_title: '准备第二轮用户访谈',
        state: 'awaiting_answer',
        started_at: now - 31 * MINUTE,
      }),
    ],
    needs,
    notices: [],
  };
}

export function portalProject(now: number): WorkbenchProject {
  return {
    project_id: 'project-portal',
    name: '客户门户开发',
    last_active_at: now - 12 * MINUTE,
    status: {
      health: 'off_track',
      headline: '导出报表超时还没修好，阻塞本周验收环境封板。',
      updated_at: now - 5 * DAY,
      updated_by: 'user',
      conversation_id: null,
    },
    tasks: {
      state: 'ready',
      table_count: 1,
      counts: { triage: 1, todo: 8, doing: 4, review: 2, done: 19, uncategorized: 0 },
      overdue_count: 3,
      due_soon_count: 2,
      completed_count: 2,
    },
    progress: {
      document_node_id: 'document-portal-progress',
      title: '迭代状态.md',
      excerpt_markdown: '报表导出链路已完成慢查询定位，正在将同步聚合改为异步分页任务。',
      updated_at: now - 2 * HOUR,
      pending_revision_count: 0,
    },
    outputs: [
      {
        document_node_id: 'document-portal-spec',
        title: '打印与导出报表规范.md',
        document_type: 'document',
        action: 'updated',
        at: now - 3 * HOUR,
        conversation_id: null,
      },
    ],
    recent_output_count: 1,
    running: [],
    needs: [
      {
        kind: 'task',
        id: 'task-portal-review-1',
        since: now - 8 * HOUR,
        title: '核对打印样式与分页断行效果',
        cause: 'review',
        note: '已修复表头跨页重复与窄屏横向溢出，请按 A4 横向确认。',
        document_node_id: 'base-portal',
        record_id: 'row-p1',
        revision: 4,
        deliverables: [
          { document_node_id: 'document-portal-spec', title: '打印与导出报表规范.md', document_type: 'document' },
        ],
      },
      {
        kind: 'task',
        id: 'task-portal-review-2',
        since: now - 22 * HOUR,
        title: '确认租户配额告警邮件正文',
        cause: 'review',
        note: '按法务要求调整了账单宽限期说明，并补充自助升级链接。',
        document_node_id: 'base-portal',
        record_id: 'row-p2',
        revision: 1,
        deliverables: [],
      },
      {
        kind: 'task',
        id: 'task-portal-unclaimed',
        since: now - 30 * HOUR,
        title: '排查历史工单附件下载签名过期',
        cause: 'unclaimed',
        note: '当前尚未指派负责人。',
        document_node_id: 'base-portal',
        record_id: 'row-p3',
        revision: 1,
        deliverables: [],
      },
    ],
    notices: [],
  };
}

export function researchProject(now: number): WorkbenchProject {
  return {
    project_id: 'project-research',
    name: '储能行业研究',
    last_active_at: now - 8 * MINUTE,
    status: {
      health: 'on_track',
      headline: '户用部分成稿，两家机构的装机量相差 18%，正在核对。',
      updated_at: now - 6 * HOUR,
      updated_by: 'agent',
      conversation_id: 'conversation-weekly',
    },
    tasks: {
      state: 'ready',
      table_count: 2,
      counts: { triage: 0, todo: 6, doing: 2, review: 0, done: 18, uncategorized: 1 },
      overdue_count: 0,
      due_soon_count: 1,
      completed_count: 1,
    },
    progress: null,
    outputs: [
      {
        document_node_id: 'document-4',
        title: '户用储能渠道调研.md',
        document_type: 'document',
        action: 'updated',
        at: now - 8 * MINUTE,
        conversation_id: null,
      },
    ],
    recent_output_count: 1,
    running: [
      run(now, {
        run_id: 'run-weekly',
        conversation_id: 'conversation-weekly',
        conversation_title: '每周行业新闻汇总',
        trigger: 'scheduled',
        step: { tool_name: 'shell', description: '合并本周的新闻条目并去掉重复', target: null, started_at: now - MINUTE },
      }),
      run(now, {
        run_id: 'run-external',
        conversation_id: 'conversation-external',
        conversation_title: '核对装机量数据',
        trigger: 'external',
        started_at: now - 2 * MINUTE,
      }),
    ],
    needs: [],
    notices: [
      {
        kind: 'run_failed',
        id: 'notice-1',
        at: now - 50 * MINUTE,
        title: '下载年报附件',
        reason: 'llm.provider_http_503',
        conversation_id: 'conversation-report',
        scheduled_task_id: null,
      },
      {
        kind: 'schedule_paused',
        id: 'notice-2',
        at: now - DAY,
        title: '每日电价监测',
        reason: 'failures',
        conversation_id: null,
        scheduled_task_id: 'schedule-1',
      },
    ],
  };
}

export function noTableProject(now: number): WorkbenchProject {
  return {
    project_id: 'project-writing',
    name: '专栏写作',
    last_active_at: now - 3 * MINUTE,
    status: null,
    tasks: { state: 'no_table' },
    progress: {
      document_node_id: 'document-writing-progress',
      title: '写作进度.md',
      excerpt_markdown: '第七篇正在重写开头，预计明晚发初稿给编辑审阅。后续两篇大纲已经整理完成。',
      updated_at: now - 4 * HOUR,
      pending_revision_count: 0,
    },
    outputs: [
      {
        document_node_id: 'document-5',
        title: '第七篇初稿.md',
        document_type: 'document',
        action: 'updated',
        at: now - 3 * MINUTE,
        conversation_id: null,
      },
    ],
    recent_output_count: 1,
    running: [
      run(now, {
        run_id: 'run-writing',
        conversation_id: 'conversation-writing',
        conversation_title: '修改第七篇的开头',
        started_at: now - 3 * MINUTE,
        step: { tool_name: 'edit_file', description: null, target: '第七篇初稿.md', started_at: now },
      }),
    ],
    needs: [],
    notices: [],
  };
}

export function quietProjects(now: number): WorkbenchProject[] {
  const base = {
    status: null,
    progress: null,
    outputs: [],
    recent_output_count: 0,
    running: [],
    needs: [],
    notices: [],
  };
  return [
    {
      ...base,
      project_id: 'project-quiet-1',
      name: '知识库整理',
      last_active_at: now - 2 * DAY,
      tasks: {
        state: 'ready',
        table_count: 1,
        counts: { triage: 0, todo: 9, doing: 1, review: 0, done: 30, uncategorized: 0 },
        overdue_count: 0,
        due_soon_count: 0,
        completed_count: 0,
      },
      progress: {
        document_node_id: 'document-6',
        title: '整理计划.md',
        excerpt_markdown: '第一批目录已经合并，剩余部分等下月再继续。',
        updated_at: now - 2 * DAY,
        pending_revision_count: 0,
      },
    },
    {
      ...base,
      project_id: 'project-quiet-2',
      name: '家装资料',
      last_active_at: now - 9 * DAY,
      tasks: { state: 'no_table' },
    },
    {
      ...base,
      project_id: 'project-quiet-3',
      name: '英文课程',
      last_active_at: now - 30 * DAY,
      tasks: {
        state: 'ready',
        table_count: 1,
        counts: { triage: 0, todo: 3, doing: 0, review: 0, done: 12, uncategorized: 0 },
        overdue_count: 0,
        due_soon_count: 0,
        completed_count: 0,
      },
    },
  ];
}

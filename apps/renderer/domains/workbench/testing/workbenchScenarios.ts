import type { ConversationActivity } from '@app/schemas';
import {
  CommandApprovalPageSnapshotV1Schema,
  type CommandApprovalPageSnapshotV1,
} from '@app/schemas/commands';
import type { DecisionCard } from '@app/schemas/conversation-decisions';
import {
  WorkbenchQuestionDetailSchema,
  WorkbenchSummarySchema,
  type WorkbenchNeed,
  type WorkbenchProject,
  type WorkbenchQuestionDetail,
  type WorkbenchRun,
  type WorkbenchSource,
  type WorkbenchSummary,
} from '@app/schemas/workbench';

/**
 * 跨项目总览的合成数据：页面集成测试与开发验收夹具共用，内容均为虚构。
 * 每个场景都经过正式 Zod 合同解析，合同变化时会直接报错。
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function yesterdayMidnight(now: number): number {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  return date.getTime() - DAY;
}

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

function run(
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
      change: '调整定价页的套餐数量，并同步修改预约入口文案。',
      approach: '先只公开个人版与专业版，团队版保留预约表单，待权限验收后再放出公开价格。',
      reason: '三档能覆盖团队用户，但团队版的权限与计费还没有做完，提前公开会增加售前解释成本。',
      options: [
        { id: 'two', label: '先上两档', detail: '个人版和专业版公开标价，团队版只放预约入口。' },
        { id: 'three', label: '直接上三档', detail: '团队版标注“即将推出”并提前展示预计价格。' },
      ],
      recommended_option_id: 'two',
      meanwhile: '先按两档准备文案和问答页。',
      materials: [],
    },
    material_states: [],
    materials_revision: 'initial',
    replaced_by: null,
    forward: null,
    answer: null,
  };
}

function questionDetail(runId = 'run-interview'): WorkbenchQuestionDetail {
  return WorkbenchQuestionDetailSchema.parse({
    run_id: runId,
    conversation_id: 'conversation-interview',
    interaction_id: `interaction-${runId}`,
    tool_call_id: `call-${runId}`,
    questionnaire: {
      questionnaireId: `qn-${runId}`,
      title: '第二轮用户访谈提纲分组方式',
      description: '需要确认分组维度和访谈时长，以便整理邀约名单与问题清单。',
      allowSkip: true,
      submitLabel: '提交回答',
      questions: [
        {
          id: 'q-dimension',
          type: 'single',
          question: '访谈提纲按哪种维度分组？',
          required: true,
          options: [
            { id: 'industry', label: '按行业分组', description: '区分制造、能源与 SaaS 三类典型客户' },
            { id: 'size', label: '按公司规模分组', description: '区分 50 人以下团队与中大型组织' },
          ],
        },
        {
          id: 'q-topics',
          type: 'multi',
          question: '本轮重点核实哪几项议题？',
          required: true,
          options: [
            { id: 'pricing', label: '定价梯度接受度' },
            { id: 'migration', label: '历史文档迁移成本' },
            { id: 'permissions', label: '多人协作权限边界' },
          ],
        },
        {
          id: 'q-note',
          type: 'text',
          question: '是否有需要补充追问的特定客户背景？',
          required: false,
        },
      ],
    },
  });
}

function approvalSnapshot(now: number): CommandApprovalPageSnapshotV1 {
  return CommandApprovalPageSnapshotV1Schema.parse({
    protocol_version: 1,
    kind: 'command_approval_page_snapshot',
    page_ticket: 'workbench-scenario-ticket',
    pending: [
      {
        protocol_version: 1,
        kind: 'command_approval_pending_projection',
        approval_request_id: 'command_approval_11111111-1111-4111-8111-111111111111',
        conversation_id: 'conversation-data',
        agent_run_id: 'run-data',
        origin_tool_call_id: 'call-approval-1',
        command_execution_id: 'command_execution_22222222-2222-4222-8222-222222222222',
        command: 'python3 -m pip install pandas openpyxl',
        description: '安装表格处理需要的 Python 包',
        cwd: 'workspace:/新版发布',
        reasons: [
          {
            type: 'fixed_risk_rule',
            rule_id: 'download-and-execute',
            category: 'download_and_execute',
          },
        ],
        available_choices: ['deny', 'allow_once', 'allow_for_conversation'],
        conversation_token_prefix: ['python3', '-m', 'pip', 'install'],
        requested_at_ms: now - 6 * MINUTE,
        status: 'awaiting_reply',
      },
    ],
  });
}

function launchProject(now: number): WorkbenchProject {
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

function portalProject(now: number): WorkbenchProject {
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

function researchProject(now: number): WorkbenchProject {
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

function noTableProject(now: number): WorkbenchProject {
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

function quietProjects(now: number): WorkbenchProject[] {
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

function summary(
  now: number,
  projects: readonly WorkbenchProject[],
  unavailable: readonly WorkbenchSource[] = [],
): WorkbenchSummary {
  return WorkbenchSummarySchema.parse({
    generated_at: now,
    since: yesterdayMidnight(now),
    projects,
    needs_user_count: projects.reduce((sum, project) => sum + project.needs.length, 0),
    unavailable,
  });
}

function longTextScenario(now: number): WorkbenchSummary {
  const launch = launchProject(now);
  return summary(now, [
    {
      ...launch,
      project_id: 'project-long-1',
      name: '企业级多区域协同数据中台与合规审计二期迁移实施项目',
      status: {
        health: 'off_track',
        headline: '核心审批流迁移与双写校验延迟六天，需周四前确认容灾切换方案避免影响月底对账与对外交付窗口。',
        updated_at: now - 7 * DAY,
        updated_by: 'agent',
        conversation_id: 'conversation-lead',
      },
      needs: [
        {
          kind: 'task',
          id: 'task-long-review',
          since: now - 3 * DAY,
          title: '核对华东与华北双活机房灾备切换演练报告及全部回滚脚本清单',
          cause: 'review',
          note: '已完成三轮压测和模拟断网演练，具体指标与异常恢复耗时见附件文档。',
          document_node_id: 'base-long',
          record_id: 'row-long-1',
          revision: 2,
          deliverables: [
            {
              document_node_id: 'document-1',
              title: '双活机房灾备切换演练报告（含完整回滚检查清单与超时阈值）.md',
              document_type: 'document',
            },
          ],
        },
      ],
    },
    {
      ...noTableProject(now),
      project_id: 'project-long-2',
      name: '跨语言产品设计规范统一与多端字体排印一致性调研专项',
      status: null,
    },
  ]);
}

function thirtyNeedsScenario(now: number): WorkbenchSummary {
  const baseLaunch = launchProject(now);
  const basePortal = portalProject(now);
  const extraNeeds: WorkbenchNeed[] = [];
  for (let i = 1; i <= 20; i += 1) {
    extraNeeds.push({
      kind: 'task',
      id: `task-bulk-${i}`,
      since: now - (i + 1) * HOUR,
      title: `核对第 ${i} 批交付清单与发布说明`,
      cause: i % 5 === 0 ? 'returned' : i % 7 === 0 ? 'unclaimed' : 'review',
      note: `第 ${i} 批材料已整理完毕，请确认细节。`,
      document_node_id: 'base-launch',
      record_id: `row-bulk-${i}`,
      revision: 1,
      deliverables: i % 3 === 0
        ? [{ document_node_id: 'document-1', title: '竞品免费额度对比.md', document_type: 'document' }]
        : [],
    });
  }
  return summary(now, [
    { ...baseLaunch, needs: [...baseLaunch.needs, ...extraNeeds.slice(0, 12)] },
    { ...basePortal, needs: [...basePortal.needs, ...extraNeeds.slice(12)] },
    researchProject(now),
    noTableProject(now),
  ]);
}

function twentyFiveProjectsScenario(now: number): WorkbenchSummary {
  const healthCycle: readonly (null | 'on_track' | 'at_risk' | 'off_track')[] = [
    'off_track',
    'at_risk',
    'on_track',
    null,
  ];
  const generated: WorkbenchProject[] = [
    launchProject(now),
    portalProject(now),
    researchProject(now),
    noTableProject(now),
  ];

  for (let i = 5; i <= 20; i += 1) {
    const health = healthCycle[i % healthCycle.length] ?? null;
    generated.push({
      project_id: `project-scale-${i}`,
      name: `区域项目 ${String(i).padStart(2, '0')} · 交付推进`,
      last_active_at: now - i * 15 * MINUTE,
      status: health
        ? {
            health,
            headline: `第 ${i} 阶段核对进行中，关键节点与依赖项已同步到项目记录。`,
            updated_at: i % 4 === 0 ? now - 6 * DAY : now - i * HOUR,
            updated_by: i % 2 === 0 ? 'agent' : 'user',
            conversation_id: i % 2 === 0 ? `conv-scale-${i}` : null,
          }
        : null,
      tasks: i % 5 === 0
        ? { state: 'no_table' }
        : {
            state: 'ready',
            table_count: 1,
            counts: { triage: 1, todo: 5 + (i % 4), doing: 2, review: 1, done: 10 + i, uncategorized: 0 },
            overdue_count: health === 'off_track' ? 2 : 0,
            due_soon_count: i % 3 === 0 ? 3 : 0,
            completed_count: i % 2,
          },
      progress: health === null
        ? {
            document_node_id: `doc-scale-progress-${i}`,
            title: `阶段摘要-${i}.md`,
            excerpt_markdown: `第 ${i} 个项目本周完成核心方案评审，下周进入联调验收阶段。`,
            updated_at: now - i * HOUR,
            pending_revision_count: 0,
          }
        : null,
      outputs: [
        {
          document_node_id: `doc-scale-${i}`,
          title: `阶段交付件-${i}.md`,
          document_type: 'document',
          action: 'updated',
          at: now - i * 30 * MINUTE,
          conversation_id: null,
        },
      ],
      recent_output_count: 1,
      running: i % 3 === 0
        ? [
            run(now, {
              run_id: `run-scale-${i}`,
              conversation_id: `conv-scale-${i}`,
              conversation_title: `整理第 ${i} 项周报`,
              step: { tool_name: 'read_file', description: null, target: `阶段交付件-${i}.md`, started_at: now - MINUTE },
            }),
          ]
        : [],
      needs: [],
      notices: [],
    });
  }

  for (let i = 21; i <= 25; i += 1) {
    generated.push({
      project_id: `project-quiet-scale-${i}`,
      name: `归档资料 ${i}`,
      last_active_at: now - (i - 15) * DAY,
      status: null,
      tasks: { state: 'no_table' },
      progress: null,
      outputs: [],
      recent_output_count: 0,
      running: [],
      needs: [],
      notices: [],
    });
  }

  return summary(now, generated);
}

function allHandledScenario(now: number): WorkbenchSummary {
  const base = [launchProject(now), portalProject(now), researchProject(now), noTableProject(now), ...quietProjects(now)];
  return summary(
    now,
    base.map(project => ({
      ...project,
      needs: [],
    })),
  );
}

export const workbenchScenarios = {
  decisionCard,
  questionDetail,
  approvalSnapshot,
  /** 典型忙碌工作台：含已误期、有风险、按计划、无状态、逾期、近期到期、提问、审批、决策、待审核、退回、无人接手与安静项目。 */
  busy: (now: number) => summary(now, [
    launchProject(now),
    portalProject(now),
    researchProject(now),
    noTableProject(now),
    ...quietProjects(now),
  ]),
  /** 全部待办已处理完，保留项目状态与昨天以来成果。 */
  allHandled: allHandledScenario,
  /** 没有任务表、也没指定状态的项目。 */
  noTable: (now: number) => summary(now, [noTableProject(now)]),
  quiet: (now: number) => summary(now, quietProjects(now)),
  empty: (now: number) => summary(now, []),
  /** 任务和审批读不到：照实说明，其余照常。 */
  partial: (now: number) => {
    const launch = launchProject(now);
    const needs = launch.needs.filter(need => need.kind !== 'task' && need.kind !== 'approval');
    return summary(
      now,
      [
        { ...launch, tasks: { state: 'unavailable' }, needs },
        { ...researchProject(now), tasks: { state: 'unavailable' } },
      ],
      ['tasks', 'approvals'],
    );
  },
  /** 超长项目名、60 字一句话、超长待办标题与交付物名称。 */
  longText: longTextScenario,
  /** 30 件待办覆盖四个分组与折叠展开。 */
  thirtyNeeds: thirtyNeedsScenario,
  /** 25 个项目（活跃 + 安静）用于长页与右侧吸顶滚动验收。 */
  twentyFiveProjects: twentyFiveProjectsScenario,
} as const;

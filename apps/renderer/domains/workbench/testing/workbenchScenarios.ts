import {
  CommandApprovalPageSnapshotV1Schema,
  type CommandApprovalPageSnapshotV1,
} from '@app/schemas/commands';
import {
  WorkbenchQuestionDetailSchema,
  WorkbenchSummarySchema,
  type WorkbenchNeed,
  type WorkbenchProject,
  type WorkbenchQuestionDetail,
  type WorkbenchSource,
  type WorkbenchSummary,
} from '@app/schemas/workbench';
import { activityMidnight } from '../functions/activityTime';
import {
  DAY, HOUR, MINUTE, decisionCard, launchProject, noTableProject, portalProject, quietProjects, researchProject, run,
} from './workbenchProjectSamples';

/**
 * 跨项目总览的合成数据：页面集成测试与开发验收夹具共用，内容均为虚构。
 * 每个场景都经过正式 Zod 合同解析，合同变化时会直接报错。
 */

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

function summary(
  now: number,
  projects: readonly WorkbenchProject[],
  unavailable: readonly WorkbenchSource[] = [],
): WorkbenchSummary {
  return WorkbenchSummarySchema.parse({
    generated_at: now,
    since: activityMidnight(now, -1),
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
  for (let i = 1; i <= 21; i += 1) {
    extraNeeds.push({
      kind: 'task',
      id: `task-bulk-${i}`,
      since: now - (i + 1) * HOUR,
      title: `核对第 ${i} 批交付清单与发布说明`,
      cause: i % 5 === 0 ? 'returned' : 'review',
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
  /** 典型忙碌工作台：含已误期、有风险、按计划、无状态、逾期、近期到期、提问、审批、决策、待审核、退回与安静项目。 */
  busy: (now: number) => summary(now, [
    launchProject(now),
    portalProject(now),
    researchProject(now),
    noTableProject(now),
    ...quietProjects(now),
  ]),
  /** 全部待办已处理完，保留项目状态与最近产出。 */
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
  /** 任务插件没启用：有表格的项目说明任务未计入，决策和提问照常。 */
  tasksOff: (now: number) => {
    const launch = launchProject(now);
    return summary(now, [
      { ...launch, tasks: { state: 'plugin_off', plugin_name: '多维表格', installed: true }, needs: launch.needs.filter(need => need.kind !== 'task') },
      noTableProject(now),
    ]);
  },
  /** 超长项目名、60 字一句话、超长待办标题与交付物名称。 */
  longText: longTextScenario,
  /** 30 件待办覆盖四类动作与跨组切换。 */
  thirtyNeeds: thirtyNeedsScenario,
  /** 25 个项目（活跃 + 安静）用于长页与详情分栏滚动验收。 */
  twentyFiveProjects: twentyFiveProjectsScenario,
} as const;

import { WorkbenchBatchSchema, type WorkbenchBatch } from '@app/schemas/workbench-batch';

/** 一份跨两个项目的清单，含长标题、长方案名和各种要单独处理的原因；内容均为虚构。 */
export function workbenchBatchSample(now: number): WorkbenchBatch {
  const launch = { project_id: 'project-launch', project_name: '新版发布会' };
  const portal = { project_id: 'project-portal', project_name: '客户门户改版' };
  const task = (id: string, title: string, project: typeof launch) => ({
    kind: 'task', id, ...project, title, document_node_id: 'tasks', record_id: id, revision: 1,
  });
  return WorkbenchBatchSchema.parse({
    id: 'batch-1',
    created_at: now,
    requester: { kind: 'conversation', conversation_id: 'conversation-lead' },
    items: [
      task('task-quota', '核对竞品免费额度', launch),
      task('task-agenda', '整理发布会流程第二稿，并补上现场演示的备用方案', launch),
      {
        kind: 'decision', id: 'dec-price', ...launch, title: '定价页用哪种排版', conversation_id: 'conversation-price',
        option_id: 'cards', option_label: '三栏卡片，年付价格放在前面',
      },
      task('task-report', '客户门户月度账单导出', portal),
    ],
    skipped: [
      { id: 'q-1', ...launch, title: '第二轮用户访谈提纲分组方式', reason: 'needs_answer' },
      { id: 'dec-2', ...portal, title: '登录页是否保留旧入口', reason: 'no_recommendation' },
      { id: 'cmd-1', ...portal, title: '清理过期的导出文件', reason: 'command' },
    ],
  });
}

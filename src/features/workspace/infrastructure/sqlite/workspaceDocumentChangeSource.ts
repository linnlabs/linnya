/** 订阅者需要在级联删除前取得原项目；跨项目转移还影响目标项目中的窗口。 */
export const workspaceDocumentChangeSource = {
  projects: 'SELECT id, project_id FROM main.workspace_nodes WHERE project_id IS NOT NULL',
  lifecycle: [
    { name: 'delete', timing: 'BEFORE DELETE', ref: 'OLD', condition: '1' },
    {
      name: 'leave',
      timing: 'BEFORE UPDATE OF deleted_at, project_id',
      ref: 'OLD',
      condition: 'OLD.deleted_at IS NOT NEW.deleted_at OR OLD.project_id IS NOT NEW.project_id',
    },
    {
      name: 'enter',
      timing: 'AFTER UPDATE OF project_id',
      ref: 'NEW',
      condition: 'OLD.project_id IS NOT NEW.project_id',
    },
  ].map(({ name, timing, ref, condition }) => ({
    name,
    on: `${timing} ON main.workspace_nodes`,
    condition,
    project: `${ref}.project_id`,
    document: `${ref}.id`,
    type: `${ref}.type`,
  })),
};

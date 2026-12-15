import { z } from 'zod';
import type {
  PluginMigrationDefinition,
  PluginMigrationDatabase,
} from '@plugin/backend/pluginMigration';
import { createSemanticFieldPort, type SemanticFieldPort } from '@plugin/backend/semanticFields';
import { readSemanticTagNames } from '@plugin/backend/semanticTags';
import { readWorkspaceDocumentIdentity } from '@plugin/backend/workspaceDocumentProjection';
import { basePluginMeta } from '../../../shared/manifest/basePlugin';
import { TASK_COLUMNS } from '../../../shared/definitions/taskColumns';
import { storedLayoutSchema, type BaseLayout } from '../../../shared/features/baseDocument/layout';
import { placeColumn } from '../columnManagement/placeColumn';
import { saveFieldDisplay } from '../columnManagement/displaySnapshot';
import { presentedType } from '../columnManagement/projection';
import { columnOptions, taskSettings } from '../columnManagement/taskColumns';

// 旧位置只在这次升级读取。先拆出旧键，等用途落在列上后再按新布局完整校验。
const legacy = z.looseObject({
  formatVersion: z.literal(2),
  tableTagId: z.string().optional(),
  approvalGate: z
    .strictObject({ columnId: z.string(), value: z.union([z.literal(true), z.string()]) })
    .optional(),
  columns: z.array(
    z.looseObject({
      columnId: z.string(),
      tagId: z.string().optional(),
      unclaimableOptionIds: z.array(z.string()).optional(),
    })
  ),
});
const documentRow = z.object({ node_id: z.string(), content_json: z.string() });

function migrateAcceptance(
  db: PluginMigrationDatabase,
  layout: BaseLayout,
  fields: SemanticFieldPort,
  tagId: string,
  gate: NonNullable<z.infer<typeof legacy>['approvalGate']>
) {
  const col = layout.columns.find(c => c.columnId === gate.columnId);
  const field = fields.list().find(f => f.id === gate.columnId);
  const other = field?.options.find(option => option.id !== gate.value);
  if (
    col &&
    !col.taskRole &&
    field?.valueType === 'select' &&
    field.options.length === 2 &&
    other &&
    typeof gate.value === 'string' &&
    field.options.some(o => o.id === gate.value)
  ) {
    col.displayType = 'select';
    col.taskRole = 'acceptance';
    col.acceptance = { passedId: gate.value, rejectedId: other.id };
    return;
  }
  // 复选框的 false 也可能来自重新交付时的清空，其他单选值也未必表示退回。
  // 保留原列、来源和历史值，另建标准验收列，不把未知结论解释成“未通过”。
  if (col && field) col.agentEditable = false;
  // 旧表的字段名称可能在工作区范围内判重，须由宿主确定可用名称。
  const name =
    fields.findAvailableCreateName(['验收', '审核结论', '验收结果']) ?? `验收 ${gate.columnId}`;
  const stored = columnOptions(undefined, 'acceptance');
  const created = fields.create({
    name,
    allowSimilar: true,
    valueType: 'select',
    options: stored.options,
  });
  saveFieldDisplay(db, created);
  layout.columns.push({
    columnId: created.id,
    tagId,
    label: created.name,
    type: 'select',
    ...taskSettings('acceptance', created, stored),
  });
  layout.views = placeColumn(layout.views, undefined, created.id);
}

export const taskColumnsMigration: PluginMigrationDefinition = {
  version: 13,
  description: 'Table-local task columns and undo settings',
  up(db) {
    db.exec('ALTER TABLE base_column_changes ADD COLUMN task_change TEXT');
    const clear = new Map<string, SemanticFieldPort>();
    const save = db.prepare('UPDATE base_documents SET content_json=? WHERE node_id=?');
    for (const row of db.prepare('SELECT node_id,content_json FROM base_documents').all()) {
      const { node_id: id, content_json } = documentRow.parse(row);
      const raw: unknown = JSON.parse(content_json);
      if (z.object({ formatVersion: z.literal(1) }).safeParse(raw).success) continue;
      const { approvalGate, columns, ...rest } = legacy.parse(raw);
      const layout = storedLayoutSchema.parse({
        ...rest,
        columns: columns.map(({ unclaimableOptionIds: _old, ...col }) => col),
      });
      const ids = layout.tableTagId ? [layout.tableTagId] : columns.flatMap(c => c.tagId ?? []);
      const tags = new Set([...readSemanticTagNames(db, ids).values()].map(tag => tag.id));
      const project = readWorkspaceDocumentIdentity(db, id)?.projectId;
      if (project)
        for (const tag of tags) {
          const fields = createSemanticFieldPort(db, project, tag);
          const roles = fields.bindings(basePluginMeta.id);
          if (!Object.keys(roles).length && !approvalGate) continue;
          if (Object.keys(roles).length) clear.set(tag, fields);
          const definitions = fields.list();
          for (const { taskRole, type } of TASK_COLUMNS) {
            if (taskRole === 'acceptance' || layout.columns.some(c => c.taskRole === taskRole))
              continue;
            const col = layout.columns.find(c => c.columnId === roles[taskRole]);
            const field = definitions.find(f => f.id === col?.columnId);
            if (!col || !field || col.taskRole) continue;
            // 早期允许普通单选作为任务状态。已在别处改成不兼容类型的旧列保持普通用途。
            if (taskRole === 'status' && field.valueType === 'select') {
              col.displayType = 'status';
              const marked = columns.find(c => c.columnId === col.columnId)?.unclaimableOptionIds;
              if (marked?.length) col.unclaimableOptionIds = marked;
            } else if (presentedType(col, field) !== type) continue;
            col.taskRole = taskRole;
          }
          if (
            approvalGate &&
            !layout.columns.some(c => c.acceptance) &&
            (tags.size === 1 || definitions.some(f => f.id === approvalGate.columnId))
          )
            migrateAcceptance(db, layout, fields, tag, approvalGate);
        }
      if (
        approvalGate ||
        columns.some(c => c.unclaimableOptionIds) ||
        layout.columns.some(c => c.taskRole)
      ) {
        layout.revision++;
        save.run(JSON.stringify(storedLayoutSchema.parse(layout)), id);
      }
    }
    // 同标签可能由多张表使用，必须等所有布局迁移后才清理，其他命名空间不受影响。
    for (const fields of clear.values()) fields.setBindings(basePluginMeta.id, {});
  },
};

import { randomUUID } from 'node:crypto';
import { createWorkspaceService } from '@plugin/backend/workspaceRuntime';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import type { ProjectTemplateContribution } from '@plugin/backend/pluginContribution';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { createSemanticRecordPort } from '@plugin/backend/semanticRecords';
import { errorToString } from '@linnya/foundation';
import { createBaseDocument } from '../baseDocument/documentHook';
import { readLayout } from '../baseDocument/content';
import { editLayout } from '../baseDocument/editLayout';
import { changeColumn } from '../columnManagement/manageColumns';
import { setRoles } from '../columnManagement/roles';
import type { BaseColumnRole } from '../../../shared/definitions/columnOperations';
import { templates } from './catalog';

export function initializeTemplate(
  db: PluginSqliteDatabasePort,
  projectId: string,
  key: keyof typeof templates
) {
  const context = {
    databaseService: { getDb: () => db },
    workspaceService: createWorkspaceService(db),
  };
  const records = createSemanticRecordPort(db, projectId);
  let step = '创建表';
  try {
    createWorkspaceWriteTransaction(db, () => {
      // 先分配所有容器，再创建有目标约束的字段。任何一步失败都回滚本次创建的全部对象。
      const specs = templates[key];
      const tables = new Map(
        specs.map(spec => {
          step = `创建${spec.name}`;
          return [
            spec.name,
            createBaseDocument({ context, name: `${spec.name}.base`, projectId, parentId: null })
              .documentId,
          ];
        })
      );
      for (const spec of specs) {
        const id = tables.get(spec.name);
        if (!id) throw new Error('模板缺少目标表。');
        const roles: Partial<Record<BaseColumnRole, string>> = {};
        const fieldIds = new Map<string, string>();
        let revision = 0;
        for (const f of spec.fields) {
          step = `${spec.name} · ${f.name}`;
          const create = (name: string) =>
            changeColumn(db, projectId, {
              kind: 'create',
              containerId: id,
              viewId: null,
              expectedLayoutRevision: revision,
              name,
              type: f.type,
              options: f.options,
              targetTableId: f.target ? tables.get(f.target) : undefined,
              allowSimilar: true,
            });
          // 字段名称在工作区判重。重用模板仍需创建独立字段，视图与角色只引用新 ID。
          let result = create(f.name);
          let suffix = 1;
          while (!result.ok && result.code === 'name_conflict') {
            result = create(`${f.name}（${spec.name}${suffix === 1 ? '' : suffix}）`);
            suffix++;
          }
          if (!result.ok) throw new Error(result.message);
          fieldIds.set(f.name, result.result.columnId);
          revision = result.result.revision;
          if (f.role) roles[f.role] = result.result.columnId;
        }
        if (Object.keys(roles).length) {
          const result = setRoles(db, projectId, {
            containerId: id,
            expectedLayoutRevision: revision,
            roles,
          });
          if (!result.ok) throw new Error(result.message);
          revision = result.result.revision;
        }
        const { columns } = readLayout(db, id);
        const column = (name: string) => {
          const c = columns.find(c => c.columnId === fieldIds.get(name));
          if (!c) throw new Error(`模板字段不存在：${name}`);
          return c;
        };
        for (const v of spec.views) {
          step = `${spec.name} · ${v.name}视图`;
          const status = columns.find(c => c.columnId === roles.status);
          const terms =
            v.review && status
              ? [
                  {
                    kind: 'any_of' as const,
                    fieldId: status.columnId,
                    optionIds:
                      status.options?.filter(o => o.category === 'review').map(o => o.id) ?? [],
                  },
                ]
              : v.checked
                ? [{ kind: 'checked' as const, fieldId: column(v.checked).columnId, value: true }]
                : [];
          revision = editLayout(db, projectId, id, revision, {
            kind: 'add',
            view: {
              id: randomUUID(),
              name: v.name,
              type: v.type,
              visibleColumns: (v.type === 'grid' ? columns : columns.slice(0, 4)).map(c => ({
                columnId: c.columnId,
              })),
              group: v.group ? { columnId: column(v.group).columnId } : null,
              order: { hasSort: false, sorts: [] },
              rowHeight: 36,
              filter: { kind: 'all', terms },
            },
          }).revision;
        }
        step = `${spec.name} · 示例记录`;
        const todo = columns
          .find(c => c.columnId === roles.status)
          ?.options?.find(o => o.category === 'todo');
        const result = records.write({
          kind: 'create',
          expectedRevision: 0,
          containerId: id,
          positionKey: '0000000001',
          cells: {
            [columns[0].columnId]: { value: spec.example },
            ...(todo && roles.status ? { [roles.status]: { value: todo.id } } : {}),
          },
        });
        if (result.kind !== 'written') throw new Error(result.kind);
      }
    })();
  } catch (error) {
    throw new Error(`${step}：${errorToString(error)}`);
  }
}
export function projectTemplates(
  database: () => PluginSqliteDatabasePort
): ProjectTemplateContribution[] {
  return (['novel', 'research'] as const).map(key => ({
    id: key,
    nameKey: `base.template.${key}`,
    descriptionKey: `base.template.${key}.description`,
    initialize(project) {
      initializeTemplate(database(), project, key);
    },
  }));
}

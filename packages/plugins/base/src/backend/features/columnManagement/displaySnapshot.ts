import { z } from 'zod';
import { SEMANTIC_VALUE_TYPES } from '@app/schemas/semantic-field-values';
import type { SemanticFieldPort } from '@plugin/backend/semanticFields';
import type { DocumentTypeBackendReadDatabase } from '@plugin/backend/documentTypeBackendHook';
import type { BaseLayout } from '../baseDocument/layout';
import { fieldOption } from '../../../shared/features/columnManagement/messages';
import { projectFields } from './projection';
const display = z.object({
  id: z.string(),
  name: z.string(),
  valueType: z.enum([...SEMANTIC_VALUE_TYPES, 'object_refs', 'asset_refs', 'actor', 'schedule']),
  options: z.array(fieldOption),
});
const row = z.object({ display_json: z.string() });
/** 文档 Hook 的连接只允许读 SQL。保存插件最后提交的展示信息，副本也能按同一身份读到删除与撤回。 */
export function saveDisplaySnapshot(
  db: DocumentTypeBackendReadDatabase,
  fields: SemanticFieldPort,
  id: string
) {
  const field = fields.list().find(f => f.id === id);
  if (!field) {
    db.prepare('DELETE FROM base_field_display WHERE field_id = ?').run(id);
    return;
  }
  db.prepare(
    `INSERT INTO base_field_display (field_id,display_json) VALUES (?,?) ON CONFLICT(field_id) DO UPDATE SET display_json=excluded.display_json`
  ).run(id, JSON.stringify(display.parse(field)));
}
export function readDisplaySnapshot(db: DocumentTypeBackendReadDatabase, layout: BaseLayout) {
  const ids = layout.columns.flatMap(c => (c.tagId ? [c.columnId] : []));
  const rows = db
    .prepare(
      'SELECT display_json FROM base_field_display WHERE field_id IN (SELECT value FROM json_each(?))'
    )
    .all(JSON.stringify(ids));
  const fields = new Map(
    rows.map(raw => {
      const field = display.parse(JSON.parse(row.parse(raw).display_json));
      return [field.id, field];
    })
  );
  return projectFields(layout, (_tag, id) => fields.get(id));
}

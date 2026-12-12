import type { SemanticRecordCaller } from '@plugin/backend/semanticRecords';
import type { PluginMigrationDefinition } from '@plugin/backend/pluginMigration';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { z } from 'zod';
export const creatorMigration: PluginMigrationDefinition = {
  version: 6,
  description: 'Table creation provenance',
  up(db) {
    db.exec('ALTER TABLE base_documents ADD COLUMN creator_json TEXT');
  },
};
const creator = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('template'), id: z.enum(['novel', 'research']) }),
  z.object({
    kind: z.enum(['user', 'external', 'plugin', 'run', 'subrun']),
    agentId: z.string().nullable(),
  }),
]);
export function tableCreator(caller: SemanticRecordCaller, template?: 'novel' | 'research') {
  return JSON.stringify(
    template ? { kind: 'template', id: template } : { kind: caller.kind, agentId: caller.agentId }
  );
}
export function creatorLabel(db: PluginSqliteDatabasePort, table: string) {
  const row = z
    .object({ creator_json: z.string().nullable() })
    .parse(db.prepare('SELECT creator_json FROM base_documents WHERE node_id=?').get(table));
  // 老文档没有插件观察到的创建事实，不能用当前查看者补成作者。
  if (!row.creator_json) return null;
  const source = creator.parse(JSON.parse(row.creator_json));
  return source.kind === 'template'
    ? `base.template.${source.id}`
    : (source.agentId ?? `base.creator.${source.kind}`);
}

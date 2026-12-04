import type { PluginMigrationDefinition } from '@plugin/backend/pluginMigration';

/** 为按源文档回溯图谱实体补充复合索引，避免删除/查询文档实体时全表扫描。 */
export const addKnowledgeGraphSourceDocIndex: PluginMigrationDefinition = {
  version: 3,
  description: 'Add (kb_id, source_doc_id) index on knowledge_graph_nodes',
  up(database) {
    database.exec(`
      CREATE INDEX IF NOT EXISTS idx_kg_nodes_kb_source_doc
      ON knowledge_graph_nodes(kb_id, source_doc_id)
    `);
  },
};

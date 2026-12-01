import type { PluginMigrationDefinition } from '@plugin/backend/pluginMigration';

/** 不重建父表，避免删除父行时触发资料、项目关联和图谱事实的级联删除。 */
export const defaultGraphIndexingOff: PluginMigrationDefinition = {
  version: 2,
  description: 'Disable graph indexing by default for new knowledge bases',
  up(database) {
    database.exec(`
      ALTER TABLE knowledge_bases ADD COLUMN graph_indexing_v2 INTEGER NOT NULL DEFAULT 0;
      UPDATE knowledge_bases SET graph_indexing_v2 = enable_graph_indexing WHERE enable_graph_indexing <> 0;
      ALTER TABLE knowledge_bases DROP COLUMN enable_graph_indexing;
      ALTER TABLE knowledge_bases RENAME COLUMN graph_indexing_v2 TO enable_graph_indexing;
    `);
  },
};

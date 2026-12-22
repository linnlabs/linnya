/** Host 用量表和日志里的用途。带插件前缀，按“为了什么”区分，同一个模型在不同环节分开统计。 */
export const KNOWLEDGE_EMBEDDING_PURPOSES = {
  /** 文档导入，包括失败页续跑后补的正文。 */
  import: 'knowledge.import_embedding',
  query: 'knowledge.query_embedding',
  graphImport: 'knowledge.graph_embedding',
  graphQuery: 'knowledge.graph_query_embedding',
  indexRebuild: 'knowledge.index_rebuild_embedding',
} as const;

export const KNOWLEDGE_RERANKING_PURPOSE = 'knowledge.search_reranking';

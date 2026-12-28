export * from './definitions/semanticLayer';
export { cleanSemanticName, semanticNameKey } from '@app/schemas/semantic-field-values';
export { findSimilarSemanticNames } from '@app/schemas/semantic-field-values';
export { normalizeSemanticValue } from '@app/schemas/semantic-field-values';
export {
  createSqliteSemanticLayer,
  type SemanticLayerOptions,
  type SqliteSemanticLayer,
} from './infrastructure/sqlite/createSqliteSemanticLayer';
export { getSemanticLayerSchemaProviders } from './infrastructure/sqlite/schemaProviders';
export * from './features/query/definitions/semanticQuery';
export { compileSemanticQuery, type CompiledSemanticQuery, type SemanticQueryDefinitions } from './features/query/functions/compileSemanticQuery';
export { matchSemanticQuery, registerSemanticFold, runSemanticQuery } from './features/query/orchestration/runSemanticQuery';
export * from './features/schema-changes/definitions/semanticSchemaChanges';
export { convertSemanticValue, optionsForConversion, semanticValueText, MAX_GENERATED_OPTIONS } from '@app/schemas/semantic-field-values';
export type { RecordContainerAccess } from './features/records/definitions/recordStorage';
export { createSqliteRecordCollection } from './infrastructure/sqlite/records/createSqliteRecordCollection';
export { createSqliteRecordUniquePort, RecordUniqueConflict } from './infrastructure/sqlite/records/recordUniqueKeys';
export { createSqliteRecordPort } from './infrastructure/sqlite/records/createSqliteRecordPort';
export { listConversationRecordClaims } from './infrastructure/sqlite/records/recordActivity';
export { createRecordPositionMaintenance } from './infrastructure/sqlite/records/recordPositionMaintenance';
export { createDocumentRecordTag, readDocumentRecordTag, resolveDocumentRecordLayout } from './infrastructure/sqlite/records/documentRecordTags';
export { findWorkspaceDefinition } from './functions/findWorkspaceDefinition';
export { assertDistinctFieldNames } from './functions/assertDistinctFieldNames';
export { copyDocumentRecords } from './infrastructure/sqlite/records/copyDocumentRecords';

export { listTrashedRecords, restoreTrashedRecord } from './infrastructure/sqlite/records/recordTrash';
export { planRecordPurge, reservePurgeRecords, purgeRecordBatch } from './infrastructure/sqlite/records/purgeRecords';
export { rememberPurgeHistory, purgeSchemaChangeHistoryBatch, forgetPurgeHistory } from './infrastructure/sqlite/purgeSchemaChangeHistory';
export { readProjectObjectWindow } from './infrastructure/sqlite/records/projectObjectWindow';
export { notifyCommittedRecordDefinition, subscribeToAnyRecordChange } from './infrastructure/sqlite/records/recordSubscriptions';
export { isSemanticRetypeChange } from './infrastructure/sqlite/semanticSchemaChangeHistory';

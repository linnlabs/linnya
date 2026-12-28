import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { z } from 'zod';
import type {
  BaseIngestBatchReceipt,
  BaseIngestMode,
  BaseIngestRuleStatus,
} from '../../../shared/definitions/ingest';
import {
  ingestBatchReceiptSchema,
  ingestModeSchema,
  ingestRuleStatusSchema,
} from '../../../shared/features/ingest/messages';

const storedRuleRowSchema = z.object({
  table_id: z.string(),
  rule_id: z.string(),
  name: z.string(),
  source_id: z.string(),
  source_label: z.string().nullable(),
  mode: ingestModeSchema,
  status: ingestRuleStatusSchema,
  revision: z.int().positive(),
  match_field_id: z.string().nullable(),
  writable_field_ids_json: z.string(),
  created_at: z.int(),
  updated_at: z.int(),
});

const storedLockRowSchema = z.object({
  table_id: z.string(),
  field_id: z.string(),
  source_id: z.string(),
  locked: z.int(),
  updated_at: z.int(),
});

const storedBatchRowSchema = z.object({
  table_id: z.string(),
  source_id: z.string(),
  rule_id: z.string(),
  batch_id: z.string(),
  digest: z.string(),
  receipt_json: z.string(),
  committed_at: z.int(),
});

const stringListSchema = z.array(z.string().min(1));

export interface StoredIngestRule {
  readonly tableId: string;
  readonly ruleId: string;
  readonly name: string;
  readonly sourceId: string;
  readonly sourceLabel: string | null;
  readonly mode: BaseIngestMode;
  readonly status: BaseIngestRuleStatus;
  readonly revision: number;
  readonly matchFieldId: string | null;
  readonly writableFieldIds: readonly string[];
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface StoredIngestColumnLock {
  readonly tableId: string;
  readonly fieldId: string;
  readonly sourceId: string;
  readonly locked: boolean;
  readonly updatedAt: number;
}

export interface StoredIngestBatch {
  readonly tableId: string;
  readonly sourceId: string;
  readonly ruleId: string;
  readonly batchId: string;
  readonly digest: string;
  readonly receipt: BaseIngestBatchReceipt;
  readonly committedAt: number;
}

export function protectedFieldsBySource(
  rules: readonly StoredIngestRule[]
): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const rule of rules) {
    if (rule.status !== 'enabled' && rule.status !== 'paused') continue;
    const set = map.get(rule.sourceId) ?? new Set<string>();
    for (const fieldId of rule.writableFieldIds) set.add(fieldId);
    map.set(rule.sourceId, set);
  }
  return map;
}

function toStoredRule(raw: unknown): StoredIngestRule {
  const row = storedRuleRowSchema.parse(raw);
  return {
    tableId: row.table_id,
    ruleId: row.rule_id,
    name: row.name,
    sourceId: row.source_id,
    sourceLabel: row.source_label,
    mode: row.mode,
    status: row.status,
    revision: row.revision,
    matchFieldId: row.match_field_id,
    writableFieldIds: stringListSchema.parse(JSON.parse(row.writable_field_ids_json)),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toStoredLock(raw: unknown): StoredIngestColumnLock {
  const row = storedLockRowSchema.parse(raw);
  return {
    tableId: row.table_id,
    fieldId: row.field_id,
    sourceId: row.source_id,
    locked: row.locked !== 0,
    updatedAt: row.updated_at,
  };
}

function toStoredBatch(raw: unknown): StoredIngestBatch {
  const row = storedBatchRowSchema.parse(raw);
  return {
    tableId: row.table_id,
    sourceId: row.source_id,
    ruleId: row.rule_id,
    batchId: row.batch_id,
    digest: row.digest,
    receipt: ingestBatchReceiptSchema.parse(JSON.parse(row.receipt_json)),
    committedAt: row.committed_at,
  };
}

export function readIngestRules(
  db: PluginSqliteDatabasePort,
  tableId: string,
  options?: { sourceId?: string; includeUnbound?: boolean }
): StoredIngestRule[] {
  const includeUnbound = options?.includeUnbound === true;
  if (options?.sourceId) {
    const sql = includeUnbound
      ? 'SELECT table_id, rule_id, name, source_id, source_label, mode, status, revision, match_field_id, writable_field_ids_json, created_at, updated_at FROM base_ingest_rules WHERE table_id = ? AND source_id = ? ORDER BY created_at ASC, rule_id ASC'
      : "SELECT table_id, rule_id, name, source_id, source_label, mode, status, revision, match_field_id, writable_field_ids_json, created_at, updated_at FROM base_ingest_rules WHERE table_id = ? AND source_id = ? AND status != 'unbound' ORDER BY created_at ASC, rule_id ASC";
    return db.prepare(sql).all(tableId, options.sourceId).map(toStoredRule);
  }
  const sql = includeUnbound
    ? 'SELECT table_id, rule_id, name, source_id, source_label, mode, status, revision, match_field_id, writable_field_ids_json, created_at, updated_at FROM base_ingest_rules WHERE table_id = ? ORDER BY created_at ASC, rule_id ASC'
    : "SELECT table_id, rule_id, name, source_id, source_label, mode, status, revision, match_field_id, writable_field_ids_json, created_at, updated_at FROM base_ingest_rules WHERE table_id = ? AND status != 'unbound' ORDER BY created_at ASC, rule_id ASC";
  return db.prepare(sql).all(tableId).map(toStoredRule);
}

export function readIngestRuleById(
  db: PluginSqliteDatabasePort,
  tableId: string,
  ruleId: string
): StoredIngestRule | null {
  const row = db
    .prepare(
      'SELECT table_id, rule_id, name, source_id, source_label, mode, status, revision, match_field_id, writable_field_ids_json, created_at, updated_at FROM base_ingest_rules WHERE table_id = ? AND rule_id = ?'
    )
    .get(tableId, ruleId);
  return row ? toStoredRule(row) : null;
}

export function readActiveIngestRuleByName(
  db: PluginSqliteDatabasePort,
  tableId: string,
  name: string
): StoredIngestRule | null {
  const row = db
    .prepare(
      "SELECT table_id, rule_id, name, source_id, source_label, mode, status, revision, match_field_id, writable_field_ids_json, created_at, updated_at FROM base_ingest_rules WHERE table_id = ? AND name = ? AND status != 'unbound'"
    )
    .get(tableId, name);
  return row ? toStoredRule(row) : null;
}

export function readUnboundIngestRulesByName(
  db: PluginSqliteDatabasePort,
  tableId: string,
  name: string
): StoredIngestRule[] {
  return db
    .prepare(
      "SELECT table_id, rule_id, name, source_id, source_label, mode, status, revision, match_field_id, writable_field_ids_json, created_at, updated_at FROM base_ingest_rules WHERE table_id = ? AND name = ? AND status = 'unbound' ORDER BY updated_at DESC, rule_id ASC"
    )
    .all(tableId, name)
    .map(toStoredRule);
}

export function upsertIngestRule(db: PluginSqliteDatabasePort, rule: StoredIngestRule): void {
  db.prepare(
    `INSERT INTO base_ingest_rules (
      table_id, rule_id, name, source_id, source_label, mode, status, revision,
      match_field_id, writable_field_ids_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (table_id, rule_id) DO UPDATE SET
      name = excluded.name,
      source_label = excluded.source_label,
      mode = excluded.mode,
      status = excluded.status,
      revision = excluded.revision,
      match_field_id = excluded.match_field_id,
      writable_field_ids_json = excluded.writable_field_ids_json,
      updated_at = excluded.updated_at`
  ).run(
    rule.tableId,
    rule.ruleId,
    rule.name,
    rule.sourceId,
    rule.sourceLabel,
    rule.mode,
    rule.status,
    rule.revision,
    rule.matchFieldId,
    JSON.stringify(rule.writableFieldIds),
    rule.createdAt,
    rule.updatedAt
  );
}

export function updateIngestRuleStatus(
  db: PluginSqliteDatabasePort,
  tableId: string,
  ruleId: string,
  status: BaseIngestRuleStatus,
  updatedAt: number
): void {
  db.prepare(
    'UPDATE base_ingest_rules SET status = ?, updated_at = ? WHERE table_id = ? AND rule_id = ?'
  ).run(status, updatedAt, tableId, ruleId);
}

export function readIngestColumnLocks(
  db: PluginSqliteDatabasePort,
  tableId: string
): StoredIngestColumnLock[] {
  return db
    .prepare(
      'SELECT table_id, field_id, source_id, locked, updated_at FROM base_ingest_column_locks WHERE table_id = ?'
    )
    .all(tableId)
    .map(toStoredLock);
}

export function readIngestColumnLock(
  db: PluginSqliteDatabasePort,
  tableId: string,
  fieldId: string
): StoredIngestColumnLock | null {
  const row = db
    .prepare(
      'SELECT table_id, field_id, source_id, locked, updated_at FROM base_ingest_column_locks WHERE table_id = ? AND field_id = ?'
    )
    .get(tableId, fieldId);
  return row ? toStoredLock(row) : null;
}

export function upsertIngestColumnLock(
  db: PluginSqliteDatabasePort,
  lock: StoredIngestColumnLock
): void {
  db.prepare(
    `INSERT INTO base_ingest_column_locks (table_id, field_id, source_id, locked, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (table_id, field_id) DO UPDATE SET
      source_id = excluded.source_id,
      locked = excluded.locked,
      updated_at = excluded.updated_at`
  ).run(lock.tableId, lock.fieldId, lock.sourceId, lock.locked ? 1 : 0, lock.updatedAt);
}

export function updateIngestColumnLocked(
  db: PluginSqliteDatabasePort,
  tableId: string,
  fieldId: string,
  locked: boolean,
  updatedAt: number
): void {
  db.prepare(
    'UPDATE base_ingest_column_locks SET locked = ?, updated_at = ? WHERE table_id = ? AND field_id = ?'
  ).run(locked ? 1 : 0, updatedAt, tableId, fieldId);
}

export function deleteIngestColumnLock(
  db: PluginSqliteDatabasePort,
  tableId: string,
  fieldId: string
): void {
  db.prepare('DELETE FROM base_ingest_column_locks WHERE table_id = ? AND field_id = ?').run(
    tableId,
    fieldId
  );
}

export function deleteIngestColumnLocksBySource(
  db: PluginSqliteDatabasePort,
  tableId: string,
  sourceId: string
): string[] {
  const existing = db
    .prepare(
      'SELECT table_id, field_id, source_id, locked, updated_at FROM base_ingest_column_locks WHERE table_id = ? AND source_id = ?'
    )
    .all(tableId, sourceId)
    .map(toStoredLock);
  db.prepare('DELETE FROM base_ingest_column_locks WHERE table_id = ? AND source_id = ?').run(
    tableId,
    sourceId
  );
  return existing.map(lock => lock.fieldId);
}

export function readIngestBatch(
  db: PluginSqliteDatabasePort,
  tableId: string,
  sourceId: string,
  ruleId: string,
  batchId: string
): StoredIngestBatch | null {
  const row = db
    .prepare(
      'SELECT table_id, source_id, rule_id, batch_id, digest, receipt_json, committed_at FROM base_ingest_batches WHERE table_id = ? AND source_id = ? AND rule_id = ? AND batch_id = ?'
    )
    .get(tableId, sourceId, ruleId, batchId);
  return row ? toStoredBatch(row) : null;
}

export function insertIngestBatch(
  db: PluginSqliteDatabasePort,
  entry: Omit<StoredIngestBatch, 'receipt'> & { receipt: BaseIngestBatchReceipt }
): void {
  db.prepare(
    `INSERT INTO base_ingest_batches (
      table_id, source_id, rule_id, batch_id, digest, receipt_json, committed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entry.tableId,
    entry.sourceId,
    entry.ruleId,
    entry.batchId,
    entry.digest,
    JSON.stringify(entry.receipt),
    entry.committedAt
  );
}

export function listIngestBatches(
  db: PluginSqliteDatabasePort,
  tableId: string,
  options?: { sourceId?: string; ruleId?: string; limit?: number }
): StoredIngestBatch[] {
  const limit = options?.limit ?? 20;
  if (options?.sourceId && options?.ruleId) {
    return db
      .prepare(
        'SELECT table_id, source_id, rule_id, batch_id, digest, receipt_json, committed_at FROM base_ingest_batches WHERE table_id = ? AND source_id = ? AND rule_id = ? ORDER BY committed_at DESC, batch_id DESC LIMIT ?'
      )
      .all(tableId, options.sourceId, options.ruleId, limit)
      .map(toStoredBatch);
  }
  if (options?.sourceId) {
    return db
      .prepare(
        'SELECT table_id, source_id, rule_id, batch_id, digest, receipt_json, committed_at FROM base_ingest_batches WHERE table_id = ? AND source_id = ? ORDER BY committed_at DESC, batch_id DESC LIMIT ?'
      )
      .all(tableId, options.sourceId, limit)
      .map(toStoredBatch);
  }
  if (options?.ruleId) {
    return db
      .prepare(
        'SELECT table_id, source_id, rule_id, batch_id, digest, receipt_json, committed_at FROM base_ingest_batches WHERE table_id = ? AND rule_id = ? ORDER BY committed_at DESC, batch_id DESC LIMIT ?'
      )
      .all(tableId, options.ruleId, limit)
      .map(toStoredBatch);
  }
  return db
    .prepare(
      'SELECT table_id, source_id, rule_id, batch_id, digest, receipt_json, committed_at FROM base_ingest_batches WHERE table_id = ? ORDER BY committed_at DESC, batch_id DESC LIMIT ?'
    )
    .all(tableId, limit)
    .map(toStoredBatch);
}

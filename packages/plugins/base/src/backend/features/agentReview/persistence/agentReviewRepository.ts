import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { z } from 'zod';
import {
  baseAgentGroupHeaderSchema,
  baseAgentRecordSchema,
  REVIEW_PAGE_SIZE,
  type BaseAgentGroupHeader,
  type BaseAgentRecord,
} from '../../../../shared/features/agentReview/messages';

const jsonRow = z.object({ record_json: z.string() });
function parseHeader(value: unknown) {
  return baseAgentGroupHeaderSchema.parse(JSON.parse(jsonRow.parse(value).record_json));
}
function parseRecord(value: unknown) {
  return baseAgentRecordSchema.parse(JSON.parse(jsonRow.parse(value).record_json));
}
export function agentReviewRepository(db: PluginSqliteDatabasePort, table: string) {
  function readRecords(id: string, rowIds?: readonly string[]) {
    const filter = rowIds ? ' AND row_id IN (SELECT value FROM json_each(?))' : '';
    return db.prepare(`SELECT record_json FROM base_agent_review_records
      WHERE node_id=? AND group_id=?${filter} ORDER BY row_id`)
      .all(table, id, ...(rowIds ? [JSON.stringify(rowIds)] : [])).map(parseRecord);
  }
  function header(id: string) {
    const row = db.prepare('SELECT record_json FROM base_agent_review_groups WHERE node_id=? AND group_id=?')
      .get(table, id);
    return row ? parseHeader(row) : null;
  }
  return {
    summaries() {
      // 只读计数和身份；组摘要不读取任何行 JSON。
      const summary = z.object({
        record_json: z.string(), added: z.number(), updated: z.number(), deleted: z.number(), cells: z.number(),
      });
      return db.prepare(`SELECT record_json,added,updated,deleted,cells FROM base_agent_review_groups
        WHERE node_id=? ORDER BY json_extract(record_json,'$.lastWriteAt') DESC, rowid DESC`)
        .all(table).map(value => {
          const { added, updated, deleted, cells, record_json } = summary.parse(value);
          return { ...parseHeader({ record_json }), counts: { added, updated, deleted, cells } };
        });
    },
    page(id: string, offset: number) {
      return db.prepare(`SELECT record_json FROM base_agent_review_records WHERE node_id=? AND group_id=?
        ORDER BY row_id LIMIT ? OFFSET ?`).all(table, id, REVIEW_PAGE_SIZE, offset).map(parseRecord);
    },
    find(id: string, rowIds: readonly string[]) {
      const group = header(id);
      return group ? { ...group, records: readRecords(id, rowIds) } : null;
    },
    header,
    readRecords,
    findSource(key: string) {
      const row = db.prepare('SELECT record_json FROM base_agent_review_groups WHERE node_id = ? AND source_key = ?')
        .get(table, key);
      return row ? parseHeader(row) : null;
    },
    start(key: string, group: BaseAgentGroupHeader) {
      db.prepare('INSERT INTO base_agent_review_groups(node_id, group_id, source_key, record_json) VALUES (?, ?, ?, ?)')
        .run(table, group.id, key, JSON.stringify(group));
    },
    saveHeader(group: BaseAgentGroupHeader) {
      db.prepare('UPDATE base_agent_review_groups SET record_json = ? WHERE node_id = ? AND group_id = ?')
        .run(JSON.stringify(group), table, group.id);
    },
    saveRecords(id: string, records: readonly BaseAgentRecord[], changedIds: readonly string[]) {
      const retained = new Set(records.map(row => row.rowId));
      const remove = db.prepare('DELETE FROM base_agent_review_records WHERE node_id=? AND group_id=? AND row_id=?');
      for (const rowId of changedIds) if (!retained.has(rowId)) remove.run(table, id, rowId);
      const upsert = db.prepare(`INSERT INTO base_agent_review_records VALUES (?,?,?,?)
        ON CONFLICT(node_id,group_id,row_id) DO UPDATE SET record_json=excluded.record_json`);
      for (const row of records) upsert.run(table, id, row.rowId, JSON.stringify(row));
    },
    empty(id: string) {
      return !db.prepare('SELECT 1 FROM base_agent_review_records WHERE node_id=? AND group_id=? LIMIT 1').get(table, id);
    },
    remove(id: string) {
      db.prepare('DELETE FROM base_agent_review_groups WHERE node_id = ? AND group_id = ?').run(table, id);
    },
  };
}

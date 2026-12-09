import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { z } from 'zod';
import {
  baseAgentGroupSchema,
  type BaseAgentGroup,
} from '../../../../shared/features/agentReview/messages';

const groupRow = z.object({ record_json: z.string() });
function parseGroup(raw: unknown): BaseAgentGroup {
  return baseAgentGroupSchema.parse(JSON.parse(groupRow.parse(raw).record_json));
}
export function agentReviewRepository(db: PluginSqliteDatabasePort, table: string) {
  return {
    list(): BaseAgentGroup[] {
      return db
        .prepare(
          'SELECT record_json FROM base_agent_review_groups WHERE node_id = ? ORDER BY rowid DESC'
        )
        .all(table)
        .map(parseGroup)
        .sort((left, right) => right.lastWriteAt - left.lastWriteAt);
    },
    find(id: string) {
      const row = db
        .prepare(
          'SELECT record_json FROM base_agent_review_groups WHERE node_id = ? AND group_id = ?'
        )
        .get(table, id);
      return row ? parseGroup(row) : null;
    },
    findSource(key: string) {
      const row = db
        .prepare(
          'SELECT record_json FROM base_agent_review_groups WHERE node_id = ? AND source_key = ?'
        )
        .get(table, key);
      return row ? parseGroup(row) : null;
    },
    start(key: string, group: BaseAgentGroup) {
      db.prepare(
        'INSERT INTO base_agent_review_groups(node_id, group_id, source_key, record_json) VALUES (?, ?, ?, ?)'
      ).run(table, group.id, key, JSON.stringify(group));
    },
    save(group: BaseAgentGroup) {
      db.prepare(
        'UPDATE base_agent_review_groups SET record_json = ? WHERE node_id = ? AND group_id = ?'
      ).run(JSON.stringify(group), table, group.id);
    },
    remove(id: string) {
      db.prepare('DELETE FROM base_agent_review_groups WHERE node_id = ? AND group_id = ?').run(
        table,
        id
      );
    },
  };
}

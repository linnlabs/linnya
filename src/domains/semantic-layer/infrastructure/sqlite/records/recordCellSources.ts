import type Database from 'better-sqlite3';
import type { SemanticValue } from '@app/schemas/semantic-field-values';
import type { SemanticRecordCellSource } from '@linnya/plugin-host-contract/backend/semanticRecords';
import { currentActionActor } from '../../../../action-ledger';
import { recordCaller } from '../../../features/records/functions/recordRequestIdentity';

// 来源表关联变更通知触发器。批写数千格时，只在连接上编译一次，不缓存值或调用者身份。
const sourceWrites = new WeakMap<Database.Database, Database.Statement<[string, string, string]>>();

export function storeCellSource(
  db: Database.Database,
  id: string,
  field: string,
  source: SemanticRecordCellSource,
  writtenAt = Date.now()
) {
  let write = sourceWrites.get(db);
  if (!write) {
    write = db.prepare<[string, string, string]>(
      `INSERT INTO semantic_record_cell_sources(record_id,field_id,source_json) VALUES(?,?,?)
      ON CONFLICT(record_id,field_id) DO UPDATE SET source_json=excluded.source_json WHERE source_json<>excluded.source_json`
    );
    sourceWrites.set(db, write);
  }
  write.run(id, field, JSON.stringify({ ...source, writtenAt }));
}
export function attributeChangedCells(
  db: Database.Database,
  id: string,
  before: Readonly<Record<string, SemanticValue>>,
  after: Readonly<Record<string, SemanticValue>>,
  writtenAt: number,
  systemFields?: ReadonlyMap<string, unknown>
) {
  const source = recordCaller(currentActionActor()).source;
  for (const field of new Set([...Object.keys(before), ...Object.keys(after)])) {
    // 系统列的值跟着别的格变，不是谁填的，不记来源。
    if (!systemFields?.has(field) && JSON.stringify(before[field]) !== JSON.stringify(after[field]))
      storeCellSource(db, id, field, source, writtenAt);
  }
}

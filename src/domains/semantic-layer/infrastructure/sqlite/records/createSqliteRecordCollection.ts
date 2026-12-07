import type Database from 'better-sqlite3';
import type { RecordContainerAccess } from '../../../features/records/definitions/recordStorage';
import { createRecordWindows } from './recordWindows';
import { createRecordPositions } from './recordPositions';

export function createSqliteRecordCollection(db: Database.Database, projectId: string, access: RecordContainerAccess) {
  return { ...createRecordWindows(db, projectId, access), ...createRecordPositions(db, projectId, access) };
}

import type Database from 'better-sqlite3';
import type { RecordContainerAccess } from '../../../features/records/definitions/recordStorage';
import { createRecordWindows } from './recordWindows';
import { readContainerWriteTimes } from './containerWriteTimes';
import { canReadContainer, createRecordPositions } from './recordPositions';

export function createSqliteRecordCollection(db: Database.Database, projectId: string, access: RecordContainerAccess) {
  const active = (id: string) => canReadContainer(access, projectId, id);
  return {
    ...createRecordWindows(db, projectId, access), ...createRecordPositions(db, projectId, access),
    readLastWrittenAt: db.transaction((ids: readonly string[], by: 'container'|'owned_tag' = 'container') =>
      readContainerWriteTimes(db,ids,by,active)).deferred,
  };
}

import type Database from 'better-sqlite3';
import type { ISchemaProvider } from 'src/shared/database/schema-provider';

export function getProjectTrashSchemaProviders(): ISchemaProvider[] {
  return [
    {
      name: 'project_trash_jobs',
      getSchema: () => [
        `CREATE TABLE IF NOT EXISTS project_trash_jobs (
      project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,version TEXT NOT NULL,
      history_after TEXT NOT NULL DEFAULT '',item_kind TEXT,item_id TEXT,documents INTEGER NOT NULL,records INTEGER NOT NULL) WITHOUT ROWID`,
      ],
    },
  ];
}
export interface PurgeJob {
  version: string;
  item_kind: 'document' | 'record' | null;
  item_id: string | null;
  documents: number;
  records: number;
}
export function readPurgeJob(db: Database.Database, project: string) {
  return db
    .prepare<
      [string],
      PurgeJob & { history_after: string }
    >('SELECT * FROM project_trash_jobs WHERE project_id=?')
    .get(project);
}
export function startPurgeJob(db: Database.Database, project: string, job: PurgeJob) {
  db.prepare(
    `INSERT INTO project_trash_jobs(project_id,version,item_kind,item_id,documents,records)
    VALUES (@project,@version,@item_kind,@item_id,@documents,@records)`
  ).run({ project, ...job });
}
export function finishPurgeJob(db: Database.Database, project: string, version: string) {
  db.prepare('DELETE FROM project_trash_jobs WHERE project_id=? AND version=?').run(
    project,
    version
  );
}

export function advancePurgeHistory(db: Database.Database, project: string, after: string) {
  db.prepare('UPDATE project_trash_jobs SET history_after=? WHERE project_id=?').run(
    after,
    project
  );
}

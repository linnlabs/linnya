import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { expect } from 'vitest';

/** 在目标业务写语句执行前，让另一连接提交到同一 WAL 的无关表，复现插件后台写入。 */
export async function withContendingWorkspaceWriter(
  run: (db: Database.Database, arm: (statement: RegExp) => void) => void | Promise<void>,
): Promise<void> {
  const directory = mkdtempSync(join(tmpdir(), 'workspace-writer-'));
  const file = join(directory, 'workspace.sqlite');
  let target: RegExp | undefined;
  let competingResult: unknown;
  const main = new Database(file, {
    verbose(sql) {
      if (typeof sql !== 'string' || !target?.test(sql)) return;
      target = undefined;
      try {
        append.run();
        competingResult = 'committed';
      } catch (error) {
        competingResult = error;
      }
    },
  });
  main.pragma('journal_mode = WAL');
  main.exec('CREATE TABLE worker_updates (sequence INTEGER PRIMARY KEY)');
  const worker = new Database(file, { timeout: 0 });
  const append = worker.prepare('INSERT INTO worker_updates DEFAULT VALUES');
  try {
    await run(main, statement => { target = statement; });
    expect(competingResult).toMatchObject({ code: 'SQLITE_BUSY' });
    expect(append.run().changes).toBe(1);
  } finally {
    worker.close();
    main.close();
    rmSync(directory, { recursive: true, force: true });
  }
}

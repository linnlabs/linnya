import type Database from 'better-sqlite3';
import { previewInRolledBackTransaction } from '../../src/shared/database/previewInRolledBackTransaction';

/** 在同一库、同一组行上回滚两次试写；只切换时刻触发器，保留原有数据水位的成本。 */
export function compareRecordWriteTimes(db: Database.Database) {
  for (const enabled of [false, true]) {
    previewInRolledBackTransaction(db, () => {
      if (!enabled)
        for (const { name } of db
          .prepare<
            [],
            { name: string }
          >("SELECT name FROM sqlite_schema WHERE type='trigger' AND name GLOB 'semantic_stamp_*'")
          .all())
          db.exec(`DROP TRIGGER ${name}`);
      const update = db.prepare(
        "UPDATE semantic_object_values SET updated_at=updated_at+1 WHERE object_kind='record' AND object_id=?"
      );
      const start = performance.now();
      const writes = 1000;
      for (let i = 0; i < writes; i++) update.run(`r${String(i * 99).padStart(6, '0')}`);
      console.log({
        clock: enabled,
        writes,
        microsecondsPerWrite: ((performance.now() - start) * 1000) / writes,
      });
    });
  }
}

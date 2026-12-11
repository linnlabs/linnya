import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { SemanticLayerError } from '../../definitions/semanticLayer';

import { createWorkspaceWriteTransaction } from '../../../../infra/sqlite/workspaceWriteTransaction';
import { prepareRetypeVersionWriter } from './semanticObjectStorage';
import { RETYPE_WRITE_PAGE, retypePageRanges } from './retypeStage';

/** 未发布版本可被普通保存替换；只在发布记录、字段定义和当前对象同时提交后才可按版本读取。 */
type PublishRetype = <R>(edited: boolean, write: () => R) => R;
function withRetypeSnapshots<T>(
  db: Database.Database,
  field: string,
  now: () => number,
  undo: boolean,
  commit: (publish: PublishRetype, token: string) => T
): T {
  const token = randomUUID();
  const at = now();
  const path = '$.' + JSON.stringify(field);
  const owns = db.prepare(
    "SELECT 1 FROM semantic_retype_publications WHERE token=? AND state='preparing'"
  );
  const check = () => {
    if (!owns.get(token))
      throw new SemanticLayerError('revision_conflict', '另一项改型已开始，请重新预览');
  };
  const versions = prepareRetypeVersionWriter(db);
  const saveCells =
    db.prepare(`INSERT INTO semantic_retype_cells(token,kind,id,before_json,after_json,document_id,conversation_id,record_id)
    SELECT @token,p.kind,p.id,p.before,p.after,v.document_id,v.conversation_id,v.record_id FROM retype_stage.cells p CROSS JOIN semantic_object_values v
      ON (v.object_kind,v.object_id)=(p.kind,p.id)
    WHERE p.seq BETWEEN @first AND @last AND ${undo ? 'p.adjusted' : 'p.apply_cell'}`);
  const discardCells = db.prepare(`DELETE FROM semantic_retype_cells WHERE (token,kind,id) IN
    (SELECT token,kind,id FROM semantic_retype_cells WHERE token=? LIMIT ?)`);
  const abandoned = db.prepare<[], { token: string }>(
    "SELECT token FROM semantic_retype_publications WHERE state='abandoned'"
  );
  const discard =
    db.prepare(`DELETE FROM semantic_object_versions WHERE (object_kind,object_id,revision) IN (
    SELECT object_kind,object_id,revision FROM semantic_object_versions WHERE retype_token=? LIMIT ?)`);
  function clean() {
    for (const item of abandoned.all()) {
      while (discard.run(item.token, RETYPE_WRITE_PAGE).changes === RETYPE_WRITE_PAGE) {
        /* 每页释放工作区写锁。 */
      }
      while (discardCells.run(item.token, RETYPE_WRITE_PAGE).changes === RETYPE_WRITE_PAGE) {
        /* 撤回差量也分批清理。 */
      }
      db.prepare(
        "DELETE FROM semantic_retype_publications WHERE token=? AND state='abandoned'"
      ).run(item.token);
    }
  }
  createWorkspaceWriteTransaction(db, () => {
    db.exec("UPDATE semantic_retype_publications SET state='abandoned' WHERE state='preparing'");
    db.prepare("INSERT INTO semantic_retype_publications VALUES(?,'preparing')").run(token);
  })();
  try {
    clean();
    const writePage = createWorkspaceWriteTransaction(db, (range: { first: number; last: number }) => {
      check();
      versions.page.run({ ...range, path, at, token });
      saveCells.run({ ...range, token });
    });
    for (const range of retypePageRanges(db)) writePage(range);
    return commit((edited, write) => {
      check();
      // 同一对象其他字段可能在准备期间保存。按最新修订重建该对象的历史快照。
      if (edited) versions.edited.run({ path, at: now(), token });
      db.prepare("UPDATE semantic_retype_publications SET state='publishing' WHERE token=?").run(
        token
      );
      const result = write();
      db.prepare("UPDATE semantic_retype_publications SET state='published' WHERE token=?").run(
        token
      );
      return result;
    }, token);
  } finally {
    if (
      db
        .prepare(
          "UPDATE semantic_retype_publications SET state='abandoned' WHERE token=? AND state='preparing'"
        )
        .run(token).changes
    )
      clean();
  }
}

/** 准备时只读工作区，发布时一次校验定义与目标列并提交。调用方可以在同一事务更新布局或筛选。 */
export function withRetypePlan<Change, Result>(
  db: Database.Database,
  now: () => number,
  undo: boolean,
  prepare: () => {
    field: string;
    stage: { validate(): boolean };
    write(edited: boolean, token: string): Change;
  },
  finish: (commit: () => Change) => Result
): Result {
  const clock = db.prepare<[], { revision: number }>(
    'SELECT revision FROM semantic_record_definition_clock WHERE id=1'
  );
  try {
    const { plan, revision } = db
      .transaction(() => ({
        plan: prepare(),
        revision: clock.get()?.revision,
      }))
      .deferred();
    return withRetypeSnapshots(db, plan.field, now, undo, (publish, token) =>
      finish(
        createWorkspaceWriteTransaction(db, () => {
          if (clock.get()?.revision !== revision)
            throw new SemanticLayerError('revision_conflict', '字段定义已变化，请重新预览');
          const edited = plan.stage.validate();
          return publish(edited, () => plan.write(edited, token));
        })
      )
    );
  } finally {
    if (db.inTransaction) db.exec('DROP TABLE IF EXISTS retype_stage.cells');
    else if (db.prepare("SELECT 1 FROM pragma_database_list WHERE name='retype_stage'").get())
      db.exec('DETACH DATABASE retype_stage');
  }
}

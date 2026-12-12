import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { resolve, sep } from 'node:path';
import Database from 'better-sqlite3';
import {
  connectCdp,
  evaluate,
  findPage,
  waitFor,
} from '../development/features/desktop-probe/infrastructure/cdpClient.mjs';

const [probeFile, fixtureFile, outputPrefix] = process.argv.slice(2);
const probe = JSON.parse(readFileSync(probeFile, 'utf8'));
const {
  table,
  project,
  column,
  layout: seedLayout,
} = JSON.parse(readFileSync(fixtureFile, 'utf8'));
assert(resolve(probe.workspaceDb).startsWith(resolve(tmpdir(), 'linnya-dev-probe') + sep));
const db = new Database(probe.workspaceDb, { readonly: true, fileMustExist: true });
const page = await findPage(probe.cdpPort, probe.viteUrl);
const cdp = await connectCdp(page.webSocketDebuggerUrl);
const ev = expr => evaluate(cdp, expr, 45_000);
const sel = css => 'document.querySelector(' + JSON.stringify(css) + ')';
const click = async css => {
  await waitFor(() => ev('!!' + sel(css)), css);
  await ev(sel(css) + '.click()');
};
const read =
  'window.electronAPI.projectSavedFilters(' +
  JSON.stringify({ action: 'list', project_id: project }) +
  ')';
const rawLayout = () =>
  JSON.parse(
    db.prepare('SELECT content_json FROM base_documents WHERE node_id=?').pluck().get(table)
  );
const layout = rawLayout();
assert.deepEqual({ ...layout, revision: seedLayout.revision }, seedLayout);
const priorUndone = db
  .prepare(
    "SELECT count(*) FROM semantic_schema_changes WHERE kind='change_property_type' AND actor_kind='user' AND undone_at IS NOT NULL"
  )
  .pluck();
const initialUndone = priorUndone.get();
const writer = 'benchmark-unrelated-note';
let writerRevision = db
  .prepare(
    "SELECT revision FROM semantic_object_values WHERE object_kind='document' AND object_id=?"
  )
  .pluck()
  .get(writer);
assert(Number.isInteger(writerRevision));
const evidence = [];
async function measure(stage, action, done) {
  let finished = false;
  const times = [];
  let during = 0;
  const start = performance.now();
  const visible = db.prepare(
    "SELECT json_extract(b.content_json,'$.revision') AS revision, typeof(v.property_values ->> ?) AS value_type FROM base_documents b JOIN semantic_object_values v ON v.object_kind='record' AND v.object_id='r1' WHERE b.node_id=?"
  );
  function checkVisiblePair() {
    const sample = visible.get('$.' + JSON.stringify(column), table);
    assert(
      sample.revision === layout.revision + 1
        ? ['integer', 'real'].includes(sample.value_type)
        : sample.value_type === 'text',
      JSON.stringify(sample)
    );
  }
  const observed = (async () => {
    try {
      await action();
      await waitFor(done, stage, 45_000);
    } finally {
      finished = true;
    }
    return performance.now() - start;
  })();
  const sampling = (async () => {
    await delay(35);
    while (!finished) {
      const at = performance.now();
      assert.deepEqual(await ev(read), { filters: [], saved_id: null });
      times.push(performance.now() - at);
      checkVisiblePair();
      if (!finished) during++;
      await delay(25);
    }
  })();
  const writes = [];
  const saving = (async () => {
    await delay(90);
    while (!finished) {
      const at = performance.now();
      const request = {
        project_id: project,
        document_id: writer,
        field_id: layout.columns[0].columnId,
        value: '备注' + writerRevision,
        expected_revision: writerRevision,
      };
      const result = await ev(
        'window.electronAPI.setProjectField(' + JSON.stringify(request) + ')'
      );
      assert.deepEqual(result, { ok: true, revision: writerRevision + 1 });
      writerRevision = result.revision;
      writes.push(performance.now() - at);
      await delay(120);
    }
  })();
  const [elapsed] = await Promise.all([observed, sampling, saving]);
  assert(times.length && writes.length, '每个阶段都应采集到同一后台的查询与保存');
  if (process.argv.includes('--verify-rollback')) assert(during > 1, '操作结束前应连续返回查询');
  times.sort((a, b) => a - b);
  writes.sort((a, b) => a - b);
  const metrics = {
    stage,
    elapsedMs: Math.round(elapsed),
    readRequests: times.length,
    beforeObservedCompletion: during,
    saves: writes.length,
    p95SaveMs: Math.ceil(writes[Math.ceil(writes.length * 0.95) - 1]),
    maxSaveMs: Math.ceil(writes.at(-1)),
    p95ReadMs: Math.ceil(times[Math.ceil(times.length * 0.95) - 1]),
    maxReadMs: Math.ceil(times.at(-1)),
  };
  evidence.push(metrics);
  console.log(JSON.stringify(metrics));
  if (stage === 'confirm' || stage === 'undo') {
    const cells = JSON.stringify('.base-grid__cell[data-column-id="' + column + '"]');
    const labels =
      'Array.from(document.querySelectorAll(' + cells + '), e => e.innerText).join(" ")';
    await waitFor(
      () =>
        ev(
          '(' +
            labels +
            ').includes("1200") && (' +
            labels +
            ').includes("面议") === ' +
            (stage === 'undo')
        ),
      '首屏报价刷新'
    );
  }
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(outputPrefix + '-' + stage + '.png', Buffer.from(shot.data, 'base64'));
}
function checkValues(numeric) {
  const row = db
    .prepare(
      "SELECT count(*) AS n,sum((v.property_values ->> ?) IS NOT (CASE WHEN substr(r.id,-1)='0' THEN ? ELSE ? END)) AS differences FROM semantic_object_values v JOIN semantic_records r ON r.id=v.record_id WHERE r.container_id=?"
    )
    .get('$.' + JSON.stringify(column), numeric ? null : '面议', numeric ? 1200 : '1200', table);
  assert.deepEqual(row, { n: 1_000_000, differences: 0 });
}
try {
  assert.deepEqual(await ev(read), { filters: [], saved_id: null });
  const header = sel('.base-grid__header-cell[data-column-id="' + column + '"]');
  await waitFor(() => ev('!!' + header), '报价列');
  if (!(await ev('!!' + sel('[data-edit-col-type]')))) {
    await ev(header + ".dispatchEvent(new MouseEvent('contextmenu',{bubbles:true}))");
    const edit =
      "[...document.querySelectorAll('[data-column-menu-panel] button')].find(e=>e.innerText==='编辑列')";
    await waitFor(() => ev('!!' + edit), '编辑列');
    await ev(edit + '.click()');
  }
  const number =
    "[...document.querySelectorAll('[role=option]')].find(e=>e.textContent.trim()==='数字')";
  if (!(await ev('!!' + number))) await click('[data-edit-col-type] button');
  await waitFor(() => ev('!!' + number), '数字选项');
  await measure(
    'preview',
    () => ev(number + '.click()'),
    () => ev('!!' + sel('[data-type-preview][data-affected="1000000"][data-cleared="100000"]'))
  );
  checkValues(false);
  await measure(
    'confirm',
    () => click('[data-edit-col-save]'),
    () => rawLayout().revision === layout.revision + 1
  );
  assert(!rawLayout().columns.find(c => c.columnId === column).generation);
  checkValues(true);
  if (process.argv.includes('--verify-rollback')) {
    // 文档细账在列值、布局和文本快照之后写入。在最后一步拒绝写入，必须把前面的修改全部撤销。
    const testDb = new Database(probe.workspaceDb, { fileMustExist: true });
    try {
      const changeId = db
        .prepare('SELECT change_id FROM base_column_changes WHERE node_id=?')
        .pluck()
        .get(table);
      const beforeLayout = rawLayout();
      const projection = () =>
        db
          .prepare('SELECT text FROM workspace_node_text_snapshots WHERE node_id=?')
          .pluck()
          .get(table);
      const beforeText = projection();
      const quotedTable = testDb.prepare('SELECT quote(?)').pluck().get(table);
      testDb.exec(
        `CREATE TRIGGER bench_reject_column_ledger BEFORE INSERT ON action_ledger_entries WHEN NEW.document_id=${quotedTable} BEGIN SELECT RAISE(ABORT,'bench_reject_column_ledger'); END`
      );
      const message = {
        op: 'columnChange',
        request: {
          kind: 'undo',
          containerId: table,
          expectedLayoutRevision: beforeLayout.revision,
          changeId,
        },
      };
      const failed = await ev(
        'window.electronAPI["plugin:invoke"]("base","base:rows",' + JSON.stringify(message) + ')'
      );
      assert(
        failed.success &&
          !failed.data.ok &&
          failed.data.message.includes('bench_reject_column_ledger'),
        JSON.stringify(failed)
      );
      assert.deepEqual(rawLayout(), beforeLayout);
      assert.equal(projection(), beforeText);
      assert.equal(priorUndone.get(), initialUndone);
      assert.equal(
        db.prepare('SELECT change_id FROM base_column_changes WHERE node_id=?').pluck().get(table),
        changeId
      );
      assert.equal(
        db
          .prepare("SELECT count(*) FROM semantic_retype_publications WHERE state!='published'")
          .pluck()
          .get(),
        0
      );
      checkValues(true);
      console.log('细账写入失败后，百万条改型值、列布局、文本快照和撤回凭据均保持在确认后的状态。');
    } finally {
      testDb.exec('DROP TRIGGER IF EXISTS bench_reject_column_ledger');
      testDb.close();
    }
  }
  const undo = '[data-toolbar-trigger="undo"]';
  await waitFor(() => ev('!!' + sel(undo) + ' && !' + sel(undo) + '.disabled'), '可撤回的列修改');
  await measure(
    'undo',
    () => click(undo),
    () => rawLayout().revision === layout.revision + 2
  );
  assert.deepEqual({ ...rawLayout(), revision: layout.revision }, layout);
  checkValues(false);
  assert.equal(priorUndone.get(), initialUndone + 1);
  assert.equal(
    db
      .prepare(
        "SELECT revision FROM semantic_object_values WHERE object_kind='document' AND object_id=?"
      )
      .pluck()
      .get(writer),
    writerRevision
  );
  const entries = db
    .prepare(
      "SELECT before_ref,after_ref FROM action_ledger_entries WHERE document_id=? AND actor_kind='user' AND before_ref IN (?,?) ORDER BY recorded_at"
    )
    .all(table, String(layout.revision), String(layout.revision + 1));
  assert.deepEqual(entries, [
    { before_ref: String(layout.revision), after_ref: String(layout.revision + 1) },
    { before_ref: String(layout.revision + 1), after_ref: String(layout.revision + 2) },
  ]);
  writeFileSync(outputPrefix + '.json', JSON.stringify(evidence, null, 2));
} finally {
  cdp.close();
  db.close();
}

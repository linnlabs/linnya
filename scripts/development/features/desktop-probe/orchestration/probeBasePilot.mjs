import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { waitFor } from '../infrastructure/cdpClient.mjs';
import { allowSyntheticImages } from './probeSyntheticImages.mjs';
import { exploreBaseFrontier } from './probeBaseFrontier.mjs';
export { prepareBaseClone } from './probeBaseSeed.mjs';

const GRID_VM = `(() => {
  const root = document.querySelector('.base-grid');
  for (let vm = root?.__vueParentComponent; vm; vm = vm.parent) {
    if (vm.exposed?.getSelectionState) return vm;
  }
  return null;
})()`;

function baseActions(run, db, seed) {
  const ids = seed.base;
  const meta = ids.meta;
  const recordStmt = db.prepare(
    `SELECT json(property_values) AS property_values, revision FROM semantic_object_values WHERE object_kind = 'record' AND object_id = ?`,
  );
  const layoutStmt = db.prepare(`SELECT content_json FROM base_documents WHERE node_id = ?`);

  const readRecord = rowId => {
    const row = recordStmt.get(rowId);
    if (!row) return null;
    return { revision: row.revision, values: JSON.parse(row.property_values) };
  };
  const readLayout = nodeId => {
    const row = layoutStmt.get(nodeId);
    return row ? JSON.parse(row.content_json) : null;
  };
  const cellSelector = (rowId, columnId) =>
    `[role="gridcell"][data-row-id="${rowId}"][data-column-id="${columnId}"]`;
  const headerSelector = columnId => `.base-grid__header-cell[data-column-id="${columnId}"]`;
  const cellText = (rowId, columnId) =>
    run.evaluate(`document.querySelector(${JSON.stringify(cellSelector(rowId, columnId))})?.innerText?.trim() ?? null`);
  const key = (k, label = k, extra = {}) => run.action(label, 'press', undefined, { key: k, ...extra });
  const click = (label, selector, options) => run.action(label, 'click', { selector }, options);
  const option = value => click(`选择 ${value}`, `[data-linnya-probe-menu-option="${value}"]`);
  const waitGridReady = (minRows = 1) => waitFor(
    () => run.evaluate(`Boolean(document.querySelector('.base-document .base-grid__viewport')) &&
      document.querySelectorAll('.base-grid__row[data-row-id]').length >= ${minRows}`),
    `网格首屏至少 ${minRows} 行`,
    10000,
  );
  const open = async (docKey, label, { minRows = 1, viewId } = {}) => {
    run.setSurface(label);
    await run.openDocument(ids[docKey], label);
    await waitFor(() => run.evaluate(`Boolean(document.querySelector('.base-document'))`), '表格文档页就绪', 10000);
    const targetView = viewId ?? (docKey === 'full' ? meta.fullDefaultViewId : docKey === 'tasks' ? meta.taskDefaultViewId : docKey === 'review' ? meta.reviewDefaultViewId : docKey === 'large' ? meta.largeDefaultViewId : null);
    if (targetView) {
      const currentView = await run.evaluate(`document.querySelector('[data-view-tab-active="true"]')?.getAttribute('data-view-tab') ?? null`);
      if (currentView !== targetView) {
        await selectTab(targetView, `切回默认视图 ${targetView}`);
      }
    }
    if (docKey === 'blank') {
      await waitFor(() => run.evaluate(`Boolean(document.querySelector('.base-document .base-grid__viewport'))`), '空白表就绪', 10000);
    } else {
      await waitGridReady(minRows);
    }
    await run.checkpoint(label);
  };
  const selectTab = async (viewId, label) => {
    await click(label, `[data-view-tab-trigger="${viewId}"]`);
    await waitFor(
      () => run.evaluate(`document.querySelector('[data-view-tab-active="true"]')?.getAttribute('data-view-tab') === ${JSON.stringify(viewId)}`),
      `切换到视图 ${viewId}`,
      8000,
    );
  };
  const revealColumn = async columnId => {
    await run.evaluate(`(() => {
      const vm = ${GRID_VM};
      vm?.exposed?.revealColumnById?.(${JSON.stringify(columnId)});
      const vp = document.querySelector('.base-grid__viewport');
      const el = document.querySelector(${JSON.stringify(headerSelector(columnId))});
      const frozen = document.querySelector('.base-grid__header-cell--frozen-last');
      if (vp && el && !el.hasAttribute('data-frozen')) {
        const vr = vp.getBoundingClientRect();
        const fr = frozen ? frozen.getBoundingClientRect().right : vr.left;
        const r = el.getBoundingClientRect();
        if (r.left < fr + 4) {
          vp.scrollLeft = Math.max(0, vp.scrollLeft - (fr - r.left + 24));
          vp.dispatchEvent(new Event('scroll'));
        } else if (r.right > vr.right - 4) {
          vp.scrollLeft += r.right - vr.right + 24;
          vp.dispatchEvent(new Event('scroll'));
        }
      }
      return true;
    })()`);
    await waitFor(
      () => run.evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(headerSelector(columnId))});
        if (!el) return false;
        const vp = document.querySelector('.base-grid__viewport');
        if (!vp) return true;
        const vr = vp.getBoundingClientRect();
        const frozen = document.querySelector('.base-grid__header-cell--frozen-last');
        const minLeft = el.hasAttribute('data-frozen') ? vr.left : (frozen ? frozen.getBoundingClientRect().right : vr.left);
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.right <= vr.right + 2 && r.left >= minLeft - 2;
      })()`),
      `滚动显示列 ${columnId}`,
      5000,
    );
  };
  const selection = () => run.evaluate(`(() => {
    const vm = ${GRID_VM};
    const active = document.querySelector('[role="gridcell"][data-active="true"]');
    const state = vm?.exposed?.getSelectionState?.();
    const editing = Boolean(vm?.exposed?.getEditSession?.());
    return {
      rowId: active?.dataset.rowId ?? state?.active?.rowId ?? null,
      columnId: active?.dataset.columnId ?? state?.active?.columnId ?? null,
      rowIndex: active ? Number(active.dataset.rowIndex) : state?.active?.rowIndex ?? null,
      selectedCount: document.querySelectorAll('[role="gridcell"][data-selected="true"]').length,
      editing,
      hasInlineInput: Boolean(document.querySelector('.base-grid__cell--editing input, .base-grid__cell--editing textarea')),
    };
  })()`);

  return {
    run, db, seed, ids, meta, readRecord, readLayout, cellSelector, headerSelector,
    cellText, key, click, option, open, selectTab, revealColumn, selection, waitGridReady,
  };
}

// 1. 单元格编辑的三种结束方式（Enter、Esc、点击切走）及星形评分双击不误入文本框。
async function checkCellEditModes(base) {
  const { run, meta, open, selectTab, cellSelector, cellText, readRecord, key, click } = base;
  const f = meta.fullColumns;
  const [r0, r1, r2, r3] = meta.fullRowIds;
  await open('full', '单元格编辑与结束方式');
  // 切到“精简列”以便标题、状态、分类、预算、评分同时在视口内。
  await selectTab('view-hidden-cols', '切到精简列验证编辑');
  await base.waitGridReady(4);

  const orig0 = readRecord(r0).values[f.title];
  const orig1 = readRecord(r1).values[f.title];
  const orig2 = readRecord(r2).values[f.title];

  // Enter 提交
  await run.action('双击首行标题', 'dblclick', { selector: cellSelector(r0, f.title) });
  await run.match(`Boolean(document.querySelector('.base-grid__cell--editing input, .base-grid__cell--editing textarea'))`, '首行进入编辑');
  await key('Meta+a');
  await run.action('输入新标题（回车提交）', 'type', undefined, { text: '北岸监测·回车提交' });
  await key('Enter', '回车确认编辑');
  await waitFor(() => readRecord(r0)?.values?.[f.title] === '北岸监测·回车提交', '首行落库', 5000);
  const ui0 = await cellText(r0, f.title);
  const db0 = readRecord(r0).values[f.title];
  run.check('business-assertion', '单元格回车结束编辑并同步落库', ui0 === '北岸监测·回车提交' && db0 === '北岸监测·回车提交', { orig0, ui0, db0 });

  // Escape 放弃
  await run.action('双击次行标题', 'dblclick', { selector: cellSelector(r1, f.title) });
  await run.match(`Boolean(document.querySelector('.base-grid__cell--editing input, .base-grid__cell--editing textarea'))`, '次行进入编辑');
  await key('Meta+a');
  await run.action('输入待放弃文字', 'type', undefined, { text: '不应保存的草稿' });
  await key('Escape', '按 Esc 放弃编辑');
  const selAfterEsc = await base.selection();
  const ui1 = await cellText(r1, f.title);
  const db1 = readRecord(r1).values[f.title];
  run.check(
    'business-assertion',
    '单元格 Esc 放弃修改、保持原值且保留该格选区',
    ui1 === orig1 && db1 === orig1 && !selAfterEsc.editing && selAfterEsc.rowId === r1 && selAfterEsc.columnId === f.title,
    { orig1, ui1, db1, selAfterEsc },
  );

  // 点击其他格切走提交
  await run.action('双击第三行标题', 'dblclick', { selector: cellSelector(r2, f.title) });
  await run.match(`Boolean(document.querySelector('.base-grid__cell--editing input, .base-grid__cell--editing textarea'))`, '第三行进入编辑');
  await key('Meta+a');
  await run.action('输入新标题（切走提交）', 'type', undefined, { text: '河口采样·失焦提交' });
  await click('点击第四行标题切走', cellSelector(r3, f.title));
  await waitFor(() => readRecord(r2)?.values?.[f.title] === '河口采样·失焦提交', '第三行切走落库', 5000);
  const ui2 = await cellText(r2, f.title);
  const db2 = readRecord(r2).values[f.title];
  run.check('business-assertion', '单元格点击切走提交修改并落库', ui2 === '河口采样·失焦提交' && db2 === '河口采样·失焦提交', { orig2, ui2, db2 });

  // 评分星形双击不进文本编辑器，且值正确落库（对应 3dde98800 修复的行为）
  const starSelector = `${cellSelector(r3, f.rating)} [data-rating-star="5"]`;
  await run.action('双击评分第五颗星', 'dblclick', { selector: starSelector });
  const ratingSel = await base.selection();
  await waitFor(() => readRecord(r3)?.values?.[f.rating] === 5, '评分落库为 5', 5000);
  const ratingDb = readRecord(r3).values[f.rating];
  run.check(
    'business-assertion',
    '双击评分星形只按一次点选落库，不误开文本编辑框',
    ratingDb === 5 && !ratingSel.hasInlineInput,
    { ratingDb, ratingSel },
  );
}

// 2. 撤销与重做，并核对每一步界面与 SQLite 数据库一致。
async function checkUndoRedoDbConsistency(base) {
  const { run, meta, cellSelector, cellText, readRecord, key, click } = base;
  const f = meta.fullColumns;
  const [r0] = meta.fullRowIds;
  const origBudget = readRecord(r0).values[f.currency];
  const origTitle = readRecord(r0).values[f.title];

  // 先改预算列，再改同一行的标题列，分别验证两次撤销和两次重做与数据库一致。
  await run.action('双击首行预算', 'dblclick', { selector: cellSelector(r0, f.currency) });
  await run.match(`Boolean(document.querySelector('.base-grid__cell--editing input'))`, '预算格进入编辑');
  await key('Meta+a');
  await run.action('输入新预算 99888', 'type', undefined, { text: '99888' });
  await key('Enter');
  await waitFor(() => readRecord(r0)?.values?.[f.currency] === 99888, '预算落库', 5000);

  await run.action('再次双击首行标题', 'dblclick', { selector: cellSelector(r0, f.title) });
  await key('Meta+a');
  await run.action('修改标题为 撤销验证标题', 'type', undefined, { text: '撤销验证标题' });
  await key('Enter');
  await waitFor(() => readRecord(r0)?.values?.[f.title] === '撤销验证标题', '标题二次修改落库', 5000);

  // 撤销标题修改（快捷键 Meta+z）
  await key('Meta+z', '快捷键撤销标题修改');
  await waitFor(() => readRecord(r0)?.values?.[f.title] === origTitle, '标题撤销落库', 5000);
  const afterUndo1Ui = await cellText(r0, f.title);
  const afterUndo1Db = readRecord(r0).values[f.title];
  const selUndo1 = await base.selection();
  run.check(
    'undo-redo',
    '快捷键撤销后标题在界面和数据库一致恢复且选区跟随',
    afterUndo1Ui === origTitle && afterUndo1Db === origTitle && selUndo1.rowId === r0 && selUndo1.columnId === f.title,
    { origTitle, afterUndo1Ui, afterUndo1Db, selUndo1 },
  );

  // 撤销预算修改（工具条撤销按钮）
  await click('点击工具条撤销预算修改', '[data-toolbar-trigger="undo"]');
  await waitFor(() => readRecord(r0)?.values?.[f.currency] === origBudget, '预算撤销落库', 5000);
  const afterUndo2Db = readRecord(r0).values[f.currency];
  const afterUndo2Ui = await cellText(r0, f.currency);
  run.check(
    'undo-redo',
    '工具条撤销后预算在界面和数据库一致恢复',
    afterUndo2Db === origBudget && Boolean(afterUndo2Ui?.includes('45,800.75')),
    { origBudget, afterUndo2Db, afterUndo2Ui },
  );

  // 重做预算（工具条按钮）后直接按快捷键重做标题，核对按钮点击后不丢失键盘快捷键上下文
  await click('点击工具条重做预算修改', '[data-toolbar-trigger="redo"]');
  await waitFor(() => readRecord(r0)?.values?.[f.currency] === 99888, '预算重做落库', 5000);
  const focusAfterToolbarRedo = await run.evaluate(`document.activeElement?.tagName ?? null`);
  await key('Meta+Shift+z', '点击工具条重做后直接按 ⇧⌘Z 重做标题');
  let shortcutRedid = false;
  try {
    await waitFor(() => readRecord(r0)?.values?.[f.title] === '撤销验证标题', '快捷键重做标题落库', 2000);
    shortcutRedid = true;
  } catch (error) {
    if (error.code !== 'TIMEOUT') throw error;
  }
  run.check(
    'focus-shortcut',
    '点击工具条重做按钮后仍可直接按 ⇧⌘Z 重做下一步',
    shortcutRedid,
    { focusAfterToolbarRedo, dbTitle: readRecord(r0)?.values?.[f.title], expected: '撤销验证标题' },
  );
  // 若快捷键因焦点落回 BODY 未生效，再补点工具条重做，单独验证数据库与界面一致性。
  if (!shortcutRedid) {
    await click('补点工具条重做标题修改', '[data-toolbar-trigger="redo"]');
    await waitFor(() => readRecord(r0)?.values?.[f.title] === '撤销验证标题', '工具条重做标题落库', 5000);
  }
  const redoUiTitle = await cellText(r0, f.title);
  const redoDb = readRecord(r0).values;
  run.check(
    'undo-redo',
    '两次重做后界面与数据库双双回到目标值',
    redoUiTitle === '撤销验证标题' && redoDb[f.title] === '撤销验证标题' && redoDb[f.currency] === 99888,
    { redoUiTitle, redoDbTitle: redoDb[f.title], redoDbBudget: redoDb[f.currency] },
  );
}

// 3. 筛选改变后选区与编辑状态、清空筛选不闪空态、筛选下新建记录自动带入筛选值。
async function checkFilterSelectionAndEdit(base) {
  const { run, meta, open, selectTab, cellSelector, click, key, readRecord } = base;
  const f = meta.fullColumns;
  const [, r1] = meta.fullRowIds;
  await open('full', '筛选变更下的选区、编辑与新建');
  await selectTab('view-hidden-cols', '切回精简列验证筛选');
  await base.waitGridReady(4);

  // 选中次行（状态=已完成）并进入编辑，再打开筛选栏只保留“北岸”
  await run.action('双击次行标题进入编辑', 'dblclick', { selector: cellSelector(r1, f.title) });
  await run.match(`Boolean(document.querySelector('.base-grid__cell--editing input, .base-grid__cell--editing textarea'))`, '编辑框已打开');
  await click('编辑中直接打开筛选面板', '[data-toolbar-trigger="filter"]');
  await click('添加筛选条件', '[data-filter-add]');
  await click('聚焦筛选值输入', 'input[data-filter-value-input]');
  await run.action('筛选标题包含 河口', 'type', undefined, { text: '河口' });
  await waitFor(
    () => run.evaluate(`document.querySelectorAll('.base-grid__row[data-row-id]').length === 1`),
    '筛选后剩 1 行',
    6000,
  );
  const afterFilterSel = await base.selection();
  const visibleRowId = await run.evaluate(`document.querySelector('.base-grid__row[data-row-id]')?.dataset.rowId ?? null`);
  run.check(
    'business-assertion',
    '筛选排除原编辑行后退出编辑态且选区不指向已隐藏行',
    !afterFilterSel.editing && !afterFilterSel.hasInlineInput && (!afterFilterSel.rowId || afterFilterSel.rowId === visibleRowId),
    { afterFilterSel, visibleRowId },
  );

  // 清空筛选期间逐帧采样：不能在结果到达前闪现“暂无记录 / 无匹配记录”或 0 行（对应 517ff4d30）。
  await run.evaluate(`(() => {
    const frames = [];
    let raf = 0;
    function sample() {
      frames.push({
        rows: document.querySelectorAll('.base-grid__row[data-row-id]').length,
        emptyGuide: Boolean(document.querySelector('.base-grid__empty-guide')),
      });
      raf = requestAnimationFrame(sample);
    }
    window.__baseFilterClearWatch = {
      start() { frames.length = 0; raf = requestAnimationFrame(sample); },
      stop() { cancelAnimationFrame(raf); return frames.slice(); },
    };
    window.__baseFilterClearWatch.start();
  })()`);
  await click('清除全部筛选条件', '[data-filter-clear]');
  await waitFor(
    () => run.evaluate(`document.querySelectorAll('.base-grid__row[data-row-id]').length >= 8`),
    '清除筛选后恢复全部 8 行',
    6000,
  );
  const clearFrames = await run.evaluate(`window.__baseFilterClearWatch.stop()`);
  await key('Escape', '关闭筛选面板');
  const flashedEmpty = clearFrames.some(frame => frame.rows === 0 || frame.emptyGuide);
  run.check('business-assertion', '清除筛选期间不闪现空白或空态引导', !flashedEmpty, {
    frameCount: clearFrames.length,
    flashed: clearFrames.filter(frame => frame.rows === 0 || frame.emptyGuide).slice(0, 3),
  });

  // 切到“已筛选”视图（状态=进行中），点工具条新建记录，应自动填入“进行中”并留在当前视图且落库（对应 da046c67b）。
  await selectTab('view-filtered', '切到已筛选视图');
  await base.waitGridReady(3);
  const beforeFilteredCount = await run.evaluate(`document.querySelectorAll('.base-grid__row[data-row-id]').length`);
  await click('筛选视图下新建记录', '[data-toolbar-trigger="add-record"]');
  let stayedInView = false;
  try {
    await waitFor(
      () => run.evaluate(`document.querySelectorAll('.base-grid__row[data-row-id]').length === ${beforeFilteredCount + 1}`),
      '新记录按筛选值留在视图中',
      4000,
    );
    stayedInView = true;
  } catch (error) {
    if (error.code !== 'TIMEOUT') throw error;
  }
  const afterFilteredCount = await run.evaluate(`document.querySelectorAll('.base-grid__row[data-row-id]').length`);
  const createdRowId = stayedInView
    ? await run.evaluate(`Array.from(document.querySelectorAll('.base-grid__row[data-row-id]')).at(-1)?.dataset.rowId ?? null`)
    : null;
  const createdStatus = createdRowId ? readRecord(createdRowId)?.values?.[f.status] : null;
  run.check(
    'business-assertion',
    '筛选视图新建记录自动带入筛选状态并留在当前视图',
    stayedInView && createdStatus === meta.fullStatusOptions['进行中'],
    { beforeFilteredCount, afterFilteredCount, stayedInView, createdRowId, createdStatus, expected: meta.fullStatusOptions['进行中'] },
  );
  // 撤销这次新建，保持样本行数整洁。
  await click('撤销筛选视图新建记录', '[data-toolbar-trigger="undo"]');
  if (stayedInView) {
    await waitFor(
      () => run.evaluate(`document.querySelectorAll('.base-grid__row[data-row-id]').length === ${beforeFilteredCount}`),
      '撤销恢复筛选视图行数',
      5000,
    );
  }
}

// 4. 拖动列宽、换列顺序、看板拖卡（含撤销与数据库核对）。
async function checkDrags(base) {
  const { run, ids, meta, open, selectTab, headerSelector, readLayout, readRecord, key } = base;
  const f = meta.fullColumns;
  await open('full', '列宽、换列顺序与看板拖卡');
  await selectTab('view-hidden-cols', '切到精简列验证列拖动');
  await base.waitGridReady(4);

  // 拖动列宽
  const widthBefore = await run.evaluate(`Math.round(document.querySelector(${JSON.stringify(headerSelector(f.status))}).getBoundingClientRect().width)`);
  const revBeforeResize = readLayout(ids.full).revision;
  const resizeDrag = await run.action(
    '向右拖动状态列宽手柄',
    'drag',
    { selector: `[data-col-resize-handle="true"][data-column-id="${f.status}"]` },
    { by: [56, 0], steps: 10 },
  );
  await waitFor(() => readLayout(ids.full)?.revision > revBeforeResize, '列宽布局落库', 5000);
  const widthAfter = await run.evaluate(`Math.round(document.querySelector(${JSON.stringify(headerSelector(f.status))}).getBoundingClientRect().width)`);
  const savedViewAfterResize = readLayout(ids.full).views.find(v => v.id === 'view-hidden-cols');
  const savedWidth = savedViewAfterResize?.visibleColumns.find(c => c.columnId === f.status)?.width;
  const resizedOk = widthAfter >= widthBefore + 35 && savedWidth >= widthBefore + 35;
  run.check('business-assertion', '拖动列宽更新表头并持久化到布局', resizedOk, { widthBefore, widthAfter, savedWidth });
  run.verify(resizeDrag, resizedOk);

  // 换列顺序：把“分类”列拖到“状态”列左侧
  const orderBefore = readLayout(ids.full).views.find(v => v.id === 'view-hidden-cols').visibleColumns.map(c => c.columnId);
  const deltaX = await run.evaluate(`(() => {
    const from = document.querySelector(${JSON.stringify(headerSelector(f.select))}).getBoundingClientRect();
    const to = document.querySelector(${JSON.stringify(headerSelector(f.status))}).getBoundingClientRect();
    return Math.round((to.left + to.width * 0.25) - (from.left + from.width / 2));
  })()`);
  const revBeforeReorder = readLayout(ids.full).revision;
  const reorderDrag = await run.action(
    '拖动分类列到状态列前',
    'drag',
    { selector: headerSelector(f.select) },
    { by: [deltaX, 0], steps: 10 },
  );
  await waitFor(() => readLayout(ids.full)?.revision > revBeforeReorder, '列顺序落库', 5000);
  const orderAfter = readLayout(ids.full).views.find(v => v.id === 'view-hidden-cols').visibleColumns.map(c => c.columnId);
  const reorderedOk = orderAfter.indexOf(f.select) < orderAfter.indexOf(f.status);
  run.check('business-assertion', '拖动列头调整列顺序并持久化', reorderedOk, { orderBefore, orderAfter });
  run.verify(reorderDrag, reorderedOk);

  // 看板拖卡：把“未开始”泳道的第一张卡拖入“进行中”泳道，再撤销。
  const rowOrderBeforeKanban = await run.evaluate(`[...document.querySelectorAll('.base-grid__row[data-row-id]')].map(r => r.dataset.rowId)`);
  await selectTab('view-kanban', '切到状态看板验证拖卡');
  await waitFor(() => run.evaluate(`document.querySelectorAll('[data-board-card-row-id]').length >= 3`), '看板卡片就绪', 8000);
  const todoOptId = meta.fullStatusOptions['未开始'];
  const doingOptId = meta.fullStatusOptions['进行中'];
  const cardRowId = await run.evaluate(`(() => {
    const lanes = [...document.querySelectorAll('[data-board-lane-key]')];
    const todoLane = lanes.find(l => l.getAttribute('data-board-lane-key').includes(${JSON.stringify(todoOptId)}));
    return todoLane?.querySelector('[data-board-card-row-id]')?.getAttribute('data-board-card-row-id') ?? null;
  })()`);
  const dragMove = await run.evaluate(`(() => {
    const lanes = [...document.querySelectorAll('[data-board-lane-key]')];
    const doingLane = lanes.find(l => l.getAttribute('data-board-lane-key').includes(${JSON.stringify(doingOptId)}));
    const card = document.querySelector('[data-board-card-row-id="' + ${JSON.stringify(cardRowId)} + '"]');
    if (!doingLane || !card) return null;
    const from = card.getBoundingClientRect();
    const to = doingLane.getBoundingClientRect();
    return [Math.round(to.left + to.width / 2 - (from.left + from.width / 2)), Math.round(to.top + 96 - (from.top + from.height / 2))];
  })()`);
  if (cardRowId && dragMove) {
    const boardDrag = await run.action(
      '看板拖卡从未开始移入进行中',
      'drag',
      { selector: `[data-board-card-row-id="${cardRowId}"]` },
      { by: dragMove, steps: 14 },
    );
    await waitFor(() => readRecord(cardRowId)?.values?.[f.status] === doingOptId, '看板拖卡落库', 6000);
    const movedDb = readRecord(cardRowId)?.values?.[f.status];
    const inDoingLane = await run.evaluate(`(() => {
      const lanes = [...document.querySelectorAll('[data-board-lane-key]')];
      const doingLane = lanes.find(l => l.getAttribute('data-board-lane-key').includes(${JSON.stringify(doingOptId)}));
      return Boolean(doingLane?.querySelector('[data-board-card-row-id="' + ${JSON.stringify(cardRowId)} + '"]'));
    })()`);
    const boardMovedOk = movedDb === doingOptId && inDoingLane;
    run.check('business-assertion', '看板跨列拖卡更新泳道与数据库状态', boardMovedOk, { cardRowId, movedDb, doingOptId, inDoingLane });
    run.verify(boardDrag, boardMovedOk);

    // 看板拖卡后直接按 ⌘Z 撤销，验证焦点与快捷键送达；若未送达再补点工具条撤销验证落库恢复
    const focusAfterBoardDrag = await run.evaluate(`document.activeElement?.tagName ?? null`);
    await key('Meta+z', '看板拖卡后直接按 ⌘Z 撤销');
    let boardShortcutUndid = false;
    try {
      await waitFor(() => readRecord(cardRowId)?.values?.[f.status] === todoOptId, '看板快捷键撤销落库', 2000);
      boardShortcutUndid = true;
    } catch (error) {
      if (error.code !== 'TIMEOUT') throw error;
    }
    run.check(
      'focus-shortcut',
      '看板拖卡后直接按 ⌘Z 可立即撤销',
      boardShortcutUndid,
      { focusAfterBoardDrag, cardRowId, dbStatus: readRecord(cardRowId)?.values?.[f.status], todoOptId },
    );
    if (!boardShortcutUndid) {
      await base.click('补点工具条撤销看板拖卡', '[data-toolbar-trigger="undo"]');
      await waitFor(() => readRecord(cardRowId)?.values?.[f.status] === todoOptId, '看板工具条撤销落库', 6000);
    }
    const undoneDb = readRecord(cardRowId)?.values?.[f.status];
    await selectTab('view-hidden-cols', '切回表格核对看板撤销后的行顺序');
    await base.waitGridReady(6);
    const rowOrderAfterKanbanUndo = await run.evaluate(`[...document.querySelectorAll('.base-grid__row[data-row-id]')].map(r => r.dataset.rowId)`);
    run.check(
      'undo-redo',
      '看板拖卡撤销后恢复原状态与表内原始行序',
      undoneDb === todoOptId && isDeepStrictEqual(rowOrderAfterKanbanUndo, rowOrderBeforeKanban),
      { cardRowId, undoneDb, todoOptId, rowOrderBeforeKanban, rowOrderAfterKanbanUndo },
    );
  } else {
    run.check('business-assertion', '看板定位待拖卡片与目标泳道', false, { cardRowId, dragMove });
  }
}

// 5. 打开与关闭记录详情后的焦点恢复。
async function checkDetailFocus(base) {
  const { run, meta, open, selectTab, cellSelector, click, key } = base;
  const f = meta.fullColumns;
  const [r0, r1] = meta.fullRowIds;
  await open('full', '记录详情打开、切换与关闭后焦点');
  await selectTab('view-hidden-cols', '在精简列打开记录详情');
  await base.waitGridReady(4);

  await click('选中首行标题格', cellSelector(r0, f.title));
  const rowOrder = await run.evaluate(`[...document.querySelectorAll('.base-grid__row[data-row-id]')].map(r => r.dataset.rowId)`);
  const r0Index = rowOrder.indexOf(r0);
  const nextRowId = r0Index >= 0 && r0Index + 1 < rowOrder.length ? rowOrder[r0Index + 1] : r1;
  await run.action('悬停首行标题显示展开按钮', 'hover', { selector: cellSelector(r0, f.title) });
  await click('点击展开首行记录详情', `[data-row-action="expand-detail"][data-row-id="${r0}"]`);
  await run.match(`Boolean(document.querySelector('.base-record-detail'))`, '详情面板已打开');
  await run.checkpoint('记录详情面板展开（含被引用与隐藏字段）');

  // 切换到下一条记录并切回
  const pos0 = await run.evaluate(`Number((document.querySelector('[data-detail-position]')?.innerText ?? '').match(/\\d+/)?.[0] ?? 0)`);
  await click('详情切换下一条记录', '[data-detail-nav="next"]');
  await run.match(`Number((document.querySelector('[data-detail-position]')?.innerText ?? '').match(/\\d+/)?.[0] ?? 0) === ${pos0 + 1}`, `切到第 ${pos0 + 1} 条`);
  await click('详情切换上一条记录', '[data-detail-nav="prev"]');
  await run.match(`Number((document.querySelector('[data-detail-position]')?.innerText ?? '').match(/\\d+/)?.[0] ?? 0) === ${pos0}`, `回到第 ${pos0} 条`);

  // 点击详情内部后按 Escape 关闭，检查焦点回到网格且方向键立即可用
  await click('聚焦详情内标题区域', '[data-detail-title-trigger="true"]');
  await key('Escape', '先退出标题编辑');
  await key('Escape', '再按 Esc 关闭记录详情');
  await waitFor(() => run.evaluate(`!document.querySelector('.base-record-detail')`), '详情面板已关闭', 5000);
  const focusAfterClose = await run.evaluate(`(() => {
    const active = document.activeElement;
    return {
      tag: active?.tagName ?? null,
      inGrid: Boolean(active?.closest?.('.base-grid__viewport')),
      rowId: active?.getAttribute?.('data-row-id') ?? null,
    };
  })()`);
  await key('ArrowDown', '关闭详情后直接按方向键下移');
  const selAfterArrow = await base.selection();
  run.check(
    'focus-shortcut',
    '关闭记录详情后焦点回到网格且方向键立即可移到下一行',
    focusAfterClose.inGrid && selAfterArrow.rowId === nextRowId,
    { focusAfterClose, selAfterArrow, expectedRowId: nextRowId },
  );
}

// 6. 切换视图与跨表切换时没有空白或旧内容闪现。
async function checkViewSwitchNoFlash(base) {
  const { run, ids, meta, open, selectTab } = base;
  await open('full', '视图与跨表切换防闪现检查');
  await run.evaluate(`(() => {
    const frames = [];
    let raf = 0;
    function sample() {
      const doc = document.querySelector('.base-document');
      const grid = doc?.querySelector('.base-grid__viewport');
      const rows = grid ? [...grid.querySelectorAll('.base-grid__row[data-row-id]')] : [];
      const placeholders = rows.flatMap(r => [...r.querySelectorAll('[role="gridcell"]')])
        .filter(c => c.textContent.trim() === '…').length;
      const hasBoard = Boolean(doc?.querySelector('[data-board-card-row-id]'));
      const hasGallery = Boolean(doc?.querySelector('[data-gallery-card-row-id]'));
      frames.push({
        hasDoc: Boolean(doc),
        rows: rows.length,
        placeholders,
        emptyGuide: Boolean(doc?.querySelector('.base-grid__empty-guide')),
        hasContent: rows.length > 0 || hasBoard || hasGallery,
      });
      raf = requestAnimationFrame(sample);
    }
    window.__baseSwitchWatch = {
      start() { frames.length = 0; raf = requestAnimationFrame(sample); },
      stop() { cancelAnimationFrame(raf); return frames.slice(); },
    };
  })()`);

  const gridViews = ['view-filtered', 'view-grouped', 'view-sorted', 'view-hidden-cols', 'view-summary', meta.fullDefaultViewId];
  const gridFlashReport = [];
  for (const viewId of gridViews) {
    await run.evaluate(`window.__baseSwitchWatch.start()`);
    await selectTab(viewId, `切换表格视图 ${viewId}`);
    await waitFor(
      () => run.evaluate(`document.querySelectorAll('.base-grid__row[data-row-id]').length >= 3`),
      `视图 ${viewId} 行数据就绪`,
      6000,
    );
    const frames = await run.evaluate(`window.__baseSwitchWatch.stop()`);
    const bad = frames.filter(item => !item.hasDoc || item.rows === 0 || item.placeholders > 0 || item.emptyGuide);
    gridFlashReport.push({ viewId, frameCount: frames.length, badCount: bad.length, sampleBad: bad.slice(0, 2) });
  }
  run.check(
    'business-assertion',
    '网格视图之间切换全程无空白帧、占位省略号或误闪空态',
    gridFlashReport.every(item => item.badCount === 0),
    gridFlashReport,
  );

  // 看板 -> 画廊 -> 回到默认网格，核对返回网格无空白闪现且无残留选区。
  await selectTab('view-kanban', '切到看板视图');
  await waitFor(() => run.evaluate(`document.querySelectorAll('[data-board-card-row-id]').length >= 3`), '看板就绪', 6000);
  await selectTab('view-gallery', '切到画廊视图');
  await waitFor(() => run.evaluate(`document.querySelectorAll('[data-gallery-card-row-id]').length >= 3`), '画廊就绪', 6000);
  await run.evaluate(`window.__baseSwitchWatch.start()`);
  await selectTab(meta.fullDefaultViewId, '从画廊切回默认表格视图');
  await base.waitGridReady(6);
  const backFrames = await run.evaluate(`window.__baseSwitchWatch.stop()`);
  const badBack = backFrames.filter(item => !item.hasDoc || !item.hasContent || item.placeholders > 0);
  const selAfterSwitch = await base.selection();
  run.check(
    'business-assertion',
    '跨视图类型切回表格无空白闪现且清空旧选区',
    badBack.length === 0 && selAfterSwitch.selectedCount === 0,
    { frameCount: backFrames.length, badBack: badBack.slice(0, 3), selAfterSwitch },
  );

  // 跨表切换（全面样本 -> 任务清单 -> 全面样本）无空白页闪现。
  await run.evaluate(`window.__baseSwitchWatch.start()`);
  await run.openDocument(ids.tasks, '跨表切到任务清单');
  await base.waitGridReady(6);
  const crossFrames = await run.evaluate(`window.__baseSwitchWatch.stop()`);
  const badCross = crossFrames.filter(item => !item.hasDoc || item.rows === 0);
  run.check(
    'business-assertion',
    '两张多维表格之间切换期间不闪空白页或空表头',
    badCross.length === 0,
    { frameCount: crossFrames.length, badCross: badCross.slice(0, 3) },
  );
}

// 7. 两千行大表虚拟滚动：按数据行数验证首/中/尾行与筛选汇总。
async function checkLargeTableVirtualScroll(base) {
  const { run, open, selectTab } = base;
  await open('large', '两千行大表虚拟滚动');
  const initial = await run.evaluate(`({
    total: Number(document.querySelector('[data-grid-record-count]')?.getAttribute('data-record-count') ?? 0),
    mountedRows: document.querySelectorAll('.base-grid__row[data-row-id]').length,
    firstText: document.querySelector('.base-grid__row[data-row-index="0"]')?.innerText ?? '',
  })`);
  // 滚到末尾读取第 2000 行
  await run.evaluate(`(() => {
    const vp = document.querySelector('.base-grid__viewport');
    vp.scrollTop = vp.scrollHeight;
    vp.dispatchEvent(new Event('scroll'));
  })()`);
  await waitFor(
    () => run.evaluate(`document.querySelector('.base-grid__row[data-row-index="1999"]')?.innerText?.includes('记录 2000')`),
    '滚到底部加载第 2000 行',
    8000,
  );
  const bottom = await run.evaluate(`({
    mountedRows: document.querySelectorAll('.base-grid__row[data-row-id]').length,
    lastRowText: document.querySelector('.base-grid__row[data-row-index="1999"]')?.innerText?.trim() ?? '',
  })`);
  await run.checkpoint('两千行大表滚到底部');

  await selectTab('large-summary', '切到华东汇总视图');
  await waitFor(
    () => run.evaluate(`Number(document.querySelector('[data-grid-record-count]')?.getAttribute('data-record-count')) === 500`),
    '华东筛选计数 500',
    8000,
  );
  const summary = await run.evaluate(`({
    count: Number(document.querySelector('[data-grid-record-count]')?.getAttribute('data-record-count') ?? 0),
    sumText: document.querySelector('[data-summary-value="true"]')?.innerText?.trim() ?? null,
  })`);
  run.check(
    'business-assertion',
    '两千行大表启用虚拟滚动、滚到底部准确加载末行且筛选汇总正确',
    initial.total === 2000 && initial.mountedRows > 0 && initial.mountedRows < 200 &&
      bottom.lastRowText.includes('记录 2000') && summary.count === 500 && Boolean(summary.sumText),
    { initial, bottom, summary },
  );
}

export async function runBasePilot({ run, seed, session, cdp, regression, frontier, inventory, check }) {
  const db = new DatabaseSync(session.workspaceDb, { readOnly: true });
  try {
    await allowSyntheticImages(cdp, session.root, 'base-sample.png');
    const base = baseActions(run, db, seed);
    if (!regression) {
      return await exploreBaseFrontier(base, { check, seed, frontier, inventory, session });
    }
    await check('单元格编辑三种结束方式', () => checkCellEditModes(base));
    await check('撤销重做与数据库一致性', () => checkUndoRedoDbConsistency(base));
    await check('筛选变更选区编辑与新建', () => checkFilterSelectionAndEdit(base));
    await check('列宽列序与看板拖卡', () => checkDrags(base));
    await check('记录详情开关与焦点回归', () => checkDetailFocus(base));
    await check('视图与跨表切换防闪现', () => checkViewSwitchNoFlash(base));
    await check('两千行大表虚拟滚动', () => checkLargeTableVirtualScroll(base));
  } finally {
    db.close();
  }
}

export { isDeepStrictEqual };

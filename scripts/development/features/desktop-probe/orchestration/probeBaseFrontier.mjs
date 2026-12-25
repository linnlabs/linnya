import { waitFor } from '../infrastructure/cdpClient.mjs';
import { frontierCandidates } from '../functions/explorerFrontier.mjs';

const menuOption = value => `[data-linnya-probe-menu-option="${value}"]`;

async function dismissStrayOverlays(base) {
  const { run, key } = base;
  for (let i = 0; i < 3; i++) {
    const hasLayer = await run.evaluate(`[...document.querySelectorAll(
      '.modal-overlay,.modal-container,[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[data-base-toolbar-panel],.base-grid-editor-popover,.base-grid__dialog'
    )].some(node => node.offsetWidth > 0 && node.checkVisibility({ opacityProperty: true, visibilityProperty: true }))`);
    if (!hasLayer) break;
    await key('Escape', '收起残留浮层');
  }
}

async function clickIfPresent(base, label, selector, options) {
  const present = await base.run.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    return Boolean(el && el.offsetWidth > 0 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
  })()`);
  if (!present) return null;
  return base.click(label, selector, options);
}

// 1. 工具条各面板（显示的列、筛选、分组、排序、行高、查找、批量选择）。
async function traverseToolbar(base) {
  const { run, open, click, key, option, meta } = base;
  const f = meta.fullColumns;
  const [r0, r1] = meta.fullRowIds;
  await open('full', '工具条与批量操作');
  // 收起右侧对话栏，留出完整表格视口并检查无横向溢出。
  await clickIfPresent(base, '收起对话栏展开表格', '[aria-label="展开或收起右侧栏"]');

  // 显示的列面板
  await click('打开显示的列面板', '[data-toolbar-trigger="columns"]');
  await run.checkpoint('显示的列面板');
  await clickIfPresent(base, '在列面板隐藏长文说明', `[data-columns-checkbox="${f.longText}"]`);
  await clickIfPresent(base, '在列面板恢复长文说明', `[data-columns-checkbox="${f.longText}"]`);
  await key('Escape', '关闭显示的列面板');

  // 筛选面板：加条件、清除、关闭
  await click('打开筛选面板', '[data-toolbar-trigger="filter"]');
  await clickIfPresent(base, '添加筛选条件', '[data-filter-add]');
  await run.checkpoint('筛选面板展开');
  await clickIfPresent(base, '清除筛选条件', '[data-filter-clear]');
  await key('Escape', '关闭筛选面板');

  // 分组菜单 -> 按状态分组 -> 分组面板（排序、折叠、展开、取消分组）
  await click('打开分组菜单', '[data-toolbar-group-menu="true"]');
  await clickIfPresent(base, '选择按状态分组', menuOption(f.status));
  await waitFor(() => run.evaluate(`document.querySelectorAll('[data-group-header]').length >= 2`), '按状态分组展开', 6000);
  await click('打开已分组面板', '[data-toolbar-trigger="group"]');
  await run.checkpoint('分组面板展开');
  await clickIfPresent(base, '全部折叠分组', '[data-group-collapse-all="true"]');
  await clickIfPresent(base, '全部展开分组', '[data-group-expand-all="true"]');
  await clickIfPresent(base, '取消分组', '[data-group-clear="true"]');
  await waitFor(() => run.evaluate(`document.querySelectorAll('[data-group-header]').length === 0`), '取消分组', 6000);
  await dismissStrayOverlays(base);

  // 排序面板
  await click('打开排序面板', '[data-toolbar-trigger="sort"]');
  await clickIfPresent(base, '添加排序规则', '[data-sort-add]');
  await run.checkpoint('排序面板展开');
  await clickIfPresent(base, '清除排序', '[data-sort-clear]');
  await key('Escape', '关闭排序面板');

  // 行高菜单四档遍历（56 -> 88 -> 128 -> 36）
  for (const height of ['56', '88', '128', '36']) {
    await click(`打开行高菜单切换 ${height}`, '[data-toolbar-row-height="true"]');
    await option(height);
    await waitFor(() => run.evaluate(`document.querySelector('.base-grid')?.dataset.rowHeight === ${JSON.stringify(height)}`), `行高 ${height}`, 5000);
  }

  // 查找栏
  await click('打开查找栏', '[data-toolbar-trigger="find"]');
  await run.fill('输入查找词 北岸', { selector: '[data-toolbar-find-input="true"] input, input[data-toolbar-find-input="true"]' }, '北岸');
  await clickIfPresent(base, '查找下一项', '[data-toolbar-find-next="true"]');
  await clickIfPresent(base, '查找上一项', '[data-toolbar-find-prev="true"]');
  await click('关闭查找栏', '[data-toolbar-find-close="true"]');

  // 勾选两行进入批量操作条，打开批量编辑框再取消、批量复制、清空勾选。
  for (const rowId of [r0, r1]) {
    await run.action(`悬停行首准备勾选 ${rowId}`, 'hover', { selector: `.base-grid__row[data-row-id="${rowId}"] [data-row-number-cell]` });
    await clickIfPresent(base, `勾选行 ${rowId}`, `.base-grid__row[data-row-id="${rowId}"] [data-row-select-checkbox]`);
  }
  if (await run.evaluate(`Boolean(document.querySelector('[data-batch-action="edit"]'))`)) {
    await run.checkpoint('表格批量操作工具条');
    await click('打开批量编辑对话框', '[data-batch-action="edit"]');
    await run.checkpoint('批量编辑对话框');
    await key('Escape', '关闭批量编辑对话框');
    await clickIfPresent(base, '批量复制选中行', '[data-batch-action="copy"]');
    await clickIfPresent(base, '取消批量选中', '[data-batch-action="clear"]');
  }
}

// 2. 按“列类型 × 状态”归类遍历全部列类型的单元格编辑器，不逐格点击重复行。
async function traverseCellEditorsByType(base, { catalog, frontier }) {
  const { run, open, meta, revealColumn, cellSelector, key } = base;
  const f = meta.fullColumns;
  const [r0, , , , rEmpty] = meta.fullRowIds;
  await open('full', '全列类型单元格编辑器');

  // 扫描当前视口候选，验证 frontierCandidates 按列类型 × 状态去重
  const currentScene = await run.scene();
  const cellJobs = [...frontierCandidates(currentScene, 'base', catalog).values()].filter(job => job.entry.context?.baseCell);
  frontier.attempts.push({ label: '单元格按列类型×状态归类采样', count: cellJobs.length, types: cellJobs.map(j => j.entry.context.baseCell).slice(0, 24) });

  // 有值格 + 空值格各挑代表列打开编辑器后安全关闭（不破坏种子行）
  const columnSamples = [
    ['长文说明', f.longText, r0, 'dblclick'],
    ['数量', f.number, r0, 'dblclick'],
    ['日期', f.date, r0, 'dblclick'],
    ['时间点', f.datetime, r0, 'dblclick'],
    ['已确认', f.checkbox, r0, 'click'],
    ['分类', f.select, r0, 'dblclick'],
    ['标签', f.multiSelect, r0, 'dblclick'],
    ['链接', f.url, r0, 'dblclick'],
    ['状态', f.status, r0, 'dblclick'],
    ['关联任务', f.relation, r0, 'dblclick'],
    ['配图', f.image, r0, 'dblclick'],
    ['本地文件', f.file, r0, 'click'],
    ['经手人', f.assignee, r0, 'dblclick'],
    ['复查周期', f.recurrence, r0, 'dblclick'],
    ['预算', f.currency, r0, 'dblclick'],
    ['进度', f.percent, r0, 'dblclick'],
    ['联系电话', f.phone, r0, 'dblclick'],
    ['联系邮箱', f.email, r0, 'dblclick'],
    ['评分', f.rating, r0, 'click'],
    ['主题色', f.color, r0, 'dblclick'],
    // 空值代表格：验证空态浮层编辑
    ['空状态格', f.status, rEmpty, 'dblclick'],
    ['空关联格', f.relation, rEmpty, 'dblclick'],
  ];

  for (const [label, colId, rowId, command] of columnSamples) {
    await revealColumn(colId);
    const sel = cellSelector(rowId, colId);
    const present = await run.evaluate(`Boolean(document.querySelector(${JSON.stringify(sel)}))`);
    if (!present) continue;
    if (colId === f.checkbox) {
      await clickIfPresent(base, '切换勾选格', `${sel} [data-checkbox-toggle="true"]`);
      await key('Meta+z', '撤销勾选切换');
      continue;
    }
    if (colId === f.rating) {
      await clickIfPresent(base, '点选评分第四星', `${sel} [data-rating-star="4"]`);
      await key('Meta+z', '撤销评分切换');
      continue;
    }
    if (colId === f.file) {
      await clickIfPresent(base, '打开文件链接浮层', `${sel} button, ${sel}`);
      await run.checkpoint('文件链接浮层');
      // 尝试打开单个文件链接菜单并复制路径（安全无系统副作用）
      const more = await clickIfPresent(base, '打开文件链接菜单', '.base-file-links__more, [data-file-link-more]');
      if (more) {
        await clickIfPresent(base, '复制文件路径', menuOption('copyPath'));
      }
      await dismissStrayOverlays(base);
      continue;
    }
    await run.action(`打开 ${label} 编辑器`, command, { selector: sel });
    if (colId === f.image) await run.checkpoint('图片列编辑器浮层');
    if (colId === f.relation && rowId === r0) await run.checkpoint('关联列编辑器浮层');
    if (colId === f.recurrence) await run.checkpoint('周期列编辑器浮层');
    if (colId === f.color) await run.checkpoint('颜色列编辑器浮层');
    await dismissStrayOverlays(base);
  }
}

// 3. 列头菜单、格式专属项、编辑列与新建/删除列。
async function traverseColumnMenus(base) {
  const { run, open, meta, revealColumn, click, option, key } = base;
  const f = meta.fullColumns;
  await open('full', '列头菜单与列管理对话框');

  const openColMenu = async (label, colId) => {
    await revealColumn(colId);
    // 确保列头菜单按钮完整露出后再点击，避免刚滚入边缘被右缘裁切。
    await run.evaluate(`(() => {
      const btn = document.querySelector('.base-grid__header-cell[data-column-id="${colId}"] [data-col-action="menu"]');
      btn?.scrollIntoView({ inline: 'center', block: 'nearest' });
    })()`);
    await click(`打开 ${label} 列头菜单`, `.base-grid__header-cell[data-column-id="${colId}"] [data-col-action="menu"]`);
    await waitFor(() => run.evaluate(`Boolean(document.querySelector('[data-column-menu-panel]'))`), `${label}列菜单`, 4000);
  };

  // 文字列：自动换行开关 + 生成子菜单（打开文字生成弹窗但不提交模型）
  await openColMenu('长文说明', f.longText);
  await clickIfPresent(base, '切换自动换行', menuOption('special:wrap'));
  await openColMenu('长文说明', f.longText);
  await run.action('悬停 AI 生成子菜单', 'hover', { selector: menuOption('gen:submenu') });
  if (await clickIfPresent(base, '打开新建文字生成列弹窗', menuOption('gen:createText'))) {
    await run.checkpoint('AI 文字生成列配置弹窗');
    await key('Escape', '不提交模型，关闭生成弹窗');
  }
  await dismissStrayOverlays(base);

  // 数字、货币、百分比、评分、日期、时刻、单选、网址、颜色、周期、关联、自动编号菜单专属项抽查
  const formatChecks = [
    ['数量', f.number, 'special:numberFormat', 'special:grouping'],
    ['预算', f.currency, 'special:currency', null],
    ['进度', f.percent, 'special:percentDisplay', 'special:percentDisplay-number'],
    ['评分', f.rating, 'special:ratingIcon', 'special:ratingIcon-dot'],
    ['日期', f.date, 'special:dateFormat', 'special:dateFormat-slash'],
    ['时间点', f.datetime, 'special:timeFormat', 'special:timeFormat-12h'],
    ['分类', f.select, 'special:choiceDisplay', 'special:display-tag'],
    ['链接', f.url, 'special:urlDisplay', 'special:urlDisplay-domain'],
    ['主题色', f.color, 'special:colorDisplay', 'special:colorDisplay-swatch'],
    ['复查周期', f.recurrence, 'special:recurrenceDisplay', 'special:recurrenceDisplay-next'],
  ];
  for (const [label, colId, submenuVal, leafVal] of formatChecks) {
    await openColMenu(label, colId);
    if (submenuVal) {
      await run.action(`展开 ${label} 专属子菜单`, 'hover', { selector: menuOption(submenuVal) });
      if (leafVal) {
        await clickIfPresent(base, `切换 ${label} 格式 ${leafVal}`, menuOption(leafVal));
      }
    }
    await dismissStrayOverlays(base);
  }

  // 编辑列对话框（含名称、格式、允许 Agent 编辑、不允许重复开关）
  await openColMenu('数量', f.number);
  await option('action:edit');
  await run.match(`Boolean(document.querySelector('.base-grid__dialog, [role="dialog"]'))`, '编辑列对话框打开');
  await run.checkpoint('编辑列对话框');
  await key('Escape', '取消编辑列对话框');

  // 排序、冻结与取消冻结、隐藏与恢复、复制列
  await openColMenu('分类', f.select);
  await option('query:sortAsc');
  await openColMenu('分类', f.select);
  await option('query:sortDesc');
  await openColMenu('长文说明', f.longText);
  await clickIfPresent(base, '冻结至长文说明列', menuOption('action:freeze'));
  await openColMenu('长文说明', f.longText);
  await clickIfPresent(base, '取消冻结长文说明列', menuOption('action:unfreeze'));
  await dismissStrayOverlays(base);

  // 表头末尾加号新建列，随后通过列头菜单删除并撤销
  await run.evaluate(`(() => {
    const vp = document.querySelector('.base-grid__viewport');
    if (vp) { vp.scrollLeft = vp.scrollWidth; vp.dispatchEvent(new Event('scroll')); }
  })()`);
  await click('点击表头新建列按钮', '[data-col-action="add-column"]');
  await run.checkpoint('新建列弹层');
  await run.fill('输入新列名', { selector: '[data-new-column-name] input, input[data-new-column-name], .base-grid__new-col-popover input[type="text"]' }, '探针临时列');
  await clickIfPresent(base, '确认创建临时列', '.base-grid__new-col-popover button[type="submit"], [data-new-column-submit]');
  await dismissStrayOverlays(base);
  const tempColId = await run.evaluate(`(() => {
    const headers = [...document.querySelectorAll('.base-grid__header-cell[data-column-id]')];
    return headers.find(h => h.innerText.includes('探针临时列'))?.getAttribute('data-column-id') ?? null;
  })()`);
  if (tempColId) {
    await openColMenu('探针临时列', tempColId);
    await option('action:delete');
    await clickIfPresent(base, '确认删除临时列', '[role="alertdialog"] .linnya-ui-button--danger, [role="dialog"] .linnya-ui-button--danger');
    await dismissStrayOverlays(base);
  }

  // 在独立视图验证冻结较靠右列（分类）时不会把该列挤出视口导致无法取消冻结
  await base.selectTab('view-sorted', '切到按预算降序视图检查靠右列冻结');
  await base.waitGridReady(6);
  await openColMenu('分类', f.select);
  if (await clickIfPresent(base, '冻结至分类列', menuOption('action:freeze'))) {
    await run.checkpoint('冻结较靠右列后的表头状态');
    const freezeBounds = await run.evaluate(`(() => {
      const vp = document.querySelector('.base-grid__viewport')?.getBoundingClientRect();
      const hdr = document.querySelector(${JSON.stringify(base.headerSelector(f.select))})?.getBoundingClientRect();
      return vp && hdr ? { viewportRight: Math.round(vp.right), viewportWidth: Math.round(vp.width), headerLeft: Math.round(hdr.left), headerRight: Math.round(hdr.right) } : null;
    })()`);
    const frozenReachable = Boolean(freezeBounds && freezeBounds.headerRight <= freezeBounds.viewportRight + 2);
    run.check('business-assertion', '冻结较靠右列后该列列头仍在视口内可取消冻结', frozenReachable, freezeBounds ?? {});
    if (frozenReachable) {
      await openColMenu('分类', f.select);
      await clickIfPresent(base, '取消冻结分类列', menuOption('action:unfreeze'));
    }
    await dismissStrayOverlays(base);
  }
}

// 4. 行菜单与底部汇总行。
async function traverseRowMenuAndSummary(base) {
  const { run, open, selectTab, meta, click, option, key } = base;
  const f = meta.fullColumns;
  const [r0] = meta.fullRowIds;
  await open('full', '行菜单与底部汇总行');
  await selectTab('view-summary', '切到含汇总行视图');
  await base.waitGridReady(6);

  // 底部汇总菜单遍历全部统计口径
  await base.revealColumn(f.number);
  for (const stat of ['filled', 'unfilled', 'sum', 'average', 'min', 'max', 'none']) {
    await click(`打开数量列汇总菜单 (${stat})`, `[data-summary-column-trigger="${f.number}"]`);
    await waitFor(() => run.evaluate(`Boolean(document.querySelector('[data-summary-menu]'))`), '汇总菜单打开', 4000);
    await option(stat);
  }
  await run.checkpoint('底部汇总统计操作完成');

  // 行首手柄菜单：打开详情 -> 关闭；复制行 -> 在下方新建 -> 移入回收站
  const openRowMenu = async rowId => {
    await run.action('悬停行首显示拖动手柄', 'hover', { selector: `.base-grid__row[data-row-id="${rowId}"] [data-row-number-cell]` });
    await click('打开行操作菜单', `.base-grid__row[data-row-id="${rowId}"] [data-row-drag-handle]`);
    await waitFor(() => run.evaluate(`Boolean(document.querySelector('[data-row-menu-panel]'))`), '行菜单打开', 4000);
  };
  await openRowMenu(r0);
  await option('openDetail');
  await waitFor(() => run.evaluate(`Boolean(document.querySelector('.base-record-detail'))`), '行菜单打开详情', 5000);
  await key('Escape', '关闭详情');

  await openRowMenu(r0);
  await option('duplicate');
  await waitFor(() => run.evaluate(`document.querySelectorAll('.base-grid__row[data-row-id]').length >= 9`), '复制记录新增一行', 5000);
  const dupRowId = await run.evaluate(`document.querySelector('.base-grid__row[data-row-index="1"]')?.dataset.rowId ?? null`);
  if (dupRowId) {
    await openRowMenu(dupRowId);
    await option('delete');
    await waitFor(() => run.evaluate(`document.querySelectorAll('.base-grid__row[data-row-id]').length === 8`), '删除副本行', 5000);
  }
}

// 5. 视图页签菜单、新建视图与 CSV 菜单。
async function traverseViewTabsAndCsv(base) {
  const { run, open, selectTab, click, option, key } = base;
  await open('full', '视图页签与 CSV 菜单');
  await selectTab('view-hidden-cols', '选中精简列页签');

  // 当前页签菜单：重命名（Esc 取消） -> 复制视图 -> 删除复制出来的临时视图
  await click('打开页签菜单', '[data-view-tab-menu="view-hidden-cols"]');
  await option('rename');
  await run.match(`Boolean(document.querySelector('[data-view-tab-rename-input]'))`, '进入页签行内重命名');
  await key('Escape', '取消页签重命名');

  await click('再次打开页签菜单复制视图', '[data-view-tab-menu="view-hidden-cols"]');
  await option('duplicate');
  await waitFor(() => run.evaluate(`document.querySelectorAll('[data-view-tab]').length >= 9`), '复制视图成功', 6000);
  const dupViewId = await run.evaluate(`document.querySelector('[data-view-tab-active="true"]')?.getAttribute('data-view-tab')`);
  if (dupViewId && dupViewId !== 'view-hidden-cols') {
    await click('打开副本页签菜单准备删除', `[data-view-tab-menu="${dupViewId}"]`);
    await option('delete');
    await clickIfPresent(base, '确认删除副本视图', '[role="alertdialog"] .linnya-ui-button--danger, [role="dialog"] .linnya-ui-button--danger');
    await waitFor(() => run.evaluate(`document.querySelectorAll('[data-view-tab]').length === 8`), '删除副本视图完成', 6000);
  }

  // 页签末尾加号菜单：只打开检查三项（grid / kanban / gallery）并新建再删一个临时画廊
  await click('打开新建视图菜单', '[data-view-tabs-add="true"]');
  await run.checkpoint('新建视图菜单（表格/看板/画廊）');
  await option('gallery');
  await waitFor(() => run.evaluate(`document.querySelectorAll('[data-view-tab]').length >= 9`), '新建临时画廊视图', 6000);
  const newViewId = await run.evaluate(`document.querySelector('[data-view-tab-active="true"]')?.getAttribute('data-view-tab')`);
  if (newViewId) {
    await click('删除临时画廊视图', `[data-view-tab-menu="${newViewId}"]`);
    await option('delete');
    await clickIfPresent(base, '确认删除临时画廊视图', '[role="alertdialog"] .linnya-ui-button--danger, [role="dialog"] .linnya-ui-button--danger');
  }

  // 右上角“表格操作”CSV 菜单
  await click('打开表格操作 CSV 菜单', '.base-document__more button');
  await run.checkpoint('CSV 导入导出菜单');
  await clickIfPresent(base, '点击导出 CSV（原生保存框被拦截）', '.base-document__csv-menu button:last-of-type');
  await dismissStrayOverlays(base);
}

// 6. 看板与画廊视图特有控件（配置栏、折叠泳道、卡片菜单、行内新建卡片）。
async function traverseBoardAndGallery(base) {
  const { run, open, selectTab, option, key } = base;
  await open('full', '看板与画廊视图控件');

  // 看板视图
  await selectTab('view-kanban', '进入状态看板');
  await waitFor(() => run.evaluate(`document.querySelectorAll('[data-board-card-row-id]').length >= 3`), '看板加载完成', 8000);
  await run.checkpoint('状态看板视图');
  // 折叠再展开第一泳道
  await clickIfPresent(base, '折叠第一泳道', '[data-board-lane-toggle-collapse="true"]');
  await clickIfPresent(base, '展开已折叠泳道', '[data-board-lane-toggle-collapse="true"]');
  // 打开泳道新建卡片输入并取消
  if (await clickIfPresent(base, '打开泳道行内新建卡片', '[data-board-lane-add="true"]')) {
    await run.fill('输入临时卡片名', { selector: '[data-board-lane-composer-input="true"] input, input[data-board-lane-composer-input="true"]' }, '临时取消卡片');
    await clickIfPresent(base, '取消泳道新建卡片', '[data-board-lane-composer-cancel="true"]');
  }
  // 看板卡片菜单：打开详情
  const firstCardId = await run.evaluate(`document.querySelector('[data-board-card-row-id]')?.getAttribute('data-board-card-row-id')`);
  if (firstCardId) {
    await run.action('悬停看板卡片', 'hover', { selector: `[data-board-card-row-id="${firstCardId}"]` });
    if (await clickIfPresent(base, '打开看板卡片菜单', `[data-board-card-menu="${firstCardId}"]`)) {
      await run.checkpoint('看板卡片菜单');
      await option('action:detail');
      await waitFor(() => run.evaluate(`Boolean(document.querySelector('.base-record-detail'))`), '看板打开详情', 5000);
      await key('Escape', '关闭看板记录详情');
    }
  }
  // 看板卡片字段选择器
  if (await clickIfPresent(base, '打开看板卡片字段面板', '.base-board__config-bar button[aria-haspopup], [data-card-fields-trigger]')) {
    await run.checkpoint('看板卡片字段面板');
    await key('Escape');
  }

  // 画廊视图
  await selectTab('view-gallery', '进入卡片画廊');
  await waitFor(() => run.evaluate(`document.querySelectorAll('[data-gallery-card-row-id]').length >= 3`), '画廊加载完成', 8000);
  await run.checkpoint('卡片画廊视图');
  await clickIfPresent(base, '点击首张画廊卡片打开详情', '[data-gallery-card-row-id]');
  await waitFor(() => run.evaluate(`Boolean(document.querySelector('.base-record-detail'))`), '画廊打开详情', 5000);
  await key('Escape', '关闭画廊详情');
  if (await clickIfPresent(base, '打开画廊卡片字段面板', '.base-gallery__config-bar [data-card-fields-trigger]')) {
    await run.checkpoint('画廊卡片字段面板');
    await key('Escape');
  }
}

// 7. 任务表、记录详情任务审阅区与看板任务菜单。
async function traverseTasksAndDetail(base) {
  const { run, open, selectTab, meta, click, key } = base;
  const [, , doingId, reviewId, , , handoffId] = meta.taskRowIds;
  await open('tasks', '任务表与任务详情审核');
  await run.checkpoint('任务表网格视图');

  const openTaskDetail = async (label, rowId) => {
    const rowSel = `.base-grid__row[data-row-id="${rowId}"]`;
    await run.action(`悬停任务 ${label}`, 'hover', { selector: `${rowSel} [role="gridcell"]` });
    await click(`展开任务 ${label} 详情`, `[data-row-action="expand-detail"][data-row-id="${rowId}"]`);
    await waitFor(() => run.evaluate(`Boolean(document.querySelector('.base-record-detail'))`), `${label}详情打开`, 6000);
  };

  // 待审核任务：查看交付说明、审核记录、放大查看与还原、打开退回表单与附意见通过表单并取消
  await openTaskDetail('界面复核（待审核）', reviewId);
  await run.checkpoint('待审核任务详情面板');
  await clickIfPresent(base, '放大查看记录详情', '[data-detail-toggle-expand="true"]');
  await run.checkpoint('记录详情放大查看');
  await clickIfPresent(base, '还原记录详情大小', '[data-detail-toggle-expand="true"]');
  if (await clickIfPresent(base, '打开退回意见表单', '[data-detail-task-action="return"]')) {
    await run.checkpoint('任务详情退回意见表单');
    await clickIfPresent(base, '取消退回意见表单', '[data-detail-task-return-cancel="true"]');
  }
  if (await clickIfPresent(base, '打开附意见通过表单', '[data-detail-task-action="approve-with-note"]')) {
    await run.checkpoint('任务详情附意见通过表单');
    await clickIfPresent(base, '取消附意见通过表单', '[data-detail-task-approve-cancel="true"]');
  }
  await dismissStrayOverlays(base);
  await clickIfPresent(base, '关闭待审核任务详情', '[data-detail-close="true"]');

  // 进行中任务（已被领取）：查看领取人与对话、检查放回待办确认框并取消
  await openTaskDetail('字段校对（进行中）', doingId);
  await run.checkpoint('进行中已领取任务详情');
  if (await clickIfPresent(base, '打开放回待办确认框', '[data-detail-task-action="reclaim"]')) {
    await run.checkpoint('进行中任务放回待办确认框');
    await key('Escape', '取消放回待办');
  }
  await clickIfPresent(base, '关闭进行中任务详情', '[data-detail-close="true"]');

  // 带交接说明的任务
  await openTaskDetail('交接演练（交接说明）', handoffId);
  await run.checkpoint('带交接说明的任务详情');
  await clickIfPresent(base, '关闭交接任务详情', '[data-detail-close="true"]');

  // 任务看板视图
  await selectTab('tasks-kanban', '切到任务看板');
  await waitFor(() => run.evaluate(`document.querySelectorAll('[data-board-card-row-id]').length >= 5`), '任务看板加载', 8000);
  await run.checkpoint('任务看板六状态泳道');
  await run.action('悬停待审核任务卡', 'hover', { selector: `[data-board-card-row-id="${reviewId}"]` });
  if (await clickIfPresent(base, '打开任务看板卡片菜单', `[data-board-card-menu="${reviewId}"]`)) {
    await run.checkpoint('任务看板审核菜单');
    await key('Escape');
  }
}

// 8. Agent 改动待审阅条（上一个/下一个、展开清单、切组、隐藏项、完成审阅）。
async function traverseAgentReview(base) {
  const { run, open, selectTab } = base;
  await open('review', 'Agent 改动审阅条');
  await waitFor(() => run.evaluate(`Boolean(document.querySelector('.base-agent-review'))`), '审阅条出现', 6000);
  await run.checkpoint('Agent 待审阅条（全部视图）');

  // 切到“仅看保留”筛选视图，验证「当前视图中未显示」分区
  await selectTab('review-filtered', '切到筛选视图看隐藏改动');
  await base.waitGridReady(2);
  await clickIfPresent(base, '展开 Agent 改动清单', '.base-agent-review button[aria-expanded]');
  await run.checkpoint('Agent 审阅清单展开（含当前视图未显示）');
  await clickIfPresent(base, '点击清单中第一处改动定位', '.base-agent-review__records button.base-agent-review__entry');
  await clickIfPresent(base, '上一个改动', '.base-agent-review button[aria-label*="上一个"]');
  await clickIfPresent(base, '下一个改动', '.base-agent-review button[aria-label*="下一个"]');
  await clickIfPresent(base, '完成本组审阅', '.base-agent-review .linnya-ui-button--primary, .base-agent-review button:last-of-type');
  await run.checkpoint('完成 Agent 审阅后状态');
}

// 9. 空白表引导与项目概览中的「项目管理」页签。
async function traverseBlankAndProjectManagement(base, seed) {
  const { run, open } = base;
  await open('blank', '空白表引导');
  await run.checkpoint('空白多维表格引导页');
  await clickIfPresent(base, '从空表引导新建首行', '.base-grid__empty-guide button');
  await waitFor(() => run.evaluate(`document.querySelectorAll('.base-grid__row[data-row-id]').length >= 1`), '空白表新建首行', 5000);
  await clickIfPresent(base, '撤销空白表首行', '[data-toolbar-trigger="undo"]');

  // 项目概览 -> 项目管理页签（由 base 插件贡献）
  await run.openOverview(seed.primary.id);
  const pmTab = await clickIfPresent(base, '打开项目概览中的项目管理页签', '.project-overview [role="tab"][data-tab-id*="base"], .project-overview [role="tab"]:last-of-type');
  if (pmTab) {
    await waitFor(() => run.evaluate(`Boolean(document.querySelector('.base-management'))`), '项目管理视图加载', 6000);
    await run.checkpoint('项目管理汇总页');
    for (const tabIdx of [1, 2, 3, 4, 0]) {
      await clickIfPresent(base, `切换项目管理任务页签 #${tabIdx}`, `.base-management__status-tabs [role="tab"]:nth-of-type(${tabIdx + 1})`);
    }
  }
}

export async function exploreBaseFrontier(base, { check, seed, frontier, inventory }) {
  const { run } = base;
  const options = { catalog: new Map(inventory.map(row => [row.id, row])), frontier, check };
  run.startFrontier();
  for (const [label, exercise] of [
    ['工具条与批量操作', () => traverseToolbar(base)],
    ['全列类型单元格编辑器', () => traverseCellEditorsByType(base, options)],
    ['列头菜单与列管理', () => traverseColumnMenus(base)],
    ['行菜单与底部汇总行', () => traverseRowMenuAndSummary(base)],
    ['视图页签与 CSV 菜单', () => traverseViewTabsAndCsv(base)],
    ['看板与画廊视图控件', () => traverseBoardAndGallery(base)],
    ['任务表与任务详情审核', () => traverseTasksAndDetail(base)],
    ['Agent 改动审阅条', () => traverseAgentReview(base)],
    ['空白表引导与项目管理', () => traverseBlankAndProjectManagement(base, seed)],
  ]) {
    run.setSurface(label);
    await check(label, exercise);
    await dismissStrayOverlays(base);
  }
}

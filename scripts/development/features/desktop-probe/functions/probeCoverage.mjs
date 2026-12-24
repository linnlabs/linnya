import { passiveChatBinding } from './explorerPreconditions.mjs';

export function coverageIds(entry, scope) {
  if (entry.menuValue !== null && entry.menuValue !== undefined) {
    // 项目 UUID 只是同一个「移动到项目」能力的运行参数。
    const value = entry.menuValue.startsWith('move-to-project:') ? 'move-to-project:*' :
      entry.menuValue.replace(/\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b/giu, '<seed-item>');
    const prefix = `menu:${entry.menuArea ?? scope}:`;
    if (entry.menuArea === 'canvas-card' && /^(tag|status):.+/u.test(value)) return [prefix + value.split(':')[0] + ':*'];
    if (entry.menuArea === 'base-board-card' && value.startsWith('move:')) return [prefix + 'move:*'];
    if (entry.menuArea === 'base-column' && /^special:(currency|decimals|percentDisplay|ratingMax|ratingIcon|display|dateFormat|timeFormat|urlDisplay|colorDisplay|recurrenceDisplay)-/u.test(value)) {
      return [prefix + value.replace(/^(special:[^-]+)-.+$/u, '$1-*')];
    }
    return value.startsWith('new-document:') && entry.menuArea === 'workspace-node'
      ? [prefix + value, prefix + 'new-document:*'] : [prefix + value];
  }
  if (entry.sourceIds.length) return entry.sourceIds;
  const name = entry.name?.replace(/Probe Explore \d{3}|文档-\d+|\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b/giu, '<seed-item>');
  return [`runtime:${scope}:${entry.testId || JSON.stringify([entry.role, entry.tag, name || entry.selector, entry.listeners])}`];
}

export function createCoverageLedger(expected, scope) {
  const rows = new Map(expected.map(entry => [entry.id, { ...entry, status: 'unreached' }]));
  const loaded = new Set();
  function see(entry, scene = scope) {
    const ids = coverageIds(entry, scene);
    for (const source of entry.sourceIds) loaded.add(source.split('#')[0]);
    for (const id of ids) {
      if (!rows.has(id)) rows.set(id, {
        id, status: 'unreached', provenance: id.startsWith('menu:') ? 'menu' : id.startsWith('runtime:') ? 'runtime' : 'source',
      });
      const row = rows.get(id);
      row.seen = true;
      if (entry.visible) row.visible = true;
      if (entry.visible && entry.disabled && row.status === 'unreached') {
        row.status = 'blocked-by-precondition';
        row.reason = 'disabled-in-dom';
      }
    }
    return ids;
  }
  return {
    see,
    observedBindings(events) {
      const ids = new Set();
      for (const [id, event] of events) {
        const row = rows.get(id);
        if (!row?.file) continue;
        row.seen = true;
        loaded.add(row.file);
        // 生命周期和首次装载通知不能代替操作。保留原始事件，便于区分点击和被动挂载。
        if (scope === 'chat' && (passiveChatBinding(row) || /^on(Ready|TimelinePositionsChange|ScrollToBottomVisibilityChange|LayoutChange|LoadBeforeRequested|LoadAfterRequested)/u.test(event))) continue;
        // 画布测量浮条和报告挂载状态不会触发业务操作。
        if (scope === 'canvas' && /^on(Measure|Visible|Error|Focusout)$/u.test(event)) continue;
        // 多维表格的滚动同步、鼠标跟踪、行/格阅读投影回调不代替用户交互。
        if (scope === 'base' && /^on(Scroll|SyncViewport|Mousemove|Mouseleave|Focusin|Focusout|RowOpened|CellOpened|CacheRelationLabels|CacheAssigneeLabels|Load|Error)$/u.test(event)) continue;
        // 切页时列表会自动滚到当前页，滚动回调不代表用户动作；历史封面的 phase 只报告加载阶段。
        if (scope === 'slides' && /^on(Scroll|Phase)$/u.test(event)) continue;
        if (scope === 'editor' && /^on(RegisterDragHandle|EditorMounted|HeightChange|AutoResize|Autoresize|Load$|Loaded|Active$)/u.test(event)) continue;
        if (!/^on(Before|After|Enter|Leave|Busy|Remeasure|DisplayChange|ConversationDisplayChange|PrefetchConversations)/u.test(event)) {
          ids.add(id);
        }
      }
      return [...ids];
    },
    componentLoaded: file => loaded.add(file),
    exercise(ids, { verified = false, blocked } = {}) {
      for (const id of ids) {
        const row = rows.get(id);
        if (row.status === 'verified') continue;
        if (blocked) {
          if (row.status !== 'exercised-smoke') Object.assign(row, { status: 'blocked-by-precondition', reason: blocked });
        } else {
          Object.assign(row, { status: verified ? 'verified' : 'exercised-smoke' });
          delete row.reason;
        }
      }
    },
    rows: () => [...rows.values()].map(row => ({
      ...row, ...(row.file ? { componentLoaded: loaded.has(row.file) ? true : null } : {}),
    })).sort((first, second) => first.id.localeCompare(second.id)),
  };
}

import { sleep } from '@linnya/foundation';
import type { JsonValue } from '@app/schemas';
import type { SemanticRecordCellSource } from '@plugin/backend/semanticRecords';
import type { SemanticRecordGroupKey } from '@app/schemas/semantic-field-values';
import {
  isNumberStorageColumn,
  type BaseColumnOption,
  type BaseColumnStatistics,
  type BaseGridOperations,
  type BaseRowChange,
  type BaseRowQuery,
  type BaseRowWindowSource,
  type BaseWindowRow,
} from '@plugin/base/shared';
import type { BaseGridColumn, BaseGridTableSource } from '../features/grid';
import {
  DEFAULT_MAX_PASTE_ROWS,
  countFilterConditions,
  serializeGroupKey,
} from '../features/grid';
import {
  ASSET_URLS,
  ASSIGNEE_CATALOG,
  PRIORITY_OPTIONS,
  RELATION_CATALOG,
  STATUS_OPTIONS,
  TAG_OPTIONS,
  TITLES,
  UNAVAILABLE_RELATION_KEYS,
  computeAllTypesPresentation,
  resolveRelationGroupLabel,
} from './devAllTypesCatalog';
import {
  compareCellValuesForSort,
  extractGroupKeysForCell,
  groupKeysEqual,
  matchesAllTypesFilter,
} from './devAllTypesQuery';

export function createAllTypesDevPreset(options: {
  readonly rows: number;
  readonly delayMs: number;
  readonly boardFiveLanes?: boolean;
}) {
  const presetBaseNowMs = Date.now();
  const totalRows = Math.max(0, Math.floor(options.rows));
  const delayMs = Math.max(0, Math.floor(options.delayMs));
  const boardFiveLanes = options.boardFiveLanes === true;
  const containerId = 'sample_all_types';
  const activeStatusOptions: readonly BaseColumnOption[] = boardFiveLanes
    ? STATUS_OPTIONS.slice(0, 4)
    : STATUS_OPTIONS;
  const syntheticStatusKeys: readonly (string | null)[] = boardFiveLanes
    ? [null, 'st_todo', 'st_doing', 'st_review', 'st_done']
    : STATUS_OPTIONS.map(opt => opt.id ?? null);

  const columns: readonly BaseGridColumn[] = [
    { id: 'c0', label: '任务标题', type: 'text', width: 196, settings: { multiline: true }, tagId: 'tag_dev' },
    { id: 'c1', label: '预算', type: 'number', width: 110, tagId: 'tag_dev' },
    { id: 'c2', label: '状态', type: 'status', width: 132, options: activeStatusOptions, tagId: 'tag_dev' },
    { id: 'c3', label: '优先级', type: 'select', width: 112, options: PRIORITY_OPTIONS, tagId: 'tag_dev' },
    { id: 'c4', label: '标签', type: 'multi_select', width: 176, options: TAG_OPTIONS, tagId: 'tag_dev' },
    { id: 'c5', label: '已审核', type: 'checkbox', width: 84, tagId: 'tag_dev' },
    { id: 'c6', label: '截止日期', type: 'date', width: 126, tagId: 'tag_dev' },
    { id: 'c7', label: '评审时刻', type: 'datetime', width: 156, tagId: 'tag_dev' },
    { id: 'c8', label: '参考链接', type: 'url', width: 190, tagId: 'tag_dev' },
    { id: 'c9', label: '关联依据', type: 'relation', width: 220, targetTableId: 'targets', tagId: 'tag_dev' },
    { id: 'c10', label: '交给谁', type: 'assignee', width: 140, tagId: 'tag_dev' },
    { id: 'c11', label: '检查周期', type: 'recurrence', width: 196, tagId: 'tag_dev' },
    { id: 'c12', label: '候选图片', type: 'image', width: 132, tagId: 'tag_dev' },
    { id: 'c13', label: '合同号', type: 'autonumber', width: 112, settings: { prefix: 'HT-', digits: 4 }, tagId: 'tag_dev' },
    { id: 'c14', label: '报价', type: 'currency', width: 128, tagId: 'tag_dev' },
    { id: 'c15', label: '完成度', type: 'percent', width: 104, tagId: 'tag_dev' },
    { id: 'c16', label: '评分', type: 'rating', width: 132, tagId: 'tag_dev' },
    { id: 'c17', label: '联系电话', type: 'phone', width: 160, tagId: 'tag_dev' },
    { id: 'c18', label: '邮箱', type: 'email', width: 200, tagId: 'tag_dev' },
    { id: 'c19', label: '配色', type: 'color', width: 200, tagId: 'tag_dev' },
    { id: 'c20', label: '创建时间', type: 'created_time', width: 156, tagId: 'tag_dev' },
    { id: 'c21', label: '修改时间', type: 'modified_time', width: 156, tagId: 'tag_dev' },
    { id: 'c22', label: '修改人', type: 'modified_by', width: 140, tagId: 'tag_dev' },
  ];

  const columnIds = columns.map(c => c.id);
  const overrides = new Map<string, { version: number; cells: Record<string, JsonValue> }>();
  const listeners = new Set<(change: BaseRowChange) => void>();

  function syntheticCells(index: number): Record<string, JsonValue> {
    const statusValue = syntheticStatusKeys[index % syntheticStatusKeys.length];
    const prioOpt = PRIORITY_OPTIONS[index % PRIORITY_OPTIONS.length];
    const multiIds =
      index % 3 === 0
        ? ['tg_novel', 'tg_drama', 'tg_review']
        : index % 3 === 1
          ? ['tg_research', 'tg_review']
          : ['tg_novel'];
    const relTargets =
      index % 5 === 0
        ? [
            { kind: 'record', id: 'char_gu' },
            { kind: 'document', id: 'doc_ch3' },
          ]
        : index % 5 === 1
          ? [{ kind: 'record', id: 'char_shen' }]
          : index % 5 === 2
            ? [{ kind: 'document', id: 'doc_brief' }]
            : index % 5 === 3
              ? [{ kind: 'record', id: 'char_old' }]
              : [];
    const assignee = ASSIGNEE_CATALOG[index % ASSIGNEE_CATALOG.length].actor;
    const baseNow = presetBaseNowMs;
    const hourMs = 3_600_000;
    const schedule: JsonValue =
      index % 5 === 0
        ? {
            kind: 'schedule',
            schedule: { kind: 'daily', time: '09:00' },
            nextAt: baseNow - 48 * hourMs,
          }
        : index % 5 === 1
          ? {
              kind: 'schedule',
              schedule: { kind: 'weekdays', time: '10:00' },
              nextAt: baseNow - 2 * hourMs,
            }
          : index % 5 === 2
            ? {
                kind: 'schedule',
                schedule: { kind: 'weekly', weekdays: [1, 3], time: '10:00' },
                nextAt: baseNow + 48 * hourMs,
              }
            : index % 5 === 3
              ? {
                  kind: 'schedule',
                  schedule: { kind: 'monthly', day: 'last', time: '18:00' },
                  nextAt: baseNow + 14 * 24 * hourMs,
                }
              : null;
    const assets: JsonValue =
      index % 3 === 0
        ? {
            kind: 'assets',
            assetIds: ['asset_keyframe_1', 'asset_keyframe_2', 'asset_keyframe_3'],
            selectedAssetId: 'asset_keyframe_1',
          }
        : index % 3 === 1
          ? {
              kind: 'assets',
              assetIds: ['asset_portrait_1'],
              selectedAssetId: 'asset_portrait_1',
            }
          : null;

    const day = String((index % 28) + 1).padStart(2, '0');
    const hour = String(9 + (index % 10)).padStart(2, '0');
    return {
      c0: `${TITLES[index % TITLES.length]} #${index + 1}`,
      c1: (index + 1) * 1250.5,
      c2: statusValue,
      c3: prioOpt.id ?? null,
      c4: multiIds,
      c5: index % 2 === 0,
      c6: `2026-12-${day}`,
      c7: `2026-12-${day}T${hour}:30:00+08:00`,
      c8: `https://linnya.dev/records/${index + 1}`,
      c9: { kind: 'relation', targets: relTargets },
      c10: { kind: 'actor', actor: assignee },
      c11: schedule,
      c12: assets,
      // 七种显示列的示例：每 7 行一轮，覆盖空值、负金额、超过 100% 的百分比、没评与满分、几种颜色。
      c13: index + 1,
      c14: [12800, -12, 1234.5, null, 0.5, 99999.99, 360][index % 7],
      c15: [0.25, 1.2, null, 0, 0.756, -0.05, 1][index % 7],
      c16: [4, null, 5, 0, 3, 1, 2][index % 7],
      c17: ['+86 138 0013 8000', null, '021-6234 5678', '(415) 555-0132', null, '0755 8888 6666', '13900000000'][index % 7],
      c18: ['zhou.ning@example.com', 'lin@studio.cn', null, 'ops@linnya.dev', 'a.very.long.address@subdomain.example.org', null, 'hr@example.com'][index % 7],
      c19: ['#1F6FEB', '#1F6FEB, #F2C94C, #E5484D', null, '#FFFFFF, #111111', '#2DA44E', '#8250DF, #BF3989', null][index % 7],
      c20: `2026-12-${day}T08:00:00.000Z`,
      c21: `2026-12-${day}T${hour}:45:00.000Z`,
      c22: { kind: 'actor', actor: assignee },
    };
  }

  function rowSnapshotById(rowId: string): { version: number; cells: Record<string, JsonValue> } {
    const idx = parseIndex(rowId);
    const saved = overrides.get(rowId);
    if (idx !== null) {
      const base = syntheticCells(idx);
      return saved
        ? { version: saved.version, cells: { ...base, ...saved.cells } }
        : { version: 1, cells: base };
    }
    return saved
      ? { version: saved.version, cells: { ...saved.cells } }
      : { version: 1, cells: {} };
  }

  function parseIndex(rowId: string): number | null {
    if (!rowId.startsWith('r')) return null;
    const n = Number(rowId.slice(1));
    return Number.isSafeInteger(n) && n >= 0 && n < totalRows ? n : null;
  }

  let customOrder: string[] | null = null;
  let extraSeq = 0;
  const trashed = new Map<
    string,
    { version: number; prevIndex: number; cells: Record<string, JsonValue> }
  >();

  function ensureOrder(): string[] {
    if (!customOrder) {
      customOrder = Array.from({ length: totalRows }, (_, i) => `r${i}`);
    }
    return customOrder;
  }

  function rowExists(rowId: string): boolean {
    if (customOrder) return customOrder.includes(rowId);
    return parseIndex(rowId) !== null;
  }

  function emitChange(rowId: string, version: number): void {
    for (const listener of listeners) listener({ containerId, rowId, version });
  }

  const operations: BaseGridOperations = {
    async addRow(req) {
      if (req.containerId !== containerId) {
        return { ok: false, code: 'not_found', message: '找不到目标数据容器。' };
      }
      const order = ensureOrder();
      extraSeq += 1;
      const newRowId = `r_new_${extraSeq}`;
      const cells: Record<string, JsonValue> = {
        c0: `新建记录 #${extraSeq}`,
        ...(req.cells ?? {}),
      };
      overrides.set(newRowId, { version: 1, cells });
      if (req.afterRowId === null) {
        order.unshift(newRowId);
      } else {
        const afterIdx = order.indexOf(req.afterRowId);
        if (afterIdx >= 0) order.splice(afterIdx + 1, 0, newRowId);
        else order.push(newRowId);
      }
      dataRevision += 1;
      cachedRowIds = null;
      emitChange(newRowId, 1);
      return { ok: true, result: { rowId: newRowId, version: 1 } };
    },
    async duplicateRow(req) {
      if (req.containerId !== containerId) {
        return { ok: false, code: 'not_found', message: '找不到目标数据容器。' };
      }
      if (!rowExists(req.rowId)) {
        return { ok: false, code: 'not_found', message: '找不到目标行。' };
      }
      const snap = rowSnapshotById(req.rowId);
      if (req.expectedVersion !== snap.version) {
        return { ok: false, code: 'version_conflict', message: '行版本已变化，请刷新后再试。' };
      }
      const order = ensureOrder();
      extraSeq += 1;
      const newRowId = `r_dup_${extraSeq}`;
      overrides.set(newRowId, { version: 1, cells: { ...snap.cells } });
      const idx = order.indexOf(req.rowId);
      if (idx >= 0) order.splice(idx + 1, 0, newRowId);
      else order.push(newRowId);
      dataRevision += 1;
      cachedRowIds = null;
      emitChange(newRowId, 1);
      return { ok: true, result: { rowId: newRowId, version: 1 } };
    },
    async deleteRows(req) {
      if (req.containerId !== containerId) {
        return { ok: false, code: 'not_found', message: '找不到目标数据容器。' };
      }
      for (const target of req.rows) {
        if (!rowExists(target.rowId)) {
          return { ok: false, code: 'not_found', message: '找不到目标行。' };
        }
        if (target.expectedVersion !== rowSnapshotById(target.rowId).version) {
          return { ok: false, code: 'version_conflict', message: '行版本已变化，请刷新后再试。' };
        }
      }
      const order = ensureOrder();
      const receipts: { readonly rowId: string; readonly version: number }[] = [];
      for (const target of req.rows) {
        const snap = rowSnapshotById(target.rowId);
        const idx = order.indexOf(target.rowId);
        if (idx >= 0) order.splice(idx, 1);
        const nextVer = snap.version + 1;
        trashed.set(target.rowId, { version: nextVer, prevIndex: Math.max(0, idx), cells: snap.cells });
        overrides.delete(target.rowId);
        receipts.push({ rowId: target.rowId, version: nextVer });
      }
      dataRevision += 1;
      cachedRowIds = null;
      for (const item of receipts) emitChange(item.rowId, item.version);
      return { ok: true, result: receipts };
    },
    async deleteRow(req) {
      const batch = await operations.deleteRows!({
        containerId: req.containerId,
        rows: [{ rowId: req.rowId, expectedVersion: req.expectedVersion }],
      });
      if (!batch.ok) return batch;
      return { ok: true, result: batch.result[0] };
    },
    async restoreRows(req) {
      if (req.containerId !== containerId) {
        return { ok: false, code: 'not_found', message: '找不到目标数据容器。' };
      }
      if (req.rows.length === 0 || req.rows.length > DEFAULT_MAX_PASTE_ROWS) {
        return { ok: false, code: 'invalid_batch_size', message: '单次批量恢复限于 1 至 500 行。' };
      }
      const seen = new Set<string>();
      for (const target of req.rows) {
        if (seen.has(target.rowId)) {
          return { ok: false, code: 'invalid_input', message: '选区中有重复的行。' };
        }
        seen.add(target.rowId);
        const item = trashed.get(target.rowId);
        if (!item) {
          return { ok: false, code: 'record_unavailable', message: '目标行已不在回收站。' };
        }
      }
      const order = ensureOrder();
      const restoredVersions = new Map<string, number>();
      for (let i = req.rows.length - 1; i >= 0; i -= 1) {
        const target = req.rows[i];
        const item = trashed.get(target.rowId)!;
        order.splice(Math.min(item.prevIndex, order.length), 0, target.rowId);
        const nextVer = item.version + 1;
        trashed.delete(target.rowId);
        overrides.set(target.rowId, { version: nextVer, cells: { ...item.cells } });
        restoredVersions.set(target.rowId, nextVer);
      }
      const receipts = req.rows.map(target => ({
        rowId: target.rowId,
        version: restoredVersions.get(target.rowId)!,
      }));
      dataRevision += 1;
      cachedRowIds = null;
      for (const item of receipts) emitChange(item.rowId, item.version);
      return { ok: true, result: receipts };
    },
    async restoreRow(req) {
      const batch = await operations.restoreRows!({
        containerId: req.containerId,
        rows: [{ rowId: req.rowId, expectedVersion: req.expectedVersion }],
      });
      if (!batch.ok) return batch;
      return { ok: true, result: batch.result[0] };
    },
    async moveRows(req) {
      if (req.containerId !== containerId) {
        return { ok: false, code: 'not_found', message: '找不到目标数据容器。' };
      }
      const movingSet = new Set<string>();
      for (const target of req.rows) {
        if (movingSet.has(target.rowId) || !rowExists(target.rowId)) {
          return { ok: false, code: 'not_found', message: '找不到待移动的行。' };
        }
        movingSet.add(target.rowId);
        if (target.expectedVersion !== rowSnapshotById(target.rowId).version) {
          return { ok: false, code: 'version_conflict', message: '行版本已变化，请刷新后再试。' };
        }
      }
      const order = ensureOrder();
      const remaining = order.filter(id => !movingSet.has(id));
      const insertIdx =
        req.afterRowId === null
          ? 0
          : remaining.indexOf(req.afterRowId) >= 0
            ? remaining.indexOf(req.afterRowId) + 1
            : remaining.length;
      const movingIds = req.rows.map(r => r.rowId);
      remaining.splice(insertIdx, 0, ...movingIds);
      customOrder = remaining;
      const receipts: { readonly rowId: string; readonly version: number }[] = [];
      for (const target of req.rows) {
        const snap = rowSnapshotById(target.rowId);
        const nextVer = snap.version + 1;
        overrides.set(target.rowId, { version: nextVer, cells: snap.cells });
        receipts.push({ rowId: target.rowId, version: nextVer });
      }
      dataRevision += 1;
      cachedRowIds = null;
      for (const item of receipts) emitChange(item.rowId, item.version);
      return { ok: true, result: receipts };
    },
    async moveRow(req) {
      const batch = await operations.moveRows!({
        containerId: req.containerId,
        rows: [{ rowId: req.rowId, expectedVersion: req.expectedVersion }],
        afterRowId: req.afterRowId,
      });
      if (!batch.ok) return batch;
      return { ok: true, result: batch.result[0] };
    },
    async moveBoardCard(req) {
      if (!rowExists(req.rowId) || !columnIds.includes(req.columnId)) {
        return { ok: false, code: 'not_found', message: '找不到目标卡片。' };
      }
      const snap = rowSnapshotById(req.rowId);
      if (req.expectedVersion !== snap.version) {
        const current = snap.cells[req.columnId] ?? null;
        const matchesExpected =
          req.expectedValue !== undefined &&
          JSON.stringify(current) === JSON.stringify(req.expectedValue);
        if (!matchesExpected) {
          return { ok: false, code: 'version_conflict', message: '行版本已变化，请重新读取。' };
        }
      }
      const nextVer = snap.version + 1;
      dataRevision += 1;
      cachedRowIds = null;
      overrides.set(req.rowId, {
        version: nextVer,
        cells: { ...snap.cells, [req.columnId]: req.value },
      });
      emitChange(req.rowId, nextVer);
      return { ok: true, result: { rowId: req.rowId, version: nextVer } };
    },
    async saveViewColumns() {
      return { ok: true, result: { viewId: 'v_all_types', revision: 2 } };
    },
    async saveViewStatistics() {
      return { ok: true, result: { viewId: 'v_all_types', revision: 2 } };
    },
    async setColumnValues(request) {
      if (request.containerId !== containerId || !columnIds.includes(request.columnId)) {
        return { ok: false, code: 'not_found', message: '找不到目标数据容器或列。' };
      }
      if (request.rows.length === 0 || request.rows.length > DEFAULT_MAX_PASTE_ROWS) {
        return { ok: false, code: 'invalid_batch_size', message: '单次批量修改限于 1 至 500 行。' };
      }
      const seen = new Set<string>();
      for (const target of request.rows) {
        if (seen.has(target.rowId)) {
          return { ok: false, code: 'duplicate_row', message: '批量改值不能重复指定同一行。' };
        }
        seen.add(target.rowId);
        if (!rowExists(target.rowId)) {
          return { ok: false, code: 'not_found', message: '找不到目标行。', rowId: target.rowId };
        }
        if (target.expectedVersion !== rowSnapshotById(target.rowId).version) {
          return {
            ok: false,
            code: 'version_conflict',
            message: '行版本已变化，整批未写入。',
            rowId: target.rowId,
          };
        }
      }
      dataRevision += 1;
      cachedRowIds = null;
      const receipts: { readonly rowId: string; readonly version: number }[] = [];
      for (const target of request.rows) {
        const snap = rowSnapshotById(target.rowId);
        const nextVer = snap.version + 1;
        overrides.set(target.rowId, {
          version: nextVer,
          cells: { ...snap.cells, [request.columnId]: request.value },
        });
        receipts.push({ rowId: target.rowId, version: nextVer });
      }
      for (const item of receipts) emitChange(item.rowId, item.version);
      return { ok: true, result: receipts };
    },
    async writeCells(request) {
      const distinctRows = new Set(request.cells.map(c => c.rowId));
      if (distinctRows.size === 0 || distinctRows.size > DEFAULT_MAX_PASTE_ROWS) {
        return {
          ok: false,
          code: 'invalid_batch_size',
          message: `单次批量写入上限为 ${DEFAULT_MAX_PASTE_ROWS} 行。`,
          cells: [],
        };
      }
      const cellsByRow = new Map<string, Array<(typeof request.cells)[number]>>();
      for (const cell of request.cells) {
        const rowCells = cellsByRow.get(cell.rowId);
        if (rowCells) rowCells.push(cell);
        else cellsByRow.set(cell.rowId, [cell]);
      }
      const expectedRewrite = new Set<string>();
      for (const [rowId, rowCells] of cellsByRow) {
        if (!rowExists(rowId)) continue;
        const snap = rowSnapshotById(rowId);
        if (rowCells.every(cell => cell.expectedVersion === snap.version)) continue;
        const allExpectedMatch = rowCells.every(cell => {
          if (cell.expectedValue === undefined || !columnIds.includes(cell.columnId)) return false;
          return JSON.stringify(snap.cells[cell.columnId] ?? null) === JSON.stringify(cell.expectedValue);
        });
        if (allExpectedMatch) expectedRewrite.add(rowId);
      }
      for (const cell of request.cells) {
        if (!rowExists(cell.rowId) || !columnIds.includes(cell.columnId)) {
          return {
            ok: false,
            code: 'not_found',
            message: '找不到目标行。',
            cells: request.cells.map(c => ({
              rowId: c.rowId,
              columnId: c.columnId,
              code: c.rowId === cell.rowId && c.columnId === cell.columnId ? 'not_found' : 'rolled_back',
            })),
          };
        }
        const curVersion = rowSnapshotById(cell.rowId).version;
        if (cell.expectedVersion !== curVersion && !expectedRewrite.has(cell.rowId)) {
          return {
            ok: false,
            code: 'version_conflict',
            message: '行版本已变化，请重新读取。',
            cells: request.cells.map(c => ({
              rowId: c.rowId,
              columnId: c.columnId,
              code:
                c.rowId === cell.rowId && c.columnId === cell.columnId
                  ? 'version_conflict'
                  : 'rolled_back',
            })),
          };
        }
      }

      const nextVersions = new Map<string, number>();
      for (const cell of request.cells) {
        const snap = rowSnapshotById(cell.rowId);
        const nextVer = nextVersions.get(cell.rowId) ?? snap.version + 1;
        nextVersions.set(cell.rowId, nextVer);
        const prevCells = overrides.get(cell.rowId)?.cells ?? snap.cells;
        const cells = { ...prevCells, [cell.columnId]: cell.value };
        overrides.set(cell.rowId, { version: nextVer, cells });
      }
      dataRevision += 1;
      cachedRowIds = null;
      for (const [rowId, ver] of nextVersions) emitChange(rowId, ver);
      return {
        ok: true,
        result: request.cells.map(c => ({
          rowId: c.rowId,
          columnId: c.columnId,
          version: nextVersions.get(c.rowId)!,
          value: c.value,
        })),
      };
    },
    async createLinkedRow(request) {
      if (delayMs > 0) await sleep(delayMs);
      const snap = rowSnapshotById(request.rowId);
      if (request.expectedVersion !== snap.version) {
        return { ok: false, code: 'version_conflict', message: '来源行已变化，请刷新后重试。' };
      }
      const targetRowId = `rel_new_${++createdRelationSeq}`;
      createdRelationTargets.push({
        kind: 'record',
        id: targetRowId,
        title: request.title.trim(),
        subtitle: '需求池',
      });
      const prev = snap.cells[request.columnId];
      const prevTargets =
        prev && typeof prev === 'object' && !Array.isArray(prev) && prev.kind === 'relation' && Array.isArray(prev.targets)
          ? prev.targets
          : [];
      const nextVal: JsonValue = {
        kind: 'relation',
        targets: [...prevTargets, { kind: 'record', id: targetRowId }],
      };
      const nextVer = snap.version + 1;
      overrides.set(request.rowId, {
        version: nextVer,
        cells: { ...snap.cells, [request.columnId]: nextVal },
      });
      dataRevision += 1;
      cachedRowIds = null;
      emitChange(request.rowId, nextVer);
      return { ok: true, result: { targetRowId, version: nextVer } };
    },
  };

  let createdRelationSeq = 0;
  const createdRelationTargets: {
    readonly kind: 'record';
    readonly id: string;
    readonly title: string;
    readonly subtitle: string;
  }[] = [];

  let dataRevision = 1;
  let cachedRowIds: { key: string; rowIds: string[] } | null = null;

  function canUseFastSyntheticStatusGroup(query: BaseRowQuery): number | null {
    if (
      customOrder !== null ||
      overrides.size > 0 ||
      query.sorts.length > 0 ||
      countFilterConditions(query.filter) > 0 ||
      query.group?.columnId !== 'c2'
    ) {
      return null;
    }
    const key = query.group.key;
    if (key !== null && typeof key !== 'string') return null;
    const optIndex = syntheticStatusKeys.indexOf(key);
    return optIndex >= 0 ? optIndex : null;
  }

  function resolveFilteredRowIds(query: BaseRowQuery): string[] | null {
    const hasFilter = countFilterConditions(query.filter) > 0;
    if (!hasFilter && query.sorts.length === 0 && !query.group) return customOrder;
    const cacheKey = JSON.stringify([dataRevision, query.filter, query.sorts, query.group]);
    if (cachedRowIds?.key === cacheKey) return cachedRowIds.rowIds;

    const baseIds = customOrder ?? Array.from({ length: totalRows }, (_, i) => `r${i}`);
    const matched: string[] = [];
    for (const rowId of baseIds) {
      const cells = rowSnapshotById(rowId).cells;
      if (hasFilter && !matchesAllTypesFilter(cells, query.filter)) continue;
      if (query.group) {
        const keys = extractGroupKeysForCell(
          cells[query.group.columnId],
          query.group.columnId === 'c9' ? UNAVAILABLE_RELATION_KEYS : undefined
        );
        if (!keys.some(k => groupKeysEqual(k, query.group!.key))) continue;
      }
      matched.push(rowId);
    }
    if (query.sorts.length > 0) {
      const posMap = new Map(baseIds.map((id, idx) => [id, idx]));
      matched.sort((idA, idB) => {
        const ca = rowSnapshotById(idA).cells;
        const cb = rowSnapshotById(idB).cells;
        for (const s of query.sorts) {
          const cmp = compareCellValuesForSort(ca[s.columnId], cb[s.columnId], s.direction);
          if (cmp !== 0) return cmp;
        }
        return (posMap.get(idA) ?? 0) - (posMap.get(idB) ?? 0);
      });
    }
    cachedRowIds = { key: cacheKey, rowIds: matched };
    return matched;
  }

  function computeDevSources(
    index: number,
    reqColumnIds: readonly string[]
  ): Readonly<Record<string, SemanticRecordCellSource | null>> {
    const out: Record<string, SemanticRecordCellSource | null> = {};
    for (const id of reqColumnIds) {
      if (id === 'c0') {
        out[id] = { kind: 'user' };
      } else if (id === 'c1') {
        out[id] = { kind: 'run', runId: `run_import_${(index % 3) + 1}` };
      } else if (id === 'c2') {
        out[id] = {
          kind: 'generation',
          batchId: 'batch_01',
          settingsRevision: 1,
          inputRevision: 2,
          modelId: 'linnya-writer',
        };
      } else {
        out[id] = null;
      }
    }
    return out;
  }

  function projectWindowRow(rowId: string, reqColumnIds: readonly string[]): BaseWindowRow {
    const snap = rowSnapshotById(rowId);
    const projectedCells: Record<string, JsonValue> = {};
    for (const id of reqColumnIds) {
      projectedCells[id] = snap.cells[id] ?? null;
    }
    const sourceIndex = parseIndex(rowId) ?? 0;
    return {
      rowId,
      version: snap.version,
      cells: projectedCells,
      sources: computeDevSources(sourceIndex, reqColumnIds),
      presentation: computeAllTypesPresentation(snap.cells),
    };
  }

  const source: BaseRowWindowSource = {
    layoutTarget: { viewId: 'v_all_types', expectedLayoutRevision: 1 },
    operations,
    async statistics(query) {
      if (delayMs > 0) await sleep(delayMs);
      const filtered = resolveFilteredRowIds({ ...query, sorts: [], group: undefined });
      const count = filtered ? filtered.length : totalRows;
      const statsByCol: Record<string, BaseColumnStatistics> = {};
      for (const col of columns) {
        let filled = 0;
        let sum = 0;
        let min = Infinity;
        let max = -Infinity;
        let numericCount = 0;
        for (let i = 0; i < count; i += 1) {
          const rowId = filtered ? filtered[i] : `r${i}`;
          const val = rowSnapshotById(rowId).cells[col.id];
          if (val !== null && val !== undefined && val !== '') {
            filled += 1;
            if (isNumberStorageColumn(col.type) && typeof val === 'number') {
              sum += val;
              if (val < min) min = val;
              if (val > max) max = val;
              numericCount += 1;
            }
          }
        }
        statsByCol[col.id] = {
          filled,
          unfilled: count - filled,
          ...(isNumberStorageColumn(col.type)
            ? {
                numeric: {
                  sum,
                  average: numericCount > 0 ? sum / numericCount : null,
                  min: numericCount > 0 ? min : null,
                  max: numericCount > 0 ? max : null,
                },
              }
            : {}),
        };
      }
      return { count, columns: statsByCol };
    },
    async readBacklinks(_containerId, rowId) {
      if (delayMs > 0) await sleep(delayMs);
      if (!rowId) return [];
      const idx = parseIndex(rowId);
      if (idx === null) return [];
      const links: { readonly id: string; readonly fieldId: string }[] = [];
      if (idx + 1 < totalRows) links.push({ id: `r${idx + 1}`, fieldId: 'c9' });
      if (idx + 3 < totalRows) links.push({ id: `r${idx + 3}`, fieldId: 'c9' });
      return links;
    },
    async groups(query, columnId) {
      if (delayMs > 0) await sleep(delayMs);
      const version = { dataRevision, definitionRevision: 1, orderRevision: 1 };
      // O(1) 快速路径：海量行按状态列分组且无筛选与改动时直接按模算计数，支持 10 万行分组与看板压测。
      if (
        customOrder === null &&
        columnId === 'c2' &&
        overrides.size === 0 &&
        countFilterConditions(query.filter) === 0
      ) {
        const stride = syntheticStatusKeys.length;
        const groups = syntheticStatusKeys
          .map((key, idx) => ({
            key,
            count: totalRows > idx ? Math.floor((totalRows - 1 - idx) / stride) + 1 : 0,
          }))
          .filter(g => g.count > 0);
        return { groups, version };
      }
      const bucketMap = new Map<
        string,
        { key: SemanticRecordGroupKey; count: number; label?: string }
      >();
      const hasFilter = countFilterConditions(query.filter) > 0;
      const unavailableSet = columnId === 'c9' ? UNAVAILABLE_RELATION_KEYS : undefined;
      const baseIds = customOrder ?? Array.from({ length: totalRows }, (_, i) => `r${i}`);
      for (const rowId of baseIds) {
        const cells = rowSnapshotById(rowId).cells;
        if (hasFilter && !matchesAllTypesFilter(cells, query.filter)) continue;
        for (const key of extractGroupKeysForCell(cells[columnId], unavailableSet)) {
          const keyId = serializeGroupKey(key);
          const existing = bucketMap.get(keyId);
          if (existing) {
            existing.count += 1;
          } else {
            const label = columnId === 'c9' ? resolveRelationGroupLabel(key) : undefined;
            bucketMap.set(keyId, { key, count: 1, ...(label ? { label } : {}) });
          }
        }
      }
      const groups = Array.from(bucketMap.values());
      return { groups, version };
    },
    async find(query, search) {
      if (delayMs > 0) await sleep(delayMs);
      const folded = search.text.trim().normalize('NFKC').toLowerCase();
      const version = { dataRevision, definitionRevision: 1, orderRevision: 1 };
      if (!folded || search.columnIds.length === 0) return { indices: [], version };

      const fastGroupOpt = canUseFastSyntheticStatusGroup(query);
      const filtered = fastGroupOpt !== null ? null : resolveFilteredRowIds(query);
      const stride = syntheticStatusKeys.length;
      const total =
        fastGroupOpt !== null
          ? totalRows > fastGroupOpt
            ? Math.floor((totalRows - 1 - fastGroupOpt) / stride) + 1
            : 0
          : filtered
            ? filtered.length
            : totalRows;

      const hits: number[] = [];
      for (let pos = Math.max(0, search.fromIndex); pos < total && hits.length < search.limit; pos += 1) {
        const rowId =
          fastGroupOpt !== null
            ? `r${pos * stride + fastGroupOpt}`
            : filtered
              ? filtered[pos]
              : `r${pos}`;
        const cells = rowSnapshotById(rowId).cells;
        const matched = search.columnIds.some(colId => {
          const val = cells[colId];
          return typeof val === 'string' && val.normalize('NFKC').toLowerCase().includes(folded);
        });
        if (matched) hits.push(pos);
      }
      return { indices: hits, version };
    },
    async readWindow(query) {
      if (delayMs > 0) await sleep(delayMs);
      const fastGroupOpt = canUseFastSyntheticStatusGroup(query);
      if (fastGroupOpt !== null) {
        const stride = syntheticStatusKeys.length;
        const groupTotal =
          totalRows > fastGroupOpt
            ? Math.floor((totalRows - 1 - fastGroupOpt) / stride) + 1
            : 0;
        const start =
          query.window.kind === 'range'
            ? Math.min(groupTotal, query.window.start)
            : Math.min(groupTotal, Number(query.window.after) || 0);
        const rows: BaseWindowRow[] = [];
        for (let pos = start; pos < Math.min(groupTotal, start + query.window.limit); pos += 1) {
          rows.push(projectWindowRow(`r${pos * stride + fastGroupOpt}`, query.columnIds));
        }
        const nextCursor = start + rows.length < groupTotal ? String(start + rows.length) : null;
        return { start, rows, nextCursor };
      }

      const filtered = resolveFilteredRowIds(query);
      const total = filtered ? filtered.length : totalRows;
      const start =
        query.window.kind === 'range'
          ? Math.min(total, query.window.start)
          : Math.min(total, Number(query.window.after) || 0);
      const rows: BaseWindowRow[] = [];
      for (let pos = start; pos < Math.min(total, start + query.window.limit); pos += 1) {
        rows.push(projectWindowRow(filtered ? filtered[pos] : `r${pos}`, query.columnIds));
      }
      const nextCursor = start + rows.length < total ? String(start + rows.length) : null;
      return { start, rows, nextCursor };
    },
    async count(query) {
      const fastGroupOpt = canUseFastSyntheticStatusGroup(query);
      if (fastGroupOpt !== null) {
        const stride = syntheticStatusKeys.length;
        return totalRows > fastGroupOpt
          ? Math.floor((totalRows - 1 - fastGroupOpt) / stride) + 1
          : 0;
      }
      const filtered = resolveFilteredRowIds(query);
      return filtered ? filtered.length : totalRows;
    },
    async locate(query, rowId) {
      if (!rowExists(rowId)) return null;
      const fastGroupOpt = canUseFastSyntheticStatusGroup(query);
      if (fastGroupOpt !== null) {
        const rawIdx = parseIndex(rowId);
        if (rawIdx === null) return null;
        const stride = syntheticStatusKeys.length;
        return rawIdx % stride === fastGroupOpt
          ? Math.floor(rawIdx / stride)
          : null;
      }
      const filtered = resolveFilteredRowIds(query);
      if (!filtered) return parseIndex(rowId);
      const pos = filtered.indexOf(rowId);
      return pos >= 0 ? pos : null;
    },
    subscribe(_id, listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async writeCell(req) {
      if (!rowExists(req.rowId) || !columnIds.includes(req.columnId)) {
        return { ok: false, code: 'not_found', message: '找不到目标单元格。' };
      }
      const snap = rowSnapshotById(req.rowId);
      if (
        req.expectedVersion !== snap.version &&
        JSON.stringify(snap.cells[req.columnId] ?? null) !== JSON.stringify(req.expectedValue)
      ) {
        return { ok: false, code: 'version_conflict', message: '行版本已变化，请重新读取。' };
      }
      const nextVer = snap.version + 1;
      dataRevision += 1;
      cachedRowIds = null;
      overrides.set(req.rowId, {
        version: nextVer,
        cells: { ...snap.cells, [req.columnId]: req.value },
      });
      emitChange(req.rowId, nextVer);
      return { ok: true, result: { rowId: req.rowId, columnId: req.columnId, version: nextVer } };
    },
  };

  const uploadedAssetUrls = new Map<string, string>();
  let uploadedAssetSeq = 0;

  async function readFileAsDataUrl(file: File): Promise<string> {
    if (typeof FileReader !== 'undefined') {
      return new Promise<string>(resolve => {
        const reader = new FileReader();
        reader.onload = () =>
          resolve(typeof reader.result === 'string' ? reader.result : ASSET_URLS.asset_keyframe_1);
        reader.onerror = () => resolve(ASSET_URLS.asset_keyframe_1);
        reader.readAsDataURL(file);
      });
    }
    return ASSET_URLS.asset_keyframe_1;
  }

  const table: BaseGridTableSource = {
    source,
    containerId,
    columnIds,
    sorts: [],
    searchRelationTargets: async ({ query }) => {
      const catalog = [...RELATION_CATALOG, ...createdRelationTargets];
      const folded = query.trim().toLowerCase();
      return folded
        ? catalog.filter(
            item =>
              item.title.toLowerCase().includes(folded) ||
              (item.subtitle?.toLowerCase().includes(folded) ?? false)
          )
        : catalog;
    },
    listRelationTargetTables: async () => [{ id: 'targets', name: '需求池' }],
    listAssigneeCandidates: async () => ASSIGNEE_CATALOG,
    resolveAssetUrl: assetId => uploadedAssetUrls.get(assetId) ?? ASSET_URLS[assetId] ?? null,
    listProjectImageAssets: async ({ query }) => {
      const folded = query.trim().toLowerCase();
      const allIds = [...Object.keys(ASSET_URLS), ...uploadedAssetUrls.keys()];
      const all = allIds.map(assetId => ({
        assetId,
        label: assetId.replace(/^asset_/, '').replace(/_/g, ' '),
      }));
      return folded
        ? all.filter(
            item =>
              item.assetId.toLowerCase().includes(folded) ||
              item.label.toLowerCase().includes(folded)
          )
        : all;
    },
    pickImageAssets: async ({ existingAssetIds }) => {
      const next = Object.keys(ASSET_URLS).find(id => !existingAssetIds.includes(id));
      return next ? [next] : ['asset_keyframe_1'];
    },
    uploadImageFiles: async ({ files }) => {
      const ids: string[] = [];
      for (const file of files) {
        uploadedAssetSeq += 1;
        const id = `asset_upload_${uploadedAssetSeq}`;
        uploadedAssetUrls.set(id, await readFileAsDataUrl(file));
        ids.push(id);
      }
      return ids;
    },
    openExternalUrl: () => {},
  };

  return { table, columns, columnIds, source, containerId };
}

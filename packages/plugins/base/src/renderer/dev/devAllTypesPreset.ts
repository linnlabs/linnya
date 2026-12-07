import { sleep } from '@linnya/foundation';
import type { JsonValue } from '@app/schemas';
import type { SemanticRecordCellSource } from '@plugin/backend/semanticRecords';
import type { SemanticRecordGroupKey } from '@app/schemas/semantic-field-values';
import type {
  BaseColumnOption,
  BaseGridOperations,
  BaseRowChange,
  BaseRowQuery,
  BaseRowWindowSource,
  BaseWindowRow,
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
    { id: 'c0', label: '任务标题', type: 'text', width: 196, multiline: true, tagId: 'tag_dev' },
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
    };
  }

  function rowSnapshot(index: number): { version: number; cells: Record<string, JsonValue> } {
    const rowId = `r${index}`;
    const base = syntheticCells(index);
    const saved = overrides.get(rowId);
    return saved
      ? { version: saved.version, cells: { ...base, ...saved.cells } }
      : { version: 1, cells: base };
  }

  function parseIndex(rowId: string): number | null {
    if (!rowId.startsWith('r')) return null;
    const n = Number(rowId.slice(1));
    return Number.isSafeInteger(n) && n >= 0 && n < totalRows ? n : null;
  }

  function emitChange(rowId: string, version: number): void {
    for (const listener of listeners) listener({ containerId, rowId, version });
  }

  const operations: BaseGridOperations = {
    async addRow() {
      return { ok: false, code: 'unsupported', message: 'allTypes 演示夹具不支持新增行。' };
    },
    async deleteRow() {
      return { ok: false, code: 'unsupported', message: 'allTypes 演示夹具不支持删除行。' };
    },
    async moveRow() {
      return { ok: false, code: 'unsupported', message: 'allTypes 演示夹具不支持拖行。' };
    },
    async moveBoardCard(req) {
      const idx = parseIndex(req.rowId);
      if (idx === null || !columnIds.includes(req.columnId)) {
        return { ok: false, code: 'not_found', message: '找不到目标卡片。' };
      }
      const prev = overrides.get(req.rowId);
      const curVersion = prev?.version ?? 1;
      if (req.expectedVersion !== curVersion) {
        return { ok: false, code: 'version_conflict', message: '行版本已变化，请重新读取。' };
      }
      const nextVer = curVersion + 1;
      dataRevision += 1;
      cachedIndices = null;
      overrides.set(req.rowId, {
        version: nextVer,
        cells: { ...(prev?.cells ?? {}), [req.columnId]: req.value },
      });
      emitChange(req.rowId, nextVer);
      return { ok: true, result: { rowId: req.rowId, version: nextVer } };
    },
    async saveViewColumns() {
      return { ok: true, result: { viewId: 'v_all_types', revision: 2 } };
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
      for (const cell of request.cells) {
        const idx = parseIndex(cell.rowId);
        if (idx === null) {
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
        const curVersion = overrides.get(cell.rowId)?.version ?? 1;
        if (cell.expectedVersion !== curVersion) {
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
        const prev = overrides.get(cell.rowId);
        const nextVer = nextVersions.get(cell.rowId) ?? (prev?.version ?? 1) + 1;
        nextVersions.set(cell.rowId, nextVer);
        const cells = { ...(prev?.cells ?? {}), [cell.columnId]: cell.value };
        overrides.set(cell.rowId, { version: nextVer, cells });
      }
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
  };

  let dataRevision = 1;
  let cachedIndices: { key: string; indices: number[] } | null = null;

  function canUseFastSyntheticStatusGroup(query: BaseRowQuery): number | null {
    if (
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

  function resolveFilteredIndices(query: BaseRowQuery): number[] | null {
    const hasFilter = countFilterConditions(query.filter) > 0;
    if (!hasFilter && query.sorts.length === 0 && !query.group) return null;
    const cacheKey = JSON.stringify([dataRevision, query.filter, query.sorts, query.group]);
    if (cachedIndices?.key === cacheKey) return cachedIndices.indices;

    const matched: number[] = [];
    for (let i = 0; i < totalRows; i += 1) {
      const cells = rowSnapshot(i).cells;
      if (hasFilter && !matchesAllTypesFilter(cells, query.filter)) continue;
      if (query.group) {
        const keys = extractGroupKeysForCell(
          cells[query.group.columnId],
          query.group.columnId === 'c9' ? UNAVAILABLE_RELATION_KEYS : undefined
        );
        if (!keys.some(k => groupKeysEqual(k, query.group!.key))) continue;
      }
      matched.push(i);
    }
    if (query.sorts.length > 0) {
      matched.sort((ia, ib) => {
        const ca = rowSnapshot(ia).cells;
        const cb = rowSnapshot(ib).cells;
        for (const s of query.sorts) {
          const cmp = compareCellValuesForSort(ca[s.columnId], cb[s.columnId], s.direction);
          if (cmp !== 0) return cmp;
        }
        return ia - ib;
      });
    }
    cachedIndices = { key: cacheKey, indices: matched };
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

  function projectWindowRow(index: number, reqColumnIds: readonly string[]): BaseWindowRow {
    const snap = rowSnapshot(index);
    const projectedCells: Record<string, JsonValue> = {};
    for (const id of reqColumnIds) {
      projectedCells[id] = snap.cells[id] ?? null;
    }
    return {
      rowId: `r${index}`,
      version: snap.version,
      cells: projectedCells,
      sources: computeDevSources(index, reqColumnIds),
      presentation: computeAllTypesPresentation(snap.cells),
    };
  }

  const source: BaseRowWindowSource = {
    layoutTarget: { viewId: 'v_all_types', expectedLayoutRevision: 1 },
    operations,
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
      if (columnId === 'c2' && overrides.size === 0 && countFilterConditions(query.filter) === 0) {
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
      for (let i = 0; i < totalRows; i += 1) {
        const cells = rowSnapshot(i).cells;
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
      const filtered = fastGroupOpt !== null ? null : resolveFilteredIndices(query);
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
        const rawIdx =
          fastGroupOpt !== null ? pos * stride + fastGroupOpt : filtered ? filtered[pos] : pos;
        const cells = rowSnapshot(rawIdx).cells;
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
          rows.push(projectWindowRow(pos * stride + fastGroupOpt, query.columnIds));
        }
        const nextCursor = start + rows.length < groupTotal ? String(start + rows.length) : null;
        return { start, rows, nextCursor };
      }

      const filtered = resolveFilteredIndices(query);
      const total = filtered ? filtered.length : totalRows;
      const start =
        query.window.kind === 'range'
          ? Math.min(total, query.window.start)
          : Math.min(total, Number(query.window.after) || 0);
      const rows: BaseWindowRow[] = [];
      for (let pos = start; pos < Math.min(total, start + query.window.limit); pos += 1) {
        rows.push(projectWindowRow(filtered ? filtered[pos] : pos, query.columnIds));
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
      const filtered = resolveFilteredIndices(query);
      return filtered ? filtered.length : totalRows;
    },
    async locate(query, rowId) {
      const rawIdx = parseIndex(rowId);
      if (rawIdx === null) return null;
      const fastGroupOpt = canUseFastSyntheticStatusGroup(query);
      if (fastGroupOpt !== null) {
        const stride = syntheticStatusKeys.length;
        return rawIdx % stride === fastGroupOpt
          ? Math.floor(rawIdx / stride)
          : null;
      }
      const filtered = resolveFilteredIndices(query);
      if (!filtered) return rawIdx;
      const pos = filtered.indexOf(rawIdx);
      return pos >= 0 ? pos : null;
    },
    subscribe(_id, listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async writeCell(req) {
      const idx = parseIndex(req.rowId);
      if (idx === null || !columnIds.includes(req.columnId)) {
        return { ok: false, code: 'not_found', message: '找不到目标单元格。' };
      }
      const prev = overrides.get(req.rowId);
      const curVersion = prev?.version ?? 1;
      if (req.expectedVersion !== curVersion) {
        return { ok: false, code: 'version_conflict', message: '行版本已变化，请重新读取。' };
      }
      const nextVer = curVersion + 1;
      dataRevision += 1;
      cachedIndices = null;
      overrides.set(req.rowId, {
        version: nextVer,
        cells: { ...(prev?.cells ?? {}), [req.columnId]: req.value },
      });
      emitChange(req.rowId, nextVer);
      return { ok: true, result: { rowId: req.rowId, columnId: req.columnId, version: nextVer } };
    },
  };

  const table: BaseGridTableSource = {
    source,
    containerId,
    columnIds,
    sorts: [],
    searchRelationTargets: async ({ query }) => {
      const folded = query.trim().toLowerCase();
      return folded
        ? RELATION_CATALOG.filter(
            item =>
              item.title.toLowerCase().includes(folded) ||
              (item.subtitle?.toLowerCase().includes(folded) ?? false)
          )
        : RELATION_CATALOG;
    },
    listAssigneeCandidates: async () => ASSIGNEE_CATALOG,
    resolveAssetUrl: assetId => ASSET_URLS[assetId] ?? null,
    listProjectImageAssets: async ({ query }) => {
      const folded = query.trim().toLowerCase();
      const all = Object.keys(ASSET_URLS).map(assetId => ({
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
    openExternalUrl: () => {},
  };

  return { table, columns, columnIds, source, containerId };
}

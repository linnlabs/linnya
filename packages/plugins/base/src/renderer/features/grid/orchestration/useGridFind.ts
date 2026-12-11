import { buildViewRowQuery } from '../../rowWindowTransport/buildViewRowQuery';
import type { SemanticRecordWindowVersion } from '@plugin/backend/semanticRecords';
import type { BaseRowQuery, BaseRowWindowSource, BaseSort, BaseView } from '@plugin/base/shared';
import { computed, onScopeDispose, shallowRef, watch, type ComputedRef, type Ref } from 'vue';
import type { BaseGridColumn } from '../definitions/gridTypes';
import type { GridGroupSection } from '../functions/gridGrouping';
import { isColumnFindable } from '../functions/gridViewQuery';

const FIND_PAGE_LIMIT = 200;
const FIND_MAX_COLLECTED = 2_000;

export interface GridFindMatch {
  readonly groupKeyId: string | null;
  readonly rowIndexInGroup: number;
}

export interface GridFindToolbarState {
  readonly open: boolean;
  readonly query: string;
  readonly loading: boolean;
  readonly matchCount: number;
  readonly hasMore: boolean;
  readonly activeIndex: number;
  readonly activeFlatRowIndex: number | null;
  readonly unavailable: boolean;
  /** 每次显式触发打开/聚焦查找条时递增，驱动工具条聚焦输入框。 */
  readonly focusNonce?: number;
}

export interface GridFindOptions {
  readonly source: Ref<BaseRowWindowSource>;
  readonly containerId: Ref<string>;
  readonly filter: Ref<BaseView['filter'] | undefined>;
  readonly sorts: Ref<readonly BaseSort[]>;
  readonly resolvedColumns: ComputedRef<readonly BaseGridColumn[]>;
  readonly isGrouped: ComputedRef<boolean>;
  readonly groupColumnId: ComputedRef<string | undefined>;
  readonly groupSections: ComputedRef<readonly GridGroupSection[]>;
  readonly expandGroup: (keyId: string) => void;
  readonly scrollToFlatRow: (flatRowIndex: number) => void;
  readonly onJumpToMatch?: (match: GridFindMatch) => void;
}

function sameVersion(
  a: SemanticRecordWindowVersion | null,
  b: SemanticRecordWindowVersion
): boolean {
  return (
    a !== null &&
    a.dataRevision === b.dataRevision &&
    a.definitionRevision === b.definitionRevision &&
    a.orderRevision === b.orderRevision
  );
}

/**
 * 编排表内查找：调用 `source.find` 仅检索文本/网址列，维护命中计数与上下跳转，
 * 水位变化时从头重查，分组模式下自动展开目标分组并定位到对应扁平行。
 */
export function useGridFind(options: GridFindOptions) {
  const open = shallowRef(false);
  const queryText = shallowRef('');
  const loading = shallowRef(false);
  const matches = shallowRef<readonly GridFindMatch[]>([]);
  const hasMore = shallowRef(false);
  const activeIndex = shallowRef(-1);
  const focusNonce = shallowRef(0);

  let searchGeneration = 0;

  const findableColumnIds = computed(() =>
    options.resolvedColumns.value.filter(col => isColumnFindable(col.type)).map(col => col.id)
  );

  const unavailable = computed(() => !options.source.value.find);

  function resolveMatchFlatIndex(match: GridFindMatch | undefined): number | null {
    if (!match) return null;
    if (!options.isGrouped.value || match.groupKeyId === null) {
      return match.rowIndexInGroup;
    }
    const section = options.groupSections.value.find(s => s.keyId === match.groupKeyId);
    if (!section || section.collapsed) return null;
    return section.firstDataFlatIndex + match.rowIndexInGroup;
  }

  const activeMatch = computed<GridFindMatch | null>(() => {
    if (activeIndex.value < 0 || activeIndex.value >= matches.value.length) return null;
    return matches.value[activeIndex.value] ?? null;
  });

  const activeFlatRowIndex = computed<number | null>(() =>
    resolveMatchFlatIndex(activeMatch.value ?? undefined)
  );

  const state = computed<GridFindToolbarState>(() => ({
    open: open.value,
    query: queryText.value,
    loading: loading.value,
    matchCount: matches.value.length,
    hasMore: hasMore.value,
    activeIndex: activeIndex.value,
    activeFlatRowIndex: activeFlatRowIndex.value,
    unavailable: unavailable.value,
    focusNonce: focusNonce.value,
  }));

  const rowQuery = computed(() => buildViewRowQuery({ containerId: options.containerId.value, filter: options.filter.value, sorts: options.sorts.value }));

  async function collectHitsForQuery(
    findFn: NonNullable<BaseRowWindowSource['find']>,
    query: BaseRowQuery,
    text: string,
    columnIds: readonly string[],
    groupKeyId: string | null,
    budget: number,
    myGen: number
  ): Promise<{ readonly items: GridFindMatch[]; readonly truncated: boolean } | null> {
    let fromIndex = 0;
    let watermark: SemanticRecordWindowVersion | null = null;
    let restarts = 0;
    const items: GridFindMatch[] = [];

    while (items.length < budget) {
      const remaining = Math.min(FIND_PAGE_LIMIT, budget - items.length);
      const page = await findFn(query, { columnIds, text, fromIndex, limit: remaining });
      if (myGen !== searchGeneration) return null;

      if (watermark && !sameVersion(watermark, page.version)) {
        // 水位变化后按合同从头重查，避免页间错位或遗漏。
        restarts += 1;
        if (restarts > 2) break;
        items.length = 0;
        fromIndex = 0;
        watermark = page.version;
        continue;
      }
      watermark = page.version;

      for (const rowIndex of page.indices) {
        items.push({ groupKeyId, rowIndexInGroup: rowIndex });
      }
      if (page.indices.length < remaining) {
        return { items, truncated: false };
      }
      fromIndex = page.indices[page.indices.length - 1] + 1;
    }
    return { items, truncated: true };
  }

  function jumpToMatchAt(index: number): void {
    const match = matches.value[index];
    if (!match) return;
    activeIndex.value = index;
    if (options.isGrouped.value && match.groupKeyId !== null) {
      options.expandGroup(match.groupKeyId);
    }
    const flatIdx = resolveMatchFlatIndex(match);
    if (flatIdx !== null) {
      options.scrollToFlatRow(flatIdx);
    }
    options.onJumpToMatch?.(match);
  }

  async function runSearch(): Promise<void> {
    const myGen = ++searchGeneration;
    const text = queryText.value.trim();
    const findFn = options.source.value.find;
    const colIds = findableColumnIds.value;

    if (!open.value || !text || !findFn || colIds.length === 0) {
      matches.value = [];
      hasMore.value = false;
      activeIndex.value = -1;
      loading.value = false;
      return;
    }

    loading.value = true;
    try {
      const baseQuery = rowQuery.value;
      const collected: GridFindMatch[] = [];
      let truncated = false;

      if (options.isGrouped.value && options.groupColumnId.value) {
        const colId = options.groupColumnId.value;
        for (const section of options.groupSections.value) {
          const budget = FIND_MAX_COLLECTED - collected.length;
          if (budget <= 0) {
            truncated = true;
            break;
          }
          const res = await collectHitsForQuery(
            findFn,
            { ...baseQuery, group: { columnId: colId, key: section.key } },
            text,
            colIds,
            section.keyId,
            budget,
            myGen
          );
          if (!res) return;
          collected.push(...res.items);
          if (res.truncated) {
            truncated = true;
            break;
          }
        }
      } else {
        const res = await collectHitsForQuery(
          findFn,
          baseQuery,
          text,
          colIds,
          null,
          FIND_MAX_COLLECTED,
          myGen
        );
        if (!res) return;
        collected.push(...res.items);
        truncated = res.truncated;
      }

      if (myGen !== searchGeneration) return;
      matches.value = collected;
      hasMore.value = truncated;
      if (collected.length > 0) {
        jumpToMatchAt(0);
      } else {
        activeIndex.value = -1;
      }
    } finally {
      if (myGen === searchGeneration) loading.value = false;
    }
  }

  function openFind(): void {
    if (unavailable.value) return;
    open.value = true;
    focusNonce.value += 1;
    if (queryText.value.trim()) void runSearch();
  }

  function closeFind(): void {
    searchGeneration += 1;
    open.value = false;
    queryText.value = '';
    matches.value = [];
    hasMore.value = false;
    activeIndex.value = -1;
    loading.value = false;
  }

  function setQuery(text: string): void {
    open.value = true;
    queryText.value = text;
    void runSearch();
  }

  function nextMatch(): void {
    if (matches.value.length === 0) return;
    const next = (activeIndex.value + 1) % matches.value.length;
    jumpToMatchAt(next);
  }

  function prevMatch(): void {
    if (matches.value.length === 0) return;
    const prev = (activeIndex.value - 1 + matches.value.length) % matches.value.length;
    jumpToMatchAt(prev);
  }

  const querySignature = computed(() =>
    JSON.stringify([
      options.containerId.value,
      options.filter.value ?? null,
      options.sorts.value,
      options.groupColumnId.value ?? null,
      options.isGrouped.value
        ? options.groupSections.value.map(s => `${s.keyId}:${s.count}`)
        : null,
    ])
  );

  watch(
    [options.source, querySignature],
    () => {
      if (open.value && queryText.value.trim()) {
        void runSearch();
      }
    }
  );

  onScopeDispose(() => {
    searchGeneration += 1;
  });

  return {
    state,
    activeMatch,
    openFind,
    closeFind,
    setQuery,
    nextMatch,
    prevMatch,
  };
}

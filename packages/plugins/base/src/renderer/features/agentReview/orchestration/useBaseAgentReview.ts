import { useFrameBatch } from '@linnya/renderer-ui';
import { computed, onMounted, provide, shallowRef, watch } from 'vue';
import {
  REVIEW_PAGE_SIZE,
  type BaseAgentGroupSummary,
  type BaseAgentRecord,
  type BaseAgentReviewPort,
} from '../../../../shared/features/agentReview/messages';
import {
  agentReviewMarkerKey,
  type BaseReviewTarget,
  type BaseReviewView,
} from '../definitions/agentReview';
import {
  groupTargetCount,
  projectReviewRecords,
  reviewTargets,
  targetIndex,
} from '../functions/projectAgentReview';

export function useBaseAgentReview(options: {
  containerId: () => string | undefined;
  port: () => BaseAgentReviewPort | undefined;
  recordRevision: () => number | undefined;
  view: () => BaseReviewView | undefined;
  reveal: (target: BaseReviewTarget) => Promise<'viewed' | 'detail' | 'blocked' | 'unavailable'>;
}) {
  const groups = shallowRef<readonly BaseAgentGroupSummary[]>([]);
  const records = shallowRef<readonly BaseAgentRecord[]>([]);
  const recordOffset = shallowRef(0);
  const markerRows = shallowRef<ReadonlyMap<string, BaseAgentRecord | undefined>>(new Map());
  const pendingMarkers = new Set<string>();
  const loadingMarkers = new Set<string>();
  let markerVersion = 0;
  let pageRequest = 0;
  const activeId = shallowRef<string>();
  const focus = shallowRef<BaseReviewTarget | null>(null);
  const busy = shallowRef(false);
  const error = shallowRef<
    'loadFailed' | 'updateFailed' | 'newWrites' | 'orderFailed' | 'targetUnavailable' | null
  >(null);
  const orderedRowIds = shallowRef<readonly string[] | null>(null);
  const active = computed(() => groups.value.find(group => group.id === activeId.value));
  const orderingKey = computed(() =>
    JSON.stringify({ query: options.view()?.query, groups: options.view()?.groups })
  );
  const lists = computed(() =>
    projectReviewRecords(
      records.value,
      orderedRowIds.value ?? [],
      options.view()?.columns ?? []
    )
  );
  const targets = computed(() => reviewTargets(lists.value.visible));
  const hiddenCount = computed(() => reviewTargets(lists.value.hidden).length);
  const ordering = computed(() =>
    Boolean(active.value && orderedRowIds.value === null && error.value !== 'orderFailed')
  );
  const index = computed(() => targetIndex(targets.value, focus.value));
  const pageCount = computed(() => {
    const counts = active.value?.counts;
    return counts ? Math.ceil((counts.added + counts.updated + counts.deleted) / REVIEW_PAGE_SIZE) : 0;
  });
  const pageIndex = computed(() => recordOffset.value / REVIEW_PAGE_SIZE);
  /** 整组的目标数。分页后条上只数本页，另外写出整组总数，免得把每页上限当成总数。 */
  const groupTargets = computed(() => (active.value ? groupTargetCount(active.value) : 0));
  const loadMarkers = useFrameBatch(() => {
    const group = active.value;
    const id = options.containerId(), port = options.port();
    const rowIds = [...pendingMarkers].slice(0, REVIEW_PAGE_SIZE);
    if (!id || !port || !group || !rowIds.length) return;
    const ticket = markerVersion;
    for (const rowId of rowIds) {
      pendingMarkers.delete(rowId);
      loadingMarkers.add(rowId);
    }
    void port.rows(id, group.id, rowIds).then(result => {
      if (markerVersion !== ticket) return;
      const next = new Map(markerRows.value);
      const matches = new Map(result.map(row => [row.rowId, row]));
      for (const rowId of rowIds) next.set(rowId, matches.get(rowId));
      // 缓存最近访问的视口，滚过整张表也不会把全部明细留在渲染进程。
      for (const key of next.keys()) {
        if (next.size <= REVIEW_PAGE_SIZE * 5) break;
        next.delete(key);
      }
      markerRows.value = next;
    }).catch(() => {
      // 标记是审阅导航的辅助。读取失败时仍可通过审阅列表打开记录。
    }).finally(() => {
      if (markerVersion !== ticket) return;
      for (const rowId of rowIds) loadingMarkers.delete(rowId);
      if (pendingMarkers.size) loadMarkers.request();
    });
  });
  provide(agentReviewMarkerKey, (rowId, columnId) => {
    if (!active.value) return;
    const cached = markerRows.value;
    if (!cached.has(rowId) && !loadingMarkers.has(rowId)) {
      pendingMarkers.add(rowId);
      loadMarkers.request();
    }
    const cells = cached.get(rowId)?.cells.filter(cell => !cell.viewed &&
      (columnId === undefined || cell.columnId === columnId));
    return cells?.length ? Math.max(...cells.map(cell => cell.writtenAt)) : undefined;
  });

  function resetMarkers() {
    markerVersion++;
    pendingMarkers.clear();
    loadingMarkers.clear();
    loadMarkers.cancel();
    markerRows.value = new Map();
  }

  async function loadPage() {
    const ticket = ++pageRequest;
    const id = options.containerId(), port = options.port(), group = active.value;
    if (!id || !port || !group) {
      records.value = [];
      return;
    }
    orderedRowIds.value = null;
    try {
      const next = await port.page(id, group.id, recordOffset.value, options.view());
      if (ticket !== pageRequest) return;
      records.value = next.records;
      orderedRowIds.value = next.visibleRowIds;
      if (error.value === 'orderFailed') error.value = null;
    } catch {
      if (ticket === pageRequest) error.value = 'orderFailed';
    }
  }

  function changePage(direction: -1 | 1) {
    const next = pageIndex.value + direction;
    if (next < 0 || next >= pageCount.value) return;
    focus.value = null;
    records.value = [];
    recordOffset.value = next * REVIEW_PAGE_SIZE;
    void loadPage();
  }

  let readRequest = 0;
  let loaded = false;
  let pendingOpenedRow: string | undefined;
  async function refresh(
    containerId: string,
    port: BaseAgentReviewPort,
    viewedStateMayHaveChanged = true
  ) {
    const request = ++readRequest;
    if (viewedStateMayHaveChanged && active.value) resetMarkers();
    try {
      const next = await port.list(containerId);
      if (request !== readRequest) return;
      const previous = new Map(groups.value.map(group => [group.id, group.version]));
      const newestWrite = next.find(group => previous.get(group.id) !== group.version);
      groups.value = next;
      const changedGroup = newestWrite
        ? select(newestWrite.id)
        : !active.value && select(next[0]?.id);
      if (error.value === 'loadFailed') error.value = null;
      loaded = true;
      const openedRow = pendingOpenedRow;
      pendingOpenedRow = undefined;
      if (!changedGroup) {
        if (newestWrite) resetMarkers();
        recordOffset.value = Math.min(recordOffset.value, Math.max(0, pageCount.value - 1) * REVIEW_PAGE_SIZE);
        void loadPage();
      }
      if (openedRow && active.value) void mark(active.value, { rowId: openedRow });
    } catch {
      if (request === readRequest) error.value = 'loadFailed';
    }
  }
  onMounted(() => {
    watch(
      [options.containerId, options.port],
      ([id, port], _, cleanup) => {
        groups.value = [];
        select(undefined);
        error.value = null;
        if (!id || !port) return;
        const stop = port.subscribe(id, () => {
          void refresh(id, port);
        });
        void refresh(id, port);
        cleanup(() => {
          readRequest++;
          pageRequest++;
          resetMarkers();
          loaded = false;
          pendingOpenedRow = undefined;
          stop();
        });
      },
      { immediate: true }
    );
  });

  // CLI 写入与普通记录共用提交通知。同步摘要可发现新组，同一帧的多次交付合并为一次读取。
  const refreshAfterRecordWrite = useFrameBatch(() => {
    const id = options.containerId(), port = options.port();
    if (id && port) void refresh(id, port, false);
  });
  watch(options.recordRevision, () => refreshAfterRecordWrite.request());
  watch(orderingKey, () => {
    if (active.value) void loadPage();
  });

  function select(groupId: string | undefined) {
    if (groupId === activeId.value) return false;
    activeId.value = groupId;
    focus.value = null;
    records.value = [];
    recordOffset.value = 0;
    resetMarkers();
    void loadPage();
    return true;
  }

  async function mark(group: BaseAgentGroupSummary, target: { rowId: string; columnId?: string }) {
    const containerId = options.containerId(),
      port = options.port();
    if (!containerId || !port) return;
    const row = markerRows.value.get(target.rowId) ?? records.value.find(item => item.rowId === target.rowId);
    const changed = !row ||
      (target.columnId === undefined
        ? row.kind === 'updated'
          ? row.cells.some(cell => !cell.viewed)
          : !row.viewed
        : row.cells.some(cell => cell.columnId === target.columnId && !cell.viewed));
    if (!changed) return;
    try {
      await port.update({
        op: 'view',
        containerId,
        groupId: group.id,
        version: group.version,
        rowId: target.rowId,
        columnId: target.columnId,
      });
      if (options.containerId() === containerId) await refresh(containerId, port);
    } catch {
      error.value = 'updateFailed';
    }
  }
  function openCell(rowId: string, columnId: string) {
    if (active.value) void mark(active.value, { rowId, columnId });
  }
  function openRecord(rowId: string) {
    if (!loaded) pendingOpenedRow = rowId;
    else if (active.value) void mark(active.value, { rowId });
  }
  async function reveal(target: BaseReviewTarget) {
    const group = active.value;
    if (!group || busy.value || orderedRowIds.value === null) return;
    busy.value = true;
    error.value = null;
    try {
      const result = await options.reveal(target);
      if (result === 'blocked') return;
      if (result === 'unavailable') {
        error.value = 'targetUnavailable';
        return;
      }
      if (activeId.value === group.id) focus.value = target;
      if (result === 'viewed') await mark(group, target);
    } catch {
      error.value = 'updateFailed';
    } finally {
      busy.value = false;
    }
  }
  function navigate(direction: -1 | 1) {
    const count = targets.value.length;
    const next =
      index.value < 0
        ? direction === 1
          ? 0
          : count - 1
        : (index.value + direction + count) % count;
    const target = targets.value[next];
    if (target) void reveal(target);
  }
  async function finish() {
    const containerId = options.containerId(),
      group = active.value,
      port = options.port();
    if (!containerId || !group || !port || busy.value) return;
    busy.value = true;
    error.value = null;
    try {
      const finished = await port.update({
        op: 'finish',
        containerId,
        groupId: group.id,
        version: group.version,
      });
      if (!finished) error.value = 'newWrites';
      await refresh(containerId, port);
    } catch {
      error.value = 'updateFailed';
    } finally {
      busy.value = false;
    }
  }
  return {
    groups,
    active,
    focus,
    targets,
    lists,
    hiddenCount,
    ordering,
    index,
    busy,
    error,
    select,
    pageCount,
    pageIndex,
    groupTargets,
    changePage,
    openCell,
    openRecord,
    reveal,
    navigate,
    finish,
  };
}

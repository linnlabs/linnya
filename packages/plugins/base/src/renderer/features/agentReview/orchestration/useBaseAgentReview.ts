import { computed, onMounted, provide, shallowRef, watch } from 'vue';
import type {
  BaseAgentGroup,
  BaseAgentReviewPort,
} from '../../../../shared/features/agentReview/messages';
import { agentReviewMarkerKey, type BaseReviewTarget } from '../definitions/agentReview';
import { reviewTargets, targetIndex, unreadCellTimes } from '../functions/projectAgentReview';

export function useBaseAgentReview(options: {
  containerId: () => string | undefined;
  port: () => BaseAgentReviewPort | undefined;
  recordRevision: () => number | undefined;
  reveal: (target: BaseReviewTarget) => Promise<'viewed' | 'detail' | 'blocked'>;
}) {
  const groups = shallowRef<readonly BaseAgentGroup[]>([]);
  const activeId = shallowRef<string>();
  const focus = shallowRef<BaseReviewTarget | null>(null);
  const busy = shallowRef(false);
  const error = shallowRef<'loadFailed' | 'updateFailed' | 'newWrites' | null>(null);
  const active = computed(() => groups.value.find(group => group.id === activeId.value));
  const targets = computed(() => reviewTargets(active.value));
  const index = computed(() => targetIndex(targets.value, focus.value));
  const unread = computed(() => unreadCellTimes(active.value));
  provide(agentReviewMarkerKey, (rowId, columnId) => {
    const cells = unread.value.get(rowId);
    if (!cells) return;
    return columnId === undefined ? Math.max(...cells.values()) : cells.get(columnId);
  });

  let readRequest = 0;
  let loaded = false;
  let pendingOpenedRow: string | undefined;
  async function refresh(containerId: string, port: BaseAgentReviewPort) {
    const request = ++readRequest;
    try {
      const next = await port.list(containerId);
      if (request !== readRequest) return;
      const previous = new Map(groups.value.map(group => [group.id, group.version]));
      const newestWrite = next.find(group => previous.get(group.id) !== group.version);
      groups.value = next;
      if (newestWrite) select(newestWrite.id);
      else if (!active.value) select(next[0]?.id);
      if (error.value === 'loadFailed') error.value = null;
      loaded = true;
      const openedRow = pendingOpenedRow;
      pendingOpenedRow = undefined;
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
          loaded = false;
          pendingOpenedRow = undefined;
          stop();
        });
      },
      { immediate: true }
    );
    watch(options.recordRevision, () => {
      const id = options.containerId(),
        port = options.port();
      if (id && port) void refresh(id, port);
    });
  });

  function select(groupId: string | undefined) {
    if (groupId === activeId.value) return;
    activeId.value = groupId;
    focus.value = null;
  }

  async function mark(group: BaseAgentGroup, target: { rowId: string; columnId?: string }) {
    const containerId = options.containerId(),
      port = options.port();
    if (!containerId || !port) return;
    const row = group.records.find(item => item.rowId === target.rowId);
    if (!row) return;
    const changed =
      target.columnId === undefined
        ? row.kind === 'updated'
          ? row.cells.some(cell => !cell.viewed)
          : !row.viewed
        : row.cells.some(cell => cell.columnId === target.columnId && !cell.viewed);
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
    if (!group || busy.value) return;
    busy.value = true;
    error.value = null;
    try {
      const result = await options.reveal(target);
      if (result === 'blocked') return;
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
    index,
    busy,
    error,
    select,
    openCell,
    openRecord,
    reveal,
    navigate,
    finish,
  };
}

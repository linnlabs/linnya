import type { Editor } from '@tiptap/core';
import { computed, ref } from 'vue';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { PendingRevisionDTO } from '../../../../../shared/ipc/workspaceGateway';
import type { BlockRevisionState, CanonicalPendingSession, StartRevisionParams } from '../definitions/revision';
import type { RevisionProjectionEntry } from '../definitions/revision';
import type { TableRevisionStructure } from '../definitions/tableRevisionStructure';
import { summarizeCanonicalPending } from '../functions/summarizeCanonicalPending';
import { projectCanonicalPending } from '../functions/projectPendingSnapshot';

/** 仅持有当前快照与派生缓存；不会读取全局当前文件，也不会触发网络或保存。 */
export function createRevisionState() {
  const canonicalPendingSessions = ref<Record<string, CanonicalPendingSession>>({});
  const activeRevisions = ref<Record<string, BlockRevisionState>>({});
  const pendingDTOs = new Map<string, PendingRevisionDTO>();
  const projectionOnlyRoots = new Map<string, ProseMirrorNode>();
  const projections = new Map<string, RevisionProjectionEntry>();
  // 投影应用器在原表内显示表格修订时登记行列账本，随后与投影前后节点一起记入账本。
  const tableStructures = new Map<string, TableRevisionStructure>();
  // 一批通常只投影相邻的八块。按键分组跟踪变化，避免每次都遍历整篇的响应式记录。
  // 换快照时重建分组，组内仅读本组的键，不维护另一套需要手动同步的计数器。
  const blockIds = computed(() => Object.keys(canonicalPendingSessions.value));
  const canonicalPendingBlockCount = computed(() => blockIds.value.length);
  const groups = computed(() => {
    const sessions = canonicalPendingSessions.value;
    const ids = blockIds.value;
    const size = 128;
    return Array.from({ length: Math.ceil(ids.length / size) }, (_, index) => {
      const group = ids.slice(index * size, (index + 1) * size);
      return computed(() => summarizeCanonicalPending(sessions, group));
    });
  });
  const canonicalPendingStats = computed(() => {
    let insertCount = 0, deleteCount = 0;
    for (const group of groups.value) {
      insertCount += group.value.insertCount;
      deleteCount += group.value.deleteCount;
    }
    return { insertCount, deleteCount };
  });

  /** keptBlockIds 是显示原样留在文档里的块，它们的账本和统计一起留下；其余全部作废。 */
  function replacePending(pending: readonly PendingRevisionDTO[], keptBlockIds: ReadonlySet<string> = new Set()): void {
    pendingDTOs.clear();
    tableStructures.clear();
    const keptHistory = new Set<string | undefined>();
    for (const [blockId, entry] of projections) {
      if (keptBlockIds.has(blockId)) keptHistory.add(entry.historyRootId);
      else projections.delete(blockId);
    }
    for (const id of projectionOnlyRoots.keys()) if (!keptHistory.has(id)) projectionOnlyRoots.delete(id);
    activeRevisions.value = Object.fromEntries(
      Object.entries(activeRevisions.value).filter(([blockId]) => keptBlockIds.has(blockId)));
    const previous = canonicalPendingSessions.value;
    canonicalPendingSessions.value = Object.fromEntries(pending.map(dto => {
      pendingDTOs.set(dto.blockId, dto);
      return [dto.blockId, keptBlockIds.has(dto.blockId) ? previous[dto.blockId] : projectCanonicalPending(dto)];
    }));
  }
  function startRevision(params: StartRevisionParams): void {
    const session = canonicalPendingSessions.value[params.blockId];
    if (!session || session.revisionId !== params.revisionId) return;
    activeRevisions.value[params.blockId] = { ...params, createdAt: session.createdAt, status: 'pending' };
    canonicalPendingSessions.value[params.blockId] = { ...session, diffStats: params.diffStats, projection: 'ready' };
  }
  function setTableStructure(blockId: string, structure: TableRevisionStructure): void {
    tableStructures.set(blockId, structure);
  }
  function recordProjection(blockId: string, baseline: ProseMirrorNode, projected: ProseMirrorNode, failed: boolean,
    historyRootId?: string): void {
    // 账本只属于这一次投影：取走后删除，同一块下次投影若改为整表显示就不会带着旧账本。
    const tableStructure = tableStructures.get(blockId);
    tableStructures.delete(blockId);
    projections.set(blockId, { baseline, projected, ...(tableStructure ? { tableStructure } : {}), ...(historyRootId ? { historyRootId } : {}) });
    const session = canonicalPendingSessions.value[blockId];
    if (session) canonicalPendingSessions.value[blockId] = { ...session, projection: failed ? 'failed' : 'ready' };
  }
  function markProjectionFailed(blockId: string): void {
    const session = canonicalPendingSessions.value[blockId];
    if (session) canonicalPendingSessions.value[blockId] = { ...session, projection: 'failed' };
  }
  return { canonicalPendingSessions, activeRevisions, pendingDTOs, projections, projectionOnlyRoots,
    canonicalPendingBlockCount, canonicalPendingStats, replacePending, startRevision, setTableStructure, recordProjection,
    markProjectionFailed,
    canonicalHasAnyPending: computed(() => canonicalPendingBlockCount.value > 0),
    activeRevisionCount: computed(() => Object.keys(activeRevisions.value).length),
    pendingProjectionDeferred: computed(() => groups.value.some(group => group.value.deferred)),
    hasPendingProjectionFailure: computed(() => groups.value.some(group => group.value.failed)),
    canonicalPendingStatsComplete: computed(() => groups.value.every(group => group.value.complete)),
  };
}

// 投影应用器只需要登记统计，不能为此反向实例化完整运行时。状态与原运行时一样按 Editor 隔离。
const editorStates = new WeakMap<Editor, ReturnType<typeof createRevisionState>>();
export function getRevisionState(editor: Editor): ReturnType<typeof createRevisionState> {
  const current = editorStates.get(editor);
  if (current) return current;
  const state = createRevisionState();
  editorStates.set(editor, state);
  return state;
}

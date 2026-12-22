import type { Editor } from '@tiptap/core';
import { computed, ref } from 'vue';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { PendingRevisionDTO } from '../../../../../shared/ipc/workspaceGateway';
import type { BlockRevisionState, CanonicalPendingSession, StartRevisionParams } from '../definitions/revision';
import type { RevisionProjectionEntry } from '../definitions/revision';
import type { TableRevisionStructure } from '../definitions/tableRevisionStructure';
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
  const canonicalPendingBlockCount = computed(() => Object.keys(canonicalPendingSessions.value).length);
  const canonicalPendingStats = computed(() => Object.values(canonicalPendingSessions.value).reduce(
    (stats, session) => ({ insertCount: stats.insertCount + (session.diffStats?.insertCount ?? 0),
      deleteCount: stats.deleteCount + (session.diffStats?.deleteCount ?? 0) }), { insertCount: 0, deleteCount: 0 }));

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
    pendingProjectionDeferred: computed(() => Object.values(canonicalPendingSessions.value).some(s => s.projection === 'deferred')),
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

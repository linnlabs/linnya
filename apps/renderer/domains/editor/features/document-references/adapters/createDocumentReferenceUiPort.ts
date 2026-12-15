import { createVNode, render } from 'vue';
import { getDocumentTypePresentationPort } from '../ports/documentTypePresentationPort';
import { subscribeRendererPluginAvailability } from '@plugin/renderer/pluginRuntime';
import type { DocumentReferencePresentation } from '@app/schemas';
import {
  queryDocumentReferences,
  readDocumentReference,
} from '@plugin/renderer/documentReferences';
import {
  getCurrentWorkspaceProjectId,
  showWorkspaceNotification,
} from '@plugin/renderer/workspaceRuntime';
import { mountDocumentPreview, readDocumentPreview } from '@plugin/renderer/documentPreview';
import {
  readReferenceBlockLabel,
  readReferenceBlockRange,
  readReferenceOutline,
  readWorkspaceReferenceRoots,
  type ReferenceRootSummary,
} from '@linnya/markdown-document-core/references';
import { subscribeToWorkspaceMutation } from '@shared/ipc/workspaceMutationSubscription';
import type { DocumentReferenceUiPort } from '../definitions/documentReferenceUi';
import { resolveCurrentEditorMessage } from '../../../functions/resolveCurrentEditorMessage';
import { openDocumentReferenceTarget } from '../orchestration/openDocumentReferenceTarget';

/** 目标文档的根块结构：小节标签、范围和 @ 候选的小节都由它算出。 */
interface DocumentStructure {
  readonly title: string | null;
  readonly roots: readonly ReferenceRootSummary[];
}

function projectId(): string {
  const id = getCurrentWorkspaceProjectId();
  if (!id) throw new Error('Document reference needs an active project');
  return id;
}
export function createDocumentReferenceUiPort(): DocumentReferenceUiPort {
  const presentations = new Map<string, DocumentReferencePresentation>();
  const pending = new Map<string, Promise<DocumentReferencePresentation>>();
  const listeners = new Map<string, Set<() => void>>();
  // 按项目和文档缓存；目标正文一改就丢掉，下次按新结构重算（改标题、挪段落后标签与范围跟着变）。
  const structures = new Map<string, Promise<DocumentStructure>>();
  let unsubscribe: (() => void) | undefined;
  let unsubscribeAvailability: (() => void) | undefined;
  const key = (id: string) => JSON.stringify([getCurrentWorkspaceProjectId(), id]);
  function invalidate(ids: readonly string[]): void {
    for (const id of ids) {
      pending.delete(key(id));
      presentations.delete(key(id));
      structures.delete(key(id));
      for (const callback of listeners.get(id) ?? []) callback();
    }
  }
  function readStructure(documentId: string): Promise<DocumentStructure> {
    watchMutations();
    const requestKey = key(documentId);
    const cached = structures.get(requestKey);
    if (cached) return cached;
    const request = readDocumentPreview({ documentId, projectId: projectId(), widthPx: 640, pixelRatio: 1 }).then(preview => {
      const detail = preview.content?.detail;
      return {
        title: preview.title,
        roots: preview.status === 'ready' && detail?.format === 'workspace-markdown' ? readWorkspaceReferenceRoots(detail.document) : [],
      };
    });
    structures.set(requestKey, request);
    // 读失败不留在缓存里，下次重读。
    request.catch(() => {
      if (structures.get(requestKey) === request) structures.delete(requestKey);
    });
    return request;
  }
  function watchMutations() {
    if (!unsubscribe)
      unsubscribe = subscribeToWorkspaceMutation(event => {
        const affected =
          event.type === 'workspace.node.deleted'
            ? event.deletedNodeIds
            : event.type === 'workspace.node.transferred'
              ? event.movedNodeIds
              : event.type === 'workspace.document.updated'
                ? [event.documentId]
                : 'nodeId' in event
                  ? [event.nodeId]
                  : [];
        // 整个宿主跨项目移动也会改变所有既有标签的范围，不能只检查目标是否在moved列表里。
        // 文件夹改名、移动、删除会改路径，只影响它所在的项目；别的项目的文件夹事件不必让缓存全部失效。
        // 事件没带项目（null）时无法排除，按相关处理。
        const all =
          event.type === 'workspace.node.transferred' ||
          ('nodeType' in event &&
            event.nodeType === 'folder' &&
            (event.projectId === null || event.projectId === getCurrentWorkspaceProjectId())) ||
          event.type === 'project.deleted';
        // 没有标签订阅、只为 @ 候选读过结构的文档同样要失效。
        if (all) structures.clear();
        else for (const id of affected) structures.delete(key(id));
        invalidate([...listeners.keys()].filter(id => all || affected.includes(id)));
      });
  }
  function subscribe(documentId: string, listener: () => void) {
    watchMutations();
    if (!unsubscribeAvailability)
      unsubscribeAvailability = subscribeRendererPluginAvailability(changes => {
        const types = new Set(changes.flatMap(change => change.documentNodeTypes));
        invalidate(
          [...listeners.keys()].filter(id => {
            const cached = presentations.get(key(id));
            return !cached || (cached.nodeType !== null && types.has(cached.nodeType));
          })
        );
      });
    const callbacks = listeners.get(documentId) ?? new Set();
    callbacks.add(listener);
    listeners.set(documentId, callbacks);
    return () => {
      callbacks.delete(listener);
      if (!callbacks.size) listeners.delete(documentId);
    };
  }
  return {
    getProjectId: getCurrentWorkspaceProjectId,
    subscribe,
    readCached: documentId => presentations.get(key(documentId)) ?? null,
    async query(keyword) {
      const result = await queryDocumentReferences({ projectId: projectId(), keyword, limit: 20 });
      for (const candidate of result)
        presentations.set(key(candidate.documentId), {
          documentId: candidate.documentId,
          title: candidate.title,
          nodeType: candidate.nodeType,
          path: candidate.path,
          status: 'available',
        });
      return result;
    },
    resolve(documentId) {
      const requestKey = key(documentId);
      const current = pending.get(requestKey);
      if (current) return current;
      const request: Promise<DocumentReferencePresentation> = readDocumentReference({
        projectId: projectId(),
        documentId,
      })
        .then(presentation => {
          if (pending.get(requestKey) === request) presentations.set(requestKey, presentation);
          return presentation;
        })
        .finally(() => {
          if (pending.get(requestKey) === request) pending.delete(requestKey);
        });
      pending.set(requestKey, request);
      return request;
    },
    readIcon: nodeType => getDocumentTypePresentationPort().readIcon(nodeType),
    renderIcon(nodeType, element) {
      render(createVNode(getDocumentTypePresentationPort().readIcon(nodeType)), element);
      return () => render(null, element);
    },
    async resolveBlock(documentId, blockId) {
      const structure = await readStructure(documentId);
      const label = readReferenceBlockLabel(structure.roots, blockId, structure.title);
      if (label === null) return { status: 'missing' };
      const kind = readReferenceBlockRange(structure.roots, blockId)?.kind;
      return kind ? { status: 'found', label, kind } : { status: 'found', label };
    },
    async readOutline(documentId) {
      const structure = await readStructure(documentId);
      return readReferenceOutline(structure.roots, structure.title);
    },
    mountPreview: (documentId, blockId, element, signal, onReady) =>
      mountDocumentPreview({
        documentId,
        element,
        signal,
        onReady,
        projectId: projectId(),
        mode: 'first-screen',
        ...(blockId ? { blockId } : {}),
      }),
    async open(presentation, jump) {
      if (presentation.status !== 'available' || !presentation.nodeType) {
        showWorkspaceNotification(
          resolveCurrentEditorMessage(
            presentation.status === 'deleted'
              ? 'editor.documentReference.notice.deleted'
              : presentation.status === 'outside_project'
                ? 'editor.documentReference.notice.outsideProject'
                : 'editor.documentReference.notice.pluginUnavailable'
          ),
          'info'
        );
        return;
      }
      const project = projectId();
      // 来源只在跳到某一节时需要：回到来源靠它切回去。
      const source = jump.blockId && jump.sourceDocumentId
        ? presentations.get(key(jump.sourceDocumentId)) ?? (await readDocumentReference({ projectId: project, documentId: jump.sourceDocumentId }))
        : null;
      await openDocumentReferenceTarget({
        target: { ...presentation, nodeType: presentation.nodeType },
        projectId: project,
        blockId: jump.blockId,
        source: source?.status === 'available' && source.nodeType && source.title
          ? { documentId: source.documentId, projectId: project, title: source.title, nodeType: source.nodeType }
          : null,
      });
    },
    dispose() {
      unsubscribe?.();
      unsubscribe = undefined;
      unsubscribeAvailability?.();
      unsubscribeAvailability = undefined;
      listeners.clear();
      presentations.clear();
      pending.clear();
      structures.clear();
    },
    report(error) {
      console.warn('[document-reference] interaction failed', error);
    },
  };
}

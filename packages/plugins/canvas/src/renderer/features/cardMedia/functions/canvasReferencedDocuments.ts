import type { WorkspaceMutationEvent, DocumentReferencePresentation } from '@app/schemas';
import type { CanvasCard, CanvasContentNode } from '@plugin/canvas/shared';

export function canvasReferencedDocuments(card: CanvasCard): readonly string[] {
  if (card.type === 'document') return [card.data.documentId];
  if (card.type !== 'text') return [];
  const ids = new Set<string>();
  const visit = (node: CanvasContentNode) => {
    if (node.type === 'documentReference' && typeof node.attrs?.documentId === 'string')
      ids.add(node.attrs.documentId);
    node.content?.forEach(visit);
  };
  visit(card.data.content);
  return [...ids];
}

export function canvasMutationTargets(
  event: WorkspaceMutationEvent,
  known: readonly string[]
): readonly string[] {
  switch (event.type) {
    case 'workspace.document.updated':
      return [event.documentId];
    case 'workspace.node.deleted':
      return event.deletedNodeIds;
    case 'workspace.node.transferred':
      return event.movedNodeIds;
    case 'workspace.node.created':
    case 'workspace.node.renamed':
    case 'workspace.node.moved':
      return [event.nodeId];
    case 'project.deleted':
      return known;
    // 项目创建/改名和文档的评论都不改变已有目标的身份、可用性或正文，文档事件负责其余失效。
    case 'project.created':
    case 'project.updated':
    case 'workspace.comments.updated':
      return [];
  }
}

/** 类型启停只失效其对应目标；尚未取得身份的目标也必须重查。 */
export function canvasAvailabilityTargets(
  known: readonly string[],
  values: ReadonlyMap<string, DocumentReferencePresentation>,
  nodeTypes: readonly string[]
): readonly string[] {
  return known.filter(id => {
    const presentation = values.get(id);
    return (
      !presentation || (presentation.nodeType !== null && nodeTypes.includes(presentation.nodeType))
    );
  });
}

/** 引用的文档都已查到且当前可见为 true；有一个已删除、移出项目或插件停用为 false；还有没查完的为 null。 */
export function canvasReferencesVisible(
  card: CanvasCard,
  values: ReadonlyMap<string, DocumentReferencePresentation>
): boolean | null {
  let resolved = true;
  for (const id of canvasReferencedDocuments(card)) {
    const value = values.get(id);
    if (!value) resolved = false;
    else if (value.status !== 'available') return false;
  }
  return resolved ? true : null;
}

/** 可供搜索与卡面显示的标题：类型插件停用时文档仍在本项目，标题照常可用；已删除或跨项目的不留标题。 */
export function canvasReferenceTitle(presentation: DocumentReferencePresentation): string | null {
  return presentation.status === 'available' || presentation.status === 'plugin_unavailable'
    ? presentation.title
    : null;
}

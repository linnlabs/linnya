import type { DocumentTab } from '@/app/document-tabs';
import type { WorkspaceReturnPlan, WorkspaceReturnPoint } from '../definitions/workspaceReturn';
import { openChatWorkspaceState } from './layoutStateTransitions';

/**
 * 计算从整页返回工作区后的样子。
 * 停留在整页期间，原文档可能被删除、移到别的项目（标签随之移除），或所属插件被停用；这时只恢复对话。
 */
export function resolveWorkspaceReturnPlan(
  point: WorkspaceReturnPoint,
  tabs: readonly DocumentTab[],
  isDocumentTypeEnabled: (type: string) => boolean,
): WorkspaceReturnPlan {
  const { layout } = point;
  const document = layout.activeDocument;
  if (!document) return { layout, document: null, tab: null, mainPane: 'conversation' };

  const tab = tabs.find(item => item.id === document.id) ?? null;
  if (!tab || !isDocumentTypeEnabled(document.type)) {
    return { layout: openChatWorkspaceState(layout), document: null, tab: null, mainPane: 'conversation' };
  }
  return {
    layout,
    document,
    tab,
    mainPane: layout.layoutMode === 'editor-centric' ? 'document' : 'conversation',
  };
}

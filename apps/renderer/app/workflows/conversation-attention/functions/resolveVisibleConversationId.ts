import type { LayoutState } from '@/app/layout/definitions/layoutState';
import {
  computeWorkspacePaneGeometryFromLayoutState,
  resolveWorkspaceStageAvailableWidth,
} from '@/app/layout/functions/workspacePaneGeometry';

export interface VisibleConversationContext {
  readonly activeConversationId: string | null;
  readonly layoutState: LayoutState;
  readonly measuredStageWidth: number;
  readonly viewportWidth: number;
  readonly sidebarOccupiedWidth: number;
  readonly settingsModalVisible: boolean;
}

/**
 * 判断主窗口当前实际展示给用户看的对话编号。
 * 切去整页、打开设置弹窗，或文档主栏下右侧对话栏收起/放不下时均返回 null，
 * 避免仅凭 activeConversationId 误以为用户正看着该对话而漏发提示。
 */
export function resolveVisibleConversationId(context: VisibleConversationContext): string | null {
  if (!context.activeConversationId) return null;
  if (context.settingsModalVisible) return null;
  if (context.layoutState.scene.kind !== 'workspace') return null;
  if (context.layoutState.layoutMode === 'chat-centric') {
    return context.activeConversationId;
  }
  const hasDocumentSurface = (
    context.layoutState.activeDocument !== null
    || context.layoutState.documentPane.emptyStateVisible
  );
  if (!hasDocumentSurface || !context.layoutState.conversationPane.visible) return null;
  const availableWidth = resolveWorkspaceStageAvailableWidth({
    measuredStageWidth: context.measuredStageWidth,
    viewportWidth: context.viewportWidth,
    sidebarOccupiedWidth: context.sidebarOccupiedWidth,
  });
  const geometry = computeWorkspacePaneGeometryFromLayoutState(context.layoutState, availableWidth);
  return geometry.rightPaneOccupiedWidth > 0 ? context.activeConversationId : null;
}

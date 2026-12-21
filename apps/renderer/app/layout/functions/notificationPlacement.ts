import type { LayoutMode } from '../definitions/layoutState';

/** DocumentPane.css 里底栏的贴底距离（12px）加上通知条与底栏之间的空隙。 */
const DOCUMENT_DOCK_CLEARANCE = 20;

export interface NotificationPlacementInput {
  readonly isWorkspaceScene: boolean;
  readonly layoutMode: LayoutMode;
  readonly rightPaneOccupiedWidth: number;
  /** 文档栏底部命令条与右下底栏的实测高度；没有底栏时为 0。 */
  readonly documentBottomDockHeight: number;
  /** 对话居中版式里输入框区域的实测高度；没有输入框时为 0。 */
  readonly conversationComposerHeight: number;
}

export interface NotificationPlacement {
  /** 从窗口右沿额外让出的宽度。 */
  readonly trailingWidth: number;
  /** 离窗口底部的距离；不给时用通知条自己的默认值。 */
  readonly bottom: number | undefined;
}

/**
 * 通知条默认贴在窗口右下角，三处要避开：
 * 对话在右栏时那里是输入框，整条移到文档栏里；
 * 文档栏底部有格式栏或字数时叠在它们上方，窄栏里横向没有放下一条通知的空当；
 * 对话居中且没有右栏时那里是居中的输入框，叠在它上方。
 */
export function resolveNotificationPlacement(input: NotificationPlacementInput): NotificationPlacement {
  const hasRightPane = input.isWorkspaceScene && input.rightPaneOccupiedWidth > 0;
  const conversationOnRight = hasRightPane && input.layoutMode === 'editor-centric';
  const documentOnScreen = input.isWorkspaceScene
    && (input.layoutMode === 'editor-centric' || hasRightPane);
  const centeredConversationWithoutRightPane = input.isWorkspaceScene
    && input.layoutMode === 'chat-centric'
    && !hasRightPane;
  let bottom: number | undefined;
  if (documentOnScreen && input.documentBottomDockHeight > 0) {
    bottom = input.documentBottomDockHeight + DOCUMENT_DOCK_CLEARANCE;
  } else if (centeredConversationWithoutRightPane && input.conversationComposerHeight > 0) {
    bottom = input.conversationComposerHeight + DOCUMENT_DOCK_CLEARANCE;
  }
  return {
    trailingWidth: conversationOnRight ? input.rightPaneOccupiedWidth : 0,
    bottom,
  };
}

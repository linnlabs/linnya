import { describe, expect, it } from 'vitest';
import {
  resolveNotificationPlacement,
  type NotificationPlacementInput,
} from './notificationPlacement';

const dualPane: NotificationPlacementInput = {
  isWorkspaceScene: true,
  layoutMode: 'editor-centric',
  rightPaneOccupiedWidth: 460,
  documentBottomDockHeight: 36,
  conversationComposerHeight: 0,
};

describe('通知条的避让位置', () => {
  it('对话在右栏时移到文档栏里，并叠在文档底栏上方', () => {
    expect(resolveNotificationPlacement(dualPane)).toEqual({ trailingWidth: 460, bottom: 56 });
    expect(resolveNotificationPlacement({ ...dualPane, documentBottomDockHeight: 0 }))
      .toEqual({ trailingWidth: 460, bottom: undefined });
  });

  it('文档在右栏或只有文档时靠窗口右沿，仍叠在文档底栏上方', () => {
    expect(resolveNotificationPlacement({ ...dualPane, layoutMode: 'chat-centric' }))
      .toEqual({ trailingWidth: 0, bottom: 56 });
    expect(resolveNotificationPlacement({ ...dualPane, rightPaneOccupiedWidth: 0 }))
      .toEqual({ trailingWidth: 0, bottom: 56 });
  });

  it('文档没有显示在屏幕上时留在默认角落', () => {
    const atCorner = { trailingWidth: 0, bottom: undefined };
    expect(resolveNotificationPlacement({
      ...dualPane, layoutMode: 'chat-centric', rightPaneOccupiedWidth: 0,
    })).toEqual(atCorner);
    expect(resolveNotificationPlacement({ ...dualPane, isWorkspaceScene: false })).toEqual(atCorner);
  });

  it('对话居中且没有右栏时叠在输入框上方，输入框变高跟着上移', () => {
    const centeredConversation: NotificationPlacementInput = {
      isWorkspaceScene: true,
      layoutMode: 'chat-centric',
      rightPaneOccupiedWidth: 0,
      documentBottomDockHeight: 36,
      conversationComposerHeight: 148,
    };
    expect(resolveNotificationPlacement(centeredConversation))
      .toEqual({ trailingWidth: 0, bottom: 168 });
    expect(resolveNotificationPlacement({ ...centeredConversation, conversationComposerHeight: 260 }))
      .toEqual({ trailingWidth: 0, bottom: 280 });
    expect(resolveNotificationPlacement({ ...centeredConversation, conversationComposerHeight: 0 }))
      .toEqual({ trailingWidth: 0, bottom: undefined });
  });

  it('有右栏或对话在右栏时仍按右上/右栏规则避让，不套用居中输入框高度', () => {
    expect(resolveNotificationPlacement({
      ...dualPane,
      layoutMode: 'chat-centric',
      conversationComposerHeight: 148,
    })).toEqual({ trailingWidth: 0, bottom: 56 });
    expect(resolveNotificationPlacement({
      ...dualPane,
      conversationComposerHeight: 148,
    })).toEqual({ trailingWidth: 460, bottom: 56 });
  });
});

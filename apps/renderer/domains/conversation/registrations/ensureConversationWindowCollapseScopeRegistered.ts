import { useTurnWorkFoldStore } from '../features/turn-work-fold';
import { registerWindowCollapseScopeProvider } from '../message-window';
import { listToolNamesWithActivity } from '../ui/tools/registry';

let registered = false;

/**
 * 让历史窗口按“收起的轮次”读取：用户点开的轮次完整读取，生成图片这类交付成果留在外面。
 * 展开状态属于折叠功能，工具的呈现属于工具注册表，窗口模块两边都不依赖，在这里接上。
 */
export function ensureConversationWindowCollapseScopeRegistered(): void {
  if (registered) return;
  const foldStore = useTurnWorkFoldStore();
  registerWindowCollapseScopeProvider(conversationId => ({
    fullTurnIds: [...(foldStore.expandedByConversation.get(conversationId) ?? [])],
    keptToolNames: listToolNamesWithActivity('image'),
  }));
  registered = true;
}

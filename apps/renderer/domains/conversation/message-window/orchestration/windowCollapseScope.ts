import type { ConversationUiWindowCollapseScope } from '@app/schemas';

/**
 * 历史窗口按“收起的轮次”读取时的范围：哪些轮次要完整读取、哪些工具结果留在外面。
 * 这两项分别属于折叠功能和工具界面注册表，窗口模块不反向依赖它们，由对话领域的注册项安装提供者。
 * 没有安装时窗口照旧读取全部行。
 */
export type WindowCollapseScopeProvider = (conversationId: string) => ConversationUiWindowCollapseScope;

let registeredProvider: WindowCollapseScopeProvider | null = null;

export function registerWindowCollapseScopeProvider(provider: WindowCollapseScopeProvider): () => void {
  registeredProvider = provider;
  return () => {
    if (registeredProvider === provider) registeredProvider = null;
  };
}

/** 附加到每个窗口请求上的查询参数。 */
export function readWindowCollapseQuery(conversationId: string): Record<string, string> {
  const scope = registeredProvider?.(conversationId);
  if (!scope) return {};
  return {
    collapse: 'true',
    ...(scope.fullTurnIds.length > 0 ? { full_turns: scope.fullTurnIds.join(',') } : {}),
    ...(scope.keptToolNames.length > 0 ? { kept_tools: scope.keptToolNames.join(',') } : {}),
  };
}

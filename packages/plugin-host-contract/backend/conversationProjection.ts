import type { PluginSqliteDatabaseLike } from './workspaceRuntime';

/** 当前正式会话归属；不存在或 Linnya 助手会话返回 null。只读，不接触事件正文。 */
export declare function readConversationProjectId(database: Pick<PluginSqliteDatabaseLike, 'prepare'>, conversationId: string): string | null;

/**
 * 项目里若干对话的当前标题，键是对话 ID。只给仍属于该项目的对话，已删除或不在该项目的对话不在结果里；
 * 标题原样返回（未起标题时是库里的默认值），与侧栏、项目概览一致。只读，不接触消息或事件正文。
 */
export declare function readProjectConversationTitles(
  database: Pick<PluginSqliteDatabaseLike, 'prepare'>,
  projectId: string,
  conversationIds: readonly string[],
): ReadonlyMap<string, string>;

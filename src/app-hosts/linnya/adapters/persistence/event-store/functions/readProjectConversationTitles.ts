import { z } from 'zod';

interface ConversationTitleReadDatabase { prepare(sql: string): unknown }
interface ConversationTitleStatement { all(...parameters: readonly unknown[]): unknown[] }
function isConversationTitleStatement(value: unknown): value is ConversationTitleStatement {
  return typeof value === 'object' && value !== null && 'all' in value && typeof value.all === 'function';
}
const titleRow = z.object({ conversation_id: z.string(), title: z.string() });

/**
 * 读一个项目里若干对话的标题。只返回仍属于该项目的对话：已删除或转到别处的对话不给标题，
 * 调用方不能借此看到其他项目的对话。标题按库里原样返回（未起标题的对话是默认值），
 * 与项目概览、侧栏显示一致；插件经只读投影消费，不接触消息或事件正文。
 */
export function readProjectConversationTitles(
  database: ConversationTitleReadDatabase,
  projectId: string,
  conversationIds: readonly string[],
): Map<string, string> {
  const titles = new Map<string, string>();
  if (conversationIds.length === 0) return titles;
  const statement = database.prepare(`
    SELECT conversation_id, title FROM conversations
    WHERE project_id = ? AND conversation_id IN (SELECT value FROM json_each(?))
  `);
  if (!isConversationTitleStatement(statement)) throw new Error('Conversation projection requires a readable statement');
  for (const raw of statement.all(projectId, JSON.stringify([...new Set(conversationIds)]))) {
    const row = titleRow.parse(raw);
    titles.set(row.conversation_id, row.title);
  }
  return titles;
}

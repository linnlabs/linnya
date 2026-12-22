import type { Content, Editor as TiptapCoreEditor } from '@tiptap/core';
import type { MentionedAgent } from '@app/schemas';
import { splitMentionText } from '../../user-agents';
import { AGENT_MENTION_NODE_NAME } from '../extension/AgentMentionNode';

/**
 * 从 Tiptap Editor 中提取“可发送”的纯文本（保留换行）。
 *
 * 根因说明：
 * - 之前发送前做了 `replace(/\n{2,}/g, '\n')`，会把用户主动输入的多行/空行压扁；
 * - TipTap schema serializer 会调用扩展的 `renderText`，hardBreak 和自定义 inline token
 *   与普通文本走同一条序列化路径，conversation 不按节点名分支。
 */
type PlainTextEditor = Pick<TiptapCoreEditor, 'getText'>;

export const getEditorPlainText = (value?: PlainTextEditor | null): string => {
  if (!value) return '';
  return value.getText({ blockSeparator: '\n' });
};

type ParagraphInlineContent =
  | { type: 'text'; text: string }
  | { type: 'hardBreak' }
  | { type: typeof AGENT_MENTION_NODE_NAME; attrs: { agentId: string; name: string } };

/**
 * 将纯文本（包含 '\n'）与草稿里记录的点名名单转换为可被 Tiptap `setContent` 接收的 JSON 文档。
 *
 * 重要说明（根因关联）：
 * - 本组件内部用 schema serializer 把“段落分隔”和 hardBreak 都序列化为 '\n'；
 * - 因此从纯文本无法可靠还原“这是段落还是 hard_break”，这里统一回放为同一段落内的 `hardBreak`，
 *   目标是确保“视觉换行”稳定不丢（避免 `setContent(string)` 解析时吞掉换行）；
 * - 切分 `@Agent` 节点复用 `splitMentionText`，保证草稿恢复、历史展示与编辑保存规则唯一。
 */
export const plainTextToTiptapContent = (
  text: string,
  mentionedAgents?: readonly MentionedAgent[],
): Content => {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const paragraphContent: ParagraphInlineContent[] = [];

  lines.forEach((line, idx) => {
    if (line.length > 0) {
      const segments = splitMentionText(line, mentionedAgents);
      for (const segment of segments) {
        if (segment.kind === 'mention') {
          paragraphContent.push({
            type: AGENT_MENTION_NODE_NAME,
            attrs: { agentId: segment.agentId, name: segment.name },
          });
        } else if (segment.text.length > 0) {
          paragraphContent.push({ type: 'text', text: segment.text });
        }
      }
    }
    if (idx !== lines.length - 1) {
      paragraphContent.push({ type: 'hardBreak' });
    }
  });

  return {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: paragraphContent,
      },
    ],
  };
};

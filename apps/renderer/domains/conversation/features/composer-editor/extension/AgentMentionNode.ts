import { Node, mergeAttributes, type Editor as TiptapCoreEditor } from '@tiptap/core';
import { VueNodeViewRenderer } from '@tiptap/vue-3';
import type { MentionedAgent } from '@app/schemas';
import AgentMentionNodeView from '../ui/AgentMentionNodeView.vue';

export const AGENT_MENTION_NODE_NAME = 'agentMention' as const;

export interface AgentMentionNodeAttributes {
  readonly agentId: string;
  readonly name: string;
}

/**
 * 输入框里的行内 @ Agent 原子节点。
 * - `atom: true` + `selectable: false` 让退格一次删掉整个标签；
 * - `renderText` 输出 `@名字`，因此普通发送、插话和草稿纯文本走同一条序列化链路；
 * - 只有显式带 `data-agent-mention-id` 的节点才会被 parseHTML 还原，粘贴进来的普通文字不会变成标签。
 */
export const AgentMentionNode = Node.create({
  name: AGENT_MENTION_NODE_NAME,
  group: 'inline',
  inline: true,
  atom: true,
  selectable: false,

  addAttributes() {
    return {
      agentId: {
        default: '',
        parseHTML: element => element.getAttribute('data-agent-mention-id') ?? '',
        renderHTML: attributes => ({ 'data-agent-mention-id': String(attributes.agentId ?? '') }),
      },
      name: {
        default: '',
        parseHTML: element => element.getAttribute('data-agent-mention-name') ?? '',
        renderHTML: attributes => ({ 'data-agent-mention-name': String(attributes.name ?? '') }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-agent-mention-id]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const name = String(node.attrs.name ?? '');
    return [
      'span',
      mergeAttributes(HTMLAttributes, { class: 'agent-mention-node' }),
      `@${name}`,
    ];
  },

  renderText({ node }) {
    const name = String(node.attrs.name ?? '');
    return name ? `@${name}` : '';
  },

  addNodeView() {
    return VueNodeViewRenderer(AgentMentionNodeView);
  },

  addKeyboardShortcuts() {
    return {
      Backspace: () => this.editor.commands.command(({ tr, state }) => {
        const { selection } = state;
        if (!selection.empty) return false;
        const { $from } = selection;
        const nodeBefore = $from.nodeBefore;
        if (nodeBefore?.type.name !== this.name) return false;
        tr.delete($from.pos - nodeBefore.nodeSize, $from.pos);
        return true;
      }),
    };
  },
});

type EditorDocReader = Pick<TiptapCoreEditor, 'state'>;

/** 按出现顺序从编辑器文档里提取去重后的 @ Agent 名单。 */
export function extractMentionedAgentsFromEditor(editor?: EditorDocReader | null): MentionedAgent[] {
  if (!editor) return [];
  const seen = new Set<string>();
  const result: MentionedAgent[] = [];
  editor.state.doc.descendants((node) => {
    if (node.type.name !== AGENT_MENTION_NODE_NAME) return;
    const agentId = typeof node.attrs.agentId === 'string' ? node.attrs.agentId.trim() : '';
    const name = typeof node.attrs.name === 'string' ? node.attrs.name.trim() : '';
    if (!agentId || !name || seen.has(agentId)) return;
    seen.add(agentId);
    result.push({ agent_id: agentId, name });
  });
  return result;
}

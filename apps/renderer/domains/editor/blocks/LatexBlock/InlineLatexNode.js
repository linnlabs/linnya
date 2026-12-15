// src/renderer/extensions/inline/InlineLatexNode.js
import { Node, mergeAttributes, InputRule } from '@tiptap/core'
import { VueNodeViewRenderer } from '@tiptap/vue-3'
import InlineLatexView from './ui/InlineLatexView.vue' // Adjust path if needed
import { TextSelection } from 'prosemirror-state'
import { generateBlockId } from '../../../../shared/utils/idUtils'
import { NodeSelection } from 'prosemirror-state'
import { useLatexEditorStore } from './store/latexEditor'
import { isValidInputRuleRange } from '../../functions/inputRuleRange'

// 输入规则: Matches $...$
// 捕获美元符号之间的内容
// 避免匹配单个 $ 或 $$，且不匹配 $$...$$；锚定输入末尾 $ 防止多字符插入中间命中导致越界。
const inlineLatexInputRule = new InputRule({
  find: /(?<!\$)\$([^\$]+?)\$$/,
  handler: ({ state, range, match }) => {
    if (!isValidInputRuleRange(state, range)) {
      return null
    }
    const { tr } = state
    const [, latexSource] = match

    const start = range.from
    const end = range.to

    const newNodeId = generateBlockId();

    tr.replaceWith(start, end, state.schema.nodes.inlineLatex.create({ id: newNodeId, latexSource }))

    const posAfter = start + 1;
    tr.setSelection(TextSelection.create(tr.doc, posAfter));
  },
})

export const InlineLatexNode = Node.create({
  name: 'inlineLatex',

  group: 'inline', // Belongs to the inline group
  inline: true,    // It's an inline node
  atom: true,      // Treat as a single unit, not editable directly in flow
  selectable: true,// Can be selected as a whole
  draggable: true,  // Can be dragged

  addAttributes() {
    return {
      latexSource: {
        default: '',
        parseHTML: element => element.getAttribute('data-latex-source'),
        renderHTML: attributes => {
          if (!attributes.latexSource) {
            return {}
          }
          return {
            'data-latex-source': attributes.latexSource,
          }
        },
      },
      id: {
        default: null,
        // 粘贴或拖放缺少 data-node-id 的行内公式时补齐唯一 ID，保证落盘后仍可点击打开编辑面板。
        parseHTML: element => element.getAttribute('data-node-id') || generateBlockId(),
        renderHTML: attributes => {
          if (!attributes.id) {
            return {}
          }
          return { 'data-node-id': attributes.id };
        },
      },
    }
  },

  parseHTML() {
    return [
      {
        // 不强制要求 data-node-id，避免无预设 id 的行内公式在剪贴板或拖放 HTML 往返时丢失。
        tag: `span[data-type="${this.name}"]`,
      },
    ]
  },

  renderHTML({ HTMLAttributes }) {
    // 行内公式是无子内容的 atom/leaf 节点，ProseMirror 禁止在 leaf 节点的 DOMOutputSpec 中声明内容洞 0。
    return ['span', mergeAttributes(HTMLAttributes, { 'data-type': this.name })]
  },

  addNodeView() {
    return VueNodeViewRenderer(InlineLatexView)
  },

  addInputRules() {
    return [
      inlineLatexInputRule,
    ]
  },

  addKeyboardShortcuts() {
    return {
      'Space': () => {
        const { state, view } = this.editor;
        const { selection } = state;

        if (selection instanceof NodeSelection && selection.node.type.name === this.name) {
          const node = selection.node;
          const nodeId = node.attrs.id;
          const latexSource = node.attrs.latexSource;
          const domNode = view.nodeDOM(selection.from);

          if (!nodeId) {
             console.error('[InlineLatexNode Shortcut] Cannot open panel: Node ID missing.');
             return false;
          }
          if (!domNode || !(domNode instanceof Element)) {
              console.error('[InlineLatexNode Shortcut] Cannot open panel: DOM node not found or invalid.', domNode);
              return false;
          }

          try {
              const latexStore = useLatexEditorStore(); 
              latexStore.showPanel(
                  nodeId,
                  latexSource,
                  domNode,
                  this.editor
              );
              return true;
          } catch (error) {
               console.error('[InlineLatexNode Shortcut] Error accessing or using LaTeX store:', error);
               return false;
          }
        }

        return false;
      },
    };
  },
})

export default InlineLatexNode 
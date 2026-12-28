import {
  Fragment,
  defineComponent,
  h,
  inject,
  type PropType,
} from 'vue';
import type { ConversationCitationDependencySnapshot } from '@app/schemas';
import type { ParsedNode } from 'stream-markdown-parser';
import {
  CONVERSATION_MARKDOWN_RESOURCES_KEY,
  type ConversationMarkdownResources,
} from '../../../../definitions/conversationMarkdownResources';

export type ConversationMarkdownVNodeChild =
  ReturnType<typeof h> | string | null | ConversationMarkdownVNodeChild[];

export interface ConversationMarkdownRenderContext {
  readonly isStreaming: boolean;
  /** 流式过的消息里，新长出的文字是否淡入（所有块都用 StreamingText 承载，避免封口时半透明文字瞬间变实）。 */
  readonly fadeNewText?: boolean;
  /** 淡入时，文字节点挂载时的整段文本是否也淡入（渲染器初次提交之后才长出来的节点）。 */
  readonly fadeInitialText?: boolean;
  /** contentComplete：这段正文是否已写完（对应 stream-markdown-parser 的 final）。 */
  readonly parseMarkdown: (content: string, contentComplete: boolean) => ParsedNode[];
  /** 当前节点在链接里；链接不能再套链接。 */
  readonly insideLink?: boolean;
  /** 所在段落里独占一行的图片；不在其中的图片跟着文字排。 */
  readonly standaloneImages?: ReadonlySet<ParsedNode>;
  /** 对话轮次 ID（供引用 transfer DOM 标注归属）。 */
  readonly turnId?: string;
  readonly citationDependencies?: ConversationCitationDependencySnapshot;
  readonly resources?: ConversationMarkdownResources;
  readonly citationDisplayState: {
    readonly map: Map<string, number>;
    next: number;
  };
}

export type ConversationMarkdownNodeRenderer = (
  node: ParsedNode,
  context: ConversationMarkdownRenderContext,
) => ConversationMarkdownVNodeChild;

/**
 * 顶层 Markdown block 的稳定组件边界。
 *
 * 父级复用已封口 AST 节点的对象 identity 后，Vue 会跳过 props 未变化的 block，
 * 不再让每个流式 chunk 都递归 patch 已完成的整棵 Markdown 子树。
 */
export default defineComponent({
  name: 'ConversationMarkdownBlock',
  props: {
    node: { type: Object as PropType<ParsedNode>, required: true },
    isStreaming: { type: Boolean, required: true },
    fadeNewText: { type: Boolean, default: false },
    fadeInitialText: { type: Boolean, default: false },
    parseMarkdown: {
      type: Function as PropType<(content: string, contentComplete: boolean) => ParsedNode[]>,
      required: true,
    },
    renderNode: {
      type: Function as PropType<ConversationMarkdownNodeRenderer>,
      required: true,
    },
    turnId: { type: String, default: undefined },
    citationDependencies: {
      type: Object as PropType<ConversationCitationDependencySnapshot>,
      default: undefined,
    },
    citationDisplayState: {
      type: Object as PropType<ConversationMarkdownRenderContext['citationDisplayState']>,
      required: true,
    },
  },
  setup(props) {
    const resources = inject(CONVERSATION_MARKDOWN_RESOURCES_KEY, undefined);
    return () => h(Fragment, null, [props.renderNode(props.node, {
      isStreaming: props.isStreaming,
      fadeNewText: props.fadeNewText,
      fadeInitialText: props.fadeInitialText,
      parseMarkdown: props.parseMarkdown,
      turnId: props.turnId,
      citationDependencies: props.citationDependencies,
      citationDisplayState: props.citationDisplayState,
      resources,
    })]);
  },
});

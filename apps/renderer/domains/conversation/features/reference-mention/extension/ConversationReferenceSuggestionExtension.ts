import { Extension } from '@tiptap/core';
import Suggestion, { exitSuggestion } from '@tiptap/suggestion';
import type {
  SuggestionKeyDownProps,
  SuggestionProps,
} from '@tiptap/suggestion';
import { PluginKey } from '@tiptap/pm/state';
import { VueRenderer } from '@tiptap/vue-3';
import type { ConversationReferenceSuggestionItem } from '../definitions/conversationReferenceSuggestion';
import ConversationReferenceSuggestionView from '../ui/ConversationReferenceSuggestionView.vue';

const referenceSuggestionPluginKey = new PluginKey('conversationReferenceSuggestion');

export interface ConversationReferenceSuggestionExtensionOptions {
  readonly canStart: () => boolean;
  readonly query: (keyword: string) => Promise<ConversationReferenceSuggestionItem[]>;
  readonly select: (item: ConversationReferenceSuggestionItem) => void;
  /** 候选是否接管键盘；没有匹配时为 false，回车仍按输入框的规则发送。 */
  readonly onOpenChange: (isOpen: boolean) => void;
}

function invokeViewKeyDown(renderer: VueRenderer | null, props: SuggestionKeyDownProps): boolean {
  const viewRef: unknown = renderer?.ref;
  if (!viewRef || typeof viewRef !== 'object' || !('onKeyDown' in viewRef)) return false;
  const onKeyDown = viewRef.onKeyDown;
  return typeof onKeyDown === 'function'
    ? onKeyDown.call(viewRef, props) === true
    : false;
}

/**
 * 候选菜单只负责挂到 body、更新与卸载；定位、展开方向与进场动效在组件里（共享的 SuggestionPopup + CustomSelect）。
 * 按 Esc 由 Suggestion 插件自己退出，点别处经 exitSuggestion 退出，都从 onExit 收尾，不另记“已关闭”。
 */
function createSuggestionRenderer(
  onOpenChange: (isOpen: boolean) => void,
) {
  return () => {
    let component: VueRenderer | null = null;
    let loading = false;

    return {
      onStart(): void {
        loading = true;
        onOpenChange(true);
      },
      onUpdate(props: SuggestionProps<ConversationReferenceSuggestionItem>): void {
        loading = props.loading;
        // 每敲一个字 Suggestion 都先送一次空列表再查询。照着渲染会闪一下“没有匹配”，菜单重新挂载又重播一次进场，
        // 所以查询期间保持原样，查到结果再更新。
        if (loading) return;
        onOpenChange(props.items.length > 0);
        if (component) {
          component.updateProps(props);
          return;
        }
        component = new VueRenderer(ConversationReferenceSuggestionView, {
          props: {
            ...props,
            onDismiss: () => exitSuggestion(props.editor.view, referenceSuggestionPluginKey),
          },
          editor: props.editor,
        });
        if (component.element) document.body.append(component.element);
      },
      onKeyDown(props: SuggestionKeyDownProps): boolean {
        // 查询还没回来时的回车是想选候选，不能落到输入框里变成换行或发送。
        if (loading && props.event.key === 'Enter') return true;
        return invokeViewKeyDown(component, props);
      },
      onExit(): void {
        component?.element?.remove();
        component?.destroy();
        component = null;
        loading = false;
        onOpenChange(false);
      },
    };
  };
}

export function createConversationReferenceSuggestionExtension(
  options: ConversationReferenceSuggestionExtensionOptions,
) {
  return Extension.create({
    name: 'conversationReferenceSuggestion',

    addProseMirrorPlugins() {
      let latestQueryId = 0;
      let latestItems: ConversationReferenceSuggestionItem[] = [];

      return [Suggestion<ConversationReferenceSuggestionItem>({
        editor: this.editor,
        pluginKey: referenceSuggestionPluginKey,
        char: '@',
        startOfLine: false,
        allowSpaces: false,
        allowedPrefixes: null,
        allow: () => options.canStart(),
        items: async ({ query }) => {
          const queryId = latestQueryId + 1;
          latestQueryId = queryId;
          try {
            const items = await options.query(query);
            if (queryId === latestQueryId) latestItems = items;
            return latestItems;
          } catch (error: unknown) {
            console.error('[conversationReferenceSuggestion] 候选查询失败', {
              keyword: query,
              error: error instanceof Error ? error.message : String(error),
            });
            if (queryId === latestQueryId) latestItems = [];
            return latestItems;
          }
        },
        render: createSuggestionRenderer(options.onOpenChange),
        command: ({ editor, range, props }) => {
          editor.chain().focus().deleteRange(range).run();
          options.select(props);
        },
      })];
    },
  });
}

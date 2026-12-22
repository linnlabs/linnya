import type { Component } from 'vue';
import type { PluginKey } from '@tiptap/pm/state';
import { exitSuggestion } from '@tiptap/suggestion';
import type { SuggestionKeyDownProps, SuggestionProps } from '@tiptap/suggestion';
import { VueRenderer } from '@tiptap/vue-3';

export interface SuggestionPopupRendererOptions {
  /**
   * 菜单组件：根节点是 SuggestionPopup，接收 items、command、clientRect 与 menuProps，
   * 公开 onKeyDown，把 SuggestionPopup 的 dismiss 往上发。
   */
  readonly menu: Component;
  /** 与传给 Suggestion 的是同一个，点别处时凭它退出这一个建议。 */
  readonly pluginKey: PluginKey;
  /** 不随输入变化的附加 props，例如图标读取函数。 */
  readonly menuProps?: Readonly<Record<string, unknown>>;
  /** 菜单是否接管键盘；没有匹配时为 false，回车仍按输入处自己的规则走。 */
  readonly onOpenChange?: (isOpen: boolean) => void;
}

function invokeMenuKeyDown(renderer: VueRenderer | null, input: SuggestionKeyDownProps): boolean {
  const menu: unknown = renderer?.ref;
  if (!menu || typeof menu !== 'object' || !('onKeyDown' in menu)) return false;
  const onKeyDown = menu.onKeyDown;
  return typeof onKeyDown === 'function'
    ? onKeyDown.call(menu, input) === true
    : false;
}

/**
 * Tiptap Suggestion 的 render：把菜单挂到 body、随输入更新、退出时卸载。编辑器与对话输入框的建议菜单共用。
 * 按 Esc 由 Suggestion 插件自己退出，点别处经 exitSuggestion 退出，都从 onExit 收尾，不另记“已关闭”。
 */
export function createSuggestionPopupRenderer({
  menu,
  pluginKey,
  menuProps = {},
  onOpenChange,
}: SuggestionPopupRendererOptions) {
  return () => {
    let renderer: VueRenderer | null = null;
    let loading = false;

    return {
      onStart(): void {
        loading = true;
        onOpenChange?.(true);
      },
      onUpdate(props: SuggestionProps): void {
        loading = props.loading;
        const { command, clientRect } = props;
        if (loading) {
          // 每敲一个字 Suggestion 都先送一次空列表再查询。照着渲染会闪一下“没有匹配”，菜单重新挂载又重播一次进场，
          // 所以查询期间候选保持原样；command 要换成新的，它带着触发文字的范围，这时点选才删得干净。
          renderer?.updateProps({ command, clientRect });
          return;
        }
        onOpenChange?.(props.items.length > 0);
        if (renderer) {
          renderer.updateProps({ items: props.items, command, clientRect });
          return;
        }
        renderer = new VueRenderer(menu, {
          props: {
            ...menuProps,
            items: props.items,
            command,
            clientRect,
            onDismiss: () => exitSuggestion(props.editor.view, pluginKey),
          },
          editor: props.editor,
        });
        if (renderer.element) document.body.append(renderer.element);
      },
      onKeyDown(input: SuggestionKeyDownProps): boolean {
        // 查询还没回来时的回车是想选候选，不能落到输入处变成换行或发送。
        if (loading && input.event.key === 'Enter') return true;
        return invokeMenuKeyDown(renderer, input);
      },
      onExit(): void {
        renderer?.element?.remove();
        renderer?.destroy();
        renderer = null;
        loading = false;
        onOpenChange?.(false);
      },
    };
  };
}

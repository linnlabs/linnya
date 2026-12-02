import { createVNode, render } from 'vue';
import type { CustomSelectKeyboardNavigationInput } from '@linnya/renderer-ui';
import type { DocumentReferenceCandidate } from '@app/schemas';
import type { DocumentReferenceUiPort } from '../definitions/documentReferenceUi';
import DocumentReferenceSuggestionMenu from './DocumentReferenceSuggestionMenu.vue';

interface SuggestionInput {
  readonly items: readonly DocumentReferenceCandidate[];
  readonly command: (item: DocumentReferenceCandidate) => void;
  readonly clientRect?: (() => DOMRect | null) | null;
}

interface MenuHandle {
  onKeyDown(input: CustomSelectKeyboardNavigationInput): boolean;
}

function isMenuHandle(value: unknown): value is MenuHandle {
  return typeof value === 'object' && value !== null && 'onKeyDown' in value && typeof value.onKeyDown === 'function';
}

/**
 * @ 文档引用的 Suggestion 渲染器：只负责把菜单组件挂到 body 上、更新与卸载。
 * 定位、展开方向与进场动效都在组件里（共享的 SuggestionPopup + CustomSelect），这里不再计算位置。
 */
export function createDocumentReferenceSuggestionView(port: Pick<DocumentReferenceUiPort, 'readIcon'>) {
  let host: HTMLElement | null = null;
  let menu: MenuHandle | null = null;

  function renderMenu(input: SuggestionInput): void {
    host ??= document.createElement('div');
    const vnode = createVNode(DocumentReferenceSuggestionMenu, {
      items: input.items,
      command: input.command,
      readIcon: port.readIcon,
      clientRect: input.clientRect ?? null,
    });
    render(vnode, host);
    // 在组件外用 render() 挂载时 vnode 上的函数 ref 没有所属组件、不会回调；直接读组件公开的键盘入口。
    const exposed = vnode.component?.exposed;
    menu = isMenuHandle(exposed) ? exposed : null;
    if (!host.isConnected) document.body.append(host);
  }

  function close(): void {
    if (host) render(null, host);
    host?.remove();
    host = null;
    menu = null;
  }

  return {
    onStart: renderMenu,
    onUpdate: renderMenu,
    onExit: close,
    onKeyDown({ event }: { readonly event: KeyboardEvent }): boolean {
      if (event.isComposing) return false;
      if (event.key === 'Escape') { close(); return true; }
      return menu?.onKeyDown({ event }) ?? false;
    },
  };
}

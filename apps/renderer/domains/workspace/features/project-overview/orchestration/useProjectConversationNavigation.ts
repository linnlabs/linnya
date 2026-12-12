import { computed, onScopeDispose, type Ref } from 'vue';
import { isModalOverlayOpen } from '@linnya/renderer-ui';
import {
  projectConversationPosition,
  resolveProjectListShortcut,
} from '../functions/projectConversationNavigation';

/**
 * 对话详情栏的上一个 / 下一个：按表格里看到的顺序（当前筛选与排序后）走，K / J 是快捷键。
 * 只在对话页显示时响应按键（页面切走后组件仍挂着，v-show 隐藏）；有弹窗盖着时不响应，免得在背后换了详情。
 */
export function useProjectConversationNavigation(options: {
  readonly rows: Ref<readonly { readonly conversation_id: string }[]>;
  readonly selectedId: Ref<string | null>;
  readonly active: Ref<boolean>;
  /** 换了选中的对话之后，由界面把这一行滚进可视区。 */
  readonly onMoved: (conversationId: string) => void;
}) {
  const position = computed(() => projectConversationPosition(options.rows.value, options.selectedId.value));

  function go(direction: 'previous' | 'next'): void {
    const current = position.value;
    const target = direction === 'previous' ? current?.previousId : current?.nextId;
    if (!target) return;
    options.selectedId.value = target;
    options.onMoved(target);
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (!options.active.value || isModalOverlayOpen()) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    const direction = resolveProjectListShortcut({
      key: event.key,
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      defaultPrevented: event.defaultPrevented,
      target,
    });
    if (direction === null) return;
    event.preventDefault();
    go(direction);
  }

  window.addEventListener('keydown', handleKeydown);
  onScopeDispose(() => window.removeEventListener('keydown', handleKeydown));

  return { position, previous: () => go('previous'), next: () => go('next') };
}

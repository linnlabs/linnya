import { computed, onBeforeUnmount, type MaybeRefOrGetter, type Ref } from 'vue';
import {
  useCommentsMessages,
  useCommentsViewStore,
  useDocumentComments,
} from '@/domains/comments';
import { formatCommentCountBadge } from '../functions/documentCommentsLayout';
import {
  clearCommentListOpenedByKeyboard,
  markCommentListOpenedByKeyboard,
  registerCommentHeaderButton,
} from '../orchestration/commentListFocusBridge';

/**
 * 顶栏评论入口的状态与交互：根据当前文档是否登记评论接口控制显示，
 * 投影未解决条数与读屏名称，并处理键盘打开时把焦点交接给右侧评论列表。
 */
export function useDocumentCommentsHeader(options: {
  readonly documentId: MaybeRefOrGetter<string | null>;
  readonly getButtonElement: () => HTMLElement | null;
}) {
  const controller = useDocumentComments(options.documentId);
  const commentsView = useCommentsViewStore();
  const { message } = useCommentsMessages();

  const unregister = registerCommentHeaderButton(options.getButtonElement);
  onBeforeUnmount(unregister);

  const visible = computed(() => controller.value !== null);

  const unresolvedCount = computed(() => {
    const active = controller.value;
    if (!active) return 0;
    let count = 0;
    for (const thread of active.threads.value) {
      if (thread.resolvedAt === null) count += 1;
    }
    return count;
  });

  const countBadge = computed(() => formatCommentCountBadge(unresolvedCount.value));
  const isOpen = computed(() => commentsView.listOpen);

  const ariaLabel = computed(() => {
    const count = unresolvedCount.value;
    if (count === 0) return message('comments.header.buttonEmpty');
    if (count === 1) return message('comments.header.buttonCountOne');
    return message('comments.header.buttonCount', { count });
  });

  let pendingKeyboardActivation = false;

  function onPointerDown(): void {
    pendingKeyboardActivation = false;
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' || event.key === ' ') {
      pendingKeyboardActivation = true;
    }
  }

  function toggle(event: MouseEvent): void {
    const byKeyboard = pendingKeyboardActivation || event.detail === 0;
    pendingKeyboardActivation = false;
    const nextOpen = !commentsView.listOpen;
    if (nextOpen && byKeyboard) {
      markCommentListOpenedByKeyboard();
    } else {
      clearCommentListOpenedByKeyboard();
    }
    commentsView.setListOpen(nextOpen);
  }

  return {
    visible,
    unresolvedCount,
    countBadge,
    isOpen,
    ariaLabel,
    onPointerDown,
    onKeydown,
    toggle,
  };
}

export function resolveButtonHostElement(
  instance: Ref<{ readonly $el?: unknown } | null>,
): HTMLElement | null {
  const el = instance.value?.$el;
  return el instanceof HTMLElement ? el : null;
}

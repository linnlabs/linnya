import { computed, onBeforeUnmount, type Ref } from 'vue';
import {
  useCommentsMessages,
  useCommentsViewStore,
} from '@/domains/comments';
import { formatCommentCountBadge } from '../functions/documentCommentsLayout';
import {
  registerCommentHeaderButton,
  setCommentListOpenedByKeyboard,
} from '../orchestration/commentListFocusBridge';
import { useActiveDocumentComments } from './useActiveDocumentComments';

/**
 * 顶栏评论入口的状态与交互：共用 useActiveDocumentComments 控制显隐，
 * 投影未解决条数与读屏名称，并在键盘打开时把焦点交接给右侧评论列表。
 */
export function useDocumentCommentsHeader(options: {
  readonly getButtonElement: () => HTMLElement | null;
}) {
  const controller = useActiveDocumentComments();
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

  function toggle(event: MouseEvent): void {
    const nextOpen = !commentsView.listOpen;
    // 键盘触发的 click 事件 detail 为 0；鼠标点击时 detail >= 1，焦点留在正文里。
    setCommentListOpenedByKeyboard(nextOpen && event.detail === 0);
    commentsView.setListOpen(nextOpen);
  }

  return {
    visible,
    unresolvedCount,
    countBadge,
    isOpen,
    ariaLabel,
    toggle,
  };
}

export function resolveButtonHostElement(
  instance: Ref<{ readonly $el?: unknown } | null>,
): HTMLElement | null {
  const el = instance.value?.$el;
  return el instanceof HTMLElement ? el : null;
}

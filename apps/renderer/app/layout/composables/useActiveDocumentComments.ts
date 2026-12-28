import { computed, shallowRef, watch, type ComputedRef } from 'vue';
import {
  useDocumentComments,
  type DocumentCommentsController,
} from '@/domains/comments';
import { useLayoutStore } from '../store/layoutStore';

/**
 * 当前活动文档是否属于支持评论的类型（目前为 Markdown 编辑器文档）。
 * 用于在两份支持评论的文档之间切换时，区分“新文档正在装载”与“已切到不支持评论的文档”。
 */
function supportsDocumentComments(documentType: string | undefined): boolean {
  return documentType === 'editor';
}

/**
 * 顶栏评论入口与 DocumentPane 共用的当前活动文档评论接口。
 *
 * 在同样支持评论的两篇文档间切换时，旧文档会话会先注销、新文档要等正文装好才登记，
 * 中间几帧 `useDocumentComments` 会返回 null。只要当前活动文档仍支持评论，就在空窗期
 * 沿用上一份接口直到新接口登记，避免顶栏按钮闪没、右侧列表重新淡入和正文先变宽再变窄；
 * 切到不支持评论的文档或没有活动文档时立即返回 null。
 */
export function useActiveDocumentComments(): ComputedRef<DocumentCommentsController | null> {
  const layoutStore = useLayoutStore();
  const activeDocument = computed(() => layoutStore.state.activeDocument);
  const liveController = useDocumentComments(() => activeDocument.value?.id ?? null);
  const retainedController = shallowRef<DocumentCommentsController | null>(null);

  watch(
    [activeDocument, liveController],
    ([doc, live]) => {
      if (live !== null) {
        retainedController.value = live;
      } else if (!doc || !supportsDocumentComments(doc.type)) {
        retainedController.value = null;
      }
    },
    { immediate: true, flush: 'sync' },
  );

  return computed(() => {
    if (liveController.value !== null) return liveController.value;
    const doc = activeDocument.value;
    if (!doc || !supportsDocumentComments(doc.type)) return null;
    return retainedController.value;
  });
}

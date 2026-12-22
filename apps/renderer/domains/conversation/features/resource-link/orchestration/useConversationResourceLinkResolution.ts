import { onBeforeUnmount, shallowRef, type ShallowRef } from 'vue';
import type { ConversationResourceLinkTarget } from '../definitions/conversationResourceLinkPort';
import type { FileLocatorNormalization } from '../functions/normalizeMarkdownFileLocatorHref';
import { getConversationResourceLinkPort } from '../registry/conversationResourceLinkPort';

export interface ConversationResourceLinkResolution {
  /** null：还在解析，或地址本身无效。 */
  readonly target: Readonly<ShallowRef<ConversationResourceLinkTarget | null>>;
  readonly failed: Readonly<ShallowRef<boolean>>;
}

/** 按消息所属对话解析一次文件地址；组件每次挂载都重新解析，不沿用上次的失效状态。 */
export function useConversationResourceLinkResolution(
  conversationId: string,
  normalized: FileLocatorNormalization,
): ConversationResourceLinkResolution {
  const target = shallowRef<ConversationResourceLinkTarget | null>(null);
  const failed = shallowRef(false);
  let disposed = false;

  if (normalized.ok) {
    void getConversationResourceLinkPort().resolve({
      conversation_id: conversationId,
      locator: normalized.parsed.locator,
    }).then((resolved) => {
      if (!disposed) target.value = resolved;
    }).catch((error: unknown) => {
      if (disposed) return;
      failed.value = true;
      console.warn('[ConversationResourceLink] 文件链接解析失败', {
        locator: normalized.parsed.locator,
        error,
      });
    });
  }

  onBeforeUnmount(() => {
    disposed = true;
  });

  return { target, failed };
}

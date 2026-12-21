import type { useConversationImageAttachmentDraftStore } from '../store/conversationImageAttachmentDraftStore';
import type { ConversationImageDraftStorePort } from './conversationImageAttachmentDraftController';

/** 图片控制器只认“当前这份草稿”。归属每次现读，上传结果按图片编号写回，不依赖当时打开的是哪段对话。 */
export function bindImageDraftStoreToOwner(
  store: ReturnType<typeof useConversationImageAttachmentDraftStore>,
  readOwner: () => string,
): ConversationImageDraftStorePort {
  return {
    get items() { return store.itemsOf(readOwner()); },
    appendUploading: item => store.appendUploading(readOwner(), item),
    markUploading: store.markUploading,
    markReady: store.markReady,
    markFailed: store.markFailed,
    remove: store.remove,
  };
}

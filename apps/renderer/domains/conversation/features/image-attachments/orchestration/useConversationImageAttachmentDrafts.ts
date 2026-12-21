import { computed } from 'vue';
import { useConversationState } from '../../../store/conversationState';
import { bindImageDraftStoreToOwner } from './bindImageDraftStoreToOwner';
import { conversationImageAttachmentApi } from './conversationImageAttachmentApi';
import { createConversationImageAttachmentDraftController } from './conversationImageAttachmentDraftController';
import { useConversationImageAttachmentDraftStore } from '../store/conversationImageAttachmentDraftStore';

type ImageDraftStore = ReturnType<typeof useConversationImageAttachmentDraftStore>;

/** 上传中的请求和预览 URL 由 controller 持有，与草稿 store 同寿命。 */
const controllers = new WeakMap<ImageDraftStore, ReturnType<typeof createImageDraftController>>();

function createImageDraftController(store: ImageDraftStore) {
  const conversationState = useConversationState();
  return createConversationImageAttachmentDraftController({
    store: bindImageDraftStoreToOwner(store, () => conversationState.composerDraftOwner),
    api: conversationImageAttachmentApi,
    objectUrls: {
      create: file => URL.createObjectURL(file),
      revoke: url => URL.revokeObjectURL(url),
    },
    log: {
      releaseFailed: code => console.warn('[conversation-image-draft] release 失败', { code }),
    },
    createClientId: () => globalThis.crypto.randomUUID(),
  });
}

/**
 * 草稿生命周期属于 conversation feature，不随 composer 组件临时卸载而结束。
 * 图片跟着所属的输入框草稿走：切换对话或项目都不清理，只在移除、提交或对话删除时释放。
 */
export function useConversationImageAttachmentDrafts() {
  const store = useConversationImageAttachmentDraftStore();
  const conversationState = useConversationState();
  const controller = controllers.get(store) ?? createImageDraftController(store);
  controllers.set(store, controller);

  return {
    /** 当前打开的那份草稿里的图片。 */
    items: computed(() => store.itemsOf(conversationState.composerDraftOwner)),
    controller,
    moveDraft: store.move,
    discardDraft: (owner: string) => controller.clear(store.itemsOf(owner)),
    acceptCommittedDraft: (owner: string) => controller.acceptCommitted(store.itemsOf(owner)),
  };
}

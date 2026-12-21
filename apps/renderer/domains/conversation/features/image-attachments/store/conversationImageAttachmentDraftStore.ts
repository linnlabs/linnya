import { defineStore } from 'pinia';
import { ref } from 'vue';
import type {
  ConversationImageAttachmentErrorCode,
  ConversationImageDraftStageResponse,
} from '@app/schemas';
import type { ConversationImageDraftItem } from '../definitions/conversationImageAttachmentDraft';

function readBase(item: ConversationImageDraftItem) {
  return {
    clientId: item.clientId,
    fileName: item.fileName,
    byteLength: item.byteLength,
    previewUrl: item.previewUrl,
  };
}

/** 一张草稿图片和它属于哪份输入框草稿。图片编号全局唯一，上传结果按编号写回，不受切换对话影响。 */
interface OwnedImageDraft {
  readonly owner: string;
  readonly item: ConversationImageDraftItem;
}

/** 只持有草稿展示状态；上传、取消、URL 和 release 副作用全部由 orchestration 负责。 */
export const useConversationImageAttachmentDraftStore = defineStore(
  'conversation-image-attachment-drafts',
  () => {
    const drafts = ref<OwnedImageDraft[]>([]);

    const itemsOf = (owner: string): ConversationImageDraftItem[] =>
      drafts.value.filter(draft => draft.owner === owner).map(draft => draft.item);

    const update = (clientId: string, project: (item: ConversationImageDraftItem) => ConversationImageDraftItem): void => {
      drafts.value = drafts.value.map(draft => draft.item.clientId === clientId
        ? { owner: draft.owner, item: project(draft.item) }
        : draft);
    };

    const appendUploading = (
      owner: string,
      item: Extract<ConversationImageDraftItem, { status: 'uploading' }>,
    ): void => {
      drafts.value.push({ owner, item });
    };

    const markUploading = (clientId: string): void => {
      update(clientId, item => ({ ...readBase(item), status: 'uploading' }));
    };

    const markReady = (clientId: string, staged: ConversationImageDraftStageResponse): void => {
      update(clientId, item => ({ ...readBase(item), status: 'ready', staged }));
    };

    const markFailed = (clientId: string, errorCode: ConversationImageAttachmentErrorCode): void => {
      update(clientId, item => ({ ...readBase(item), status: 'failed', errorCode }));
    };

    const remove = (clientId: string): void => {
      drafts.value = drafts.value.filter(draft => draft.item.clientId !== clientId);
    };

    const move = (from: string, to: string): void => {
      drafts.value = drafts.value.map(draft => draft.owner === from ? { owner: to, item: draft.item } : draft);
    };

    return { itemsOf, appendUploading, markUploading, markReady, markFailed, remove, move };
  },
);

import { useConversationState } from '../../../store/conversationState';
import { useComposerReferences } from '../../composer-references';
import { useConversationImageAttachmentDrafts } from '../../image-attachments';

/** 当前打开的这份草稿的归属；规则见 conversationState.composerDraftOwner。 */
export function currentComposerDraftOwner(): string {
  return useConversationState().composerDraftOwner;
}

/** 新对话拿到编号时，把整份草稿改记到新编号名下。这时不是切换对话，用户正在写的内容要原样留在眼前。 */
export function moveComposerDraft(from: string, to: string): void {
  useConversationState().moveInputText(from, to);
  useComposerReferences().moveReferences(from, to);
  useConversationImageAttachmentDrafts().moveDraft(from, to);
}

/** 对话删除后草稿再也打不开，连同已上传的图片一起释放。 */
export function discardComposerDraft(owner: string): void {
  useConversationState().setInputText('', owner);
  useComposerReferences().clearReferences(owner);
  useConversationImageAttachmentDrafts().discardDraft(owner);
}

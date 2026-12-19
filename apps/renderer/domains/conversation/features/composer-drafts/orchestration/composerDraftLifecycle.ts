import { useConversationState } from '../../../store/conversationState';
import { useComposerReferences } from '../../composer-references';
import { useConversationImageAttachmentDrafts } from '../../image-attachments';

/**
 * 新对话的第一条消息已提交：整份草稿改记到对话编号名下，下一个新对话从空白开始。
 * 由输入框发出的随后会被清空；批注、表格填充等发出第一条消息时，用户正在写的内容要留在眼前。
 */
export function assignComposerDraftToConversation(conversationId: string): void {
  const conversationState = useConversationState();
  const previousOwner = conversationState.markConversationSent(conversationId);
  if (previousOwner === null) return;
  conversationState.moveInputText(previousOwner, conversationId);
  useComposerReferences().moveReferences(previousOwner, conversationId);
  useConversationImageAttachmentDrafts().moveDraft(previousOwner, conversationId);
}

/** 对话删除后草稿再也打不开，连同已上传的图片一起释放。 */
export function discardComposerDraft(owner: string): void {
  useConversationState().setInputText('', owner);
  useComposerReferences().clearReferences(owner);
  useConversationImageAttachmentDrafts().discardDraft(owner);
}
